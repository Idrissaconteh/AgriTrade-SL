# AgriTrade: Setup on a New PC (Simple Guide)

This is the **easy version** of `README.md`. Follow the steps in order. Copy and paste each command into **Windows PowerShell**. You do not need Claude or any AI tool.

If something goes wrong, see the **Problems** section at the bottom. The long technical guide is `README.md`.

---

## What AgriTrade is

- A **web server** (in `apps/web`). It runs the admin website and the API.
- A **mobile app** (in `apps/mobile`). You open it on your phone with the Expo Go app.
- A **database** (PostgreSQL). It stores all the data.

You must start the **database**, then the **web server**, then the **mobile app**.

---

## Step 0: Things to bring from the OLD PC

Bring these on a USB stick (or other safe way). **Do not email or chat the secret files.**

| Item | Why | Where it is on the old PC |
|---|---|---|
| The **code** | The project itself | GitHub (see Step 3) or the zip file |
| `apps\web\.env` | All the secret keys and settings | `apps\web\.env` (**not on GitHub**) |
| Database backup (optional) | Only if you want the old data | See "Moving the old data" below |

> The `.env` file is the most important item. Without it you must make new secret keys, and old encrypted data (like vendor ID numbers) cannot be read again.

---

## Step 1: Accounts and passwords you need

Write these down before you start.

| Account | What for | Notes |
|---|---|---|
| **PostgreSQL `postgres` password** | You choose it when you install PostgreSQL | **Write it down.** You cannot easily recover it |
| **PostgreSQL `agritrade` password** | You choose it in Step 5 | Goes into `.env` |
| **Payment keys** | Real mobile-money payments | In the old `.env`. Not needed for testing |
| **Expo Go app** | Run the app on your phone | Free in Play Store / App Store. No account needed |

---

## Step 2: Install the programs

Install these on the new PC. Use the exact versions.

1. **Node.js 26.8.1**: https://nodejs.org/en/download/archive (choose v26.8.1)
2. **Git**: https://git-scm.com/download/win
3. **PostgreSQL 17**: https://www.postgresql.org/download/windows/
   - Keep port **5432**.
   - Set a password for `postgres` and **write it down**.
   - Untick "Stack Builder" at the end.
4. **GitHub CLI** (to log in and download the private repo): https://cli.github.com
5. **VS Code** (optional editor): https://code.visualstudio.com

Close and reopen PowerShell, then check each one:

```powershell
node -v          # should show v26.8.1
npm -v           # should show 11.19.0
git --version
psql --version   # should show 17.x
gh --version
```

If `psql` is "not recognized", add `C:\Program Files\PostgreSQL\17\bin` to Windows PATH, then open a new PowerShell.

---

## Step 3: Get the code

**Option A: from GitHub (easiest)**

```powershell
gh auth login
```
Choose: GitHub.com, HTTPS, "Login with a web browser". Sign in with **your own GitHub account**.

The repo is private, so the owner must add your GitHub account first (GitHub repo > Settings > Collaborators). Open the invitation email and **accept it**. Then download the code:

```powershell
cd D:\
gh repo clone Idrissaconteh/AgriTrade-SL
cd agritrade
```

If it says "repository not found", your invitation was not accepted yet, or you are signed in with a different account. Check with `gh auth status`.

**Option B: from a zip file**

Unzip it, then open PowerShell inside the project folder (the one that has `apps` and `scripts` in it).



## Step 4: Install the project packages

```powershell
cd apps\web
npm ci
cd ..\mobile
npm ci
cd ..\..
```

Always use `npm ci`, **not** `npm install`. It installs the exact versions. This can take several minutes.

---

## Step 5: Put the `.env` file in place

**If you brought the old `.env`** (recommended): copy it to `apps\web\.env`. Skip to Step 6.

**If you do not have it** (starting fresh): make a new one.

```powershell
Copy-Item apps\web\.env.example apps\web\.env
notepad apps\web\.env
```

Fill in the values. The first 9 are required to start:

| Name | What to put |
|---|---|
| `DATABASE_URL` | You get this in Step 6 |
| `SESSION_SECRET` | A random secret (command below) |
| `ACCESS_TOKEN_SECRET` | A random secret |
| `REFRESH_TOKEN_PEPPER` | A random secret |
| `NIN_ENCRYPTION_KEY` | A random secret |
| `NIN_HASH_KEY` | A random secret |
| `STUDY_SALT` | A random secret |
| `CRON_SECRET` | A random secret |
| `APP_URL` | `http://localhost:3000` |
| `SEED_ADMIN_EMAIL` | Your admin email, for example `admin@agritrade.local` |

By default, email codes are printed in the web server window and are **not delivered to an inbox**. To enable actual email delivery, configure these in `apps\web\.env` using SMTP details from your email provider, then restart the web server:

| Name | What to put |
|---|---|
| `MAILER` | `smtp` |
| `SMTP_HOST` | Your provider's SMTP server name |
| `SMTP_PORT` | Usually `587` (STARTTLS) or `465` (SSL) |
| `SMTP_USER` | SMTP username |
| `SMTP_PASS` | SMTP password or provider app password |
| `SMTP_FROM` | Optional sender address; defaults to `SMTP_USER` |

Keep SMTP credentials private and only in `.env`; do not commit or share them.

Make one random secret (run it again for each name):

```powershell
$b = New-Object byte[] 32; [Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($b); [Convert]::ToBase64String($b)
```

The payment lines (`PAYMENT_PROVIDER`, `MONIME_...`) and `GOOGLE_CLIENT_IDS` are only for real payments and Google sign in. Leave them empty for testing: the app then uses a fake payment provider and nothing real happens.

> If you also move the **old data**, the new `.env` must keep the **same** `NIN_ENCRYPTION_KEY`, `NIN_HASH_KEY` and `REFRESH_TOKEN_PEPPER` as the old one.

---

## Step 6: Create the database

Allow scripts for this window only:

```powershell
Set-ExecutionPolicy -Scope Process -ExecutionPolicy Bypass
```

Check PostgreSQL is running:

```powershell
Get-Service *postgres*
```
It should say `Running`. If it says `Stopped`, open PowerShell **as Administrator** and run `Start-Service postgresql-x64-17`.

Create the database:

```powershell
powershell -ExecutionPolicy Bypass -File scripts\setup-db.ps1
```

It asks for the `postgres` password, then asks you to choose a password for a new user called `agritrade`. At the end it prints a line starting with `DATABASE_URL=`.

Open `apps\web\.env` and paste that line in. Replace `<password>` with your `agritrade` password. If the password has special characters, change them: `@` becomes `%40`, `#` becomes `%23`.

Then build the tables and add starting data:

```powershell
cd apps\web
npm run db:migrate
npm run db:seed
cd ..\..
```

Check it worked:

```powershell
powershell -ExecutionPolicy Bypass -File scripts\verify-db.ps1
```
Last line should be: `OK: database matches the schema.`

---

## Step 7: Start the web server

```powershell
cd apps\web
npm run dev
```

Leave this window open. In your browser open http://localhost:3000/api/v1/health. It should say the database is reachable.

---

## Step 8: Create the first admin (once only)

Make sure `SEED_ADMIN_EMAIL` is set in `.env`. In a **new** PowerShell window:

```powershell
cd D:\agritrade\apps\web
npm run seed:super-admin
```

It prints a **one-time code**. It shows only once and lasts 2 days, so copy it now. Use it to set your password, then sign in at http://localhost:3000 (it opens the admin login).

(Change `D:\agritrade` to wherever you put the project.)

---

## Step 9: Start the mobile app

In another new PowerShell window:

```powershell
cd D:\agritrade\apps\mobile
npx expo start
```

Scan the QR code with the **Expo Go** app on your phone. The phone and the PC must be on the **same Wi-Fi**. Do not set `EXPO_PUBLIC_API_URL`.

---

## Everyday use (after setup)

Each time you want to work:

1. Make sure PostgreSQL is running (it starts by itself with Windows).
2. Window 1: `cd apps\web` then `npm run dev`
3. Window 2: `cd apps\mobile` then `npx expo start`

---

## Moving the old data (optional)

Only do this if you want the real data from the old PC.

**On the old PC:**
```powershell
powershell -ExecutionPolicy Bypass -File scripts\db-backup.ps1
```
Copy the new file from the `backups` folder, and the `apps\web\.storage` folder (uploaded photos), to the new PC.

**On the new PC:** do Steps 1 to 5 and the "create database" part of Step 6, but **skip** `db:migrate` and `db:seed`. Then:
```powershell
powershell -ExecutionPolicy Bypass -File scripts\db-restore.ps1 -DumpFile backups\THE-FILE-NAME.dump
powershell -ExecutionPolicy Bypass -File scripts\verify-db.ps1
```
Put the `.storage` folder inside `apps\web`.

---

## Problems

| Problem | Fix |
|---|---|
| "running scripts is disabled" | Use `powershell -ExecutionPolicy Bypass -File ...` exactly as written |
| PostgreSQL not running | Run PowerShell as Administrator: `Start-Service postgresql-x64-17` |
| `password authentication failed` | Wrong password in `DATABASE_URL`. Change special characters (`@` = `%40`) |
| `database "agritrade" does not exist` | Run `scripts\setup-db.ps1` again |
| `psql` not recognized | Add `C:\Program Files\PostgreSQL\17\bin` to PATH, open a new PowerShell |
| `npm ci` fails on `argon2` or `sharp` | In `apps\web` run `npm rebuild argon2 sharp`. If it still fails, try the latest LTS Node |
| Phone cannot reach the server | Same Wi-Fi. Web server must be running. Allow port 3000 on the **private** network in Windows Firewall. Then run `npx expo start -c` and scan again |
| Migration stopped halfway | Drop the empty database, run `scripts\setup-db.ps1` again, then `npm run db:migrate` |

To check your PC at any time:
```powershell
powershell -ExecutionPolicy Bypass -File scripts\doctor.ps1
```
It should end with `Doctor: all required items OK.`

---

## Setup is correct when

- `node -v` shows `v26.8.1`
- `scripts\verify-db.ps1` says `OK: database matches the schema.`
- http://localhost:3000/api/v1/health says the database is reachable
- The Expo Go app opens AgriTrade and loads the feed
- You can sign in at http://localhost:3000 (it opens the admin login)
