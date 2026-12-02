<#
  On EACH employee laptop, ONCE, as ADMINISTRATOR (or push the same two stores by Group Policy/Intune):

    powershell -NoProfile -ExecutionPolicy RemoteSigned -File .\trust-company-cert.ps1 -Thumbprint <THUMBPRINT>

  Makes Windows trust files signed with the USAIndiaCFO internal code-signing certificate, for every
  user on the laptop. Only the public .cer is used; no private key ever goes on a laptop.
  -Thumbprint is required and is checked against the .cer, so a swapped or wrong file is refused.
  -Remove takes the trust away again.
#>
param(
  [Parameter(Mandatory)][string]$Thumbprint,
  [string]$CerPath,
  [switch]$Remove
)
$ErrorActionPreference = 'Stop'
# Default: the .cer next to this script (resolved here; $PSScriptRoot can be empty in a param default).
if (-not $CerPath) {
  $here = if ($PSScriptRoot) { $PSScriptRoot } else { Split-Path -Parent $MyInvocation.MyCommand.Path }
  $CerPath = Join-Path $here 'USAIndiaCFO-CodeSigning.cer'
}
if (-not (Test-Path -LiteralPath $CerPath)) { throw "Certificate file not found: $CerPath" }
$Thumbprint = ($Thumbprint -replace '\s', '').ToUpperInvariant()

$admin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
if (-not $admin) { throw 'Run this in PowerShell opened with "Run as administrator".' }

$stores = 'Cert:\LocalMachine\Root', 'Cert:\LocalMachine\TrustedPublisher'
if ($Remove) {
  foreach ($s in $stores) { Get-ChildItem $s | Where-Object Thumbprint -eq $Thumbprint | Remove-Item }
  Write-Host 'Company certificate trust removed.' -ForegroundColor Yellow
  return
}

$cert = [Security.Cryptography.X509Certificates.X509Certificate2]::new($CerPath)
if ($cert.Thumbprint -ne $Thumbprint) { throw "The .cer thumbprint is $($cert.Thumbprint), expected $Thumbprint. Wrong file; not trusting it." }
if ($cert.HasPrivateKey) { throw 'This file contains a private key. Use the public .cer only.' }
$eku = $cert.Extensions | Where-Object { $_ -is [Security.Cryptography.X509Certificates.X509EnhancedKeyUsageExtension] } |
  ForEach-Object { $_.EnhancedKeyUsages | ForEach-Object Value }
if ($eku -notcontains '1.3.6.1.5.5.7.3.3') { throw 'This is not a code-signing certificate.' }

foreach ($s in $stores) { Import-Certificate -FilePath $CerPath -CertStoreLocation $s | Out-Null }
Write-Host "Trusted on this laptop: $($cert.Subject) ($Thumbprint), expires $($cert.NotAfter)" -ForegroundColor Green

# SIG # Begin signature block
# MIId/AYJKoZIhvcNAQcCoIId7TCCHekCAQExDzANBglghkgBZQMEAgEFADB5Bgor
# BgEEAYI3AgEEoGswaTA0BgorBgEEAYI3AgEeMCYCAwEAAAQQH8w7YFlLCE63JNLG
# KX7zUQIBAAIBAAIBAAIBAAIBADAxMA0GCWCGSAFlAwQCAQUABCBEvcpALUdM3jGB
# CdaLlJCWRCe1lIAzXax/nMUBuXqc6qCCF6AwggRiMIICyqADAgECAhAj3zvaEFxV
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
# IgQg4QOOJ/ENErA4fZavKdaR2mw+Qxm7Eko7e1HTVUi3WZYwDQYJKoZIhvcNAQEB
# BQAEggGAKblFbWkkFBWS26baahjiW7CeWyOYXFSIEMMVPu97PV9WWAcd8/sTG+7B
# zgXTTOsocGCq+BEFoyXH1KbOd4jvKF3Y3pj41Eyp0xvnR7SsanX1y+ZlmQYoXWUA
# gO7shzHn2GvL8Xp2HQ0TfNFyAXou8UQjO8HypNaoVmaB0Bk6xw1dHH5OiJhVYpqR
# +e3I1g913DziYIdMf66E1z8NJKrRqLi0NL4kaeKXgjXTD6kl6CRl1kbSIa4HvGMF
# VCRCHBpvTQG0CmexwvMgLiYlfEYSy7ZHrXc7Pz1LtnN93yz/4jtPG2MXLLt6XebP
# 3dJzpETtn/zo9ttRmdFYLCG1VpFyHCOElUjS7sdlZnCa14VMTMXUf225NYx/AfF7
# JSBBBbkYJNWOBrLN6c4fCa/QpRNCNnb9is+pooiQopo3iwfQ/QiGDHXifziQiGwC
# 5Z5tqRuFxnWYu/ICWrBi0KsXn5ySL9m6Uix8QAIxJFLixXs1Td/F+GrCjdLWV2wi
# ZUeUb3v/oYIDJjCCAyIGCSqGSIb3DQEJBjGCAxMwggMPAgEBMH0waTELMAkGA1UE
# BhMCVVMxFzAVBgNVBAoTDkRpZ2lDZXJ0LCBJbmMuMUEwPwYDVQQDEzhEaWdpQ2Vy
# dCBUcnVzdGVkIEc0IFRpbWVTdGFtcGluZyBSU0E0MDk2IFNIQTI1NiAyMDI1IENB
# MQIQCE/cM09+RU7bww+P+ZIYNTANBglghkgBZQMEAgEFAKBpMBgGCSqGSIb3DQEJ
# AzELBgkqhkiG9w0BBwEwHAYJKoZIhvcNAQkFMQ8XDTI2MTIwMjA3NTg1OVowLwYJ
# KoZIhvcNAQkEMSIEIHsvqa6auCn6EF8n1c9AtcVtefp+j1yxU/9ZDKfxEM6gMA0G
# CSqGSIb3DQEBAQUABIICAFkFkOSI/Pnnmpjv+ZcQ6h0kY3C4wb47eHrfGXixI+xR
# zYZwtCDJr82t8ovUM+jQb6Z52kGdeNzlQkJGxk3ZGMXD/jSRIeYhT7KmB083j4Qr
# 22YCIzGPx5amWz6+XwOJYnLHZVVNUB+sxyh6ght5WVuoOVlztbS1JuKm0p+GWkmv
# S6Rn5AK10QDcl2aI85dD3CGV50s/WFWFJixC+Y4LAyU4p3NCCqitYrR2TFjh64d2
# JCVuFpxwpTvcAgLBShWHxMxLovldTppOduCm/2VSVUd7YOySq6u+hR1KpxX+oPkd
# GLBPuJdY9AOUwy52mkpYUz3ZmvmxQ9nDGu51bKGRNp/aC29DsS/2uci9islYmOJa
# yQL2Xu4X74Y/aMFxoGN1IDXSixCNqxDb1GxnrulbePPr9pdrrpaw5DiE/n5Emm7m
# Mi8OMUqtz7G4Vm7v67v2PCe30afa7FQGEOW7u7Zvs8jLKUWGweOp5HOCm0+E7gI5
# zooPcNm3uLOv5MU4CorsT4kC1znbdBkzqNFjV4oLIKWaZU2+EeQ7wYUF5duqRRtJ
# F2ipDLLS4oZDpejMh1JiH//0DgkR4ktYEVZwz80DoxuT8A/nsmQHCwDyY7KSuWjb
# 4axEeHqddZlR9+5z7HUTQAlmQ16ltceQ0CU3/c0l1AeTqvF8jIKtj2gI5Cfe0RWa
# SIG # End signature block
