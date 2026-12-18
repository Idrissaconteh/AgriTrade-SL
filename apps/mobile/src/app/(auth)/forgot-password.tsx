import { router } from "expo-router";
import { useState } from "react";
import { View } from "react-native";

import { forgotPassword, resetPassword } from "@/api/auth";
import { ApiError, fieldError } from "@/api/client";
import { Button } from "@/components/Button";
import { Field } from "@/components/Field";
import { Header } from "@/components/Header";
import { Screen } from "@/components/Screen";
import { Banner, errorMessage } from "@/components/States";
import { Text } from "@/components/Text";
import { t } from "@/lib/strings";
import { space } from "@/theme/tokens";

export default function ForgotPassword() {
  const [step, setStep] = useState<"email" | "code" | "done">("email");
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);

  async function send() {
    setBusy(true); setError(null);
    try { await forgotPassword(email.trim()); setStep("code"); } catch (e) { setError(e); }
    setBusy(false);
  }
  async function reset() {
    setBusy(true); setError(null);
    try { await resetPassword(code.trim(), password); setStep("done"); } catch (e) { setError(e); }
    setBusy(false);
  }

  const invalid = error instanceof ApiError && error.code === "INVALID_TOKEN";
  return (
    <Screen>
      <Header />
      <Text variant="h1">{t.forgot.title}</Text>
      {error ? <Banner tone="error" text={invalid ? t.forgot.invalidCode : errorMessage(error)} /> : null}
      {step === "email" ? (
        <View style={{ gap: space.lg }}>
          <Text variant="body">{t.forgot.intro}</Text>
          <Field label={t.forgot.email} value={email} onChangeText={setEmail} keyboardType="email-address" autoComplete="email" />
          <Button title={t.forgot.send} onPress={send} loading={busy} disabled={!email.includes("@")} />
        </View>
      ) : null}
      {step === "code" ? (
        <View style={{ gap: space.lg }}>
          <Banner tone="success" text={t.forgot.sent} />
          <Field label={t.forgot.code} value={code} onChangeText={setCode} />
          <Field label={t.forgot.newPassword} hint={t.signup.passwordHint} value={password} onChangeText={setPassword} secure autoComplete="new-password" error={fieldError(error, "password")} />
          <Button title={t.forgot.reset} onPress={reset} loading={busy} disabled={code.trim().length < 20 || password.length < 8} />
        </View>
      ) : null}
      {step === "done" ? (
        <View style={{ gap: space.lg }}>
          <Banner tone="success" text={t.forgot.done} />
          <Button title={t.login.submit} onPress={() => router.replace("/login" as never)} />
        </View>
      ) : null}
    </Screen>
  );
}
