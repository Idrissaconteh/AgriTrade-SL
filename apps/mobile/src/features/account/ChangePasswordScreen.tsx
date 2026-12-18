import { router } from "expo-router";
import { useState } from "react";

import { changePassword } from "@/api/account";
import { fieldError } from "@/api/client";
import { Button } from "@/components/Button";
import { Field } from "@/components/Field";
import { Header } from "@/components/Header";
import { Screen } from "@/components/Screen";
import { Banner, errorMessage } from "@/components/States";
import { Text } from "@/components/Text";
import { t } from "@/lib/strings";
import { useSession } from "@/session/SessionProvider";

/** The server ends every session when the password changes, so afterwards the person logs in again. */
export default function ChangePasswordScreen() {
  const { signOut } = useSession();
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const ready = current.length > 0 && next.length >= 8 && next !== current;

  async function submit() {
    setBusy(true); setError(null);
    try {
      await changePassword(current, next);
      await signOut();
      router.replace("/");
    } catch (e) { setError(e); setBusy(false); }
  }

  return (
    <Screen footer={<Button title={t.account.changePassword} onPress={submit} loading={busy} disabled={!ready} />}>
      <Header />
      <Text variant="h1">{t.account.password}</Text>
      <Text variant="muted">{t.account.passwordIntro}</Text>
      {error ? <Banner tone="error" text={errorMessage(error)} /> : null}
      <Field label={t.account.currentPassword} value={current} onChangeText={setCurrent} secure autoComplete="current-password" error={fieldError(error, "currentPassword")} />
      <Field label={t.account.newPassword} hint={t.account.newPasswordHint} value={next} onChangeText={setNext} secure autoComplete="new-password" error={fieldError(error, "newPassword")} />
    </Screen>
  );
}
