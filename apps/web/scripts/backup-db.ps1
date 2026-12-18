# Backup the AgriTrade database and the photo folder (B11).
# Run from apps/web:   powershell -ExecutionPolicy Bypass -File scripts\backup-db.ps1
# Schedule it every night with Windows Task Scheduler (see agritrade-context/context/content/platform/deployment.md).
# Output: backups\agritrade-YYYYMMDD-HHmm.dump (PostgreSQL custom format) and backups\photos-YYYYMMDD-HHmm.zip
# The newest 14 backups are kept. COPY THE backups FOLDER TO ANOTHER DISK OR ANOTHER PLACE: a backup on the same disk is not a backup.
param(
  [string]$EnvFile = ".env",
  [string]$OutDir = "backups",
  [int]$Keep = 14,
  [string]$PgBin = "C:\Program Files\PostgreSQL\17\bin"
)
$ErrorActionPreference = "Stop"

function Read-DatabaseUrl([string]$file) {
  $line = Get-Content $file | Where-Object { $_ -match '^DATABASE_URL=' } | Select-Object -First 1
  if (-not $line) { throw "DATABASE_URL not found in $file" }
  return ($line -replace '^DATABASE_URL=', '').Trim().Trim('"')
}

$url = [Uri](Read-DatabaseUrl $EnvFile)
$userInfo = $url.UserInfo.Split(':', 2)
$env:PGPASSWORD = [Uri]::UnescapeDataString($userInfo[1])   # kept only for this process
$dbName = $url.AbsolutePath.TrimStart('/')
$stamp = Get-Date -Format "yyyyMMdd-HHmm"
New-Item -ItemType Directory -Force $OutDir | Out-Null

$dump = Join-Path $OutDir "agritrade-$stamp.dump"
& "$PgBin\pg_dump.exe" -h $url.Host -p $url.Port -U ([Uri]::UnescapeDataString($userInfo[0])) -d $dbName -Fc -f $dump
if ($LASTEXITCODE -ne 0) { throw "pg_dump failed" }
Write-Host "Database saved: $dump ($([math]::Round((Get-Item $dump).Length / 1MB, 2)) MB)"

$photos = if ($env:STORAGE_DIR) { $env:STORAGE_DIR } else { ".storage" }
if (Test-Path $photos) {
  $zip = Join-Path $OutDir "photos-$stamp.zip"
  Compress-Archive -Path (Join-Path $photos "*") -DestinationPath $zip -Force
  Write-Host "Photos saved:   $zip"
} else {
  Write-Host "No photo folder found at $photos (skipped)"
}

# keep the newest $Keep of each kind
foreach ($pattern in "agritrade-*.dump", "photos-*.zip") {
  Get-ChildItem $OutDir -Filter $pattern | Sort-Object LastWriteTime -Descending | Select-Object -Skip $Keep | Remove-Item -Force
}
Remove-Item Env:PGPASSWORD
Write-Host "Done."
