# OPTIONAL data move, step 2 (new PC): restores a .dump file into an EMPTY local database.
# Do NOT run migrations or the seed first: the dump already contains the tables and the data.
# Run from the repo root:
#   powershell -ExecutionPolicy Bypass -File scripts\db-restore.ps1 -DumpFile backups\agritrade-20261026-1200.dump
# Uses DATABASE_URL from apps\web\.env. It stops if the database has any table, or if the host is not local.
param(
  [Parameter(Mandatory = $true)][string]$DumpFile,
  [switch]$AllowNonLocal
)
. "$PSScriptRoot\_common.ps1"

if (-not (Test-Path $DumpFile)) { throw "Dump file not found: $DumpFile" }
$info = Get-DbInfo
if (-not (Test-LocalHost $info.Host) -and -not $AllowNonLocal) { throw "Refusing: host '$($info.Host)' is not local. Pass -AllowNonLocal only if you are sure." }

$tables = [int](((Invoke-Psql $info $info.Database "SELECT count(*) FROM information_schema.tables WHERE table_schema NOT IN ('pg_catalog','information_schema')") -join "").Trim())
if ($tables -gt 0) { throw "Database '$($info.Database)' already has $tables table(s). Restore only works into an empty database. Nothing was changed." }

Write-Host "Restoring into database '$($info.Database)' on $($info.Host):$($info.Port) ..."
$env:PGPASSWORD = $info.Password
try {
  & (Find-PgTool "pg_restore") -h $info.Host -p $info.Port -U $info.User -d $info.Database --no-owner --exit-on-error $DumpFile
  if ($LASTEXITCODE -ne 0) { throw "pg_restore failed. The database may be half-filled: drop and recreate it, then try again." }
} finally { Remove-Item Env:PGPASSWORD -ErrorAction SilentlyContinue }

Write-Host "Restore finished. Now run: scripts\verify-db.ps1"
