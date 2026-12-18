# Checks that the database matches the schema after migrations. READ-ONLY (SELECT only).
# Run from the repo root:  powershell -ExecutionPolicy Bypass -File scripts\verify-db.ps1
# Uses DATABASE_URL from apps\web\.env (or from this session's $env:DATABASE_URL if set).
# Prints OK or the list of problems. Exit code 0 = OK, 1 = problems.
. "$PSScriptRoot\_common.ps1"

$info = Get-DbInfo
Write-Host "Checking $($info.Host):$($info.Port)  database '$($info.Database)'"
$problems = New-Object System.Collections.Generic.List[string]
function Q([string]$sql) { return ((Invoke-Psql $info $info.Database $sql) -join "`n").Trim() }

# 1. Tables: every table in the newest Drizzle snapshot must exist
$journal = Get-Content (Join-Path $WebDir "drizzle\meta\_journal.json") -Raw | ConvertFrom-Json
$last = $journal.entries[-1]
$snapFile = Join-Path $WebDir ("drizzle\meta\{0}_snapshot.json" -f $last.tag.Substring(0, 4))
$snap = Get-Content $snapFile -Raw | ConvertFrom-Json
$expected = @($snap.tables.PSObject.Properties | ForEach-Object { $_.Value.name })
$have = @((Q "SELECT table_name FROM information_schema.tables WHERE table_schema='public' AND table_type='BASE TABLE'") -split "`n" | Where-Object { $_ })
foreach ($t in $expected) { if ($have -notcontains $t) { $problems.Add("Missing table: $t") } }
foreach ($t in $have)     { if ($expected -notcontains $t) { $problems.Add("Extra table not in schema: $t") } }

# 2. Columns: every column of every expected table must exist
$cols = @((Q "SELECT table_name || '.' || column_name FROM information_schema.columns WHERE table_schema='public'") -split "`n" | Where-Object { $_ })
foreach ($tp in $snap.tables.PSObject.Properties) {
  foreach ($c in $tp.Value.columns.PSObject.Properties) {
    $key = "$($tp.Value.name).$($c.Value.name)"
    if ($cols -notcontains $key) { $problems.Add("Missing column: $key") }
  }
}

# 3. Migrations applied
$applied = [int](Q "SELECT count(*) FROM drizzle.__drizzle_migrations")
if ($applied -ne $journal.entries.Count) { $problems.Add("Migrations applied: $applied, expected $($journal.entries.Count)") }

# 4. Extensions
if ((Q "SELECT count(*) FROM pg_extension WHERE extname='pg_trgm'") -ne "1") { $problems.Add("Extension pg_trgm is not enabled") }

# 5. Append-only triggers (audit log and ledger)
foreach ($trg in "admin_audit_log_no_change", "ledger_journals_no_change", "ledger_entries_no_change") {
  if ((Q "SELECT count(*) FROM pg_trigger WHERE tgname='$trg' AND NOT tgisinternal") -ne "1") { $problems.Add("Missing trigger: $trg") }
}
# Grants: this project defines no custom roles or grants yet, so there is nothing more to check (see README).

# 6. Seed data (reference data only)
foreach ($t in "locations", "units", "crop_categories", "crops", "app_settings") {
  if ($have -contains $t -and [int](Q "SELECT count(*) FROM $t") -eq 0) { $problems.Add("Table '$t' is empty. Run: npm run db:seed (in apps\web)") }
}

Write-Host "Tables expected $($expected.Count), found $($have.Count). Migrations applied: $applied of $($journal.entries.Count)."
if ($problems.Count -eq 0) { Write-Host "OK: database matches the schema." -ForegroundColor Green; exit 0 }
Write-Host "PROBLEMS:" -ForegroundColor Red
$problems | ForEach-Object { Write-Host " - $_" -ForegroundColor Red }
exit 1
