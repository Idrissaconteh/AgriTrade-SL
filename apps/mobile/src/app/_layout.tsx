import {
  PlusJakartaSans_400Regular, PlusJakartaSans_500Medium, PlusJakartaSans_600SemiBold, PlusJakartaSans_700Bold, PlusJakartaSans_800ExtraBold, useFonts,
} from "@expo-google-fonts/plus-jakarta-sans";
import { Stack } from "expo-router";
import { StatusBar } from "expo-status-bar";
import { StyleSheet, View } from "react-native";

import { ApiError } from "@/api/client";
import { ErrorState } from "@/components/States";
import { OfflineBanner } from "@/components/OfflineBanner";
import { Splash } from "@/components/Splash";
import { GuestCartProvider } from "@/session/guestCart";
import { SessionProvider, useSession } from "@/session/SessionProvider";
import { colors, space } from "@/theme/tokens";

export default function RootLayout() {
  const [fontsReady] = useFonts({ PlusJakartaSans_400Regular, PlusJakartaSans_500Medium, PlusJakartaSans_600SemiBold, PlusJakartaSans_700Bold, PlusJakartaSans_800ExtraBold });
  if (!fontsReady) return <Splash />; // a moment, so no text ever shows in the wrong font
  return (
    <GuestCartProvider>
      <SessionProvider>
        <StatusBar style="dark" />
        <View style={{ flex: 1 }}>
          <OfflineBanner />
          <Root />
        </View>
      </SessionProvider>
    </GuestCartProvider>
  );
}

/**
 * Which screens exist depends on who is signed in: visitors browse the buyer tabs as guests (and can open the sign in and sign up
 * screens), new people see onboarding, then buyers and vendors get their own tabs. The server checks every request again; this only decides what is shown.
 */
function Root() {
  const { phase, destination, retryStart } = useSession();

  if (phase === "loading") return <Splash />;
  if (phase === "offline") {
    return (
      <View style={styles.splash}>
        <ErrorState error={new ApiError("NETWORK", 0, "")} onRetry={retryStart} />
      </View>
    );
  }

  const signedOut = phase === "signedOut";
  const signedIn = phase === "signedIn";
  const inBuyer = destination === "/(buyer)/home";
  const inVendor = destination === "/(vendor)/dashboard";
  const inOnboarding = signedIn && !inBuyer && !inVendor;

  return (
    <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: colors.bg } }}>
      <Stack.Screen name="index" />
      <Stack.Protected guard={signedOut}>
        <Stack.Screen name="(auth)" />
      </Stack.Protected>
      <Stack.Protected guard={signedIn}>
        <Stack.Screen name="confirm-email" />
        <Stack.Screen name="notifications" />
        <Stack.Screen name="assistant" />
        <Stack.Screen name="prices/alerts" />
        <Stack.Screen name="account/password" />
      </Stack.Protected>
      <Stack.Protected guard={signedIn || signedOut}>
        <Stack.Screen name="prices/index" />
        <Stack.Screen name="prices/[cropId]" />
      </Stack.Protected>
      <Stack.Protected guard={inOnboarding}>
        <Stack.Screen name="onboarding" />
      </Stack.Protected>
      <Stack.Protected guard={inBuyer}>
        <Stack.Screen name="(buyer)" />
        <Stack.Screen name="listing/[id]" />
        <Stack.Screen name="store/[id]" />
        <Stack.Screen name="checkout/[storeId]" />
        <Stack.Screen name="order/[id]" />
        <Stack.Screen name="account/blocked" />
      </Stack.Protected>
      <Stack.Protected guard={inVendor}>
        <Stack.Screen name="(vendor)" />
        <Stack.Screen name="vendor/listing/[id]" />
        <Stack.Screen name="vendor/new-listing" />
        <Stack.Screen name="vendor/order/[id]" />
        <Stack.Screen name="vendor/earnings" />
        <Stack.Screen name="vendor/request-crop" />
        <Stack.Screen name="vendor/edit-store" />
        <Stack.Screen name="vendor/messages" />
      </Stack.Protected>
    </Stack>
  );
}

const styles = StyleSheet.create({
  splash: { flex: 1, alignItems: "center", justifyContent: "center", gap: space.lg, backgroundColor: colors.bg, padding: space.xl },
});
