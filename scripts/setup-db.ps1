# Creates the AgriTrade role and an EMPTY database on a LOCAL PostgreSQL, and enables pg_trgm.
# It never drops or changes anything. It stops if the database already has tables.
# Run from the repo root:  powershell -ExecutionPolicy Bypass -File scripts\setup-db.ps1
# It writes NOTHING to disk. You put the printed DATABASE_URL line into apps\web\.env yourself.
param(
  [string]$DbName = "agritrade",
  [string]$DbUser = "agritrade",
  [string]$PgHost = "localhost",
  [int]$PgPort = 5432,
  [string]$AdminUser = "postgres",
  [switch]$AllowNonLocal   # explicit flag: needed for any host other than localhost
)
. "$PSScriptRoot\_common.ps1"

Assert-SafeName $DbName "Database name"
Assert-SafeName $DbUser "Role name"
if (-not (Test-LocalHost $PgHost) -and -not $AllowNonLocal) {
  throw "Refusing: host '$PgHost' is not local. Pass -AllowNonLocal only if you are sure."
}

Write-Host "Target: $PgHost`:$PgPort  database '$DbName'  role '$DbUser'"
$adminPw = Read-PlainPassword "Password of the PostgreSQL admin user '$AdminUser' (set when PostgreSQL was installed)"
$appPw   = Read-PlainPassword "Choose a password for the new role '$DbUser' (only used if the role does not exist yet)"
$admin = [pscustomobject]@{ Host = $PgHost; Port = $PgPort; User = $AdminUser; Password = $adminPw }

# 1. Role
$roleExists = (Invoke-Psql $admin "postgres" "SELECT 1 FROM pg_roles WHERE rolname = '$DbUser'") -join ""
if ($roleExists.Trim() -eq "1") { Write-Status "OK" "Role '$DbUser' already exists (password unchanged)" }
else {
  if (-not $appPw) { throw "Role password must not be empty." }
  # password goes through a psql variable (stdin), so quotes in it cannot break the SQL
  Invoke-Psql -info $admin -database "postgres" -sql "" -stdin "CREATE ROLE $DbUser LOGIN PASSWORD :'pw';" -extra @("-v", "pw=$appPw") | Out-Null
  Write-Status "OK" "Role '$DbUser' created"
}

# 2. Database
$dbExists = (Invoke-Psql $admin "postgres" "SELECT 1 FROM pg_database WHERE datname = '$DbName'") -join ""
if ($dbExists.Trim() -eq "1") { Write-Status "OK" "Database '$DbName' already exists" }
else {
  Invoke-Psql $admin "postgres" "CREATE DATABASE $DbName OWNER $DbUser ENCODING 'UTF8'" | Out-Null
  Write-Status "OK" "Database '$DbName' created"
}

# 3. Fail safely if it is not empty
$tables = [int](((Invoke-Psql $admin $DbName "SELECT count(*) FROM information_schema.tables WHERE table_schema NOT IN ('pg_catalog','information_schema')") -join "").Trim())
if ($tables -gt 0) {
  throw "Database '$DbName' already has $tables table(s). Nothing was changed. Use a new database name, or ask the project owner."
}

# 4. Extension (needs the admin user; pg_trgm is used for search)
Invoke-Psql $admin $DbName "CREATE EXTENSION IF NOT EXISTS pg_trgm" | Out-Null
Write-Status "OK" "Extension pg_trgm enabled"

Write-Host ""
Write-Host "Done. Put this line in apps\web\.env (use the role password; special characters must be URL-encoded):"
Write-Host "DATABASE_URL=postgresql://$DbUser`:<password>@$PgHost`:$PgPort/$DbName"
Write-Host "Next: cd apps\web ; npm run db:migrate ; npm run db:seed ; cd ..\.. ; scripts\verify-db.ps1"
