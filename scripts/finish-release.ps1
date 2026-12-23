# Builds, code-signs and uploads a release's setup on Adeeb's PC (the signing key needs the phone code, so CI can't).
#
#   powershell -NoProfile -ExecutionPolicy Bypass -File scripts\finish-release.ps1              the version in tauri.conf.json
#   powershell -NoProfile -ExecutionPolicy Bypass -File scripts\finish-release.ps1 v1.0.0 -Publish
#
# Before running: the tag is pushed and CI has made its draft release; this folder is clean and at that tag; the signing
# app by the clock is logged in (code from the phone app); the GitHub CLI is logged in (gh auth login, once).
#
#   tauri build, signing as it goes -> scenebrick.exe, its uninstaller and the installer signed (sign.ps1)
#   -> setup:pack -> our setup signed -> every signature checked -> uploaded over CI's file -> notes: its SHA-256
#   -> downloaded again and checked -> with -Publish, a final (not beta) release goes public
#
# CI keeps every release a draft, so nothing unsigned is ever public.
# -NoBuild after a failed upload: uses the signed installer this tag's build left here (no 10-minute rebuild).
param([string]$Tag = "", [switch]$Publish, [switch]$NoBuild)
$ErrorActionPreference = "Stop"
[Console]::OutputEncoding = [Text.Encoding]::UTF8
$root = Split-Path -Parent (Split-Path -Parent $MyInvocation.MyCommand.Path)
Set-Location $root
$version = (Get-Content -Raw "src-tauri\tauri.conf.json" | ConvertFrom-Json).version
if (-not $Tag) { $Tag = "v$version" }
if ($Tag.TrimStart('v').Split('-')[0] -ne $version) { throw "$Tag is not version $version (tauri.conf.json)" }
$repo = "adeeb111/SceneBrick"
$name = "SceneBrick-$version-setup.exe"
function Sha([string]$p) { (Get-FileHash -LiteralPath $p -Algorithm SHA256).Hash.ToLowerInvariant() }
function Signed([string]$p) { $s = Get-AuthenticodeSignature -LiteralPath $p; $s.Status -eq "Valid" -and $null -ne $s.TimeStamperCertificate }
function Sign([string[]]$f) { & powershell -NoProfile -ExecutionPolicy Bypass -File (Join-Path $root "scripts\sign.ps1") @f; if ($LASTEXITCODE -ne 0) { throw "not signed: nothing was uploaded" } }

Write-Host "1/7 Checking ..."
gh auth status *> $null; if ($LASTEXITCODE -ne 0) { throw "the GitHub CLI isn't logged in: run gh auth login (once)" }
if (git status --porcelain) { throw "this folder has changes: commit or put them away first, so the build is exactly $Tag" }
$at = git rev-list -n 1 $Tag 2>$null
if (-not $at -or $at -ne (git rev-parse HEAD)) { throw "this folder is not at ${Tag}: git checkout $Tag first" }
$rel = gh release view $Tag -R $repo --json isDraft,assets,body | ConvertFrom-Json
if ($LASTEXITCODE -ne 0 -or -not $rel) { throw "$Tag has no release yet: wait for CI" }
if (-not ($rel.assets | Where-Object name -eq $name)) { throw "$Tag's release has no $name yet: wait for CI" }
$cert = Get-ChildItem Cert:\CurrentUser\My | Where-Object Thumbprint -eq "28E4CAFF833777959D0FDFDEC450006CD6CA94F2"
if (-not $cert -or -not $cert.HasPrivateKey) { throw "the signing certificate isn't connected: log in to the signing app by the clock first" }

$inner = "src-tauri\target\release\bundle\nsis\SceneBrick_${version}_x64-setup.exe"
Write-Host "2/7 Building, signing as it goes ..."
if ($NoBuild) {
    # only a build made after the tag's commit can be this tag's
    $made = [DateTimeOffset]::FromUnixTimeSeconds([long](git log -1 --format=%ct $Tag)).LocalDateTime
    if (-not (Test-Path $inner) -or (Get-Item $inner).LastWriteTime -lt $made) { throw "no build of $Tag is here: run without -NoBuild" }
    Write-Host "  using the build already here"
} else {
# exactly what the tag's lock file says, not what an earlier branch left here
& npm ci; if ($LASTEXITCODE -ne 0) { throw "npm ci failed: nothing was uploaded" }
$cfg = Join-Path $env:TEMP "scenebrick-sign-$PID.json"
$signArgs = @("-NoProfile", "-ExecutionPolicy", "Bypass", "-File", (Join-Path $root "scripts\sign.ps1"), "%1")
[IO.File]::WriteAllText($cfg, (@{ bundle = @{ windows = @{ signCommand = @{ cmd = "powershell"; args = $signArgs } } } } | ConvertTo-Json -Depth 6))
try { & npx tauri build --config $cfg; if ($LASTEXITCODE -ne 0) { throw "the build failed: nothing was uploaded" } }
finally { Remove-Item $cfg -ErrorAction SilentlyContinue; git checkout -- src-tauri/permissions 2>$null }
}
if (-not (Signed $inner)) { throw "$inner is not signed: nothing was uploaded" }
# the app inside the installer: Tauri signs it before packing, then puts the unsigned one back in target\release, so that
# copy says nothing. Unpacked with 7-Zip when it is here.
$z = @("$env:ProgramFiles\7-Zip\7z.exe", "${env:ProgramFiles(x86)}\7-Zip\7z.exe") | Where-Object { Test-Path $_ } | Select-Object -First 1
if ($z) {
    $un = Join-Path $env:TEMP "scenebrick-inner-$PID"
    try {
        & $z x -y "-o$un" $inner scenebrick.exe *> $null
        if (-not (Signed (Join-Path $un "scenebrick.exe"))) { throw "scenebrick.exe inside the installer is not signed: nothing was uploaded" }
        Write-Host "  scenebrick.exe inside the installer: signed"
    } finally { Remove-Item -Recurse -Force $un -ErrorAction SilentlyContinue }
} elseif ($Publish) { throw "7-Zip isn't here, so the app inside the installer can't be checked: install it, or run this without -Publish. Nothing was uploaded" }
else { Write-Host "  7-Zip isn't here, so the app inside the installer wasn't checked: check the installed one" }

Write-Host "3/7 Packing and signing our setup ..."
& npm run setup:pack; if ($LASTEXITCODE -ne 0) { throw "packing failed: nothing was uploaded" }
$out = "src-tauri\target\release\bundle\setup\$name"
Sign @($out)
if (-not (Signed $out)) { throw "$out is not signed: nothing was uploaded" }
$sum = Sha $out

Write-Host "4/7 Uploading over CI's file ..."
gh release upload $Tag $out -R $repo --clobber
if ($LASTEXITCODE -ne 0) { throw "upload failed: the release still has CI's unsigned file; run this again" }

Write-Host "5/7 Release notes ..."
$body = ($rel.body -split "`r?`n" | Where-Object { $_ -notmatch '^(SHA-256 of |Code-signed by )' }) -join "`n"
$body = $body.TrimEnd() + "`n`nSHA-256 of ${name}: $sum`n`nCode-signed by **Open Source Developer MdAhasanul Adeeb Khan** (timestamped): the app, its installer and this setup. Built from $Tag. While the certificate is new, Windows may still say it protected your PC: choose More info, then Run anyway.`n"
$notes = Join-Path $env:TEMP "scenebrick-notes-$PID.md"
[IO.File]::WriteAllText($notes, $body)
gh release edit $Tag -R $repo --notes-file $notes
$ok = $LASTEXITCODE -eq 0; Remove-Item $notes -ErrorAction SilentlyContinue
if (-not $ok) { throw "the setup is signed but the notes didn't update: put its SHA-256 ($sum) in by hand" }

Write-Host "6/7 Checking what's on the release ..."
$chk = Join-Path $env:TEMP "scenebrick-check-$PID"
New-Item -ItemType Directory -Force $chk | Out-Null
try {
    gh release download $Tag -R $repo -D $chk -p $name --clobber
    $got = Join-Path $chk $name
    if ((Sha $got) -ne $sum) { throw "the release's file is not the one signed here: look before announcing" }
    if (-not (Signed $got)) { throw "the release's file has no valid signature: look before announcing" }
    $live = gh release view $Tag -R $repo --json body --jq .body | Out-String
    if ($live.IndexOf($sum) -lt 0) { throw "the notes don't show the signed setup's SHA-256 ($sum): fix them before announcing" }
} finally { Remove-Item -Recurse -Force $chk -ErrorAction SilentlyContinue }
Write-Host "  OK: $name, SHA-256 $sum, signed"

Write-Host "7/7 Publishing ..."
if ($Tag -match '-') { Write-Host "  ${Tag} is a beta: it stays a hidden draft." }
elseif (-not $Publish) { Write-Host "  $Tag is signed and still a draft. To make it public: run this again with -Publish, or gh release edit $Tag -R $repo --draft=false --latest" }
else {
    gh release edit $Tag -R $repo --draft=false --latest
    if ($LASTEXITCODE -ne 0) { throw "signed, but not published: gh release edit $Tag -R $repo --draft=false --latest" }
    Write-Host "  $Tag is public."
}
Write-Host "Done."
