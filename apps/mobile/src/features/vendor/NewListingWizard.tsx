import { router } from "expo-router";
import { useEffect, useState } from "react";
import { Pressable, StyleSheet, View } from "react-native";

import { addPhotoLink, createListing, cropsPath, publishListing, uploadPhoto, type CropInfo, type ExtraField, type NewOption, type UnitFull } from "@/api/vendor";
import { Button } from "@/components/Button";
import { Chip } from "@/components/Chip";
import { Field } from "@/components/Field";
import { Icon } from "@/components/Icon";
import { Header } from "@/components/Header";
import { Screen } from "@/components/Screen";
import { Banner, errorMessage, ErrorState, SkeletonList } from "@/components/States";
import { Text } from "@/components/Text";
import { FreshnessBadge, Stepper } from "@/features/browse/parts";
import { useApi } from "@/hooks/useApi";
import { goBack } from "@/lib/navigation";
import { money, toMinor } from "@/lib/format";
import { t } from "@/lib/strings";
import { colors, radius, space, TAP } from "@/theme/tokens";
import { PhotoStrip, type StripPhoto } from "./PhotoStrip";

const STEPS = 6;
const OTHER_SHELF_DAYS = 3;

interface Draft {
  unitId: string;
  price: string;
  quantity: string;
  pieces: string;
}

/** Add produce in six small steps: crop, how you sell it, harvest, details, photos, check and publish. */
export default function NewListingWizard() {
  const [step, setStep] = useState(1);
  const [crop, setCrop] = useState<CropInfo | null>(null);
  const [other, setOther] = useState(false);
  const [otherName, setOtherName] = useState("");
  const [query, setQuery] = useState("");
  const [applied, setApplied] = useState("");
  const [options, setOptions] = useState<Draft[]>([]);
  const [days, setDays] = useState(0);
  const [extras, setExtras] = useState<Record<string, string>>({}); // defId -> optionId
  const [description, setDescription] = useState("");
  const [photos, setPhotos] = useState<StripPhoto[]>([]);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState("");
  const [error, setError] = useState<unknown>(null);
  const [createdId, setCreatedId] = useState<string | null>(null);

  // search while typing, after a short pause
  useEffect(() => {
    const id = setTimeout(() => setApplied(query.trim()), 350);
    return () => clearTimeout(id);
  }, [query]);

  const crops = useApi<{ items: CropInfo[] }>(step === 1 ? cropsPath(applied || undefined) : null);
  const units = useApi<{ items: UnitFull[] }>("/catalog/units");
  const extraDefs = useApi<{ items: ExtraField[] }>(step === 4 ? "/catalog/extra-fields" : null);

  const allUnits = units.data?.items ?? [];
  const allowedUnits = other || !crop ? allUnits : allUnits.filter((u) => crop.unitIds.includes(u.id));
  const shelf = crop?.shelfLifeDays ?? OTHER_SHELF_DAYS;
  const name = crop?.nameEn ?? otherName.trim();
  const unitOf = (id: string) => allUnits.find((u) => u.id === id);

  const optionsOk = options.length > 0 && options.every((o) => {
    const u = unitOf(o.unitId);
    const price = toMinor(o.price);
    const q = Number(o.quantity);
    return !!u && price !== null && price > 0 && Number.isFinite(q) && q > 0 && (!u.requiresPieces || (Number(o.pieces) >= 1 && Number.isInteger(Number(o.pieces))));
  });
  const stepOk = step === 1 ? (!!crop || (other && otherName.trim().length >= 2)) : step === 2 ? optionsOk : true;

  function toggleUnit(u: UnitFull) {
    setOptions((cur) => cur.some((o) => o.unitId === u.id) ? cur.filter((o) => o.unitId !== u.id) : cur.length >= 4 ? cur : [...cur, { unitId: u.id, price: "", quantity: "", pieces: u.requiresPieces && crop?.typicalPiecesPerSet ? String(crop.typicalPiecesPerSet) : "" }]);
  }
  const patch = (unitId: string, p: Partial<Draft>) => setOptions((cur) => cur.map((o) => (o.unitId === unitId ? { ...o, ...p } : o)));

  const freshLabel = (() => {
    const ratio = (shelf - days) / shelf;
    return ratio <= 0 ? "expired" : ratio > 0.66 ? "fresh" : ratio > 0.33 ? "good" : "sell_soon";
  })() as "fresh" | "good" | "sell_soon" | "expired";

  async function publish(asDraft: boolean) {
    setBusy(true); setError(null); setProgress("");
    try {
      let id = createdId;
      if (!id) {
        const body = {
          ...(crop ? { cropId: crop.id } : { customCropName: otherName.trim() }),
          harvestedDaysAgo: days,
          ...(description.trim() ? { description: description.trim() } : {}),
          options: options.map((o): NewOption => {
            const u = unitOf(o.unitId)!;
            return { unitId: o.unitId, priceMinor: toMinor(o.price)!, quantity: Number(o.quantity), ...(u.requiresPieces ? { piecesPerSet: Number(o.pieces) } : {}) };
          }),
          extras: Object.entries(extras).map(([defId, optionId]) => ({ defId, optionId })),
        };
        id = (await createListing(body)).listing.id;
        setCreatedId(id);
      }
      for (let i = 0; i < photos.length; i++) {
        setProgress(t.vendor.wizard.uploading(i + 1, photos.length));
        if (photos[i].link) await addPhotoLink(id, photos[i].uri); else await uploadPhoto(id, photos[i].uri);
        setPhotos((cur) => cur.filter((p) => p.key !== photos[i].key)); // sent: do not send twice on a retry
      }
      if (!asDraft) await publishListing(id);
      router.replace(`/vendor/listing/${id}` as never);
    } catch (e) {
      setError(e); setBusy(false); setProgress("");
    }
  }

  const back = () => (step === 1 ? goBack() : setStep(step - 1));
  return (
    <Screen
      footer={
        step < STEPS ? (
          <Button title={t.common.continue} iconRight="forward" onPress={() => setStep(step + 1)} disabled={!stepOk} />
        ) : (
          <View style={{ gap: space.sm }}>
            <Button title={busy ? progress || t.vendor.publishing : t.vendor.wizard.publish} onPress={() => publish(false)} loading={busy} />
            <Button title={t.vendor.wizard.saveDraft} variant="secondary" onPress={() => publish(true)} disabled={busy} />
          </View>
        )
      }
    >
      <Header onBack={back} title={t.vendor.wizard.title} />
      <View style={{ gap: space.sm }}>
        <View style={{ flexDirection: "row", gap: 6 }} accessible accessibilityLabel={t.vendor.wizard.step(step, STEPS)}>
          {Array.from({ length: STEPS }, (_, i) => <View key={i} style={{ flex: 1, height: 6, borderRadius: 3, backgroundColor: i < step ? colors.primary : colors.border }} />)}
        </View>
        <Text variant="muted">{t.vendor.wizard.step(step, STEPS)}</Text>
      </View>

      {step === 1 ? (
        <View style={{ gap: space.md }}>
          <Text variant="h1">{t.vendor.wizard.crop}</Text>
          {!other ? (
            <>
              <Field label={t.vendor.wizard.cropSearch} value={query} onChangeText={setQuery} autoCapitalize="words" returnKeyType="search" />
              {crops.loading ? <SkeletonList count={2} /> : crops.error && !crops.data ? <ErrorState error={crops.error} onRetry={crops.reload} /> : (
                <View style={{ gap: space.sm }}>
                  {(crops.data?.items ?? []).slice(0, 30).map((c) => (
                    <Pressable key={c.id} accessibilityRole="radio" accessibilityState={{ selected: crop?.id === c.id }} onPress={() => { setCrop(c); setOptions([]); }} style={[styles.pick, crop?.id === c.id && { borderColor: colors.primary, backgroundColor: colors.successBg }]}>
                      <View style={{ flexDirection: "row", alignItems: "center", gap: space.md }}><Icon name={crop?.id === c.id ? "check-circle" : "dot"} color={crop?.id === c.id ? colors.primary : colors.borderStrong} strong /><Text variant="bodyStrong">{c.nameEn}</Text></View>
                    </Pressable>
                  ))}
                  {!(crops.data?.items.length) ? <Text variant="muted">No crop found with that name.</Text> : null}
                </View>
              )}
              <Button title={t.vendor.wizard.otherCrop} variant="secondary" onPress={() => { setOther(true); setCrop(null); setOptions([]); }} />
            </>
          ) : (
            <>
              <Field label={t.vendor.wizard.otherName} hint={t.vendor.wizard.otherHint} value={otherName} onChangeText={setOtherName} autoCapitalize="words" />
              <Button title={t.vendor.wizard.requestCrop} variant="link" onPress={() => router.push("/vendor/request-crop" as never)} />
              <Button title="Choose from the list instead" variant="link" onPress={() => { setOther(false); setOptions([]); }} />
            </>
          )}
        </View>
      ) : null}

      {step === 2 ? (
        <View style={{ gap: space.md }}>
          <Text variant="h1">{t.vendor.wizard.options}</Text>
          <Text variant="muted">{t.vendor.wizard.optionsHint}</Text>
          {units.loading ? <SkeletonList count={1} /> : (
            <View style={{ flexDirection: "row", flexWrap: "wrap", gap: space.sm }}>
              {allowedUnits.map((u) => <Chip key={u.id} label={u.name} selected={options.some((o) => o.unitId === u.id)} onPress={() => toggleUnit(u)} />)}
            </View>
          )}
          {options.map((o) => {
            const u = unitOf(o.unitId)!;
            const range = crop?.priceRanges.find((r) => r.unitId === o.unitId);
            const uname = u.code === "set" ? "set" : u.name.toLowerCase();
            return (
              <View key={o.unitId} style={styles.block}>
                <Text variant="title">{u.name}</Text>
                <Field label={t.vendor.wizard.pricePer(uname)} hint={range ? t.vendor.wizard.usual(money(range.minMinor), money(range.maxMinor)) : undefined} value={o.price} onChangeText={(v) => patch(o.unitId, { price: v })} keyboardType="decimal-pad" />
                <Field label={t.vendor.wizard.amount(uname)} value={o.quantity} onChangeText={(v) => patch(o.unitId, { quantity: v })} keyboardType="decimal-pad" />
                {u.requiresPieces ? <Field label={t.vendor.wizard.pieces} value={o.pieces} onChangeText={(v) => patch(o.unitId, { pieces: v })} keyboardType="number-pad" /> : null}
              </View>
            );
          })}
          {options.length === 0 ? <Text variant="muted">{t.vendor.wizard.needOption}</Text> : !optionsOk ? <Text variant="error">{t.vendor.wizard.fixPrices}</Text> : null}
        </View>
      ) : null}

      {step === 3 ? (
        <View style={{ gap: space.md }}>
          <Text variant="h1">{t.vendor.wizard.harvest}</Text>
          <Stepper value={days} min={0} step={1} max={Math.max(0, shelf - 1)} onChange={setDays} label="Days since harvest" />
          <Text variant="body">{days === 0 ? t.vendor.wizard.harvestToday : t.vendor.wizard.harvestAgo(days)}</Text>
          <View style={{ gap: space.xs }}>
            <Text variant="label">{t.vendor.wizard.fresh}</Text>
            <View style={{ flexDirection: "row" }}><FreshnessBadge label={freshLabel} /></View>
            <Text variant="muted">{name} stays fresh for about {shelf} days after harvest. Buyers see how many days are left.</Text>
          </View>
        </View>
      ) : null}

      {step === 4 ? (
        <View style={{ gap: space.md }}>
          <Text variant="h1">{t.vendor.wizard.extras}</Text>
          {extraDefs.loading ? <SkeletonList count={1} /> : (extraDefs.data?.items ?? [])
            .filter((d) => d.options.length && ((!d.appliesToCategoryId && !d.appliesToCropId) || d.appliesToCropId === crop?.id || (!!crop && d.appliesToCategoryId === crop.categoryId)))
            .map((d) => (
              <View key={d.id} style={{ gap: space.sm }}>
                <Text variant="label">{d.label}</Text>
                <View style={{ flexDirection: "row", flexWrap: "wrap", gap: space.sm }}>
                  {d.options.map((op) => <Chip key={op.id} label={op.label} selected={extras[d.id] === op.id} onPress={() => setExtras((cur) => { const n = { ...cur }; if (n[d.id] === op.id) delete n[d.id]; else n[d.id] = op.id; return n; })} />)}
                </View>
              </View>
            ))}
          <Field label={t.vendor.description} hint={t.vendor.descriptionHint} value={description} onChangeText={setDescription} multiline maxLength={1000} autoCapitalize="sentences" />
        </View>
      ) : null}

      {step === 5 ? (
        <View style={{ gap: space.md }}>
          <Text variant="h1">{t.vendor.wizard.photosStep}</Text>
          <Text variant="muted">{t.vendor.wizard.photosHint}</Text>
          <PhotoStrip photos={photos} onAdd={(uri) => setPhotos((cur) => [...cur, { key: `${Date.now()}-${cur.length}`, uri }])} onAddLink={(url) => setPhotos((cur) => [...cur, { key: `${Date.now()}-${cur.length}`, uri: url, link: true }])} onRemove={(key) => setPhotos((cur) => cur.filter((p) => p.key !== key))} />
        </View>
      ) : null}

      {step === 6 ? (
        <View style={{ gap: space.md }}>
          <Text variant="h1">{t.vendor.wizard.preview}</Text>
          {error ? <Banner tone="error" text={errorMessage(error)} /> : null}
          {createdId && error ? <Banner tone="warning" text="Your produce was saved, but a photo did not go through. Tap Publish to try again, or Save for later." /> : null}
          <View style={styles.block}>
            <Text variant="title">{name}</Text>
            <View style={{ flexDirection: "row" }}><FreshnessBadge label={freshLabel} /></View>
            <Text variant="muted">{days === 0 ? t.vendor.wizard.harvestToday : t.vendor.wizard.harvestAgo(days)}</Text>
            {options.map((o) => {
              const u = unitOf(o.unitId)!;
              return <Text key={o.unitId} variant="body">{money(toMinor(o.price) ?? 0)} / {u.code === "set" ? t.listing.setOf(Number(o.pieces)) : u.name.toLowerCase()} · {o.quantity} available</Text>;
            })}
            {description.trim() ? <Text variant="muted">{description.trim()}</Text> : null}
            <Text variant="muted">{photos.length ? `${photos.length} photo${photos.length === 1 ? "" : "s"}` : "No photos yet. Photos help it sell."}</Text>
          </View>
        </View>
      ) : null}
    </Screen>
  );
}

const styles = StyleSheet.create({
  pick: { minHeight: TAP, justifyContent: "center", padding: space.md, borderRadius: radius.md, borderWidth: 2, borderColor: colors.border, backgroundColor: colors.surface },
  block: { gap: space.sm, padding: space.md, borderRadius: radius.lg, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface },
});
