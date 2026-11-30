<#
.SYNOPSIS
  Sprint 2 evidence: OpenID4VCI 1.0 wallet endpoints of the backend, with DPoP (Decisions 029, 031, 032).

.DESCRIPTION
  Self-contained: creates its OWN throwaway folder with a fresh embedded database, fresh issuer
  keys and a random passphrase and staff password (never printed), starts the real backend and
  plays a wallet with a generated test holder key (s2-openid4vci.mjs; no real wallet). It never
  touches backend/.data, backend/keys or backend/.env. Labelled sections:

    METADATA
    TOKEN WITH DPOP OK
    TOKEN WITHOUT DPOP (rejected)
    EXPIRED CODE (rejected)
    REUSED CODE (rejected)
    NONCE
    NO TOKEN (rejected)
    STOLEN TOKEN - DIFFERENT KEY / WRONG KEY (rejected)
    BEARER INSTEAD OF DPOP (rejected)
    KEY MISMATCH CREDENTIAL PROOF / PROOF KEY MISMATCH (rejected)
    BAD PROOF (rejected)
    CREDENTIAL OK
    REDELIVERY SAME KEY (same jti, new salts)
    REDELIVERY LIMIT (4th refused)
    REVOKED THEN REQUEST (refused)
    OFFER STATUS REDEEMED
    LEAK CHECK

  Codes, tokens, nonces and proofs are never printed; the SD-JWT is cut to its first 20 characters.
  Offers live 15 seconds here (EXPIRED CODE waits for one).
  The leak check searches the server log (level debug) for every one of them.

  Works in Windows PowerShell 5.1 and PowerShell 7. Needs Node.js and `npm install` done in
  backend/ and crypto-core/, and crypto-core built (npm run typecheck in backend/ does it).

.PARAMETER Port
  Port for the throwaway backend. Default 4210.

.PARAMETER KeepFiles
  Keep the throwaway folder (it holds the test secrets) instead of deleting it at the end.

.EXAMPLE
  powershell -ExecutionPolicy Bypass -File scripts/evidence/s2-openid4vci.ps1
#>
[CmdletBinding()]
param(
  [int]$Port = 4210,
  [switch]$KeepFiles
)

$ErrorActionPreference = 'Stop'
$RepoRoot = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
$BackendDir = Join-Path $RepoRoot 'backend'
$Origin = "http://localhost:$Port"
$script:Unexpected = 0
$script:Logs = @()

function New-RandomSecret([int]$Bytes = 24) {
  $buffer = New-Object byte[] $Bytes
  [Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($buffer)
  ([Convert]::ToBase64String($buffer) -replace '[+/=]', 'x')
}
$Work = Join-Path ([IO.Path]::GetTempPath()) ("univault-oid4vci-evidence-" + (Get-Random -Minimum 100000 -Maximum 999999))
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
    CREDENTIAL_OFFER_TTL_SECONDS = '15'
    PUBLIC_BASE_URL             = $Origin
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
function Start-Backend([hashtable]$Env = @{}) {
  Set-BackendEnv $Env
  $script:RunCount++
  $script:ServerOut = Join-Path $Work "server-$($script:RunCount).out"
  $script:ServerErr = Join-Path $Work "server-$($script:RunCount).err"
  $script:Server = Start-Process -FilePath 'node' -ArgumentList @('--import', 'tsx', 'src/server.ts') `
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
function Stop-Backend {
  if ($script:Server) {
    if (-not $script:Server.HasExited) { Stop-Process -Id $script:Server.Id -Force -ErrorAction SilentlyContinue }
    $script:Server.WaitForExit(10000) | Out-Null
    $script:Logs += Get-ServerLog
    $script:Server = $null
  }
}

try {
Write-Section 'SETUP (throwaway folder, database, keys and passphrase)'
Write-Field 'throwaway folder' $Work
foreach ($cmd in @('migrate', 'seed', 'keys')) {
  $r = Invoke-Node @('src/db/cli.ts', $cmd)
  if ($r.ExitCode -ne 0) { Stop-WithMessage "db:$cmd failed (exit $($r.ExitCode))" }
}
Start-Backend
if (-not (Wait-Backend)) { Stop-WithMessage 'the backend exited during start-up' }
Write-Field 'backend' $Origin

# The wallet's part prints its own sections
Set-BackendEnv @{}
$flow = Start-Process -FilePath 'node' -ArgumentList (ConvertTo-ArgList @((Join-Path $PSScriptRoot 's2-openid4vci.mjs'))) `
  -WorkingDirectory $BackendDir -NoNewWindow -PassThru -Wait
if ($flow.ExitCode -ne 0) { $script:Unexpected++ }
Stop-Backend

Write-Section 'LEAK CHECK (the server log, level debug)'
$serverText = $script:Logs -join "`n"
$secrets = @()
if (Test-Path $SecretsFile) { $secrets = @(Get-Content $SecretsFile -Encoding UTF8 | Where-Object { $_ }) }
$found = @($secrets | Where-Object { $serverText.Contains($_) }).Count
$issuanceLines = @($serverText -split "`n" | Where-Object { $_ -match 'Pre-authorised code|Credential issued to a wallet|Credential delivered to a wallet again' })
Write-Field 'secrets searched for' $secrets.Count
Write-Field 'issuance log lines' $issuanceLines.Count
Write-Check ($secrets.Count -ge 20 -and $found -eq 0) 'no code, token, nonce, proof or SD-JWT in the log'
Write-Check ($serverText -match 'Credential issued to a wallet') 'issuance is logged with ids only'
Write-Check (-not $serverText.Contains($Passphrase) -and -not $serverText.Contains($StaffPassword)) 'no passphrase or password in the log'
} finally {
  Stop-Backend
  if (-not $KeepFiles) { Remove-Item -Recurse -Force $Work -ErrorAction SilentlyContinue }
}

Write-Host ''
if ($script:Unexpected -eq 0) {
  Write-Host '  All sections returned the expected results.' -ForegroundColor Green
  exit 0
}
Write-Host "  $($script:Unexpected) unexpected result(s) - see [UNEXPECTED] lines above." -ForegroundColor Red
exit 1
