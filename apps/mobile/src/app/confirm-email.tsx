import { router } from "expo-router";
import { useState } from "react";

import { resendVerification, verifyEmail } from "@/api/auth";
import { Button } from "@/components/Button";
import { Field } from "@/components/Field";
import { Header } from "@/components/Header";
import { Screen } from "@/components/Screen";
import { Banner, errorMessage } from "@/components/States";
import { Text } from "@/components/Text";
import { t } from "@/lib/strings";
import { useSession } from "@/session/SessionProvider";

/** Confirm an email with the code we sent. Vendors with an email must do this before they can send their details. */
export default function ConfirmEmail() {
  const { reloadUser, reloadOnboarding } = useSession();
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ tone: "success" | "error"; text: string } | null>(null);
  const [done, setDone] = useState(false);

  async function confirm() {
    setBusy(true); setMsg(null);
    try {
      await verifyEmail(code.trim());
      await reloadUser();
      await reloadOnboarding();
      setDone(true);
      setMsg({ tone: "success", text: t.verify.done });
    } catch (e) { setMsg({ tone: "error", text: errorMessage(e) }); }
    setBusy(false);
  }
  async function resend() {
    setMsg(null);
    try { await resendVerification(); setMsg({ tone: "success", text: t.verify.resent }); } catch (e) { setMsg({ tone: "error", text: errorMessage(e) }); }
  }

  return (
    <Screen>
      <Header />
      <Text variant="h1">{t.verify.title}</Text>
      <Text variant="body">{t.verify.intro}</Text>
      {__DEV__ ? <Text variant="muted">{t.verify.devNote}</Text> : null}
      {msg ? <Banner tone={msg.tone} text={msg.text} /> : null}
      {done ? (
        <Button title={t.common.continue} onPress={() => router.replace("/")} />
      ) : (
        <>
          <Field label={t.verify.code} value={code} onChangeText={setCode} />
          <Button title={t.verify.confirm} onPress={confirm} loading={busy} disabled={code.trim().length < 20} />
          <Button title={t.verify.resend} variant="link" onPress={resend} />
        </>
      )}
    </Screen>
  );
}
