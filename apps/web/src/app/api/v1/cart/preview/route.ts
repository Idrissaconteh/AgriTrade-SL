import { handle, json, readJson, reqMeta } from '@/server/lib/http';
import { previewCart } from '@/server/services/cart';

// Public (no sign in): a guest's cart is kept on the phone. Body: { items: [{ optionId, quantity, priceSeenMinor? }] } (at most 30).
// Returns the cart view with current prices and stock, grouped by vendor, plus missing: option ids that no longer exist.
// Nothing is saved.
// Limited to 120 per IP address per 10 minutes (429).
export const POST = handle(async (req) => json(await previewCart(await readJson(req), reqMeta(req).ip)));
