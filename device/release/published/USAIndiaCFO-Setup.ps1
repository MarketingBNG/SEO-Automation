#Requires -Version 5.1
<#
.SYNOPSIS
  One-command USAIndiaCFO device setup for the intended employee's Windows account.
.DESCRIPTION
  For Codex accepting this single file without previous chat context:
  Run -Mode Check first. Run -Mode Install only after the admin has released the
  Windows Home rollout and confirmed the employee's dashboard consent. Use an
  interactive Windows PowerShell window under the employee's actual account.
  Let the employee enter their own work token or Device setup command and fresh
  SEB enrollment code directly into the prompts. Let the admin enter the SEB
  recovery password and approve any vendor installation prompt. Do not collect
  those values in chat or command arguments. Keep Seqrite enabled.

  On the Home pilot, Seqrite Behavior Detection quarantined the retired
  UIC-Watcher.ps1 and an earlier UIC-Launch.ps1. This installer uses
  ActivityWatch with UIC-ActivityWatch-Bridge.ps1. If a script is blocked
  or disappears, check Seqrite's detection history and capture the exact
  file, time, and detected checksum for review before retrying. The guide
  contains the incident details and verification steps.

  The installer provisions verified official SEB and ActivityWatch releases,
  configures app-only collection, and registers the per-user dashboard bridge
  and training tasks. Training is checked at sign-in, 09:00 and 09:05 IST. Running
  Install again on a laptop that is already set up updates the training launcher
  and its task in place, keeping the enrollment and all settings, and prints a
  health report (what works, what was repaired, what still needs a person).

  Versions and automatic updates: $releaseVersion below is this release. The
  installed training launcher checks the dashboard (/api/seb/device-release)
  after each scheduled run. When a newer release is published there, it
  downloads it and installs it with -Mode Update (no prompts), but ONLY if
  every file matches the SHA-256 the dashboard lists AND is signed by the
  pinned company certificate. Releases are signed and published on the build
  PC (build-signed-release.ps1 -Publish); see SIGN-AND-BUILD.md.

  Save open work, restart once, then verify the task and a new "activity accepted" log
  entry at %LOCALAPPDATA%\UIC\training\ACTIVITYWATCH.log. Use only a
  disposable QA item to test SEB's Finished-to-desktop and recovery flows.

  Employees connect Zoho People and Zoho Projects once in the signed-in
  dashboard. Zoho writes are performed by the existing dashboard and scheduled
  server sync. Check a genuine prior working day for the expected single
  Projects entry. A device install does not verify the Zoho integrations.
.EXAMPLE
  powershell.exe -NoProfile -ExecutionPolicy RemoteSigned -File .\USAIndiaCFO-Setup.ps1 -Mode Install
#>
[CmdletBinding()]
param(
  [ValidateSet('Check', 'Install', 'Update', 'Remove')]
  [string]$Mode = 'Check',
  [string]$InstallerPath,
  [string]$ActivityWatchInstallerPath
)

$ErrorActionPreference = 'Stop'
# Always run as 64-bit PowerShell on 64-bit Windows. A 32-bit host (for example a 32-bit installer)
# sees $env:ProgramFiles as "Program Files (x86)" and cannot find the installed SEB.
if ([Environment]::Is64BitOperatingSystem -and -not [Environment]::Is64BitProcess) {
  $native = Join-Path $env:SystemRoot 'Sysnative\WindowsPowerShell\v1.0\powershell.exe'
  $relaunch = @('-NoProfile', '-ExecutionPolicy', 'RemoteSigned', '-File', $PSCommandPath)
  foreach ($p in $PSBoundParameters.GetEnumerator()) { $relaunch += @("-$($p.Key)", [string]$p.Value) }
  & $native @relaunch
  exit $LASTEXITCODE
}
$dashboard = 'https://seo.usaindiacfo.us'
# This release. Bump it for every release you publish (year.month.day.build); the launcher below carries
# the same number, and laptops update to a published release only when its number is higher.
$releaseVersion = '2026.12.2.1'
$bundleUrl = 'https://github.com/SafeExamBrowser/seb-win-refactoring/releases/download/v3.10.3/SEB_3.10.3.960_SetupBundle.exe'
$bundleHash = '716B25F77ADA22BFFDD223E147C3F21042D130C006347E35BD9BE2C91E51730B'
$testedSebVersion = '3.10.3.960'
$activityWatchUrl = 'https://github.com/ActivityWatch/activitywatch/releases/download/v0.14.3/activitywatch-v0.14.3-windows-x86_64-setup.exe'
$activityWatchHash = '6CE8B3D3B0E5A143047D56489C56423D234B90A41681F3A42724902A7E9653C1'

# These payloads come from the VM pilot. Setup writes them into the current Windows user's profile.
$launcherSource = @'
# USAIndiaCFO SEB launcher (Windows, PowerShell 5+). DEVICE-SIDE; NOT tested on Windows here.
#
# One-time enrollment + silent re-auth for Safe Exam Browser, with the dashboard gate run BEFORE launch:
#   - First run: no stored credential -> you enter the one-time code (from /seb-code in the regular
#     browser). The launcher links this employee to THIS Windows user, stores a revocable credential
#     securely (DPAPI, per Windows user), then runs the gate.
#   - Later runs/reboots: the launcher silently exchanges the stored credential for the gate result. No
#     code is asked again unless the enrollment is REVOKED, the credential is wrong, or a different
#     Windows user signs in (server returns 401 enroll_required; DPAPI + server binding both enforce this).
#
# The gate decides whether SEB opens:
#   - status "pending"  -> training is due now (at/after 09:00 IST, not yet done): a fresh single-use code
#     is returned; the launcher opens SEB AT THAT CODE, inside the SEB config (never the default browser).
#   - any other status ("before-window" before 09:00 IST, "no-training" on Sunday / a day with none,
#     "done" after completion, "not-ready", "error") -> SEB is NOT opened; the normal desktop stays usable.
#
# Before the gate request the launcher waits for the dashboard to answer (GET /api/seb/version, every
# 10 s, up to 3 minutes: Wi-Fi often comes up after logon). A transient gate failure (timeout, offline,
# server 5xx) is retried 5 times, 15 s apart, and the real error is written to the log. If it still fails,
# the launcher exits with code 2 (so Task Scheduler's Last Run Result shows it), KEEPS the DPAPI enrollment
# and does not launch; the credential is cleared ONLY on an explicit 401 enroll_required (revoked / rejected). The durable
# credential never appears in a URL. SEB only ever receives a fresh single-use code in the config's start
# URL fragment (/seb#code=...), which the page redeems and scrubs.
#
# Run at logon (per user). Configure $Dashboard and $SebExe/$SebConfig for your SEB setup. The base
# $SebConfig MUST contain the placeholder __START_URL__ as its startURL (see device/uic.seb); the launcher
# copies the config to a temp file and substitutes the real /seb#code=... URL before launching SEB.

param(
  [string]$Dashboard = $env:UIC_DASHBOARD,
  [string]$SebExe = "$env:ProgramFiles\SafeExamBrowser\Application\SafeExamBrowser.exe",
  [string]$SebConfig = "$env:ProgramData\UIC\uic.seb",  # base SEB config; startURL must be __START_URL__
  [switch]$Automatic,
  [string]$PilotLog,
  [switch]$MeasureSeb
)
if (-not $Dashboard) { Write-Error "Set -Dashboard (or UIC_DASHBOARD)."; exit 1 }
$Dashboard = $Dashboard.TrimEnd('/')
$elapsed = [Diagnostics.Stopwatch]::StartNew()

# This launcher's release (the setup's $releaseVersion). The update check compares it with the release
# the dashboard publishes.
$launcherVersion = '2026.12.2.1'
# The company code-signing certificate. An update is installed only if every downloaded script is signed
# by exactly this certificate and matches the SHA-256 the dashboard lists.
$pinnedThumbprint = '1990F7044C7686F9B2769958976B6378C615F847'

function Write-PilotLog([string]$event) {
  if ($PilotLog) {
    try {
      $line = '{0:O} +{1}ms {2}' -f [DateTime]::UtcNow, $elapsed.ElapsedMilliseconds, $event
      [IO.File]::AppendAllText($PilotLog, $line + [Environment]::NewLine)
    } catch { Write-Verbose 'Pilot log is unavailable.' }
  }
}

Write-PilotLog "launcher start (version $launcherVersion)"
Add-Type -AssemblyName System.Security

# The current Windows user's SID: the enrollment is bound to it, so the credential is useless to anyone
# else even if copied.
$sid = ([System.Security.Principal.WindowsIdentity]::GetCurrent()).User.Value

$store = Join-Path $env:LOCALAPPDATA 'UIC\seb-enroll.bin'
New-Item -ItemType Directory -Force -Path (Split-Path $store) | Out-Null

function Save-Cred($obj) {
  $bytes = [Text.Encoding]::UTF8.GetBytes(($obj | ConvertTo-Json -Compress))
  $prot = [Security.Cryptography.ProtectedData]::Protect($bytes, $null, 'CurrentUser') # DPAPI, per Windows user
  [IO.File]::WriteAllText($store, [Convert]::ToBase64String($prot))
}
function Load-Cred {
  if (-not (Test-Path $store)) { return $null }
  try {
    $prot = [Convert]::FromBase64String([IO.File]::ReadAllText($store))
    $bytes = [Security.Cryptography.ProtectedData]::Unprotect($prot, $null, 'CurrentUser')
    return ([Text.Encoding]::UTF8.GetString($bytes) | ConvertFrom-Json)
  } catch { return $null }
}
function Clear-Cred { Remove-Item $store -ErrorAction SilentlyContinue }

function Wait-InteractiveDesktop {
  # The task runs in the signed-in user's session. Wait for that session's
  # Explorer shell to settle before handing the launch to SEB.
  $sessionId = [Diagnostics.Process]::GetCurrentProcess().SessionId
  if ($sessionId -eq 0) { return $false }
  $wait = [Diagnostics.Stopwatch]::StartNew()
  $readySince = $null
  do {
    $shell = Get-Process -Name explorer -ErrorAction SilentlyContinue |
      Where-Object SessionId -eq $sessionId |
      Select-Object -First 1
    if ($shell) {
      if ($null -eq $readySince) { $readySince = $wait.ElapsedMilliseconds }
      if (($wait.ElapsedMilliseconds - $readySince) -ge 2000) { return $true }
    } else {
      $readySince = $null
    }
    Start-Sleep -Milliseconds 250
  } while ($wait.ElapsedMilliseconds -lt 12000)
  return $false
}

function Measure-SebProcesses([int]$sessionId) {
  $previousCpu = @{}
  $previousTime = $elapsed.Elapsed.TotalSeconds
  for ($sample = 0; $sample -lt 45; $sample++) {
    Start-Sleep -Seconds 2
    $currentTime = $elapsed.Elapsed.TotalSeconds
    $currentCpu = @{}
    $usedCpu = 0.0
    $workingSet = 0L
    $privateBytes = 0L
    $processes = @(Get-Process -Name 'SafeExamBrowser*' -ErrorAction SilentlyContinue)
    foreach ($process in $processes) {
      try {
        if ($process.SessionId -ne $sessionId) { continue }
        $currentCpu[$process.Id] = $process.TotalProcessorTime.TotalSeconds
        if ($previousCpu.ContainsKey($process.Id)) {
          $usedCpu += [Math]::Max(0, $currentCpu[$process.Id] - $previousCpu[$process.Id])
        } elseif ($sample -gt 0) {
          $usedCpu += $currentCpu[$process.Id]
        }
        $workingSet += $process.WorkingSet64
        $privateBytes += $process.PrivateMemorySize64
      } catch { Write-Verbose 'SEB process exited during sampling.' }
    }
    if ($sample -gt 0 -and $currentTime -gt $previousTime) {
      $cpuPercent = 100 * $usedCpu / (($currentTime - $previousTime) * [Environment]::ProcessorCount)
      Write-PilotLog ('seb sample processes={0} guest-cpu-pct={1:F2} working-mib={2:F1} private-mib={3:F1}' -f $currentCpu.Count, $cpuPercent, ($workingSet / 1MB), ($privateBytes / 1MB))
    }
    $previousCpu = $currentCpu
    $previousTime = $currentTime
  }
}

# Open SEB AT a fresh single-use code, inside the SEB config. The URL is NEVER handed to the default
# browser: it is written into a temp copy of the SEB config (startURL) and SEB is launched on that config,
# so the page only ever opens inside the locked-down browser.
function Open-Seb([string]$code) {
  if (-not (Test-Path $SebExe)) { Write-Error "SafeExamBrowser.exe not found at $SebExe."; return $false }
  if (-not (Test-Path $SebConfig)) { Write-Error "SEB config not found at $SebConfig."; return $false }
  $sessionId = (Get-Process -Id $PID).SessionId
  $runningSeb = Get-Process -Name SafeExamBrowser, SafeExamBrowser.Client -ErrorAction SilentlyContinue |
    Where-Object SessionId -eq $sessionId
  if ($runningSeb) {
    Write-PilotLog 'SEB already running'
    Write-Host 'Safe Exam Browser is already running in this Windows session.'
    return $true
  }
  $url = "$Dashboard/seb#code=$([Uri]::EscapeDataString($code))"
  $raw = [IO.File]::ReadAllText($SebConfig)
  if ($raw -notmatch '__START_URL__') { Write-Error "SEB config has no __START_URL__ placeholder; cannot inject the start URL safely."; return $false }
  Get-ChildItem -LiteralPath $PSScriptRoot -File -Filter "uic-seb-*.seb" -ErrorAction SilentlyContinue | Where-Object LastWriteTimeUtc -LT ([DateTime]::UtcNow.AddMinutes(-10)) | Remove-Item -ErrorAction SilentlyContinue
  $tmp = Join-Path $PSScriptRoot ("uic-seb-" + [Guid]::NewGuid().ToString('N') + ".seb")
  try {
    if ($Automatic) {
      Write-PilotLog 'waiting for interactive desktop'
      if (-not (Wait-InteractiveDesktop)) {
        Write-PilotLog 'interactive desktop readiness timed out'
        return $false
      }
      Write-PilotLog 'interactive desktop ready'
    }
    [IO.File]::WriteAllText($tmp, $raw.Replace('__START_URL__', $url))
    Write-PilotLog 'starting SEB process'
    Start-Process -FilePath $SebExe -ArgumentList ('"{0}"' -f $tmp) -ErrorAction Stop | Out-Null
    Write-PilotLog 'SEB process dispatched'
    if ($MeasureSeb -and $PilotLog) { Measure-SebProcesses $sessionId }
    return $true
  } catch {
    Write-PilotLog 'SEB dispatch failed'
    Write-Error "Could not launch SEB: $($_.Exception.Message)"
    return $false
  }
  # SEB reads the config at launch; the per-user file can be cleaned up by a later launch after the code expires.
}

# Exchange the stored credential for the gate decision. Returns a structured result the caller branches on,
# distinguishing a genuine rejection (401 enroll_required -> re-enroll) from a transient failure (timeout,
# offline, 5xx -> keep the credential, do not launch).
#   @{ outcome = 'ok';       status; launch; code }  -> server answered; launch/code per the gate
#   @{ outcome = 'rejected' }                         -> 401 enroll_required: clear + re-enroll
#   @{ outcome = 'transient'; message }               -> no answer / server error: keep credential, no launch
function Enroll-Exchange($cred) {
  $body = @{ id = $cred.id; secret = $cred.secret; windowsUser = $sid } | ConvertTo-Json -Compress
  try {
    Write-PilotLog 'gate request'
    $r = Invoke-RestMethod -Uri "$Dashboard/api/seb/enroll-session" -Method Post -ContentType 'application/json' -Body $body -TimeoutSec 20
    $knownStatuses = 'pending','done','before-window','no-training','not-ready','error','not-tracked'
    $status = if ($r.status -in $knownStatuses) { $r.status } else { 'unexpected' }
    Write-PilotLog "gate response $status"
    return @{ outcome = 'ok'; status = $r.status; launch = [bool]$r.launch; code = $r.code }
  } catch {
    # Only an HTTP 401 means the enrollment is no longer valid. A timeout / DNS / connection failure has no
    # Response; a 5xx has one but is not 401. Keep the credential in both those cases.
    $resp = $_.Exception.Response
    $statusCode = $null
    if ($resp -and ($resp.PSObject.Properties.Name -contains 'StatusCode')) {
      try { $statusCode = [int]$resp.StatusCode } catch { $statusCode = $null }
    }
    if ($statusCode -eq 401) { Write-PilotLog 'gate rejected enrollment'; return @{ outcome = 'rejected' } }
    $reason = $_.Exception.Message
    if ($statusCode) { $reason = "HTTP $statusCode $reason" }
    Write-PilotLog "gate request failed: $reason"
    return @{ outcome = 'transient'; message = $reason }
  }
}

# Wait until the dashboard answers (GET /api/seb/version), every 10 s for up to 3 minutes. Right after
# logon the Wi-Fi is often not connected yet. Returns $true when it answered.
function Wait-Dashboard {
  $deadline = [DateTime]::UtcNow.AddMinutes(3)
  $try = 0
  while ($true) {
    $try++
    try {
      Invoke-WebRequest -Uri "$Dashboard/api/seb/version" -UseBasicParsing -TimeoutSec 10 | Out-Null
      Write-PilotLog "dashboard reachable (check $try)"
      return $true
    } catch {
      Write-PilotLog "dashboard not reachable yet (check $try): $($_.Exception.Message)"
    }
    if ([DateTime]::UtcNow -ge $deadline) { return $false }
    Start-Sleep -Seconds 10
  }
}

# The gate request, retried on a transient result: 1 try plus 5 retries, 15 s apart. An 'ok' or
# 'rejected' result is returned at once.
function Invoke-GateWithRetry($cred) {
  $res = $null
  for ($attempt = 1; $attempt -le 6; $attempt++) {
    $res = Enroll-Exchange $cred
    if ($res.outcome -ne 'transient') { return $res }
    Write-PilotLog "gate transient (attempt $attempt of 6): $($res.message)"
    if ($attempt -lt 6) { Start-Sleep -Seconds 15 }
  }
  return $res
}

# Automatic update (scheduled runs only), AFTER the gate is handled so training is never delayed. Asks the
# dashboard which release is published. When it is newer than this launcher, the release's scripts are
# downloaded to %LOCALAPPDATA%\UIC\update\<version> and accepted ONLY if each one matches the SHA-256 the
# dashboard lists AND is signed by the pinned company certificate; then that release's setup runs in
# Update mode (no prompts; keeps the enrollment, recovery password, work token and ActivityWatch). Any
# problem is logged and this version keeps working; the next scheduled run tries again.
function Test-SignedByCompany([string]$path) {
  $sig = Microsoft.PowerShell.Security\Get-AuthenticodeSignature -LiteralPath $path
  return ($sig.Status -eq 'Valid' -and $sig.SignerCertificate -and $sig.SignerCertificate.Thumbprint -eq $pinnedThumbprint)
}
function Invoke-SelfUpdate {
  if (-not $Automatic) { return }
  $stage = $null
  try {
    $m = Invoke-RestMethod -Uri "$Dashboard/api/seb/device-release" -TimeoutSec 15
    if (-not $m.version) { Write-PilotLog 'update: no release published'; return }
    if ([version]([string]$m.version) -le [version]$launcherVersion) { Write-PilotLog "update: up to date ($launcherVersion)"; return }
    $scripts = @($m.files | Where-Object { $_.name -like '*.ps1' })
    if (@($scripts | Where-Object { $_.name -eq 'USAIndiaCFO-Setup.ps1' }).Count -ne 1) { throw 'the release has no setup script' }
    $stage = Join-Path $env:LOCALAPPDATA ('UIC\update\' + $m.version)
    if (Test-Path -LiteralPath $stage) { Remove-Item -LiteralPath $stage -Recurse -Force }
    New-Item -ItemType Directory -Force -Path $stage | Out-Null
    foreach ($f in $scripts) {
      if ($f.name -notmatch '^[A-Za-z0-9][A-Za-z0-9._-]{0,80}$' -or $f.name -match '\.\.') { throw 'the release lists an unsafe file name' }
      $dest = Join-Path $stage $f.name
      Invoke-WebRequest -Uri ("$Dashboard/api/seb/device-release?file=" + [Uri]::EscapeDataString($f.name)) -OutFile $dest -UseBasicParsing -TimeoutSec 60
      if ((Get-FileHash -LiteralPath $dest -Algorithm SHA256).Hash -ne ([string]$f.sha256).ToUpperInvariant()) { throw "$($f.name) does not match the published SHA-256" }
      if (-not (Test-SignedByCompany $dest)) { throw "$($f.name) is not signed by the company certificate" }
    }
    $setupFile = Join-Path $stage 'USAIndiaCFO-Setup.ps1'
    if ([IO.File]::ReadAllText($setupFile) -notmatch ("(?m)^\`$releaseVersion = '" + [regex]::Escape([string]$m.version) + "'")) { throw 'the setup in the release carries a different version number' }
    Write-PilotLog "update: installing $($m.version) (this is $launcherVersion)"
    $shellExe = Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe'
    & $shellExe -NoProfile -NonInteractive -ExecutionPolicy RemoteSigned -File $setupFile -Mode Update 2>&1 | ForEach-Object { Write-PilotLog "update: $_" }
    if ($LASTEXITCODE -ne 0) { throw "the setup update exited with code $LASTEXITCODE" }
    Write-PilotLog "update: now on $($m.version); it is used from the next check"
  } catch {
    Write-PilotLog "update failed, this version keeps working: $($_.Exception.Message)"
  } finally {
    if ($stage -and (Test-Path -LiteralPath $stage)) { Remove-Item -LiteralPath $stage -Recurse -Force -ErrorAction SilentlyContinue }
  }
}
function Exit-Launcher([int]$code, [switch]$NoUpdate) {
  if (-not $NoUpdate) { Invoke-SelfUpdate }
  exit $code
}

# Act on the exchange result: launch SEB only when the gate says pending; otherwise leave the desktop.
function Invoke-GateResult($res) {
  switch ($res.outcome) {
    'ok' {
      if ($res.status -eq 'pending' -and $res.launch -and $res.code) {
        if (Open-Seb $res.code) { Exit-Launcher 0 } else { Exit-Launcher 1 }
      }
      # before-window / no-training / done / not-ready / error: desktop stays available, no launch.
      Write-Host "No training to open now (status: $($res.status)). Desktop stays available."
      Exit-Launcher 0
    }
    'transient' {
      # Still failing after the retries: keep the enrollment, do not launch, and exit non-zero so Task
      # Scheduler's Last Run Result shows the failure. The next logon or daily trigger tries again.
      Write-PilotLog "gate failed after retries: $($res.message)"
      Write-Warning "Could not reach the dashboard ($($res.message)). Keeping enrollment; try again later."
      Exit-Launcher 2 -NoUpdate
    }
    'rejected' { return } # handled by the caller (clear + re-enroll)
  }
}

$cred = Load-Cred
if ($cred) {
  if (-not (Wait-Dashboard)) { Write-PilotLog 'dashboard did not answer within 3 minutes; trying the gate anyway' }
  $res = Invoke-GateWithRetry $cred
  if ($res.outcome -ne 'rejected') { Invoke-GateResult $res }  # ok/transient exit inside
  Clear-Cred  # explicit 401 enroll_required only -> fall through to first-time enrollment
}

if ($Automatic) {
  Write-PilotLog 'automatic launch requires enrollment'
  Write-Warning 'SEB enrollment is required. Run the launcher manually to link this Windows account.'
  Exit-Launcher 2
}

# First time (or re-enrol): get the one-time code from /seb-code in the regular browser and enter it.
$code = Read-Host 'Enter the one-time code from the SEB code page'
try {
  $body = @{ code = $code.Trim(); windowsUser = $sid; enroll = $true; label = $env:COMPUTERNAME } | ConvertTo-Json -Compress
  $r = Invoke-RestMethod -Uri "$Dashboard/api/seb/check-in" -Method Post -ContentType 'application/json' -Body $body -TimeoutSec 20
  if (-not $r.enrollment) { Write-Error 'Enrollment was not returned. Check the code and try again.'; exit 1 }
  Save-Cred @{ id = $r.enrollment.id; secret = $r.enrollment.secret }
} catch { Write-Error "Check In failed: $($_.Exception.Message)"; exit 1 }

$res = Invoke-GateWithRetry (Load-Cred)
if ($res.outcome -eq 'rejected') { Clear-Cred; Write-Error 'Enrollment was rejected right after linking. Try again.'; exit 1 }
Invoke-GateResult $res
'@
$watcherSource = @'
#Requires -Version 5.1
[CmdletBinding()]
param(
  [switch]$Check,
  [switch]$Once
)

$ErrorActionPreference = 'Stop'
$localApi = 'http://127.0.0.1:5600/api/0'
$reportUrl = 'https://seo.usaindiacfo.us/api/worklog/report'
$trainingDir = Join-Path $env:LOCALAPPDATA 'UIC\training'
$tokenPath = Join-Path $trainingDir 'watcher-token.bin'
$logPath = Join-Path $trainingDir 'ACTIVITYWATCH.log'
$lagSeconds = 30

function Write-BridgeStatus([string]$message) {
  if ($Check) { Write-Host $message; return }
  if ((Test-Path -LiteralPath $logPath) -and (Get-Item -LiteralPath $logPath).Length -gt 128KB) {
    [IO.File]::WriteAllText($logPath, '')
  }
  [IO.File]::AppendAllText($logPath, ('{0:o} {1}{2}' -f [DateTimeOffset]::UtcNow, $message, [Environment]::NewLine))
}

function Get-LocalWindows {
  $buckets = Invoke-RestMethod -Uri "$localApi/buckets/" -TimeoutSec 10 -MaximumRedirection 0
  $window = $buckets.PSObject.Properties["aw-watcher-window_$env:COMPUTERNAME"].Value
  $afk = $buckets.PSObject.Properties["aw-watcher-afk_$env:COMPUTERNAME"].Value
  if (!$window -or $window.type -ne 'currentwindow' -or !$afk -or $afk.type -ne 'afkstatus') {
    throw 'Local foreground and idle buckets are not ready.'
  }
  return @{ Window = $window.id; Afk = $afk.id }
}

function Get-LocalEvents([string]$bucket, [DateTimeOffset]$from, [DateTimeOffset]$until) {
  $id = [Uri]::EscapeDataString($bucket)
  $start = [Uri]::EscapeDataString($from.ToString('o'))
  $end = [Uri]::EscapeDataString($until.ToString('o'))
  $events = Invoke-RestMethod -Uri "$localApi/buckets/$id/events?start=$start&end=$end" -TimeoutSec 10 -MaximumRedirection 0
  foreach ($event in $events) {
    if (!$event.timestamp -or [double]$event.duration -le 0) { continue }
    $startTime = [DateTimeOffset]$event.timestamp
    $endTime = $startTime.AddSeconds([double]$event.duration)
    if ($startTime -lt $from) { $startTime = $from }
    if ($endTime -gt $until) { $endTime = $until }
    if ($endTime -gt $startTime) {
      [pscustomobject]@{ Start = $startTime; End = $endTime; Data = $event.data }
    }
  }
}

function Get-UsageReport($buckets, [DateTimeOffset]$from, [DateTimeOffset]$until) {
  $windows = @(Get-LocalEvents $buckets.Window $from $until)
  if ($windows | Where-Object { $_.Data.url -or ($_.Data.title -and $_.Data.title -ne 'excluded') } | Select-Object -First 1) {
    throw 'The local window watcher is retaining window titles or URLs.'
  }
  $active = @(Get-LocalEvents $buckets.Afk $from $until | Where-Object { $_.Data.status -eq 'not-afk' })
  $totals = @{}
  foreach ($window in $windows) {
    $app = [string]$window.Data.app
    if (!$app -or $app -eq 'unknown') { continue }
    foreach ($interval in $active) {
      $start = if ($window.Start -gt $interval.Start) { $window.Start } else { $interval.Start }
      $end = if ($window.End -lt $interval.End) { $window.End } else { $interval.End }
      if ($end -gt $start) { $totals[$app] += ($end - $start).TotalMilliseconds }
    }
  }
  foreach ($app in $totals.Keys) {
    $ms = [long][Math]::Floor($totals[$app])
    if ($ms -gt 0) { @{ app = $app; ms = $ms } }
  }
}

if ($Check) {
  $buckets = Get-LocalWindows
  $until = [DateTimeOffset]::UtcNow
  $apps = @(Get-UsageReport $buckets $until.AddMinutes(-2) $until)
  Write-BridgeStatus "Local app and idle buckets verified. Active app buckets in last two minutes: $($apps.Count). No report sent."
  return
}

Add-Type -AssemblyName System.Security
$tokenBytes = [Security.Cryptography.ProtectedData]::Unprotect([IO.File]::ReadAllBytes($tokenPath), $null, 'CurrentUser')
try { $token = [Text.Encoding]::UTF8.GetString($tokenBytes) }
finally { [Array]::Clear($tokenBytes, 0, $tokenBytes.Length) }

# Use only activity recorded after this bridge starts. The dashboard dates reports on receipt.
$cursor = [DateTimeOffset]::UtcNow
$stopAt = $cursor.AddMinutes(3)
$ist = [TimeZoneInfo]::FindSystemTimeZoneById('India Standard Time')
Write-BridgeStatus 'ActivityWatch bridge started'

do {
  Start-Sleep -Seconds 15
  $now = [DateTimeOffset]::UtcNow
  $end = $now.AddSeconds(-$lagSeconds)
  if (($end - $cursor).TotalSeconds -ge 60) {
    $from = $cursor
    $cursor = $end
    # Avoid backfill after sleep and avoid attributing activity to the wrong IST day.
    if (($end - $from).TotalMinutes -gt 2) { $from = $end.AddMinutes(-1) }
    $today = [TimeZoneInfo]::ConvertTime($now, $ist)
    $midnight = [DateTimeOffset]::new($today.Date, $today.Offset)
    if ($from -lt $midnight) { $from = $midnight }
    if ($end -le $from) { continue }

    try {
      $buckets = Get-LocalWindows
      $apps = @(Get-UsageReport $buckets $from $end)
      if (!$apps.Count) { Write-BridgeStatus 'No active app time in this interval'; continue }
    } catch {
      Write-BridgeStatus 'Local ActivityWatch read or privacy check failed'
      continue
    }

    try {
      $body = @{ apps = $apps } | ConvertTo-Json -Depth 4 -Compress
      $receipt = Invoke-RestMethod -Uri $reportUrl -Headers @{ 'x-work-token' = $token } -ContentType 'application/json' -Method Post -Body $body -TimeoutSec 20 -MaximumRedirection 0
      if ($receipt.ok -eq $true) {
        Write-BridgeStatus 'activity accepted'
        if ($Once) { return }
      } else { Write-BridgeStatus 'Dashboard did not confirm receipt' }
    } catch {
      # The API does not accept an idempotency key. Do not resend uncertain writes.
      Write-BridgeStatus 'Dashboard activity report failed'
    }
  }
} while (!$Once -or [DateTimeOffset]::UtcNow -lt $stopAt)

throw 'No live dashboard acknowledgment was verified.'
'@


$profileSource = @'
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
<key>sebConfigPurpose</key><integer>0</integer>
<key>allowVirtualMachine</key><true/>
<key>allowedDisplaysIgnoreFailure</key><true/>
<key>startURL</key><string>__START_URL__</string>
<key>quitURL</key><string>https://seo.usaindiacfo.us/seb/quit</string>
<key>quitURLConfirm</key><false/>
<key>allowQuit</key><true/>
<key>hashedQuitPassword</key><string>__ADMIN_QUIT_HASH__</string>
<key>createNewDesktop</key><true/>
<key>killExplorerShell</key><false/>
<key>enableAltTab</key><false/>
<key>enableCtrlEsc</key><false/>
<key>enableStartMenu</key><false/>
<key>browserViewMode</key><integer>1</integer>
</dict>
</plist>
'@


$identity = [Security.Principal.WindowsIdentity]::GetCurrent()
$sid = $identity.User.Value
$sebTask = "UIC SEB Training $sid"
$watcherTask = "UIC ActivityWatch Bridge $sid"
$legacyWatcherTask = "UIC Activity Watcher $sid"
$taskNames = @($sebTask, $watcherTask)
# 32-bit Windows: ActivityWatch has no 32-bit release, so install training/SEB/check-in only (no
# activity bridge, so no automatic Zoho timesheet for this laptop).
$noActivityWatch = -not [Environment]::Is64BitOperatingSystem
if ($noActivityWatch) { $taskNames = @($sebTask) }
$base = Join-Path $env:LOCALAPPDATA 'UIC'
$installDir = Join-Path $base 'training'
$credentialPath = Join-Path $base 'seb-enroll.bin'
$launcher = Join-Path $installDir 'UIC-Launch.ps1'
$watcher = Join-Path $installDir 'UIC-ActivityWatch-Bridge.ps1'
$profile = Join-Path $installDir 'UIC-Training.seb'
$tokenPath = Join-Path $installDir 'watcher-token.bin'
$shell = Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe'
$sebExe = Join-Path $env:ProgramFiles 'SafeExamBrowser\Application\SafeExamBrowser.exe'
$watcherLog = Join-Path $installDir 'ACTIVITYWATCH.log'
$launcherLog = Join-Path $installDir 'SEB-STARTUP.log'
$versionPath = Join-Path $installDir 'VERSION.txt'

function New-TaskXml([string]$description, [string]$arguments, [bool]$daily) {
  $calendar = ''
  if ($daily) {
    $ist = [TimeZoneInfo]::FindSystemTimeZoneById('India Standard Time')
    $now = [TimeZoneInfo]::ConvertTime([DateTimeOffset]::UtcNow, $ist)
    $next = $now.Date.AddHours(9)
    if ($next -le $now.DateTime) { $next = $next.AddDays(1) }
    $boundary = [DateTimeOffset]::new($next, $ist.GetUtcOffset($next)).ToString(
      "yyyy-MM-dd'T'HH:mm:sszzz", [Globalization.CultureInfo]::InvariantCulture)
    # A second daily trigger at 09:05 IST: a retry for a laptop whose network was not ready at 09:00.
    $next905 = $now.Date.AddHours(9).AddMinutes(5)
    if ($next905 -le $now.DateTime) { $next905 = $next905.AddDays(1) }
    $boundary905 = [DateTimeOffset]::new($next905, $ist.GetUtcOffset($next905)).ToString(
      "yyyy-MM-dd'T'HH:mm:sszzz", [Globalization.CultureInfo]::InvariantCulture)
    $calendar = "<CalendarTrigger><StartBoundary>$boundary</StartBoundary><Enabled>true</Enabled><ScheduleByDay><DaysInterval>1</DaysInterval></ScheduleByDay></CalendarTrigger>" +
      "<CalendarTrigger><StartBoundary>$boundary905</StartBoundary><Enabled>true</Enabled><ScheduleByDay><DaysInterval>1</DaysInterval></ScheduleByDay></CalendarTrigger>"
  }
  $encodedArgs = [Security.SecurityElement]::Escape($arguments)
  $encodedShell = [Security.SecurityElement]::Escape($shell)
  # The SEB launcher may wait up to 3 minutes for the network and retry the gate for about 3 more.
  $limit = if ($daily) { 'PT10M' } else { 'PT0S' }
  return @"
<Task version="1.2" xmlns="http://schemas.microsoft.com/windows/2004/02/mit/task">
  <RegistrationInfo><Description>$description</Description></RegistrationInfo>
  <Triggers>
    <LogonTrigger><Enabled>true</Enabled><UserId>$sid</UserId></LogonTrigger>
    $calendar
  </Triggers>
  <Principals><Principal id="Employee">
    <UserId>$sid</UserId><LogonType>InteractiveToken</LogonType><RunLevel>LeastPrivilege</RunLevel>
  </Principal></Principals>
  <Settings>
    <MultipleInstancesPolicy>IgnoreNew</MultipleInstancesPolicy>
    <DisallowStartIfOnBatteries>false</DisallowStartIfOnBatteries>
    <StopIfGoingOnBatteries>false</StopIfGoingOnBatteries>
    <StartWhenAvailable>true</StartWhenAvailable>
    <ExecutionTimeLimit>$limit</ExecutionTimeLimit>
  </Settings>
  <Actions Context="Employee"><Exec><Command>$encodedShell</Command><Arguments>$encodedArgs</Arguments></Exec></Actions>
</Task>
"@
}

function Assert-FileChecksum([string]$path, [string]$expectedHash) {
  $stream = [IO.File]::OpenRead($path)
  $sha = [Security.Cryptography.SHA256]::Create()
  try {
    $actualHash = [BitConverter]::ToString($sha.ComputeHash($stream)).Replace('-', '')
  } finally {
    $sha.Dispose()
    $stream.Dispose()
  }
  if ($actualHash -cne $expectedHash) { throw 'An installer did not match the official SHA-256 checksum.' }
}

function Assert-VendorBundle([string]$path) {
  Assert-FileChecksum $path $bundleHash
  $securityModule = Join-Path $PSHOME 'Modules\Microsoft.PowerShell.Security\Microsoft.PowerShell.Security.psd1'
  Import-Module -Name $securityModule -ErrorAction Stop
  $signature = Microsoft.PowerShell.Security\Get-AuthenticodeSignature -LiteralPath $path
  if ($signature.Status -ne 'Valid') { throw "The SEB installer signature is $($signature.Status)." }
}

function Ensure-ActivityWatch {
  $appDir = Join-Path $env:LOCALAPPDATA 'Programs\ActivityWatch'
  $app = Join-Path $appDir 'aw-qt.exe'
  $configDir = Join-Path $env:LOCALAPPDATA 'activitywatch\activitywatch\aw-watcher-window'
  $config = Join-Path $configDir 'aw-watcher-window.toml'
  if (!(Test-Path -LiteralPath $config)) {
    if (Get-Process -Name 'aw-qt','aw-watcher-window' -ErrorAction SilentlyContinue) {
      throw 'ActivityWatch is already running with an unknown configuration. Review its privacy settings before setup.'
    }
    [void][IO.Directory]::CreateDirectory($configDir)
    [IO.File]::WriteAllLines($config, @('[aw-watcher-window]', 'exclude_title = true', 'poll_time = 5.0'))
  }
  if (!(Select-String -LiteralPath $config -Pattern '^\s*exclude_title\s*=\s*true\s*$' -Quiet)) {
    throw 'ActivityWatch must be configured to exclude window titles before connecting it to the dashboard.'
  }

  if (!(Test-Path -LiteralPath $app -PathType Leaf)) {
    $download = $null
    try {
      if ($ActivityWatchInstallerPath) {
        $vendor = (Resolve-Path -LiteralPath $ActivityWatchInstallerPath).ProviderPath
      } else {
        $download = Join-Path $env:TEMP ('UIC-ActivityWatch-' + [Guid]::NewGuid().ToString('N') + '.exe')
        Write-Host 'Downloading the official ActivityWatch installer.'
        $ProgressPreference = 'SilentlyContinue'
        Invoke-WebRequest -UseBasicParsing -Uri $activityWatchUrl -OutFile $download -TimeoutSec 600
        $vendor = $download
      }
      Assert-FileChecksum $vendor $activityWatchHash
      $vendorArgs = '/VERYSILENT /NORESTART /CURRENTUSER /TASKS=StartMenuEntry /DIR="{0}"' -f $appDir
      $install = Start-Process -FilePath $vendor -ArgumentList $vendorArgs -WindowStyle Hidden -Wait -PassThru
      if ($install.ExitCode -ne 0) { throw "ActivityWatch installer exited with code $($install.ExitCode)." }
    } finally {
      if ($download) { Remove-Item -LiteralPath $download -ErrorAction SilentlyContinue }
    }
  }
  if (!(Test-Path -LiteralPath $app -PathType Leaf)) { throw 'The ActivityWatch tray app was not found after setup.' }
  $startup = [Environment]::GetFolderPath('Startup')
  $shortcut = Join-Path $startup 'ActivityWatch.lnk'
  $runKey = Get-ItemProperty -LiteralPath 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Run' -Name ActivityWatch -ErrorAction SilentlyContinue
  if (!(Test-Path -LiteralPath $shortcut -PathType Leaf) -and !$runKey.ActivityWatch) {
    throw 'ActivityWatch start-at-login is disabled. Enable Start at login in its tray menu and rerun setup.'
  }
  if (!(Get-Process -Name 'aw-qt' -ErrorAction SilentlyContinue)) {
    Start-Process -FilePath $app -WorkingDirectory $appDir -WindowStyle Hidden
  }
  $deadline = [DateTime]::UtcNow.AddSeconds(60)
  do {
    try {
      $health = Invoke-RestMethod -Uri 'http://127.0.0.1:5600/api/0/info' -TimeoutSec 3 -MaximumRedirection 0
      $buckets = Invoke-RestMethod -Uri 'http://127.0.0.1:5600/api/0/buckets/' -TimeoutSec 3 -MaximumRedirection 0
      if ($health.version -eq 'v0.14.3' -and
          $buckets.PSObject.Properties["aw-watcher-window_$env:COMPUTERNAME"].Value.type -eq 'currentwindow' -and
          $buckets.PSObject.Properties["aw-watcher-afk_$env:COMPUTERNAME"].Value.type -eq 'afkstatus') {
        $listeners = Get-NetTCPConnection -LocalPort 5600 -State Listen
        if ($listeners | Where-Object { $_.LocalAddress -notin @('127.0.0.1', '::1') }) {
          throw 'ActivityWatch is exposed to the network. Set its server to loopback before setup.'
        }
        return
      }
    } catch {
      if ($_.Exception.Message -like 'ActivityWatch is exposed*') { throw }
    }
    Start-Sleep -Seconds 2
  } while ([DateTime]::UtcNow -lt $deadline)
  throw 'ActivityWatch app and idle buckets did not start on the local API.'
}

function Assert-Script([string]$source) {
  $tokens = $null
  $errors = $null
  [void][Management.Automation.Language.Parser]::ParseInput($source, [ref]$tokens, [ref]$errors)
  if ($errors.Count) { throw $errors[0].Message }
}

# The company code-signing certificate the signed release is checked against. build-signed-release.ps1
# refuses to build if this does not match the certificate it signs with.
$companyCertThumbprint = '1990F7044C7686F9B2769958976B6378C615F847'

# Signed release: make sure this laptop trusts the company certificate BEFORE any prompt that uses a
# one-time code. If not trusted yet, run the shipped trust-company-cert.ps1 once with admin approval
# (Windows asks for the admin password). Unsigned dev copies (no .cer next to this file) skip this.
function Ensure-CompanyTrust {
  $cer = Join-Path $PSScriptRoot 'USAIndiaCFO-CodeSigning.cer'
  $trustScript = Join-Path $PSScriptRoot 'trust-company-cert.ps1'
  if (!(Test-Path -LiteralPath $cer -PathType Leaf)) { return }
  $isTrusted = { (Test-Path "Cert:\LocalMachine\Root\$companyCertThumbprint") -and (Test-Path "Cert:\LocalMachine\TrustedPublisher\$companyCertThumbprint") }
  if (& $isTrusted) { Write-Host 'PASS: Company certificate is trusted on this laptop.'; return }
  if (!(Test-Path -LiteralPath $trustScript -PathType Leaf)) { throw 'trust-company-cert.ps1 is missing from the installer. Rebuild the installer.' }
  Write-Host 'This laptop does not trust the USAIndiaCFO company certificate yet. Windows will now ask for admin approval to trust it.'
  $trustArgs = "-NoProfile -ExecutionPolicy RemoteSigned -File `"$trustScript`" -Thumbprint $companyCertThumbprint -CerPath `"$cer`""
  $p = Start-Process -FilePath $shell -Verb RunAs -ArgumentList $trustArgs -Wait -PassThru
  if ($p.ExitCode -ne 0 -or -not (& $isTrusted)) { throw 'The company certificate could not be trusted. Ask the admin to approve the Windows prompt, then run the installer again.' }
  Write-Host 'PASS: Company certificate is now trusted on this laptop.'
}

function Read-PrivateText([string]$prompt) {
  $secure = Read-Host $prompt -AsSecureString
  $pointer = [Runtime.InteropServices.Marshal]::SecureStringToGlobalAllocUnicode($secure)
  try { [Runtime.InteropServices.Marshal]::PtrToStringUni($pointer) }
  finally {
    [Runtime.InteropServices.Marshal]::ZeroFreeGlobalAllocUnicode($pointer)
    $secure.Dispose()
  }
}

function Protect-Text([string]$value) {
  $bytes = [Text.Encoding]::UTF8.GetBytes($value)
  try { [Security.Cryptography.ProtectedData]::Protect($bytes, $null, 'CurrentUser') }
  finally { [Array]::Clear($bytes, 0, $bytes.Length) }
}

function Get-WorkTokenValue([string]$inputText) {
  $candidate = $inputText.Trim()
  if ($candidate -match '\A[0-9a-fA-F]{48}\z') { return $candidate.ToLowerInvariant() }
  $pattern = '(?i)(?:^|\s)-Token\s+(?:"([0-9a-f]{48})"|''([0-9a-f]{48})''|([0-9a-f]{48})(?=\s|$))'
  $matchesFound = [regex]::Matches($candidate, $pattern)
  if ($matchesFound.Count -eq 1) {
    foreach ($group in $matchesFound[0].Groups | Select-Object -Skip 1) {
      if ($group.Success) { return $group.Value.ToLowerInvariant() }
    }
  }
}

function Read-ProtectedWorkToken {
  while ($true) {
    $inputText = Read-PrivateText 'Paste the employee work token or the full Device setup command (blank cancels)'
    if ([string]::IsNullOrWhiteSpace($inputText)) { throw 'Setup cancelled before any changes.' }
    try { $workToken = Get-WorkTokenValue $inputText }
    finally { $inputText = $null }
    if (!$workToken) {
      Write-Warning 'No single 48-character work token was found. Copy the token or the complete command from Device setup.'
      continue
    }
    try {
      try {
        $gate = Invoke-RestMethod -Uri "$dashboard/api/worklog/gate" -Headers @{ 'x-work-token' = $workToken } -MaximumRedirection 0 -TimeoutSec 20
      } catch {
        $httpStatus = $_.Exception.Response.StatusCode
        if ($httpStatus -in @(401, 403)) {
          Write-Warning 'The dashboard rejected this work token. Ask the dashboard admin for the current token for this employee.'
          continue
        }
        throw 'The dashboard work-token check could not complete. Check the connection and retry setup.'
      }
      switch ($gate.status) {
        { $_ -in @('pending', 'done', 'before-window', 'no-training', 'not-ready') } {
          return ,([byte[]](Protect-Text $workToken))
        }
        'invalid-token' { Write-Warning 'Dashboard status: invalid-token. Ask the dashboard admin for the current token for this employee.' }
        'not-tracked' { Write-Warning 'Dashboard status: not-tracked. Select a tracked employee account in Device setup.' }
        'error' { throw 'Dashboard status: error. The dashboard could not check training. Retry when it is available.' }
        default { throw 'The dashboard did not return a recognized work-token status. Ask the dashboard team to check /api/worklog/gate.' }
      }
    } finally { $workToken = $null }
  }
}

function Ensure-Seb {
  if (Test-Path -LiteralPath $sebExe -PathType Leaf) {
    $version = (Get-Item -LiteralPath $sebExe).VersionInfo.FileVersion
    if ($version -ne $testedSebVersion) { throw "SEB $version is installed. This package was prepared for $testedSebVersion." }
    return
  }

  $download = $null
  try {
    if ($InstallerPath) {
      $bundle = (Resolve-Path -LiteralPath $InstallerPath).ProviderPath
    } else {
      $download = Join-Path $env:TEMP ("UIC-SEB-" + [Guid]::NewGuid().ToString('N') + '.exe')
      Write-Host 'Downloading the official Safe Exam Browser installer.'
      $ProgressPreference = 'SilentlyContinue'
      Invoke-WebRequest -UseBasicParsing -Uri $bundleUrl -OutFile $download -TimeoutSec 600
      $bundle = $download
    }
    Assert-VendorBundle $bundle
    $process = Start-Process -FilePath $bundle -Verb RunAs -ArgumentList '/quiet /norestart' -Wait -PassThru
    if ($process.ExitCode -in @(1641, 3010)) { throw 'SEB requires a restart. Restart Windows and rerun this setup.' }
    if ($process.ExitCode -ne 0) { throw "SEB installer exited with code $($process.ExitCode)." }
    if (!(Test-Path -LiteralPath $sebExe -PathType Leaf)) { throw 'SEB installation finished but its executable was not found.' }
    if ((Get-Item -LiteralPath $sebExe).VersionInfo.FileVersion -ne $testedSebVersion) {
      throw 'The installed SEB executable does not match the tested version.'
    }
  } finally {
    if ($download -and (Test-Path -LiteralPath $download)) {
      Remove-Item -LiteralPath $download -ErrorAction SilentlyContinue
    }
  }
}

# Read-only health report for this Windows user: what works, what does not, and what to do about it.
# Shown by Check (before any change) and at the end of Install. Never prints the work token or the
# enrollment; the token is only sent to the dashboard, as the activity bridge does.
function Write-Health([string]$level, [string]$text) {
  $color = switch ($level) { 'PASS' { 'Green' } 'FIXED' { 'Cyan' } 'INFO' { 'Gray' } 'WARN' { 'Yellow' } default { 'Red' } }
  if ($level -in @('FAIL', 'WARN')) { $script:healthIssues++ }
  Write-Host ("{0,-5} {1}" -f $level, $text) -ForegroundColor $color
}
function Get-InstalledRelease {
  if (Test-Path -LiteralPath $versionPath -PathType Leaf) { return ([IO.File]::ReadAllText($versionPath)).Trim() }
  if (Test-Path -LiteralPath $launcher -PathType Leaf) {
    $hit = Select-String -LiteralPath $launcher -Pattern "^\`$launcherVersion = '([0-9.]+)'" | Select-Object -First 1
    if ($hit) { return $hit.Matches[0].Groups[1].Value }
  }
  return $null
}
function Show-HealthReport {
  $script:healthIssues = 0
  Write-Host ''
  Write-Host "Health report for $($identity.Name) (setup release $releaseVersion)" -ForegroundColor White
  $installed = Get-InstalledRelease
  if ($installed) { Write-Health 'INFO' "Installed release: $installed." }
  elseif (Test-Path -LiteralPath $launcher) { Write-Health 'WARN' 'The installed launcher is older than automatic updates. Run this setup (Install) once; after that the laptop updates itself.' }

  if (Test-Path -LiteralPath $sebExe -PathType Leaf) {
    $v = (Get-Item -LiteralPath $sebExe).VersionInfo.FileVersion
    if ($v -eq $testedSebVersion) { Write-Health 'PASS' "Safe Exam Browser $v is installed." } else { Write-Health 'FAIL' "Safe Exam Browser $v is installed; this setup was tested with $testedSebVersion." }
  } else { Write-Health 'FAIL' 'Safe Exam Browser is not installed. Run Install.' }
  if (Test-Path -LiteralPath $profile) { Write-Health 'PASS' 'Kiosk profile (with the recovery password) is present.' } else { Write-Health 'FAIL' 'The kiosk profile is missing. Run Install (it asks for the recovery password).' }
  if (Test-Path -LiteralPath $credentialPath) { Write-Health 'PASS' 'SEB enrollment for this Windows user is present.' } else { Write-Health 'FAIL' 'SEB enrollment is missing. Run Install; it asks for a fresh code from /seb-code.' }
  if (Test-Path -LiteralPath $launcher) {
    $sig = Get-AuthenticodeSignature -LiteralPath $launcher
    if ($sig.Status -eq 'Valid') { Write-Health 'PASS' 'Training launcher is present and signed by the company.' }
    elseif ($sig.Status -eq 'NotSigned') { Write-Health 'INFO' 'Training launcher is present (unsigned development copy).' }
    else { Write-Health 'WARN' "Training launcher signature is $($sig.Status). Run Install to replace it." }
  } else { Write-Health 'FAIL' 'The training launcher file is missing (often removed by antivirus). Run Install to restore it, and check Seqrite detection history.' }

  $task = Get-ScheduledTask -TaskName $sebTask -ErrorAction SilentlyContinue
  if ($task) {
    $times = @($task.Triggers | Where-Object { $_.StartBoundary } | ForEach-Object { ([DateTime]$_.StartBoundary).ToString('HH:mm') })
    if ($times -contains '09:00' -and $times -contains '09:05') { Write-Health 'PASS' "Training task: at sign-in and daily at $($times -join ' and ') (laptop clock), limit $($task.Settings.ExecutionTimeLimit)." }
    else { Write-Health 'WARN' "Training task triggers are $($times -join ', '). Run Install to update the task." }
    $info = Get-ScheduledTaskInfo -TaskName $sebTask -ErrorAction SilentlyContinue
    if ($info -and $info.LastRunTime -and $info.LastRunTime.Year -gt 2000) {
      $meaning = switch ($info.LastTaskResult) {
        0 { 'finished normally' }
        1 { 'stopped on a setup problem (see SEB-STARTUP.log below)' }
        2 { 'could not reach the dashboard (network); it retries at the next check' }
        267009 { 'is running now' }
        267011 { 'has not run yet' }
        267014 { 'was stopped by its time limit' }
        default { "ended with code $($info.LastTaskResult)" }
      }
      $level = if ($info.LastTaskResult -in @(0, 267009, 267011)) { 'PASS' } elseif ($info.LastTaskResult -eq 2) { 'WARN' } else { 'FAIL' }
      Write-Health $level "Last training check $($info.LastRunTime.ToString('yyyy-MM-dd HH:mm')): $meaning."
    } else { Write-Health 'INFO' 'The training task has not run yet (it runs at the next sign-in, 09:00 or 09:05).' }
  } else { Write-Health 'FAIL' 'The training task is missing. Run Install.' }

  if ($noActivityWatch) { Write-Health 'INFO' '32-bit Windows: no ActivityWatch, so no automatic timesheet for this laptop.' }
  else {
    $wt = Get-ScheduledTask -TaskName $watcherTask -ErrorAction SilentlyContinue
    if (-not $wt) { Write-Health 'FAIL' 'The ActivityWatch bridge task is missing. Run Install.' }
    elseif ($wt.State -eq 'Running') { Write-Health 'PASS' 'ActivityWatch bridge is running.' }
    else { Write-Health 'WARN' "ActivityWatch bridge task is $($wt.State). Install starts it again." }
    if (Get-Process -Name 'aw-qt' -ErrorAction SilentlyContinue) { Write-Health 'PASS' 'ActivityWatch is running.' } else { Write-Health 'WARN' 'ActivityWatch is not running. Start it from the Start menu (it starts by itself at sign-in).' }
  }

  $reachable = $false
  try {
    $v = Invoke-RestMethod -Uri "$dashboard/api/seb/version" -TimeoutSec 15
    $reachable = $true
    Write-Health 'PASS' "Dashboard reachable (build $($v.build))."
  } catch { Write-Health 'FAIL' "The dashboard could not be reached: $($_.Exception.Message). Check the internet connection." }

  if ($reachable -and (Test-Path -LiteralPath $tokenPath -PathType Leaf)) {
    $workToken = $null
    try {
      Add-Type -AssemblyName System.Security
      $workToken = [Text.Encoding]::UTF8.GetString([Security.Cryptography.ProtectedData]::Unprotect([IO.File]::ReadAllBytes($tokenPath), $null, 'CurrentUser'))
      $gate = Invoke-RestMethod -Uri "$dashboard/api/worklog/gate" -Headers @{ 'x-work-token' = $workToken } -MaximumRedirection 0 -TimeoutSec 20
      switch ($gate.status) {
        'pending' { Write-Health 'PASS' 'Training today: due now. SEB opens at the next check (sign-in, 09:00 or 09:05 IST).' }
        'done' { Write-Health 'PASS' "Training today: finished." }
        'before-window' { Write-Health 'PASS' 'Training today: opens at 09:00 IST.' }
        'no-training' { Write-Health 'PASS' 'Training today: none scheduled.' }
        'not-ready' { Write-Health 'WARN' "Training today: the dashboard has no lessons ready for this person yet. This is fixed on the dashboard (lesson preparation), not on this laptop: tell the admin." }
        'not-tracked' { Write-Health 'WARN' 'This person is not a tracked employee on the dashboard (check Device setup).' }
        'invalid-token' { Write-Health 'FAIL' 'The dashboard does not recognise this laptop''s work token. Run -Mode Remove, then Install with the current token.' }
        default { Write-Health 'WARN' "The dashboard could not check today's training (status: $($gate.status))." }
      }
    } catch {
      $code = $null
      try { $code = [int]$_.Exception.Response.StatusCode } catch { $code = $null }
      if ($code -in @(401, 403)) { Write-Health 'FAIL' 'The dashboard rejected this laptop''s work token. Run -Mode Remove, then Install with the current token.' }
      else { Write-Health 'WARN' "Today's training status could not be read: $($_.Exception.Message)" }
    } finally { $workToken = $null }
  }

  if ($reachable) {
    try {
      $published = Invoke-RestMethod -Uri "$dashboard/api/seb/device-release" -TimeoutSec 15
      if (-not $published.version) { Write-Health 'INFO' 'No release is published on the dashboard yet (automatic updates start once one is).' }
      elseif ($installed -and ([version]([string]$published.version) -gt [version]$installed)) { Write-Health 'INFO' "Release $($published.version) is published; this laptop installs it at its next scheduled check." }
      else { Write-Health 'PASS' "Up to date with the published release ($($published.version))." }
    } catch { Write-Health 'INFO' 'The update channel did not answer (the dashboard may not have it yet).' }
  }

  if (Test-Path -LiteralPath $launcherLog -PathType Leaf) {
    Write-Host 'Last lines of SEB-STARTUP.log:' -ForegroundColor Gray
    Get-Content -LiteralPath $launcherLog -Tail 8 | ForEach-Object { Write-Host "      $_" -ForegroundColor Gray }
  }
  if ($script:healthIssues) { Write-Host "$($script:healthIssues) item(s) above need attention." -ForegroundColor Yellow }
  else { Write-Host 'All checks passed.' -ForegroundColor Green }
}

$common = '-NoProfile -NonInteractive -WindowStyle Hidden -ExecutionPolicy RemoteSigned'
$launcherArgs = "$common -File `"$launcher`" -Dashboard `"$dashboard`" -SebConfig `"$profile`" -Automatic -PilotLog `"$launcherLog`""
$watcherArgs = "$common -File `"$watcher`""
$sebXml = New-TaskXml 'USAIndiaCFO training at sign-in and at 09:00 and 09:05 IST.' $launcherArgs $true
$watcherXml = New-TaskXml 'USAIndiaCFO ActivityWatch dashboard bridge at sign-in.' $watcherArgs $false

if ($Mode -eq 'Check') {
  Assert-Script $launcherSource
  Assert-Script $watcherSource
  if ($launcherSource -notmatch ("(?m)^\`$launcherVersion = '" + [regex]::Escape($releaseVersion) + "'")) { throw "The launcher's version does not match `$releaseVersion ($releaseVersion)." }
  if ($launcherSource -notmatch ("(?m)^\`$pinnedThumbprint = '" + $companyCertThumbprint + "'")) { throw "The launcher's pinned certificate does not match `$companyCertThumbprint." }
  [xml]$parsedProfile = $profileSource
  [xml]$parsedSeb = $sebXml
  [xml]$parsedWatcher = $watcherXml
  if ($parsedProfile.plist.dict.string -notcontains "$dashboard/seb/quit" -or
      $parsedProfile.plist.dict.string -notcontains '__ADMIN_QUIT_HASH__') { throw 'The kiosk profile did not pass its configuration check.' }
  if ($parsedSeb.Task.Triggers.LogonTrigger.UserId -ne $sid -or
      $parsedWatcher.Task.Triggers.LogonTrigger.UserId -ne $sid -or
      -not (@($parsedSeb.Task.Triggers.CalendarTrigger | ForEach-Object { $_.StartBoundary }) -match 'T09:00:00\+05:30$') -or
      -not (@($parsedSeb.Task.Triggers.CalendarTrigger | ForEach-Object { $_.StartBoundary }) -match 'T09:05:00\+05:30$') -or
      $parsedWatcher.Task.Triggers.CalendarTrigger) { throw 'The scheduled task checks failed.' }
  $edition = Get-ItemPropertyValue 'HKLM:\SOFTWARE\Microsoft\Windows NT\CurrentVersion' -Name EditionID
  Write-Host "Windows edition: $edition"
  if ($noActivityWatch) { Write-Host '32-bit Windows: training + SEB + Check In only (no ActivityWatch, no automatic timesheet).' } else { Write-Host '64-bit Windows: full setup (training, SEB, Check In, ActivityWatch timesheet).' }
  Write-Host "PASS: Release $releaseVersion. Launcher and watcher syntax, version, pinned certificate, quit profile, and per-user task definitions."
  if ($InstallerPath) {
    Assert-VendorBundle $InstallerPath
    Write-Host 'PASS: Official SEB installer checksum and signature.'
  }
  if ($ActivityWatchInstallerPath) {
    Assert-FileChecksum $ActivityWatchInstallerPath $activityWatchHash
    Write-Host 'PASS: Official ActivityWatch installer checksum.'
  }
  if (Test-Path -LiteralPath $sebExe -PathType Leaf) {
    Write-Host "Installed SEB: $((Get-Item -LiteralPath $sebExe).VersionInfo.FileVersion)"
  } else { Write-Host 'SEB is not installed yet.' }
  if (Get-ScheduledTask -TaskName $sebTask -ErrorAction SilentlyContinue) { Show-HealthReport }
  Write-Host 'Check mode finished. No software, tasks or credentials were installed or changed.'
  return
}

foreach ($command in @('Get-ScheduledTask', 'Register-ScheduledTask', 'Unregister-ScheduledTask', 'Start-ScheduledTask', 'Stop-ScheduledTask')) {
  [void](Get-Command $command)
}

if ($Mode -eq 'Remove') {
  foreach ($name in $taskNames) {
    if (Get-ScheduledTask -TaskName $name -ErrorAction SilentlyContinue) {
      Stop-ScheduledTask -TaskName $name -ErrorAction SilentlyContinue
      Unregister-ScheduledTask -TaskName $name -Confirm:$false
    }
  }
  Write-Host 'Scheduled training and the dashboard reporting bridge were removed for this Windows user.'
  Write-Host 'To stop ActivityWatch local collection, quit it and turn off Start at login in its tray menu.'
  return
}

if ([Diagnostics.Process]::GetCurrentProcess().SessionId -eq 0 -or $identity.Name -match '\\CodexSandbox') {
  throw 'Open PowerShell in the intended employee Windows session, then run Install.'
}

# A runtime script (the launcher or the ActivityWatch bridge) as this release ships it. A signed release
# ships signed copies next to this file: they must be validly signed by the pinned company certificate
# and carry the same text as the embedded source. Returns that signed copy's path, or $null for an
# unsigned development copy (the embedded source is written instead), which an automatic update refuses.
function Get-VerifiedScript([string]$target, [string]$source, [switch]$Unattended) {
  $name = Split-Path -Leaf $target
  $signedCopy = Join-Path $PSScriptRoot $name
  if (!(Test-Path -LiteralPath $signedCopy -PathType Leaf)) {
    if ($Unattended) { throw "$name is missing from the release. An automatic update installs signed releases only." }
    return $null
  }
  $sig = Get-AuthenticodeSignature -LiteralPath $signedCopy
  if ($sig.Status -ne 'Valid') { throw "$name signature is $($sig.Status). Install the company certificate first (trust-company-cert.ps1)." }
  if ($sig.SignerCertificate.Thumbprint -ne $companyCertThumbprint) { throw "$name is signed by a different certificate than the company's." }
  $body = ([IO.File]::ReadAllText($signedCopy) -split '\r?\n# SIG # Begin signature block')[0]
  if (($body -replace '\r\n', "`n").TrimEnd() -ne ($source -replace '\r\n', "`n").TrimEnd()) {
    throw "$name does not match this setup version. Rebuild with build-signed-release.ps1."
  }
  return $signedCopy
}
function Install-RuntimeScript([string]$target, [string]$source, [AllowNull()][string]$signedCopy) {
  if ($signedCopy) { Copy-Item -LiteralPath $signedCopy -Destination $target -Force }
  else { [IO.File]::WriteAllText($target, $source) }
}

# Update in place: an installed laptop gets this release's training launcher, ActivityWatch bridge script
# and training task without asking for anything again. The enrollment, the kiosk profile (with its
# recovery password), the work token and ActivityWatch's settings are kept exactly as they are. Every
# file is verified first and the task is re-registered (with -Force, so a check in progress or an open SEB
# is never stopped) before any file is replaced, so a failure leaves the laptop on its current release.
# A running bridge picks up its new script at the next sign-in. -Unattended: the launcher's automatic
# update (no prompts, signed releases only).
function Update-Training([switch]$Unattended) {
  Assert-Script $launcherSource
  Assert-Script $watcherSource
  if (-not $Unattended) { Ensure-CompanyTrust }
  $updateBridge = -not $noActivityWatch -and (Test-Path -LiteralPath $watcher)
  $launcherCopy = Get-VerifiedScript $launcher $launcherSource -Unattended:$Unattended
  $bridgeCopy = if ($updateBridge) { Get-VerifiedScript $watcher $watcherSource -Unattended:$Unattended } else { $null }
  [void][IO.Directory]::CreateDirectory($installDir)
  [void](Register-ScheduledTask -TaskName $sebTask -Xml $sebXml -Force)
  Install-RuntimeScript $launcher $launcherSource $launcherCopy
  if ($updateBridge) { Install-RuntimeScript $watcher $watcherSource $bridgeCopy }
  [IO.File]::WriteAllText($versionPath, $releaseVersion)
  $task = Get-ScheduledTask -TaskName $sebTask
  $times = @($task.Triggers | Where-Object { $_.StartBoundary } | ForEach-Object { ([DateTime]$_.StartBoundary).ToString('HH:mm') })
  Write-Host "PASS: Training launcher is release $releaseVersion and its task is registered (sign-in, daily $($times -join ' and '), time limit $($task.Settings.ExecutionTimeLimit))."
}

# The ActivityWatch bridge task should always be running for this user; start it if it is not.
function Repair-Bridge {
  if ($noActivityWatch) { return }
  $t = Get-ScheduledTask -TaskName $watcherTask -ErrorAction SilentlyContinue
  if ($t -and $t.State -ne 'Running') {
    Start-ScheduledTask -TaskName $watcherTask
    Write-Host 'FIXED: The ActivityWatch bridge was not running; it was started.' -ForegroundColor Cyan
  }
}

$existing = @($taskNames | Where-Object { Get-ScheduledTask -TaskName $_ -ErrorAction SilentlyContinue })
$hasEnrollment = (Test-Path -LiteralPath $credentialPath) -and (Test-Path -LiteralPath $profile)
$watcherReady = $noActivityWatch -or ((Get-ScheduledTask -TaskName $watcherTask -ErrorAction SilentlyContinue) -and (Test-Path -LiteralPath $tokenPath) -and (Test-Path -LiteralPath $watcher))
# Automatic update, started by the installed launcher after a scheduled check: no prompts at all.
if ($Mode -eq 'Update') {
  if (-not ((Get-ScheduledTask -TaskName $sebTask -ErrorAction SilentlyContinue) -and $watcherReady -and $hasEnrollment)) {
    Write-Host 'Update skipped: this laptop is not fully set up. Run the setup file (Install) once.'
    exit 3
  }
  Update-Training -Unattended
  Write-Host "Updated to release $releaseVersion."
  exit 0
}
if ($existing.Count -eq $taskNames.Count -and $watcherReady -and $hasEnrollment -and (Test-Path -LiteralPath $launcher)) {
  Write-Host "Training and the activity watcher are already configured for this Windows user. Updating them to release $releaseVersion and checking everything."
  Update-Training
  Repair-Bridge
  Write-Host 'The enrollment, recovery password, work token and ActivityWatch settings were kept. No restart is needed.'
  Show-HealthReport
  return
}
# Only the training part is missing or broken (the launcher file or its task), with the enrollment and
# kiosk profile still present: repair it in place instead of asking for a full remove and reinstall.
if ($existing.Count -and $watcherReady -and $hasEnrollment) {
  Write-Host 'FIXED: The training launcher or its task was missing; repairing it in place.' -ForegroundColor Cyan
  Update-Training
  Repair-Bridge
  Write-Host 'The enrollment, recovery password, work token and ActivityWatch settings were kept.'
  Show-HealthReport
  return
}
# Anything else that is half set up (the enrollment, the kiosk profile, the work token or the bridge is
# missing): remove the old tasks and run the full setup below again. An existing enrollment is kept.
if ($existing.Count) {
  Write-Host 'A partial setup was found (the enrollment, the kiosk profile, the work token or the activity bridge is missing). Its tasks are removed and the full setup runs again; an existing enrollment is kept.' -ForegroundColor Yellow
  foreach ($name in $existing) {
    Stop-ScheduledTask -TaskName $name -ErrorAction SilentlyContinue
    Unregister-ScheduledTask -TaskName $name -Confirm:$false
  }
}
$legacyTask = Get-ScheduledTask -TaskName $legacyWatcherTask -ErrorAction SilentlyContinue
if ($legacyTask -and $legacyTask.State -ne 'Disabled') {
  throw 'The legacy watcher task is still enabled. Review and disable it before installing ActivityWatch to prevent double reporting.'
}

Write-Host "Setting up the Windows account $($identity.Name). Use the same employee for dashboard enrollment and the work token."
$consentReply = Read-Host 'Has the employee accepted attendance and app-usage consent in the dashboard? Type yes to continue'
if ($consentReply.Trim() -ine 'yes') {
  Write-Host 'Setup cancelled before making changes.'
  return
}

Ensure-CompanyTrust
Assert-Script $launcherSource
Assert-Script $watcherSource
Add-Type -AssemblyName System.Security
$protectedToken = Read-ProtectedWorkToken

while ($true) {
  $password = Read-PrivateText 'Admin SEB recovery password (12 or more characters, blank cancels)'
  if ([string]::IsNullOrEmpty($password)) { throw 'Setup cancelled before any changes.' }
  if ($password.Length -lt 12) {
    Write-Warning 'Enter at least 12 characters.'
    continue
  }
  if ($password -ceq (Read-PrivateText 'Confirm the admin recovery password')) { break }
  Write-Warning 'The entries differ. Enter the same recovery password twice, including capitalization.'
}
$sha = [Security.Cryptography.SHA256]::Create()
$passwordBytes = [Text.Encoding]::UTF8.GetBytes($password)
try { $quitHash = [BitConverter]::ToString($sha.ComputeHash($passwordBytes)).Replace('-', '') }
finally {
  $sha.Dispose()
  [Array]::Clear($passwordBytes, 0, $passwordBytes.Length)
  $password = $null
}

Ensure-Seb
if ($noActivityWatch) {
  Write-Warning '32-bit Windows: ActivityWatch has no 32-bit version. Installing training, SEB and Check In only; this laptop will not report activity for the Zoho timesheet.'
} else {
  Ensure-ActivityWatch
}

$newCredential = !(Test-Path -LiteralPath $credentialPath -PathType Leaf)
if ($newCredential) {
  Write-Host "In a normal browser, sign in as the employee and get a fresh code at $dashboard/seb-code."
  $code = (Read-PrivateText 'Enter the one-time SEB enrollment code').Trim()
  if (!$code) { throw 'A one-time SEB code is required.' }
  try {
    $body = @{ code = $code; windowsUser = $sid; enroll = $true; label = $env:COMPUTERNAME } | ConvertTo-Json -Compress
    $result = Invoke-RestMethod -Method Post -Uri "$dashboard/api/seb/check-in" -ContentType 'application/json' -Body $body -MaximumRedirection 0 -TimeoutSec 20
    if (!$result.enrollment.id -or !$result.enrollment.secret) { throw 'The dashboard did not confirm enrollment.' }
    $credential = @{ id = $result.enrollment.id; secret = $result.enrollment.secret } | ConvertTo-Json -Compress
    $protectedEnrollment = [Convert]::ToBase64String((Protect-Text $credential))
  } finally {
    $code = $null
    $body = $null
    $credential = $null
    $result = $null
  }
}

$createdTasks = [Collections.Generic.List[string]]::new()
try {
  [void][IO.Directory]::CreateDirectory($installDir)
  # Signed release: build-signed-release.ps1 ships Authenticode-signed copies of these two scripts next
  # to this file (same content as the sources above). Install those so Windows and Seqrite see the
  # company signature; otherwise (unsigned dev copy) write the embedded sources as before.
  Install-RuntimeScript $launcher $launcherSource (Get-VerifiedScript $launcher $launcherSource)
  Install-RuntimeScript $watcher $watcherSource (Get-VerifiedScript $watcher $watcherSource)
  [IO.File]::WriteAllText($versionPath, $releaseVersion)
  if (-not $noActivityWatch) {
    & $shell -NoProfile -NonInteractive -ExecutionPolicy RemoteSigned -File $watcher -Check
    if ($LASTEXITCODE -ne 0) { throw 'ActivityWatch app-only data check failed.' }
  }
  [IO.File]::WriteAllText($profile, $profileSource.Replace('__ADMIN_QUIT_HASH__', $quitHash))
  if ($newCredential) {
    [IO.File]::WriteAllText($credentialPath, $protectedEnrollment)
  }
  if (-not $noActivityWatch) {
  [IO.File]::WriteAllBytes($tokenPath, $protectedToken)
  [void](Register-ScheduledTask -TaskName $watcherTask -Xml $watcherXml)
  $createdTasks.Add($watcherTask)
  Start-ScheduledTask -TaskName $watcherTask
  $startupDeadline = [DateTime]::UtcNow.AddSeconds(25)
  do {
    if (!(Test-Path -LiteralPath $watcher -PathType Leaf)) {
      throw 'The watcher file disappeared after setup wrote it. Ask IT to check the endpoint protection log.'
    }
    if ((Get-ScheduledTask -TaskName $watcherTask).State -eq 'Running' -and
        (Test-Path -LiteralPath $watcherLog -PathType Leaf) -and
        (Select-String -LiteralPath $watcherLog -Pattern 'ActivityWatch bridge started' -Quiet)) { break }
    if ([DateTime]::UtcNow -ge $startupDeadline) {
      throw 'The watcher did not start. Check its Task Scheduler result before continuing with training setup.'
    }
    Start-Sleep -Seconds 1
  } while ($true)
  }
  [void](Register-ScheduledTask -TaskName $sebTask -Xml $sebXml)
  $createdTasks.Add($sebTask)
} catch {
  foreach ($name in $createdTasks) {
    Stop-ScheduledTask -TaskName $name -ErrorAction SilentlyContinue
    Unregister-ScheduledTask -TaskName $name -Confirm:$false -ErrorAction SilentlyContinue
  }
  # Preserve enrollment so a retry can reuse the link already created on the dashboard.
  if (Test-Path -LiteralPath $tokenPath) { Remove-Item -LiteralPath $tokenPath -ErrorAction SilentlyContinue }
  throw
}

if ($noActivityWatch) {
  Write-Host 'Setup registered the training task for this employee (32-bit Windows: no activity watcher, no automatic timesheet).'
  Write-Host 'Training checks at the next sign-in and daily at 09:00 and 09:05 IST.'
} else {
  Write-Host 'Setup registered the watcher and training tasks for this employee.'
  Write-Host 'ActivityWatch bridge started. Training checks at the next sign-in and daily at 09:00 IST.'
}
Show-HealthReport
Write-Host 'Save your work and restart once to verify this Windows account starts the expected components.'

# SIG # Begin signature block
# MIId/AYJKoZIhvcNAQcCoIId7TCCHekCAQExDzANBglghkgBZQMEAgEFADB5Bgor
# BgEEAYI3AgEEoGswaTA0BgorBgEEAYI3AgEeMCYCAwEAAAQQH8w7YFlLCE63JNLG
# KX7zUQIBAAIBAAIBAAIBAAIBADAxMA0GCWCGSAFlAwQCAQUABCDHf/4HiuPghDZj
# dDRn/UkcuXBvp5z9LU5fV0ZQpJ/3UqCCF6AwggRiMIICyqADAgECAhAj3zvaEFxV
# vUKuFX6gm2P5MA0GCSqGSIb3DQEBCwUAMEIxFDASBgNVBAoMC1VTQUluZGlhQ0ZP
# MSowKAYDVQQDDCFVU0FJbmRpYUNGTyBJbnRlcm5hbCBDb2RlIFNpZ25pbmcwHhcN
# MjYxMTI1MDgxMjU5WhcNMzExMTI1MDgyMjU1WjBCMRQwEgYDVQQKDAtVU0FJbmRp
# YUNGTzEqMCgGA1UEAwwhVVNBSW5kaWFDRk8gSW50ZXJuYWwgQ29kZSBTaWduaW5n
# MIIBojANBgkqhkiG9w0BAQEFAAOCAY8AMIIBigKCAYEAwLiQth5Zrff48na6/N3k
# iP5ihjtBEpHT1qA7sYfqLWWezlieGld0Ikldm2+k13Eoyer/qBlvcqAkWF2eCzSX
# aHB5rBKxOaR96Pdk+jSjxdUgMs4mORGqEu16ATrgZXOOglyBmdc1vs/lVR9FbGsj
# s5kH/vClcmDdWHa5j1VEMS+fBNaoTMd0FD65x+1lg6syMaSfJqVy/0a39vTOye47
# PxrpBDT9VLesb6pfx+VjmfK7SgJt40xuwK6dw5FGSuHgoPZxxJAms7WEuJ78n9Wv
# J+0CU3YHH3sGe4ZhNC4/umc57GZfmMoi9MPhNugwswZzsUuRQom9hoLnfAG7Gf6e
# KqAJx+Isxr4snRUg4ylEViyazlWGZtlJduDucXy5KQtbsuZU1XnD3fxIdIVSGL6b
# jsC1O8GIvFIT+ZBvIc3hpEDc5ADICrH/biSYLqBnW/1BvhPwSv/JAFb/SqLk+LE3
# 1bsPV/x/eaqbQjOPiCIS/teon2zQZ4HprsB9/Rg96hU1AgMBAAGjVDBSMA4GA1Ud
# DwEB/wQEAwIHgDATBgNVHSUEDDAKBggrBgEFBQcDAzAMBgNVHRMBAf8EAjAAMB0G
# A1UdDgQWBBSFe6TEti9OY/q7KSIjz+elPqbPKzANBgkqhkiG9w0BAQsFAAOCAYEA
# o72LuQYx6fySSVHu4veTXvqByEXQ/Zx0OM++Z2BQ5otH7xACq2CJhyI9JygUNCm3
# b3xncCZc75VG4OMLQSgHsYT1Fe4a4e+9PZ7DGWhep3mEO+F6RkYltr6pFbwzVmFd
# 3arbeUnoOZgso5VcYRKfPjkCgc4bfE55+1iwYtjyCjVdZ/0UkdNDidiMPR4DIJ4c
# ofCu3IxKpEW8VEGpOTYs+eEJiEZIJxIXP/Rt4zTZ7+FSdoqJ3xdr2fhkNVNUmLaQ
# CUIDd4LM1g0n2H/HxRaUcdVj4OwZv7rQXlCF0L9XZ0sPEBwkbhyrxzW8XFqUmIrS
# SoU1Zw798O08oAKTBH1DRTdFsLTd7B5U/m1XIaSuARLpZ3hH9/d43eck2aKVA0wt
# BX7AZXTgr7nY1yNQs8zftvlqaCQahcVkpGJyaKTA7rF1K7MvvYYXXPVOyyDOHP5m
# zGlFBNyUufbyBmRb0pRa1zUS2847BJlF/b8xuaP53sKWFl7UXCHr9ngQA8VBCVTV
# MIIFjTCCBHWgAwIBAgIQDpsYjvnQLefv21DiCEAYWjANBgkqhkiG9w0BAQwFADBl
# MQswCQYDVQQGEwJVUzEVMBMGA1UEChMMRGlnaUNlcnQgSW5jMRkwFwYDVQQLExB3
# d3cuZGlnaWNlcnQuY29tMSQwIgYDVQQDExtEaWdpQ2VydCBBc3N1cmVkIElEIFJv
# b3QgQ0EwHhcNMjIwODAxMDAwMDAwWhcNMzExMTA5MjM1OTU5WjBiMQswCQYDVQQG
# EwJVUzEVMBMGA1UEChMMRGlnaUNlcnQgSW5jMRkwFwYDVQQLExB3d3cuZGlnaWNl
# cnQuY29tMSEwHwYDVQQDExhEaWdpQ2VydCBUcnVzdGVkIFJvb3QgRzQwggIiMA0G
# CSqGSIb3DQEBAQUAA4ICDwAwggIKAoICAQC/5pBzaN675F1KPDAiMGkz7MKnJS7J
# IT3yithZwuEppz1Yq3aaza57G4QNxDAf8xukOBbrVsaXbR2rsnnyyhHS5F/WBTxS
# D1Ifxp4VpX6+n6lXFllVcq9ok3DCsrp1mWpzMpTREEQQLt+C8weE5nQ7bXHiLQwb
# 7iDVySAdYyktzuxeTsiT+CFhmzTrBcZe7FsavOvJz82sNEBfsXpm7nfISKhmV1ef
# VFiODCu3T6cw2Vbuyntd463JT17lNecxy9qTXtyOj4DatpGYQJB5w3jHtrHEtWoY
# OAMQjdjUN6QuBX2I9YI+EJFwq1WCQTLX2wRzKm6RAXwhTNS8rhsDdV14Ztk6MUSa
# M0C/CNdaSaTC5qmgZ92kJ7yhTzm1EVgX9yRcRo9k98FpiHaYdj1ZXUJ2h4mXaXpI
# 8OCiEhtmmnTK3kse5w5jrubU75KSOp493ADkRSWJtppEGSt+wJS00mFt6zPZxd9L
# BADMfRyVw4/3IbKyEbe7f/LVjHAsQWCqsWMYRJUadmJ+9oCw++hkpjPRiQfhvbfm
# Q6QYuKZ3AeEPlAwhHbJUKSWJbOUOUlFHdL4mrLZBdd56rF+NP8m800ERElvlEFDr
# McXKchYiCd98THU/Y+whX8QgUWtvsauGi0/C1kVfnSD8oR7FwI+isX4KJpn15Gkv
# mB0t9dmpsh3lGwIDAQABo4IBOjCCATYwDwYDVR0TAQH/BAUwAwEB/zAdBgNVHQ4E
# FgQU7NfjgtJxXWRM3y5nP+e6mK4cD08wHwYDVR0jBBgwFoAUReuir/SSy4IxLVGL
# p6chnfNtyA8wDgYDVR0PAQH/BAQDAgGGMHkGCCsGAQUFBwEBBG0wazAkBggrBgEF
# BQcwAYYYaHR0cDovL29jc3AuZGlnaWNlcnQuY29tMEMGCCsGAQUFBzAChjdodHRw
# Oi8vY2FjZXJ0cy5kaWdpY2VydC5jb20vRGlnaUNlcnRBc3N1cmVkSURSb290Q0Eu
# Y3J0MEUGA1UdHwQ+MDwwOqA4oDaGNGh0dHA6Ly9jcmwzLmRpZ2ljZXJ0LmNvbS9E
# aWdpQ2VydEFzc3VyZWRJRFJvb3RDQS5jcmwwEQYDVR0gBAowCDAGBgRVHSAAMA0G
# CSqGSIb3DQEBDAUAA4IBAQBwoL9DXFXnOF+go3QbPbYW1/e/Vwe9mqyhhyzshV6p
# Grsi+IcaaVQi7aSId229GhT0E0p6Ly23OO/0/4C5+KH38nLeJLxSA8hO0Cre+i1W
# z/n096wwepqLsl7Uz9FDRJtDIeuWcqFItJnLnU+nBgMTdydE1Od/6Fmo8L8vC6bp
# 8jQ87PcDx4eo0kxAGTVGamlUsLihVo7spNU96LHc/RzY9HdaXFSMb++hUD38dglo
# hJ9vytsgjTVgHAIDyyCwrFigDkBjxZgiwbJZ9VVrzyerbHbObyMt9H5xaiNrIv8S
# uFQtJ37YOtnwtoeW/VvRXKwYw02fc7cBqZ9Xql4o4rmUMIIGtDCCBJygAwIBAgIQ
# DcesVwX/IZkuQEMiDDpJhjANBgkqhkiG9w0BAQsFADBiMQswCQYDVQQGEwJVUzEV
# MBMGA1UEChMMRGlnaUNlcnQgSW5jMRkwFwYDVQQLExB3d3cuZGlnaWNlcnQuY29t
# MSEwHwYDVQQDExhEaWdpQ2VydCBUcnVzdGVkIFJvb3QgRzQwHhcNMjUwNTA3MDAw
# MDAwWhcNMzgwMTE0MjM1OTU5WjBpMQswCQYDVQQGEwJVUzEXMBUGA1UEChMORGln
# aUNlcnQsIEluYy4xQTA/BgNVBAMTOERpZ2lDZXJ0IFRydXN0ZWQgRzQgVGltZVN0
# YW1waW5nIFJTQTQwOTYgU0hBMjU2IDIwMjUgQ0ExMIICIjANBgkqhkiG9w0BAQEF
# AAOCAg8AMIICCgKCAgEAtHgx0wqYQXK+PEbAHKx126NGaHS0URedTa2NDZS1mZaD
# LFTtQ2oRjzUXMmxCqvkbsDpz4aH+qbxeLho8I6jY3xL1IusLopuW2qftJYJaDNs1
# +JH7Z+QdSKWM06qchUP+AbdJgMQB3h2DZ0Mal5kYp77jYMVQXSZH++0trj6Ao+xh
# /AS7sQRuQL37QXbDhAktVJMQbzIBHYJBYgzWIjk8eDrYhXDEpKk7RdoX0M980EpL
# tlrNyHw0Xm+nt5pnYJU3Gmq6bNMI1I7Gb5IBZK4ivbVCiZv7PNBYqHEpNVWC2ZQ8
# BbfnFRQVESYOszFI2Wv82wnJRfN20VRS3hpLgIR4hjzL0hpoYGk81coWJ+KdPvMv
# aB0WkE/2qHxJ0ucS638ZxqU14lDnki7CcoKCz6eum5A19WZQHkqUJfdkDjHkccpL
# 6uoG8pbF0LJAQQZxst7VvwDDjAmSFTUms+wV/FbWBqi7fTJnjq3hj0XbQcd8hjj/
# q8d6ylgxCZSKi17yVp2NL+cnT6Toy+rN+nM8M7LnLqCrO2JP3oW//1sfuZDKiDEb
# 1AQ8es9Xr/u6bDTnYCTKIsDq1BtmXUqEG1NqzJKS4kOmxkYp2WyODi7vQTCBZtVF
# JfVZ3j7OgWmnhFr4yUozZtqgPrHRVHhGNKlYzyjlroPxul+bgIspzOwbtmsgY1MC
# AwEAAaOCAV0wggFZMBIGA1UdEwEB/wQIMAYBAf8CAQAwHQYDVR0OBBYEFO9vU0rp
# 5AZ8esrikFb2L9RJ7MtOMB8GA1UdIwQYMBaAFOzX44LScV1kTN8uZz/nupiuHA9P
# MA4GA1UdDwEB/wQEAwIBhjATBgNVHSUEDDAKBggrBgEFBQcDCDB3BggrBgEFBQcB
# AQRrMGkwJAYIKwYBBQUHMAGGGGh0dHA6Ly9vY3NwLmRpZ2ljZXJ0LmNvbTBBBggr
# BgEFBQcwAoY1aHR0cDovL2NhY2VydHMuZGlnaWNlcnQuY29tL0RpZ2lDZXJ0VHJ1
# c3RlZFJvb3RHNC5jcnQwQwYDVR0fBDwwOjA4oDagNIYyaHR0cDovL2NybDMuZGln
# aWNlcnQuY29tL0RpZ2lDZXJ0VHJ1c3RlZFJvb3RHNC5jcmwwIAYDVR0gBBkwFzAI
# BgZngQwBBAIwCwYJYIZIAYb9bAcBMA0GCSqGSIb3DQEBCwUAA4ICAQAXzvsWgBz+
# Bz0RdnEwvb4LyLU0pn/N0IfFiBowf0/Dm1wGc/Do7oVMY2mhXZXjDNJQa8j00DNq
# hCT3t+s8G0iP5kvN2n7Jd2E4/iEIUBO41P5F448rSYJ59Ib61eoalhnd6ywFLery
# cvZTAz40y8S4F3/a+Z1jEMK/DMm/axFSgoR8n6c3nuZB9BfBwAQYK9FHaoq2e26M
# HvVY9gCDA/JYsq7pGdogP8HRtrYfctSLANEBfHU16r3J05qX3kId+ZOczgj5kjat
# VB+NdADVZKON/gnZruMvNYY2o1f4MXRJDMdTSlOLh0HCn2cQLwQCqjFbqrXuvTPS
# egOOzr4EWj7PtspIHBldNE2K9i697cvaiIo2p61Ed2p8xMJb82Yosn0z4y25xUbI
# 7GIN/TpVfHIqQ6Ku/qjTY6hc3hsXMrS+U0yy+GWqAXam4ToWd2UQ1KYT70kZjE4Y
# tL8Pbzg0c1ugMZyZZd/BdHLiRu7hAWE6bTEm4XYRkA6Tl4KSFLFk43esaUeqGkH/
# wyW4N7OigizwJWeukcyIPbAvjSabnf7+Pu0VrFgoiovRDiyx3zEdmcif/sYQsfch
# 28bZeUz2rtY/9TCA6TD8dC3JE3rYkrhLULy7Dc90G6e8BlqmyIjlgp2+VqsS9/wQ
# D7yFylIz0scmbKvFoW2jNrbM1pD2T7m3XDCCBu0wggTVoAMCAQICEAhP3DNPfkVO
# 28MPj/mSGDUwDQYJKoZIhvcNAQELBQAwaTELMAkGA1UEBhMCVVMxFzAVBgNVBAoT
# DkRpZ2lDZXJ0LCBJbmMuMUEwPwYDVQQDEzhEaWdpQ2VydCBUcnVzdGVkIEc0IFRp
# bWVTdGFtcGluZyBSU0E0MDk2IFNIQTI1NiAyMDI1IENBMTAeFw0yNjA4MDUwMDAw
# MDBaFw0zNzExMDQyMzU5NTlaMGMxCzAJBgNVBAYTAlVTMRcwFQYDVQQKEw5EaWdp
# Q2VydCwgSW5jLjE7MDkGA1UEAxMyRGlnaUNlcnQgU0hBMjU2IFJTQTQwOTYgVGlt
# ZXN0YW1wIFJlc3BvbmRlciAyMDI2IDEwggIiMA0GCSqGSIb3DQEBAQUAA4ICDwAw
# ggIKAoICAQC2e6byyf7NSvjUm0xls/04xjD4fAkOkbnGQi7+Wpx81iYxfzViaxSI
# ctuH3KSl5YEYpMuFgGsA31N2D9ATMbfZdw5uaAhuWevQKhDdZIB4NnqcfpfpWQXJ
# iQnDdAElETC+bhSEvNLGbA8DtwUpFMQ4yyYQSPqomT92osQAv6hBi47ATZS6JfVW
# e6XxhF4jJZ3iSAuf2Cros1czRSmWRHqMv9AfGZvp8ygYElhudpQjtcPpwoOl6QrZ
# JUyV3iINvN4cO05prGV0fkjG426xDr2d3z9lcSIHkdvGPdGUrXdxfVbgOUVcp2/8
# ISEzwKPW++Wa+E2ujI91EZtukGWDJ/xZ27k3oHKEXBRGfRTqjOU+jE3ba/5++JSE
# /7oNHnjs5mekExYN96LV/mxUbCKJb8pBNY4r3uD7hEmk/M81XhVgwDA7aMzYC3LZ
# Bg9WY5BMmbSay5ecmtJuXaB/0nKWmQmVZeqTVDgsmzHP5MQuhAJkiWNuC9MmCg9T
# ZHXbJ2/yLVSov9p16UDTLtT0+aa1vN71fHeu1qMLlLNB3WOB/ADCxr3S/1hxI92Z
# 6jKgEED/btwIvbfuXkNNhg8MtDg43c4tMZae9FvqMOt/9PvmAxF9TNIsIFB8G6yb
# 36ZJZGUL8N/pL971DyLXcK6HM5PYnH5X+eVtczhCgHCVQCF6XDAlPQIDAQABo4IB
# lTCCAZEwDAYDVR0TAQH/BAIwADAdBgNVHQ4EFgQUFMljijAu1Er7bpTz5uNAfvXs
# zeIwHwYDVR0jBBgwFoAU729TSunkBnx6yuKQVvYv1Ensy04wDgYDVR0PAQH/BAQD
# AgeAMBYGA1UdJQEB/wQMMAoGCCsGAQUFBwMIMIGVBggrBgEFBQcBAQSBiDCBhTAk
# BggrBgEFBQcwAYYYaHR0cDovL29jc3AuZGlnaWNlcnQuY29tMF0GCCsGAQUFBzAC
# hlFodHRwOi8vY2FjZXJ0cy5kaWdpY2VydC5jb20vRGlnaUNlcnRUcnVzdGVkRzRU
# aW1lU3RhbXBpbmdSU0E0MDk2U0hBMjU2MjAyNUNBMS5jcnQwXwYDVR0fBFgwVjBU
# oFKgUIZOaHR0cDovL2NybDMuZGlnaWNlcnQuY29tL0RpZ2lDZXJ0VHJ1c3RlZEc0
# VGltZVN0YW1waW5nUlNBNDA5NlNIQTI1NjIwMjVDQTEuY3JsMCAGA1UdIAQZMBcw
# CAYGZ4EMAQQCMAsGCWCGSAGG/WwHATANBgkqhkiG9w0BAQsFAAOCAgEAjcU6YR6d
# UgrfmawJgH59KECxa9Ji8sEi2g10CBDaMiqsaxWyW5cwlT/6ZF5sFznazqVsoC85
# U9dqLOYqQwst+UQQoNlDHgKRLa3xoc+OReFreFhnTXSG0Vrd2E2CZqUfm+5a+He1
# MJ/h+tNLuA+0Zzhn/Fo+FDYAHWZHx4R79ZsfRFYe9UiXpXBDf6DkUo183Y38NYmR
# /XfDYf7YZ+oR9t3flbDwK+hgGMs0gNNp1w9Z2CyOyI5or/sSwomAuNQ0hWC9xoU4
# stD8aWsD7RkcmgVRs6vlIk3zPKQ+ylcheWkMlj+CoVRlFE55pv0ZWCaFt04lwP/r
# dGHE9qEVQZtyRE42ox7oNgC/r+Y4bSlZ3dw9K2x1xLtu6PkPKeLBFjzKigwfqm3H
# m+k/+lnME8F5kPZTgiy2HLEHklpryqs6QHnPXrRNeIzkAMyylnRN8P0wmirS0WkU
# +ywpEWFZ4QNg+9xS43tTuW9x0eXh7NDc1P/sV+zWxHXKH8tFt1ncHdVzqrZaYPyY
# MLSn2TOXajveJW1L3joiQSPsWRGxkbDDW15jERFE4LvjnGu2O9zD1nLJSMdlYZEi
# kl4w2w+q4IN/R+TIe0H4ngCI1moJCTbevGH4punIxM1Uoi0nmX3ZK+XbRT01uowE
# 5ViXWHng0RgsmrX/EdYUo80r3TfMlkD0/YMxggWyMIIFrgIBATBWMEIxFDASBgNV
# BAoMC1VTQUluZGlhQ0ZPMSowKAYDVQQDDCFVU0FJbmRpYUNGTyBJbnRlcm5hbCBD
# b2RlIFNpZ25pbmcCECPfO9oQXFW9Qq4VfqCbY/kwDQYJYIZIAWUDBAIBBQCggYQw
# GAYKKwYBBAGCNwIBDDEKMAigAoAAoQKAADAZBgkqhkiG9w0BCQMxDAYKKwYBBAGC
# NwIBBDAcBgorBgEEAYI3AgELMQ4wDAYKKwYBBAGCNwIBFTAvBgkqhkiG9w0BCQQx
# IgQgcK1ypdkYhb+6HUbrd+sSIsPtK9mQCjsnH6WKYNUhyOcwDQYJKoZIhvcNAQEB
# BQAEggGAsLMMy/2M2e2oAXcuIFXV38fu/NnguWY3wg28cDUjNs6H7DJv69PHV/zU
# kFZrc577PfTXAwoiyL50+v346Qoc8NRP/Mk+LpCWnwSapmjSe3XA7g1GAVr/0lHK
# ccHQ+EMqNSjNYjU1qWuw0Xa79aXu0+UI7gCVMq5PZHxDRFRIH6D4cgggjaxDYNVR
# VQ4GikB0Rrb9VhCcWNLkD7USkcG8joXNa02t3BlNvM65cKDdr8VMVglvRn0845DK
# mI1fZV3eKR7bpoVWrO1GNuSMTFCOBVe/6UZsroYlBkJ+okX0++2o2XL9qqvsBglZ
# P1yY6S9M0tMO5gC2/MHHLRhCKsoBD7y6hq3ebGjjJE1mHfvKOLmyNglICuRXHCHN
# I3uifXu7kqt47eT6eAapU6TcwMur0OdnKgo4imUw+OfEO2tmngl1tZN2jxVluC3K
# yOzwjAZ+HaH60CSFYawAqNr4/Ci1xxr60TOcG6JrUw3BTUiP5LuCW/bMa2qrXpSn
# HvEDYMCnoYIDJjCCAyIGCSqGSIb3DQEJBjGCAxMwggMPAgEBMH0waTELMAkGA1UE
# BhMCVVMxFzAVBgNVBAoTDkRpZ2lDZXJ0LCBJbmMuMUEwPwYDVQQDEzhEaWdpQ2Vy
# dCBUcnVzdGVkIEc0IFRpbWVTdGFtcGluZyBSU0E0MDk2IFNIQTI1NiAyMDI1IENB
# MQIQCE/cM09+RU7bww+P+ZIYNTANBglghkgBZQMEAgEFAKBpMBgGCSqGSIb3DQEJ
# AzELBgkqhkiG9w0BBwEwHAYJKoZIhvcNAQkFMQ8XDTI2MTIwMjA3NTg1OVowLwYJ
# KoZIhvcNAQkEMSIEIG+OFZk7xqtkMWWjltF32yocVkmWTsh90fgJejbMGmYMMA0G
# CSqGSIb3DQEBAQUABIICAIWNu1z0hOXa5VMspECd13fc/KqhGe0wZzOxdWSSpBUg
# Ia2xVxhJ3xJe2msR5H0cKXQK/F9IGh4fGry/K8zsL/tqJGzqFPRKDZx3lCWBVC09
# PJrie8ObEEPegD4Wk3jhoOLBZGn+QbtzY9jHtAJuCA2I4285zAd1A+XZH6eovS9b
# FelzqrZMTpMvD1Q479XRNO3vyfLeheChNkqokuGQwGbhANM4jFbxX70B8Og8g1aQ
# 7R8324l5VDRfwuNU8p5+G/SmNah/xK1YFrPiLvIXFui6ijKZyCtNJ1ChvKsBEYsE
# oYJJ39vIIzWfKC3jZCj7OwppxMpXTLHeZj99cH0ti9/VxvCAEiiQ71Ny9ZBpaHzT
# Opj1bMkh5MlEc7o5+7ej3y+wad1nU4S9TfE0FfIvkjprjQi9qXrJq0h4VJUkIQh7
# xT7P6KXEVLXeETpWtixTRn1hQnqZ5kHSgykMaqG2KOrHNdV1x8fcSs77JgotTdXi
# 0rOtBOYLiM+7U7fZC7skBGbPJJeYRt2rPuUBgZfBSA0P9y5wwEcMMILkYJd/93rq
# K//YdV6u7z48VcsCQOVviuRJcjFHAtDvXlnunYw2o9T9EK0TCuLEQSTMJX41YMTF
# O6G28Gn5Px3L/KfyZAIot2X8Xs4YMJAt10EdzTyV8FXW00gLoQd+feybma9Ym2Zl
# SIG # End signature block
