# Tries the Store package on this PC before it is uploaded. The .msix has no signature (Microsoft adds it), so Windows won't
# install it by a double-click: this unpacks it and registers the folder, which needs Developer Mode (Windows' settings).
#   store\try.ps1 path\to\SceneBrick-1.1.0-x64.msix      install it for this user
#   store\try.ps1 -Remove                                take it away again
# Quit an installed SceneBrick first: the two are the same program and only one runs at a time.
param([string]$Msix = "", [switch]$Remove)
$ErrorActionPreference = "Stop"
$name = "AdeebKhan.SceneBrick"
$dir = Join-Path $env:LOCALAPPDATA "SceneBrick-store-try"
if (Get-Process scenebrick -ErrorAction SilentlyContinue) { throw "SceneBrick is running: quit it from the tray first" }
$there = Get-AppxPackage $name
if ($there -and -not $there.IsDevelopmentMode) { throw "SceneBrick from the Store itself is installed: uninstall that one in Windows' settings first" }
if ($there) { $there | Remove-AppxPackage }
if (Test-Path $dir) { Remove-Item -Recurse -Force $dir }
if ($Remove) { Write-Host "Removed."; return }
if (-not $Msix -or -not (Test-Path $Msix)) { throw "say which .msix" }
New-Item -ItemType Directory -Force $dir | Out-Null
Add-Type -AssemblyName System.IO.Compression.FileSystem
[IO.Compression.ZipFile]::ExtractToDirectory((Resolve-Path $Msix).Path, $dir)
Add-AppxPackage -Register (Join-Path $dir "AppxManifest.xml")
Get-AppxPackage $name | Format-List Name, Version, PackageFamilyName, Status
Write-Host "Open SceneBrick from the Start menu. Afterwards: store\try.ps1 -Remove"
