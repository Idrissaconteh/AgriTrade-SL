// Delivery: what the buyer pays to get produce brought to them (the vendor's own flat fee), and the vendor's switches and fee. Endpoints: content/platform/api-surface.md
import { api } from "./client";

export interface DeliveryQuote {
  offersPickup: boolean;
  offersDelivery: boolean;
  districtId: string | null;
  /** the store's own flat fee; null when the store does not deliver */
  deliveryFeeMinor: number | null;
  sameDistrict: boolean | null;
}

export const quotePath = (storeId: string, districtId?: string | null) => `/delivery-quote?storeId=${storeId}${districtId ? `&districtId=${districtId}` : ""}`;

/** deliveryFeeMinor is the vendor's flat delivery fee (0 = free); null until the vendor sets one. Delivery cannot be on without it. */
export interface Fulfilment { offersPickup: boolean; offersDelivery: boolean; deliveryFeeMinor: number | null }
export type FulfilmentPatch = { offersPickup?: boolean; offersDelivery?: boolean; deliveryFeeMinor?: number };
export const getFulfilment = () => api<Fulfilment>("/vendor/fulfilment");
export const setFulfilment = (patch: FulfilmentPatch) => api<Fulfilment>("/vendor/fulfilment", { method: "PATCH", body: patch });
