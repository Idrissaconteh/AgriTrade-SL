// Notifications, password, reports, blocks, second role and store profile. Endpoints: agritrade-context/context/content/platform/api-surface.md
import { api } from "./client";
import type { AuthUser, Role } from "./types";

export interface NotificationRow { id: string; type: string; payload: Record<string, unknown>; readAt: string | null; createdAt: string }

export const getNotifications = () => api<{ items: NotificationRow[]; unread: number }>("/notifications");
export const markNotificationsRead = (ids?: string[]) => api<{ ok: true }>("/notifications/read", { method: "POST", body: ids ? { ids } : {} });

export const changePassword = (currentPassword: string, newPassword: string) =>
  api<{ ok: true; message: string }>("/me/password", { method: "POST", body: { currentPassword, newPassword } });

export type ReportTarget = "listing" | "vendor" | "rating" | "buyer";
export type ReportReason = "fake" | "unsafe" | "not_fresh" | "abusive" | "other";
export const sendReport = (body: { targetType: ReportTarget; targetId: string; reason: ReportReason; note?: string }) =>
  api<{ report: { id: string } }>("/reports", { method: "POST", body });

export interface BlockedStore { storeId: string; name: string }
export const getBlocks = () => api<{ items: BlockedStore[] }>("/blocks");
export const blockStore = (storeId: string) => api<{ ok: true }>(`/stores/${storeId}/block`, { method: "POST" });
export const unblockStore = (storeId: string) => api<{ ok: true }>(`/stores/${storeId}/block`, { method: "DELETE" });

export const addRole = (role: Exclude<Role, "admin">) =>
  api<{ user: AuthUser; accessToken: string; expiresIn: number }>("/me/add-role", { method: "POST", body: { role } });

export const updateStore = (body: { name?: string; description?: string | null; districtId?: string; address?: string }) =>
  api<{ store: { id: string; name: string; description: string | null; districtId: string } }>("/stores/mine", { method: "PATCH", body });
