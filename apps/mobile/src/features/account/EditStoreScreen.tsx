import { useState } from "react";

import { updateStore } from "@/api/account";
import { fieldError } from "@/api/client";
import type { StoreBanner } from "@/api/browse";
import { Button } from "@/components/Button";
import { Field } from "@/components/Field";
import { Header } from "@/components/Header";
import { Screen } from "@/components/Screen";
import { Banner, ErrorState, SkeletonList, errorMessage } from "@/components/States";
import { Text } from "@/components/Text";
import { DistrictPicker } from "@/features/onboarding/DistrictPicker";
import { useApi } from "@/hooks/useApi";
import { goBack } from "@/lib/navigation";
import { t } from "@/lib/strings";
import { useSession } from "@/session/SessionProvider";

/** The vendor changes the store name, the about text and the district. */
export default function EditStoreScreen() {
  const { onboarding, reloadOnboarding } = useSession();
  const storeId = onboarding?.store?.id ?? null;
  const store = useApi<{ store: StoreBanner }>(storeId ? `/stores/${storeId}` : null);
  if (store.loading) return <Screen><Header /><SkeletonList count={2} /></Screen>;
  if (!store.data) return <Screen><Header /><ErrorState error={store.error} onRetry={store.reload} /></Screen>;
  return <Form initial={store.data.store} onSaved={reloadOnboarding} />;
}

function Form({ initial, onSaved }: { initial: StoreBanner; onSaved: () => Promise<unknown> }) {
  const [name, setName] = useState(initial.name);
  const [about, setAbout] = useState(initial.description ?? "");
  const [address, setAddress] = useState(initial.address ?? "");
  const [districtId, setDistrictId] = useState<string | null>(null); // empty means "keep the current district"
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const ready = name.trim().length >= 2;

  async function submit() {
    setBusy(true); setError(null);
    try {
      await updateStore({ name: name.trim(), description: about.trim() || null, address: address.trim(), ...(districtId ? { districtId } : {}) });
      await onSaved();
      goBack();
    } catch (e) { setError(e); setBusy(false); }
  }

  return (
    <Screen footer={<Button title={t.account.save} onPress={submit} loading={busy} disabled={!ready} />}>
      <Header />
      <Text variant="h1">{t.account.editStore}</Text>
      {error ? <Banner tone="error" text={errorMessage(error)} /> : null}
      <Field label={t.account.storeName} value={name} onChangeText={setName} autoCapitalize="words" error={fieldError(error, "name")} />
      <Field label={t.account.storeAbout} value={about} onChangeText={setAbout} multiline maxLength={500} autoCapitalize="sentences" />
      <Text variant="muted">Now in: {initial.district}. Choose below only if you want to change it.</Text>
      <DistrictPicker label={t.account.storeDistrict} value={districtId} onChange={setDistrictId} />
      <Field label="Store address or landmark" hint="This is used to place your store on the OpenStreetMap map." value={address} onChangeText={setAddress} multiline maxLength={250} autoCapitalize="words" />
    </Screen>
  );
}
