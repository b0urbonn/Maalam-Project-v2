import React from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { CHANGELOG } from '@/data/changelog';
import Constants from 'expo-constants';
import { useTheme } from '@/theme';

export default function ChangelogScreen() {
  const theme = useTheme();
  const current = Constants.expoConfig?.version ?? '';
  return (
    <ScrollView
      style={{ flex: 1, backgroundColor: theme.background }}
      contentContainerStyle={styles.scroll}
    >
      {CHANGELOG.map((entry) => {
        const isCurrent = entry.version === current;
        return (
          <View key={entry.version} style={[styles.entry, { borderColor: theme.border }]}>
            <View style={styles.entryHeader}>
              <Text style={[styles.version, { color: theme.text }]}>
                v{entry.version}
                {isCurrent ? '  ·  current' : ''}
              </Text>
              <Text style={{ color: theme.textSecondary, fontSize: 12 }}>{entry.date}</Text>
            </View>
            {entry.sections.map((section) => (
              <View key={section.heading} style={{ marginTop: 8 }}>
                <Text style={[styles.sectionHeading, { color: theme.textSecondary }]}>
                  {section.heading.toUpperCase()}
                </Text>
                {section.items.map((item, i) => (
                  <View key={i} style={styles.itemRow}>
                    <Text style={{ color: theme.textSecondary }}>•</Text>
                    <Text style={[styles.item, { color: theme.text }]}>{item}</Text>
                  </View>
                ))}
              </View>
            ))}
          </View>
        );
      })}
      <Text style={[styles.footer, { color: theme.textSecondary }]}>
        Full changelog: CHANGELOG.md in the project repository.
      </Text>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  scroll: { padding: 16, paddingBottom: 48 },
  entry: { borderWidth: 1, borderRadius: 12, padding: 14, marginBottom: 14 },
  entryHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  version: { fontSize: 17, fontWeight: '700' },
  sectionHeading: { fontSize: 11, fontWeight: '700', letterSpacing: 0.6, marginBottom: 2 },
  itemRow: { flexDirection: 'row', gap: 6, marginTop: 3 },
  item: { flex: 1, fontSize: 14, lineHeight: 20 },
  footer: { fontSize: 12, textAlign: 'center', marginTop: 8 },
});
