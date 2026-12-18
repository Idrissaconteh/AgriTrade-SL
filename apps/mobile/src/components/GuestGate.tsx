import { router } from "expo-router";
import { View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

import { t } from "@/lib/strings";
import { colors, space } from "@/theme/tokens";
import { Button } from "./Button";
import { Icon, type IconName } from "./Icon";
import { Text } from "./Text";

/** What a person who is not signed in sees on a screen that needs an account (orders, profile): why, and a way in. */
export function GuestGate({ icon, title, text }: { icon: IconName; title: string; text: string }) {
  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: colors.bg }} edges={["top", "left", "right"]}>
      <View style={{ flex: 1, padding: space.xl, alignItems: "center", justifyContent: "center", gap: space.lg }}>
        <View style={{ width: 72, height: 72, borderRadius: 36, backgroundColor: colors.primarySoft, alignItems: "center", justifyContent: "center" }}>
          <Icon name={icon} size="lg" color={colors.primary} strong />
        </View>
        <View style={{ gap: space.sm, alignItems: "center" }}>
          <Text variant="h2" style={{ textAlign: "center" }}>{title}</Text>
          <Text variant="body" style={{ color: colors.muted, textAlign: "center" }}>{text}</Text>
        </View>
        <View style={{ alignSelf: "stretch", gap: space.md }}>
          <Button title={t.welcome.login} onPress={() => router.push("/login" as never)} />
          <Button title={t.welcome.signup} variant="secondary" onPress={() => router.push("/signup" as never)} />
        </View>
      </View>
    </SafeAreaView>
  );
}
