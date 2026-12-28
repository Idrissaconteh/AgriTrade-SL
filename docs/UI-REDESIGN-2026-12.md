# AgriTrade UI redesign review

28 December 2026. Branch: `codex/approved-ui-redesign`.

## Scope

Incremental presentation-layer changes based on the supplied dashboard showcase and written mobile brief. The saved design conversation supplied the farmer and produce photographs. No new dependencies, API endpoints, service changes, database definitions, role rules, authentication changes or payment calculations were introduced.

This branch is stacked on `codex/vendor-communication-compliance` (PR #1), not directly on main, so the UI diff does not include that branch's existing backend work. The private context repository was unavailable; the documented code-repository fallback was used.

## Implemented

- Forest-green admin navigation with bright active state, existing permission filters, collapsible additional tools and all previously listed navigation destinations retained. Marketplace and platform links are grouped closer to the reference.
- Functional account dropdown, messages shortcut and existing page search. Initials remain the avatar because no administrator photo source exists in the current contract.
- Photographic welcome banner with administrator name and current Sierra Leone date; no invented online status.
- Four tinted dashboard metric cards, responsive analytics/status/actions row, recent orders, ledger revenue, vendor-ranking empty state and permission-gated audit timeline. Existing action queues, monitoring, financial links and system-health information remain accessible below.
- Shared mobile palette across buyer/vendor screens and their existing components; no alternate vendor theme.
- Buyer homepage order: brand header, farmer banner, search, Buy/Sell cards, photographed live categories, live produce grid, AI help card and bottom navigation. Prices, filters, all categories and paid promotions remain accessible.
- Five buyer tabs: Home, Market, Orders, Messages and Profile. Existing cart route remains accessible from Home, Market and signed-in Profile. The cart is omitted only from the custom tab bar, not hidden from Expo routing.
- Messages reuses the existing notifications/notices screen and read actions, with a guest sign-in gate. It does not implement or imply a new direct-chat service.
- Vendor management action cards link to existing products, orders, store, communications, assistant and profile-based role switching. The existing vendor destination and role-specific tabs were preserved.
- Larger product-action/section-link touch targets, existing safe-area layout and shared rounded controls. The admin stylesheet respects reduced motion.
- Optimized local WebP photos; the same farmer photo is bundled locally in both apps. These are supplied design assets, not fabricated product listings.

## Modified files

Paths below are relative to the repository root.

- [Admin shell](../apps/web/src/app/admin/_components/AdminShell.tsx)
- [Admin dashboard](../apps/web/src/app/admin/page.tsx)
- [Admin styles](../apps/web/src/app/admin/admin.css)
- [Web farmer photo](../apps/web/public/images/farmer.webp)
- [Mobile tokens](../apps/mobile/src/theme/tokens.ts)
- [Buyer tabs](../apps/mobile/src/app/(buyer)/_layout.tsx)
- [Buyer Messages route](../apps/mobile/src/app/(buyer)/messages.tsx)
- [Bottom navigation](../apps/mobile/src/components/FloatingTabBar.tsx)
- [Section heading](../apps/mobile/src/components/SectionHeader.tsx)
- [Homepage](../apps/mobile/src/features/browse/HomeScreen.tsx)
- [Market/search screen](../apps/mobile/src/features/browse/SearchScreen.tsx)
- [Paged feed](../apps/mobile/src/features/browse/FeedList.tsx)
- [Product cards](../apps/mobile/src/features/browse/cards.tsx)
- [Notifications screen](../apps/mobile/src/features/account/NotificationsScreen.tsx)
- [Profile screen](../apps/mobile/src/features/profile/ProfileScreen.tsx)
- [Vendor management dashboard](../apps/mobile/src/features/vendor/DashboardScreen.tsx)
- [Local mobile photos](../apps/mobile/assets/images/marketplace/): farmer, fruits, grains, tubers and vegetables.
- This review document.

## Verification

Existing installed dependencies were used; lockfiles were unchanged. Commands were invoked through the installed Node executable (v26.12.1) because Node/Git were not consistently on the shell PATH.

| Check | Result |
| --- | --- |
| Web `next build` | Passed, including production TypeScript check and page generation |
| Web `tsc --noEmit` | Passed |
| Web ESLint | Passed |
| `vitest run --config vitest.admin-ui.config.mts` | 45 tests passed across 3 files |
| Mobile `tsc --noEmit` | Passed |
| Mobile ESLint | Passed |
| Mobile `expo export --platform android` | Passed; local photos bundled |
| Editor Problems | No errors reported at the check |
| Full `vitest run` with test database | **Failed: 167 passed, 248 failed; 6 files passed, 17 failed** |

The full suite used its existing `_test` database protection and mock payment provider. It was not made green by weakening validation or changing backend/test files. A targeted reproduction of `tests/b4-catalog.test.ts` / "a vendor submits" fails before the operation because its existing vendor fixture omits required `store.address`. Other observed failures include a CRLF-sensitive `.env.example` assertion and AI configuration/provider call assertions. Do not assume all 248 failures share the same cause. Backend follow-up is required before release.

Local browser checks confirmed successful development-admin login, real dashboard records and ledger revenue, plus the buyer homepage hierarchy, live products, category order and five tabs. The guest Messages screen shows its sign-in gate. The cart route renders its existing empty state with the same five tabs. The mobile web preview had no document-level horizontal overflow at the available 1024 CSS-pixel viewport. These checks are not an end-to-end checkout or native-device regression test.

Screenshots were captured locally outside Git because the admin image includes local application records. They are delivered in the session, not embedded in the public PR. The browser viewport was 1024 CSS pixels; requested viewport resizing did not take effect in this host.

## Remaining differences and release checks

- **Not a pixel-identical or fully accepted redesign.** The supplied standalone photograph differs from the farmer embedded in the dashboard showcase. Mobile layout follows the written specification; the supplied showcase depicts responsive admin screens, not a separate buyer mockup.
- Historical sales/revenue series, KPI percentage changes/sparklines and vendor performance rankings are not supplied by the existing dashboard contract. They remain unavailable rather than being inferred from limited lists. The status ring shows only completed versus other orders, not invented per-status percentages. Marketplace payment volume remains explicitly separate from ledger platform revenue.
- Product creation is vendor-only in the existing application, so the admin tile is **Manage Products**, not a nonfunctional Add Product control. Announcements and policies remain within their existing communication/settings workflows; no fake routes were added.
- A vendor cannot access buyer tabs under the existing root guard. Vendors keep their management destination and use the existing profile role-switch workflow to buy. Replacing that role navigation was intentionally avoided.
- Supporting screens inherit the shared styles, but individual buyer/vendor/auth/checkout/payment flows have not all been visually reviewed or exercised.
- [PC-ONLY] Review Android/iOS at small phone widths, large text, keyboard open and device safe areas; verify cart, checkout, payments, order tracking, AI assistance and external integrations without making real financial transactions.
- [PC-ONLY] Review admin drawers, keyboard focus/account dropdown, tables and complete role-specific workflows at narrow/wide desktop sizes. Browser viewport controls were limited in this session.
- Resolve the full regression-suite failures through the backend owner's workflow before treating this draft as release-ready. No backend handoff file was written to the unavailable private context repository.

## Follow-up: clickable dashboard totals

All four authorized KPI cards are keyboard-accessible management links: Vendors opens approved store management, Buyers opens Users with the buyer role filter applied, Active Products opens Listings with its All filter applied (not the flagged-only queue), and Orders opens order management. Link and product-navigation visibility match existing server permissions, including `listings.moderate`; no server authorization was changed.

The dashboard response has no buyer aggregate. The existing authorized buyer-filtered users endpoint now supplies the exact displayed count only when its first 100-account page is complete (`next: null`). This showed **7 buyers** in the local application. A paginated response is never mistaken for a total: if more pages exist, the metric remains unavailable and still links to buyer management. A scalable server-side aggregate is a backend follow-up, not a fabricated frontend total. Refresh retries the buyer request, and unauthorized admins do not request buyer records.

Follow-up verification: 49 admin UI tests passed, covering the four links, buyer completeness safeguard, permission boundaries and initial buyer/product filters. Production build and lint passed. The earlier full backend regression failures remain unresolved; that unchanged suite was not rerun for this UI follow-up.

## Follow-up: photos for every crop category

The mobile homepage now uses local produce photos for every category, including Legume, Spice and pepper, Tree crop and Other. Existing leafy-vegetable photography remains in place. Long category names can wrap to two lines; ordering, API categories, IDs, selected indicators and filtering behavior are unchanged. Unknown/new category keys use the Other photo rather than an abstract icon.

Added optimized WebP thumbnails under `apps/mobile/assets/images/marketplace/`: `legumes.webp` and `spices.webp` are generated decorative category illustrations; `tree-crops.webp` and `other-crops.webp` use the owner's supplied guava and pumpkin photographs. They are never used as vendor product photos or as evidence of inventory. Originals are preserved. No backend, database, API or admin-dashboard changes are part of this category-photo follow-up.

Category-photo verification: mobile typecheck, lint and Android export passed; the export includes all four new photos (about 55 KB combined). Browser review confirmed all nine live categories render photos. Selecting Other keeps its green selected border and applies the existing category filter. Native-device visual review remains [PC-ONLY].
