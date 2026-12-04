// "Was this accurate?" feedback on detection/scan detail screens. Stores
// 'accurate' | 'false_positive' in SQLite so misses can feed retraining.
import Ionicons from '@expo/vector-icons/Ionicons';
import React, { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { SmoothPressable } from '@/components/SmoothPressable';
import type { DetectionFeedback } from '@/db/detections';
import { useTheme } from '@/theme';

export function VerdictFeedback({
  initial,
  onSubmit,
}: {
  initial: DetectionFeedback | null;
  onSubmit: (feedback: DetectionFeedback | null) => void;
}) {
  const theme = useTheme();
  const [value, setValue] = useState<DetectionFeedback | null>(initial);

  const choose = (next: DetectionFeedback) => {
    const resolved = value === next ? null : next;
    setValue(resolved);
    onSubmit(resolved);
  };

  const option = (fb: DetectionFeedback, icon: 'thumbs-up-outline' | 'thumbs-down-outline', label: string) => {
    const active = value === fb;
    const color = fb === 'accurate' ? theme.success : theme.danger;
    return (
      <SmoothPressable
        key={fb}
        accessibilityRole="button"
        accessibilityLabel={label}
        accessibilityState={{ selected: active }}
        onPress={() => choose(fb)}
        style={[
          styles.option,
          {
            backgroundColor: active ? color : theme.buttonSecondary,
            borderColor: active ? color : theme.border,
          },
        ]}
      >
        <Ionicons name={icon} size={18} color={active ? '#FFFFFF' : color} />
        <Text style={[styles.optionText, { color: active ? '#FFFFFF' : theme.text }]}>{label}</Text>
      </SmoothPressable>
    );
  };

  return (
    <View style={[styles.card, { backgroundColor: theme.card, borderColor: theme.border }]}>
      <Text style={{ color: theme.textSecondary, fontSize: 13, fontWeight: '600' }}>
        Was this detection accurate?
      </Text>
      <View style={styles.row}>
        {option('accurate', 'thumbs-up-outline', 'Accurate')}
        {option('false_positive', 'thumbs-down-outline', 'False positive')}
      </View>
      {value && (
        <Text style={{ color: theme.textSecondary, fontSize: 12 }}>
          {value === 'accurate'
            ? 'Thanks — marked as a correct detection.'
            : 'Thanks — marked as a false positive. This helps improve detection.'}
        </Text>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 16,
    padding: 14,
    gap: 10,
  },
  row: { flexDirection: 'row', gap: 10 },
  option: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    minHeight: 44,
    borderRadius: 12,
    borderWidth: 1,
  },
  optionText: { fontSize: 14, fontWeight: '600' },
});
