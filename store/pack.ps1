# Builds the Microsoft Store package from a scenebrick.exe that "tauri build" made:
#   store\out\SceneBrick-<version>-x64.msix   upload this in Partner Center (Microsoft signs it after review; don't sign it)
# Needs the Windows SDK's makeappx and makepri (GitHub's windows-latest has them). x64 only, as setup: Windows on ARM runs it too.
# Usage: store\pack.ps1 [path\to\scenebrick.exe]
param([string]$Exe = "src-tauri\target\release\scenebrick.exe")
$ErrorActionPreference = "Stop"
$root = Split-Path -Parent (Split-Path -Parent $MyInvocation.MyCommand.Path)
Set-Location $root
if (-not (Test-Path $Exe)) { throw "$Exe not found: run npx tauri build first" }
$v = (Get-Content -Raw "src-tauri\tauri.conf.json" | ConvertFrom-Json).version
# the Store wants four numbers and keeps the last one for itself: it has to be 0
if ($v -notmatch '^[1-9]\d*\.\d+\.\d+$') { throw "version $v is not x.y.z: the Store takes only a released version" }
$has = (Get-Item $Exe).VersionInfo.ProductVersion
if ($has -and $has -notmatch "^$([regex]::Escape($v))(\.0)?$") { throw "$Exe says version $has, tauri.conf.json says ${v}: build it again first" }
$ver = "$v.0"

$tool = Get-ChildItem "${env:ProgramFiles(x86)}\Windows Kits\10\bin" -Recurse -Filter makeappx.exe -ErrorAction SilentlyContinue |
  Where-Object FullName -like "*\x64\*" |
  Sort-Object @{ Expression = { $m = [regex]::Match($_.FullName, '\\(\d+\.\d+\.\d+\.\d+)\\').Groups[1].Value; if ($m) { [version]$m } else { [version]'0.0' } } } -Descending |
  Select-Object -First 1
if (-not $tool) { throw "makeappx.exe not found: install the Windows SDK" }
$bin = Split-Path $tool.FullName

$out = Join-Path $root "store\out"; $stage = Join-Path $root "store\obj\pkg"
foreach ($d in $out, (Join-Path $root "store\obj")) { if (Test-Path $d) { Remove-Item -Recurse -Force $d } }
New-Item -ItemType Directory -Force $out, $stage | Out-Null
Copy-Item $Exe (Join-Path $stage "scenebrick.exe")
Copy-Item "store\images" (Join-Path $stage "images") -Recurse
Copy-Item "LICENSE" (Join-Path $stage "LICENSE.txt")
Copy-Item "public\licences.txt" (Join-Path $stage "THIRD-PARTY-LICENCES.txt")
$man = (Get-Content -Raw -Encoding UTF8 "store\Package.appxmanifest").Replace("__VERSION__", $ver)
[IO.File]::WriteAllText((Join-Path $stage "AppxManifest.xml"), $man, (New-Object Text.UTF8Encoding $false))
# resources.pri lets Windows pick the right icon size (taskbar, Start, Settings)
$cfg = Join-Path $root "store\obj\priconfig.xml"
& "$bin\makepri.exe" createconfig /cf $cfg /dq en-US /pv 10.0.0 /o | Out-Null
if ($LASTEXITCODE -ne 0) { throw "makepri createconfig failed" }
# one package, so one index: makepri would put the 200% icons in a file of their own that only a bundle reads
$x = [xml](Get-Content -Raw $cfg)
$x.SelectNodes("//*[local-name()='packaging']") | ForEach-Object { [void]$_.ParentNode.RemoveChild($_) }
$x.Save($cfg)
& "$bin\makepri.exe" new /pr $stage /cf $cfg /mn (Join-Path $stage "AppxManifest.xml") /of (Join-Path $stage "resources.pri") /o
if ($LASTEXITCODE -ne 0) { throw "makepri new failed" }
$msix = Join-Path $out "SceneBrick-$v-x64.msix"
& "$bin\makeappx.exe" pack /d $stage /p $msix /o
if ($LASTEXITCODE -ne 0) { throw "makeappx pack failed" }
Remove-Item -Recurse -Force (Join-Path $root "store\obj")
Get-Item $msix | Format-Table Name, Length -AutoSize
