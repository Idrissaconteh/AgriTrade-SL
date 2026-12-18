// Phone push notifications (E3). In-app notices always work; push is a bonus that only works in a development build or the
// real app: Expo Go on Android does not support remote push since SDK 53. Everything here fails quietly, and the
// notifications module is only loaded when push can work, so Expo Go never loads it.
import Constants, { ExecutionEnvironment } from "expo-constants";
import { Platform } from "react-native";

import { registerPushToken } from "@/api/prices";
import { api } from "@/api/client";

let registered: string | null = null;

/** Ask for permission, get this phone's push token and tell the server. Returns the token, or null when push is not possible. */
export async function registerForPush(): Promise<string | null> {
  try {
    if (Platform.OS === "web") return null;
    if (Constants.executionEnvironment === ExecutionEnvironment.StoreClient) return null; // Expo Go
    const projectId = (Constants.expoConfig?.extra as { eas?: { projectId?: string } } | undefined)?.eas?.projectId ?? Constants.easConfig?.projectId;
    if (!projectId) return null; // push needs the EAS project id (set when the app is built with EAS)
    const Notifications = await import("expo-notifications");
    if (Platform.OS === "android") {
      await Notifications.setNotificationChannelAsync("default", { name: "AgriTrade", importance: Notifications.AndroidImportance.DEFAULT });
    }
    let { status } = await Notifications.getPermissionsAsync();
    if (status !== "granted") status = (await Notifications.requestPermissionsAsync()).status;
    if (status !== "granted") return null;
    const token = (await Notifications.getExpoPushTokenAsync({ projectId })).data;
    await registerPushToken(token, Platform.OS === "ios" ? "ios" : "android");
    registered = token;
    return token;
  } catch {
    return null;
  }
}

/** On log out: stop sending notices to this phone for this person. */
export async function unregisterPush(): Promise<void> {
  const token = registered;
  registered = null;
  if (!token) return;
  try { await api("/me/push-token", { method: "DELETE", body: { token } }); } catch { /* the server also drops dead tokens */ }
}
