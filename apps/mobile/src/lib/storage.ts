// Keeps the sign-in secret (the refresh token) on the phone in secure storage. SecureStore does not exist on the web
// build, so the web preview (used for development only) falls back to localStorage.
import { Platform } from 'react-native';
import * as SecureStore from 'expo-secure-store';

const isWeb = Platform.OS === 'web';

export async function getSecret(key: string): Promise<string | null> {
  try {
    if (isWeb) return typeof localStorage === 'undefined' ? null : localStorage.getItem(key);
    return await SecureStore.getItemAsync(key);
  } catch {
    return null; // a storage problem must never crash the app: the person simply signs in again
  }
}

export async function setSecret(key: string, value: string): Promise<void> {
  try {
    if (isWeb) { if (typeof localStorage !== 'undefined') localStorage.setItem(key, value); return; }
    await SecureStore.setItemAsync(key, value);
  } catch { /* see above */ }
}

export async function deleteSecret(key: string): Promise<void> {
  try {
    if (isWeb) { if (typeof localStorage !== 'undefined') localStorage.removeItem(key); return; }
    await SecureStore.deleteItemAsync(key);
  } catch { /* see above */ }
}
