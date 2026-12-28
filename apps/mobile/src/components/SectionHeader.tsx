import { Pressable, View } from "react-native";

import { colors, space } from "@/theme/tokens";
import { Icon } from "./Icon";
import { Text } from "./Text";

/** A section title with an optional "See all" link on the right. */
export function SectionHeader({ title, action, onAction }: { title: string; action?: string; onAction?: () => void }) {
  return (
    <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: space.md }}>
      <Text variant="h2" accessibilityRole="header" style={{ flex: 1 }}>{title}</Text>
      {action && onAction ? (
        <Pressable accessibilityRole="button" accessibilityLabel={`${action}: ${title}`} onPress={onAction} hitSlop={10} style={{ flexDirection: "row", alignItems: "center", gap: 2, minHeight: 44 }}>
          <Text variant="small" style={{ color: colors.primary }}>{action}</Text>
          <Icon name="chevron-right" size="sm" color={colors.primary} strong />
        </Pressable>
      ) : null}
    </View>
  );
}
