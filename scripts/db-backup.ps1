# OPTIONAL data move, step 1 (old PC): saves the database to one file with pg_dump.
# Only reads the database. Run from the repo root:  powershell -ExecutionPolicy Bypass -File scripts\db-backup.ps1
# Uses DATABASE_URL from apps\web\.env. The file goes to backups\ (never commit or zip it by accident).
param([string]$OutDir = "backups")
. "$PSScriptRoot\_common.ps1"

$info = Get-DbInfo
$stamp = Get-Date -Format "yyyyMMdd-HHmm"
$dir = Join-Path $RepoRoot $OutDir
New-Item -ItemType Directory -Force $dir | Out-Null
$file = Join-Path $dir "$($info.Database)-$stamp.dump"

$env:PGPASSWORD = $info.Password
try {
  & (Find-PgTool "pg_dump") -h $info.Host -p $info.Port -U $info.User -d $info.Database -Fc -f $file
  if ($LASTEXITCODE -ne 0) { throw "pg_dump failed" }
} finally { Remove-Item Env:PGPASSWORD -ErrorAction SilentlyContinue }

Write-Host "Saved: $file ($([math]::Round((Get-Item $file).Length / 1MB, 2)) MB)"
Write-Host "Photos live in apps\web\.storage (or STORAGE_DIR). Copy that folder too if you want the uploaded pictures."
