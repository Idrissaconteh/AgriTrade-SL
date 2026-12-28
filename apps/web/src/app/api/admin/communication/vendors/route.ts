import { getAdminUser } from '@/server/auth/guards';
import { handle, json } from '@/server/lib/http';
import { communicationVendors } from '@/server/services/communication';

export const GET = handle(async (req) => json({ items: await communicationVendors(await getAdminUser(req, { permission: 'vendors.review' })) }));
