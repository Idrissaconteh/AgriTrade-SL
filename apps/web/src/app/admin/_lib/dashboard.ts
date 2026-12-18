// Presentation contract only. All totals come from existing database records.
export interface DashboardOverview {
  totalOrders?: number;
  completedOrders?: number;
  activeOrders?: number;
  paidVolumeMinor?: number;
  dailyOrders?: Array<{ day: string; count: number }>;
  activeListings?: number;
  approvedVendors?: number;
  totalUsers?: number;
}
