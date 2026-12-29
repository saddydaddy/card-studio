# Downloads a private copy of Node.js into .node next to Card Studio. Nothing is installed system-wide.
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
$root = Split-Path -Parent $PSScriptRoot
$base = 'https://nodejs.org/dist/latest-v24.x'
$arch = if ($env:PROCESSOR_ARCHITECTURE -eq 'ARM64') { 'arm64' } else { 'x64' }
$sums = (Invoke-WebRequest -UseBasicParsing "$base/SHASUMS256.txt").Content
if ($sums -is [byte[]]) { $sums = [Text.Encoding]::ASCII.GetString($sums) }
if ($sums -notmatch "([0-9a-f]{64})\s+(node-v[\d.]+-win-$arch)\.zip") { throw 'Node.js build not found' }
$hash = $Matches[1]; $name = $Matches[2]
$tmp = Join-Path $env:TEMP ('card-studio-' + [guid]::NewGuid())
New-Item -ItemType Directory $tmp | Out-Null
try {
  $zip = Join-Path $tmp 'node.zip'
  Invoke-WebRequest -UseBasicParsing "$base/$name.zip" -OutFile $zip
  if ((Get-FileHash $zip -Algorithm SHA256).Hash.ToLower() -ne $hash) { throw 'Checksum mismatch' }
  Expand-Archive $zip $tmp
  $to = Join-Path $root '.node'
  if (Test-Path $to) { Remove-Item $to -Recurse -Force }
  Move-Item (Join-Path $tmp $name) $to
} finally { Remove-Item $tmp -Recurse -Force -ErrorAction SilentlyContinue }
