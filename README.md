# AgriTrade

AgriTrade is a marketplace for farm produce in Sierra Leone. Buyers and vendors use a **mobile app** (Expo). Admins use a **web portal** (Next.js). One Next.js server provides the web pages and the API, and is the only thing that talks to the **PostgreSQL 17** database (through Drizzle ORM).

```text
agritrade/
  apps/web/            Next.js 16 server: API + admin portal + Drizzle ORM (its own package.json and package-lock.json)
    drizzle/           Migrations (SQL + snapshots). The database is built from these.
    src/server/db/     schema.ts and the seed (reference data)
    .env.example       List of settings. Copy to .env
  apps/mobile/         Expo SDK 58 app (its own package.json and package-lock.json)
  packages/contracts/  Empty for now
  scripts/             PowerShell helpers (doctor, setup-db, verify-db, pack-for-transfer, db-backup, db-restore)
  docs/                TRANSFER-ANALYSIS.md (what was checked before moving) CHANGES-2026-12.md (the December 2026 changes: what, where, how to check)
```

There is **no root package.json**. You run `npm` inside `apps/web` and inside `apps/mobile`. All commands below are for **Windows PowerShell**.

---

## Quick start for a teammate

1. Install Node 26.8.1, PostgreSQL 17 and Git (section 1), then `git clone https://github.com/Idrissaconteh/AgriTrade-SL.git`.
2. `cd apps\web ; npm ci ; cd ..\mobile ; npm ci ; cd ..\..` then copy `apps\web\.env.example` to `apps\web\.env` and fill it in (section 3). Leave the payment and `GOOGLE_CLIENT_IDS` values empty: the app then uses a fake payment provider and nothing real is touched.
3. Make the databases and build them (section 2, steps 6 and 7): `scripts\setup-db.ps1`, then `npm run db:migrate` and `npm run db:seed` in `apps\web`.
4. Run `npm run dev` in `apps\web` (open http://localhost:3000, which is the admin login) and `npx expo start` in `apps\mobile`. First admin: section 2, step 12.
5. Check your work: in `apps\web` run `npx tsc --noEmit`, `npm run lint` and `npm test` (needs `DATABASE_URL_TEST`); in `apps\mobile` run `npx tsc --noEmit` and `npx expo lint`.
6. Work on a branch (`claude/<topic>` or `codex/<topic>` or your own name), open a pull request, never push to `main`. Never commit `.env`.

**What to read next:** `docs/CHANGES-2026-12.md` (what changed in December 2026 and how to check it) and `AGENTS.md` (working rules).

**Vendor Communication & Compliance:** administrators can privately message vendors, issue warnings and review appeals; vendors use **Profile > Messages & Notices**. See [feature workflow, migration 0016 and validation](docs/VENDOR-COMMUNICATION.md). Existing account controls and the AgriTrade Assistant are reused.

### Already have the project? Update it after pulling

Run these in PowerShell from the project folder every time you pull new code. The new code adds database columns and tables, so the **database update (step 3) is required**, otherwise pages and the API will fail with "column does not exist".

```powershell
git pull
cd apps\web
npm ci                   # new packages
npm run db:migrate       # updates your database to the new setup (migrations 0011, 0012, 0013); safe to run again
cd ..\mobile
npm ci                   # new phone-app packages (Google sign in)
cd ..\..
```

Then restart both servers: stop them with Ctrl+C and start them again (`npm run dev` in `apps\web`, `npx expo start` in `apps\mobile`; add `--clear` if the phone app shows old screens).

- `npm run db:migrate` only adds what is missing. It never deletes your data. If it asks nothing and prints "migrations applied successfully", you are up to date. Check with `powershell -ExecutionPolicy Bypass -File scriptserify-db.ps1` (expected: `OK: database matches the schema.`).
- One change affects data: stores that offered delivery have delivery switched off until the vendor sets their own delivery fee in the app (Store screen).
- For `npm test`: nothing extra. The test setup updates the test database (`DATABASE_URL_TEST`) by itself.
- The web address `http://localhost:3000` now opens the admin login directly. The public price page moved to `/prices`.

---

## 1. Requirements (exact versions)

| Tool | Version | Where to get it | Check |
|---|---|---|---|
| Node.js | **26.8.1** (see `.nvmrc`) | https://nodejs.org/en/download/archive (pick v26.8.1) | `node -v` |
| npm | **11.19.0** (comes with Node) | with Node | `npm -v` |
| PostgreSQL | **17** (built with 17.4) | https://www.postgresql.org/download/windows/ | `psql --version` |
| Git | 2.51 or newer | https://git-scm.com/download/win | `git --version` |
| PowerShell | 5.1 (built into Windows 10/11) | built in | `$PSVersionTable.PSVersion` |
| Expo Go (phone) | version that supports **Expo SDK 58** | Play Store / App Store | open the app |
| Code editor | any (VS Code suggested) | https://code.visualstudio.com | |

Not used by the project today (unknown, owner must confirm if needed later): Android Studio / Android SDK, JDK, EAS CLI.

Exact package versions are fixed by the two `package-lock.json` files (for example Next.js 16.3.7, drizzle-orm 0.45.3, drizzle-kit 0.31.11, pg 8.23.0, Expo 58.0.22, React Native 0.88.1). Always install with `npm ci`, never `npm install`.

> Node 26 is very new. If a package refuses to install on the new PC, try the current LTS Node and tell the owner.

---

## 2. Setup on a new PC

Open PowerShell in the project root (the folder that contains `apps`, `scripts` and this README).

1. **Install** Node 26.8.1, Git and PostgreSQL 17. In the PostgreSQL installer: keep port **5432**, set a password for the `postgres` user and **write it down**, untick Stack Builder at the end. Allow script running for this window only:
   ```powershell
   Set-ExecutionPolicy -Scope Process -ExecutionPolicy Bypass
   ```
2. **Check the PostgreSQL service** is running and find `psql`:
   ```powershell
   Get-Service *postgres*          # expect postgresql-x64-17  Running
   Start-Service postgresql-x64-17 # if it is Stopped (run PowerShell as Administrator)
   psql --version                  # if "not recognized": add C:\Program Files\PostgreSQL\17\bin to PATH, then open a new PowerShell
   ```
3. **Get the project.** `git clone https://github.com/Idrissaconteh/AgriTrade-SL.git` (one repository holds both apps), or unzip a transfer zip. Do not copy `node_modules`, `.next`, `.expo` or `.env`.
4. **Install packages** with the lockfiles (exact versions):
   ```powershell
   cd apps\web ; npm ci ; cd ..\mobile ; npm ci ; cd ..\..
   ```
5. **Create `.env`** from the template:
   ```powershell
   Copy-Item apps\web\.env.example apps\web\.env
   notepad apps\web\.env
   ```
   Fill in the values (table in section 3). Make a random secret like this (run once per secret):
   ```powershell
   $b = New-Object byte[] 32; [Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($b); [Convert]::ToBase64String($b)
   ```
6. **Create the empty database and user.** The script asks for the `postgres` password and for a new password for the role `agritrade`. It never drops anything and stops if the database already has tables:
   ```powershell
   powershell -ExecutionPolicy Bypass -File scripts\setup-db.ps1
   ```
   Put the printed `DATABASE_URL=...` line in `apps\web\.env` (replace `<password>`; URL-encode special characters, for example `@` becomes `%40`).
   Optional, for `npm test`: run the script again with `-DbName agritrade_test` and set `DATABASE_URL_TEST` the same way.
7. **Run the migrations** (this builds every table, index, constraint and enum) and the **seed** (districts, units, categories, crops, settings only):
   ```powershell
   cd apps\web
   npm run db:migrate
   npm run db:seed
   cd ..\..
   ```
8. **Verify** the database matches the schema:
   ```powershell
   powershell -ExecutionPolicy Bypass -File scripts\verify-db.ps1
   ```
   Expected last line: `OK: database matches the schema.`
9. **Check the PC** (tools, ports, `.env` names):
   ```powershell
   powershell -ExecutionPolicy Bypass -File scripts\doctor.ps1
   ```
10. **Start the web server and API:**
    ```powershell
    cd apps\web ; npm run dev
    ```
    Open http://localhost:3000/api/v1/health : it should say the database is reachable.
11. **Start the mobile app** (second PowerShell window):
    ```powershell
    cd apps\mobile ; npx expo start
    ```
    Scan the QR code with Expo Go. Phone and PC must be on the same Wi-Fi. Do **not** set `EXPO_PUBLIC_API_URL`; the app finds the PC from the QR code.
12. **First admin** (once): set `SEED_ADMIN_EMAIL` in `.env`, then in `apps\web` run `npm run seed:super-admin`. It prints a one-time code **once** (valid 2 days). Use it to set the password, then sign in at http://localhost:3000/admin/login .
13. **Background jobs:** with `INTERNAL_JOBS` set as the owner uses it, jobs run inside the server. Otherwise run `npm run jobs` every 5 minutes with Windows Task Scheduler (working folder `apps\web`).

---

## 3. Environment variables (`apps\web\.env`)

Never commit `.env`. Never put a secret in a `NEXT_PUBLIC_` or `EXPO_PUBLIC_` variable.

| Name | Purpose | Example placeholder | Secret |
|---|---|---|---|
| `DATABASE_URL` | Main database | `postgresql://agritrade:<password>@localhost:5432/agritrade` | yes |
| `DATABASE_URL_TEST` | Test database (name must end with `_test`) | `postgresql://agritrade:<password>@localhost:5432/agritrade_test` | yes |
| `SESSION_SECRET` | Admin web session and CSRF | random base64 | yes |
| `ACCESS_TOKEN_SECRET` | Signs app login tokens | random base64 | yes |
| `REFRESH_TOKEN_PEPPER` | Protects refresh tokens | random base64 | yes |
| `NIN_ENCRYPTION_KEY` | Encrypts vendor NIN. **Must be 32 bytes, base64** | random base64 (32 bytes) | yes |
| `NIN_HASH_KEY` | Hash key for NIN lookup | random base64 | yes |
| `STUDY_SALT` | Anonymises study data | random base64 | yes |
| `CRON_SECRET` | Protects the jobs endpoint | random base64 | yes |
| `APP_URL` | Address of the web server | `http://localhost:3000` | no |
| `SEED_ADMIN_EMAIL` | Email for the first super admin | `admin@agritrade.local` | no |
| `PAYMENT_PROVIDER` | Payment provider (`monime`, or the fake one for tests; owner to confirm exact values) | `monime` | no |
| `MONIME_SPACE_ID` | Monime space | `spc-...` | no |
| `MONIME_CHECKOUT_TOKEN` | Monime checkout token | `mon_...` | yes |
| `MONIME_PAYOUT_TOKEN` | Monime payout token | `mon_...` | yes |
| `MONIME_PAYMENT_VIEW_TOKEN` | Optional read-only token | `mon_...` | yes |
| `MONIME_ACCOUNT_VIEW_TOKEN` | Optional read-only token | `mon_...` | yes |
| `STORAGE_DIR` | Folder for uploaded photos (default `.storage`) | `.storage` | no |
| `INTERNAL_JOBS` | Run background jobs inside the server | owner to confirm | no |
| `GOOGLE_CLIENT_IDS` | Google OAuth client IDs the phone app signs in with, comma separated. Empty = Google sign in answers 503 | `123-web.apps.googleusercontent.com,123-android.apps.googleusercontent.com` | no |
| `MAILER` | Email mode: `console` (default), `smtp`, or test-only `memory` | `console` | no |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `SMTP_FROM` | SMTP server, port, login, password/app password, and optional sender (defaults to `SMTP_USER`); `SMTP_HOST`, `SMTP_USER`, and `SMTP_PASS` are required when `MAILER=smtp` | provider-specific | `SMTP_PASS` |
| `AI_MODERATION_ENABLED` | Enables the admin-triggered listing text check when set to `true`; otherwise off | `false` | no |
| `AI_MODERATION_PROVIDER` | Ordered moderation providers: `gemini` and/or `openai` | `gemini,openai` | no |
| `GEMINI_MODERATION_MODEL` | Gemini model used for the structured listing safety classifier | `gemini-3.8-flash` | no |
| `OPENAI_API_KEY` | Server-only OpenAI-compatible API key used by AI location normalization and optional admin listing text check | unset | yes |
| `OPENAI_BASE_URL` | OpenAI-compatible API base URL for the web server | `https://api.openai.com/v1` | no |
| `OPENAI_LOCATION_MODEL` | Model used to normalize vendor addresses before OpenStreetMap lookup | `gpt-4o-mini` | no |
| `AI_LOCATION_PROVIDER` | Ordered, comma-separated AI gateways for vendor address normalization: `gemini`, `opencode`, `openai` | `openai` | no |
| `AI_SUPPORT_PROVIDER` | Ordered support-assistant providers: `gemini`, `opencode` and/or `openai` | `gemini,opencode,openai` | no |
| `AI_ASSISTANT_MODE` | Assistant mode: `local` (free rule engine), `auto` (local first, paid provider only for unknown requests), or `ai` | `local` | no |
| `GEMINI_API_KEY` | Server-only Google AI Studio/Gemini API key | unset | yes |
| `GEMINI_BASE_URL` | Gemini OpenAI-compatible API base URL | `https://generativelanguage.googleapis.com/v1beta/openai` | no |
| `GEMINI_LOCATION_MODEL` | Gemini model used for address normalization | `gemini-3.8-flash` | no |
| `GEMINI_SUPPORT_MODEL` | Gemini model used by the AgriTrade support assistant | `gemini-3.8-flash` | no |
| `OPENAI_SUPPORT_MODEL` | OpenAI model used as support-assistant fallback | `gpt-4o-mini` | no |
| `OPENCODE_SUPPORT_MODEL` | OpenCode model used as support-assistant fallback | `deepseek-v4.1-flash-free` | no |
| `OPENCODE_API_KEY` | Server-only OpenCode Console key when `AI_LOCATION_PROVIDER=opencode` | unset | yes |
| `OPENCODE_BASE_URL` | OpenCode OpenAI-compatible inference base URL | `https://opencode.ai/inference/openai/v1` | no |
| `OPENCODE_LOCATION_MODEL` | OpenCode model enabled for external API use | unset | no |
| `OPENWEATHER_API_KEY` | Server-only OpenWeather key used for current weather at an approved store coordinate | unset | yes |
| `GEOAPIFY_API_KEY` | Server-only Geoapify key used by the admin vendor map | unset | yes |
| `GEOAPIFY_MAP_STYLE` | Geoapify static-map style | `osm-bright` | no |
| `AI_LOCATION_ENABLED` | Required for automatic vendor location: the server uses OpenAI to normalize the address before OpenStreetMap geocoding | `true` | yes |

Required to start: `DATABASE_URL`, `SESSION_SECRET`, `ACCESS_TOKEN_SECRET`, `REFRESH_TOKEN_PEPPER`, `NIN_ENCRYPTION_KEY`, `NIN_HASH_KEY`, `STUDY_SALT`, `APP_URL`, `CRON_SECRET`. The Monime ones are needed only for real payments.

The optional listing AI text check is off by default. To enable it, set `AI_MODERATION_ENABLED=true`, `AI_MODERATION_PROVIDER=gemini,openai`, and `GEMINI_API_KEY` in `apps\web\.env`, then restart the web server. Gemini receives only the listing crop name and description and must return a strict JSON category list. If Gemini is unavailable, the configured OpenAI moderation provider is tried. Results are not stored and never change listings or accounts. To disable it, set the flag back to `false` (or remove the keys) and restart the server.

`progress.md` also mentions `MIN_WITHDRAWAL_MINOR`, `MONIME_FEE_BORNE_BY` and `PAYOUT_FEE_MODE`. They are not in `.env.example`; unknown, owner must confirm if they must be set.

**If you also move the old data** (section 5), the new `.env` must keep the **same** `NIN_ENCRYPTION_KEY`, `NIN_HASH_KEY` and `REFRESH_TOKEN_PEPPER` as the old PC. With new values, stored NINs cannot be decrypted or matched. For a fresh empty database you can use new values.

`apps\mobile\.env` is optional: `EXPO_PUBLIC_API_URL` (for a tunnel or a hosted server; leave it unset on a home network) and the Google client IDs `EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID`, `EXPO_PUBLIC_GOOGLE_ANDROID_CLIENT_ID`, `EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID` (not secrets). The "Continue with Google" button is hidden until they are set. See `docs/CHANGES-2026-12.md` section 5.

---

## 4. Database

- ORM: Drizzle ORM with the `pg` driver. Schema: `apps/web/src/server/db/schema.ts`. Migrations: `apps/web/drizzle/` (`0000` to `0013`). The migration history table is `drizzle.__drizzle_migrations`.
- The new database is always built from the **migrations**, never from `push`.
- Migrations create: all tables, enums, indexes, the `pg_trgm` extension, and the append-only triggers on the audit log and the ledger. There are no custom roles or grants.
- The seed (`npm run db:seed`) adds reference data only. It is safe to run twice and refuses `NODE_ENV=production`.

**Add a new migration** (on a development database, in your own terminal because it can ask questions):
```powershell
cd apps\web
# 1. edit src\server\db\schema.ts
npm run db:generate     # writes a new SQL file in drizzle\
# 2. read the new SQL file, then:
npm run db:migrate
```
Commit the new file in `drizzle\` and `drizzle\meta\`.

**Rules**
- **Never use `drizzle-kit push` on a database that has data.** Never edit or delete an applied migration file.
- To rebuild an empty local database: drop it in pgAdmin (only when you are sure), then run `scripts\setup-db.ps1`, `npm run db:migrate`, `npm run db:seed`, `scripts\verify-db.ps1` again.
- Tests (`npm test` in `apps\web`) use `DATABASE_URL_TEST` and refuse a database whose name does not end with `_test`.

---

## 5. Moving the project to another PC (the yearly job)

**Copy:** the source code, both `package.json` and `package-lock.json`, `apps\web\drizzle\` (the migrations, always), `scripts\`, `.nvmrc`, `README.md`, `agritrade-context\`.

**Do NOT copy:** `node_modules`, `.next`, `.expo`, `dist`, `build`, `out`, `coverage`, `backups`, any `.env`, `*.tsbuildinfo`.

**Make the zip** on the old PC (it never includes `.env`; it asks if you want the `.git` folders):
```powershell
powershell -ExecutionPolicy Bypass -File scripts\pack-for-transfer.ps1
```
**Send `.env` separately and safely.** Do not email or chat it in plain text. Use an encrypted USB stick or a password manager's secure share. After the move, change the secrets that cannot be trusted any more (database password, Monime tokens).

**Optional: move the real data too** (only if the owner wants it):
```powershell
# old PC (read-only on the database)
powershell -ExecutionPolicy Bypass -File scripts\db-backup.ps1
# copy backups\agritrade-....dump (and apps\web\.storage for photos) to the new PC
# new PC: do steps 1 to 6 of section 2, but SKIP migrate and seed, then:
powershell -ExecutionPolicy Bypass -File scripts\db-restore.ps1 -DumpFile backups\agritrade-YYYYMMDD-HHmm.dump
powershell -ExecutionPolicy Bypass -File scripts\verify-db.ps1
```
`db-restore` works only into an **empty** database and refuses a non-local host. Keep the same NIN and token keys (section 3).

---

## 6. Troubleshooting

| Problem | What to do |
|---|---|
| PostgreSQL service not running | `Start-Service postgresql-x64-17` (PowerShell as Administrator). Check `Get-Service *postgres*`. |
| Port 5432 busy | `Get-NetTCPConnection -LocalPort 5432 -State Listen`. Another PostgreSQL is running; stop it, or change the port in `DATABASE_URL`. |
| `password authentication failed` | Wrong password in `DATABASE_URL`. URL-encode special characters (`@` = `%40`, `#` = `%23`). |
| `psql` not recognized | Add `C:\Program Files\PostgreSQL\17\bin` to PATH and open a new PowerShell. The scripts also look in that folder. |
| `database "agritrade" does not exist` | Run `scripts\setup-db.ps1`. |
| Wrong Node version | `node -v` must be 26.8.1 (`.nvmrc`). Install it. If packages fail, try the current LTS and tell the owner. |
| `argon2` or `sharp` will not install or load | They are native packages. `npm` may print "install scripts not yet covered by allowScripts". In `apps\web` run `npm rebuild argon2 sharp`. If it still fails, see the owner (a C++ build tool may be needed). |
| Migration failed halfway | Read the error. The database may be half built. For a new empty database: drop it, run `scripts\setup-db.ps1` again, then `npm run db:migrate`. Never fix by hand on a database with data. |
| `drizzle-kit` says `DATABASE_URL` missing | `.env` must be in `apps\web`, with `DATABASE_URL=` filled in. |
| Phone shows "No internet connection" banner | The phone and PC are on the same network but the web server is not running, so the app cannot reach `http://<PC address>:3000`. Start it with `npm run dev` in `appsweb`, then pull down to refresh in the app. |
| `/admin/set-password` sends you back to the login page | Fixed in the admin shell (public pages no longer redirect on a 401). If it still happens, hard-refresh (Ctrl+Shift+R). |
| Forgot the admin password | The page `/admin/set-password` needs a one-time code. Ask a developer to issue a new code for the account (in development only), or on a throwaway dev database delete the admin user and run `npm run seed:super-admin` again. |
| Expo cannot reach the API | Same Wi-Fi for phone and PC. Web server running (`npm run dev`). Allow port 3000 on the **private** network in Windows Firewall. Do not set an old `EXPO_PUBLIC_API_URL`. Restart `npx expo start -c` and scan the QR code again. Never expose port 5432. |
| Script cannot run ("running scripts is disabled") | Use `powershell -ExecutionPolicy Bypass -File ...` as in this README. |
| Line endings / odd characters in scripts | Re-extract the zip. Keep `.ps1` files as saved; do not open and re-save them with an editor that changes line endings. |

---

## 7. Setup is correct when...

| Command | Expected |
|---|---|
| `node -v` | `v26.8.1` |
| `psql --version` | `psql (PostgreSQL) 17.x` |
| `scripts\doctor.ps1` | `Doctor: all required items OK.` |
| `scripts\verify-db.ps1` | `OK: database matches the schema.` (61 tables, 14 of 14 migrations) |
| http://localhost:3000/api/v1/health | database reachable |
| `npm run typecheck` in `apps\web` | no errors |
| Expo Go scans the QR code | the app opens and loads the feed |
