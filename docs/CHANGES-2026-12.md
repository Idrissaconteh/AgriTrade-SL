# Supervisor changes, December 2026

This file is for anyone who continues the project and has **only this repository**. It says what was changed, how each part works, where the code is, what is still open, and how to check it. Nothing here points to files outside the repository.

Branch: `claude/supervisor-changes-1`. Status of each item is listed at the end. Everything was checked with typecheck, lint and the automated tests. **No screen has been looked at by eye and the phone app has not been run on a device**, so please click through the flows listed under "Check by hand".

## 1. Market prices (admin)

| Request | What was done |
|---|---|
| Admin can add, change and delete market prices | `apps/web/src/server/services/prices.ts` (`updatePrice`), `src/app/api/admin/prices/[id]/route.ts` (PUT, DELETE), page `src/app/admin/prices/page.tsx` (Edit button and dialog). Changes are written to the audit log. |
| "Unit of sale" instead of "per" | Wording changed on the admin prices page, the public Price Board (`src/app/prices/[cropId]/page.tsx`) and the phone app (`apps/mobile/src/lib/strings.ts`). |
| No duplicate prices | One price per **market + crop + unit + date**. A second one is refused with `PRICE_EXISTS` (409). A database advisory lock makes two admins saving at once safe. |
| Admin can see passwords | Password fields in the admin portal have a show/hide eye (`PasswordInput` in `src/app/admin/_components/ui.tsx`). This only shows what the admin typed. Stored passwords are hashed and cannot be read. |

## 2. Price limits and flagged produce

- An admin sets a **fixed minimum and maximum price per crop and unit** at **Admin > Price control > Price limits** (`src/app/admin/price-control/page.tsx`, API `/api/admin/price-control`, permission `prices.manage`).
- A listing outside its limits is **flagged, never blocked** (rule RF-06). Flags are re-checked immediately when a limit changes, when a listing's price changes, and when a crop's units change (`src/server/services/priceFlags.ts`).
- **Admin > Listings** shows the reason for each flag (price above or below the limit, and the limit).
- Crops added through "Other" (custom crops) have no limits, so they are never flagged.
- The "per crop and unit" grouping of Price limits is how "each product's sell options under price control" was understood. This was not confirmed with the supervisor.

## 3. Delivery fee belongs to the vendor

- The admin delivery fee table and its page are gone (`admin/delivery`, `api/admin/delivery-fees`, and two delivery settings).
- Each store has **one flat delivery fee** (`stores.delivery_fee_minor`, migration `0011_delivery_fee_on_store.sql`). The vendor sets it in the phone app on the Store screen ("Save delivery fee"). A vendor who offers delivery must set a fee (`DELIVERY_FEE_REQUIRED`).
- Checkout and order totals use the store's fee (`src/server/services/delivery.ts`, `orders.ts`).
- **Existing stores that offered delivery had delivery switched off by the migration** until the vendor sets a fee.
- The old `delivery_fees` table was left in the database but is unused.

## 4. Guest browsing

A person without an account can browse and fill a cart; they sign in at checkout.

**Server**
- New guard `getOptionalAuthUser` (`src/server/auth/guards.ts`): no token = guest, a **bad or expired** token still gives 401 (so a signed-in phone refreshes its token).
- Open to guests (read only): feed, produce details, stores, store listings and ratings, the catalog lists, promotions, markets, prices and price history. The two named exceptions that write are the banner click counter and the produce details route (its edit and delete still need an account).
- Still needs an account: the saved cart, orders, delivery quotes, price alerts, reports, blocks, notifications, editing listings.
- `POST /api/v1/cart/preview` (public): prices a cart kept on the phone with current prices and stock; saves nothing. **Limited to 120 requests per IP address per 10 minutes** (429).
- `POST /api/v1/cart/merge` (signed in): adds the phone cart to the account. Items that cannot be added are returned in `skipped` with a code (`NOT_AVAILABLE`, `NOT_ENOUGH_STOCK`, `NOT_FOUND`, vendor `FORBIDDEN`).
- The security test `tests/b11-hardening.test.ts` was updated: guest-open routes may only read apart from the named exceptions.
- Other public browse routes have **no rate limit**; put one at the hosting layer before launch.

**Phone app**
- A signed-out person lands on the buyer tabs, not the welcome screen (`apps/mobile/src/session/destination.ts`).
- The guest cart is kept on the phone in secure storage (`src/session/guestCart.tsx`, max 30 items) and shown on the Cart tab with live prices (`features/cart/CartScreen.tsx`). The checkout button reads "Sign in to check out".
- After sign in or sign up the cart is merged (`SessionProvider.tsx`) and the buyer lands on the Cart tab, with a note if some items could not be added.
- Orders and Profile show a sign-in prompt (`components/GuestGate.tsx`). Report, block, price alerts and the notification bell send a guest to sign in.

## 5. Google sign in (phone app only)

- Endpoint `POST /api/v1/auth/google` (public, limited to 30 per IP address per 10 minutes). Body: `{ idToken, role?, deviceLabel? }`.
- The server verifies the Google ID token (`src/server/auth/google.ts`: signature, issuer, expiry, verified email, and audience must be one of `GOOGLE_CLIENT_IDS`).
- Known Google account: signs in. New: needs `role` (`buyer` or `vendor`); without it the answer is `ROLE_REQUIRED` (422) and the phone asks. A vendor still does onboarding and NIN as usual.
- An email that already has a password account is **not linked automatically** (`ACCOUNT_EXISTS_USE_PASSWORD`, 409): anyone could have registered that email first. The person signs in with their password.
- New column `users.google_sub` (migration `0012_google_sub.sql`). Google-only accounts get an unguessable password; "forgot password" still works for them.
- Phone: `components/GoogleButton.tsx` on the log in and sign up screens, using `expo-auth-session` and `expo-crypto`. **The button stays hidden until the Google IDs are set**, so the app works without them.

**To switch it on**
1. In Google Cloud: create a project, set up the OAuth consent screen, create OAuth client IDs (Web, Android, and iOS if needed). Android needs the app package name and signing key.
2. Server: set `GOOGLE_CLIENT_IDS` in `apps/web/.env` to all the client IDs, comma separated.
3. Phone: set `EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID`, `EXPO_PUBLIC_GOOGLE_ANDROID_CLIENT_ID`, `EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID` in `apps/mobile/.env` (client IDs are not secrets).
4. Run the migration: `npm run db:migrate` in `apps/web`.
5. Test on a phone. **Not tested with real Google.** Google sign in on Android usually needs a development build rather than Expo Go.

## 5b. Web address opens the admin login

The site address itself (`/`) now goes to the admin portal: signed-out people get the login page, signed-in admins their dashboard. The public Price Board moved from `/` to `/prices` (its links were updated).

## 6. Not done

- Request 8 (remove admin "create market") was left out on purpose, by the owner's decision.
- Rate limiting for the other open browse routes.
- Visual review of every changed screen, and a run of the phone app on a device.

## 6b. Vendor locations and AgriMap

- Vendor onboarding now collects an address or landmark in addition to the required district.
- The server geocodes that address with OpenStreetMap Nominatim, stores latitude/longitude and a confidence/precision result, and shows the result back to the vendor before submission.
- Automatic vendor location requires `AI_LOCATION_ENABLED=true` and `OPENAI_API_KEY`. The server asks OpenAI to normalize the address, then tries OpenStreetMap with the normalized address, the original address, and the selected district. Missing AI configuration is reported explicitly instead of silently creating an unlocated store.
- Customers see a store's OpenStreetMap point only after an admin publishes it from Vendor management. Admins can inspect every approved vendor in **Stores & map** and publish/hide each point. Publishing and hiding are audited.
- Exact coordinates are never exposed to customers before admin approval; the admin review view can inspect the candidate point and confidence.

## 7. Migrations added

| File | Change |
|---|---|
| `0011_delivery_fee_on_store.sql` | `stores.delivery_fee_minor` and two checks; turns delivery off for stores that had it and no fee |
| `0012_google_sub.sql` | `users.google_sub` (unique) |
| `0013_monime_wallets.sql` | new columns on `stores`, `payments`, `payout_requests` and a new table `wallet_transfers` (payment accounts) |
| `0014_store_locations.sql` | vendor store address, geocoded coordinates, confidence/precision and admin publication state |

## 8. Check by hand

1. Admin: add, edit and delete a market price; try to add a duplicate (expect a clear refusal).
2. Admin: Price control > Price limits; set a range, then see an out-of-range listing flagged with its reason under Listings.
3. Admin: any password field shows and hides what was typed.
4. Phone, vendor: set a delivery fee on the Store screen; offering delivery without one is refused.
5. Phone, signed out: browse, add produce to the cart, close and reopen the app (cart is still there), tap "Sign in to check out", sign in, confirm the cart is in the account.
6. Phone: Google button appears after the IDs are set; first time asks buy or sell; second time signs straight in.

## 9. After pulling

See the README section "Already have the project? Update it after pulling": `git pull`, `npm ci` in both apps, `npm run db:migrate` in `apps/web`, restart both servers.

## 10. Test results

See the README, section 7. Run the web checks with `npm test` (needs PostgreSQL), `npx tsc --noEmit`, `npm run lint` in `apps/web`, and `npx tsc --noEmit` and `npx expo lint` in `apps/mobile`.
