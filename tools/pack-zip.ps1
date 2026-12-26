# Packs the slim 7-file StarBox 17.0.6Beta release zip.
# Zip layout: StarBox/{IOS用户看这里.txt, 鸿蒙用户看这里.txt, StarBox.apk, StarBox.exe, StarBoxBridge.exe, 使用步骤.txt, 星盒说明书.pdf}
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.IO.Compression
Add-Type -AssemblyName System.IO.Compression.FileSystem
$root = Split-Path -Parent $PSScriptRoot
$stage = Join-Path ([IO.Path]::GetTempPath()) ("starbox-zip-" + [guid]::NewGuid().ToString('N').Substring(0,8))
$dir = Join-Path $stage 'StarBox'
New-Item -ItemType Directory -Force -Path $dir | Out-Null
try {
  $files = @('IOS用户看这里.txt','鸿蒙用户看这里.txt','StarBox.apk','StarBox.exe','StarBoxBridge.exe','使用步骤.txt','星盒说明书.pdf')
  foreach ($f in $files) {
    $src = Join-Path $root $f
    if (-not (Test-Path -LiteralPath $src)) { throw "missing release file: $f" }
    Copy-Item -LiteralPath $src -Destination (Join-Path $dir $f)
  }
  $out = Join-Path $root 'StarBox.zip'
  if (Test-Path -LiteralPath $out) { Remove-Item -LiteralPath $out -Force }
  [IO.Compression.ZipFile]::CreateFromDirectory($stage, $out, [IO.Compression.CompressionLevel]::Optimal, $false)
  "StarBox.zip: {0:N0} bytes ({1:N1} MB)" -f (Get-Item -LiteralPath $out).Length, ((Get-Item -LiteralPath $out).Length / 1MB)
  Add-Type -AssemblyName System.IO.Compression.FileSystem
  $z = [IO.Compression.ZipFile]::OpenRead($out)
  try { $z.Entries | ForEach-Object { $_.FullName + '  ' + $_.Length } } finally { $z.Dispose() }
}
finally { Remove-Item -LiteralPath $stage -Recurse -Force -ErrorAction SilentlyContinue }


