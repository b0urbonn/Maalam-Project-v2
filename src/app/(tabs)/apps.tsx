import Ionicons from '@expo/vector-icons/Ionicons';
import { useFocusEffect, useRouter, type Href } from 'expo-router';
import React, { useCallback, useState } from 'react';
import { Image, Linking, Platform, ScrollView, StyleSheet, Text, View } from 'react-native';
import { Button } from '@/components/Button';
import { ProtectionCard } from '@/components/ProtectionCard';
import { SmoothPressable } from '@/components/SmoothPressable';
import { detectionStatsByApp, type AppDetectionStats } from '@/db/detections';
import {
  appIconUri,
  launchApp,
} from '@/monitor/native';
import { useSettings } from '@/settings/SettingsContext';
import { relativeTime } from '@/utils/time';
import { useTheme } from '@/theme';
import { typography } from '@/typography';

/** Protection controls, protected-apps launcher, and per-app alert history. */
export default function ProtectedAppsScreen() {
  const theme = useTheme();
  const router = useRouter();
  const { settings } = useSettings();
  const [stats, setStats] = useState<Record<string, AppDetectionStats>>({});
  const apps = settings.monitoredApps;

  useFocusEffect(
    useCallback(() => {
      let active = true;
      detectionStatsByApp()
        .then((rows) => {
          if (active) setStats(Object.fromEntries(rows.map((r) => [r.packageName, r])));
        })
        .catch(() => {});
      return () => { active = false; };
    }, [])
  );

  return (
    <ScrollView
      style={{ backgroundColor: theme.background }}
      contentContainerStyle={styles.scroll}
    >
      <Text accessibilityRole="header" style={[typography.screenTitle, styles.title, { color: theme.text }]}>Protection</Text>
      <ProtectionCard />

      {apps.length === 0 && (
        <View style={[styles.help, { backgroundColor: theme.card }]}>
          <Text style={[typography.label, { color: theme.text }]}>No apps chosen yet</Text>
          <Text style={[typography.caption, { color: theme.textSecondary }]}>Pick the apps where you watch videos. Maalam checks only those.</Text>
          <Button label="Choose apps" icon="apps-outline" variant="secondary" onPress={() => router.push('/protected-apps' as Href)} />
        </View>
      )}
      {apps.length > 0 && (
        <>
          <Text accessibilityRole="header" style={[styles.sectionTitle, { color: theme.text }]}>Your apps</Text>
          <Text style={[typography.caption, { color: theme.textSecondary }]}>Tap one to open it. Maalam checks it while it is open.</Text>
          <View style={styles.grid}>
            {apps.map((app) => {
              const stat = stats[app.packageName];
              return (
                <SmoothPressable
                  key={app.packageName}
                  accessibilityRole="button"
                  accessibilityLabel={`Open ${app.label}`}
                  onPress={() => void launchApp(app.packageName)}
                  style={styles.tile}
                >
                  <View>
                    <Image source={{ uri: appIconUri(app.packageName) }} style={styles.icon} />
                    {!!stat && stat.count > 0 && (
                      <View style={styles.badge}>
                        <Text style={styles.badgeText}>
                          {stat.count > 9 ? '9+' : stat.count}
                        </Text>
                      </View>
                    )}
                  </View>
                  <Text style={[styles.label, { color: theme.text }]} numberOfLines={1}>
                    {app.label}
                  </Text>
                </SmoothPressable>
              );
            })}
          </View>
          <Button
            label="Edit apps"
            icon="create-outline"
            variant="secondary"
            onPress={() => router.push('/protected-apps' as Href)}
          />

          <Text accessibilityRole="header" style={[styles.sectionTitle, { color: theme.text }]}>Alerts by app</Text>
          {apps.map((app) => {
            const stat = stats[app.packageName];
            return (
              <SmoothPressable
                key={app.packageName}
                accessibilityRole="button"
                accessibilityLabel={`${app.label} activity`}
                onPress={() => router.push(`/apps/${encodeURIComponent(app.packageName)}` as Href)}
                style={[styles.row, { backgroundColor: theme.card, borderColor: theme.border }]}
              >
                <Image source={{ uri: appIconUri(app.packageName) }} style={styles.rowIcon} />
                <View style={styles.flex}>
                  <Text style={[styles.rowTitle, { color: theme.text }]} numberOfLines={1}>
                    {app.label}
                  </Text>
                  <Text style={{ color: theme.textSecondary, fontSize: 13 }}>
                    {stat && stat.count > 0
                      ? `${stat.count} alert${stat.count === 1 ? '' : 's'} · last ${relativeTime(stat.lastAt).toLowerCase()}`
                      : 'No alerts'}
                  </Text>
                </View>
                <Ionicons name="chevron-forward" size={18} color={theme.textSecondary} />
              </SmoothPressable>
            );
          })}
        </>
      )}

      {Platform.OS === 'android' && (
        <View style={[styles.help, { backgroundColor: theme.card }]}>
          <Text style={[typography.label, { color: theme.text }]}>If protection keeps turning off</Text>
          <Text style={[typography.caption, { color: theme.textSecondary }]}>
            Some phones stop apps when you clear recent apps. In App info, set Battery to Unrestricted and turn on Autostart if your phone has it.
          </Text>
          <Button label="Open App info" icon="settings-outline" variant="secondary" onPress={() => void Linking.openSettings()} />
        </View>
      )}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  title: { marginTop: 8, marginBottom: 6 },
  scroll: { padding: 16, gap: 10 },
  flex: { flex: 1 },
  grid: { flexDirection: 'row', flexWrap: 'wrap' },
  tile: { width: '25%', alignItems: 'center', gap: 6, paddingBottom: 16 },
  icon: { width: 56, height: 56, borderRadius: 14 },
  badge: {
    position: 'absolute',
    top: -4,
    right: -6,
    minWidth: 18,
    height: 18,
    borderRadius: 9,
    backgroundColor: '#E5484D',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 4,
  },
  badgeText: { color: '#FFFFFF', fontSize: 11, fontWeight: '700' },
  label: { fontSize: 12, textAlign: 'center' },
  sectionTitle: { ...typography.sectionTitle, marginTop: 12 },
  help: { borderRadius: 16, padding: 16, gap: 10, marginTop: 12 },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 16,
    padding: 12,
  },
  rowIcon: { width: 40, height: 40, borderRadius: 10 },
  rowTitle: { fontSize: 15, fontWeight: '600' },
});
