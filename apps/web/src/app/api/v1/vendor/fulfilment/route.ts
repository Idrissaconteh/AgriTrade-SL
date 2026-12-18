import { getAuthUser } from '@/server/auth/guards';
import { handle, json, readJson } from '@/server/lib/http';
import { getFulfilment, setFulfilment } from '@/server/services/delivery';

// A vendor turns pickup and delivery on or off for the store and sets one flat delivery fee (0 = free).
// Body: { offersPickup?, offersDelivery?, deliveryFeeMinor? }. Delivery cannot be on without a fee (409 DELIVERY_FEE_REQUIRED).
export const GET = handle(async (req) => json(await getFulfilment(await getAuthUser(req))));
export const PATCH = handle(async (req) => json(await setFulfilment(await getAuthUser(req), await readJson(req))));
