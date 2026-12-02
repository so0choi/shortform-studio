# Downloads a private Node.js into the folder given by -Target (no installer window, no reboot).
# Called by the Windows launcher when Node.js is missing or too old.
# Usage: setup-node.ps1 -Target "<ROOT>\.runtime\node"
# Keep this file ASCII-only: Windows PowerShell 5.1 misreads UTF-8 without BOM.
param(
  [Parameter(Mandatory = $true)][string]$Target
)
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12

if (Test-Path (Join-Path $Target 'node.exe')) { exit 0 }

$arch = if ($env:PROCESSOR_ARCHITECTURE -eq 'ARM64') { 'arm64' } else { 'x64' }
$base = 'https://nodejs.org/dist/latest-v24.x'
$sums = (Invoke-WebRequest -UseBasicParsing "$base/SHASUMS256.txt").Content
$line = ($sums -split "`n") | Where-Object { $_ -match "node-v[\d.]+-win-$arch\.zip\s*$" } | Select-Object -First 1
if (-not $line) { throw "Could not find the Node.js file name" }
$hash, $file = ($line.Trim() -split '\s+')
$name = $file -replace '\.zip$', ''

$zip = Join-Path $env:TEMP $file
Invoke-WebRequest -UseBasicParsing "$base/$file" -OutFile $zip
# .NET directly (not Get-FileHash): when this runs under a PowerShell 7 parent, Windows PowerShell 5.1
# can inherit a PSModulePath that hides its own Get-FileHash / Expand-Archive.
$sha = [System.Security.Cryptography.SHA256]::Create()
$fs = [System.IO.File]::OpenRead($zip)
try { $got = -join ($sha.ComputeHash($fs) | ForEach-Object { $_.ToString('x2') }) } finally { $fs.Dispose(); $sha.Dispose() }
if ($got -ne $hash.ToLower()) { Remove-Item $zip; throw "Downloaded file is damaged. Please run again." }

# Work next to the target (inside .runtime), never inside app\
$parent = Split-Path -Parent $Target
New-Item -ItemType Directory -Force $parent | Out-Null
$tmp = Join-Path $parent '.node-tmp'
if (Test-Path $tmp) { Remove-Item $tmp -Recurse -Force }
New-Item -ItemType Directory $tmp | Out-Null
# tar (built into Windows 10) is much faster than Expand-Archive
$tarOk = $false
$tarExe = Join-Path $env:SystemRoot 'System32\tar.exe'
try { & $tarExe -xf $zip -C $tmp; $tarOk = ($LASTEXITCODE -eq 0) } catch { $tarOk = $false }
if (-not $tarOk) {
  Add-Type -AssemblyName System.IO.Compression.FileSystem
  [System.IO.Compression.ZipFile]::ExtractToDirectory($zip, $tmp)
}
if (Test-Path $Target) { Remove-Item $Target -Recurse -Force }
Move-Item (Join-Path $tmp $name) $Target
Remove-Item $tmp -Recurse -Force
Remove-Item $zip
