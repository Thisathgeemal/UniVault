<#
.SYNOPSIS
  Sprint 2 evidence: revoke and reissue in the issuer portal reach the holder's wallet (Decisions 034 and 036).

.DESCRIPTION
  Self-contained: creates its OWN throwaway folder with a fresh embedded database, fresh issuer keys and a random
  passphrase and staff password (never printed), starts the real backend and the real issuer portal, clicks in the portal
  with a headless Chromium (Playwright) and plays the holder's wallet with generated test keys
  (s2-portal-notifications.mjs, wallet-client.mjs). It never touches backend/.data, backend/keys or backend/.env.
  Labelled sections:

    PORTAL REVOKE -> EVENT
    PORTAL REISSUE -> EVENT
    STAFF RESPONSE HAS NO PRESENCE INFO (response bodies printed)
    STAFF COUNTERS ARE INDEPENDENT OF WALLET PRESENCE (administrators only)
    SERVER LOG TOTALS (debug, no ids)
    PUBLISHER FAILURE (the action still succeeds; a pull shows revoked)
    LEAK CHECK

  For PUBLISHER FAILURE the backend is started again on the same database with a publisher that always throws
  (s2-failing-publisher-server.mjs: the real application, only the publisher is replaced).

  Codes, tokens, proofs and SD-JWTs are never printed. The response bodies hold the name of a synthetic person.

  Works in Windows PowerShell 5.1 and PowerShell 7. Needs Node.js 22 or later, `npm install` done in backend/,
  crypto-core/ and issuer-portal/, `npm run build:deps` in issuer-portal/, crypto-core built (npm run typecheck in
  backend/) and Chromium (npx playwright install chromium in issuer-portal/).

.PARAMETER Port
  Port for the throwaway backend. Default 4213.

.PARAMETER PortalPort
  Port for the throwaway portal. Default 5190.

.PARAMETER KeepFiles
  Keep the throwaway folder (it holds the test secrets) instead of deleting it at the end.

.EXAMPLE
  powershell -ExecutionPolicy Bypass -File scripts/evidence/s2-portal-notifications.ps1
#>
[CmdletBinding()]
param(
  [int]$Port = 4213,
  [int]$PortalPort = 5190,
  [switch]$KeepFiles
)

$ErrorActionPreference = 'Stop'
$RepoRoot = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
$BackendDir = Join-Path $RepoRoot 'backend'
$PortalDir = Join-Path $RepoRoot 'issuer-portal'
$PortalOrigin = "http://localhost:$PortalPort"
$Origin = "http://localhost:$Port"
$script:Unexpected = 0
$script:Logs = @()

function New-RandomSecret([int]$Bytes = 24) {
  $buffer = New-Object byte[] $Bytes
  [Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($buffer)
  ([Convert]::ToBase64String($buffer) -replace '[+/=]', 'x')
}
$Work = Join-Path ([IO.Path]::GetTempPath()) ("univault-portal-evidence-" + (Get-Random -Minimum 100000 -Maximum 999999))
$KeysDir = Join-Path $Work 'keys'
$DbDir = Join-Path $Work 'db'
$SecretsFile = Join-Path $Work 'secrets.txt'
New-Item -ItemType Directory -Force $Work, $KeysDir | Out-Null
$Passphrase = New-RandomSecret
$StaffPassword = New-RandomSecret 18

# ---------------------------------------------------------------------------
# Output helpers
# ---------------------------------------------------------------------------
function Write-Section([string]$Title) {
  Write-Host ''
  Write-Host ('=' * 78) -ForegroundColor Cyan
  Write-Host "  $Title" -ForegroundColor Cyan
  Write-Host ('=' * 78) -ForegroundColor Cyan
}
function Write-Field([string]$Name, $Value) {
  if ($null -eq $Value -or "$Value" -eq '') { $Value = '(none)' }
  Write-Host ('  {0,-28} {1}' -f $Name, $Value)
}
function Write-Request([string]$Text) { Write-Host "  > $Text" -ForegroundColor DarkGray }
function Write-Check([bool]$Ok, [string]$What) {
  if ($Ok) { Write-Host "  [OK] $What" -ForegroundColor Green }
  else { $script:Unexpected++; Write-Host "  [UNEXPECTED] $What" -ForegroundColor Red }
}
function Stop-WithMessage([string]$Message) {
  Write-Host ''
  Write-Host "  STOPPED: $Message" -ForegroundColor Red
  Stop-Backend
  Stop-Portal
  exit 1
}

# ---------------------------------------------------------------------------
# Process helpers (Start-Process with files: no PowerShell stderr quirks on 5.1)
# ---------------------------------------------------------------------------
function Set-BackendEnv([hashtable]$Overrides) {
  $base = @{
    DOTENV_CONFIG_PATH          = (Join-Path $Work 'does-not-exist.env') # never read backend/.env
    NODE_ENV                    = 'test'
    LOG_LEVEL                   = 'debug'
    PORT                        = "$Port"
    DATABASE_URL                = 'pglite://' + ($DbDir -replace '\\', '/')
    ISSUER_KEYS_DIR             = $KeysDir
    ISSUER_KEY_PASSPHRASE       = $Passphrase
    ISSUER_KEY_SOURCE           = 'file'
    ISSUER_KEYS_BUNDLE          = $null
    ISSUER_KEYS_STRICT_STARTUP  = $null
    JWT_SECRET                  = (New-RandomSecret 40)
    SEED_STAFF_PASSWORD         = $StaffPassword
    DEV_SIMULATE_REDEMPTION     = 'false'
    CREDENTIAL_OFFER_TTL_SECONDS = '300'
    PUBLIC_BASE_URL             = $Origin
    CORS_ORIGINS                = $PortalOrigin
    LOGIN_RATE_LIMIT_MAX        = '100'
    VITE_API_BASE_URL           = "$Origin/api/v1"
    UNIVAULT_EVIDENCE_PORTAL    = $PortalOrigin
    UNIVAULT_EVIDENCE_ORIGIN    = $Origin
    UNIVAULT_EVIDENCE_SEED      = (Join-Path $BackendDir 'seed-data\employees.json')
    UNIVAULT_EVIDENCE_SECRETS   = $SecretsFile
  }
  foreach ($k in $Overrides.Keys) { $base[$k] = $Overrides[$k] }
  foreach ($k in $base.Keys) {
    if ($null -eq $base[$k]) { Remove-Item "Env:$k" -ErrorAction SilentlyContinue }
    else { Set-Item "Env:$k" $base[$k] }
  }
}

# Start-Process does not quote arguments in Windows PowerShell 5.1: paths with spaces would split
function ConvertTo-ArgList([string[]]$Items) {
  $Items | ForEach-Object { if ($_ -match '\s') { '"' + $_ + '"' } else { $_ } }
}

$script:RunCount = 0
function Invoke-Node([string[]]$NodeArgs, [hashtable]$Env = @{}) {
  Set-BackendEnv $Env
  $script:RunCount++
  $out = Join-Path $Work "run-$($script:RunCount).out"
  $err = Join-Path $Work "run-$($script:RunCount).err"
  $p = Start-Process -FilePath 'node' -ArgumentList (ConvertTo-ArgList (@('--import', 'tsx') + $NodeArgs)) -WorkingDirectory $BackendDir `
    -RedirectStandardOutput $out -RedirectStandardError $err -NoNewWindow -PassThru -Wait
  $text = ((Get-Content $out -Raw -Encoding UTF8 -ErrorAction SilentlyContinue) +
    (Get-Content $err -Raw -Encoding UTF8 -ErrorAction SilentlyContinue))
  [pscustomobject]@{ ExitCode = $p.ExitCode; Text = "$text" }
}

$script:Server = $null
function Start-Backend([string]$Entry = 'src/server.ts') {
  Set-BackendEnv @{}
  $script:RunCount++
  $script:ServerOut = Join-Path $Work "server-$($script:RunCount).out"
  $script:ServerErr = Join-Path $Work "server-$($script:RunCount).err"
  $script:Server = Start-Process -FilePath 'node' -ArgumentList (ConvertTo-ArgList @('--import', 'tsx', $Entry)) `
    -WorkingDirectory $BackendDir -RedirectStandardOutput $script:ServerOut -RedirectStandardError $script:ServerErr `
    -NoNewWindow -PassThru
  # Windows PowerShell 5.1 only reports ExitCode if the handle is read while the process runs
  $null = $script:Server.Handle
}
function Get-ServerLog {
  ((Get-Content $script:ServerOut -Raw -Encoding UTF8 -ErrorAction SilentlyContinue) +
    (Get-Content $script:ServerErr -Raw -Encoding UTF8 -ErrorAction SilentlyContinue))
}
# Waits until the server listens (returns $true) or exits (returns $false)
function Wait-Backend([int]$TimeoutSeconds = 90) {
  $deadline = (Get-Date).AddSeconds($TimeoutSeconds)
  while ((Get-Date) -lt $deadline) {
    if ((Get-ServerLog) -match 'UniVault backend listening') { return $true }
    if ($script:Server.HasExited) { return $false }
    Start-Sleep -Milliseconds 300
  }
  Stop-WithMessage 'the backend neither started nor exited in time'
}
$script:Portal = $null
function Start-Portal {
  Set-BackendEnv @{}
  $script:Portal = Start-Process -FilePath 'node' `
    -ArgumentList @('node_modules/vite/bin/vite.js', '--port', "$PortalPort", '--strictPort') -WorkingDirectory $PortalDir `
    -RedirectStandardOutput (Join-Path $Work 'portal.out') -RedirectStandardError (Join-Path $Work 'portal.err') -NoNewWindow -PassThru
  $null = $script:Portal.Handle
  $deadline = (Get-Date).AddSeconds(60)
  while ((Get-Date) -lt $deadline) {
    try { Invoke-WebRequest $PortalOrigin -UseBasicParsing -TimeoutSec 5 | Out-Null; return } catch { Start-Sleep -Milliseconds 300 }
    if ($script:Portal.HasExited) { break }
  }
  Stop-WithMessage 'the portal did not start (npm install and npm run build:deps in issuer-portal/?)'
}
function Stop-Portal {
  if ($script:Portal -and -not $script:Portal.HasExited) { Stop-Process -Id $script:Portal.Id -Force -ErrorAction SilentlyContinue }
  $script:Portal = $null
}
# The staff's and the wallet's part; it prints its own sections
function Invoke-Flow([string]$Part) {
  Set-BackendEnv @{}
  $p = Start-Process -FilePath 'node' -WorkingDirectory $BackendDir -NoNewWindow -PassThru -Wait `
    -ArgumentList (ConvertTo-ArgList @((Join-Path $PSScriptRoot 's2-portal-notifications.mjs'), $Part))
  if ($p.ExitCode -ne 0) { $script:Unexpected++ }
}
function Stop-Backend {
  if ($script:Server) {
    if (-not $script:Server.HasExited) { Stop-Process -Id $script:Server.Id -Force -ErrorAction SilentlyContinue }
    $script:Server.WaitForExit(10000) | Out-Null
    $script:Logs += Get-ServerLog
    $script:Server = $null
  }
}

try {
Write-Section 'SETUP (throwaway folder, database, keys and passphrase; backend and portal)'
Write-Field 'throwaway folder' $Work
foreach ($cmd in @('migrate', 'seed', 'keys')) {
  $r = Invoke-Node @('src/db/cli.ts', $cmd)
  if ($r.ExitCode -ne 0) { Stop-WithMessage "db:$cmd failed (exit $($r.ExitCode))" }
}
Start-Backend
if (-not (Wait-Backend)) { Stop-WithMessage 'the backend exited during start-up' }
Start-Portal
Write-Field 'backend' $Origin
Write-Field 'issuer portal' $PortalOrigin
Invoke-Flow 'portal'
Write-Section 'SERVER LOG TOTALS (debug, no ids)'
Write-Request 'deliveries and connections: for the operator of the server only, written every 30 s when they changed'
$deadline = (Get-Date).AddSeconds(40)
$totals = @()
while ((Get-Date) -lt $deadline) {
  $totals = @((Get-ServerLog) -split "`n" | Where-Object { $_ -match 'Status channel totals' })
  if ($totals.Count -gt 0 -and $totals[-1] -match '"deliveriesAttempted":2') { break }
  Start-Sleep -Milliseconds 500
}
$totals | ForEach-Object { Write-Field 'server log (debug)' $_.Trim() }
Write-Check ($totals.Count -gt 0 -and $totals[-1] -match '"level":20' -and $totals[-1] -match '"deliveriesAttempted":2,"deliveryFailures":0') 'the two deliveries of this run, at debug'
Write-Check (-not (($totals -join ' ') -match '[0-9a-f]{8}-[0-9a-f]{4}-|issuerId|employer-a')) 'no id of a credential, connection or issuer'
Stop-Backend

Start-Backend '../scripts/evidence/s2-failing-publisher-server.mjs'
if (-not (Wait-Backend)) { Stop-WithMessage 'the backend with the failing publisher exited during start-up' }
Invoke-Flow 'failure'
Stop-Backend
$failLog = @($script:Logs[-1] -split "`n" | Where-Object { $_ -match 'Status event not published' })
$failLog | ForEach-Object { Write-Field 'server log (warn)' $_.Trim() }
Write-Check ($failLog.Count -eq 1 -and $failLog[0] -match '"level":40' -and $failLog[0] -match '"route":"POST /api/v1/credentials/:credentialId/revoke"' -and $failLog[0] -match '"errorName":"BrokerDownError"') 'logged once, at warn, with the route template and the error class'
Write-Check ($failLog.Count -eq 1 -and -not ($failLog[0] -match '[0-9a-f]{8}-[0-9a-f]{4}-')) 'no credential id in that line'

Write-Section 'LEAK CHECK (both server logs, level debug)'
$serverText = $script:Logs -join "`n"
$secrets = @()
if (Test-Path $SecretsFile) { $secrets = @(Get-Content $SecretsFile -Encoding UTF8 | Where-Object { $_ }) }
$found = @($secrets | Where-Object { $serverText.Contains($_) }).Count
$eventLines = @($serverText -split "`n" | Where-Object { $_ -match '"component":"status-events"' })
$loud = @($eventLines | Where-Object { $_ -match '"level":(30|40|50)' -and $_ -match '[0-9a-f]{8}-[0-9a-f]{4}-' }).Count
Write-Field 'secrets searched for' $secrets.Count
Write-Field 'status event log lines' $eventLines.Count
Write-Check ($secrets.Count -ge 20 -and $found -eq 0) 'no code, token, nonce, proof or SD-JWT in the log'
Write-Check ($eventLines.Count -ge 8 -and $loud -eq 0) 'the channel names credentials at debug level only'
Write-Check (-not $serverText.Contains($Passphrase) -and -not $serverText.Contains($StaffPassword)) 'no passphrase or password in the log'
} finally {
  Stop-Backend
  Stop-Portal
  if (-not $KeepFiles) { Remove-Item -Recurse -Force $Work -ErrorAction SilentlyContinue }
}

Write-Host ''
if ($script:Unexpected -eq 0) {
  Write-Host '  All sections returned the expected results.' -ForegroundColor Green
  exit 0
}
Write-Host "  $($script:Unexpected) unexpected result(s) - see [UNEXPECTED] lines above." -ForegroundColor Red
exit 1
