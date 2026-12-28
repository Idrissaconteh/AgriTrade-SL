# Vendor Communication & Compliance

This is an additive extension of the existing Next.js API/admin portal and Expo app. It does not replace support cases, authentication, vendor review, account restrictions, notifications or the AgriTrade Assistant.

## Where to find it

- Admin: **Communication & compliance > Vendor communication**, at `/admin/communication`. Access uses the existing `vendors.review` permission (or super administrator access).
- Vendor: **Profile > Messages & Notices**, at `/vendor/messages`. Existing notifications link to the relevant private thread or announcement.
- Existing store/user controls remain the only enforcement controls. Sending a warning or accepting/rejecting an appeal never changes an account, store, listing, payment or order.

## Administrator workflow

1. Choose **New communication**, select a vendor and send a private message, or choose an announcement for all vendors.
2. For an official warning, supply the reason, required corrective actions, an already-approved policy excerpt and a future deadline. Review and confirm before sending. The excerpt must come from approved marketplace policy; the feature does not create or approve policies.
3. Optionally draft a warning with the existing assistant **before** sending. This creates no thread, official action or vendor notification. Review/edit the draft, copy it into the message, and explicitly confirm/send it.
4. Open a thread to reply, inspect the complete message/appeal history, attach evidence or review a pending appeal. An appeal decision requires an explanation. Only one appeal can be pending at once; a vendor may submit a further explanation or appeal after a decision.
5. Evidence accepts up to five JPEG/PNG/WebP images per thread, at most 2 MB each. Existing image validation and JPEG re-encoding remove hidden image metadata. Evidence is added from the thread after sending; the vendor receives another notice when evidence is attached to a private thread.

The admin history and open thread check for updates every 15 seconds while the browser tab is visible. Manual refresh is also available. Threads are ordered by creation time, with a latest-activity column. **Load older threads** preserves older history.

## Vendor workflow

Vendors can read their own private threads and shared announcements, view warning reasons/actions/deadlines and approved policy excerpts, reply with explanations, submit an appeal, and read the administrator's decision. Announcements are read-only. The app displays deadlines in UTC and refreshes an open conversation every 15 seconds while focused; pull to refresh is also available.

**Help me understand this notice** and **Help with a technical problem** use the existing AgriTrade Assistant service. For a human response, reply in a private thread; for help with an announcement, open the existing assistant and request administrator support. Existing assistant escalations still use the existing support-case workflow.

The existing active-account guard is unchanged. Suspended/blocked/deactivated accounts remain unable to sign in or use authenticated mobile APIs. This feature does not bypass that restriction or introduce an alternative appeal authentication path.

## Data, access and delivery

Migration [0016_vendor_communication.sql](../apps/web/drizzle/0016_vendor_communication.sql) adds only three new tables:

- `communication_threads`: recipient, kind, subject, warning facts/deadline and appeal status.
- `communication_messages`: append-only service operations for administrator/vendor messages, appeals and human reviews.
- `communication_evidence`: private image storage references linked to a thread.

No existing field, relationship, applied migration or data is deleted or renamed. The generated schema snapshot also records the already-existing assistant schema from migration 0015, whose snapshot was absent. Migration 0016 deliberately does **not** recreate assistant objects or remove the existing store-location index.

Evidence reuses the existing local storage implementation under `STORAGE_DIR/communication-private` (default `.storage/communication-private`). Do not expose this directory through a static web server; include it in existing storage backups. Downloads require the administrator permission or the owning vendor, use `private, no-store`, and do not expose storage keys in API responses. Mobile evidence uses bearer headers and disables image caching; tokens never enter image URLs.

All new administrator endpoints use existing session, permission and CSRF guards. Mobile endpoints require the vendor role and scope record access by authenticated user ID. Role/ownership checks also live in the service. Warning creation, replies and appeal reviews use transactions; human administrative actions use the existing audit log in the same transaction. Warning/message content stays in the communication history. Audit rows record the action and relevant warning/decision metadata, not image contents.

Notifications reuse the existing `notifications` table and push-send job. Lock-screen text contains no case content. Vendor responses notify active administrators with vendor-review permission. Announcements notify active vendors and are readable by vendors from the shared history. Writes and assistant requests reuse the existing database-backed rate limiter.

## AI behaviour

The feature reuses `assistant.ts`, its local rule engine and the existing `AI_ASSISTANT_MODE`, provider order, models, keys and endpoints. No dependency, provider or API key is added. Existing agricultural/marketplace/technical support routes and conversation contracts are unchanged.

AI requests receive only the authorized thread facts, administrator-supplied approved policy excerpt, and up to 20 recent messages. Summaries are labelled as covering recent context, not guaranteed full history. Evidence images are not sent to the AI. Case text is treated as untrusted content. Responses remain advisory drafts/explanations: no automatic sending, disciplinary decisions, account changes or appeal decisions. In local mode, or on provider failure, fact-based local guidance remains available. Messaging has no dependency on the AI provider.

## Deployment

The migration was exercised against the separate `_test` database only. The application database was not migrated during implementation.

Before deploying the updated server and mobile app, use the existing backup procedure, then apply migrations through the normal project command:

```powershell
cd apps/web
npm run db:migrate
```

Do not use `drizzle-kit push`, reset the database or rerun old migrations manually. No new environment variables are required. Restart the server and install/reload the updated mobile bundle through the existing process.

## Validation performed, 2026-12-28

| Check | Actual result |
| --- | --- |
| Web production build | Passed |
| Web and mobile TypeScript | Passed |
| Web ESLint and Expo lint | Passed |
| Isolated admin UI suite | 45 passed |
| New database-backed communication suite | 12 passed |
| Android Expo export | Passed, including the new mobile route |
| Editor diagnostics | No errors found |
| Admin browser against a separate test-only server | Sign-in, private history, pending appeal, human appeal acceptance, unsent warning draft and explicit warning send verified; desktop screenshot inspected |
| Full existing/default test run, including new tests | 167 passed, 248 failed, 415 total; see below |

The 12 feature tests cover authorization/CSRF, cross-vendor privacy, announcements, input/deadline validation, notifications, audit rollback, private evidence and unsafe files, concurrent appeal decisions, compound pagination, draft-without-send, authorized AI context, provider failure, and continued existing assistant listing guidance.

The full-suite failures are outside the added communication tests: 244 are caused by old vendor-onboarding test inputs omitting the now-required store address (242 direct Zod failures and two related assertions); one existing CORS expectation disagrees with `src/proxy.ts`; one environment-template test rejects CRLF/nonempty defaults; two AI-moderation tests fail under the default suite's inherited environment/provider configuration. Those unrelated application files, fixtures and test expectations were not changed. The isolated admin UI suite passes all 45 tests.

Remaining verification: **[PC-ONLY]** vendor-screen visual/device review in Expo Go or a development build, authenticated image rendering/retry on a physical phone, real push delivery, and live-provider response quality. AI failure and configured-provider integration were tested with mocks/local guidance; no paid provider was contacted by these checks. A small admin/mobile API integration test is not a substitute for final device review. The full regression suite is not green; resolve its existing fixture/configuration mismatches before release.

## Implementation locations

- Backend: [communication service](../apps/web/src/server/services/communication.ts), [additive schema](../apps/web/src/server/db/schema.ts), [existing assistant extension](../apps/web/src/server/services/assistant.ts), [push labels](../apps/web/src/server/services/push.ts), and [rate-limit kinds](../apps/web/src/server/auth/rateLimit.ts).
- API: new [administrator routes](../apps/web/src/app/api/admin/communication/) and [vendor routes](../apps/web/src/app/api/v1/communication/). Existing endpoints/contracts are unchanged.
- Admin UI: [communication page](../apps/web/src/app/admin/communication/page.tsx) and [navigation](../apps/web/src/app/admin/_components/AdminShell.tsx).
- Mobile: [Messages screen](../apps/mobile/src/features/vendor/MessagesScreen.tsx), [route](../apps/mobile/src/app/vendor/messages.tsx), [API helpers](../apps/mobile/src/api/communication.ts), [in-memory evidence-token accessor](../apps/mobile/src/api/client.ts), [protected route registration](../apps/mobile/src/app/_layout.tsx), [Profile entry](../apps/mobile/src/features/profile/ProfileScreen.tsx), [notification destination](../apps/mobile/src/features/account/NotificationsScreen.tsx), and [notice wording](../apps/mobile/src/lib/notices.ts).
- Tests: [communication integration tests](../apps/web/tests/communication.test.ts).
