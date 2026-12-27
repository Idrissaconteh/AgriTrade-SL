# Checks that this PC is ready to run AgriTrade. Read-only. Prints OK / MISSING per item. Never prints values.
# Run from the repo root:  powershell -ExecutionPolicy Bypass -File scripts\doctor.ps1
. "$PSScriptRoot\_common.ps1"
$problems = 0
function Check([bool]$ok, [string]$text) {
  if ($ok) { Write-Status "OK" $text } else { Write-Status "MISSING" $text; $script:problems++ }
}

# --- Tools ---
$wantNode = (Get-Content (Join-Path $RepoRoot ".nvmrc") -ErrorAction SilentlyContinue | Select-Object -First 1)
$node = Get-Command node -ErrorAction SilentlyContinue
Check ($null -ne $node) "Node.js installed"
if ($node) {
  $have = (node -v).TrimStart('v')
  if ($wantNode -and $have -ne $wantNode.Trim()) { Write-Status "WARN" "Node is $have, project was built with $($wantNode.Trim()) (see README if install fails)" }
  else { Write-Status "OK" "Node version $have" }
}
Check ($null -ne (Get-Command npm -ErrorAction SilentlyContinue)) "npm installed"
Check ($null -ne (Get-Command git -ErrorAction SilentlyContinue)) "Git installed"
$psqlOk = $true
try { $null = Find-PgTool "psql" } catch { $psqlOk = $false }
Check $psqlOk "psql found (PostgreSQL 17 client)"
$svc = Get-Service -Name "postgresql-x64-17" -ErrorAction SilentlyContinue
Check ($null -ne $svc -and $svc.Status -eq "Running") "PostgreSQL service postgresql-x64-17 running"

# --- Packages ---
Check (Test-Path (Join-Path $WebDir "node_modules")) "apps\web packages installed (npm ci)"
Check (Test-Path (Join-Path $RepoRoot "apps\mobile\node_modules")) "apps\mobile packages installed (npm ci)"

# --- Ports ---
foreach ($p in 3000, 8081) {
  $busy = Get-NetTCPConnection -State Listen -LocalPort $p -ErrorAction SilentlyContinue
  if ($busy) { Write-Status "WARN" "Port $p is in use (stop the other program, or it is AgriTrade already running)" }
  else { Write-Status "OK" "Port $p is free" }
}
$pg = Get-NetTCPConnection -State Listen -LocalPort 5432 -ErrorAction SilentlyContinue
$pgReachable = $null -ne $pg
if (-not $pgReachable) {
  try { $pgReachable = Test-NetConnection -ComputerName "localhost" -Port 5432 -InformationLevel Quiet -WarningAction SilentlyContinue } catch { $pgReachable = $false }
}
Check $pgReachable "PostgreSQL is reachable on port 5432"

# --- .env ---
Check (Test-Path $EnvFile) "apps\web\.env exists (copy from .env.example)"
if (Test-Path $EnvFile) {
  $required = "DATABASE_URL", "SESSION_SECRET", "STUDY_SALT", "APP_URL", "ACCESS_TOKEN_SECRET", "REFRESH_TOKEN_PEPPER", "NIN_ENCRYPTION_KEY", "NIN_HASH_KEY", "CRON_SECRET"
  foreach ($n in $required) { Check ($null -ne (Get-EnvValue $n)) "$n is set" }
  $optional = "DATABASE_URL_TEST", "SEED_ADMIN_EMAIL", "PAYMENT_PROVIDER", "MONIME_SPACE_ID", "MONIME_CHECKOUT_TOKEN", "MONIME_PAYOUT_TOKEN", "STORAGE_DIR", "INTERNAL_JOBS", "MAILER"
  foreach ($n in $optional) {
    if ($null -eq (Get-EnvValue $n)) { Write-Status "WARN" "$n not set (optional; needed only for tests, admin seed, payments or custom setup)" }
    else { Write-Status "OK" "$n is set" }
  }
}

Write-Host ""
if ($problems -eq 0) { Write-Host "Doctor: all required items OK." -ForegroundColor Green; exit 0 }
Write-Host "Doctor: $problems required item(s) MISSING." -ForegroundColor Red; exit 1
