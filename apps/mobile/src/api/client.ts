import Constants from "expo-constants";
import { Platform } from "react-native";

import { deleteSecret, getSecret, setSecret } from "@/lib/storage";

const API_PORT = 3000;
const API_PATH = "/api/v1";
const REFRESH_KEY = "agritrade.refresh";

/**
 * Resolve the API base URL.
 * 1. EXPO_PUBLIC_API_URL, if set (production, tunnels, a hosted server).
 * 2. Dev: the PC address Expo loaded the bundle from (hostUri, e.g. "192.168.1.23:8081"),
 *    so a new Wi-Fi network or DHCP address needs only a fresh QR scan.
 * Returns null when neither is available.
 */
export function getApiUrl(): string | null {
  const explicit = process.env.EXPO_PUBLIC_API_URL?.trim();
  if (explicit) return explicit.replace(/\/+$/, "");

  if (Platform.OS === "web" && typeof window !== "undefined") {
    return `http://${window.location.hostname}:${API_PORT}${API_PATH}`;
  }

  // Expo CLI puts the LAN host in expoConfig.hostUri. Expo Go can instead expose
  // it through expoGoConfig.debuggerHost, so support both forms before declaring
  // the API unavailable. This avoids a false offline screen on a fresh QR scan.
  const devHost = Constants.expoConfig?.hostUri ?? (Constants.expoGoConfig as { debuggerHost?: string } | null)?.debuggerHost;
  const host = typeof devHost === "string" ? devHost.split(":")[0] : null;
  if (host) return `http://${host}:${API_PORT}${API_PATH}`;

  return null;
}

/** A failed call, in one shape. `code` is the server's code (for example INVALID_CREDENTIALS) or NETWORK / NO_API / TIMEOUT. */
export class ApiError extends Error {
  constructor(
    public code: string,
    public status: number,
    message: string,
    public fields?: Record<string, string[]>,
  ) {
    super(message);
  }
  get isNetwork() {
    return this.code === "NETWORK" || this.code === "TIMEOUT" || this.code === "NO_API";
  }
}

/** The first problem of a form field, for showing next to the field. */
export function fieldError(e: unknown, field: string): string | undefined {
  return e instanceof ApiError ? e.fields?.[field]?.[0] : undefined;
}

/* ---------- the sign-in tokens ---------- */
// The short-lived access token lives only in memory. The long-lived refresh token is kept in secure storage.
let accessToken: string | null = null;
let refreshToken: string | null = null;
const signedOutListeners = new Set<() => void>();

export function onSignedOut(fn: () => void): () => void {
  signedOutListeners.add(fn);
  return () => signedOutListeners.delete(fn);
}

export async function setTokens(tokens: { accessToken: string; refreshToken: string }) {
  accessToken = tokens.accessToken;
  refreshToken = tokens.refreshToken;
  await setSecret(REFRESH_KEY, tokens.refreshToken);
}
export function setAccessToken(token: string) {
  accessToken = token;
}
export async function clearTokens() {
  accessToken = null;
  refreshToken = null;
  await deleteSecret(REFRESH_KEY);
}
export async function loadStoredRefreshToken(): Promise<string | null> {
  refreshToken = await getSecret(REFRESH_KEY);
  return refreshToken;
}
export const hasRefreshToken = () => !!refreshToken;
export const currentRefreshToken = () => refreshToken;
/** For authenticated, uncached evidence images only. Never put this token into a URL or persistent storage. */
export const currentAccessToken = () => accessToken;

/** A new random key for a write that may be retried (checkout, withdrawal), so a retry never does the thing twice. */
export const newKey = () => `app-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;

/** The role the person chose (buyer or vendor). A refresh starts a new token on their first role, so it is applied again afterwards. */
let preferredRole: "buyer" | "vendor" | null = null;
export function setPreferredRole(role: "buyer" | "vendor" | null) {
  preferredRole = role;
}

/* ---------- connection state (the offline banner) ---------- */
// Set by the calls themselves: a network failure or timeout means offline, any answer from the server means online.
let offline = false;
const connectionListeners = new Set<(offline: boolean) => void>();
export const isOffline = () => offline;
export function onConnectionChange(fn: (offline: boolean) => void): () => void {
  connectionListeners.add(fn);
  return () => { connectionListeners.delete(fn); };
}
let recheck: ReturnType<typeof setInterval> | null = null;
function setOffline(next: boolean) {
  if (offline === next) return;
  offline = next;
  connectionListeners.forEach((fn) => fn(next));
  // While offline, ask the server every few seconds so the banner goes away by itself when the connection is back.
  if (next && !recheck) recheck = setInterval(() => { void checkConnection(); }, 4000);
  if (!next && recheck) { clearInterval(recheck); recheck = null; }
}

/** Ask the server if it is there (no sign-in needed). Used by the offline banner. Returns true when online. */
export async function checkConnection(): Promise<boolean> {
  const base = getApiUrl();
  if (!base) return false;
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), 6000);
  try {
    await fetch(`${base}/health`, { signal: ctl.signal });
    setOffline(false);
    return true;
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

/* ---------- calls ---------- */
const TIMEOUT_MS = 20_000;
const UPLOAD_TIMEOUT_MS = 60_000;

interface Opts {
  method?: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
  body?: unknown;
  /** false for sign-in, sign-up and other calls that need no token. */
  auth?: boolean;
  idempotencyKey?: string;
  signal?: AbortSignal;
  /** A file upload (photos). Sent as multipart; the content type header is set by the platform. */
  form?: FormData;
}

async function rawCall(path: string, opts: Opts): Promise<Response> {
  const base = getApiUrl();
  if (!base) {
    throw new ApiError("NO_API", 0, "Cannot find the server. Start the app from Expo Go with the QR code, or set EXPO_PUBLIC_API_URL.");
  }
  const headers: Record<string, string> = { accept: "application/json" };
  if (opts.body !== undefined && !opts.form) headers["content-type"] = "application/json";
  if (opts.auth !== false && accessToken) headers.authorization = `Bearer ${accessToken}`;
  if (opts.idempotencyKey) headers["idempotency-key"] = opts.idempotencyKey;
  const timer = new AbortController();
  const timeout = setTimeout(() => timer.abort(), opts.form ? UPLOAD_TIMEOUT_MS : TIMEOUT_MS);
  opts.signal?.addEventListener("abort", () => timer.abort());
  try {
    const res = await fetch(`${base}${path}`, {
      method: opts.method ?? "GET",
      headers,
      body: opts.form ?? (opts.body !== undefined ? JSON.stringify(opts.body) : undefined),
      signal: timer.signal,
    });
    setOffline(false);
    return res;
  } catch (e) {
    if (opts.signal?.aborted) throw e; // the screen left: not an error to show
    setOffline(true);
    throw new ApiError(timer.signal.aborted ? "TIMEOUT" : "NETWORK", 0, "No connection.");
  } finally {
    clearTimeout(timeout);
  }
}

async function readBody(res: Response): Promise<any> {
  try {
    return await res.json();
  } catch {
    return null;
  }
}

function toError(res: Response, data: any): ApiError {
  const e = data?.error;
  return new ApiError(e?.code ?? "ERROR", res.status, e?.message ?? "Something went wrong.", e?.fields);
}

// One refresh at a time: if three screens get a 401 together, only one refresh call is made.
let refreshing: Promise<boolean> | null = null;

/** Trade the refresh token for new tokens. Returns false (and signs the person out) when it is no longer valid. */
export function refreshSession(): Promise<boolean> {
  if (refreshing) return refreshing;
  refreshing = (async () => {
    const token = refreshToken ?? (await loadStoredRefreshToken());
    if (!token) return false;
    try {
      const res = await rawCall("/auth/refresh", { method: "POST", body: { refreshToken: token }, auth: false });
      const data = await readBody(res);
      if (!res.ok) {
        // 401 and friends: the refresh token is dead. A network problem is different: keep the token and let the screen retry.
        await clearTokens();
        return false;
      }
      await setTokens({ accessToken: data.accessToken, refreshToken: data.refreshToken });
      if (preferredRole && data.user?.activeRole !== preferredRole && data.user?.roles?.includes(preferredRole)) {
        const sw = await rawCall("/me/switch-role", { method: "POST", body: { role: preferredRole } });
        if (sw.ok) setAccessToken((await readBody(sw)).accessToken);
      }
      return true;
    } catch {
      return false; // no connection: do not sign the person out just because the network is down
    }
  })().finally(() => {
    refreshing = null;
  });
  return refreshing;
}

/** Call the API. On 401 it refreshes the session once and tries again; if that fails the person is signed out. */
export async function api<T = unknown>(path: string, opts: Opts = {}): Promise<T> {
  let res = await rawCall(path, opts);
  if (res.status === 401 && opts.auth !== false && refreshToken) {
    const ok = await refreshSession();
    if (ok) res = await rawCall(path, opts);
    else if (!hasRefreshToken()) {
      signedOutListeners.forEach((fn) => fn());
    }
  }
  const data = await readBody(res);
  if (!res.ok) {
    if (res.status === 401 && opts.auth !== false) signedOutListeners.forEach((fn) => fn());
    throw toError(res, data);
  }
  return data as T;
}
