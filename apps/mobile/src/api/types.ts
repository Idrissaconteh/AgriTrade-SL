// Shapes the server sends. Kept here by hand for now (sharing packages/contracts is the open question Q16 in progress.md).
export type Role = "buyer" | "vendor" | "admin";

export interface AuthUser {
  id: string;
  email: string | null;
  phone: string | null;
  displayName: string;
  roles: Role[];
  activeRole: Role;
  emailVerified: boolean;
  mustChangePassword: boolean;
}

export interface Session {
  user: AuthUser;
  accessToken: string;
  refreshToken: string;
  expiresIn: number;
}

export interface OnboardingStatus {
  role: Role;
  onboardingStatus: "incomplete" | "complete";
  emailVerified: boolean;
  /** vendors only */
  reviewStatus: "incomplete" | "pending_review" | "approved" | "rejected" | null;
  rejectionReason: string | null;
  store: { id: string; name: string; status: "active" | "hidden" | "suspended"; verified: boolean } | null;
}

export interface District {
  id: string;
  name: string;
  province: string | null;
}
