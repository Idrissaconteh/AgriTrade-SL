import { useEffect, useState } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

import { checkConnection, isOffline, onConnectionChange } from "@/api/client";
import { t } from "@/lib/strings";
import { colors, space } from "@/theme/tokens";
import { Text } from "./Text";

/**
 * A bar at the top of every screen while the phone cannot reach the server. The screens keep showing what they have;
 * the bar says it may be old. It leaves by itself with the next successful call (pull to refresh or open a screen).
 */
export function OfflineBanner() {
  const [offline, setOffline] = useState(isOffline());
  useEffect(() => onConnectionChange(setOffline), []);
  if (!offline) return null;
  return (
    <SafeAreaView edges={["top"]} style={styles.wrap} accessibilityLiveRegion="polite">
      <View style={styles.bar} accessible accessibilityRole="alert">
        <Text variant="small" style={[styles.text, { flex: 1 }]}>{t.common.offline}</Text>
        <Pressable accessibilityRole="button" accessibilityLabel={t.common.offlineRetry} onPress={() => { void checkConnection(); }} hitSlop={10}>
          <Text variant="small" style={[styles.text, { textDecorationLine: "underline" }]}>{t.common.offlineRetry}</Text>
        </Pressable>
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  wrap: { backgroundColor: colors.warningBg },
  bar: { flexDirection: "row", alignItems: "center", gap: space.md, paddingVertical: space.sm, paddingHorizontal: space.lg, backgroundColor: colors.warningBg },
  text: { color: colors.warning, fontWeight: "600" },
});
