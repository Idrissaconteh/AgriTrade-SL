# AgriTrade project context

**Sierra Leone • 17 December 2026 • Working-copy review**

AgriTrade connects produce vendors, including farmers, with buyers. The phone app handles shopping and selling. The web portal handles approvals, reference prices, moderation and finance. The server owns stock, checkout, payment recognition and accounting. The main operational risks are ambiguous retries when a connection drops, reliance on scheduled jobs and manual steps in money movement.

## How to use this report

This is a static review of the local checkout, including local changes. A fresh clone of main may differ. The private context repository was unavailable. The review used the code repository's fallback instructions, README and December change notes, with source taking precedence. It covered the application trees, routes, services, schema, migrations, test inventory and support scripts. It did not examine every line or verify production configuration, third-party accounts or deployed data.

**Implemented** means a concrete path exists in source. **Partial** means a dependent step is manual, disabled, configuration-dependent or missing on one client. **Not found** means no corresponding first-party path was identified in this snapshot. Missing capabilities are candidates for product decisions, not assumed requirements. No credentials or live account details are needed to use this report.

## 1. Architecture and ownership

| Layer | Implementation | Where to start |
|---|---|---|
| Phone | Expo SDK 58, React Native 0.88.1, React 19.3, TypeScript and Expo Router. File-based navigation, shared components, theme, hooks and API wrappers | `apps/mobile/src/app`, `features`, `components`, `theme`, `api`, `session` |
| Browser | Next.js 16.3.7 App Router and React 19.2.8. Public prices, payment return and admin portal | `apps/web/src/app`, especially `admin`, `prices` and `pay/return` |
| HTTP | Next.js route handlers, shared HTTP errors, Zod validation, authentication and permission guards | `apps/web/src/app/api`, `src/server/lib/http.ts`, `src/server/auth` |
| Business logic | 47 TypeScript service files in the web application. Transactions coordinate related state changes | `apps/web/src/server/services` |
| Persistence | PostgreSQL 17 project target, Drizzle ORM and node-postgres. SQL migrations include protections beyond the TypeScript schema | `apps/web/src/server/db/schema.ts`, `apps/web/drizzle` |
| External systems | Monime or mock payments, Google identity, mail transport, Expo push, Sharp image processing and local photo storage | `src/server/payments`, `auth/google.ts`, `lib/mailer.ts`, `services/push.ts`, `storage` |
| Operations | Scheduled work, job records, audit events, usage exports and PowerShell database utilities | `apps/web/src/jobs`, `src/server/jobsAutorun.ts`, `services/jobs.ts`, root `scripts` |

The apps have separate package manifests and lockfiles. The phone calls the web API over HTTP. It does not open a database connection. A typical write travels from a screen through a mobile API wrapper, a Next.js handler and a service into a database transaction. Scheduled workers and payment callbacks also invoke services. Public browsing can omit credentials. Protected resources depend on server identity and ownership checks, even if navigation hides the screen.

There are 36 mobile route files excluding layouts, 25 admin pages including the index, and 157 API route files. A route file may serve several verbs. The appendix maps the routes and their exported methods. Paths below are relative to `apps/web/src/server` unless otherwise stated.

## 2. Roles, identity and access

| Actor | Main actions | Boundary |
|---|---|---|
| Guest | Browse feed, stores, listings, ratings and prices. Build a local cart and request a preview | Sign-in required to place an order. A supplied invalid token should trigger authentication handling |
| Buyer | Maintain cart, choose one store at checkout, pay, confirm receipt, dispute, rate, block stores and use alerts | Order ownership and service-specific role checks apply |
| Vendor | Complete onboarding, manage a store, stock and listings, fulfil orders, see earnings and request payouts | Vendor approval, store state and resource ownership constrain actions |
| Admin | Operate assigned catalog, review, accounts, pricing, finance or reporting functions | Cookie session and permissions such as `admins.manage`. Check the route and service for each action |
| Super admin | Elevated administrative access | Bypasses the ordinary permission-list check in the shared guard. Session and account checks still apply |

A user can add and switch buyer/vendor roles. Separate profiles provide role-specific context. The mobile session provider and destination helper route users through onboarding or waiting states. A vendor review can be incomplete, pending, approved or rejected. Store visibility and the verified badge are separate from approval. The schema distinguishes active, suspended, blocked and deactivated accounts.

- **Password sign-in.** Signup accepts email or phone in the service. Argon2id hashes passwords. Access JWTs last 15 minutes. Opaque refresh tokens last 30 days and are stored server-side as keyed hashes. Refresh rotates tokens and logout revokes a token family. The guard checks current account status.
- **Google.** Server-side ID token verification and a unique Google subject support repeat sign-in. A new user chooses a role and follows onboarding. Client configuration and real-device redirects still need verification.
- **Recovery.** Forgotten-password requests use email, rate limits and a one-time code. A phone-only account has no equivalent SMS recovery path identified here. Verification endpoints exist, but `EMAIL_VERIFICATION_REQUIRED` is false in `services/auth.ts`. The verified flag alone cannot prove control of an email address.
- **Admin.** `auth/guards.ts` checks session validity, inactivity, account state, forced password change and requested permission. State-changing requests use CSRF protection and origin checking. Browser CORS and authorization serve different purposes.
- **Sensitive identity.** `lib/nin.ts` uses AES-256-GCM encryption and a separate keyed hash for normalized national IDs. Restrict reveal access, review audit records and plan key recovery before rotating encryption keys.

### Access boundaries worth testing

| Operation | Required permission in the handler | Review question |
|---|---|---|
| Review, approve, reject or verify vendors | `vendors.review` | Can reviewers work without seeing a national ID? |
| Reveal a vendor's national ID | `vendors.view_nin` | Is this permission restricted to designated reviewers and is each reveal traceable? |
| Manage platform discount codes | `promos.manage` | Should everyone who manages promotions also be able to authorize a platform-funded discount? |
| Inspect vendor balances | `orders.manage` | Do all order operators need access to financial balances? |
| Request a platform withdrawal | `platform.withdraw` | Who independently reconciles the resulting transfer? |

These are examples from `apps/web/src/app/api/admin`. The permission catalog is in `auth/types.ts`. The questions are proposed checks, not findings about actual staff access. A permission name alone does not establish which users have it.

On native devices, `apps/mobile/src/lib/storage.ts` uses Expo SecureStore. The development web preview falls back to browser local storage. Keep the preview separate from production accounts. Browser scripts running under the same origin can read that storage.

Handlers wrapped by `lib/http.ts` expose structured errors with a code, message and optional field errors. Invalid JSON maps to 400, schema failures to 422 and unexpected exceptions to a generic 500 response. Check server log redaction separately because the wrapper logs unexpected exception messages.

## 3. Capability map

| Area | Status | Evidence and remaining boundary |
|---|---|---|
| Browsing and discovery | Implemented | Feed, search, listing and store screens. Server combines freshness, trust, quality, new-vendor weighting, complaints, proximity and interest. Blocks and promotions are separate inputs |
| Vendor onboarding | Implemented | Buyer/vendor onboarding, review queue, approval, rejection, verification and store profile services |
| Catalog and inventory | Implemented | Categories, crops, allowed units, extras, custom crop requests, photos, price flags, stock movements and holds |
| Reference prices | Implemented | Admin market observations, public/mobile history and user thresholds. Alert fan-out has a scaling limit |
| Discount codes | Partial | Buyer validation and checkout, admin controls and vendor API exist. No vendor mobile code-management screen or API wrapper found |
| Delivery | Implemented within a limited model | Pickup or vendor delivery for a flat store fee. No integrated courier assignment, route tracking or distance tariff found |
| Buyer orders | Implemented | Per-store checkout, cancellation before payment, payment refresh, handover, receipt, expiry, dispute and admin resolution |
| Collections and payouts | Partial | Provider and mock implementations, reconciliation, balances and ledger exist. Live settlement and provider configuration were not verified |
| Refunds | Partial | Ledger and admin workflow exist. Actual repayment requires an operator and external reference |
| Trust and safety | Implemented | Store ratings, replies, freshness complaints, reports, listing visibility controls and account actions |
| AI listing review | Partial | Local admin action and service return a suggestion from public listing text. Optional configuration, no persisted verdict or automatic enforcement in this path |
| Notifications | Partial | In-app records, push tokens, scheduled dispatch and email code paths. Delivery depends on configuration, device permission and running jobs |
| Reporting | Implemented | Admin dashboard, order queue, payment and wallet views, audit, usage and summary exports. Usage pseudonyms are distinct from feed personalization events |
| Offline commerce | Partial | Local guest cart and connection feedback. No durable offline checkout or settlement queue found |
| Additional channels | Not found | No dedicated courier role, SMS recovery, direct buyer-vendor chat or first-party USSD ordering flow identified. Validate demand before expanding scope |

## 4. Produce, prices and discounts

### From harvest to a published listing

1. The vendor completes onboarding. Admins review the vendor. A store can be active, hidden or suspended.
2. The vendor creates a listing with crop information, location, harvest date, options and optional extra fields. Unknown crops can enter a request queue for approval, rejection or duplicate handling.
3. `services/listings.ts` checks applicable units, scale, minimum quantities, set sizes and allowed extras. Options represent ways to sell the listing. Stock belongs to the option. Verify stock allocation when one physical batch is offered in several units.
4. Freshness derives from harvest date and shelf life. `lib/freshness.ts` labels the remaining fraction as fresh, good, sell soon or expired. Scheduled sweeps and stock prompts help keep the feed current.
5. The lifecycle includes draft, active, paused, sold out, expired, removed and admin-hidden states. Routes support publishing, confirming, duplicating, pausing, resuming and managing option stock and photos. Admins can hide, restore or clear price flags.

**Photo processing.** `storage/images.ts` defines five photos per listing and a 2 MiB input limit per upload. It checks file signatures for JPEG, PNG and WebP and uses Sharp to decode images. Full-size and thumbnail side limits are 1,280 and 320 pixels. Review external photo links separately from uploaded files because a link does not pass through the same upload checks by definition.

### Three prices that must stay distinct

| Price | Who controls it | Effect |
|---|---|---|
| Listing option | Vendor | Sale price for a particular unit. Checkout recomputes amounts and stores snapshots |
| Market observation | Admin | Reference data for a market, crop and unit. Used for history and threshold notifications |
| Allowed range | Admin | Out-of-range offers are flagged for review. The range check does not automatically replace the seller's price |

Money uses integer SLE minor units. Quantities use unit scales so fractional weights can be represented as integers. Cart line calculations round scaled products to minor units. Percentage discounts and basis-point platform fees round down. Keep formatting at the UI boundary.

`services/discounts.ts` supports fixed and percentage codes, platform and store scope, activation, validity and redemption limits. One code applies per order. The server locks and validates usage at checkout, records redemption with the order and releases usage on cancellation or expiry. Promotional banners, sponsored listings and store spotlights are separate from checkout discounts.

**Illustrative calculation, not a test.** For produce costing 10,000 minor units, a 1,000 discount and a 500 delivery fee, the buyer owes 9,500. A platform-funded discount leaves the produce fee base at 10,000. A store-funded discount reduces it to 9,000. Delivery is added separately and excluded from the platform fee base. Provider fees and their configured bearer affect final earnings. See `services/orders.ts`, `services/delivery.ts` and `lib/fees.ts`.

### Pricing edge cases

- **Reference prices.** `services/prices.ts` records a low and high for one market, crop, unit and day. The typical price is their midpoint. A configurable age threshold marks old observations. Edits and deletions require reasons. Above and below alerts include equality, so a typical price exactly at the threshold qualifies.
- **Range changes.** `services/priceControl.ts` and `priceFlags.ts` recheck existing listings for the affected crop. A flag is a review signal. Moving the reference price does not itself change an order snapshot.
- **Discount boundaries.** The service accepts percentages from 1 through 50, checks the minimum order against the produce subtotal and caps the discount at that subtotal. A fixed discount can therefore cover all produce. Test a zero-total pickup separately from an order with a remaining delivery fee. Arithmetic coverage alone does not establish how a live checkout provider handles a zero-value order.

## 5. Cart, orders and fulfilment

1. **Guest cart.** The phone persists guest lines and asks the server to preview them. On buyer sign-in, `apps/mobile/src/session/SessionProvider.tsx` submits the lines to `POST /api/v1/cart/merge`. The server adds them to existing quantities and returns skipped lines. A successful response clears local lines. A failed response leaves them for another sign-in.
2. **Choose a store.** The cart groups purchases by store. The buyer selects pickup or vendor delivery from available choices. At least one method must remain enabled. Delivery requires a configured fee, which can be zero. The checkout captures district and address for delivery.
3. **Commit checkout.** The client supplies an idempotency key. The service checks the store and cart, recomputes totals, compares supplied expected subtotal and delivery fee, validates the code and snapshots the order. The database enforces uniqueness by buyer and key. An order covers one store.
4. **Reserve stock.** `services/stock.ts` uses a conditional update requiring sufficient available quantity and records movements in the same transaction. The hold lasts 15 minutes. Expiry cleanup and cancellation release reservations. Job frequency affects when stale orders disappear.
5. **Recognize payment.** Only server verification can advance the sale. An unpaid buyer can cancel. Late or inconsistent payment evidence needs review so the vendor does not fulfil against released stock.
6. **Hand over.** The vendor marks the paid order fulfilled. The buyer can confirm receipt. The dispute window and automatic completion threshold are both three days from handover. Scheduled completion can occur later than the threshold.
7. **After purchase.** A completed purchase can support one store rating from one to five stars. The service documents a seven-day editing period and one vendor reply. Freshness complaints have their own review outcome. Admins also have an order resolution queue and report moderation.

| State group | Stored values | Operational interpretation |
|---|---|---|
| Ordinary progression | `pending_payment → paid → fulfilled → completed` | Reservation, recognized payment, handover, acceptance or automatic close |
| Unpaid exit | `cancelled`, `expired` | Check release of both stock and discount use |
| Exceptions | `paid_needs_review`, `disputed` | Investigate provider evidence or handover before resolving |
| Refund | `refund_pending`, `refunded` | Distinguish money owed from confirmed repayment |

These are state groups, not a guarantee that every pair is a legal transition. See `services/orders.ts` for conditional transitions and order events, `orderAdmin.ts` for resolution and `refunds.ts` for repayment.

## 6. Payments and financial controls

- **Provider choice.** `payments/config.ts` defaults to mock if the provider setting is absent. The mock supports development and tests. Before accepting real orders, verify the intended environment, callback routing, wallet settings, reconciliation and mail delivery. No live-provider conclusion follows from passing mock tests.
- **Collection.** The payment service creates a checkout tied to the order. The mobile return screen can request refresh. `/api/webhooks/monime` uses a checkout event to trigger a fresh provider lookup. The handler checks a timestamped HMAC when a webhook secret is configured. Polling through the reconciliation job provides another path. A return URL or event alone does not establish payment.
- **Verification with complete records.** After the provider confirms checkout, the service looks up the payment and checks currency, amount and fee bounds. A missing or incomplete payment returned by this lookup normally leaves the application waiting. Unexpected values and late payments can require review. The ledger accounts for unallocated receipts where applicable.
- **Verification with limited evidence.** In `services/payments.ts`, if no order number is available or the provider forbids reading payments, `readPayment` uses the checkout total or, when absent, the amount expected by the application. It assumes SLE and returns a null payment ID and fee. The booking calculation treats the unknown fee as zero. The provider must still confirm checkout, but this branch can compare the expected amount with itself. An unknown fee is not evidence of a fee-free transaction.
- **Accounting.** The internal ledger tracks obligations through accounts, journals and entries. Sale booking, pending earnings, availability, payouts, fees and refunds are distinct operations. Migration 0006 protects journal and entry rows against update/delete and defers balance checks to transaction completion. Reconcile provider cash against ledger obligations.
- **Wallets.** When enabled, each store has a provider financial account. The platform share moves through internal transfers. The wallet report compares balances. Test both wallet-enabled and ordinary paths before changing configuration.
- **Withdrawals.** Vendors select Orange Money or Afrimoney, supply a phone and request an amount. The server records a request, dispatches it and reconciles pending results. Failed requests can return funds to the available balance. The local earnings screen uses returned and refreshed statuses. Platform withdrawals have a separate administrative path.
- **Refunds.** An admin records the liability and allocation, pays the buyer outside the application and records the payment reference. A ledger entry by itself does not transfer cash to a buyer. Require reconciliation of outstanding records and supporting evidence.

## 7. Database map

The Drizzle schema declares 61 tables. The repository contains 14 numbered migrations from 0000 through 0013. This inventory describes files, not the migration state of a deployed database.

| Domain | Tables | Relationship or invariant |
|---|---|---|
| Geography and catalog | locations, units, markets, crop_categories, crops, crop_units, crop_price_ranges, extra_field_defs, extra_field_options | Locations support district, chiefdom and town. Crop-unit links constrain sale options |
| Identity | users, profiles, admin_profiles, sessions, refresh_tokens, password_reset_tokens, email_verification_tokens, login_attempts | Account, role profile and session state have distinct lifetimes |
| Vendors and operations | vendor_profiles, stores, crop_requests, admin_audit_log, notifications, app_settings, job_runs | Vendor review and store state are separate. Migration 0001 guards audit records against update/delete |
| Produce and stock | listings, listing_options, listing_photos, listing_extra_values, listing_events, stock_movements, stock_holds | Trace changes at option level. Holds represent reserved stock |
| Discovery | user_events, buyer_crop_affinity, crop_popularity, buyer_blocks, vendor_stats, promotions | Aggregates and buyer preferences influence discovery |
| Commerce | carts, cart_items, discount_codes, orders, order_items, order_events, discount_redemptions | Order snapshots preserve purchase terms as catalog data changes |
| Trust | ratings, rating_replies, complaints, reports | Distinguish buyer feedback, freshness investigations and general reports |
| Finance | ledger_accounts, ledger_journals, ledger_entries, payments, wallet_transfers, payout_requests, platform_withdrawals, refund_records | Provider records and accounting entries serve different reconciliation needs |
| Pricing and engagement | market_prices, price_alerts, usage_events, push_tokens, delivery_fees | Current delivery service reads the store fee introduced by migration 0011. Do not infer the current tariff from the older delivery table |

Read `drizzle/meta/_journal.json` with the SQL. Migration 0012 adds Google identity and 0013 adds wallet support. Inspect foreign keys, unique indexes, check constraints and SQL triggers together before any schema change. Back up photos as well as PostgreSQL. A database dump cannot restore files held only on local disk.

## 8. Background processing and operations

`services/jobs.ts` defines locked runs and due intervals. The application can run jobs internally or use a scheduled runner. A declared interval is a target. A five-minute external runner cannot provide one-minute dispatch.

| Target interval | Work |
|---|---|
| 1 minute | Send pending Expo pushes |
| 5 minutes | Expire holds, synchronize wallets, reconcile payments and reconcile payouts |
| 15 minutes | Reactivate accounts whose suspension ended |
| Hourly | Freshness sweep, vendor statistics, buyer affinity and promotion lifecycle |
| Daily | Stock confirmation prompts, auto-completion, cleanup and ledger checks |

Monitor last successful execution, outstanding payment age, expired reservations, pending refunds and ledger discrepancies. In-app notices remain available independently of push delivery. The usage export uses pseudonymous identifiers. Treat linkable exports as sensitive and restrict access.

Root scripts cover setup, doctor checks, database verification, backup, restore and transfer packaging. Use isolated restore drills. Exclude secrets, local login files, database dumps and private documents from distribution. Check the archive contents before sending. The transfer archive deliberately omits local photo storage.

## 9. Prioritized findings and acceptance criteria

Priorities reflect potential impact and likelihood inferred from code. They do not establish that an incident happened.

| Priority | Finding and evidence | Recommended change and proof |
|---|---|---|
| High before live payments | **Incomplete provider evidence can affect earnings.** The fallback in section 6 can book a completed checkout without independently confirmed payment details. A real fee could reduce the cash received below the amount booked | Make incomplete evidence visible in reconciliation. Require verified amounts and fees or an explicit review before funds become withdrawable. Simulate a missing order number, denied payment lookup and delayed fee. Confirm that later reconciliation posts any difference exactly once |
| High | **Withdrawal retry can refer to a different destination.** `services/withdrawals.ts` compares only amount on ordinary key reuse. Its unique-conflict branch returns the prior row without equivalent comparison. The mobile form retains a key while open | Compare normalized amount, provider and destination in both paths. Return the original result for an identical retry and a conflict for changed details. Simulate timeout and concurrent submissions. Verify one journal and one provider transfer |
| High | **Transfer archive can include private files.** `scripts/pack-for-transfer.ps1` walks the filesystem with its own exclusions. Git ignore rules do not exclude the local login file from that script | Prefer an explicit distribution manifest. Test with synthetic login files, extensionless environment copies, private folders and approved examples. Inspect entry names without logging contents |
| High | **Guest merge can add items twice.** `services/cart.ts` adds lines individually. A lost response or interrupted merge leaves local items eligible for replay | Persist a merge identifier on the phone and record the outcome atomically per buyer. Replay after a dropped response and verify unchanged quantities and identical skipped lines |
| High | **Identity assurance and recovery are incomplete.** Signup marks users verified while email verification is disabled. Phone-only users lack the email reset path | Separate unverified addresses from verified identities. Test existing users, address ownership, reset expiry and support-assisted recovery before enforcing a new policy |
| High before live payments | **Configuration can silently change operating mode.** Mock is the fallback and webhook signature enforcement depends on a configured secret | Require explicit production provider selection, validate required settings at startup and verify signed callbacks in staging. Preserve server-side provider rechecks and reconciliation |
| Medium | **Checkout retry semantics are narrow.** `services/orders.ts` checks store identity on an existing buyer/key pair. A changed same-store request can return an earlier order | Define which fields identify an attempt. Test delivery, code and cart edits after timeout. Show the original order before permitting another charge |
| Medium | **Health and connectivity are conflated.** `apps/mobile/src/api/client.ts` treats any HTTP response as connectivity. The health route can return HTTP 503 with database false and top-level ok true | Distinguish unreachable network, reachable server and unavailable database. Test offline, 503 and recovery without deleting tokens |
| Medium | **Public browse throttling is inconsistent.** Guest cart preview has an IP limit. No equivalent application-level limit was evident on the feed path. Edge controls were not inspected | Measure baseline traffic. Add cost-based limits with shared-network tolerance and retry guidance. Check legitimate buyers sharing one mobile carrier address |
| Medium | **Alert delivery can omit recipients.** `services/prices.ts` selects at most 2,000 matching active alerts before looping | Use deterministic pagination and deduplicate per observation and alert. Test more than 2,000 matches and retry partway through |
| Medium | **Single-host storage and jobs need operational checks.** Local image files and in-process scheduling depend on durable infrastructure | Restore the database and photos together in isolation. Check job health after a restart and under concurrent workers |
| Medium | **Two earlier test failures warrant review.** The CORS test forbids headers while `src/proxy.ts` allows configured origins and development loopback. The template test expects empty LF-only lines while the working template contains CRLF and nonempty defaults | Agree the intended browser policy first. Exercise allowed and denied origins plus preflight. Normalize line endings and permit only reviewed non-secret defaults. Keep secret detection strict |

### Improvements with limited impact

1. Start with test fixtures for retries, archive exclusions, origin checks and service outages. Keep changes in separate reviews.
2. Show the age of the last market observation and job success. Distinguish pending, failed and settled money consistently across history and notifications.
3. For low-bandwidth use, measure image sizes, upload retries and screen recovery on a physical phone before changing caching. Preserve cart contents across disconnections.
4. If vendors need self-service discounts, build a small screen against the existing authorized endpoints. Test store isolation and redemption limits first.
5. Ask local buyers and farmers to review unit labels, district selection, payment wording and language needs. Avoid adding new payment rails or dispatch infrastructure without operational support.

## 10. Verification record and proposed checks

**This review ran no application tests, builds, migrations, database queries or live integrations.** It used read-only file inspection and inventory checks. Earlier work in this conversation reported 397 of 399 backend tests and 43 of 43 admin UI tests passing. The two backend failures were in `tests/b11-hardening.test.ts` and `tests/rf45-secrets.test.ts`. Earlier mobile TypeScript and source lint passed after the withdrawal screen change. These historical results do not certify this snapshot. Separate test configurations may overlap, so their counts are not combined.

| Check to run in a separate authorized test session | Expected evidence |
|---|---|
| Web build, TypeScript, lint and admin UI tests | Build output, generated Next types, diagnostics and suite-specific counts |
| Backend Vitest suite on a disposable PostgreSQL database | Confirm the target is isolated first. Global setup applies migrations and test helpers truncate tables. Never use development or live data |
| Mobile TypeScript, Expo lint and Android export | Bundle and diagnostics. Review generated warnings separately from source errors |
| [PC-ONLY] Device walkthrough | Guest-to-buyer cart, vendor approval, images, pickup, delivery, discount, payment return, receipts, dispute, screen reader and poor connectivity |
| [PC-ONLY] Staging finance drill | Mock or sandbox payment success, failure, late settlement, duplicate callback, changed payout destination, manual refund and balanced journal |
| [PC-ONLY] Operations drill | Restore isolated data and photos, restart jobs, simulate provider outage and verify alerting |

The local test tree covers foundations, authentication, vendors, catalog, stock, discovery, ratings, orders, payments, settings, administration, hardening, delivery, prices, Google sign-in, guest browsing, accounts, wallets and secret hygiene. Coverage by filename does not establish branch coverage. No visual, accessibility, load, penetration or production-readiness certification is implied.

## Appendix A. API inventory

Paths are relative to the group heading. Brackets indicate dynamic segments. Methods come from exported handlers. A listed method does not imply anonymous access. For input fields and permissions, open the corresponding `apps/web/src/app/api/<path>/route.ts` and follow its service imports. The mobile client uses `/api/v1`. Admin API routes use `/api/admin`. Internal jobs use a separate secret check. The provider callback uses the verification flow in section 6.

### `/api/v1` (85 routes)

| Relative path | Methods |
|---|---|
| `/auth/forgot-password` | POST |
| `/auth/google` | POST |
| `/auth/login` | POST |
| `/auth/logout` | POST |
| `/auth/refresh` | POST |
| `/auth/reset-password` | POST |
| `/auth/signup` | POST |
| `/auth/verify-email` | POST |
| `/blocks` | GET |
| `/cart` | GET |
| `/cart/items` | POST |
| `/cart/items/[id]` | PATCH, DELETE |
| `/cart/merge` | POST |
| `/cart/preview` | POST |
| `/catalog/categories` | GET |
| `/catalog/crops` | GET |
| `/catalog/districts` | GET |
| `/catalog/extra-fields` | GET |
| `/catalog/units` | GET |
| `/checkout` | POST |
| `/crop-requests` | GET, POST |
| `/delivery-quote` | GET |
| `/discount-codes` | GET, POST |
| `/discount-codes/[id]` | PATCH |
| `/discounts/validate` | POST |
| `/events` | POST |
| `/feed` | GET |
| `/health` | GET |
| `/listings` | POST |
| `/listings/[id]` | GET, PATCH, DELETE |
| `/listings/[id]/confirm` | POST |
| `/listings/[id]/duplicate` | POST |
| `/listings/[id]/options` | POST |
| `/listings/[id]/options/[optionId]` | PATCH |
| `/listings/[id]/options/[optionId]/stock` | POST |
| `/listings/[id]/pause` | POST |
| `/listings/[id]/photo-links` | POST |
| `/listings/[id]/photos` | POST |
| `/listings/[id]/photos/[photoId]` | DELETE |
| `/listings/[id]/publish` | POST |
| `/listings/[id]/resume` | POST |
| `/listings/[id]/sold-out` | POST |
| `/listings/mine` | GET |
| `/markets` | GET |
| `/me` | GET, PATCH |
| `/me/add-role` | POST |
| `/me/password` | POST |
| `/me/push-token` | POST, DELETE |
| `/me/resend-verification` | POST |
| `/me/switch-role` | POST |
| `/notifications` | GET |
| `/notifications/read` | POST |
| `/onboarding/buyer` | POST |
| `/onboarding/status` | GET |
| `/onboarding/vendor` | POST |
| `/orders` | GET |
| `/orders/[id]` | GET |
| `/orders/[id]/cancel` | POST |
| `/orders/[id]/confirm-received` | POST |
| `/orders/[id]/dispute` | POST |
| `/orders/[id]/freshness-complaint` | POST |
| `/orders/[id]/fulfil` | POST |
| `/orders/[id]/pay` | POST |
| `/orders/[id]/payment/refresh` | POST |
| `/orders/[id]/rating` | POST |
| `/photos/[name]` | GET |
| `/price-alerts` | GET, POST |
| `/price-alerts/[id]` | DELETE |
| `/prices` | GET |
| `/prices/history` | GET |
| `/promotions/[id]/click` | POST |
| `/promotions/home` | GET |
| `/ratings/[id]` | PATCH |
| `/ratings/[id]/reply` | POST |
| `/reports` | POST |
| `/stores/[id]` | GET |
| `/stores/[id]/block` | POST, DELETE |
| `/stores/[id]/listings` | GET |
| `/stores/[id]/ratings` | GET |
| `/stores/mine` | PATCH |
| `/vendor/balance` | GET |
| `/vendor/fulfilment` | GET, PATCH |
| `/vendor/sales` | GET |
| `/vendor/transactions` | GET |
| `/vendor/withdrawals` | GET, POST |

### `/api/admin` (70 routes)

| Relative path | Methods |
|---|---|
| `/admins` | GET, POST |
| `/admins/[id]` | PATCH |
| `/audit` | GET |
| `/auth/change-password` | POST |
| `/auth/login` | POST |
| `/auth/logout` | POST |
| `/auth/me` | GET |
| `/catalog/categories` | GET, POST |
| `/catalog/categories/[id]` | PATCH |
| `/catalog/crops` | GET, POST |
| `/catalog/crops/[id]` | PATCH |
| `/catalog/extra-field-options/[id]` | PATCH |
| `/catalog/extra-fields` | GET, POST |
| `/catalog/extra-fields/[id]` | PATCH |
| `/catalog/extra-fields/[id]/options` | POST |
| `/catalog/other-names` | GET |
| `/catalog/other-names/map` | POST |
| `/catalog/units` | GET, POST |
| `/catalog/units/[id]` | PATCH |
| `/complaints` | GET |
| `/complaints/[id]/decide` | POST |
| `/crop-requests` | GET |
| `/crop-requests/[id]/approve` | POST |
| `/crop-requests/[id]/duplicate` | POST |
| `/crop-requests/[id]/reject` | POST |
| `/dashboard` | GET |
| `/discount-codes` | GET, POST |
| `/discount-codes/[id]` | PATCH |
| `/export/summary` | GET |
| `/export/usage` | GET |
| `/jobs` | GET |
| `/ledger/summary` | GET |
| `/listings` | GET |
| `/listings/[id]/ai-review` | POST |
| `/listings/[id]/clear-price-flag` | POST |
| `/listings/[id]/hide` | POST |
| `/listings/[id]/restore` | POST |
| `/markets` | GET, POST |
| `/orders` | GET |
| `/orders/[id]` | GET |
| `/orders/[id]/refunds` | POST |
| `/orders/[id]/resolve` | POST |
| `/orders/resolution-queue` | GET |
| `/payments` | GET |
| `/platform` | GET |
| `/platform/withdrawals` | POST |
| `/price-control` | GET, PUT |
| `/prices` | GET, POST |
| `/prices/[id]` | PUT, DELETE |
| `/prices/options` | GET |
| `/promotions` | GET, POST |
| `/promotions/[id]` | PATCH |
| `/ratings/[id]/remove` | POST |
| `/ratings/flagged` | GET |
| `/refunds` | GET |
| `/refunds/[id]/paid` | POST |
| `/reports` | GET |
| `/reports/[id]/resolve` | POST |
| `/settings` | GET |
| `/settings/[key]` | PUT |
| `/users` | GET |
| `/users/[id]` | GET |
| `/users/[id]/status` | POST |
| `/vendor-balances` | GET |
| `/vendors` | GET |
| `/vendors/[id]/approve` | POST |
| `/vendors/[id]/reject` | POST |
| `/vendors/[id]/reveal-nin` | POST |
| `/vendors/[id]/verify` | POST |
| `/wallets` | GET |

### `/api/internal` (1 routes)

| Relative path | Methods |
|---|---|
| `/jobs/[name]` | POST |

### `/api/webhooks` (1 routes)

| Relative path | Methods |
|---|---|
| `/monime` | POST |
