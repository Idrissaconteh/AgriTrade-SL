import { StyleSheet, View } from "react-native";

import { goBack } from "@/lib/navigation";
import { t } from "@/lib/strings";
import { space, TAP } from "@/theme/tokens";
import { IconButton } from "./Button";
import { Text } from "./Text";

/** The top bar inside a stack screen: a round back button, a centred title, and room on the right. */
export function Header({ title, onBack, right }: { title?: string; onBack?: () => void; right?: React.ReactNode }) {
  return (
    <View style={styles.bar}>
      <IconButton icon="back" label={t.common.back} onPress={onBack ?? (() => goBack())} />
      <Text variant="title" accessibilityRole="header" style={{ flex: 1, textAlign: "center" }} numberOfLines={1}>{title ?? ""}</Text>
      <View style={{ minWidth: 46, alignItems: "flex-end" }}>{right}</View>
    </View>
  );
}

const styles = StyleSheet.create({
  bar: { flexDirection: "row", alignItems: "center", minHeight: TAP, gap: space.md },
});
