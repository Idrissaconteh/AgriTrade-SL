import { router } from "expo-router";
import { useState } from "react";
import { Platform, View } from "react-native";

import { login } from "@/api/auth";
import { ApiError } from "@/api/client";
import { Button } from "@/components/Button";
import { GoogleButton } from "@/components/GoogleButton";
import { Field } from "@/components/Field";
import { Header } from "@/components/Header";
import { Screen } from "@/components/Screen";
import { Banner, errorMessage } from "@/components/States";
import { Text } from "@/components/Text";
import { t } from "@/lib/strings";
import { useSession } from "@/session/SessionProvider";
import { space } from "@/theme/tokens";

export default function Login() {
  const { start } = useSession();
  const [identifier, setIdentifier] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function submit() {
    setBusy(true);
    setError("");
    try {
      const session = await login({ identifier: identifier.trim(), password, deviceLabel: `${Platform.OS} phone` });
      await start(session);
      router.replace("/");
    } catch (e) {
      if (e instanceof ApiError && e.code === "INVALID_CREDENTIALS") setError(t.login.wrongDetails);
      else if (e instanceof ApiError && e.code === "ACCOUNT_UNAVAILABLE") setError(t.login.unavailable);
      else setError(errorMessage(e));
      setBusy(false);
    }
  }

  return (
    <Screen>
      <Header />
      <View style={{ gap: space.xs }}>
        <Text variant="h1">{t.login.title}</Text>
        <Text variant="muted">Welcome back. Sign in to buy and sell fresh produce.</Text>
      </View>
      {error ? <Banner tone="error" text={error} /> : null}
      <View style={{ gap: space.md }}>
        <Field icon="mail" label={t.login.identifier} hint={t.login.identifierHint} value={identifier} onChangeText={setIdentifier} autoComplete="username" keyboardType="email-address" />
        <Field icon="lock" label={t.login.password} value={password} onChangeText={setPassword} secure autoComplete="current-password" />
      </View>
      <Button title={t.login.submit} onPress={submit} loading={busy} disabled={identifier.trim().length < 3 || password.length < 1} />
      <GoogleButton />
      <Button title={t.login.forgot} variant="link" onPress={() => router.push("/forgot-password" as never)} />
      <Button title={t.login.noAccount} variant="link" onPress={() => router.replace("/signup" as never)} />
    </Screen>
  );
}
