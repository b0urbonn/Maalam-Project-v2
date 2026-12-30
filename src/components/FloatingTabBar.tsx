import type { Tabs } from 'expo-router';
import React, { useEffect, useState } from 'react';
import {
  Platform,
  StyleSheet,
  Text,
  View,
  type LayoutChangeEvent,
} from 'react-native';
import Animated, {
  useAnimatedStyle,
  useSharedValue,
  withSequence,
  withSpring,
} from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { SmoothPressable } from '@/components/SmoothPressable';
import { useProtection } from '@/monitor/useProtection';
import { SPRING, SPRING_BOUNCY } from '@/motion';
import { useTheme } from '@/theme';

type TabBarProps = Parameters<NonNullable<React.ComponentProps<typeof Tabs>['tabBar']>>[0];

export const TAB_BAR_HEIGHT = 64;
export const TAB_BAR_GAP = 12;
const ITEM_INSET = 4;

/** Floating tab bar with a sliding selection pill. */
export function FloatingTabBar({ state, descriptors, navigation }: TabBarProps) {
  const theme = useTheme();
  const protection = useProtection();
  const insets = useSafeAreaInsets();
  const [layouts, setLayouts] = useState<Record<string, { x: number; width: number }>>({});

  const go = (route: (typeof state.routes)[number], focused: boolean) => {
    const event = navigation.emit({ type: 'tabPress', target: route.key, canPreventDefault: true });
    if (!focused && !event.defaultPrevented) navigation.navigate(route.name, route.params);
  };

  const focusedKey = state.routes[state.index]?.key;
  // Selection pill glides between tabs once their positions are known.
  const indicatorX = useSharedValue(0);
  const indicatorW = useSharedValue(0);
  const indicatorPlaced = useSharedValue(false);
  const target = focusedKey ? layouts[focusedKey] : undefined;
  useEffect(() => {
    if (!target) return;
    if (!indicatorPlaced.get()) {
      indicatorX.set(target.x);
      indicatorW.set(target.width);
      indicatorPlaced.set(true);
    } else {
      indicatorX.set(withSpring(target.x, SPRING));
      indicatorW.set(withSpring(target.width, SPRING));
    }
  }, [indicatorPlaced, indicatorW, indicatorX, target]);
  const indicatorStyle = useAnimatedStyle(() => ({
    opacity: indicatorPlaced.get() ? 1 : 0,
    width: indicatorW.get(),
    transform: [{ translateX: indicatorX.get() }],
  }));

  const onItemLayout = (key: string) => (e: LayoutChangeEvent) => {
    const { x, width } = e.nativeEvent.layout;
    setLayouts((prev) =>
      prev[key]?.x === x && prev[key]?.width === width ? prev : { ...prev, [key]: { x, width } }
    );
  };

  return (
    <Animated.View
      pointerEvents="box-none"
      style={[styles.wrap, { bottom: insets.bottom + TAB_BAR_GAP }]}
    >
      <View style={[styles.pill, { backgroundColor: theme.card, borderColor: theme.border }]}>
        <Animated.View
          pointerEvents="none"
          style={[styles.indicator, { backgroundColor: theme.buttonPrimary }, indicatorStyle]}
        />
        {state.routes
          .map((route) => {
            const focused = focusedKey === route.key;
            const { title, tabBarIcon } = descriptors[route.key].options;
            return (
              <TabItem
                key={route.key}
                label={title ?? route.name}
                focused={focused}
                onPress={() => go(route, focused)}
                onLayout={onItemLayout(route.key)}
                renderIcon={(color) => tabBarIcon?.({ focused, color, size: 24 })}
                inactiveColor={theme.textSecondary}
                dot={route.name === 'apps' && protection.state !== 'protected' ? protection.color : undefined}
                hint={route.name === 'apps' ? protection.title : undefined}
              />
            );
          })}
      </View>
    </Animated.View>
  );
}

function TabItem({
  label,
  focused,
  onPress,
  onLayout,
  renderIcon,
  inactiveColor,
  dot,
  hint,
}: {
  label: string;
  focused: boolean;
  onPress: () => void;
  onLayout: (e: LayoutChangeEvent) => void;
  renderIcon: (color: string) => React.ReactNode;
  inactiveColor: string;
  /** Colour of a small mark on the icon when the tab needs attention. */
  dot?: string;
  hint?: string;
}) {
  const iconScale = useSharedValue(1);

  // A little hop when the tab becomes selected.
  useEffect(() => {
    if (focused) iconScale.set(withSequence(withSpring(1.18, SPRING), withSpring(1, SPRING_BOUNCY)));
  }, [focused, iconScale]);

  const iconStyle = useAnimatedStyle(() => ({ transform: [{ scale: iconScale.get() }] }));
  const color = focused ? '#FFFFFF' : inactiveColor;

  return (
    <SmoothPressable
      onPress={onPress}
      onLayout={onLayout}
      accessibilityLabel={label}
      accessibilityHint={hint}
      accessibilityRole="tab"
      accessibilityState={{ selected: focused }}
      pressedScale={0.94}
      style={styles.item}
    >
      <Animated.View style={iconStyle}>
        {renderIcon(color)}
        {dot && <View style={[styles.dot, { backgroundColor: dot }]} />}
      </Animated.View>
      <Text
        numberOfLines={1}
        adjustsFontSizeToFit
        maxFontSizeMultiplier={1.3}
        style={[styles.label, { color }]}
      >
        {label}
      </Text>
    </SmoothPressable>
  );
}

const styles = StyleSheet.create({
  wrap: {
    position: (Platform.OS === 'web' ? 'fixed' : 'absolute') as 'absolute',
    left: 0,
    right: 0,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 16,
    zIndex: 100,
  },
  pill: {
    position: 'relative',
    width: '100%',
    maxWidth: 560,
    flexDirection: 'row',
    height: TAB_BAR_HEIGHT,
    borderRadius: TAB_BAR_HEIGHT / 2,
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: ITEM_INSET,
    ...shadow(),
  },
  indicator: {
    position: 'absolute',
    left: 0,
    top: ITEM_INSET,
    bottom: ITEM_INSET,
    borderRadius: TAB_BAR_HEIGHT / 2,
  },
  item: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 2,
    marginVertical: ITEM_INSET,
  },
  dot: { position: 'absolute', top: -1, right: -4, width: 9, height: 9, borderRadius: 5 },
  label: {
    fontSize: 11,
    fontWeight: '500',
  },
});

function shadow() {
  return {
    shadowColor: '#000',
    shadowOpacity: 0.06,
    shadowRadius: 16,
    shadowOffset: { width: 0, height: 6 },
    elevation: 3,
  };
}
