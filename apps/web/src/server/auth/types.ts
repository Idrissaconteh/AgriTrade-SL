// server/auth/types.ts
export type ProfileRole = 'buyer' | 'vendor' | 'admin';

export interface AuthUser {
  id: string;
  email: string | null;
  phone: string | null;
  displayName: string;
  roles: ProfileRole[];
  activeRole: ProfileRole;
  emailVerified: boolean;
  mustChangePassword: boolean;
}

export interface AdminUser extends AuthUser {
  adminLevel: 'super_admin' | 'admin';
  permissions: string[];
  sessionId: string;
}

export const PERMISSIONS = [
  'vendors.review', 'vendors.view_nin', 'users.manage', 'listings.moderate', 'catalog.manage',
  'promos.manage', 'orders.manage', 'ratings.moderate', 'admins.manage', 'prices.manage',
  'audit.view', 'settings.manage', 'platform.withdraw', 'data.export',
] as const;
export type Permission = typeof PERMISSIONS[number];
