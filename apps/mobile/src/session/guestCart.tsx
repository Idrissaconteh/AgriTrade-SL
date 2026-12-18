// The cart of a person who is not signed in. It lives on the phone (in the same secure storage as the sign-in secret) so it
// survives closing the app. Nothing is sent to the server until they sign in: the cart screen asks the server to PRICE it
// (POST /cart/preview) and, after sign in, the whole cart is added to their account (POST /cart/merge) and cleared here.
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";

import { deleteSecret, getSecret, setSecret } from "@/lib/storage";

const KEY = "agritrade.guestcart";
/** The same limit as the account cart on the server. */
export const GUEST_CART_MAX = 30;

export interface GuestItem {
  optionId: string;
  /** In the unit shown to people (kg and lb can be 0.5). */
  quantity: number;
  /** The price the person saw, so a change since then can be shown. */
  priceSeenMinor: number;
}

interface Ctx {
  items: GuestItem[];
  /** The stored cart has been read. */
  ready: boolean;
  count: number;
  /** Add to what is there. Returns "full" when the cart already holds the most items. */
  add: (optionId: string, quantity: number, priceMinor: number) => "ok" | "full";
  /** Set an amount; the price now is remembered as the price seen. */
  setQuantity: (optionId: string, quantity: number, priceMinor: number) => void;
  remove: (optionId: string) => void;
  clear: () => void;
  /** The current items, always up to date (for use right after a sign in). */
  snapshot: () => GuestItem[];
}

const GuestCartContext = createContext<Ctx | null>(null);

export function useGuestCart(): Ctx {
  const c = useContext(GuestCartContext);
  if (!c) throw new Error("useGuestCart must be used inside GuestCartProvider");
  return c;
}

// Stored as [[optionId, quantity, priceSeenMinor], ...]: short, so thirty items stay well inside the storage limit.
function parse(text: string | null): GuestItem[] {
  if (!text) return [];
  try {
    const rows = JSON.parse(text) as unknown;
    if (!Array.isArray(rows)) return [];
    return rows.flatMap((r) => (Array.isArray(r) && typeof r[0] === "string" && typeof r[1] === "number" && typeof r[2] === "number" && r[1] > 0
      ? [{ optionId: r[0], quantity: r[1], priceSeenMinor: r[2] }] : [])).slice(0, GUEST_CART_MAX);
  } catch {
    return [];
  }
}

export function GuestCartProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<GuestItem[]>([]);
  const [ready, setReady] = useState(false);
  const ref = useRef<GuestItem[]>([]);

  const commit = useCallback((next: GuestItem[]) => {
    ref.current = next;
    setItems(next);
    if (next.length) void setSecret(KEY, JSON.stringify(next.map((i) => [i.optionId, i.quantity, i.priceSeenMinor])));
    else void deleteSecret(KEY);
  }, []);

  useEffect(() => {
    let live = true;
    void getSecret(KEY).then((text) => {
      if (!live) return;
      // anything added before the read finished is kept, on top of what was stored
      const stored = parse(text);
      const merged = [...stored.filter((s) => !ref.current.some((i) => i.optionId === s.optionId)), ...ref.current].slice(0, GUEST_CART_MAX);
      ref.current = merged;
      setItems(merged);
      setReady(true);
    });
    return () => { live = false; };
  }, []);

  const add = useCallback((optionId: string, quantity: number, priceMinor: number): "ok" | "full" => {
    const cur = ref.current;
    const at = cur.findIndex((i) => i.optionId === optionId);
    if (at < 0 && cur.length >= GUEST_CART_MAX) return "full";
    commit(at < 0
      ? [...cur, { optionId, quantity, priceSeenMinor: priceMinor }]
      : cur.map((i, n) => (n === at ? { ...i, quantity: Math.round((i.quantity + quantity) * 100) / 100, priceSeenMinor: priceMinor } : i)));
    return "ok";
  }, [commit]);

  const setQuantity = useCallback((optionId: string, quantity: number, priceMinor: number) => {
    commit(ref.current.map((i) => (i.optionId === optionId ? { ...i, quantity, priceSeenMinor: priceMinor } : i)));
  }, [commit]);
  const remove = useCallback((optionId: string) => commit(ref.current.filter((i) => i.optionId !== optionId)), [commit]);
  const clear = useCallback(() => commit([]), [commit]);
  const snapshot = useCallback(() => ref.current, []);

  const value = useMemo<Ctx>(() => ({ items, ready, count: items.length, add, setQuantity, remove, clear, snapshot }), [items, ready, add, setQuantity, remove, clear, snapshot]);
  return <GuestCartContext.Provider value={value}>{children}</GuestCartContext.Provider>;
}
