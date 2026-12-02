# Downloads a private Node.js into app\.node (no installer window, no reboot).
# Called by the Windows launcher when Node.js is missing or too old.
# Keep this file ASCII-only: Windows PowerShell 5.1 misreads UTF-8 without BOM.
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12

$app = Split-Path -Parent $PSScriptRoot
$target = Join-Path $app '.node'
if (Test-Path (Join-Path $target 'node.exe')) { exit 0 }

$arch = if ($env:PROCESSOR_ARCHITECTURE -eq 'ARM64') { 'arm64' } else { 'x64' }
$base = 'https://nodejs.org/dist/latest-v24.x'
$sums = (Invoke-WebRequest -UseBasicParsing "$base/SHASUMS256.txt").Content
$line = ($sums -split "`n") | Where-Object { $_ -match "node-v[\d.]+-win-$arch\.zip\s*$" } | Select-Object -First 1
if (-not $line) { throw "Could not find the Node.js file name" }
$hash, $file = ($line.Trim() -split '\s+')
$name = $file -replace '\.zip$', ''

$zip = Join-Path $env:TEMP $file
Invoke-WebRequest -UseBasicParsing "$base/$file" -OutFile $zip
if ((Get-FileHash $zip -Algorithm SHA256).Hash.ToLower() -ne $hash.ToLower()) { Remove-Item $zip; throw "Downloaded file is damaged. Please run again." }

$tmp = Join-Path $app '.node-tmp'
if (Test-Path $tmp) { Remove-Item $tmp -Recurse -Force }
New-Item -ItemType Directory $tmp | Out-Null
# tar (built into Windows 10) is much faster than Expand-Archive
$tarOk = $false
$tarExe = Join-Path $env:SystemRoot 'System32\tar.exe'
try { & $tarExe -xf $zip -C $tmp; $tarOk = ($LASTEXITCODE -eq 0) } catch { $tarOk = $false }
if (-not $tarOk) { Expand-Archive $zip -DestinationPath $tmp -Force }
if (Test-Path $target) { Remove-Item $target -Recurse -Force }
Move-Item (Join-Path $tmp $name) $target
Remove-Item $tmp -Recurse -Force
Remove-Item $zip
