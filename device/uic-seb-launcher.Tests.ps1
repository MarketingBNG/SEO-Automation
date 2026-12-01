# Pester tests for uic-seb-launcher.ps1 (Windows-only; requires PowerShell + Pester 5).
# NOT runnable in the dashboard CI (no PowerShell there). Run on a Windows device:
#     Install-Module Pester -Scope CurrentUser   # if needed
#     Invoke-Pester device/uic-seb-launcher.Tests.ps1
#
# They cover the launcher's branches by mocking the network, the clock (Start-Sleep) and SEB:
#   1. status "pending"       -> SEB launched INSIDE the config (Start-Process SafeExamBrowser.exe), the
#                                default browser is never opened; exit 0.
#   2. status "no-training"   -> SEB not launched, desktop stays available; exit 0.
#   3. timeout / offline      -> the gate is tried 6 times (1 + 5 retries), the real error is in
#                                SEB-STARTUP.log, SEB is not launched; exit 2.
#   4. 401                    -> token not recognised, no retry, no launch; exit 1.
#   5. dashboard slow to come up -> the launcher waits for /api/seb/version, then continues.
#   6. SEB already running    -> no second SEB is started.
#
# The launcher calls exit, so each test runs it in a child PowerShell with the mocks injected via a
# prelude, and asserts on what the mocks recorded (a temp log) and on the exit code.

BeforeAll {
  $script:Launcher = Join-Path $PSScriptRoot 'uic-seb-launcher.ps1'

  # $Answer: the token-session reply ('pending', 'no-training', 'timeout', '401').
  # $DownChecks: how many /api/seb/version checks fail before it answers.
  # $SebRunning: whether a SafeExamBrowser process already exists.
  function Invoke-Launcher([string]$Answer, [int]$DownChecks = 0, [bool]$SebRunning = $false) {
    $log = [IO.Path]::GetTempFileName()
    $startupLog = [IO.Path]::GetTempFileName()
    $running = if ($SebRunning) { '$true' } else { '$false' }
    $prelude = @"
`$LOG = '$log'
function Log(`$m){ Add-Content -Path `$LOG -Value `$m }
`$global:versionChecks = 0

# No real waiting in tests.
function Start-Sleep { param([int]`$Seconds, [int]`$Milliseconds) Log "SLEEP `$Seconds" }

# Mock SEB presence + launch so no real browser/SEB is touched.
function Test-Path(`$p){ if (`$p -like '*SafeExamBrowser.exe' -or `$p -like '*uic.seb') { return `$true } return [IO.File]::Exists(`$p) -or [IO.Directory]::Exists(`$p) }
function Start-Process { param([string]`$FilePath, `$ArgumentList) Log "START `$FilePath `$ArgumentList" }
function Get-Process { param(`$Name, `$ErrorAction) if ($running) { return [pscustomobject]@{ Name='SafeExamBrowser' } } return `$null }
function Write-Error { param(`$Message) Log "ERROR `$Message" }

# /api/seb/version: down for the first $DownChecks checks.
function Invoke-WebRequest {
  param(`$Uri, [switch]`$UseBasicParsing, `$TimeoutSec)
  `$global:versionChecks++
  Log "VERSION `$Uri"
  if (`$global:versionChecks -le $DownChecks) { throw [Exception]::new('No such host is known.') }
  return [pscustomobject]@{ StatusCode = 200 }
}

# /api/seb/token-session (the gate).
function Invoke-RestMethod {
  param(`$Uri, `$Method, `$Headers, `$TimeoutSec)
  Log "GATE `$Uri"
  switch ('$Answer') {
    'pending'     { return [pscustomobject]@{ ok=`$true; status='pending'; launch=`$true; code='FRESH9' } }
    'no-training' { return [pscustomobject]@{ ok=`$true; status='no-training'; launch=`$false } }
    'timeout'     { throw [Exception]::new('The operation has timed out.') }
    '401'         {
                    `$resp = [pscustomobject]@{ StatusCode = 401 }
                    `$ex = [Exception]::new('Unauthorized'); `$ex | Add-Member -NotePropertyName Response -NotePropertyValue `$resp
                    throw `$ex
                  }
  }
}
"@
    # The SEB config file must exist and contain the placeholder.
    $config = [IO.Path]::GetTempFileName() + '.seb'
    Set-Content -Path $config -Value '<string>__START_URL__</string>'
    $script = $prelude + "`n. '" + $Launcher + "' -Dashboard 'https://dash.test' -Token 'T0KEN' -SebConfig '" + $config + "' -LogFile '" + $startupLog + "'`n"
    $file = [IO.Path]::GetTempFileName() + '.ps1'
    Set-Content -Path $file -Value $script
    & powershell -NoProfile -ExecutionPolicy Bypass -File $file *> $null
    $code = $LASTEXITCODE
    $out = if (Test-Path $log) { Get-Content $log } else { @() }
    $startup = if (Test-Path $startupLog) { Get-Content $startupLog } else { @() }
    Remove-Item $file, $log, $startupLog, $config -ErrorAction SilentlyContinue
    return @{ log = ($out -join "`n"); startup = ($startup -join "`n"); exit = $code }
  }
}

Describe 'uic-seb-launcher gate branches' {
  It 'pending -> launches SEB inside the config, never the default browser; exit 0' {
    $r = Invoke-Launcher 'pending'
    $r.log | Should -Match 'START .*SafeExamBrowser\.exe'
    $r.log | Should -Match '\.seb'
    $r.log | Should -Not -Match 'START https://'   # no URL ever handed to Start-Process
    $r.exit | Should -Be 0
  }

  It 'no-training -> does NOT launch SEB (desktop stays available); exit 0' {
    $r = Invoke-Launcher 'no-training'
    $r.log | Should -Not -Match 'START '
    $r.exit | Should -Be 0
  }

  It 'timeout/offline -> retries the gate 6 times 15 s apart, logs the real error, no launch; exit 2' {
    $r = Invoke-Launcher 'timeout'
    ([regex]::Matches($r.log, 'GATE ')).Count | Should -Be 6
    ([regex]::Matches($r.log, 'SLEEP 15')).Count | Should -Be 5
    $r.startup | Should -Match 'gate request failed: The operation has timed out\.'
    $r.startup | Should -Match 'gate failed after retries'
    $r.log | Should -Not -Match 'START '
    $r.exit | Should -Be 2
  }

  It '401 -> token not recognised: no retry, no launch; exit 1' {
    $r = Invoke-Launcher '401'
    ([regex]::Matches($r.log, 'GATE ')).Count | Should -Be 1
    $r.log | Should -Not -Match 'START '
    $r.exit | Should -Be 1
  }

  It 'waits for /api/seb/version (every 10 s) before the gate request' {
    $r = Invoke-Launcher 'pending' -DownChecks 2
    ([regex]::Matches($r.log, 'VERSION ')).Count | Should -Be 3
    ([regex]::Matches($r.log, 'SLEEP 10')).Count | Should -Be 2
    $r.startup | Should -Match 'dashboard not reachable yet \(check 1\): No such host is known\.'
    $r.log | Should -Match 'START .*SafeExamBrowser\.exe'
    $r.exit | Should -Be 0
  }

  It 'SEB already running -> does not start a second one' {
    $r = Invoke-Launcher 'pending' -SebRunning $true
    $r.log | Should -Not -Match 'START '
    $r.startup | Should -Match 'SEB already running'
    $r.exit | Should -Be 0
  }
}
