# AgriTrade: How to Run the Project (Everyday Guide)

This guide is for **using** the project after setup is done. For first-time setup on a new PC, see `SETUP-NEW-PC.md`.

All commands are for **Windows PowerShell**. The project folder on this PC is:

```
C:\Users\hashi\Documents\GitHub\agritrade
```

---

## The big picture

AgriTrade has 3 parts. They must start in this order:

| # | Part | What it does | How it starts |
|---|---|---|---|
| 1 | **Database** (PostgreSQL 17) | Stores all the data | Starts by itself with Windows |
| 2 | **Web server** (`apps\web`) | Admin website + the API the app talks to + background jobs | `npm run dev` |
| 3 | **Mobile app** (`apps\mobile`) | The app buyers and vendors use | `npx expo start`, then open on your phone |
 
The phone app **cannot work** unless the web server is running. The web server **cannot work** unless the database is running.

---

## Quick start (every day)

**Window 1: web server**
```powershell
cd C:\Users\hashi\Documents\GitHub\agritrade\apps\web
npm run dev
```
Wait for `✓ Ready`. Leave this window open.

**Window 2: mobile app**
```powershell
cd C:\Users\hashi\Documents\GitHub\agritrade\apps\mobile
npx expo start
```
Scan the QR code with your phone (see Part 3).

To preview the mobile app in a browser on this PC instead, run `npx expo start --web` from `apps\mobile`. Keep the web server running too; local browser previews connect to its API on port 3000.

**Browser:** open http://localhost:3000/admin/login and sign in.

That is all you need for normal work. The rest of this guide explains each part.

---

## Part 1: The database

It starts by itself when Windows starts. To check it:

```powershell
Get-Service postgresql-x64-17
```

- `Running` = good.
- `Stopped` = open PowerShell **as Administrator** and run:
  ```powershell
  Start-Service postgresql-x64-17
  ```

To look at the data with a program, open **pgAdmin 4** (installed with PostgreSQL). The database is called `agritrade`.

---

## Part 2: The web server

```powershell
cd C:\Users\hashi\Documents\GitHub\agritrade\apps\web
npm run dev
```

When it is ready it shows:
```
- Local:    http://localhost:3000
- Network:  http://192.168.x.x:3000
✓ Ready
```

**Check it works:** open http://localhost:3000/api/v1/health. It should show `{"ok":true,"db":true}`.
If `db` is `false`, the database is not running (see Part 1).

### Pages you can open

| Page | Address |
|---|---|
| Admin sign in | http://localhost:3000/admin/login |
| Admin dashboard | http://localhost:3000/admin |
| Set a password with a one-time code | http://localhost:3000/admin/set-password |
| Health check | http://localhost:3000/api/v1/health |

### Things the server window does for you

- **Background jobs** run inside the server automatically (once a minute). You do not need to start anything else.
- **Email delivery:** by default, emails are not sent; password-reset and sign-up verification codes are printed in the server window. To send real email, configure SMTP in `apps\web\.env` (`MAILER=smtp`, `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, and `SMTP_PASS`), then restart the web server. `SMTP_FROM` is optional and defaults to `SMTP_USER`. Use credentials from your email provider; never put them in source code or share them in chat. Port 465 uses SSL automatically; port 587 uses STARTTLS.

### Stop the server

Click in the window and press **Ctrl + C**. Type `Y` if it asks.

---

## Part 3: The mobile app

The web server (Part 2) must already be running.

```powershell
cd C:\Users\hashi\Documents\GitHub\agritrade\apps\mobile
npx expo start
```

A QR code appears.

### On an iPhone
1. Install **Expo Go** from the App Store (one time only).
2. Open the normal **Camera** app and point it at the QR code.
3. Tap the link that appears. The app opens in Expo Go.

### On an Android phone
1. Install **Expo Go** from the Play Store (one time only).
2. Open Expo Go and tap **Scan QR code**.

### Important rules
- The phone and the PC must be on the **same Wi-Fi**.
- **Do not press `i`** in the Expo window. That tries to open the iPhone simulator, which only works on a Mac. On Windows it gives an "iOS not installed" style error. This is normal.
- Pressing `a` only works if an Android emulator (Android Studio) is installed. It is not needed: use a real phone.
- Do not set `EXPO_PUBLIC_API_URL`. The app finds the PC by itself from the QR code.

### Useful keys in the Expo window

| Key | What it does |
|---|---|
| `r` | Reload the app on the phone |
| `j` | Open the debugger |
| `m` | Open the menu on the phone |
| `?` | Show all keys |
| Ctrl + C | Stop Expo |

### If the phone cannot connect

Try these in order:
1. Check both are on the same Wi-Fi, and the web server is running.
2. Restart Expo with a clean cache:
   ```powershell
   npx expo start -c
   ```
3. Windows Firewall: allow **Node.js** on **Private** networks (Windows Security > Firewall > Allow an app). Make sure your Wi-Fi is set to **Private**, not Public.
4. Use tunnel mode (works even on a different network, a bit slower):
   ```powershell
   npx expo start --tunnel
   ```

---

## Part 4: Admin accounts

- Sign in at http://localhost:3000/admin/login with your admin **email and password**.
- The first super admin email is `SEED_ADMIN_EMAIL` in `apps\web\.env`.
- **Never write passwords in this file or any file in the project.** Files in the project go to GitHub. Keep passwords in a password manager.

### Forgot the admin password?

The admin sign-in page has no "forgot password" link, so ask for a code with this command (web server must be running; change the email if needed):

```powershell
Invoke-RestMethod -Method Post -Uri http://localhost:3000/api/v1/auth/forgot-password -ContentType 'application/json' -Body '{"email":"admin@agritrade.local"}'
```

The reset code is **printed in the server window** (Window 1), because emails are printed, not sent. It lasts a short time and works once. Enter it at http://localhost:3000/admin/set-password with your new password.

### Creating the first super admin again (only on an empty database)

```powershell
cd C:\Users\hashi\Documents\GitHub\agritrade\apps\web
npm run seed:super-admin
```
It prints a one-time code (shown once, lasts 2 days). Use it at http://localhost:3000/admin/set-password. If the account already exists, it changes nothing.

---

## Part 5: Developer commands (in `apps\web`)

Run these from `C:\Users\hashi\Documents\GitHub\agritrade\apps\web`.

| Command | What it does |
|---|---|
| `npm run dev` | Start the web server for development |
| `npm run typecheck` | Check the code for type errors |
| `npm run lint` | Check code style |
| `npm test` | Run the tests (uses the `agritrade_test` database) |
| `npm run build` then `npm start` | Run the fast "production" version |
| `npm run db:migrate` | Apply new database changes (after pulling new code) |
| `npm run db:seed` | Add the reference data (districts, crops). Safe to run twice |
| `npm run jobs` | Run due background jobs once by hand |

In `apps\mobile`:

| Command | What it does |
|---|---|
| `npx expo start` | Start the app server |
| `npx expo start -c` | Start with a clean cache |
| `npm run lint` | Check code style |

### Running the tests the first time

The test database `agritrade_test` exists but is empty. Build its tables once:
```powershell
cd C:\Users\hashi\Documents\GitHub\agritrade\apps\web
$env:DATABASE_URL = (Select-String -Path .env -Pattern '^DATABASE_URL_TEST=(.*)$').Matches[0].Groups[1].Value
npm run db:migrate
Remove-Item Env:DATABASE_URL
npm test
```

---

## Part 6: After you get new code

When you download new code from GitHub (`git pull`), run:

```powershell
cd C:\Users\hashi\Documents\GitHub\agritrade\apps\web
npm ci
npm run db:migrate
cd ..\mobile
npm ci
```

Then start everything again (Quick start). `npm ci` is only needed when `package-lock.json` changed, but it is always safe.

> Git is not installed on this PC yet. Get it from https://git-scm.com/download/win if you want to download updates or save changes to GitHub.

---

## Part 7: Backups

Make a backup of the database (do this often if you have real data):

```powershell
cd C:\Users\hashi\Documents\GitHub\agritrade
powershell -ExecutionPolicy Bypass -File scripts\db-backup.ps1
```

The file is saved in the `backups` folder. Also copy `apps\web\.storage` (uploaded photos) and keep `apps\web\.env` safe. Never put backups or `.env` on GitHub.

---

## Problems

| Problem | Fix |
|---|---|
| Health page shows `"db":false` | Database stopped. Run `Start-Service postgresql-x64-17` as Administrator |
| `Port 3000 is in use` | The server is already running in another window. Use that one, or close it with Ctrl + C |
| Admin page does not load | Is Window 1 still open and showing `Ready`? |
| "iOS not installed" / simulator error | Normal on Windows. Use Expo Go on a real iPhone (Part 3) |
| Phone shows "network request failed" | Web server not running, or phone on different Wi-Fi, or firewall (Part 3) |
| App shows old screens | Press `r` in the Expo window, or `npx expo start -c` |
| Did not get an email code | Emails are printed in the server window (Window 1) |
| `DATABASE_URL` missing | `apps\web\.env` must exist (with the dot at the start) |
| "running scripts is disabled" | Use `powershell -ExecutionPolicy Bypass -File ...` as written |
| Anything else | Run `powershell -ExecutionPolicy Bypass -File scripts\doctor.ps1` from the project folder |

---

## Checklist: everything is running when

- [ ] `Get-Service postgresql-x64-17` shows `Running`
- [ ] http://localhost:3000/api/v1/health shows `"ok":true,"db":true`
- [ ] You can sign in at http://localhost:3000/admin/login
- [ ] Expo Go on your phone opens AgriTrade and loads the feed
