# Creates a zip of the project to move to another PC. It NEVER includes .env files.
# Excluded: node_modules, .next, .expo, dist, build, out, coverage, backups, .storage (photos), *.tsbuildinfo, *.zip, .env*
# (.env.example IS included.) .git folders are excluded unless you answer yes / pass -IncludeGit.
# Run from the repo root:  powershell -ExecutionPolicy Bypass -File scripts\pack-for-transfer.ps1
param(
  [string]$OutFile = "",
  [switch]$IncludeGit
)
. "$PSScriptRoot\_common.ps1"
Add-Type -AssemblyName System.IO.Compression
Add-Type -AssemblyName System.IO.Compression.FileSystem

if (-not $PSBoundParameters.ContainsKey("IncludeGit")) {
  $a = Read-Host "Include the .git folders (full history)? [y/N]"
  $IncludeGit = ($a -match '^(y|yes)$')
}
$stamp = Get-Date -Format "yyyyMMdd-HHmm"
if (-not $OutFile) { $OutFile = Join-Path (Split-Path $RepoRoot -Parent) "agritrade-transfer-$stamp.zip" }
if (Test-Path $OutFile) { throw "$OutFile already exists. Choose another -OutFile." }

$skipDirs = @("node_modules", ".next", ".expo", "dist", "build", "out", "coverage", "backups", ".storage", ".vercel")
if (-not $IncludeGit) { $skipDirs += ".git" }

function Test-Excluded([string]$rel) {
  $parts = $rel -split '[\\/]'
  foreach ($p in $parts[0..([Math]::Max(0, $parts.Length - 2))]) { if ($skipDirs -contains $p) { return $true } }
  $leaf = $parts[-1]
  if ($leaf -like ".env*" -and $leaf -ne ".env.example") { return $true }
  if ($leaf -like "*.tsbuildinfo" -or $leaf -like "*.zip" -or $leaf -like "*.dump") { return $true }
  return $false
}

$root = (Resolve-Path $RepoRoot).Path.TrimEnd('\')
$zip = [IO.Compression.ZipFile]::Open($OutFile, "Create")
$count = 0
try {
  Get-ChildItem -LiteralPath $root -Recurse -File -Force -ErrorAction SilentlyContinue | ForEach-Object {
    $rel = $_.FullName.Substring($root.Length + 1)
    if (Test-Excluded $rel) { return }
    [void][IO.Compression.ZipFileExtensions]::CreateEntryFromFile($zip, $_.FullName, ("agritrade/" + ($rel -replace '\\', '/')), "Optimal")
    $count++
  }
} finally { $zip.Dispose() }

# Safety check: the zip must contain no .env file
$z = [IO.Compression.ZipFile]::OpenRead($OutFile)
try {
  $bad = $z.Entries | Where-Object { $_.Name -like ".env*" -and $_.Name -ne ".env.example" }
  if ($bad) { $z.Dispose(); Remove-Item $OutFile; throw "A .env file ended up in the zip. Zip deleted." }
  Write-Host "Top-level contents:"
  $z.Entries | ForEach-Object { ($_.FullName -split '/')[1] } | Where-Object { $_ } | Sort-Object -Unique | ForEach-Object { Write-Host "  $_" }
} finally { $z.Dispose() }

Write-Host ""
Write-Host "Files: $count   Zip: $OutFile   Size: $([math]::Round((Get-Item $OutFile).Length / 1MB, 2)) MB"
Write-Host "No .env inside. Send the .env values separately and safely (see README)."
