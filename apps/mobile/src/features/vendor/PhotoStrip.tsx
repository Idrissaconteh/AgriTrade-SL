import { Image } from "expo-image";
import { useState } from "react";
import { Pressable, ScrollView, StyleSheet, View } from "react-native";

import { Button } from "@/components/Button";
import { Field } from "@/components/Field";
import { Icon } from "@/components/Icon";
import { Banner } from "@/components/States";
import { Text } from "@/components/Text";
import { pickPhoto, type PhotoSource } from "@/lib/photos";
import { t } from "@/lib/strings";
import { colors, radius, space } from "@/theme/tokens";

export interface StripPhoto {
  key: string;
  uri: string;
  /** a link the vendor pasted (the phone shows it from that website) instead of a file from this phone */
  link?: boolean;
}

/** Looks like a public web address that starts with https (the server checks again). */
const looksOk = (u: string) => /^https:\/\/[^\s/]+\.[^\s/]+\S*$/i.test(u.trim());

/**
 * A row of photos with a remove button on each, and ways to add another (at most `max`): take one, choose one, or paste a link to
 * a picture that is already online. The link option shows only when `onAddLink` is given.
 */
export function PhotoStrip({ photos, max = 5, busy, onAdd, onAddLink, onRemove }: {
  photos: StripPhoto[]; max?: number; busy?: boolean;
  onAdd: (uri: string) => void | Promise<void>; onAddLink?: (url: string) => void | Promise<void>; onRemove: (key: string) => void | Promise<void>;
}) {
  const [problem, setProblem] = useState("");
  const [picking, setPicking] = useState(false);
  const [linking, setLinking] = useState(false);
  const [url, setUrl] = useState("");

  async function add(source: PhotoSource) {
    setProblem(""); setPicking(true);
    try {
      const uri = await pickPhoto(source);
      if (uri) await onAdd(uri);
    } catch (e) { setProblem(e instanceof Error ? e.message : t.common.somethingWrong); }
    setPicking(false);
  }

  async function addLink() {
    if (!onAddLink) return;
    setProblem(""); setPicking(true);
    try { await onAddLink(url.trim()); setUrl(""); setLinking(false); } catch (e) { setProblem(e instanceof Error ? e.message : t.common.somethingWrong); }
    setPicking(false);
  }

  const full = photos.length >= max;
  return (
    <View style={{ gap: space.md }}>
      {problem ? <Banner tone="error" text={problem} /> : null}
      {photos.length ? (
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: space.sm }}>
          {photos.map((p, i) => (
            <View key={p.key} style={styles.thumb}>
              <Image source={{ uri: p.uri }} style={{ width: "100%", height: "100%", borderRadius: radius.md }} contentFit="cover" accessibilityIgnoresInvertColors />
              {i === 0 ? <View style={styles.cover}><Text variant="caption" style={{ color: colors.onPrimary, fontSize: 11 }}>Cover</Text></View> : null}
              <Pressable accessibilityRole="button" accessibilityLabel={t.vendor.removePhoto} onPress={() => onRemove(p.key)} disabled={busy || picking} style={styles.x}>
                <Icon name="close" size="sm" color={colors.onPrimary} strong />
              </Pressable>
            </View>
          ))}
        </ScrollView>
      ) : (
        <View style={styles.empty}>
          <Icon name="image" size="xl" color={colors.primary} />
          <Text variant="muted" style={{ textAlign: "center" }}>Good photos help your produce sell.</Text>
        </View>
      )}
      {full ? <Text variant="muted">{t.vendor.photoLimit}</Text> : (
        <View style={{ gap: space.sm }}>
          <View style={{ flexDirection: "row", gap: space.sm }}>
            <Button title={t.vendor.fromCamera} icon="camera" variant="soft" onPress={() => add("camera")} loading={picking || busy} style={{ flex: 1, paddingHorizontal: space.md }} />
            <Button title={t.vendor.fromGallery} icon="image" variant="soft" onPress={() => add("library")} loading={picking || busy} style={{ flex: 1, paddingHorizontal: space.md }} />
          </View>
          {onAddLink ? (
            linking ? (
              <View style={{ gap: space.sm }}>
                <Field icon="link" label="Picture link" hint="A public https address of a picture, for example from your own website." value={url} onChangeText={setUrl} keyboardType="url" autoCapitalize="none" placeholder="https://" error={url.length > 8 && !looksOk(url) ? "Start with https:// and use a full address." : undefined} />
                <View style={{ flexDirection: "row", gap: space.sm }}>
                  <Button title="Add picture" variant="primary" onPress={addLink} loading={picking || busy} disabled={!looksOk(url)} style={{ flex: 1 }} />
                  <Button title={t.common.cancel} variant="secondary" onPress={() => { setLinking(false); setUrl(""); }} disabled={picking} />
                </View>
              </View>
            ) : <Button title="Add by link" icon="link" variant="link" onPress={() => setLinking(true)} />
          ) : null}
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  thumb: { width: 120, height: 120, borderRadius: radius.md, backgroundColor: colors.skeleton },
  x: { position: "absolute", top: 6, right: 6, width: 30, height: 30, borderRadius: 15, backgroundColor: "rgba(16,35,26,0.7)", alignItems: "center", justifyContent: "center" },
  cover: { position: "absolute", left: 6, bottom: 6, paddingHorizontal: 8, paddingVertical: 2, borderRadius: 10, backgroundColor: "rgba(16,35,26,0.7)" },
  empty: { alignItems: "center", gap: space.sm, padding: space.xl, borderRadius: radius.lg, borderWidth: 1.5, borderStyle: "dashed", borderColor: colors.borderStrong, backgroundColor: colors.surfaceAlt },
});
