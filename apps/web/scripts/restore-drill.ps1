# Restore drill (B11): proves a backup can really be restored. Never touches the live database.
# Run from apps/web:   powershell -ExecutionPolicy Bypass -File scripts\restore-drill.ps1 [-Dump backups\agritrade-....dump]
# Steps: restore the newest dump into a scratch database, compare row counts of the key tables with the live database,
# check that the ledger still balances, then drop the scratch database.
param(
  [string]$Dump = "",
  [string]$EnvFile = ".env",
  [string]$OutDir = "backups",
  [string]$PgBin = "C:\Program Files\PostgreSQL\17\bin"
)
$ErrorActionPreference = "Stop"

$line = Get-Content $EnvFile | Where-Object { $_ -match '^DATABASE_URL=' } | Select-Object -First 1
$url = [Uri](($line -replace '^DATABASE_URL=', '').Trim().Trim('"'))
$ui = $url.UserInfo.Split(':', 2)
$user = [Uri]::UnescapeDataString($ui[0])
$env:PGPASSWORD = [Uri]::UnescapeDataString($ui[1])
$live = $url.AbsolutePath.TrimStart('/')
$scratch = "agritrade_restore_drill"
$hostArgs = @("-h", $url.Host, "-p", $url.Port, "-U", $user)

if (-not $Dump) {
  $newest = Get-ChildItem $OutDir -Filter "agritrade-*.dump" | Sort-Object LastWriteTime -Descending | Select-Object -First 1
  if (-not $newest) { throw "No dump found in $OutDir. Run scripts\backup-db.ps1 first." }
  $Dump = $newest.FullName
}
Write-Host "Restoring $Dump into scratch database $scratch ..."

& "$PgBin\psql.exe" @hostArgs -d postgres -v ON_ERROR_STOP=1 -c "DROP DATABASE IF EXISTS $scratch" | Out-Null
& "$PgBin\psql.exe" @hostArgs -d postgres -v ON_ERROR_STOP=1 -c "CREATE DATABASE $scratch" | Out-Null
& "$PgBin\pg_restore.exe" @hostArgs -d $scratch --no-owner --exit-on-error $Dump
if ($LASTEXITCODE -ne 0) { throw "pg_restore failed" }

$tables = "users", "profiles", "stores", "listings", "orders", "payments", "ledger_journals", "ledger_entries", "admin_audit_log", "market_prices"
$bad = 0
foreach ($t in $tables) {
  $a = (& "$PgBin\psql.exe" @hostArgs -d $live -At -c "SELECT count(*) FROM $t").Trim()
  $b = (& "$PgBin\psql.exe" @hostArgs -d $scratch -At -c "SELECT count(*) FROM $t").Trim()
  $same = if ($a -eq $b) { "same" } else { "DIFFERENT (the live database changed since the backup, or the restore is incomplete)" }
  Write-Host ("{0,-18} live {1,8}   restored {2,8}   {3}" -f $t, $a, $b, $same)
  if ($a -ne $b) { $bad++ }
}
# every journal must add up to zero, and the debits must equal the credits across the whole ledger
$unbalanced = (& "$PgBin\psql.exe" @hostArgs -d $scratch -At -c "SELECT count(*) FROM (SELECT journal_id FROM ledger_entries GROUP BY journal_id HAVING sum(amount_minor) <> 0) x").Trim()
Write-Host "Unbalanced journals in the restored copy: $unbalanced (must be 0)"
& "$PgBin\psql.exe" @hostArgs -d postgres -c "DROP DATABASE $scratch" | Out-Null
Remove-Item Env:PGPASSWORD
if ($unbalanced -ne "0") { throw "RESTORE DRILL FAILED: the ledger does not balance" }
if ($bad -gt 0) { Write-Host "Row counts differ for $bad table(s). This is normal if people used the app after the backup was taken." }
Write-Host "RESTORE DRILL PASSED: the backup restores and the ledger balances."
