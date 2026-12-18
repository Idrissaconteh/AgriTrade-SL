import { router } from "expo-router";
import { useState } from "react";
import { View } from "react-native";

import { Badge } from "@/components/Chip";
import { Button } from "@/components/Button";
import { Icon } from "@/components/Icon";
import { Screen } from "@/components/Screen";
import { Banner, errorMessage } from "@/components/States";
import { Text } from "@/components/Text";
import { t } from "@/lib/strings";
import { useSession } from "@/session/SessionProvider";
import { colors, space } from "@/theme/tokens";

/** A vendor waits here until an admin approves them. If they were turned down, they see why and can fix it. */
export default function Waiting() {
  const { onboarding, reloadOnboarding, signOut } = useSession();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const rejected = onboarding?.reviewStatus === "rejected";

  async function check() {
    setBusy(true); setError(null);
    try {
      const o = await reloadOnboarding();
      if (o?.reviewStatus === "approved") router.replace("/");
    } catch (e) { setError(e); }
    setBusy(false);
  }

  return (
    <Screen onRefresh={check} refreshing={busy}>
      <View style={{ alignItems: "center", gap: space.lg, paddingVertical: space.xl }}>
        <View style={{ width: 96, height: 96, borderRadius: 48, backgroundColor: rejected ? colors.dangerBg : colors.warningBg, alignItems: "center", justifyContent: "center" }}>
          <Icon name={rejected ? "list" : "clock"} size={44} color={rejected ? colors.danger : colors.warning} />
        </View>
        <Text variant="h1" style={{ textAlign: "center" }}>{rejected ? t.onboarding.rejectedTitle : t.onboarding.waitingTitle}</Text>
        <Badge label={rejected ? "Not approved yet" : t.onboarding.pending} tone={rejected ? "bad" : "warn"} />
        {rejected ? (
          <Banner tone="warning" text={onboarding?.rejectionReason ?? "Please check your details and send them again."} />
        ) : (
          <Text variant="body" style={{ textAlign: "center" }}>{t.onboarding.waitingText}</Text>
        )}
      </View>
      {error ? <Banner tone="error" text={errorMessage(error)} /> : null}
      {rejected ? (
        <Button title={t.onboarding.rejectedFix} onPress={() => router.push("/onboarding/vendor" as never)} />
      ) : (
        <Button title={t.onboarding.checkAgain} onPress={check} loading={busy} />
      )}
      <Button title={t.profile.logout} variant="link" onPress={signOut} />
    </Screen>
  );
}
