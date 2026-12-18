// Cart, checkout, paying and orders. Endpoints: agritrade-context/context/content/platform/api-surface.md
import { api } from "./client";

/* ---------- cart ---------- */
export type CartItemStatus = "ok" | "not_available" | "insufficient_stock" | "below_minimum";

export interface CartItem {
  id: string;
  optionId: string;
  listingId: string;
  cropName: string;
  unit: { code: string; name: string; scale: number };
  piecesPerSet: number | null;
  quantity: number;
  available: number;
  priceMinor: number;
  priceSeenMinor: number;
  priceChanged: boolean;
  lineTotalMinor: number;
  photoThumbUrl: string | null;
  status: CartItemStatus;
}
export interface CartGroup {
  store: { id: string; name: string };
  items: CartItem[];
  subtotalMinor: number;
}
export interface Cart {
  groups: CartGroup[];
}

export const getCart = () => api<Cart>("/cart");

/** A guest's phone cart. The server prices it (current price and stock) without saving anything, and adds it to the account after sign in. */
export interface GuestLine { optionId: string; quantity: number; priceSeenMinor?: number }
export const previewGuestCart = (items: GuestLine[]) => api<Cart & { missing: string[] }>("/cart/preview", { method: "POST", body: { items }, auth: false });
export const mergeGuestCart = (items: GuestLine[]) =>
  api<Cart & { skipped: { optionId: string; code: string; message: string }[] }>("/cart/merge", { method: "POST", body: { items } });
export const updateCartItem = (id: string, quantity: number) => api<unknown>(`/cart/items/${id}`, { method: "PATCH", body: { quantity } });
export const removeCartItem = (id: string) => api<unknown>(`/cart/items/${id}`, { method: "DELETE" });

export interface DiscountPreview {
  discountMinor: number;
  totalMinor: number;
  fundedBy: "platform" | "vendor";
}
export const previewDiscount = (storeId: string, code: string) =>
  api<DiscountPreview>("/discounts/validate", { method: "POST", body: { storeId, code } });

/* ---------- orders ---------- */
export type OrderStatus =
  | "pending_payment" | "paid" | "fulfilled" | "completed" | "expired" | "cancelled" | "disputed" | "refund_pending" | "refunded" | "paid_needs_review";

export interface OrderView {
  id: string;
  status: OrderStatus;
  role: "buyer" | "vendor";
  store: { id: string; name: string };
  payment: { id: string; status: string; redirectUrl: string | null; amountMinor: number } | null;
  /** vendors only: how the sale turns into earnings */
  earnings?: { saleMinor: number; deliveryMinor: number; platformFeeMinor: number; monimeFeeMinor: number | null; netMinor: number | null; settled: boolean } | null;
  rating: { id: string; stars: number } | null;
  canRate: boolean;
  complaint: { id: string; status: string } | null;
  items: {
    cropName: string;
    unit: { code: string; name: string; scale: number };
    piecesPerSet: number | null;
    unitPriceMinor: number;
    quantity: number;
    lineTotalMinor: number;
  }[];
  subtotalMinor: number;
  discountMinor: number;
  totalMinor: number;
  currency: string;
  fulfilment: { method: "pickup" | "delivery"; note: string | null; deliveryFeeMinor: number; deliveryDistrict: string | null; address: string | null };
  expiresAt: string | null;
  paidAt: string | null;
  fulfilledAt: string | null;
  completedAt: string | null;
  autoCompleteAt: string | null;
  contact: { name: string; phone: string | null } | null;
  /** vendors only: used to report this buyer */
  buyerUserId: string | null;
  createdAt: string;
  timeline: { from: string | null; to: string; at: string; reason: string | null }[];
}

export const listOrders = (status?: OrderStatus) => api<{ items: OrderView[] }>(`/orders?as=buyer${status ? `&status=${status}` : ""}`);
export const getOrder = (id: string) => api<{ order: OrderView }>(`/orders/${id}`);

export const checkout = (
  body: {
    storeId: string; fulfilmentMethod: "pickup" | "delivery"; fulfilmentNote?: string; discountCode?: string; expectedSubtotalMinor?: number;
    deliveryDistrictId?: string; deliveryAddress?: string; expectedDeliveryFeeMinor?: number;
  },
  idempotencyKey: string,
) => api<{ order: OrderView }>("/checkout", { method: "POST", body, idempotencyKey });

export interface StartedPayment {
  paymentId: string;
  status: string;
  redirectUrl: string | null;
  amountMinor: number;
  currency: string;
}
/** `returnTo` = this app's own address, so the payment page can send the buyer straight back into the app. */
export const startPayment = (orderId: string, returnTo?: string) =>
  api<{ payment: StartedPayment }>(`/orders/${orderId}/pay`, { method: "POST", body: returnTo ? { returnTo } : {} });

export type PaymentOutcome = "paid" | "pending" | "cancelled" | "expired" | "mismatch" | "needs_review" | "unchanged";
/** Ask the server to check with Monime whether the order was paid. "I paid" from the app is never trusted. */
export const refreshPayment = (orderId: string) => api<{ outcome: PaymentOutcome; order: OrderView }>(`/orders/${orderId}/payment/refresh`, { method: "POST" });

export const cancelOrder = (id: string) => api<{ order: OrderView }>(`/orders/${id}/cancel`, { method: "POST" });
export const confirmReceived = (id: string) => api<{ order: OrderView }>(`/orders/${id}/confirm-received`, { method: "POST" });
export const disputeOrder = (id: string, reason: string) => api<{ order: OrderView }>(`/orders/${id}/dispute`, { method: "POST", body: { reason } });
export const rateOrder = (id: string, stars: number, comment?: string) =>
  api<{ rating: { id: string; stars: number } }>(`/orders/${id}/rating`, { method: "POST", body: { stars, ...(comment?.trim() ? { comment: comment.trim() } : {}) } });
export const complainNotFresh = (id: string, note?: string) =>
  api<unknown>(`/orders/${id}/freshness-complaint`, { method: "POST", body: note?.trim() ? { note: note.trim() } : {} });

export const ACTIVE_STATUSES: OrderStatus[] = ["pending_payment", "paid", "fulfilled", "disputed", "refund_pending", "paid_needs_review"];
