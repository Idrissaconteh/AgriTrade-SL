// Who is signed in, and where they should be. Restores the session when the app opens (from the refresh token kept in secure
// storage), signs the person out if the server says the session is over, and keeps the chosen role (buyer or vendor).
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";

import * as accountApi from "@/api/account";
import * as authApi from "@/api/auth";
import { mergeGuestCart } from "@/api/orders";
import {
  clearTokens, currentRefreshToken, hasRefreshToken, loadStoredRefreshToken, onSignedOut, refreshSession, setAccessToken, setPreferredRole, setTokens,
} from "@/api/client";
import type { AuthUser, OnboardingStatus, Role, Session as ApiSession } from "@/api/types";
import { getSecret, setSecret } from "@/lib/storage";
import { registerForPush, unregisterPush } from "@/lib/push";
import { t } from "@/lib/strings";
import { destinationFor, type Destination, type Phase } from "./destination";
import { useGuestCart } from "./guestCart";

const ROLE_KEY = "agritrade.role";

interface Ctx {
  phase: Phase;
  user: AuthUser | null;
  onboarding: OnboardingStatus | null;
  destination: Destination | null;
  /** Use the result of sign-up or log-in. */
  start: (s: ApiSession) => Promise<void>;
  signOut: () => Promise<void>;
  reloadUser: () => Promise<void>;
  reloadOnboarding: () => Promise<OnboardingStatus | null>;
  switchRole: (role: Exclude<Role, "admin">) => Promise<void>;
  /** Add the other role to this account (buyer who also sells, or the other way round) and switch to it. */
  addRole: (role: Exclude<Role, "admin">) => Promise<void>;
  retryStart: () => void;
  /** Not signed in: the person is browsing as a guest. */
  isGuest: boolean;
  /** Where to go once, right after a sign in that brought a guest cart along (the cart tab). */
  landing: string | null;
  consumeLanding: () => void;
  /** A line to show on the cart when some guest cart items could not be added to the account. */
  cartNote: string | null;
  dismissCartNote: () => void;
}

const SessionContext = createContext<Ctx | null>(null);

export function useSession(): Ctx {
  const c = useContext(SessionContext);
  if (!c) throw new Error("useSession must be used inside SessionProvider");
  return c;
}

export function SessionProvider({ children }: { children: ReactNode }) {
  const [phase, setPhase] = useState<Phase>("loading");
  const [user, setUser] = useState<AuthUser | null>(null);
  const [onboarding, setOnboarding] = useState<OnboardingStatus | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [landing, setLanding] = useState<string | null>(null);
  const [cartNote, setCartNote] = useState<string | null>(null);
  const guestCart = useGuestCart();

  const loadOnboarding = useCallback(async (): Promise<OnboardingStatus | null> => {
    try {
      const o = await authApi.getOnboardingStatus();
      setOnboarding(o);
      return o;
    } catch {
      return null;
    }
  }, []);

  const finishSignIn = useCallback(async (u: AuthUser) => {
    setUser(u);
    if (u.activeRole !== "admin") setPreferredRole(u.activeRole);
    const o = await loadOnboarding();
    if (!o) throw new Error("onboarding");
    setPhase("signedIn");
    void registerForPush(); // optional; does nothing in Expo Go
  }, [loadOnboarding]);

  // Open the app: use the stored refresh token, if there is one.
  useEffect(() => {
    let live = true;
    (async () => {
      const stored = await loadStoredRefreshToken();
      if (!stored) { if (live) setPhase("signedOut"); return; }
      const ok = await refreshSession();
      if (!live) return;
      if (!ok) {
        // a dead token means signed out; a network problem keeps the token and lets the person retry
        setPhase(hasRefreshToken() ? "offline" : "signedOut");
        return;
      }
      try {
        // the refresh starts on the first role: put the person back on the one they chose
        const wanted = (await getSecret(ROLE_KEY)) as "buyer" | "vendor" | null;
        if (wanted) setPreferredRole(wanted);
        let me = (await authApi.getMe()).user;
        if (wanted && me.activeRole !== wanted && me.roles.includes(wanted)) {
          const sw = await authApi.switchRole(wanted);
          setAccessToken(sw.accessToken);
          me = sw.user;
        }
        if (live) await finishSignIn(me);
      } catch {
        if (live) setPhase(hasRefreshToken() ? "offline" : "signedOut");
      }
    })();
    return () => { live = false; };
  }, [attempt, finishSignIn]);

  // The server ended the session (password changed, account suspended, token reused): go to the welcome screen.
  useEffect(() => onSignedOut(() => { setUser(null); setOnboarding(null); setPhase("signedOut"); }), []);

  // After a sign in or sign up, a cart kept on the phone joins the account (before the screens change, so the person lands on it).
  const joinGuestCart = useCallback(async (s: ApiSession) => {
    const items = guestCart.snapshot();
    if (!items.length || s.user.activeRole !== "buyer") return;
    try {
      const r = await mergeGuestCart(items.map((i) => ({ optionId: i.optionId, quantity: i.quantity })));
      guestCart.clear();
      setLanding("/(buyer)/cart");
      setCartNote(r.skipped.length === 0 ? null : r.skipped.length === 1 ? t.cart.skippedOne : t.cart.skippedMany(r.skipped.length));
    } catch {
      // no connection or a problem: the cart stays on the phone and is added at the next sign in
    }
  }, [guestCart]);

  const start = useCallback(async (s: ApiSession) => {
    await setTokens({ accessToken: s.accessToken, refreshToken: s.refreshToken });
    await setSecret(ROLE_KEY, s.user.activeRole);
    await joinGuestCart(s);
    await finishSignIn(s.user);
  }, [finishSignIn, joinGuestCart]);

  const signOut = useCallback(async () => {
    await unregisterPush(); // while the session still works
    const token = currentRefreshToken();
    if (token) { try { await authApi.logout(token); } catch { /* the phone forgets the session even if the server cannot be reached */ } }
    await clearTokens();
    setPreferredRole(null);
    setUser(null);
    setOnboarding(null);
    setLanding(null);
    setCartNote(null);
    setPhase("signedOut");
  }, []);

  const reloadUser = useCallback(async () => {
    const me = await authApi.getMe();
    setUser(me.user);
  }, []);

  const switchRole = useCallback(async (role: Exclude<Role, "admin">) => {
    const r = await authApi.switchRole(role);
    setAccessToken(r.accessToken);
    setPreferredRole(role);
    await setSecret(ROLE_KEY, role);
    setOnboarding(null);
    await finishSignIn(r.user);
  }, [finishSignIn]);

  const addRole = useCallback(async (role: Exclude<Role, "admin">) => {
    const r = await accountApi.addRole(role);
    setAccessToken(r.accessToken);
    setPreferredRole(role);
    await setSecret(ROLE_KEY, role);
    setOnboarding(null);
    await finishSignIn(r.user);
  }, [finishSignIn]);

  const value = useMemo<Ctx>(() => ({
    phase, user, onboarding, destination: destinationFor(phase, user, onboarding),
    start, signOut, reloadUser, reloadOnboarding: loadOnboarding, switchRole, addRole, retryStart: () => { setPhase("loading"); setAttempt((n) => n + 1); },
    isGuest: phase === "signedOut", landing, consumeLanding: () => setLanding(null), cartNote, dismissCartNote: () => setCartNote(null),
  }), [phase, user, onboarding, start, signOut, reloadUser, loadOnboarding, switchRole, addRole, landing, cartNote]);

  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>;
}
