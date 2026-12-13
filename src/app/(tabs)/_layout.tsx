import { Tabs } from 'expo-router';
import React from 'react';
import { Platform, type ColorValue } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useReduceMotion } from '@/components/AccessibilityPreferences';
import { FloatingTabBar, TAB_BAR_GAP, TAB_BAR_HEIGHT } from '@/components/FloatingTabBar';
import { PixelIcon, type PixelIconName } from '@/components/PixelIcon';
import { useTheme } from '@/theme';

/** Pixelicons tonal tab icon. */
function tabIcon(name: PixelIconName) {
  function TabIcon({ color, size }: { color: ColorValue; focused: boolean; size: number }) {
    return <PixelIcon name={name} size={size} color={color} />;
  }
  return TabIcon;
}

export default function TabLayout() {
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  const reduceMotion = useReduceMotion();
  return (
    <Tabs
      // Floating pill for Home, Scan, History and Learn. Chat is a global FAB.
      tabBar={(props) => <FloatingTabBar {...props} />}
      // Keep inactive web scenes detached so they cannot remain focusable or
      // contribute duplicate route content to the page.
      detachInactiveScreens
      screenOptions={{
        headerShown: false,
        // Screens shift sideways on native when switching tabs.
        // React Native Web keeps both scenes in the DOM while animating a tab
        // switch. Its shifted scene can retain an intermediate fixed width,
        // causing duplicate/overflowing content on narrow viewports.
        animation: reduceMotion || Platform.OS === 'web' ? 'none' : 'shift',
        // No header, so keep content below the status bar; leave room at the
        // bottom so the floating bar doesn't cover the screen's content.
        sceneStyle: {
          backgroundColor: theme.background,
          paddingTop: insets.top,
          paddingBottom: insets.bottom + TAB_BAR_GAP * 2 + TAB_BAR_HEIGHT,
        },
      }}
    >
      <Tabs.Screen
        name="index"
        options={{ title: 'Home', tabBarIcon: tabIcon('home') }}
      />
      <Tabs.Screen
        name="scan"
        options={{ title: 'Scan', tabBarIcon: tabIcon('scan') }}
      />
      <Tabs.Screen
        name="history"
        options={{ title: 'History', tabBarIcon: tabIcon('clock') }}
      />
      <Tabs.Screen
        name="learn"
        options={{ title: 'Learn', tabBarIcon: tabIcon('graduation') }}
      />
      <Tabs.Screen
        name="chat"
        options={{
          href: null,
          title: 'Chat',
          sceneStyle: { backgroundColor: theme.background, paddingTop: insets.top, paddingBottom: insets.bottom },
          tabBarIcon: tabIcon('message'),
        }}
      />
    </Tabs>
  );
}
