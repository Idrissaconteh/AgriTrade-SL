import { getAdminUser } from '@/server/auth/guards';
import { handle, json } from '@/server/lib/http';
import { dashboardCounts, dashboardOverview } from '@/server/services/dashboard';

// Counts for the admin home page, only for what this admin may act on
export const GET = handle(async (req) => {
  const admin = await getAdminUser(req);
  const [counts, overview] = await Promise.all([dashboardCounts(admin), dashboardOverview(admin)]);
  return json({ counts, overview });
});
