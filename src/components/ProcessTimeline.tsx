// Shows a check step by step: frames, AI scores, text, speech, scam signs, result.
import Ionicons from '@expo/vector-icons/Ionicons';
import React from 'react';
import { ActivityIndicator, Image, ScrollView, StyleSheet, Text, View } from 'react-native';
import type { DetectionProcess, ProcessStep, StepId, StepState } from '@/detection/process';
import { useTheme, type Theme } from '@/theme';
import { typography } from '@/typography';

type IconName = React.ComponentProps<typeof Ionicons>['name'];

const ICONS: Record<StepId, IconName> = {
  frames: 'film-outline',
  visual: 'eye-outline',
  text: 'text-outline',
  speech: 'mic-outline',
  scam: 'alert-circle-outline',
  result: 'flag-outline',
};

const STATE_LABEL: Record<StepState, string> = {
  waiting: 'Waiting',
  running: 'Working',
  done: 'Done',
  skipped: 'Skipped',
  failed: 'Failed',
};

export function ProcessTimeline({ process }: { process: DetectionProcess }) {
  const theme = useTheme();
  return (
    <View>
      {process.steps.map((step, index) => (
        <Step key={step.id} step={step} number={index + 1} last={index === process.steps.length - 1} theme={theme} />
      ))}
    </View>
  );
}

function stateColor(state: StepState, theme: Theme): string {
  if (state === 'failed') return theme.danger;
  if (state === 'done' || state === 'running') return theme.tint;
  return theme.textSecondary;
}

function Step({ step, number, last, theme }: { step: ProcessStep; number: number; last: boolean; theme: Theme }) {
  const color = stateColor(step.state, theme);
  const reached = step.state === 'done';
  return (
    <View style={styles.row}>
      <View style={styles.rail}>
        <View style={[styles.marker, { borderColor: reached || step.state !== 'waiting' ? color : theme.border }]}>
          {step.state === 'running' ? (
            <ActivityIndicator size="small" color={color} />
          ) : (
            <Ionicons name={ICONS[step.id]} size={17} color={color} accessible={false} />
          )}
        </View>
        {!last && <View style={[styles.line, { backgroundColor: reached ? theme.tint : theme.border }]} />}
      </View>

      <View style={[styles.body, last && { paddingBottom: 0 }]}>
        <View
          accessible
          accessibilityLabel={`Step ${number}, ${step.title}. ${STATE_LABEL[step.state]}. ${step.detail ?? ''}`}
          accessibilityLiveRegion={step.state === 'running' ? 'polite' : 'none'}
        >
          <View style={styles.titleRow}>
            <Text style={[typography.label, styles.flex, { color: step.state === 'waiting' ? theme.textSecondary : theme.text }]}>
              {number}. {step.title}
            </Text>
            <Text style={[typography.caption, { color }]}>{STATE_LABEL[step.state]}</Text>
          </View>
          {!!step.detail && (
            <Text style={[typography.caption, { color: theme.textSecondary }]}>{step.detail}</Text>
          )}
        </View>

        {!!step.images?.length && (
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.images}>
            {step.images.map((uri, index) => (
              <Image
                key={index}
                source={{ uri }}
                accessibilityLabel={`Frame ${index + 1}`}
                style={[styles.image, { backgroundColor: theme.border }]}
              />
            ))}
          </ScrollView>
        )}

        {step.scores?.map(({ label, value }) => (
          <View key={label} style={styles.scoreRow} accessible accessibilityLabel={`${label}, ${value} percent`}>
            <Text style={[typography.caption, styles.scoreLabel, { color: theme.text }]}>{label}</Text>
            <View style={[styles.track, { backgroundColor: theme.border }]}>
              <View style={[styles.fill, { backgroundColor: theme.tint, width: `${Math.max(0, Math.min(100, value))}%` }]} />
            </View>
            <Text style={[typography.caption, styles.scoreValue, { color: theme.textSecondary }]}>{value}%</Text>
          </View>
        ))}

        {!!step.text && (
          <Text
            selectable
            style={[typography.caption, styles.quote, { color: theme.text, backgroundColor: theme.background, borderColor: theme.border }]}
          >
            {step.text}
          </Text>
        )}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  row: { flexDirection: 'row', gap: 12 },
  rail: { alignItems: 'center', width: 34 },
  marker: { width: 34, height: 34, borderRadius: 17, borderWidth: 1.5, alignItems: 'center', justifyContent: 'center' },
  line: { flex: 1, width: 2, marginVertical: 3 },
  body: { flex: 1, minWidth: 0, gap: 8, paddingTop: 6, paddingBottom: 20 },
  titleRow: { flexDirection: 'row', alignItems: 'baseline', gap: 8, marginBottom: 2 },
  images: { gap: 6 },
  image: { width: 72, height: 72, borderRadius: 8 },
  scoreRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  scoreLabel: { width: 96 },
  scoreValue: { width: 40, textAlign: 'right', fontVariant: ['tabular-nums'] },
  track: { flex: 1, height: 6, borderRadius: 3, overflow: 'hidden' },
  fill: { height: 6, borderRadius: 3 },
  quote: { borderWidth: StyleSheet.hairlineWidth, borderRadius: 10, padding: 10 },
});
