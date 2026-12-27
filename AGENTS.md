# AgriTrade code repo: instructions for AI agents (Claude and Codex)

AgriTrade is a farm-produce marketplace for Sierra Leone: an Expo phone app (`apps/mobile`) and a Next.js server with the admin portal and the API (`apps/web`), backed by PostgreSQL 17 through Drizzle ORM.

Two repos are used together, and two agents work side by side:

- **This repo** (`Idrissaconteh/AgriTrade-SL`): the code.
- **`Al3x-Alison/agritrade-context`** (private): the project documents and the working agreement. Attach it to the same session. **Read its `AGENTS.md` and `agritrade-context/context/AGENT-WORKFLOW.md` before changing anything.** If it is not attached, ask the owner to attach it.

If you do not have the context repo, this repo is enough to continue: `README.md` (setup, environment, database) and `docs/CHANGES-2026-12.md` (the latest changes, open items and how to check them).

## Who does what

- **Claude**: heavy lifting. `apps/web/src/server/**`, `apps/web/src/app/api/**`, `apps/web/drizzle/**`, `apps/web/tests/**`, `apps/mobile/src/api/**`, `apps/mobile/src/session/**`, security, performance, refactors, config.
- **Codex**: UI updates. `apps/web/src/app/admin/**`, public pages and styles in `apps/web/src/app`, `apps/mobile/src/components/**`, `apps/mobile/src/theme/**`, assets, and the layout, styling and wording of mobile screens.
- UI work never changes business rules, API shapes, the database or permissions. Backend work never restyles screens. A task that crosses the line is split in two and handed over through the context repo's `handoffs/` folder.

## Rules for every agent

- Work on a branch (`claude/<topic>` or `codex/<topic>`) and open a pull request. Never push to `main`. Keep pull requests small.
- Never commit `.env` or secrets. `.env.example` is the template. No secrets in `NEXT_PUBLIC_` or `EXPO_PUBLIC_` variables.
- Only the Next.js server talks to the database. Business rules live only in `apps/web/src/server/services`.
- Money is integer minor units (`*_minor`), never floats. Validate input with Zod. Authorize on the server.
- Next.js and Expo change often. Read `apps/web/AGENTS.md` and `apps/mobile/AGENTS.md` and the matching docs before writing framework code.
- If the notes and the code disagree, the code wins.

## Checks you can run in a cloud session (no PostgreSQL, no PC)

```bash
cd apps/web
npm ci                      # Node 26.8.1 (see .nvmrc); use npm ci, not npm install
cp .env.example .env        # for the build only; never commit it
npx next build              # run once; generates types (tsc shows a false LayoutProps error before this)
npx tsc --noEmit
npm run lint
npm run test:admin-ui       # 39 tests, no database
```

Mobile (verified in the cloud 2026-12-08): `cd apps/mobile && npm ci && npx tsc --noEmit && npx expo lint`. `npx expo export --platform android` also bundles the whole app. `npx expo-doctor` passes 19 of 20 (16 packages slightly behind SDK 58; fix later with `npx expo install --fix` and test in Expo Go).

Cannot run in the cloud: `npm test` (needs a PostgreSQL test database), migrations, seeds, running the app, and the PowerShell scripts in `scripts/`. Never say a test passed that you did not run. In the pull request, list what you ran and what you could not run, and mark anything that needs the owner's PC as `[PC-ONLY]`. Nobody can look at the UI from the cloud, so say that the visual result is not confirmed by eye.
