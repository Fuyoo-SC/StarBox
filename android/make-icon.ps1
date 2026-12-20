# Generates the 星盒 launcher icon (dark navy plate + shield ring + box with a four-point star).
# Usage: powershell -ExecutionPolicy Bypass -File D:\StarCitizen\Deck\android\make-icon.ps1
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing

$res = 'D:\StarCitizen\Deck\android\res'
$sizes = @{ 'mipmap-mdpi' = 48; 'mipmap-hdpi' = 72; 'mipmap-xhdpi' = 96; 'mipmap-xxhdpi' = 144; 'mipmap-xxxhdpi' = 192 }

function New-RoundRect([single]$x, [single]$y, [single]$w, [single]$h, [single]$r) {
    $p = New-Object System.Drawing.Drawing2D.GraphicsPath
    $p.AddArc($x, $y, $r * 2, $r * 2, 180, 90)
    $p.AddArc($x + $w - $r * 2, $y, $r * 2, $r * 2, 270, 90)
    $p.AddArc($x + $w - $r * 2, $y + $h - $r * 2, $r * 2, $r * 2, 0, 90)
    $p.AddArc($x, $y + $h - $r * 2, $r * 2, $r * 2, 90, 90)
    $p.CloseFigure()
    return $p
}

foreach ($dir in $sizes.Keys) {
    $size = $sizes[$dir]
    $s = $size / 192.0
    $bmp = New-Object System.Drawing.Bitmap($size, $size, [System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
    $g = [System.Drawing.Graphics]::FromImage($bmp)
    $g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::AntiAlias
    $g.Clear([System.Drawing.Color]::Transparent)

    # plate
    $plate = New-RoundRect (2 * $s) (2 * $s) (188 * $s) (188 * $s) (40 * $s)
    $brush = New-Object System.Drawing.Drawing2D.LinearGradientBrush(
        (New-Object System.Drawing.PointF(0, 0)), (New-Object System.Drawing.PointF($size, $size)),
        [System.Drawing.Color]::FromArgb(255, 10, 27, 51), [System.Drawing.Color]::FromArgb(255, 4, 12, 24))
    $g.FillPath($brush, $plate)
    $edge = New-Object System.Drawing.Pen([System.Drawing.Color]::FromArgb(255, 60, 114, 181), (2.5 * $s))
    $g.DrawPath($edge, $plate)

    # shield ring: four arcs
    $cx = 96 * $s; $cy = 96 * $s; $rad = 68 * $s
    $pen = New-Object System.Drawing.Pen([System.Drawing.Color]::FromArgb(255, 159, 200, 255), (9 * $s))
    $pen.StartCap = [System.Drawing.Drawing2D.LineCap]::Flat
    $pen.EndCap = [System.Drawing.Drawing2D.LineCap]::Flat
    for ($i = 0; $i -lt 4; $i++) {
        $start = -90 + $i * 90 + 8
        $g.DrawArc($pen, ($cx - $rad), ($cy - $rad), ($rad * 2), ($rad * 2), $start, 74)
    }
    # inner thin ring
    $thin = New-Object System.Drawing.Pen([System.Drawing.Color]::FromArgb(140, 159, 200, 255), (2 * $s))
    $g.DrawEllipse($thin, ($cx - 54 * $s), ($cy - 54 * $s), (108 * $s), (108 * $s))

    # box
    $box = New-RoundRect (64 * $s) (64 * $s) (64 * $s) (64 * $s) (12 * $s)
    $boxBrush = New-Object System.Drawing.SolidBrush([System.Drawing.Color]::FromArgb(255, 18, 48, 89))
    $g.FillPath($boxBrush, $box)
    $boxPen = New-Object System.Drawing.Pen([System.Drawing.Color]::FromArgb(255, 159, 200, 255), (3.5 * $s))
    $g.DrawPath($boxPen, $box)

    # four-point star
    $pts = @()
    $outerR = 24 * $s; $innerR = 8 * $s
    for ($i = 0; $i -lt 8; $i++) {
        $a = [Math]::PI / 4 * $i - [Math]::PI / 2
        $r = if ($i % 2 -eq 0) { $outerR } else { $innerR }
        $pts += New-Object System.Drawing.PointF(($cx + [single]([Math]::Cos($a) * $r)), ($cy + [single]([Math]::Sin($a) * $r)))
    }
    $starBrush = New-Object System.Drawing.SolidBrush([System.Drawing.Color]::FromArgb(255, 230, 240, 255))
    $g.FillPolygon($starBrush, $pts)

    $g.Dispose()
    $outDir = Join-Path $res $dir
    if (-not (Test-Path $outDir)) { New-Item -ItemType Directory -Force -Path $outDir | Out-Null }
    $out = Join-Path $outDir 'ic_launcher.png'
    $bmp.Save($out, [System.Drawing.Imaging.ImageFormat]::Png)
    $bmp.Dispose()
    Write-Host ("{0}  {1}x{1}" -f $out, $size)
}
