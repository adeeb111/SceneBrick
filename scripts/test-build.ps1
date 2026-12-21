# A signed build to try on Adeeb's PC. Nothing is uploaded, tagged or published.
#
#   powershell -NoProfile -ExecutionPolicy Bypass -File scripts\test-build.ps1
#
# The app itself has to be signed as it is built (signing only the setup leaves the app inside unsigned, and Windows may
# block it). Before running: the signing app by the clock is logged in with the code from the phone app.
$ErrorActionPreference = "Stop"
$root = Split-Path -Parent (Split-Path -Parent $MyInvocation.MyCommand.Path)
Set-Location $root
$sign = Join-Path $root "scripts\sign.ps1"
$version = (Get-Content -Raw "src-tauri\tauri.conf.json" | ConvertFrom-Json).version
$cert = Get-ChildItem Cert:\CurrentUser\My | Where-Object Thumbprint -eq "28E4CAFF833777959D0FDFDEC450006CD6CA94F2"
if (-not $cert -or -not $cert.HasPrivateKey) { throw "the signing certificate isn't connected: log in to the signing app by the clock first" }

Write-Host "1/3 Getting what the build needs ..."
& npm ci; if ($LASTEXITCODE -ne 0) { throw "npm ci failed" }

Write-Host "2/3 Building, signing as it goes (about 10 minutes) ..."
$cfg = Join-Path $env:TEMP "scenebrick-sign-$PID.json"
$signArgs = @("-NoProfile", "-ExecutionPolicy", "Bypass", "-File", $sign, "%1")
[IO.File]::WriteAllText($cfg, (@{ bundle = @{ windows = @{ signCommand = @{ cmd = "powershell"; args = $signArgs } } } } | ConvertTo-Json -Depth 6))
try { & npx tauri build --config $cfg; if ($LASTEXITCODE -ne 0) { throw "the build failed" } }
finally { Remove-Item $cfg -ErrorAction SilentlyContinue; git checkout -- src-tauri/permissions 2>$null }

Write-Host "3/3 Packing and signing the setup ..."
& npm run setup:pack; if ($LASTEXITCODE -ne 0) { throw "packing failed" }
$out = Join-Path $root "src-tauri\target\release\bundle\setup\SceneBrick-$version-setup.exe"
& powershell -NoProfile -ExecutionPolicy Bypass -File $sign $out
if ($LASTEXITCODE -ne 0) { throw "the setup was not signed" }
Write-Host "Ready: $out"
