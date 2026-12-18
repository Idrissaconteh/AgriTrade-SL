# AgriTrade transfer analysis (Step 1, read-only)

Date: 2026-10-26. Nothing was changed, installed or run against the database. No `.env` file was opened.

## A. Software and exact versions

| Item | Version | Source |
|---|---|---|
| Node.js | v26.8.1 | `node -v`, `progress.md` (no `.nvmrc`, no `engines`) |
| npm | 11.19.0 | `npm -v`, both `package-lock.json` files |
| PostgreSQL | 17.4 client; service `postgresql-x64-17` Running | `psql --version`, `Get-Service` |
| Git | 2.51.2.windows.1 | `git --version` |
| PowerShell | 5.1.22621.4249 | `$PSVersionTable` |
| Next.js / React (web) | 16.3.7 / 19.2.8 | installed `node_modules` |
| Drizzle ORM / drizzle-kit | 0.45.3 / 0.31.11 | installed `node_modules` |
| pg driver | 8.23.0 | installed |
| TypeScript (web) / Vitest / Zod | 5.9.3 / 5.0.3 / 4.6.5 | installed |
| Expo SDK / expo-router / React Native (mobile) | 57.0.26 / 57.0.24 / 0.86.3 | installed |
| React (mobile) / TypeScript (mobile) | 19.2.3 / ~6.0.3 | `package.json` |

Exact versions of every package are in the two `package-lock.json` files (package manager: **npm**).

Layout: **no root `package.json`, no root README, no root git repo.** Two separate apps with their own lockfiles: `apps/web` (Next.js + API + Drizzle) and `apps/mobile` (Expo). Both have their own `.git` folder (two separate repos). `packages/contracts` is empty. `agritrade-context/` holds the docs (`progress.md` is in `agritrade-context/context/`).

Other tools: Git; Expo Go on a phone (used today); Android Studio / JDK / EAS CLI: not used yet (unknown, owner must confirm); pgAdmin 4 (owner convenience, optional).

## B. ORM and database

- Drizzle ORM + `pg`. Config: `apps/web/drizzle.config.ts` (reads `DATABASE_URL`). Schema: `apps/web/src/server/db/schema.ts`. Migrations: `apps/web/drizzle/` (`0000` to `0010`, 11 SQL files, 11 snapshots, 11 journal entries; they match each other).
- Existing scripts (`apps/web/package.json`): `db:generate`, `db:migrate`, `seed`, `seed:super-admin`, `jobs`, `jobs:tick`, `jobs:watch`, `test`, `typecheck`, `lint`, `load:feed`. Missing: `db:verify`, `doctor`.
- Drift check: **not fully proven.** Journal, SQL files and snapshots are consistent. I did not run `drizzle-kit check` or compare `schema.ts` to the last snapshot by hand. Unknown, owner must confirm (the throwaway-database test in Step 4 is the real proof).
- Things migrations create (good): enums, indexes, the extension `pg_trgm` (migration `0003`), the append-only audit trigger (`0001`), the append-only ledger triggers (`0006`).
- Things migrations do NOT create: database roles and grants (none exist; the plan to use an INSERT/SELECT-only production role is not built). Reference data (districts, units, categories, crops, settings) comes from `npm run seed`, not migrations.
- `0001` has a guard that refuses to run if the first-design tables contain rows. Safe on an empty database.
- `npm run seed` refuses `NODE_ENV=production`.
- Env variable names (names only):
  - Listed in `.env.example`: `DATABASE_URL`, `DATABASE_URL_TEST`, `SESSION_SECRET`*, `STUDY_SALT`*, `APP_URL`, `ACCESS_TOKEN_SECRET`*, `REFRESH_TOKEN_PEPPER`*, `NIN_ENCRYPTION_KEY`* (32 bytes, base64), `NIN_HASH_KEY`*, `SEED_ADMIN_EMAIL`, `CRON_SECRET`*, `PAYMENT_PROVIDER`, `MONIME_CHECKOUT_TOKEN`*, `MONIME_PAYOUT_TOKEN`*, `MONIME_SPACE_ID`, `MONIME_PAYMENT_VIEW_TOKEN`*, `MONIME_ACCOUNT_VIEW_TOKEN`*.
  - Used in code but **missing from `.env.example`**: `STORAGE_DIR` (photos folder), `INTERNAL_JOBS` (jobs inside the server), `MAILER`. Also named in `progress.md` but not confirmed in code: `MIN_WITHDRAWAL_MINOR`, `MONIME_FEE_BORNE_BY`, `PAYOUT_FEE_MODE` (unknown, owner must confirm). `NODE_ENV` and `NEXT_RUNTIME` are set by Next.js.
  - `*` = secret.
  - `REFRESH_TOKEN_PEPPER` and `NIN_HASH_KEY`: I did not find where they are read (unknown, owner must confirm).
- Files on disk: photo uploads in `apps/web/.storage` (git-ignored). Jobs: run inside the server or via `npm run jobs` / Task Scheduler. Email: printed to console in development. Monime: real tokens needed only for real payments (a fake provider exists).
- Mobile: `apps/mobile/.env` exists (git-ignored); `EXPO_PUBLIC_API_URL` is optional. The app finds the PC address from the Expo QR code.

## C. Transfer risks

1. **No single root.** No root README, no root `package.json`, two separate git repos. A person cannot follow "one README" without a decision (see questions).
2. `apps/web/README.md` and `apps/mobile/README.md` are the default templates. The real setup steps are in `agritrade-context/context/skills/run-locally-and-move-computer.md`, and they use `npm install` (not `npm ci`), no `engines`, no `.nvmrc`.
3. Node v26.8.1 is very new; `progress.md` itself says to fall back to LTS if packages fail. Native packages (`argon2`, `sharp`) may fail to install on another PC (unknown, owner must confirm).
4. `scripts/backup-db.ps1` hard-codes `C:\Program Files\PostgreSQL\17\bin` (it is a parameter, so it can be changed). `restore-drill.ps1` not read yet.
5. `.gitignore` in `apps/web` ignores `.env`, `.env.*`, `.storage`, `/backups`, `*.tsbuildinfo`, `.next`. Good. `apps/mobile/.gitignore` ignores `.env`, `.expo`, `node_modules`. Good. No root `.gitignore`.
6. The `progress.md` text and `run-locally` recipe mention `D:\Users\Alison\...` paths (docs only; no hard-coded absolute paths in `src`). The only fixed localhost is the fallback `http://localhost:3000` for `APP_URL`.
7. Port 3000 (web), 8081 (Expo), 5432 (PostgreSQL) must be free. Windows Firewall must allow port 3000 on the private network for the phone.
8. Line endings: no `.gitattributes` found at `apps/web` (unknown, owner must confirm); `.ps1` files saved with LF could misbehave on Windows PowerShell 5.1.
9. Tests need a second database `agritrade_test` and `DATABASE_URL_TEST`.

## Must be fixed or decided before moving

- Decide the project root and where `README.md`, `scripts/` and `package.json` scripts go (see questions).
- Add the 3 missing variable names to `.env.example`.
- Add `engines` and `.nvmrc` (Node v26.8.1 or an LTS).
- Prove the migration path on a throwaway database.
