import { ActivityIndicator, Pressable, StyleSheet, type StyleProp, type ViewStyle } from "react-native";

import { colors, family, font, radius, shadow, space, TAP } from "@/theme/tokens";
import { Icon, type IconName } from "./Icon";
import { Text } from "./Text";

type Variant = "primary" | "secondary" | "soft" | "danger" | "link" | "dark" | "gold" | "glass";

interface Props {
  title: string;
  onPress: () => void;
  variant?: Variant;
  loading?: boolean;
  disabled?: boolean;
  icon?: IconName;
  iconRight?: IconName;
  /** For a button with only an icon or a short word, say what it does for screen readers. */
  accessibilityLabel?: string;
  /** Stretch to the row (default) or shrink to its content. */
  compact?: boolean;
  style?: StyleProp<ViewStyle>;
}

const FG: Record<Variant, string> = {
  primary: colors.onPrimary, danger: colors.onPrimary, dark: colors.onPrimary, secondary: colors.text, soft: colors.primaryDark, link: colors.primary, gold: colors.onAccent, glass: colors.onPrimary,
};

/** At least 52 tall. Shows a spinner and ignores taps while working, so a double tap never sends twice. */
export function Button({ title, onPress, variant = "primary", loading, disabled, icon, iconRight, accessibilityLabel, compact, style }: Props) {
  const off = disabled || loading;
  const fg = FG[variant];
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? title}
      accessibilityState={{ disabled: !!off, busy: !!loading }}
      disabled={off}
      onPress={onPress}
      style={({ pressed }) => [
        styles.base,
        compact && { alignSelf: "flex-start" },
        variant === "primary" && [{ backgroundColor: pressed ? colors.primaryDark : colors.primary }, shadow.sm],
        variant === "dark" && { backgroundColor: pressed ? "#000" : colors.ink },
        variant === "danger" && { backgroundColor: colors.danger, opacity: pressed ? 0.85 : 1 },
        variant === "secondary" && { backgroundColor: colors.surface, borderWidth: 1, borderColor: pressed ? colors.primary : colors.border },
        variant === "soft" && { backgroundColor: pressed ? "#D2E6D8" : colors.primarySoft },
        variant === "gold" && { backgroundColor: pressed ? "#DDA02A" : colors.accent },
        variant === "glass" && { backgroundColor: pressed ? "rgba(255,255,255,0.22)" : "rgba(255,255,255,0.12)", borderWidth: 1, borderColor: "rgba(255,255,255,0.28)" },
        variant === "link" && { backgroundColor: "transparent", minHeight: TAP, paddingHorizontal: space.sm },
        off && { opacity: 0.45 },
        pressed && variant !== "link" && { transform: [{ scale: 0.985 }] },
        style,
      ]}
    >
      {loading ? <ActivityIndicator color={fg} /> : (
        <>
          {icon ? <Icon name={icon} color={fg} size="md" strong /> : null}
          <Text style={{ color: fg, fontSize: font.body, fontFamily: family.semibold, flexShrink: 1, textAlign: "center" }}>{title}</Text>
          {iconRight ? <Icon name={iconRight} color={fg} size="md" strong /> : null}
        </>
      )}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  base: { minHeight: 52, paddingVertical: space.sm, borderRadius: radius.lg, paddingHorizontal: space.lg, alignItems: "center", justifyContent: "center", flexDirection: "row", gap: space.sm },
});

/** A round button that holds one icon (back, heart, share, bell). Always give it a label for screen readers. */
export function IconButton({ icon, label, onPress, size = TAP, tone = "light", badge, filled, disabled }: {
  icon: IconName; label: string; onPress: () => void; size?: number; tone?: "light" | "soft" | "dark" | "ghost"; badge?: number; filled?: boolean; disabled?: boolean;
}) {
  const bg = tone === "dark" ? colors.ink : tone === "soft" ? colors.primarySoft : tone === "ghost" ? "transparent" : colors.surface;
  const fg = tone === "dark" ? colors.onPrimary : tone === "soft" ? colors.primaryDark : colors.text;
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={label} disabled={disabled} onPress={onPress} hitSlop={6}
      style={({ pressed }) => [{ width: size, height: size, borderRadius: size / 2, alignItems: "center", justifyContent: "center", backgroundColor: bg, opacity: pressed ? 0.8 : 1 }, tone === "light" && shadow.sm]}>
      <Icon name={icon} color={fg} size="md" filled={filled} />
      {badge ? (
        <Text style={{ position: "absolute", top: -2, right: -2, minWidth: 20, height: 20, borderRadius: 10, backgroundColor: colors.accent, color: colors.onAccent, textAlign: "center", fontFamily: family.bold, fontSize: 11, lineHeight: 20, overflow: "hidden" }}>
          {badge > 9 ? "9+" : badge}
        </Text>
      ) : null}
    </Pressable>
  );
}
