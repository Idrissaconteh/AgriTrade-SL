import { Pressable, StyleSheet, View } from "react-native";

import { colors, family, radius, space, TAP } from "@/theme/tokens";
import { Icon, type IconName } from "./Icon";
import { Text } from "./Text";

/** A choice you tap (district, unit, filter). Chips and steppers beat typing for low-literacy users. */
export function Chip({ label, selected, onPress, disabled, icon }: { label: string; selected?: boolean; onPress: () => void; disabled?: boolean; icon?: IconName }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected: !!selected, disabled: !!disabled }}
      accessibilityLabel={selected ? `${label}, selected` : label}
      onPress={onPress}
      disabled={disabled}
      style={({ pressed }) => [styles.chip, selected && { backgroundColor: colors.primary, borderColor: colors.primary }, pressed && !selected && { backgroundColor: colors.primarySoft }, disabled && { opacity: 0.5 }]}
    >
      {icon ? <Icon name={icon} size="sm" color={selected ? colors.onPrimary : colors.primary} strong /> : selected ? <Icon name="check" size="sm" color={colors.onPrimary} strong /> : null}
      <Text variant="small" style={{ color: selected ? colors.onPrimary : colors.text, fontFamily: family.semibold }}>{label}</Text>
    </Pressable>
  );
}

/** A small label with colour AND words (for example "Pending" or "Paid"). */
export function Badge({ label, tone = "neutral", icon }: { label: string; tone?: "neutral" | "good" | "warn" | "bad" | "info" | "gold"; icon?: IconName }) {
  const fg = tone === "good" ? colors.success : tone === "warn" ? colors.warning : tone === "bad" ? colors.danger : tone === "info" ? colors.info : tone === "gold" ? colors.onAccent : colors.muted;
  const bg = tone === "good" ? colors.successBg : tone === "warn" ? colors.warningBg : tone === "bad" ? colors.dangerBg : tone === "info" ? colors.infoBg : tone === "gold" ? colors.accentSoft : colors.skeleton;
  return (
    <View style={[styles.badge, { backgroundColor: bg }]}>
      {icon ? <Icon name={icon} size={13} color={fg} strong /> : null}
      <Text variant="caption" style={{ color: fg, fontFamily: family.bold }}>{label}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  chip: { minHeight: TAP, flexDirection: "row", alignItems: "center", gap: space.xs, paddingHorizontal: space.lg, borderRadius: radius.pill, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface },
  badge: { alignSelf: "flex-start", flexDirection: "row", alignItems: "center", gap: 4, paddingHorizontal: space.sm + 2, paddingVertical: 4, borderRadius: radius.pill },
});

export const MIN_TAP = TAP;
