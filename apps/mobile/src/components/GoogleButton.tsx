import * as Google from "expo-auth-session/providers/google";
import { router } from "expo-router";
import * as WebBrowser from "expo-web-browser";
import { useEffect, useState } from "react";
import { Alert, Platform, View } from "react-native";

import { googleLogin } from "@/api/auth";
import { ApiError } from "@/api/client";
import { t } from "@/lib/strings";
import { useSession } from "@/session/SessionProvider";
import { space } from "@/theme/tokens";
import { Button } from "./Button";
import { Banner, errorMessage } from "./States";
import { Text } from "./Text";

WebBrowser.maybeCompleteAuthSession();

// The Google OAuth client IDs, set in apps/mobile/.env (see the web app's GOOGLE_CLIENT_IDS, which must list the same IDs).
const IDS = {
  webClientId: process.env.EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID,
  androidClientId: process.env.EXPO_PUBLIC_GOOGLE_ANDROID_CLIENT_ID,
  iosClientId: process.env.EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID,
};
const configured = !!(Platform.OS === "android" ? IDS.androidClientId ?? IDS.webClientId : Platform.OS === "ios" ? IDS.iosClientId ?? IDS.webClientId : IDS.webClientId);

/**
 * "Continue with Google". Hidden until the Google client IDs are set, so the app works without them.
 * On the sign up screen the role is already chosen (`role`); on the log in screen a first-time person is asked.
 */
export function GoogleButton({ role }: { role?: "buyer" | "vendor" }) {
  return configured ? <GoogleButtonInner role={role} /> : null;
}

function GoogleButtonInner({ role }: { role?: "buyer" | "vendor" }) {
  const { start } = useSession();
  const [request, response, promptAsync] = Google.useIdTokenAuthRequest(IDS);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function signIn(idToken: string, chosen?: "buyer" | "vendor") {
    setBusy(true); setError("");
    try {
      const session = await googleLogin({ idToken, ...(chosen ? { role: chosen } : {}), deviceLabel: `${Platform.OS} phone` });
      await start(session);
      router.replace("/");
    } catch (e) {
      setBusy(false);
      if (e instanceof ApiError && e.code === "ROLE_REQUIRED") {
        // first time on this app: ask what they want to do, then finish with the same Google token
        Alert.alert(t.google.roleTitle, t.google.roleText, [
          { text: t.signup.buy, onPress: () => void signIn(idToken, "buyer") },
          { text: t.signup.sell, onPress: () => void signIn(idToken, "vendor") },
          { text: t.common.cancel, style: "cancel" },
        ]);
      } else if (e instanceof ApiError && e.code === "ACCOUNT_EXISTS_USE_PASSWORD") setError(t.google.usePassword);
      else if (e instanceof ApiError && e.code === "ACCOUNT_UNAVAILABLE") setError(t.login.unavailable);
      else setError(errorMessage(e));
    }
  }

  const idToken = response?.type === "success" ? response.params.id_token : undefined;
  // closing the Google window is not an error; Google answering with an error (or no token) is
  const googleFailed = response?.type === "error" || (response?.type === "success" && !idToken);
  useEffect(() => { if (idToken) void signIn(idToken, role); }, [idToken]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <View style={{ gap: space.md }}>
      <Text variant="muted" style={{ textAlign: "center" }}>{t.common.or}</Text>
      {error || googleFailed ? <Banner tone="error" text={error || t.google.failed} /> : null}
      <Button title={t.google.continue} variant="secondary" icon="profile" loading={busy} disabled={!request} onPress={() => void promptAsync()} />
    </View>
  );
}
