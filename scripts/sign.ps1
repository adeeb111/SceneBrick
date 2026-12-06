# Signs files with Adeeb's open-source code signing certificate (cloud key, reached through the signing app by the clock).
#
#   powershell -NoProfile -ExecutionPolicy Bypass -File scripts\sign.ps1 <file> [<file> ...]
#
# Tauri calls it for every file it signs while building (see finish-release.ps1); finish-release.ps1 calls it for the
# setup. Before running: the signing app is open and logged in with the code from the phone app. The private key never
# leaves the cloud: Windows reaches it like a smart card, and the certificate is picked by its thumbprint. Nothing here
# is secret. Every signature is timestamped, so signed files stay valid after the certificate ends (17 Nov 2027).
param([Parameter(Mandatory = $true, ValueFromRemainingArguments = $true)][string[]]$Files)
$ErrorActionPreference = "Stop"
$Thumb = "28E4CAFF833777959D0FDFDEC450006CD6CA94F2"
$Tsa = "http://time.certum.pl"

$st = Get-ChildItem "${env:ProgramFiles(x86)}\Windows Kits\10\bin" -Recurse -Filter signtool.exe -ErrorAction SilentlyContinue |
      Where-Object { $_.FullName -match '\\x64\\' } |
      Sort-Object @{ Expression = { $v = [regex]::Match($_.FullName, '\\(\d+\.\d+\.\d+\.\d+)\\').Groups[1].Value; if ($v) { [version]$v } else { [version]'0.0' } } } -Descending |
      Select-Object -First 1
if (-not $st) { Write-Host "signtool wasn't found. Install the Windows SDK with only 'Windows SDK Signing Tools for Desktop Apps' ticked."; exit 2 }
$cert = Get-ChildItem Cert:\CurrentUser\My | Where-Object Thumbprint -eq $Thumb
if (-not $cert -or -not $cert.HasPrivateKey) { Write-Host "The signing certificate isn't connected. Open the signing app by the clock, log in with the code from the phone app, then run this again."; exit 3 }
if ($cert.NotAfter -lt (Get-Date)) { Write-Host "The certificate ended on $($cert.NotAfter): renew it first."; exit 4 }

$bad = 0
foreach ($f in $Files) {
    if (-not (Test-Path -LiteralPath $f)) { Write-Host "Not found: $f"; $bad++; continue }
    $p = (Resolve-Path -LiteralPath $f).Path
    Write-Host "Signing $p ..."
    $ok = $false
    for ($try = 1; $try -le 3 -and -not $ok; $try++) {
        # signtool writes its errors to stderr: with "Stop", Windows PowerShell would end the script on the first line
        # of them, before the message below. So errors are read, not thrown, here.
        $ErrorActionPreference = "Continue"
        $o = & $st.FullName sign /sha1 $Thumb /fd sha256 /tr $Tsa /td sha256 /d "SceneBrick" /du "https://github.com/adeeb111/SceneBrick" $p 2>&1
        $ok = $LASTEXITCODE -eq 0
        $ErrorActionPreference = "Stop"
        $o | ForEach-Object { Write-Host "  $_" }
        # 0x80090020 or "No certificates were found": the cloud key can't be reached, the signing app's session ended
        if (-not $ok -and ($o -join " ") -match "0x80090020|No certificates were found") { Write-Host ""; Write-Host "The signing app isn't connected any more. Right-click its icon by the clock > Disconnect > Connect, enter a fresh code from the phone app, then run this again."; exit 3 }
        if (-not $ok -and $try -lt 3) { Write-Host "  didn't work (try $try of 3): trying again in 5 seconds"; Start-Sleep 5 }
    }
    if (-not $ok) { Write-Host "  NOT signed: $p"; $bad++; continue }
    & $st.FullName verify /pa /q $p
    if ($LASTEXITCODE -ne 0) { Write-Host "  signed, but Windows doesn't accept the signature: $p"; $bad++; continue }
    $s = Get-AuthenticodeSignature -LiteralPath $p
    Write-Host "  OK: $($s.SignerCertificate.Subject.Split(',')[0]), timestamped $($null -ne $s.TimeStamperCertificate)"
}
if ($bad) { Write-Host "$bad file(s) not signed."; exit 1 }
