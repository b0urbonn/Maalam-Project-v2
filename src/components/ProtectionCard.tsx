import Ionicons from '@expo/vector-icons/Ionicons';
import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { Button } from '@/components/Button';
import { useProtection } from '@/monitor/useProtection';
import { useTheme } from '@/theme';
import { typography } from '@/typography';

/** Whether protection is on, and the one thing to do about it. */
export function ProtectionCard() {
  const theme = useTheme();
  const { title, detail, icon, color, action } = useProtection();
  return (
    <View style={[styles.card, { backgroundColor: theme.card }]}>
      <View style={styles.row}>
        <Ionicons name={icon} size={32} color={color} />
        <View style={styles.copy}>
          <Text style={[typography.cardTitle, { color: theme.text }]}>{title}</Text>
          <Text style={[typography.caption, { color: theme.textSecondary }]}>{detail}</Text>
        </View>
      </View>
      <Button label={action.label} icon={action.icon} variant={action.primary ? 'primary' : 'secondary'} onPress={action.onPress} />
    </View>
  );
}

const styles = StyleSheet.create({
  card: { borderRadius: 16, padding: 16, gap: 14 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  copy: { flex: 1, gap: 2 },
});
