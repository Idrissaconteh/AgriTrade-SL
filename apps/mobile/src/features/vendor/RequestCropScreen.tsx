import { useState } from "react";

import { requestCrop } from "@/api/vendor";
import { Button } from "@/components/Button";
import { Field } from "@/components/Field";
import { Header } from "@/components/Header";
import { Screen } from "@/components/Screen";
import { Banner, errorMessage } from "@/components/States";
import { Text } from "@/components/Text";
import { goBack } from "@/lib/navigation";
import { t } from "@/lib/strings";

/** Ask an admin to add a crop that is not in the list. */
export default function RequestCropScreen() {
  const [name, setName] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [error, setError] = useState<unknown>(null);

  async function send() {
    setBusy(true); setError(null);
    try { await requestCrop(name.trim(), note); setDone(true); } catch (e) { setError(e); }
    setBusy(false);
  }
  return (
    <Screen>
      <Header />
      <Text variant="h1">{t.vendor.requestCropTitle}</Text>
      <Text variant="body">{t.vendor.requestCropHint}</Text>
      {error ? <Banner tone="error" text={errorMessage(error)} /> : null}
      {done ? (
        <>
          <Banner tone="success" text={t.vendor.requestSent} />
          <Button title={t.common.done} onPress={() => goBack()} />
        </>
      ) : (
        <>
          <Field label={t.vendor.wizard.otherName} value={name} onChangeText={setName} autoCapitalize="words" maxLength={80} />
          <Field label={`Anything else we should know? (${t.common.optional})`} value={note} onChangeText={setNote} multiline maxLength={500} autoCapitalize="sentences" />
          <Button title={t.common.continue} onPress={send} loading={busy} disabled={name.trim().length < 2} />
        </>
      )}
    </Screen>
  );
}
