// Market prices and price alerts. Endpoints: agritrade-context/context/content/platform/api-surface.md
import { api } from "./client";

export interface BoardRow {
  cropId: string; cropName: string; marketId: string; marketName: string; districtId: string; district: string;
  unitId: string; unitName: string; lowMinor: number; highMinor: number; typicalMinor: number; observedOn: string; stale: boolean; changePct: number | null;
}
export interface HistoryPoint { id: string; observedOn: string; lowMinor: number; highMinor: number; typicalMinor: number; marketId: string; marketName: string }
export interface PriceAlert { id: string; cropId: string; cropName: string; unitId: string; unitName: string; direction: "above" | "below" | null; thresholdMinor: number | null; active: boolean }

export const boardPath = (districtId: string | null) => `/prices${districtId ? `?districtId=${districtId}` : ""}`;
export const historyPath = (cropId: string, unitId: string, marketId: string | null) =>
  `/prices/history?cropId=${cropId}&unitId=${unitId}${marketId ? `&marketId=${marketId}` : ""}`;

export const createAlert = (body: { cropId: string; unitId: string; direction?: "above" | "below" | null; thresholdMinor?: number | null }) =>
  api<{ item: { id: string } }>("/price-alerts", { method: "POST", body });
export const deleteAlert = (id: string) => api<{ ok: true }>(`/price-alerts/${id}`, { method: "DELETE" });
export const registerPushToken = (token: string, platform?: "ios" | "android" | "web") =>
  api<{ ok: true }>("/me/push-token", { method: "POST", body: { token, ...(platform ? { platform } : {}) } });
