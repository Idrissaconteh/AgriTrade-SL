import { router } from "expo-router";
import { useState } from "react";
import { Pressable, StyleSheet, View } from "react-native";

import { signup } from "@/api/auth";
import { ApiError, fieldError } from "@/api/client";
import { Button } from "@/components/Button";
import { GoogleButton } from "@/components/GoogleButton";
import { Field } from "@/components/Field";
import { Header } from "@/components/Header";
import { Icon, type IconName } from "@/components/Icon";
import { Screen } from "@/components/Screen";
import { Banner, errorMessage } from "@/components/States";
import { Text } from "@/components/Text";
import { tidyPhone } from "@/lib/format";
import { t } from "@/lib/strings";
import { useSession } from "@/session/SessionProvider";
import { colors, radius, shadow, space } from "@/theme/tokens";

type Role = "buyer" | "vendor";

function RoleCard({ icon, title, text, onPress }: { icon: IconName; title: string; text: string; onPress: () => void }) {
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={`${title}. ${text}`} onPress={onPress} style={({ pressed }) => [styles.card, pressed && { borderColor: colors.primary }]}>
      <View style={styles.iconWrap}><Icon name={icon} size={30} color={colors.primary} /></View>
      <View style={{ flex: 1, gap: space.xs }}>
        <Text variant="h2">{title}</Text>
        <Text variant="muted">{text}</Text>
      </View>
      <Icon name="chevron-right" color={colors.muted} />
    </Pressable>
  );
}

export default function Signup() {
  const { start } = useSession();
  const [role, setRole] = useState<Role | null>(null);
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [tried, setTried] = useState(false);

  if (!role) {
    return (
      <Screen>
        <Header />
        <Text variant="h1">{t.signup.chooseTitle}</Text>
        <RoleCard icon="cart" title={t.signup.buy} text={t.signup.buyText} onPress={() => setRole("buyer")} />
        <RoleCard icon="store" title={t.signup.sell} text={t.signup.sellText} onPress={() => setRole("vendor")} />
        <Button title={t.signup.haveAccount} variant="link" onPress={() => router.replace("/login" as never)} />
      </Screen>
    );
  }

  const contactMissing = !phone.trim() && !email.trim();
  const nameBad = name.trim().length < 2;
  const passBad = password.length < 8;
  const localOk = !nameBad && !contactMissing && !passBad;

  async function submit() {
    setTried(true);
    if (!localOk || !role) return;
    setBusy(true);
    setError(null);
    try {
      const session = await signup({
        role, displayName: name.trim(), password,
        ...(phone.trim() ? { phone: tidyPhone(phone) } : {}), ...(email.trim() ? { email: email.trim() } : {}),
      });
      await start(session);
      router.replace("/");
    } catch (e) {
      setError(e);
      setBusy(false);
    }
  }

  const exists = error instanceof ApiError && error.code === "ACCOUNT_EXISTS";
  const fe = (f: string) => fieldError(error, f);
  return (
    <Screen>
      <Header onBack={() => setRole(null)} />
      <Text variant="h1">{t.signup.title}</Text>
      {error ? <Banner tone="error" text={exists ? t.signup.accountExists : errorMessage(error)} /> : null}
      <View style={{ gap: space.md }}>
        <Field label={t.signup.name} value={name} onChangeText={setName} autoCapitalize="words" autoComplete="name" error={tried && nameBad ? t.signup.name : fe("displayName")} />
        <Field label={t.signup.phone} hint={t.signup.phoneHint} value={phone} onChangeText={setPhone} keyboardType="phone-pad" autoComplete="tel" error={fe("phone")} />
        <Field label={`${t.signup.email} (${t.common.optional})`} hint={t.signup.emailHint} value={email} onChangeText={setEmail} keyboardType="email-address" autoComplete="email" error={fe("email")} />
        {tried && contactMissing ? <Text variant="error">{t.signup.contactNeeded}</Text> : null}
        <Field label={t.signup.password} hint={t.signup.passwordHint} value={password} onChangeText={setPassword} secure autoComplete="new-password" error={(tried && passBad ? t.signup.passwordHint : undefined) ?? fe("password")} />
      </View>
      <Button title={t.signup.submit} onPress={submit} loading={busy} />
      <GoogleButton role={role} />
      <Button title={t.signup.haveAccount} variant="link" onPress={() => router.replace("/login" as never)} />
    </Screen>
  );
}

const styles = StyleSheet.create({
  card: { flexDirection: "row", alignItems: "center", gap: space.lg, padding: space.lg, minHeight: 96, borderRadius: radius.lg, borderWidth: 1.5, borderColor: colors.border, backgroundColor: colors.surface, ...shadow.sm },
  iconWrap: { width: 60, height: 60, borderRadius: 30, backgroundColor: colors.primarySoft, alignItems: "center", justifyContent: "center" },
});
