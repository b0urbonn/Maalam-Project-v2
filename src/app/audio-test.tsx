import Ionicons from '@expo/vector-icons/Ionicons';
import { requestRecordingPermissionsAsync } from 'expo-audio';
import { useRouter } from 'expo-router';
import React, { useEffect, useState } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { Button } from '@/components/Button';
import { Section } from '@/components/Section';
import { audioTestVerdict, type AudioTestResult, type AudioTestVerdict } from '@/monitor/audioTest';
import {
  getAudioCaptureTestState,
  launchApp,
  startAudioCaptureTest,
  stopAudioCaptureTest,
  supportsAudioCaptureTest,
} from '@/monitor/native';
import { useSettings } from '@/settings/SettingsContext';
import { useTheme, type Theme } from '@/theme';
import { showMessage } from '@/utils/confirm';

const VERDICTS: Record<
  AudioTestVerdict,
  { label: string; detail: string; icon: React.ComponentProps<typeof Ionicons>['name'] }
> = {
  captured: {
    label: 'Sound captured',
    detail: 'Maalam can hear this app, so live transcription is possible.',
    icon: 'checkmark-circle',
  },
  silent: {
    label: 'No sound captured',
    detail: 'Media was playing, but nothing reached Maalam. The app probably blocks capture. Repeat with no other app playing to confirm.',
    icon: 'volume-mute',
  },
  inconclusive: {
    label: 'Inconclusive',
    detail: 'Little or no media was playing. Test again and keep a video with sound playing.',
    icon: 'help-circle',
  },
  error: { label: 'Test failed', detail: '', icon: 'alert-circle' },
};

const seconds = (ms: number) => `${(ms / 1000).toFixed(1)} s`;

/** Checks, app by app, whether Android lets Maalam capture playback audio. */
export default function AudioTestScreen() {
  const theme = useTheme();
  const router = useRouter();
  const { settings } = useSettings();
  const [state, setState] = useState(getAudioCaptureTestState);
  const [starting, setStarting] = useState(false);

  useEffect(() => {
    const timer = setInterval(() => setState(getAudioCaptureTestState()), 1000);
    return () => clearInterval(timer);
  }, []);

  const start = async (packageName: string, label: string) => {
    if (starting) return;
    setStarting(true);
    try {
      const permission = await requestRecordingPermissionsAsync();
      if (!permission.granted) {
        showMessage('Permission needed', 'Android requires the microphone permission to capture app audio. This test does not use the microphone.');
        return;
      }
      if (!(await startAudioCaptureTest(packageName))) return;
      setState(getAudioCaptureTestState());
      if (!(await launchApp(packageName))) {
        showMessage('Open the app yourself', `Maalam could not open ${label}. The test is running, so open it and play a video now.`);
      }
    } catch (error) {
      showMessage('Unable to start test', error instanceof Error ? error.message : 'Please try again.');
    } finally {
      setStarting(false);
    }
  };

  const text = { color: theme.textSecondary, lineHeight: 20 };

  if (!supportsAudioCaptureTest()) {
    return (
      <View style={[styles.scroll, { flex: 1, backgroundColor: theme.background }]}>
        <Text style={text}>This test needs the updated Android app on Android 10 or later.</Text>
      </View>
    );
  }

  return (
    <ScrollView style={{ flex: 1, backgroundColor: theme.background }} contentContainerStyle={styles.scroll}>
      <Section title="How to test" theme={theme}>
        <Text style={text}>
          1. Stop music and videos in other apps.{'\n'}
          2. Tap Test, then allow capture of the entire screen.{'\n'}
          3. Play a video with sound for 30 seconds in the app that opens.{'\n'}
          4. Return here for the result.
        </Text>
        <Text style={[text, { marginTop: 8 }]}>
          Only sound levels are saved. No audio is recorded or sent.
        </Text>
      </Section>

      {settings.monitoredApps.length === 0 && (
        <Section title="No apps chosen" theme={theme}>
          <Button label="Choose apps" icon="apps-outline" onPress={() => router.push('/protected-apps')} />
        </Section>
      )}

      {settings.monitoredApps.map((app) => {
        const running = state.running === app.packageName;
        const result = state.results[app.packageName];
        return (
          <Section key={app.packageName} title={app.label} theme={theme}>
            {result && !running && <ResultView result={result} theme={theme} />}
            {running && <Text style={[text, styles.gap]}>Listening… play a video with sound.</Text>}
            <Button
              label={running ? 'Stop test' : result ? 'Test again' : 'Test'}
              accessibilityLabel={`${running ? 'Stop testing' : 'Test'} ${app.label}`}
              icon={running ? 'stop' : 'volume-high-outline'}
              variant={running ? 'destructive' : 'secondary'}
              disabled={starting || (state.running !== null && !running)}
              onPress={() => (running ? stopAudioCaptureTest() : void start(app.packageName, app.label))}
            />
          </Section>
        );
      })}
    </ScrollView>
  );
}

function ResultView({ result, theme }: { result: AudioTestResult; theme: Theme }) {
  const verdict = audioTestVerdict(result);
  const { label, detail, icon } = VERDICTS[verdict];
  const color =
    verdict === 'captured' ? theme.success : verdict === 'inconclusive' ? theme.textSecondary : theme.danger;
  return (
    <View style={styles.gap}>
      <View style={styles.row}>
        <Ionicons name={icon} size={20} color={color} />
        <Text style={[styles.verdict, { color: theme.text }]}>{label}</Text>
      </View>
      <Text style={{ color: theme.textSecondary, lineHeight: 20 }}>
        {verdict === 'error' ? result.error : detail}
      </Text>
      <Text selectable style={[styles.meta, { color: theme.textSecondary }]}>
        Captured {seconds(result.soundMs)} of sound · media playing {seconds(result.playingMs)} · test{' '}
        {seconds(result.elapsedMs)} · peak {result.peak}
        {'\n'}App {result.appVersion || 'unknown'} · Android {result.androidVersion} · {result.device}
        {'\n'}{new Date(result.testedAt).toLocaleString()}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  scroll: { padding: 16, paddingBottom: 48 },
  gap: { marginBottom: 12, gap: 6 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  verdict: { fontSize: 16, fontWeight: '700' },
  meta: { fontSize: 12, lineHeight: 18 },
});
