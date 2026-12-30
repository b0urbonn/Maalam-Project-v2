import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import type { Theme } from '@/theme';
import { typography } from '@/typography';

/** A titled card used to group rows on settings screens. */
export function Section({
  title,
  children,
  theme,
}: {
  title: string;
  children: React.ReactNode;
  theme: Theme;
}) {
  return (
    <View style={[styles.section, { backgroundColor: theme.card }]}>
      <Text style={[styles.title, { color: theme.text }]}>{title}</Text>
      {children}
    </View>
  );
}

const styles = StyleSheet.create({
  section: { borderRadius: 16, padding: 16, marginBottom: 14 },
  title: { ...typography.label, fontWeight: '700', marginBottom: 10 },
});
