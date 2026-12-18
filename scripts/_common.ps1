# Shared helpers for the AgriTrade scripts. Dot-source it: . "$PSScriptRoot\_common.ps1"
# Nothing here prints passwords or full connection strings.
$ErrorActionPreference = "Stop"

$script:RepoRoot = Split-Path $PSScriptRoot -Parent
$script:WebDir   = Join-Path $RepoRoot "apps\web"
$script:EnvFile  = Join-Path $WebDir ".env"

function Find-PgTool([string]$name) {
  $cmd = Get-Command "$name.exe" -ErrorAction SilentlyContinue
  if ($cmd) { return $cmd.Source }
  $fallback = "C:\Program Files\PostgreSQL\17\bin\$name.exe"
  if (Test-Path $fallback) { return $fallback }
  throw "$name.exe not found. Install PostgreSQL 17 or add its bin folder to PATH (see README, Troubleshooting)."
}

# Reads KEY=value from apps\web\.env. Returns $null if the file or the key is missing.
function Get-EnvValue([string]$name) {
  if (-not (Test-Path $EnvFile)) { return $null }
  $line = Get-Content $EnvFile | Where-Object { $_ -match "^\s*$([regex]::Escape($name))=" } | Select-Object -First 1
  if (-not $line) { return $null }
  $v = ($line -replace "^\s*$([regex]::Escape($name))=", "").Trim().Trim('"').Trim("'")
  if ($v -eq "") { return $null }
  return $v
}

# Parses DATABASE_URL into host, port, user, password, database. Never print the result's Password.
function Get-DbInfo {
  # A DATABASE_URL set in this PowerShell session wins over .env (handy for a throwaway test database).
  $raw = if ($env:DATABASE_URL) { $env:DATABASE_URL } else { Get-EnvValue "DATABASE_URL" }
  if (-not $raw) { throw "DATABASE_URL is missing in apps\web\.env" }
  $u = [Uri]$raw
  $ui = $u.UserInfo.Split(':', 2)
  [pscustomobject]@{
    Host     = $u.Host
    Port     = $(if ($u.Port -gt 0) { $u.Port } else { 5432 })
    User     = [Uri]::UnescapeDataString($ui[0])
    Password = $(if ($ui.Count -gt 1) { [Uri]::UnescapeDataString($ui[1]) } else { "" })
    Database = $u.AbsolutePath.TrimStart('/')
  }
}

function Test-LocalHost([string]$h) { return @("localhost", "127.0.0.1", "::1") -contains $h }

# Runs psql and returns the output lines. Password goes only into this process' environment.
function Invoke-Psql($info, [string]$database, [string]$sql, [string]$stdin = $null, [string[]]$extra = @()) {
  $psql = Find-PgTool "psql"
  $env:PGPASSWORD = $info.Password
  try {
    $psqlArgs = @("-h", $info.Host, "-p", "$($info.Port)", "-U", $info.User, "-d", $database, "-v", "ON_ERROR_STOP=1", "-X", "-q", "-t", "-A") + $extra
    if ($stdin) { $out = $stdin | & $psql @psqlArgs }
    else        { $out = & $psql @psqlArgs -c $sql }
    if ($LASTEXITCODE -ne 0) { throw "psql failed (exit $LASTEXITCODE). Check the host, port, user and password." }
    return $out
  } finally { Remove-Item Env:PGPASSWORD -ErrorAction SilentlyContinue }
}

function Read-PlainPassword([string]$prompt) {
  $s = Read-Host $prompt -AsSecureString
  $b = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($s)
  try { return [Runtime.InteropServices.Marshal]::PtrToStringBSTR($b) }
  finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($b) }
}

function Assert-SafeName([string]$value, [string]$what) {
  if ($value -notmatch '^[a-z][a-z0-9_]{0,62}$') { throw "$what '$value' must be lowercase letters, digits and underscores only." }
}

function Write-Status([string]$state, [string]$text) {
  $color = switch ($state) { "OK" { "Green" } "MISSING" { "Red" } "PROBLEM" { "Red" } default { "Yellow" } }
  Write-Host ("[{0}] {1}" -f $state, $text) -ForegroundColor $color
}
