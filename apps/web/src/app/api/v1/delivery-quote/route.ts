import { getAuthUser } from '@/server/auth/guards';
import { handle, json } from '@/server/lib/http';
import { quote } from '@/server/services/delivery';

// What delivery would cost to the buyer's district (or their own district), and what the store offers. Used before checkout.
export const GET = handle(async (req) => {
  const user = await getAuthUser(req);
  const q = new URL(req.url).searchParams;
  return json(await quote(user, { storeId: q.get('storeId') ?? '', districtId: q.get('districtId') ?? undefined }));
});
