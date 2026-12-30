import Ionicons from '@expo/vector-icons/Ionicons';
import { requestRecordingPermissionsAsync } from 'expo-audio';
import { useLocalSearchParams, useRouter, type Href } from 'expo-router';
import React, { useEffect, useRef, useState } from 'react';
import {
  Alert,
  Image,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import Animated, { useAnimatedStyle, useSharedValue, withSpring, withTiming } from 'react-native-reanimated';
import {
  copyIntoScans,
  pickAudioFile,
  pickImage,
  pickVideo,
} from '@/attachments/files';
import { cropFindingRegions, deleteFindingCrops } from '@/attachments/regionCrops';
import { AudioChip } from '@/components/AudioChip';
import { useReduceMotion } from '@/components/AccessibilityPreferences';
import { Button, IconButton } from '@/components/Button';
import {
  LiveScanPickerModal,
  type SelectedLiveTarget,
} from '@/components/LiveScanPickerModal';
import { ProcessTimeline } from '@/components/ProcessTimeline';
import { SpeechModelCard } from '@/components/SpeechModelCard';
import { SmoothPressable } from '@/components/SmoothPressable';
import { analyzeContent, type ScanInput } from '@/detection/analyze';
import { failProcess, trackProcess, type DetectionProcess } from '@/detection/process';
import { useLiveProcess } from '@/detection/useLiveProcess';
import { newId } from '@/db/client';
import { insertScan } from '@/db/scans';
import { useDetectorStatus } from '@/hooks/useDetectorStatus';
import { useVoiceRecorder } from '@/hooks/useVoiceRecorder';
import { useMonitorService } from '@/monitor/useMonitorService';
import {
  isMonitorServiceEnabled,
  launchApp,
  openAccessibilitySettings,
  requestScreenShare,
  stopScreenShare,
} from '@/monitor/native';
import { EASE_OUT, SPRING, enter, fadeIn } from '@/motion';
import { useSpeechModel } from '@/speech/model';
import { useSettings } from '@/settings/SettingsContext';
import { showMessage } from '@/utils/confirm';
import { useTheme } from '@/theme';
import { typography } from '@/typography';

type IconName = React.ComponentProps<typeof Ionicons>['name'];
type Kind = ScanInput['kind'];
type ScanTab = 'live' | Kind;

interface StagedItem {
  kind: Kind;
  uri?: string;
  text?: string;
  name?: string;
  size?: number;
}

const TABS: { kind: ScanTab; icon: IconName; activeIcon: IconName; label: string; noun: string }[] = [
  { kind: 'live', icon: 'radio-outline', activeIcon: 'radio', label: 'Live', noun: 'live' },
  { kind: 'video', icon: 'videocam-outline', activeIcon: 'videocam', label: 'Video', noun: 'video' },
  { kind: 'image', icon: 'image-outline', activeIcon: 'image', label: 'Photo', noun: 'photo' },
  { kind: 'audio', icon: 'mic-outline', activeIcon: 'mic', label: 'Sound', noun: 'sound' },
  { kind: 'text', icon: 'document-text-outline', activeIcon: 'document-text', label: 'Text', noun: 'text' },
];

function formatSize(bytes?: number): string {
  if (!bytes || bytes <= 0) return '';
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

function formatDuration(ms: number): string {
  const totalSeconds = Math.max(0, Math.floor(ms / 1000));
  const mins = Math.floor(totalSeconds / 60);
  const secs = totalSeconds % 60;
  return `${mins}:${String(secs).padStart(2, '0')}`;
}

/** The steps a live check will take, shown before the first one runs. */
function plannedLiveProcess(): DetectionProcess {
  let planned: DetectionProcess = { at: 0, steps: [] };
  trackProcess('live', (next) => { planned = next; });
  return planned;
}
const PLANNED_LIVE = plannedLiveProcess();

export default function ScanScreen() {
  const theme = useTheme();
  const router = useRouter();
  const routeParams = useLocalSearchParams<{ attach?: string }>();
  const handledAttachment = useRef<string | null>(null);
  const { settings, update } = useSettings();
  const { problem } = useDetectorStatus();
  const recorder = useVoiceRecorder();
  const monitorStatus = useMonitorService();

  const [selected, setSelected] = useState<ScanTab>('live');
  const [segmentWidth, setSegmentWidth] = useState(0);
  const reduceMotion = useReduceMotion();
  const indicatorPosition = useSharedValue(0);
  const stageProgress = useSharedValue(1);
  const selectedIndex = TABS.findIndex((tab) => tab.kind === selected);
  const [pickerVisible, setPickerVisible] = useState(false);
  const [stagedMap, setStagedMap] = useState<Partial<Record<Kind, StagedItem>>>({});
  const [running, setRunning] = useState(false);
  const [process, setProcess] = useState<DetectionProcess | null>(null);
  const [resultId, setResultId] = useState<string | null>(null);
  const liveProcess = useLiveProcess();
  const speechModel = useSpeechModel();
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    const position = selectedIndex * segmentWidth;
    indicatorPosition.set(reduceMotion ? position : withSpring(position, { ...SPRING, overshootClamping: true }));
  }, [selectedIndex, segmentWidth, reduceMotion, indicatorPosition]);

  useEffect(() => {
    if (reduceMotion) {
      stageProgress.set(1);
      return;
    }
    stageProgress.set(0);
    stageProgress.set(withTiming(1, { duration: 220, easing: EASE_OUT }));
  }, [selected, reduceMotion, stageProgress]);

  const indicatorStyle = useAnimatedStyle(() => ({ transform: [{ translateX: indicatorPosition.get() }] }));
  const stageStyle = useAnimatedStyle(() => ({
    opacity: 0.5 + stageProgress.get() * 0.5,
    transform: [{ translateY: (1 - stageProgress.get()) * 7 }],
  }));

  const busy = running || recorder.recording;

  const currentStaged = selected === 'live' ? undefined : stagedMap[selected];
  const hasContent = selected === 'text' ? !!currentStaged?.text?.trim() : !!currentStaged?.uri;
  const canRun = hasContent && !problem;

  const removeStaged = (kind: Kind) => {
    setStagedMap((prev) => {
      const next = { ...prev };
      delete next[kind];
      return next;
    });
  };

  const pick = async (kind: Kind) => {
    try {
    if (kind === 'image') {
      const uri = await pickImage();
      if (uri) {
        setStagedMap((prev) => ({
          ...prev,
          image: { kind: 'image', uri, name: uri.split('/').pop() ?? 'Photo' },
        }));
      }
    } else if (kind === 'video') {
      const v = await pickVideo();
      if (v) {
        setStagedMap((prev) => ({
          ...prev,
          video: { kind: 'video', uri: v.uri, name: v.name, size: v.size },
        }));
      }
    } else if (kind === 'audio') {
      const a = await pickAudioFile();
      if (a) {
        setStagedMap((prev) => ({
          ...prev,
          audio: { kind: 'audio', uri: a.uri, name: a.name, size: a.size },
        }));
      }
    }
    } catch (error) {
      showMessage('Attachment', error instanceof Error ? error.message : 'Could not attach this file.');
    }
  };

  useEffect(() => {
    const kind = routeParams.attach;
    if (!kind) { handledAttachment.current = null; return; }
    if (handledAttachment.current === kind || !['live', 'image', 'video', 'audio', 'text'].includes(kind)) return;
    setSelected(kind as ScanTab);
    // Open the real system picker only after the Scan route has mounted.
    const timer = setTimeout(() => {
      handledAttachment.current = kind;
      router.setParams({ attach: undefined });
      if (kind !== 'text' && kind !== 'live') void pick(kind as Kind);
    }, 250);
    return () => clearTimeout(timer);
    // The picker must run once for this deep link, not after every staged change.
  }, [routeParams.attach, router]);

  const record = async () => {
    if (recorder.recording) {
      const r = await recorder.stop().catch(() => null);
      if (r?.uri) {
        setStagedMap((prev) => ({
          ...prev,
          audio: { kind: 'audio', uri: r.uri, name: 'Voice recording' },
        }));
      }
      return;
    }
    try {
      await recorder.start();
    } catch (e) {
      showMessage('Microphone', e instanceof Error ? e.message : 'Recording failed.');
    }
  };

  const handleLaunchLiveScan = async (app: SelectedLiveTarget) => {
    if (Platform.OS === 'web') {
      showMessage('Android only', 'Live scanning works in the Android app.');
      return;
    }

    const enabled = isMonitorServiceEnabled();
    if (!enabled) {
      Alert.alert(
        'Accessibility permission needed',
        `Maalam needs Accessibility permission to check what is on the screen while ${app.label} is open.`,
        [
          { text: 'Cancel', style: 'cancel' },
          { text: 'Open Settings', onPress: openAccessibilitySettings },
        ]
      );
      return;
    }

    const exists = settings.monitoredApps.some((a) => a.packageName === app.packageName);
    if (!exists) {
      const updated = [...settings.monitoredApps, { packageName: app.packageName, label: app.label }];
      await update('monitoredApps', updated);
    }
    if (!settings.monitoringEnabled) {
      await update('monitoringEnabled', true);
    }

    const launched = await launchApp(app.packageName);
    if (!launched) {
      showMessage('Could not open the app', `Check that ${app.label} is still installed.`);
    }
  };

  const handleSelectApp = (app: SelectedLiveTarget) => {
    setPickerVisible(false);
    void handleLaunchLiveScan(app);
  };

  const handleSelectScreen = () => {
    setPickerVisible(false);
    void startLiveScreenScan();
  };

  const startLiveScreenScan = async () => {
    if (Platform.OS === 'web') {
      showMessage('Android only', 'Live scanning works in the Android app.');
      return;
    }

    try {
      // Android treats another app's sound as recording. Without it, only the picture is checked.
      if (speechModel.status === 'ready') await requestRecordingPermissionsAsync().catch(() => null);
      await requestScreenShare();
    } catch (error) {
      showMessage('Could not start screen share', error instanceof Error ? error.message : 'Please try again.');
    }
  };

  const run = async () => {
    if (selected === 'live') return;
    const staged = stagedMap[selected];
    if (!staged || running) return;
    const controller = new AbortController();
    abortRef.current = controller;
    setRunning(true);
    setResultId(null);
    let steps: DetectionProcess | null = null;
    let croppedFindings: Awaited<ReturnType<typeof cropFindingRegions>> = [];
    let persisted = false;
    try {
      const result = await analyzeContent(
        { kind: staged.kind, uri: staged.uri, text: staged.text },
        settings,
        controller.signal,
        (next) => {
          steps = next;
          if (!controller.signal.aborted) setProcess(next);
        }
      );
      const id = newId();
      const mediaUri = staged.uri ? await copyIntoScans(staged.uri, id) : null;
      croppedFindings = staged.kind === 'image' ? await cropFindingRegions(mediaUri ?? undefined, result.findings) : result.findings;
      await insertScan({
        id,
        kind: staged.kind,
        mediaUri,
        text: staged.kind === 'text' ? staged.text ?? '' : null,
        verdict: result.verdict,
        confidence: result.confidence,
        summary: result.summary,
        findings: croppedFindings,
        provider: 'scrollshield',
        feedback: null,
        process: steps,
        createdAt: Date.now(),
      });
      persisted = true;
      removeStaged(selected);
      setResultId(id);
    } catch (e) {
      if (controller.signal.aborted) setProcess(null);
      else {
        const message = e instanceof Error ? e.message : 'Please try again.';
        setProcess((shown) => shown && failProcess(shown, message));
        showMessage('Scan failed', message);
      }
    } finally {
      if (!persisted) await deleteFindingCrops(croppedFindings);
      setRunning(false);
      abortRef.current = null;
    }
  };

  const activeTabMeta = TABS.find((t) => t.kind === selected) ?? TABS[0];

  return (
    <ScrollView
      style={{ backgroundColor: theme.background }}
      contentContainerStyle={styles.scroll}
      keyboardShouldPersistTaps="handled"
    >
      <Animated.View entering={enter(0)} style={styles.header}>
        <View style={styles.headerTop}>
          <Text style={[styles.title, { color: theme.text }]}>Scan</Text>
          <IconButton icon="options-outline" label="Detector settings" variant="ghost" onPress={() => router.push('/detector-settings' as Href)} />
        </View>
        <Text style={[styles.subtitle, { color: theme.textSecondary }]}>
          Check a video, photo, sound or message, and see each step of the check.
        </Text>
      </Animated.View>

      {/* Warning Card if AI provider is not ready */}
      {problem && (
        <Animated.View
          entering={fadeIn()}
          style={[styles.warnCard, { backgroundColor: theme.card, borderColor: theme.warning }]}
        >
          <Ionicons name="alert-circle-outline" size={22} color={theme.warning} />
          <Text style={[styles.flex, { color: theme.text, fontSize: 13, lineHeight: 18 }]}>
            {problem}
          </Text>
          <Button
            label="Configure"
            variant="secondary"
            onPress={() => router.push('/detector-settings' as Href)}
            style={styles.compactBtn}
          />
        </Animated.View>
      )}

      {/* iOS Segmented Control */}
      <Animated.View entering={enter(1)}>
        <View
          accessibilityRole="tablist"
          onLayout={({ nativeEvent }) => setSegmentWidth(Math.max(0, (nativeEvent.layout.width - 6 - StyleSheet.hairlineWidth * 2) / TABS.length))}
          style={[styles.segmentedControl, { backgroundColor: theme.card, borderColor: theme.border }]}
        >
          {segmentWidth > 0 && (
            <Animated.View
              pointerEvents="none"
              accessible={false}
              style={[
                styles.selectionIndicator,
                { width: segmentWidth, backgroundColor: theme.background, borderColor: theme.border },
                indicatorStyle,
              ]}
            />
          )}
          {TABS.map((tab) => {
            const active = selected === tab.kind;
            const hasItem =
              tab.kind === 'live'
                ? false
                : tab.kind === 'text'
                ? !!stagedMap.text?.text?.trim()
                : !!stagedMap[tab.kind]?.uri;

            return (
              <SmoothPressable
                key={tab.kind}
                accessibilityRole="tab"
                accessibilityLabel={`${tab.label} scan${hasItem ? ', item ready' : ''}`}
                accessibilityState={{ selected: active }}
                disabled={busy}
                onPress={() => setSelected(tab.kind)}
                style={styles.segment}
              >
                <Ionicons
                  name={active ? tab.activeIcon : tab.icon}
                  size={15}
                  color={
                    tab.kind === 'live' && active
                      ? theme.danger
                      : active
                      ? theme.tint
                      : theme.textSecondary
                  }
                />
                <Text
                  style={[
                    styles.segmentText,
                    {
                      color:
                        tab.kind === 'live' && active
                          ? theme.danger
                          : active
                          ? theme.text
                          : theme.textSecondary,
                      fontWeight: active ? '700' : '500',
                    },
                  ]}
                >
                  {tab.label}
                </Text>
                {tab.kind === 'live' && monitorStatus.sharing && (
                  <View style={[styles.segmentDot, { backgroundColor: theme.success }]} />
                )}
                {hasItem && !active && tab.kind !== 'live' && (
                  <View style={[styles.segmentDot, { backgroundColor: theme.tint }]} />
                )}
              </SmoothPressable>
            );
          })}
        </View>
      </Animated.View>

      {process && selected !== 'live' && (
        <View style={[styles.card, styles.processCard, { backgroundColor: theme.card, borderColor: theme.border }]}>
          <Text accessibilityRole="header" style={[typography.sectionTitle, { color: theme.text }]}>
            {running ? 'Checking now' : resultId ? 'Check finished' : 'Check stopped'}
          </Text>
          <ProcessTimeline process={process} />
          {!running && resultId && (
            <Button
              label="See full result"
              icon="document-text-outline"
              onPress={() => router.push(`/scans/${resultId}` as Href)}
            />
          )}
          {running ? (
            <Button label="Cancel" variant="secondary" onPress={() => abortRef.current?.abort()} />
          ) : (
            <Button
              label={resultId ? 'Scan another' : 'Back'}
              variant="secondary"
              onPress={() => { setProcess(null); setResultId(null); }}
            />
          )}
        </View>
      )}

      {/* Stage Container - Purpose built for each medium */}
      {(!process || selected === 'live') && (<>
      <Animated.View style={[styles.stageContainer, stageStyle]}>
        {/* LIVE SCAN TAB */}
        {selected === 'live' && (
          <View style={[styles.card, styles.liveCard, { backgroundColor: theme.card, borderColor: theme.border }]}>
            <View>
              <Text style={[styles.liveTitle, { color: theme.text }]}>
                {monitorStatus.sharing ? 'Live check is running' : 'Check while you watch'}
              </Text>
              <Text style={[styles.liveDescription, { color: theme.textSecondary }]}>
                {monitorStatus.sharing
                  ? 'Open the video now. Each step fills in below and in the Maalam bubble.'
                  : speechModel.status === 'ready'
                  ? 'Share your screen, then play a video. Maalam checks the picture, text and speech.'
                  : 'Share your screen, then play a video. Maalam checks the picture and text. Download the speech model below to include speech.'}
              </Text>
            </View>
            {monitorStatus.sharing ? (
              <Button label="Stop" icon="stop-circle-outline" variant="destructive" onPress={() => stopScreenShare()} style={styles.mainScanButton} />
            ) : (
              <Button label="Share screen and start" icon="play-outline" onPress={() => void startLiveScreenScan()} style={styles.mainScanButton} />
            )}
            <Button label="Watch one app instead" icon="apps-outline" variant="secondary" onPress={() => setPickerVisible(true)} />
          </View>
        )}

        {/* IMAGE TAB */}
        {selected === 'image' && (
          <View>
            {!currentStaged?.uri ? (
              <SmoothPressable
                accessibilityRole="button"
                accessibilityLabel="Choose photo from library"
                disabled={busy}
                onPress={() => void pick('image')}
                style={({ pressed }) => [
                  styles.card,
                  styles.emptyCard,
                  {
                    backgroundColor: theme.card,
                    borderColor: theme.border,
                    opacity: pressed ? 0.9 : 1,
                  },
                ]}
              >
                <View style={[styles.iconCircle, { backgroundColor: theme.buttonSecondary }]}>
                  <Ionicons name="images-outline" size={34} color={theme.tint} />
                </View>
                <Text style={[styles.cardTitle, { color: theme.text }]}>
                  Choose a photo
                </Text>
                <Text style={[styles.cardDescription, { color: theme.textSecondary }]}>
                  Maalam looks for signs of AI and reads any text in it.
                </Text>
                <View style={[styles.cardCTA, { backgroundColor: theme.buttonPrimary, opacity: busy ? 0.5 : 1 }]}>
                  <Ionicons name="images-outline" size={20} color="#FFFFFF" accessible={false} />
                  <Text style={styles.cardCTALabel}>Choose photo</Text>
                </View>
              </SmoothPressable>
            ) : (
              <View style={[styles.card, styles.stagedCard, { backgroundColor: theme.card, borderColor: theme.border }]}>
                <View style={styles.imageWrapper}>
                  <Image
                    source={{ uri: currentStaged.uri }}
                    style={styles.previewImage}
                    resizeMode="cover"
                  />
                  <View style={styles.imageFloatingBar}>
                    <SmoothPressable
                      accessibilityRole="button"
                      accessibilityLabel="Replace photo"
                      onPress={() => void pick('image')}
                      disabled={busy}
                      style={styles.glassButton}
                    >
                      <Ionicons name="swap-horizontal" size={14} color="#FFFFFF" />
                      <Text style={styles.glassButtonText}>Replace</Text>
                    </SmoothPressable>
                    <SmoothPressable
                      accessibilityRole="button"
                      accessibilityLabel="Remove photo"
                      onPress={() => removeStaged('image')}
                      disabled={busy}
                      style={[styles.glassButton, styles.glassButtonDanger]}
                    >
                      <Ionicons name="trash-outline" size={14} color="#FFFFFF" />
                      <Text style={styles.glassButtonText}>Remove</Text>
                    </SmoothPressable>
                  </View>
                </View>
                <View style={styles.mediaDetailsRow}>
                  <View style={styles.flex}>
                    <Text style={[styles.fileName, { color: theme.text }]} numberOfLines={1}>
                      {currentStaged.name ?? 'Selected photo'}
                    </Text>
                    <View style={styles.statusRow}>
                      <Ionicons name="checkmark-circle" size={14} color={theme.success} />
                      <Text style={[styles.statusText, { color: theme.success }]}>
                        Ready to check
                      </Text>
                    </View>
                  </View>
                </View>
              </View>
            )}
          </View>
        )}

        {/* VIDEO TAB */}
        {selected === 'video' && (
          <View>
            {!currentStaged?.uri ? (
              <SmoothPressable
                accessibilityRole="button"
                accessibilityLabel="Choose video clip"
                disabled={busy}
                onPress={() => void pick('video')}
                style={({ pressed }) => [
                  styles.card,
                  styles.emptyCard,
                  {
                    backgroundColor: theme.card,
                    borderColor: theme.border,
                    opacity: pressed ? 0.9 : 1,
                  },
                ]}
              >
                <View style={[styles.iconCircle, { backgroundColor: theme.buttonSecondary }]}>
                  <Ionicons name="videocam-outline" size={34} color={theme.tint} />
                </View>
                <Text style={[styles.cardTitle, { color: theme.text }]}>
                  Choose a video
                </Text>
                <Text style={[styles.cardDescription, { color: theme.textSecondary }]}>
                  Maalam checks the picture, on-screen text and speech for AI and scam signs.
                </Text>
                <View style={[styles.cardCTA, { backgroundColor: theme.buttonPrimary, opacity: busy ? 0.5 : 1 }]}>
                  <Ionicons name="videocam-outline" size={20} color="#FFFFFF" accessible={false} />
                  <Text style={styles.cardCTALabel}>Choose video</Text>
                </View>
              </SmoothPressable>
            ) : (
              <View style={[styles.card, styles.stagedCard, { backgroundColor: theme.card, borderColor: theme.border }]}>
                <View style={styles.fileRow}>
                  <View style={[styles.fileSquareIcon, { backgroundColor: theme.buttonSecondary }]}>
                    <Ionicons name="videocam" size={28} color={theme.tint} />
                  </View>
                  <View style={styles.flex}>
                    <Text style={[styles.fileName, { color: theme.text }]} numberOfLines={1}>
                      {currentStaged.name ?? 'Video clip'}
                    </Text>
                    <Text style={{ color: theme.textSecondary, fontSize: 13, marginTop: 2 }}>
                      {formatSize(currentStaged.size) || 'Video clip ready'}
                    </Text>
                  </View>
                </View>
                <View style={styles.actionButtonGroup}>
                  <Button
                    label="Replace"
                    icon="swap-horizontal"
                    variant="secondary"
                    disabled={busy}
                    onPress={() => void pick('video')}
                    style={styles.flex}
                  />
                  <Button
                    label="Remove"
                    icon="trash-outline"
                    variant="destructiveSecondary"
                    disabled={busy}
                    onPress={() => removeStaged('video')}
                    style={styles.flex}
                  />
                </View>
              </View>
            )}
          </View>
        )}

        {/* AUDIO TAB */}
        {selected === 'audio' && (
          <View>
            {!currentStaged?.uri ? (
              <View style={[styles.card, { backgroundColor: theme.card, borderColor: theme.border, padding: 20 }]}>
                {/* Voice Recorder Section */}
                <View style={styles.audioRecordSection}>
                  <SmoothPressable
                    accessibilityRole="button"
                    accessibilityLabel={
                      recorder.recording
                        ? `Stop recording, ${formatDuration(recorder.durationMs)} elapsed`
                        : 'Start voice recording'
                    }
                    disabled={busy && !recorder.recording}
                    onPress={() => void record()}
                    style={[
                      styles.recordRing,
                      {
                        borderColor: recorder.recording ? theme.danger : theme.tint,
                        backgroundColor: recorder.recording ? (theme.danger + '18') : theme.buttonSecondary,
                      },
                    ]}
                  >
                    <View
                      style={[
                        styles.recordCenter,
                        {
                          backgroundColor: recorder.recording ? theme.danger : theme.tint,
                          borderRadius: recorder.recording ? 6 : 26,
                          width: recorder.recording ? 22 : 52,
                          height: recorder.recording ? 22 : 52,
                        },
                      ]}
                    >
                      {!recorder.recording && <Ionicons name="mic" size={26} color="#FFFFFF" />}
                    </View>
                  </SmoothPressable>
                  <Text
                    style={[
                      styles.recordTimer,
                      { color: recorder.recording ? theme.danger : theme.text },
                    ]}
                  >
                    {recorder.recording ? formatDuration(recorder.durationMs) : 'Tap to record'}
                  </Text>
                  <Text style={[styles.cardDescription, { color: theme.textSecondary, marginTop: -2 }]}>
                    {recorder.recording
                      ? 'Tap the square to finish'
                      : 'Maalam writes down the speech and looks for scam signs.'}
                  </Text>
                </View>

                {/* Apple Inset Divider */}
                {!recorder.recording && (
                  <>
                    <View style={styles.orDivider}>
                      <View style={[styles.dividerBar, { backgroundColor: theme.border }]} />
                      <Text style={[styles.orText, { color: theme.textSecondary }]}>OR</Text>
                      <View style={[styles.dividerBar, { backgroundColor: theme.border }]} />
                    </View>

                    <Button
                      label="Choose sound file"
                      icon="folder-open-outline"
                      variant="secondary"
                      disabled={busy}
                      onPress={() => void pick('audio')}
                      style={{ width: '100%' }}
                    />
                  </>
                )}
              </View>
            ) : (
              <View style={[styles.card, styles.stagedCard, { backgroundColor: theme.card, borderColor: theme.border }]}>
                <View style={styles.fileRow}>
                  <View style={{ flex: 1, gap: 8 }}>
                    <Text style={[styles.fileName, { color: theme.text }]} numberOfLines={1}>
                      {currentStaged.name ?? 'Audio clip'}
                    </Text>
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
                      <AudioChip uri={currentStaged.uri} isUser={false} />
                      {!!currentStaged.size && (
                        <Text style={{ color: theme.textSecondary, fontSize: 13 }}>
                          {formatSize(currentStaged.size)}
                        </Text>
                      )}
                    </View>
                  </View>
                </View>
                <View style={styles.actionButtonGroup}>
                  <Button
                    label="Re-record"
                    icon="mic-outline"
                    variant="secondary"
                    disabled={busy}
                    onPress={() => void record()}
                    style={styles.flex}
                  />
                  <Button
                    label="Remove"
                    icon="trash-outline"
                    variant="destructiveSecondary"
                    disabled={busy}
                    onPress={() => removeStaged('audio')}
                    style={styles.flex}
                  />
                </View>
              </View>
            )}
          </View>
        )}

        {/* TEXT TAB */}
        {selected === 'text' && (
          <View style={[styles.card, { backgroundColor: theme.card, borderColor: theme.border, padding: 14 }]}>
            <TextInput
              accessibilityLabel="Message or text to scan"
              multiline
              numberOfLines={6}
              maxLength={5000}
              editable={!busy}
              placeholder="Paste a message, post or link"
              placeholderTextColor={theme.textSecondary}
              onChangeText={(v) =>
                setStagedMap((prev) => ({
                  ...prev,
                  text: { kind: 'text', text: v },
                }))
              }
              value={currentStaged?.text ?? ''}
              style={[
                styles.textInputArea,
                {
                  color: theme.text,
                  backgroundColor: theme.inputBackground,
                  borderColor: theme.border,
                },
              ]}
            />
            <View style={styles.textFooterRow}>
              <Text style={[styles.counterText, { color: theme.textSecondary }]}>
                {(currentStaged?.text?.length ?? 0).toLocaleString()} / 5,000 characters
              </Text>
              {!!currentStaged?.text && (
                <SmoothPressable
                  accessibilityRole="button"
                  accessibilityLabel="Clear entered text"
                  disabled={busy}
                  onPress={() =>
                    setStagedMap((prev) => ({
                      ...prev,
                      text: { kind: 'text', text: '' },
                    }))
                  }
                  hitSlop={8}
                >
                  <Text style={{ color: theme.tint, fontSize: 13, fontWeight: '600' }}>
                    Clear
                  </Text>
                </SmoothPressable>
              )}
            </View>
          </View>
        )}
      </Animated.View>

      {selected !== 'live' && (
        <Animated.View entering={enter(3)} style={styles.ctaContainer}>
          {(hasContent || selected === 'text') && (
            <Button
              label={`Check ${activeTabMeta.noun}`}
              icon="scan-outline"
              disabled={!canRun || running}
              onPress={() => void run()}
              style={styles.mainScanButton}
            />
          )}
          <Text style={[styles.privacyCaptionText, { color: theme.textSecondary }]}>
            Checked on this phone. Nothing is uploaded.
          </Text>
        </Animated.View>
      )}

      </>)}

      {selected !== 'image' && selected !== 'text' && speechModel.status !== 'ready' && !process && (
        <View style={[styles.card, styles.processCard, { backgroundColor: theme.card, borderColor: theme.border }]}>
          <SpeechModelCard />
        </View>
      )}

      {selected === 'live' && (
        <View style={[styles.card, styles.processCard, { backgroundColor: theme.card, borderColor: theme.border }]}>
          <View>
            <Text accessibilityRole="header" style={[typography.sectionTitle, { color: theme.text }]}>
              {liveProcess ? 'Latest live check' : 'What each check does'}
            </Text>
            <Text style={[typography.caption, { color: theme.textSecondary }]}>
              {liveProcess
                ? `${Platform.OS === 'web' ? 'Sample data · ' : ''}${new Date(liveProcess.at).toLocaleTimeString()}`
                : 'The steps fill in here and in the Maalam bubble while a live scan runs.'}
            </Text>
          </View>
          <ProcessTimeline process={liveProcess ?? PLANNED_LIVE} />
        </View>
      )}

      {/* App & Screen Picker Sheet */}
      <LiveScanPickerModal
        visible={pickerVisible}
        onClose={() => setPickerVisible(false)}
        onSelectApp={handleSelectApp}
        onSelectScreen={handleSelectScreen}
      />
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  processCard: { padding: 16, gap: 14 },
  scroll: {
    padding: 16,
    gap: 16,
    paddingBottom: 36,
  },
  flex: { flex: 1 },
  header: {
    gap: 4,
    marginTop: 4,
  },
  headerTop: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  title: {
    ...typography.screenTitle,
  },
  subtitle: {
    ...typography.body,
    marginTop: 2,
    lineHeight: 20,
  },
  warnCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    borderRadius: 16,
    borderWidth: 1,
    padding: 12,
  },
  compactBtn: {
    minHeight: 34,
    paddingVertical: 6,
    paddingHorizontal: 12,
  },
  segmentedControl: {
    flexDirection: 'row',
    borderRadius: 12,
    borderWidth: StyleSheet.hairlineWidth,
    padding: 3,
  },
  segment: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
    paddingVertical: 9,
    borderRadius: 9,
    position: 'relative',
  },
  selectionIndicator: {
    position: 'absolute',
    top: 3,
    bottom: 3,
    left: 3,
    borderRadius: 9,
    borderWidth: StyleSheet.hairlineWidth,
    boxShadow: '0 1px 4px rgba(0,0,0,0.12)',
  },
  segmentText: {
    fontSize: 12,
  },
  segmentDot: {
    position: 'absolute',
    top: 6,
    right: 6,
    width: 6,
    height: 6,
    borderRadius: 3,
  },
  stageContainer: {},
  card: {
    borderRadius: 16,
    borderWidth: StyleSheet.hairlineWidth,
  },
  liveCard: {
    padding: 18,
    gap: 16,
  },
  liveTitle: {
    ...typography.cardTitle,
  },
  liveDescription: {
    ...typography.caption,
    marginTop: 1,
  },
  emptyCard: {
    alignItems: 'center',
    justifyContent: 'center',
    padding: 24,
    gap: 10,
  },
  stagedCard: {
    padding: 14,
    gap: 12,
  },
  iconCircle: {
    width: 64,
    height: 64,
    borderRadius: 32,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 4,
  },
  cardTitle: {
    fontSize: 17,
    fontWeight: '700',
    textAlign: 'center',
  },
  cardDescription: {
    fontSize: 14,
    lineHeight: 20,
    textAlign: 'center',
    maxWidth: 320,
  },
  cardCTA: {
    marginTop: 8,
    width: '100%',
    maxWidth: 240,
    minHeight: 48,
    borderRadius: 12,
    paddingVertical: 12,
    paddingHorizontal: 16,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  cardCTALabel: {
    color: '#FFFFFF',
    fontSize: 16,
    fontWeight: '600',
    textAlign: 'center',
    flexShrink: 1,
  },
  imageWrapper: {
    width: '100%',
    height: 220,
    borderRadius: 14,
    overflow: 'hidden',
    position: 'relative',
    backgroundColor: 'rgba(0,0,0,0.04)',
  },
  previewImage: {
    width: '100%',
    height: '100%',
    borderRadius: 14,
  },
  imageFloatingBar: {
    position: 'absolute',
    top: 10,
    right: 10,
    flexDirection: 'row',
    gap: 8,
  },
  glassButton: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 18,
    backgroundColor: 'rgba(0, 0, 0, 0.65)',
  },
  glassButtonDanger: {
    backgroundColor: 'rgba(180, 35, 35, 0.82)',
  },
  glassButtonText: {
    color: '#FFFFFF',
    fontSize: 12,
    fontWeight: '600',
  },
  mediaDetailsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 4,
    paddingTop: 4,
  },
  fileName: {
    fontSize: 14,
    fontWeight: '600',
  },
  statusRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    marginTop: 2,
  },
  statusText: {
    fontSize: 12,
    fontWeight: '500',
  },
  fileRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  fileSquareIcon: {
    width: 48,
    height: 48,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  actionButtonGroup: {
    flexDirection: 'row',
    gap: 10,
    marginTop: 4,
  },
  audioRecordSection: {
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingVertical: 8,
  },
  recordRing: {
    width: 80,
    height: 80,
    borderRadius: 40,
    borderWidth: 3,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 4,
  },
  recordCenter: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  recordTimer: {
    fontSize: 19,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  orDivider: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    marginVertical: 10,
  },
  dividerBar: {
    flex: 1,
    height: StyleSheet.hairlineWidth,
  },
  orText: {
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: 0.8,
  },
  textInputArea: {
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 14,
    paddingHorizontal: 14,
    paddingVertical: 12,
    fontSize: 15,
    minHeight: 140,
    textAlignVertical: 'top',
    lineHeight: 22,
  },
  textFooterRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 4,
    paddingTop: 8,
  },
  counterText: {
    fontSize: 12,
    fontVariant: ['tabular-nums'],
  },
  ctaContainer: {
    gap: 10,
    marginTop: 2,
  },
  mainScanButton: {
    minHeight: 52,
    borderRadius: 14,
  },
  privacyCaptionText: {
    ...typography.caption,
    textAlign: 'center',
  },
});
