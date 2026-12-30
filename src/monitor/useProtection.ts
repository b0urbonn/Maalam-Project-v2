import type Ionicons from '@expo/vector-icons/Ionicons';
import { useRouter, type Href } from 'expo-router';
import type React from 'react';
import { useDetectorStatus } from '@/hooks/useDetectorStatus';
import { openAccessibilitySettings } from '@/monitor/native';
import { useMonitorService } from '@/monitor/useMonitorService';
import { useSettings } from '@/settings/SettingsContext';
import { useTheme } from '@/theme';

type IconName = React.ComponentProps<typeof Ionicons>['name'];

export interface Protection {
  state: 'protected' | 'paused' | 'setup';
  title: string;
  detail: string;
  icon: IconName;
  color: string;
  action: { label: string; icon: IconName; primary: boolean; onPress: () => void };
}

/** One description of background protection, shared by every screen that shows it. */
export function useProtection(): Protection {
  const theme = useTheme();
  const router = useRouter();
  const { settings, update } = useSettings();
  const { problem } = useDetectorStatus();
  const { enabled, connected } = useMonitorService();
  const count = settings.monitoredApps.length;

  const setup = (title: string, detail: string, label: string, icon: IconName, onPress: () => void): Protection => ({
    state: 'setup', title, detail, icon: 'shield-half-outline', color: theme.warning,
    action: { label, icon, primary: true, onPress },
  });

  if (!settings.monitoringEnabled) {
    return {
      state: 'paused', title: 'Protection is paused', detail: 'Your apps are not being checked.',
      icon: 'shield-outline', color: theme.textSecondary,
      action: { label: 'Resume', icon: 'play-outline', primary: true, onPress: () => void update('monitoringEnabled', true) },
    };
  }
  if (!enabled) {
    return setup('Protection is off', 'Turn on Maalam in Accessibility settings.', 'Turn on', 'shield-checkmark-outline', openAccessibilitySettings);
  }
  if (!connected) {
    return setup('Protection was stopped', 'Android stopped it. Turn Maalam off, then on again, in Accessibility settings.', 'Open Accessibility settings', 'refresh-outline', openAccessibilitySettings);
  }
  if (count === 0) {
    return setup('Choose your apps', 'Maalam checks only the apps you pick.', 'Choose apps', 'apps-outline', () => router.push('/protected-apps' as Href));
  }
  if (problem) {
    return setup('The detector is not ready', problem, 'Check detector', 'construct-outline', () => router.push('/detector-settings' as Href));
  }
  return {
    state: 'protected', title: 'Protection is on', detail: `Checking ${count} app${count === 1 ? '' : 's'} while you use ${count === 1 ? 'it' : 'them'}.`,
    icon: 'shield-checkmark', color: theme.success,
    action: { label: 'Pause', icon: 'pause-outline', primary: false, onPress: () => void update('monitoringEnabled', false) },
  };
}
