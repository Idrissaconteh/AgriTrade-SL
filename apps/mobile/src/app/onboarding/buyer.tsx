import { router } from "expo-router";
import { useState } from "react";

import { buyerOnboarding } from "@/api/auth";
import { BrandMark } from "@/components/BrandMark";
import { Button } from "@/components/Button";
import { Screen } from "@/components/Screen";
import { Banner, errorMessage } from "@/components/States";
import { Text } from "@/components/Text";
import { DistrictPicker } from "@/features/onboarding/DistrictPicker";
import { t } from "@/lib/strings";
import { useSession } from "@/session/SessionProvider";

export default function BuyerOnboarding() {
  const { reloadOnboarding, signOut } = useSession();
  const [districtId, setDistrictId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);

  async function submit() {
    if (!districtId) return;
    setBusy(true); setError(null);
    try {
      await buyerOnboarding({ districtId });
      await reloadOnboarding();
      router.replace("/");
    } catch (e) { setError(e); setBusy(false); }
  }

  return (
    <Screen footer={<Button title={t.common.continue} onPress={submit} loading={busy} disabled={!districtId} />}>
      <BrandMark size={44} />
      <Text variant="h1">{t.onboarding.buyerTitle}</Text>
      <Text variant="body">{t.onboarding.buyerIntro}</Text>
      {error ? <Banner tone="error" text={errorMessage(error)} /> : null}
      <DistrictPicker label={t.onboarding.chooseDistrict} value={districtId} onChange={setDistrictId} />
      <Button title={t.profile.logout} variant="link" onPress={signOut} />
    </Screen>
  );
}
