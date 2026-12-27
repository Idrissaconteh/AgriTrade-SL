// Sign-up, sign-in and onboarding calls. Endpoints: agritrade-context/context/content/platform/api-surface.md
import { api } from "./client";
import type { AuthUser, District, OnboardingStatus, Role, Session } from "./types";

export const signup = (body: { role: "buyer" | "vendor"; displayName: string; email?: string; phone?: string; password: string; districtId?: string }) =>
  api<Session>("/auth/signup", { method: "POST", body, auth: false });

export const login = (body: { identifier: string; password: string; deviceLabel?: string }) =>
  api<Session>("/auth/login", { method: "POST", body, auth: false });

export const googleLogin = (body: { idToken: string; role?: "buyer" | "vendor"; deviceLabel?: string }) =>
  api<Session>("/auth/google", { method: "POST", body, auth: false });

export const logout = (refreshToken: string) =>
  api<{ ok: true }>("/auth/logout", { method: "POST", body: { refreshToken }, auth: false });

export const forgotPassword = (email: string) =>
  api<{ ok: true }>("/auth/forgot-password", { method: "POST", body: { email }, auth: false });

export const resetPassword = (token: string, password: string) =>
  api<{ ok: true }>("/auth/reset-password", { method: "POST", body: { token, password }, auth: false });

export const verifyEmail = (token: string) => api<{ ok: true }>("/auth/verify-email", { method: "POST", body: { token }, auth: false });
export const resendVerification = () => api<{ ok: true }>("/me/resend-verification", { method: "POST" });

export const getMe = () => api<{ user: AuthUser }>("/me");
export const switchRole = (role: Exclude<Role, "admin">) =>
  api<{ user: AuthUser; accessToken: string; expiresIn: number }>("/me/switch-role", { method: "POST", body: { role } });

export const getDistricts = () => api<{ items: District[] }>("/catalog/districts");
export const getOnboardingStatus = () => api<OnboardingStatus>("/onboarding/status");
export const buyerOnboarding = (body: { districtId: string; interestCategoryIds?: string[] }) =>
  api<OnboardingStatus>("/onboarding/buyer", { method: "POST", body });
export interface LocationCandidate { latitude: number; longitude: number; label: string; confidence: number; precision: string; source: string }
export const previewVendorLocation = (body: { address: string; districtId: string }) =>
  api<{ address: string; district: string; candidate: LocationCandidate | null }>('/location/preview', { method: 'POST', body });
export const vendorOnboarding = (body: { nin: string; consent: true; store: { name: string; description?: string; districtId: string; address: string } }) =>
  api<OnboardingStatus>("/onboarding/vendor", { method: "POST", body });
