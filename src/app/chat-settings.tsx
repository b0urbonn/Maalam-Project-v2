import Ionicons from '@expo/vector-icons/Ionicons';
import { useRouter } from 'expo-router';
import React, { useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Keyboard,
  Linking,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { AUTO_MODEL, listGeminiModels } from '@/ai/gemini';
import {
  getScrollShieldEngine,
  supportsScrollShield,
} from '@/ai/ScrollShieldEngine';
import { AnimatedSwitch } from '@/components/AnimatedSwitch';
import { Button } from '@/components/Button';
import { Dropdown, type DropdownOption } from '@/components/Dropdown';
import { LocalHardwareStatus } from '@/components/LocalHardwareStatus';
import { Section } from '@/components/Section';
import { clearAllConversations } from '@/db/conversations';
import { useLocalDevice, useSettings } from '@/settings/SettingsContext';
import type { LocalBackend } from '@/settings/storage';
import { useTheme, type Theme } from '@/theme';
import { confirmAction, showMessage } from '@/utils/confirm';

const BACKENDS: DropdownOption<LocalBackend>[] = [
  {
    value: 'auto',
    label: 'Auto (Recommended)',
    description: 'Uses ARM64 XNNPACK FP16 SIMD (~8–20 ms, instant startup)',
  },
  {
    value: 'gpu',
    label: 'GPU (OpenCL)',
    description: 'Hardware GPU acceleration for Stage 1 video frames',
  },
  {
    value: 'npu',
    label: 'NPU (NNAPI)',
    description: 'Android Neural Networks API accelerator; CPU fallback',
  },
  {
    value: 'cpu',
    label: 'CPU (XNNPACK)',
    description: '2-thread quantized SIMD processor execution',
  },
];

/** Detector & Chatbot AI settings. */
export default function ChatSettingsScreen() {
  const theme = useTheme();
  const router = useRouter();
  const { settings, update } = useSettings();
  const [promptDraft, setPromptDraft] = useState(settings.systemPrompt);
  const [savingPrompt, setSavingPrompt] = useState(false);
  const [promptSaved, setPromptSaved] = useState(false);

  const savePrompt = async () => {
    if (savingPrompt) return;
    setSavingPrompt(true);
    try {
      await update('systemPrompt', promptDraft);
      setPromptSaved(true);
      Keyboard.dismiss();
    } catch (error) {
      showMessage(
        'Unable to save prompt',
        error instanceof Error ? error.message : 'Please try again.'
      );
    } finally {
      setSavingPrompt(false);
    }
  };

  const confirmClear = () => {
    confirmAction(
      'Clear chat?',
      'All chatbot messages will be deleted.',
      'Clear',
      async () => {
        await clearAllConversations();
        router.back();
      }
    );
  };

  return (
    <ScrollView
      style={{ flex: 1, backgroundColor: theme.background }}
      contentContainerStyle={styles.scroll}
      keyboardShouldPersistTaps="handled"
    >
      <ScrollShieldSection theme={theme} />

      <CloudVerifierSection theme={theme} />

      <CloudChatbotSection theme={theme} />

      <Section title="Chatbot system prompt" theme={theme}>
        <TextInput
          style={[
            styles.input,
            styles.multiline,
            {
              backgroundColor: theme.inputBackground,
              borderColor: theme.border,
              color: theme.text,
            },
          ]}
          accessibilityLabel="System prompt"
          value={promptDraft}
          onChangeText={(text) => {
            setPromptDraft(text);
            setPromptSaved(false);
          }}
          editable={!savingPrompt}
          multiline
          placeholder="Customize how Maalam answers in Assistant chat."
          placeholderTextColor={theme.textSecondary}
        />
        <Button
          label={promptSaved ? 'Saved' : 'Save'}
          icon={promptSaved ? 'checkmark' : 'save-outline'}
          onPress={savePrompt}
          loading={savingPrompt}
          disabled={promptDraft === settings.systemPrompt}
          style={{ marginTop: 12 }}
        />
      </Section>

      <Button
        label="Clear chat history"
        icon="trash-outline"
        variant="destructiveSecondary"
        onPress={confirmClear}
        style={{ marginTop: 8 }}
      />
    </ScrollView>
  );
}

/** Built-in ScrollShield 2-Stage FP16 TFLite detector settings. */
function ScrollShieldSection({ theme }: { theme: Theme }) {
  const { settings, update } = useSettings();
  const { localDevice } = useLocalDevice();
  const [probe, setProbe] = useState<{
    backend: LocalBackend;
    delegate?: string;
    error?: string;
  } | null>(null);

  useEffect(() => {
    if (!supportsScrollShield) return;
    const backend = settings.localBackend;
    let cancelled = false;
    getScrollShieldEngine(backend)
      .then((eng) => {
        if (!cancelled) {
          setProbe({ backend, delegate: eng.getActiveDelegate() });
        }
      })
      .catch((e) => {
        if (!cancelled) {
          setProbe({
            backend,
            error: e instanceof Error ? e.message : String(e),
          });
        }
      });
    return () => {
      cancelled = true;
    };
  }, [settings.localBackend]);

  const currentProbe =
    probe?.backend === settings.localBackend ? probe : null;
  const engineState: 'loading' | 'ready' | 'error' = !supportsScrollShield
    ? 'ready'
    : !currentProbe
    ? 'loading'
    : currentProbe.error
    ? 'error'
    : 'ready';
  const activeDelegate = currentProbe?.delegate ?? '';
  const error = currentProbe?.error ?? null;

  if (!supportsScrollShield) {
    return (
      <Section title="ScrollShield Detector (On-Device)" theme={theme}>
        <Text style={{ color: theme.textSecondary, lineHeight: 20 }}>
          ScrollShield’s bundled 2-stage FP16 TFLite models run natively in the
          Android app across Live Monitor, Video, Image, Audio, and Text scans
          with zero download required.
        </Text>
      </Section>
    );
  }

  const device = localDevice.state === 'ready' ? localDevice.report : null;
  const backends = BACKENDS.filter(
    (option) =>
      option.value === 'auto' ||
      option.value === 'cpu' ||
      (option.value === 'npu' && !!device?.npuDetected) ||
      (option.value === 'gpu' && !!device?.gpuAvailable)
  );
  const selectedBackend = backends.some((o) => o.value === settings.localBackend)
    ? settings.localBackend
    : 'auto';

  return (
    <Section title="ScrollShield Detector (On-Device)" theme={theme}>
      <LocalHardwareStatus loaded={engineState === 'ready'} />

      <View
        style={[
          styles.badgeBox,
          { backgroundColor: theme.inputBackground, borderColor: theme.border },
        ]}
      >
        <View style={styles.badgeHeader}>
          <Ionicons
            name={
              engineState === 'error' ? 'alert-circle' : 'shield-checkmark'
            }
            size={18}
            color={engineState === 'error' ? theme.danger : theme.success}
          />
          <Text style={[styles.badgeTitle, { color: theme.text }]}>
            {engineState === 'loading'
              ? 'Initializing ScrollShield TFLite…'
              : engineState === 'error'
              ? 'Detector error'
              : `Built-in FP16 Bundle Ready${
                  activeDelegate ? ` (${activeDelegate})` : ''
                }`}
          </Text>
        </View>
        <Text style={[styles.badgeDetail, { color: theme.textSecondary }]}>
          Stage 1 Video & Deepfake Gate (3.21 MB) + Stage 2 Multimodal Harm &
          Scam Extractor (2.53 MB). Powers all scans and live screen protection
          100% offline (English + Tagalog/Taglish).
        </Text>
      </View>

      {engineState === 'loading' && (
        <ActivityIndicator color={theme.tint} style={{ marginTop: 8 }} />
      )}
      {error && (
        <Text style={{ color: theme.danger, marginTop: 8 }}>{error}</Text>
      )}

      <View style={{ marginTop: 12 }}>
        <Dropdown
          label="Inference delegate"
          value={selectedBackend}
          options={backends}
          onChange={(b) => void update('localBackend', b)}
          theme={theme}
        />
      </View>
    </Section>
  );
}

/** Optional self-hosted vision model (Ollama) second opinion for flagged frames. */
function CloudVerifierSection({ theme }: { theme: Theme }) {
  const { settings, update } = useSettings();
  const [endpointDraft, setEndpointDraft] = useState(settings.cloudEndpoint);
  const [modelDraft, setModelDraft] = useState(settings.cloudModel);

  return (
    <Section title="Cloud AI Second Opinion (Self-Hosted)" theme={theme}>
      <View style={{ flexDirection: 'row', alignItems: 'center' }}>
        <View style={{ flex: 1, paddingRight: 12 }}>
          <Text style={{ color: theme.text, fontSize: 15, fontWeight: '600' }}>
            Vision model check
          </Text>
          <Text style={{ color: theme.textSecondary, fontSize: 13, marginTop: 2 }}>
            Sends flagged frames to your own Ollama server on the same Wi-Fi
            (e.g. MacBook). Catches scams the on-device models miss. Off =
            100% on-device.
          </Text>
        </View>
        <AnimatedSwitch
          accessibilityLabel="Cloud AI second opinion"
          value={settings.cloudVerifierEnabled}
          onValueChange={(v) => void update('cloudVerifierEnabled', v)}
          trackColor={{ false: theme.border, true: theme.buttonPrimary }}
        />
      </View>
      {settings.cloudVerifierEnabled && (
        <View style={{ marginTop: 10, gap: 10 }}>
          <TextInput
            style={[styles.input, { backgroundColor: theme.inputBackground, borderColor: theme.border, color: theme.text }]}
            value={endpointDraft}
            onChangeText={setEndpointDraft}
            onBlur={() => void update('cloudEndpoint', endpointDraft.trim())}
            placeholder="http://192.168.1.10:11434"
            placeholderTextColor={theme.textSecondary}
            autoCapitalize="none"
            autoCorrect={false}
            keyboardType="url"
          />
          <TextInput
            style={[styles.input, { backgroundColor: theme.inputBackground, borderColor: theme.border, color: theme.text }]}
            value={modelDraft}
            onChangeText={setModelDraft}
            onBlur={() => void update('cloudModel', modelDraft.trim())}
            placeholder="qwen2.5vl:7b"
            placeholderTextColor={theme.textSecondary}
            autoCapitalize="none"
            autoCorrect={false}
          />
          <Text style={{ color: theme.textSecondary, fontSize: 12 }}>
            Server must run Ollama (ollama serve). Phone and server need the
            same Wi-Fi. First request after idle takes ~30–45 s while the
            model loads.
          </Text>
        </View>
      )}
    </Section>
  );
}

/** Gemini API key + model picker for Assistant Chatbot ONLY. */
function CloudChatbotSection({ theme }: { theme: Theme }) {
  const { settings, update } = useSettings();
  const [apiKeyDraft, setApiKeyDraft] = useState(settings.geminiApiKey);
  const [modelList, setModelList] = useState<{
    key: string;
    models?: string[];
    error?: string;
  } | null>(null);

  useEffect(() => {
    const key = settings.geminiApiKey;
    if (!key) return;
    let cancelled = false;
    listGeminiModels(key)
      .then((models) => !cancelled && setModelList({ key, models }))
      .catch((e) => {
        const error =
          e instanceof Error ? e.message : 'Failed to load models.';
        if (!cancelled) setModelList({ key, error });
      });
    return () => {
      cancelled = true;
    };
  }, [settings.geminiApiKey]);

  const current = modelList?.key === settings.geminiApiKey ? modelList : null;
  const loadingModels = !!settings.geminiApiKey && !current;
  const models = current?.models ?? [];

  const modelOptions: DropdownOption<string>[] = [
    {
      value: AUTO_MODEL,
      label: 'Auto (best available)',
      description: 'Matches each message; skips rate-limited models',
    },
    ...[...new Set([...models, settings.geminiModel])]
      .filter((m) => m !== AUTO_MODEL)
      .map((m) => ({ value: m, label: m })),
  ];

  return (
    <Section title="Chatbot AI (Gemini Cloud)" theme={theme}>
      <Text style={[styles.sectionNote, { color: theme.textSecondary }]}>
        Used exclusively for conversational replies in Maalam Assistant Chat.
        Media scans and live protection always run offline on ScrollShield.
      </Text>
      <Text style={[styles.label, { color: theme.text }]}>API key</Text>
      <TextInput
        style={[
          styles.input,
          {
            backgroundColor: theme.inputBackground,
            borderColor: theme.border,
            color: theme.text,
          },
        ]}
        accessibilityLabel="Gemini API key"
        value={apiKeyDraft}
        onChangeText={setApiKeyDraft}
        onBlur={() => void update('geminiApiKey', apiKeyDraft.trim())}
        placeholder="Paste your Gemini API key for Chatbot"
        placeholderTextColor={theme.textSecondary}
        secureTextEntry
        autoCapitalize="none"
        autoCorrect={false}
      />
      <Button
        label="Get API key"
        icon="open-outline"
        variant="secondary"
        onPress={() => Linking.openURL('https://aistudio.google.com/apikey')}
        style={{ marginTop: 8, alignSelf: 'flex-start' }}
      />

      <View style={{ marginTop: 12 }}>
        <Dropdown
          label="Chatbot model"
          value={settings.geminiModel}
          options={modelOptions}
          onChange={(m) => void update('geminiModel', m)}
          theme={theme}
        />
      </View>
      <Text style={[styles.hint, { color: theme.textSecondary }]}>
        Switches automatically if a model is rate-limited.
      </Text>
      {loadingModels && <ActivityIndicator color={theme.tint} />}
      {current?.error && (
        <Text style={{ color: theme.danger }}>{current.error}</Text>
      )}
      {!settings.geminiApiKey && (
        <Text style={[styles.hint, { color: theme.textSecondary }]}>
          Add an API key to enable conversational Assistant chat.
        </Text>
      )}
    </Section>
  );
}

const styles = StyleSheet.create({
  scroll: { padding: 16, paddingBottom: 48 },
  label: { fontSize: 15, fontWeight: '600', marginBottom: 6 },
  sectionNote: { fontSize: 13, lineHeight: 19, marginBottom: 12 },
  badgeBox: {
    borderWidth: 1,
    borderRadius: 12,
    padding: 12,
    gap: 6,
  },
  badgeHeader: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  badgeTitle: { fontSize: 14, fontWeight: '700' },
  badgeDetail: { fontSize: 13, lineHeight: 18 },
  input: {
    borderWidth: 1,
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 15,
  },
  multiline: { minHeight: 80, textAlignVertical: 'top' },
  hint: { fontSize: 13, marginTop: 8 },
});
