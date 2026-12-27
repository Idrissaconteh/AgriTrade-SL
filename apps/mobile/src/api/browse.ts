// Browsing: the feed, listing detail, store pages, the catalog lists used by filters, and the cart add.
import { api, getApiUrl } from "./client";

export type FreshnessLabel = "fresh" | "good" | "sell_soon" | "expired";
export type StockState = "in_stock" | "few_left" | "sold_out";

export interface Rating {
  average: number;
  count: number;
}

export interface StoreMini {
  id: string;
  name: string;
  verified: boolean;
  topSeller: boolean;
  rating: Rating | null;
}

export interface ListingCardData {
  type: "listing";
  id: string;
  crop: { id: string | null; name: string };
  photoThumbUrl: string | null;
  store: StoreMini;
  district: string;
  freshness: { label: FreshnessLabel; daysLeft: number };
  cheapest: { unit: string; priceMinor: number; piecesPerSet: number | null; stockState: StockState };
  otherUnits: string[];
}

export interface PromoCardData {
  type: "promo";
  sponsored: true;
  promoId: string;
  promoType: "sponsored_listing" | "store_spotlight";
  title: string;
  listing?: ListingCardData;
  store?: StoreMini;
}

export type FeedItem = ListingCardData | PromoCardData;

export interface FeedPage {
  items: FeedItem[];
  nextCursor: string | null;
  suggestions?: { remove: string; count: number }[];
}

export interface FeedFilters {
  q?: string;
  category: string[];
  freshness: ("fresh" | "good" | "sell_soon")[];
  unit?: string;
  minPriceMinor?: number;
  maxPriceMinor?: number;
  districtId?: string;
  minRating?: 4 | 4.5;
  topSeller?: boolean;
  verified?: boolean;
  sort: "recommended" | "newest" | "freshest" | "price_low" | "price_high" | "nearest" | "top_rated";
  store?: string;
}

export const emptyFilters: FeedFilters = { category: [], freshness: [], sort: "recommended" };

/** How many filters are switched on (shown on the Filters button). Sorting and the search text are not counted. */
export function activeFilterCount(f: FeedFilters): number {
  return (
    (f.category.length ? 1 : 0) + (f.freshness.length ? 1 : 0) + (f.unit ? 1 : 0) + (f.minPriceMinor || f.maxPriceMinor ? 1 : 0) +
    (f.districtId ? 1 : 0) + (f.minRating ? 1 : 0) + (f.topSeller ? 1 : 0) + (f.verified ? 1 : 0)
  );
}

/** The query string the server expects. List filters are comma separated. */
export function feedQueryString(f: FeedFilters, cursor?: string | null): string {
  const p = new URLSearchParams();
  p.set("limit", "12");
  if (cursor) p.set("cursor", cursor);
  if (f.q?.trim()) p.set("q", f.q.trim());
  if (f.category.length) p.set("category", f.category.join(","));
  if (f.freshness.length) p.set("freshness", f.freshness.join(","));
  if (f.unit) p.set("unit", f.unit);
  if (f.minPriceMinor) p.set("minPrice", String(f.minPriceMinor));
  if (f.maxPriceMinor) p.set("maxPrice", String(f.maxPriceMinor));
  if (f.districtId) p.set("district", f.districtId);
  if (f.minRating) p.set("minRating", String(f.minRating));
  if (f.topSeller) p.set("topSeller", "true");
  if (f.verified) p.set("verified", "true");
  if (f.store) p.set("store", f.store);
  p.set("sort", f.sort);
  return p.toString();
}

export const getFeed = (f: FeedFilters, cursor?: string | null) => api<FeedPage>(`/feed?${feedQueryString(f, cursor)}`);
export const getStoreFeed = (storeId: string, f: FeedFilters, cursor?: string | null) =>
  api<FeedPage>(`/stores/${storeId}/listings?${feedQueryString({ ...f, store: undefined }, cursor)}`);

export interface ListingDetail {
  id: string;
  crop: { id: string | null; name: string };
  district: string;
  harvestedDaysAgo: number;
  freshness: { label: FreshnessLabel; daysLeft: number };
  description: string | null;
  extras: { field: string; value: string }[];
  photos: { url: string; thumbUrl: string }[];
  options: {
    id: string;
    unit: { code: string; name: string };
    priceMinor: number;
    piecesPerSet: number | null;
    note: string | null;
    minOrderQty: number;
    stockState: StockState;
  }[];
  store: { id: string; name: string; verified: boolean; memberSince: string; topSeller: boolean; rating: Rating | null; offersPickup: boolean; offersDelivery: boolean };
}

export const getListing = (id: string) => api<{ view: "buyer" | "owner"; listing: ListingDetail }>(`/listings/${id}`);

export interface StoreBanner {
  id: string;
  name: string;
  description: string | null;
  address: string | null;
  district: string;
  verified: boolean;
  topSeller: boolean;
  memberSince: string;
  rating: Rating | null;
  completedSales: string | number;
  districtId: string;
  offersPickup: boolean;
  offersDelivery: boolean;
  location: { latitude: number; longitude: number; label: string | null; confidence: number | null; precision: string | null; source: string | null } | null;
}
export const getStore = (id: string) => api<{ store: StoreBanner }>(`/stores/${id}`);

export interface RatingRow {
  id: string;
  stars: number;
  comment: string | null;
  createdAt: string;
  buyerName: string;
  reply: { text: string; at: string } | null;
}
export const getStoreRatings = (id: string, before?: string | null) =>
  api<{ items: RatingRow[]; next: string | null }>(`/stores/${id}/ratings${before ? `?before=${encodeURIComponent(before)}` : ""}`);

export interface Category {
  id: string;
  key: string;
  nameEn: string;
}
export interface UnitInfo {
  id: string;
  code: string;
  name: string;
  scale: number;
}

export interface HomeBanner {
  promoId: string;
  sponsored: true;
  title: string;
  imageUrl: string | null;
}
export const getHomeBanners = () => api<{ items: HomeBanner[] }>("/promotions/home");
export const promoClick = (promoId: string) => api<{ ok: true }>(`/promotions/${promoId}/click`, { method: "POST" }).catch(() => undefined);

/** Tell the server a buyer looked at a listing. It improves what the feed shows next. Never blocks or shows an error. */
export const recordView = (listingId: string) => api("/events", { method: "POST", body: { listingId, type: "view" } }).catch(() => undefined);

export const addToCart = (optionId: string, quantity: number) => api<unknown>("/cart/items", { method: "POST", body: { optionId, quantity } });

/** Photo paths from the server are like /api/v1/photos/<name>: put the server address in front. */
export function assetUrl(path: string | null | undefined): string | null {
  if (!path) return null;
  if (/^https?:\/\//.test(path)) return path;
  const base = getApiUrl();
  if (!base) return null;
  try {
    return `${new URL(base).origin}${path}`;
  } catch {
    return null;
  }
}

/** Clear one filter by the name the server uses in its "try removing" suggestions. */
export function withoutFilter(f: FeedFilters, serverName: string): FeedFilters {
  switch (serverName) {
    case "category": return { ...f, category: [] };
    case "freshness": return { ...f, freshness: [] };
    case "unit": return { ...f, unit: undefined, minPriceMinor: undefined, maxPriceMinor: undefined };
    case "minPrice": return { ...f, minPriceMinor: undefined };
    case "maxPrice": return { ...f, maxPriceMinor: undefined };
    case "district": case "province": return { ...f, districtId: undefined };
    case "minRating": return { ...f, minRating: undefined };
    case "topSeller": return { ...f, topSeller: undefined };
    case "verified": return { ...f, verified: undefined };
    case "q": return { ...f, q: undefined };
    default: return f;
  }
}
