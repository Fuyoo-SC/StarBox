# Compatibility entry for the former batch files. Only open this build of the native bridge.
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$version = Get-Content -Raw -Encoding UTF8 -LiteralPath (Join-Path $root 'version.json') | ConvertFrom-Json
foreach ($folder in @($root, (Join-Path $root 'desktop\publish'))) {
    foreach ($name in @('StarBridge.exe','StarBoxBridge.exe')) {
        $file = Join-Path $folder $name
        if (!(Test-Path -LiteralPath $file -PathType Leaf)) { continue }
        $pe = (Get-Item -LiteralPath $file).VersionInfo
        if ($pe.ProductVersion -ne $version.version -or $pe.FilePrivatePart -ne $version.build -or
            $pe.OriginalFilename -notin @('StarBridge.dll','StarBridge.exe','StarBoxBridge.exe')) { continue }
        Start-Process -FilePath $file -WorkingDirectory $folder -WindowStyle Normal
        return
    }
}
throw 'Open StarBridge.exe in your extracted StarBox package or build the matching Windows programs first.'
