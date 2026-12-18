import { Pressable, StyleSheet, View, type StyleProp, type ViewStyle } from "react-native";

import { colors, radius, shadow, space } from "@/theme/tokens";

/** The basic surface: white, large rounded corners, a soft shadow. Pass onPress to make the whole card tappable. */
export function Card({ children, onPress, label, style, flat, pad = true }: {
  children: React.ReactNode; onPress?: () => void; label?: string; style?: StyleProp<ViewStyle>; flat?: boolean; pad?: boolean;
}) {
  const base = [styles.card, !flat && shadow.sm, pad && { padding: space.lg }, style];
  if (!onPress) return <View style={base}>{children}</View>;
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={label} onPress={onPress} style={({ pressed }) => [base, pressed && { opacity: 0.92, transform: [{ scale: 0.99 }] }]}>
      {children}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  card: { backgroundColor: colors.surface, borderRadius: radius.lg, borderWidth: 1, borderColor: colors.border, gap: space.md },
});
