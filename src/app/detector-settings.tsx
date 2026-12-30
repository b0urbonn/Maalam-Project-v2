import Ionicons from '@expo/vector-icons/Ionicons';
import { useRouter } from 'expo-router';
import React, { useEffect, useState } from 'react';
import {
  ActivityIndicator,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import {
  getScrollShieldEngine,
  supportsScrollShield,
} from '@/ai/ScrollShieldEngine';
import { Button } from '@/components/Button';
import { Dropdown, type DropdownOption } from '@/components/Dropdown';
import { LocalHardwareStatus } from '@/components/LocalHardwareStatus';
import { Section } from '@/components/Section';
import { SpeechModelCard } from '@/components/SpeechModelCard';
import { useLocalDevice, useSettings } from '@/settings/SettingsContext';
import type { LocalBackend } from '@/settings/storage';
import { useTheme, type Theme } from '@/theme';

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

/** Detector status, hardware delegate and capture tests. */
export default function DetectorSettingsScreen() {
  const theme = useTheme();
  const router = useRouter();

  return (
    <ScrollView
      style={{ flex: 1, backgroundColor: theme.background }}
      contentContainerStyle={styles.scroll}
    >
      <ScrollShieldSection theme={theme} />

      <Section title="Speech to text" theme={theme}>
        <SpeechModelCard canRemove />
      </Section>

      <Section title="Audio capture test" theme={theme}>
        <Text style={[styles.sectionNote, { color: theme.textSecondary }]}>
          Check which protected apps let Maalam hear their videos.
        </Text>
        <Button
          label="Open audio test"
          icon="volume-high-outline"
          variant="secondary"
          onPress={() => router.push('/audio-test')}
        />
      </Section>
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

const styles = StyleSheet.create({
  scroll: { padding: 16, paddingBottom: 48 },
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
});
