# Packs StarBox.zip for end users.
# Layout inside the zip (single top folder "StarBox/"):
#   StarBox/  ①-先看这里-配置说明.txt   ②-一键启动桥接-双击运行.bat
#             ③-将此提示词发给有工作能力的AI一键配置.txt   ④-App使用说明.pdf   StarBox.apk
#   StarBox/core/  start-mfd.bat  README.md  LICENSE  使用说明.md  app/**  proto/**
# The source repository keeps its own layout (app/, proto/, start-mfd.bat at root); only the zip is re-arranged.
#
# Usage: pwsh tools/pack-zip.ps1            -> writes .\StarBox.zip next to the repo root
param([string]$Out = "")
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.IO.Compression
Add-Type -AssemblyName System.IO.Compression.FileSystem

$root = Split-Path -Parent $PSScriptRoot
if (-not $Out) { $Out = Join-Path $root 'StarBox.zip' }

$topFiles = @(
  '①-先看这里-配置说明.txt',
  '②-一键启动桥接-双击运行.bat',
  '③-将此提示词发给有工作能力的AI一键配置.txt',
  '④-App使用说明.pdf',
  'StarBox.apk'
)
$coreFiles = @('start-mfd.bat', 'README.md', 'LICENSE', '使用说明.md')
# runtime files that must never ship
$appFiles = @('actions.js', 'check-bridge.js', 'frame.js', 'game-auth.js', 'package.json', 'package-lock.json', 'profile.js', 'server.js', 'ship-index.json')

foreach ($f in ($topFiles + $coreFiles)) {
  if (-not (Test-Path -LiteralPath (Join-Path $root $f))) { throw "missing file: $f" }
}

$stage = Join-Path ([IO.Path]::GetTempPath()) ("StarBox-pack-" + [guid]::NewGuid().ToString('N').Substring(0, 8))
$pkg = Join-Path $stage 'StarBox'
$core = Join-Path $pkg 'core'
$app = Join-Path $core 'app'
New-Item -ItemType Directory -Force -Path $pkg, $core, $app | Out-Null
try {
  foreach ($f in $topFiles) { Copy-Item -LiteralPath (Join-Path $root $f) -Destination (Join-Path $pkg $f) }
  foreach ($f in $coreFiles) { Copy-Item -LiteralPath (Join-Path $root $f) -Destination (Join-Path $core $f) }
  foreach ($f in $appFiles) { Copy-Item -LiteralPath (Join-Path $root "app\$f") -Destination (Join-Path $app $f) }
  foreach ($d in @('app\public', 'app\node_modules', 'proto')) {
    Copy-Item -LiteralPath (Join-Path $root $d) -Destination (Join-Path $core $d) -Recurse
  }
  # safety: strip any runtime state that may have slipped into the copies
  Get-ChildItem -LiteralPath $core -Recurse -Force -Include '.pairing', '.device-token', 'actions-cache.json', 'demo-frame.json', '*.log' |
    Remove-Item -Force -ErrorAction SilentlyContinue

  if (Test-Path -LiteralPath $Out) { Remove-Item -LiteralPath $Out -Force }
  # zip the "StarBox" folder itself so every entry starts with StarBox/ (includeBaseDirectory = true)
  [IO.Compression.ZipFile]::CreateFromDirectory($pkg, $Out, [IO.Compression.CompressionLevel]::Optimal, $true)
}
finally {
  Remove-Item -LiteralPath $stage -Recurse -Force -ErrorAction SilentlyContinue
}

$z = [IO.Compression.ZipFile]::OpenRead($Out)
try {
  $names = $z.Entries | ForEach-Object { $_.FullName }
  $top = $names | Where-Object { ($_ -split '/').Count -le 2 -and $_ -notmatch '/$' } | Sort-Object
  $coreTop = $names | Where-Object { $_ -match '^StarBox/core/[^/]+/?$' -and $_ -notmatch '/$' } | Sort-Object
  $bad = $names | Where-Object { $_ -match '\.(pairing|device-token)$|actions-cache\.json$|demo-frame\.json$|\.log$|probe\d*\.js$' }
  "zip    : $Out"
  "size   : {0:N0} bytes" -f (Get-Item -LiteralPath $Out).Length
  "sha256 : {0}" -f (Get-FileHash -LiteralPath $Out -Algorithm SHA256).Hash
  "entries: $($names.Count)"
  "top-level:"; $top | ForEach-Object { "  $_" }
  "core/:"; $coreTop | ForEach-Object { "  $_" }
  "runtime leftovers: $($bad.Count)"
} finally { $z.Dispose() }