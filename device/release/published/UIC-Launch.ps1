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
# SIG # Begin signature block
# MIId/AYJKoZIhvcNAQcCoIId7TCCHekCAQExDzANBglghkgBZQMEAgEFADB5Bgor
# BgEEAYI3AgEEoGswaTA0BgorBgEEAYI3AgEeMCYCAwEAAAQQH8w7YFlLCE63JNLG
# KX7zUQIBAAIBAAIBAAIBAAIBADAxMA0GCWCGSAFlAwQCAQUABCBdbsi3JXBp0nOR
# fUup3JfCrpKTgO6gbnMA5cdhKFgnZ6CCF6AwggRiMIICyqADAgECAhAj3zvaEFxV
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
# IgQgWrnd/9imz72LZK7wsnUNJe3KAFcYCg/PMxOyZQIQiKgwDQYJKoZIhvcNAQEB
# BQAEggGAMv/dk1rWyOh5q7ZtS7IT7OzSVnphZC/5p54sujSth/Oix7WZUcTwG+jH
# R7pqL2Iw0Z1QE1Vix+gBg0w+QhqIGr7q/nWY6mwlY1NHjbfuvkV/9E2B7LVuJDlb
# +OuXDyVDXsm71uUFqCgdrbhNPcD1Myq+yaCJgxEfYOJEhgqM6RqsxcK2/vvWOv1E
# ULdaiNuGXA4Unq/Bwm192OGDeaSJktQ1kqQLsgKKgT4R2E4UNRS8ZUMvnhRpiUUD
# Wd/GacFyCkMguWyFN2H+AYjQJnsn2NJl9NUHeMld5ftkEo33WPyk5s0wrounOEcn
# 74SF8hCfuVIKF6VJDETGhCRBa3aD8T42k2X4Aho7RAGPlW92g4inObw9Wv0F7P24
# oHCvy83tt/sEMFiOsm7fZjMqYPm4AR71qaZ0nVypyl2SKWp1UZCwavSs7WNKHXG+
# ZLGeEEs9Vf9okE9FmAm2uAwRjEw0zmJCkCczskwsyYn14/DYGl+t0jz38hjD7VK/
# 3yo3kljaoYIDJjCCAyIGCSqGSIb3DQEJBjGCAxMwggMPAgEBMH0waTELMAkGA1UE
# BhMCVVMxFzAVBgNVBAoTDkRpZ2lDZXJ0LCBJbmMuMUEwPwYDVQQDEzhEaWdpQ2Vy
# dCBUcnVzdGVkIEc0IFRpbWVTdGFtcGluZyBSU0E0MDk2IFNIQTI1NiAyMDI1IENB
# MQIQCE/cM09+RU7bww+P+ZIYNTANBglghkgBZQMEAgEFAKBpMBgGCSqGSIb3DQEJ
# AzELBgkqhkiG9w0BBwEwHAYJKoZIhvcNAQkFMQ8XDTI2MTIwMjA3NTg1OFowLwYJ
# KoZIhvcNAQkEMSIEIGuOT3HgOAPFJho3hA+YreV6LUYHyXRnOPAbq6YD7n/1MA0G
# CSqGSIb3DQEBAQUABIICACg4PU3Za1vIvjyaJv8ttgFFcD8ueVXXlK192iDinNuT
# t1+igM5svCIypjsC0IsBhzJz90j6vJ8/7YEV93O9RINnOYZRTAMYxeebIJ0Ap7Nj
# lIZn0hzYArIQuPlTTgXbFRHkL2H4sNvdiK8ZdZuddw5IVKdlRqQn15p/kPzclawI
# LBaG/rBImf+AQ0b7SQcBWgLcw3nUoAyzzpqX05nk4MZYroq8a0MlNb1DfkwqVJq6
# NTbmqXOXMEKD2onsQ1X3SHHDfFKgUAEuJ+YTaxSrpLHn0g9PS6qEIjgvLj+ZBeD6
# 5Qk+S3rZgyRTwsdncgi5IwFj0xCCooXy07SNElTpeAWYc0KbVg9SI7TR/6giFvPl
# 0UJ/sZcMKsndSk5RMhQEuDhEsdK6ulZ4rDC1z6K+BIFoTEqTExQRo+QQiaXTyM/M
# siz2EPWtMGSiJvF8aAgVW7eHPolMLKhIMeafUCzFVlx6hVI+/PsEmmsAsGrQ7RP0
# /XoF/AjRCx8GXENDYFHvywJmoof27h0eaQbqIaYaCOQmgjEbumZg0Dp4dQl7tBbF
# nk/iU5RvEol/IbANqihEq3MMXYTib1Sms7M4fIdfvmO9VHKmr/tlEuJPPjfhSQqD
# QrtUzdWeqEdQgpaIDpKYns73PKSITduzEtqoCfx0WMCdmDrIINz4cm2UEjle3+Yx
# SIG # End signature block
