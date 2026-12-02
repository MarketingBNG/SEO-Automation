<#
  Each release, on the build PC that holds the certificate (made by new-company-codesign-cert.ps1):

    powershell -NoProfile -ExecutionPolicy RemoteSigned -File .\build-signed-release.ps1 -Thumbprint <THUMBPRINT>

  1. Extracts the two runtime scripts embedded in USAIndiaCFO-Setup.ps1 (UIC-Launch.ps1 and
     UIC-ActivityWatch-Bridge.ps1) to files, so the installer can ship them signed (the setup installs
     these signed copies instead of writing unsigned ones).
  2. Signs all three .ps1 files (SHA-256, timestamped).
  3. If Inno Setup 6 is installed, compiles USAIndiaCFO-Installer.iss; Inno signs the .exe and its
     uninstaller through sign-file.ps1.
  4. Writes SEQRITE-HASHES.txt: publisher, thumbprint and SHA-256 of every file, for the Seqrite admin.
  5. With -Publish: copies the signed release into published\ with manifest.json (version + SHA-256 of
     each file). Commit and push that folder (git add device/release/published) and deploy: every
     installed laptop then updates itself at its next scheduled check (sign-in, 09:00 or 09:05 IST),
     after checking each file's SHA-256 and the company signature.

  Before each release, raise $releaseVersion in USAIndiaCFO-Setup.ps1 AND $launcherVersion in its
  embedded launcher to the same new number (year.month.day.build). -Publish refuses a number that is
  not higher than the one already published.
#>
param(
  [Parameter(Mandatory)][string]$Thumbprint,
  [string]$TimestampUrl = 'http://timestamp.digicert.com',
  [string]$Iscc = "${env:ProgramFiles(x86)}\Inno Setup 6\ISCC.exe",
  [switch]$Publish
)
$ErrorActionPreference = 'Stop'
Set-Location $PSScriptRoot
$Thumbprint = ($Thumbprint -replace '\s', '').ToUpperInvariant()
$cert = Get-ChildItem Cert:\CurrentUser\My, Cert:\LocalMachine\My | Where-Object Thumbprint -eq $Thumbprint | Select-Object -First 1
if (-not $cert -or -not $cert.HasPrivateKey) { throw "Code-signing certificate $Thumbprint with its private key is not on this PC." }

function Sign([string]$path) {
  $r = Set-AuthenticodeSignature -FilePath $path -Certificate $cert -TimestampServer $TimestampUrl -HashAlgorithm SHA256
  if ($r.Status -ne 'Valid') { throw "Signing $path failed: $($r.Status) $($r.StatusMessage)" }
  Write-Host "Signed  $path" -ForegroundColor Green
}

# 0. The setup pins the certificate thumbprint; it must match the one we sign with, and the public .cer
#    must be present (the installer ships it so each laptop trusts it during setup).
$pinned = (Select-String -LiteralPath (Join-Path $PSScriptRoot 'USAIndiaCFO-Setup.ps1') -Pattern "^\`$companyCertThumbprint = '([0-9A-F]{40})'").Matches.Groups[1].Value
if ($pinned -ne $Thumbprint) { throw "USAIndiaCFO-Setup.ps1 pins certificate $pinned but you are signing with $Thumbprint. Update `$companyCertThumbprint in the setup first." }
$cerFile = Join-Path $PSScriptRoot 'cert-output\USAIndiaCFO-CodeSigning.cer'
if (!(Test-Path $cerFile)) {
  [void](New-Item -ItemType Directory -Force -Path (Split-Path $cerFile))
  Export-Certificate -Cert $cert -FilePath $cerFile | Out-Null
  Write-Host "Exported public certificate to $cerFile"
}

# 0b. The release number: the setup and its embedded launcher must carry the same one.
$setup = Join-Path $PSScriptRoot 'USAIndiaCFO-Setup.ps1'
$setupText = [IO.File]::ReadAllText($setup)
$release = [regex]::Match($setupText, "(?m)^\`$releaseVersion = '([0-9.]+)'").Groups[1].Value
$launcherRelease = [regex]::Match($setupText, "(?m)^\`$launcherVersion = '([0-9.]+)'").Groups[1].Value
if ($release -notmatch '^\d{4}\.\d{1,2}\.\d{1,2}\.\d{1,3}$') { throw "`$releaseVersion in the setup is missing or not year.month.day.build." }
if ($launcherRelease -ne $release) { throw "The setup is release $release but its launcher says $launcherRelease. Set both to the same number." }
Write-Host "Release $release"

# 1. Extract the embedded runtime scripts exactly as the setup would write them.
$existingSig = Get-AuthenticodeSignature $setup
if ($existingSig.SignerCertificate) { throw 'USAIndiaCFO-Setup.ps1 is already signed. Start from the unsigned copy (Git) so the embedded sources are read cleanly.' }
$ast = [Management.Automation.Language.Parser]::ParseFile($setup, [ref]$null, [ref]$null)
$utf8Bom = [Text.UTF8Encoding]::new($true)
foreach ($name in @{ launcherSource = 'UIC-Launch.ps1'; watcherSource = 'UIC-ActivityWatch-Bridge.ps1' }.GetEnumerator()) {
  $assign = $ast.FindAll({ param($n) $n -is [Management.Automation.Language.AssignmentStatementAst] -and
      $n.Left.Extent.Text -eq ('$' + $name.Key) }, $true) | Select-Object -First 1
  if (-not $assign) { throw "Could not find `$$($name.Key) in the setup script." }
  $text = $assign.Right.Expression.Value
  [IO.File]::WriteAllText((Join-Path $PSScriptRoot $name.Value), $text, $utf8Bom)
  Write-Host "Extracted $($name.Value)"
}

# 2. Sign the scripts.
foreach ($f in 'UIC-Launch.ps1', 'UIC-ActivityWatch-Bridge.ps1', 'trust-company-cert.ps1', 'USAIndiaCFO-Setup.ps1') { Sign (Join-Path $PSScriptRoot $f) }

# 3. Build and sign the installer (optional: needs Inno Setup 6).
$exe = Join-Path $PSScriptRoot 'Output\USAIndiaCFO-Training-Setup.exe'
if (Test-Path $Iscc) {
  # Inno signs the setup .exe and its uninstaller through sign-file.ps1 (no Windows SDK needed).
  $env:UIC_SIGN_THUMBPRINT = $Thumbprint
  $signer = Join-Path $PSScriptRoot 'sign-file.ps1'
  & $Iscc "/DAppVersion=$release" "/Suicsign=powershell.exe -NoProfile -ExecutionPolicy RemoteSigned -File `$q$signer`$q `$f" (Join-Path $PSScriptRoot 'USAIndiaCFO-Installer.iss')
  if ($LASTEXITCODE -ne 0) { throw 'Inno Setup compile failed.' }
  $s = Get-AuthenticodeSignature $exe
  if ($s.Status -ne 'Valid') { throw "Installer signature is $($s.Status)." }
  Write-Host "Signed  $exe" -ForegroundColor Green
} else {
  Write-Host "Inno Setup 6 not found at $Iscc. Scripts are signed; install Inno Setup to also build the .exe." -ForegroundColor Yellow
}

# 4. Hash list for the Seqrite admin.
$files = @('USAIndiaCFO-Setup.ps1', 'UIC-Launch.ps1', 'UIC-ActivityWatch-Bridge.ps1', 'trust-company-cert.ps1') | ForEach-Object { Join-Path $PSScriptRoot $_ }
if (Test-Path $exe) { $files += $exe }
$lines = @("Publisher: $($cert.Subject)", "Thumbprint: $Thumbprint", "Release: $release", "Built: $(Get-Date -Format 'yyyy-MM-dd HH:mm')", '')
foreach ($f in $files) { $lines += '{0}  {1}' -f (Get-FileHash $f -Algorithm SHA256).Hash, (Split-Path -Leaf $f) }
$lines += '', 'Installed on laptops at: %LOCALAPPDATA%\UIC\training\ (UIC-Launch.ps1, UIC-ActivityWatch-Bridge.ps1)'
$lines += 'Automatic updates download the same signed scripts to %LOCALAPPDATA%\UIC\update\<release>\ and run USAIndiaCFO-Setup.ps1 -Mode Update from there.'
$lines += 'The file hashes change with every release; allowing the publisher (the company certificate) avoids a new exception each time.'
$lines | Set-Content -Encoding UTF8 (Join-Path $PSScriptRoot 'SEQRITE-HASHES.txt')
$lines | ForEach-Object { Write-Host $_ }
Write-Host "`nSend SEQRITE-HASHES.txt and cert-output\USAIndiaCFO-CodeSigning.cer to the Seqrite admin." -ForegroundColor Cyan

# 5. Publish for automatic updates (only with -Publish).
if ($Publish) {
  $pub = Join-Path $PSScriptRoot 'published'
  $manifestPath = Join-Path $pub 'manifest.json'
  if (Test-Path $manifestPath) {
    $old = Get-Content -Raw $manifestPath | ConvertFrom-Json
    if ($old.version -and ([version]$release -le [version]([string]$old.version))) {
      throw "Release $($old.version) is already published. Raise `$releaseVersion and `$launcherVersion in USAIndiaCFO-Setup.ps1, then build again."
    }
  }
  [void](New-Item -ItemType Directory -Force -Path $pub)
  Get-ChildItem -LiteralPath $pub -File | Where-Object { $_.Name -ne 'README.md' } | Remove-Item -Force
  $publishFiles = @('USAIndiaCFO-Setup.ps1', 'UIC-Launch.ps1', 'UIC-ActivityWatch-Bridge.ps1', 'trust-company-cert.ps1') | ForEach-Object { Join-Path $PSScriptRoot $_ }
  if (Test-Path $exe) { $publishFiles += $exe }
  $entries = @()
  foreach ($f in $publishFiles) {
    $s = Get-AuthenticodeSignature $f
    if ($s.Status -ne 'Valid' -or $s.SignerCertificate.Thumbprint -ne $Thumbprint) { throw "$(Split-Path -Leaf $f) is not validly signed with $Thumbprint; not publishing." }
    $dest = Join-Path $pub (Split-Path -Leaf $f)
    Copy-Item -LiteralPath $f -Destination $dest -Force
    $entries += [ordered]@{ name = (Split-Path -Leaf $f); sha256 = (Get-FileHash $dest -Algorithm SHA256).Hash; size = (Get-Item $dest).Length }
  }
  $manifest = [ordered]@{ version = $release; published = (Get-Date).ToUniversalTime().ToString('o'); files = $entries }
  [IO.File]::WriteAllText($manifestPath, ($manifest | ConvertTo-Json -Depth 4), [Text.UTF8Encoding]::new($false))
  Write-Host "`nPublished release $release to $pub" -ForegroundColor Green
  Write-Host 'Next: git add device/release/published, commit, push to main and deploy. Installed laptops update at their next scheduled check.' -ForegroundColor Cyan
}
