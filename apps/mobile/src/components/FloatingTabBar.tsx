import type { ComponentProps } from "react";
import type { Tabs } from "expo-router";
import { Pressable, StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { colors, family, radius, space } from "@/theme/tokens";
import { Text } from "./Text";

type BottomTabBarProps = Parameters<NonNullable<ComponentProps<typeof Tabs>["tabBar"]>>[0];

/**
 * A white safe-area bottom bar. The current tab sits in a soft green pill with a
 * bolder icon and label, so the place you are in is clear without relying on colour alone. Icon AND label on every tab.
 */
export function FloatingTabBar({ state, descriptors, emitter, navigateToTab }: BottomTabBarProps) {
  const insets = useSafeAreaInsets();
  return (
    <View style={[styles.outer, { paddingBottom: Math.max(insets.bottom, space.md) }]}>
      <View style={styles.bar} accessibilityRole="tablist">
        {state.routes.map((route, index) => {
          const { options } = descriptors[route.key];
          // Cart stays routable from the header; Expo's hidden routes redirect instead.
          if (route.name === 'cart' || options.hidden) return null;
          const focused = state.index === index;
          const label = typeof options.tabBarLabel === "string" ? options.tabBarLabel : options.title ?? route.name;
          const badge = options.tabBarBadge;
          const onPress = () => {
            const event = emitter.emit({ type: "tabPress", target: route.key, canPreventDefault: true });
            if (!focused && !event.defaultPrevented) navigateToTab(route.key);
          };
          return (
            <Pressable key={route.key} accessibilityRole="tab" accessibilityState={{ selected: focused }} accessibilityLabel={badge ? `${label}, ${badge}` : label} onPress={onPress} style={styles.item}>
              <View style={[styles.pill, focused && { backgroundColor: colors.primarySoft }]}>
                {options.tabBarIcon?.({ focused, color: focused ? colors.primaryDark : colors.muted, size: 24 })}
                {badge ? (
                  <View style={styles.badge}><Text style={styles.badgeText}>{String(badge)}</Text></View>
                ) : null}
              </View>
              <Text style={[styles.label, { color: focused ? colors.primaryDark : colors.muted, fontFamily: focused ? family.bold : family.medium }]} numberOfLines={2}>{label}</Text>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  outer: { backgroundColor: colors.surface, paddingHorizontal: space.sm, paddingTop: space.xs, borderTopWidth: 1, borderColor: colors.border },
  bar: { flexDirection: "row", backgroundColor: colors.surface, borderRadius: radius.md, paddingVertical: space.xs, paddingHorizontal: space.xs },
  item: { flex: 1, alignItems: "center", gap: 2, minHeight: 56, justifyContent: "center" },
  pill: { minWidth: 48, height: 32, borderRadius: 16, alignItems: "center", justifyContent: "center" },
  label: { textAlign: "center", fontSize: 12, lineHeight: 16 },
  badge: { position: "absolute", top: -4, right: 2, minWidth: 18, height: 18, borderRadius: 9, backgroundColor: colors.accent, alignItems: "center", justifyContent: "center", paddingHorizontal: 4 },
  badgeText: { fontFamily: family.bold, fontSize: 11, lineHeight: 14, color: colors.onAccent },
});
