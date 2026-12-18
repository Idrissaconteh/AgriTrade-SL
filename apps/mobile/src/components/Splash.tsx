import { ActivityIndicator, StyleSheet, View } from "react-native";

import { t } from "@/lib/strings";
import { colors, space } from "@/theme/tokens";
import { BrandMark } from "./BrandMark";
import { Text } from "./Text";

/** Shown for a moment while the app finds out who is signed in. */
export function Splash() {
  return (
    <View style={styles.splash} accessibilityLabel={t.common.loading}>
      <BrandMark size={84} />
      <Text variant="h1" style={{ color: colors.primaryDark }}>{t.appName}</Text>
      <ActivityIndicator color={colors.primary} />
    </View>
  );
}

const styles = StyleSheet.create({
  splash: { flex: 1, alignItems: "center", justifyContent: "center", gap: space.lg, backgroundColor: colors.bg, padding: space.xl },
});
