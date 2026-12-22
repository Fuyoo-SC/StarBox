$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
Set-Location $root
$res = Join-Path $root "desktop\StarBoxDesktop\Resources\web.zip"
if (Test-Path $res) { Remove-Item $res -Force }
Compress-Archive -Path (Join-Path $root "app\public\*") -DestinationPath $res -CompressionLevel Optimal
dotnet publish (Join-Path $root "desktop\StarBoxDesktop\StarBoxDesktop.csproj") -c Release -r win-x64 --self-contained true -p:PublishSingleFile=true -o (Join-Path $root "desktop\publish")
Copy-Item (Join-Path $root "desktop\publish\StarBox.exe") (Join-Path $root "StarBox.exe") -Force
Write-Host ("StarBox.exe built: " + (Get-Item (Join-Path $root "StarBox.exe")).Length + " bytes")
