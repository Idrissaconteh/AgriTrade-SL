import { router } from "expo-router";
import { View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

import { BrandMark } from "@/components/BrandMark";
import { Button } from "@/components/Button";
import { HeroArt } from "@/components/HeroArt";
import { Text } from "@/components/Text";
import { t } from "@/lib/strings";
import { colors, space } from "@/theme/tokens";

export default function Welcome() {
  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: colors.bg }} edges={["top", "bottom", "left", "right"]}>
      <View style={{ flex: 1, padding: space.xl, justifyContent: "space-between" }}>
        <View style={{ alignItems: "center", justifyContent: "center", flex: 1 }}>
          <HeroArt />
        </View>
        <View style={{ gap: space.lg }}>
          <View style={{ gap: space.sm }}>
            <View style={{ flexDirection: "row", alignItems: "center", gap: space.md }}>
              <BrandMark size={40} />
              <Text variant="h2" style={{ color: colors.primaryDark }}>{t.appName}</Text>
            </View>
            <Text variant="display">Fresh from the farm, to your door.</Text>
            <Text variant="body" style={{ color: colors.muted }}>{t.tagline}</Text>
          </View>
          <View style={{ gap: space.md }}>
            <Button title={t.welcome.signup} iconRight="forward" onPress={() => router.push("/signup" as never)} />
            <Button title={t.welcome.login} variant="secondary" onPress={() => router.push("/login" as never)} />
            <Text variant="caption" style={{ textAlign: "center" }}>{t.welcome.terms}</Text>
          </View>
        </View>
      </View>
    </SafeAreaView>
  );
}
