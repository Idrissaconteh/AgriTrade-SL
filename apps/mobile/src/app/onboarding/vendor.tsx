import { router } from "expo-router";
import { useState } from "react";
import { Pressable, StyleSheet, View } from "react-native";

import { previewVendorLocation, vendorOnboarding, type LocationCandidate } from "@/api/auth";
import { ApiError, fieldError } from "@/api/client";
import { BrandMark } from "@/components/BrandMark";
import { Button } from "@/components/Button";
import { Field } from "@/components/Field";
import { Icon } from "@/components/Icon";
import { Screen } from "@/components/Screen";
import { Banner, errorMessage } from "@/components/States";
import { Text } from "@/components/Text";
import { DistrictPicker } from "@/features/onboarding/DistrictPicker";
import { t } from "@/lib/strings";
import { useSession } from "@/session/SessionProvider";
import { colors, radius, space, TAP } from "@/theme/tokens";
import { OpenStreetMapPreview } from "@/components/OpenStreetMapPreview";

export default function VendorOnboarding() {
  const { reloadOnboarding, signOut, onboarding } = useSession();
  const [nin, setNin] = useState("");
  const [consent, setConsent] = useState(false);
  const [storeName, setStoreName] = useState("");
  const [about, setAbout] = useState("");
  const [districtId, setDistrictId] = useState<string | null>(null);
  const [address, setAddress] = useState("");
  const [candidate, setCandidate] = useState<LocationCandidate | null>(null);
  const [locationBusy, setLocationBusy] = useState(false);
  const [locationMessage, setLocationMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);

  const ready = nin.trim().length >= 3 && consent && storeName.trim().length >= 2 && !!districtId && address.trim().length >= 5;

  async function locate() {
    if (!districtId || address.trim().length < 5) return;
    setLocationBusy(true); setLocationMessage("");
    try {
      const result = await previewVendorLocation({ address: address.trim(), districtId });
      setCandidate(result.candidate);
      setLocationMessage(result.candidate ? `Found a ${result.candidate.precision} match (${result.candidate.confidence}% confidence). Check the pin before sending.` : "We could not find that address yet. Add a nearby town, chiefdom or landmark.");
    } catch (e) { setLocationMessage(errorMessage(e)); }
    setLocationBusy(false);
  }

  async function submit() {
    if (!ready || !districtId) return;
    setBusy(true); setError(null);
    try {
      await vendorOnboarding({ nin: nin.trim(), consent: true, store: { name: storeName.trim(), districtId, address: address.trim(), ...(about.trim() ? { description: about.trim() } : {}) } });
      await reloadOnboarding();
      router.replace("/");
    } catch (e) { setError(e); setBusy(false); }
  }

  const emailFirst = error instanceof ApiError && error.code === "EMAIL_NOT_VERIFIED";
  const ninRefused = error instanceof ApiError && error.code === "NIN_NOT_ALLOWED";
  const already = error instanceof ApiError && error.code === "ALREADY_SUBMITTED";
  return (
    <Screen footer={<Button title={t.onboarding.submit} onPress={submit} loading={busy} disabled={!ready} />}>
      <BrandMark size={44} />
      <Text variant="h1">{t.onboarding.vendorTitle}</Text>
      {onboarding?.reviewStatus === "rejected" && onboarding.rejectionReason ? <Banner tone="warning" text={onboarding.rejectionReason} /> : null}
      {error ? (
        <Banner
          tone="error"
          text={emailFirst ? t.onboarding.emailFirst : ninRefused ? t.onboarding.idNotAllowed : already ? t.onboarding.alreadySent : errorMessage(error)}
          actionLabel={emailFirst ? t.verify.bannerAction : undefined}
          onAction={emailFirst ? () => router.push("/confirm-email" as never) : undefined}
        />
      ) : null}
      <Field label={t.onboarding.nin} hint={t.onboarding.ninHint} value={nin} onChangeText={setNin} autoCapitalize="characters" error={fieldError(error, "nin")} />
      <Pressable
        accessibilityRole="checkbox"
        accessibilityState={{ checked: consent }}
        accessibilityLabel={t.onboarding.consent}
        onPress={() => setConsent((c) => !c)}
        style={styles.consent}
      >
        <View style={[styles.box, consent && { backgroundColor: colors.primary, borderColor: colors.primary }]}>
          {consent ? <Icon name="check" size="sm" color={colors.onPrimary} strong /> : null}
        </View>
        <Text variant="body" style={{ flex: 1 }}>{t.onboarding.consent}</Text>
      </Pressable>
      <Field label={t.onboarding.storeName} hint={t.onboarding.storeHint} value={storeName} onChangeText={setStoreName} autoCapitalize="words" error={fieldError(error, "store.name")} />
      <Field label={`${t.onboarding.storeDescription} (${t.common.optional})`} value={about} onChangeText={setAbout} multiline maxLength={500} autoCapitalize="sentences" />
      <DistrictPicker label={t.onboarding.storeDistrict} value={districtId} onChange={setDistrictId} />
      <Field label="Store address or landmark" hint="Use a town, chiefdom, road, landmark or nearby place so AgriAI can locate your store on the map." value={address} onChangeText={(v) => { setAddress(v); setCandidate(null); }} multiline maxLength={250} autoCapitalize="words" error={fieldError(error, "store.address")} />
      <Button title={locationBusy ? "Locating…" : "Find my store on the map"} variant="secondary" loading={locationBusy} disabled={!districtId || address.trim().length < 5} onPress={locate} />
      {locationMessage ? <Banner tone={candidate ? "info" : "warning"} text={locationMessage} /> : null}
      {candidate ? <OpenStreetMapPreview latitude={candidate.latitude} longitude={candidate.longitude} label={candidate.label} /> : null}
      <Button title={t.profile.logout} variant="link" onPress={signOut} />
    </Screen>
  );
}

const styles = StyleSheet.create({
  consent: { flexDirection: "row", alignItems: "center", gap: space.md, minHeight: TAP },
  box: { width: 28, height: 28, borderRadius: radius.sm, borderWidth: 2, borderColor: colors.muted, alignItems: "center", justifyContent: "center" },
});
