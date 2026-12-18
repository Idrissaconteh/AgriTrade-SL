// The vendor's side: listings, photos, stock, orders to hand over, earnings and cash out, replies, crop requests.
import { Platform } from "react-native";

import type { FreshnessLabel } from "./browse";
import { api } from "./client";
import type { OrderView } from "./orders";

/* ---------- listings ---------- */
export type ListingStatus = "draft" | "active" | "paused" | "sold_out" | "expired" | "removed" | "hidden_by_admin";

export interface OwnerOption {
  id: string;
  unit: { id: string; code: string; name: string; scale: number };
  priceMinor: number;
  quantityAvailable: number;
  quantityHeld: number;
  quantityTotal: number;
  minOrderQty: number;
  piecesPerSet: number | null;
  note: string | null;
  status: "active" | "sold_out" | "hidden";
}

export interface OwnerListing {
  id: string;
  storeId: string;
  status: ListingStatus;
  crop: { id: string; name: string } | null;
  customCropName: string | null;
  district: { id: string; name: string };
  harvestedOn: string;
  expiresAt: string;
  freshness: { label: FreshnessLabel; daysLeft: number };
  description: string | null;
  priceFlag: boolean;
  publishedAt: string | null;
  lastConfirmedAt: string | null;
  options: OwnerOption[];
  extras: { defId: string; optionId: string }[];
  photos: { id: string; url: string; thumbUrl: string; sortOrder: number }[];
}

export const cropNameOf = (l: Pick<OwnerListing, "crop" | "customCropName">) => l.crop?.name ?? l.customCropName ?? "Produce";

export const listMine = (status?: ListingStatus) => api<{ items: OwnerListing[] }>(`/listings/mine${status ? `?status=${status}` : ""}`);
export const getMine = (id: string) => api<{ view: "owner" | "buyer"; listing: OwnerListing }>(`/listings/${id}`);

export interface NewOption {
  unitId: string;
  priceMinor: number;
  quantity: number;
  minOrderQty?: number;
  piecesPerSet?: number;
  note?: string;
}
export interface NewListing {
  cropId?: string;
  customCropName?: string;
  districtId?: string;
  harvestedDaysAgo: number;
  description?: string;
  options: NewOption[];
  extras: { defId: string; optionId: string }[];
}
export const createListing = (body: NewListing) => api<{ listing: OwnerListing }>("/listings", { method: "POST", body });
export const updateListing = (id: string, body: { description?: string | null; harvestedDaysAgo?: number; extras?: { defId: string; optionId: string }[] }) =>
  api<{ listing: OwnerListing }>(`/listings/${id}`, { method: "PATCH", body });
export const publishListing = (id: string) => api<{ listing: OwnerListing }>(`/listings/${id}/publish`, { method: "POST" });
export const pauseListing = (id: string) => api<{ listing: OwnerListing }>(`/listings/${id}/pause`, { method: "POST" });
export const resumeListing = (id: string) => api<{ listing: OwnerListing }>(`/listings/${id}/resume`, { method: "POST" });
export const confirmListing = (id: string) => api<{ listing: OwnerListing }>(`/listings/${id}/confirm`, { method: "POST" });
export const soldOutListing = (id: string) => api<{ listing: OwnerListing }>(`/listings/${id}/sold-out`, { method: "POST" });
export const duplicateListing = (id: string) => api<{ listing: OwnerListing }>(`/listings/${id}/duplicate`, { method: "POST" });
export const removeListing = (id: string) => api<{ ok: true }>(`/listings/${id}`, { method: "DELETE" });
export const updateOption = (id: string, optionId: string, body: { priceMinor?: number; minOrderQty?: number; note?: string | null; hidden?: boolean }) =>
  api<{ listing: OwnerListing }>(`/listings/${id}/options/${optionId}`, { method: "PATCH", body });
/** "I have this much in total": units held for buyers who are paying stay held. */
export const setStock = (id: string, optionId: string, total: number) =>
  api<{ listing: OwnerListing }>(`/listings/${id}/options/${optionId}/stock`, { method: "POST", body: { total } });
export const addOption = (id: string, body: NewOption) => api<{ listing: OwnerListing }>(`/listings/${id}/options`, { method: "POST", body });

/** Upload one already-compressed photo (JPEG). */
export async function uploadPhoto(id: string, uri: string) {
  const form = new FormData();
  if (Platform.OS === "web") {
    const response = await fetch(uri);
    if (!response.ok) throw new Error("Could not read the selected photo. Please choose it again.");
    form.append("file", await response.blob(), "photo.jpg");
  } else {
    form.append("file", { uri, name: "photo.jpg", type: "image/jpeg" } as unknown as Blob);
  }
  return api<{ listing: OwnerListing }>(`/listings/${id}/photos`, { method: "POST", body: {}, form });
}
export const removePhoto = (id: string, photoId: string) => api<{ listing: OwnerListing }>(`/listings/${id}/photos/${photoId}`, { method: "DELETE" });

/* ---------- catalog for the wizard ---------- */
export interface CropInfo {
  id: string;
  nameEn: string;
  categoryId: string;
  shelfLifeDays: number;
  defaultUnitId: string | null;
  typicalPiecesPerSet: number | null;
  unitIds: string[];
  priceRanges: { unitId: string; minMinor: number; maxMinor: number }[];
}
export interface UnitFull {
  id: string;
  code: string;
  name: string;
  scale: number;
  requiresPieces: boolean;
}
export interface ExtraField {
  id: string;
  key: string;
  label: string;
  appliesToCategoryId: string | null;
  appliesToCropId: string | null;
  required: boolean;
  options: { id: string; label: string }[];
}
export const cropsPath = (q?: string, categoryId?: string) => {
  const p = new URLSearchParams();
  if (q?.trim()) p.set("q", q.trim());
  if (categoryId) p.set("categoryId", categoryId);
  const s = p.toString();
  return `/catalog/crops${s ? `?${s}` : ""}`;
};

export interface MyCropRequest {
  id: string;
  name: string;
  status: "pending" | "approved" | "rejected" | "duplicate";
  decisionNote: string | null;
  createdAt: string;
}
export const requestCrop = (name: string, note?: string, categoryGuessId?: string) =>
  api<unknown>("/crop-requests", { method: "POST", body: { name, ...(note?.trim() ? { note: note.trim() } : {}), ...(categoryGuessId ? { categoryGuessId } : {}) } });

/* ---------- orders to hand over ---------- */
export const listVendorOrders = () => api<{ items: OrderView[] }>("/orders?as=vendor");
export const fulfilOrder = (id: string) => api<{ order: OrderView }>(`/orders/${id}/fulfil`, { method: "POST" });

/* ---------- earnings ---------- */
export interface Earnings {
  currency: "SLE";
  pendingMinor: number;
  availableMinor: number;
  inProgressMinor: number;
  withdrawnMinor: number;
  lifetime: { paidOrders: number; salesMinor: number; deliveryMinor: number; platformFeesMinor: number; monimeFeesMinor: number; netEarnedMinor: number; withdrawalFeesMinor: number };
  fees: { platformFeePercent: number; monimeFeeBorneBy: "vendor" | "platform"; minWithdrawalMinor: number };
}
export interface StatementRow {
  seq: number;
  id: string;
  type: string;
  at: string;
  orderId: string | null;
  note: string | null;
  pendingChangeMinor: number;
  availableChangeMinor: number;
  pendingAfterMinor: number;
  availableAfterMinor: number;
}
export interface Withdrawal {
  id: string;
  amountMinor: number;
  feeMinor: number | null;
  status: "requested" | "processing" | "completed" | "failed";
  providerId: string;
  phone: string;
  failureMessage: string | null;
  createdAt: string;
  completedAt: string | null;
}
export const getEarnings = () => api<{ balance: Earnings }>("/vendor/balance");
export const getStatement = (beforeSeq?: number | null) => api<{ items: StatementRow[]; next: number | null }>(`/vendor/transactions?limit=20${beforeSeq ? `&before=${beforeSeq}` : ""}`);
export const getWithdrawals = () => api<{ items: Withdrawal[] }>("/vendor/withdrawals");
export const requestWithdrawal = (body: { amountMinor: number; providerId: "m17" | "m18"; phoneNumber: string }, idempotencyKey: string) =>
  api<{ withdrawal: Withdrawal }>("/vendor/withdrawals", { method: "POST", body, idempotencyKey });

/* ---------- ratings ---------- */
export const replyToRating = (ratingId: string, text: string) => api<unknown>(`/ratings/${ratingId}/reply`, { method: "POST", body: { text } });

/* ---------- sales for the dashboard chart ---------- */
export interface SalesSummary {
  days: 7 | 30;
  series: { date: string; salesMinor: number; orders: number }[];
  totalMinor: number;
  orders: number;
  averageOrderMinor: number;
  /** percent against the period before; null when there is nothing to compare with */
  changePercent: number | null;
}
export const salesPath = (days: 7 | 30) => `/vendor/sales?days=${days}`;

/** Add a picture by link (a public https address). The phone shows it straight from that website. */
export const addPhotoLink = (listingId: string, url: string) =>
  api<{ listing: OwnerListing }>(`/listings/${listingId}/photo-links`, { method: "POST", body: { url } });
