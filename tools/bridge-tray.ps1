param([string]$Root = "", [string]$Node = "")
# StarBox bridge tray icon.
# - Lives in the Windows notification area overflow ("show hidden icons") after the pairing window
#   is hidden. Right-click menu: view pairing code / stop bridge and exit. Double-click: pairing code.
# - Exits by itself as soon as nothing listens on port 8787 any more.
# - UTF-8 with BOM on purpose: Windows PowerShell 5.1 needs the BOM to read the Chinese strings.
$ErrorActionPreference = 'SilentlyContinue'
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
[System.Windows.Forms.Application]::EnableVisualStyles()

if (-not $Root) { $Root = Split-Path -Parent $PSScriptRoot }
if (-not $Root.EndsWith('\')) { $Root += '\' }
$script:Root = $Root
$script:AppDir = Join-Path $Root 'app'
$script:Quit = $false
$script:codeForm = $null
$script:pairCode = ''
$script:btnCopy = $null
$script:btnClose = $null

$createdNew = $false
$mutex = [System.Threading.Mutex]::new($true, 'Local\StarBoxBridgeTray', [ref]$createdNew)
if (-not $createdNew) { exit 0 }

function Test-Bridge {
  try {
    foreach ($ep in [System.Net.NetworkInformation.IPGlobalProperties]::GetIPGlobalProperties().GetActiveTcpListeners()) {
      if ($ep.Port -eq 8787) { return $true }
    }
  } catch { }
  return $false
}
function Get-Code {
  $f = Join-Path $script:AppDir '.pairing'
  if (Test-Path -LiteralPath $f) { return ([System.IO.File]::ReadAllText($f)).Trim() }
  return ''
}
function Get-Urls {
  $urls = @()
  try {
    $j = Invoke-RestMethod -Uri 'http://127.0.0.1:8787/api/status' -TimeoutSec 2 -ErrorAction Stop
    if ($j -and $j.urls) {
      foreach ($u in $j.urls) {
        $url = [string]$u.url; $nm = [string]$u.name
        if ($url -and ($url -notmatch '^https?://169\.254\.')) { $urls += ,@($nm, $url) }
      }
    }
  } catch { }
  return ,$urls
}
function Show-Code {
  # Native WinForms pairing window (no cmd/bat dependency): big pairing code + connectable addresses.
  # NOTE: every control/event handler below touches ONLY $script:-scoped state. Event handlers run
  # after this function has returned, so function-local variables ($fm, $code, $btnCopy…) are gone
  # by then — that was why 复制配对码 / 关闭 did nothing and the code label could fall back to ??????.
  if ($script:codeForm -and -not $script:codeForm.IsDisposed) {
    try { if ($script:codeForm.WindowState -eq [System.Windows.Forms.FormWindowState]::Minimized) { $script:codeForm.WindowState = [System.Windows.Forms.FormWindowState]::Normal }; $script:codeForm.TopMost = $true; $script:codeForm.BringToFront(); $script:codeForm.Activate() } catch { }
    return
  }
  $code = ''
  try {
    $pf = Join-Path $script:Root 'app\.pairing'
    if (Test-Path -LiteralPath $pf) { $code = ([System.IO.File]::ReadAllText($pf)).Trim() }
  } catch { }
  if (-not $code) { try { $code = (Get-Code) } catch { }; if (-not $code) { $code = (Get-Code) } }
  if (-not $code) { $code = '—— —— ——' }
  $script:pairCode = $code
  $urls = Get-Urls
  $fm = New-Object System.Windows.Forms.Form
  $fm.Text = 'StarBox 桥接 · 配对码'
  $fm.FormBorderStyle = [System.Windows.Forms.FormBorderStyle]::FixedDialog
  $fm.MaximizeBox = $false; $fm.MinimizeBox = $false
  $fm.StartPosition = [System.Windows.Forms.FormStartPosition]::CenterScreen
  $fm.TopMost = $true
  $fm.ShowInTaskbar = $true
  $fm.BackColor = [System.Drawing.Color]::FromArgb(12, 21, 30)
  $fm.ForeColor = [System.Drawing.Color]::FromArgb(236, 243, 246)
  $fm.Font = New-Object System.Drawing.Font('Microsoft YaHei UI', 10)
  $fm.ClientSize = New-Object System.Drawing.Size(580, 388)
  if ($script:icon) { try { $fm.Icon = $script:icon } catch { } }
  $mint = [System.Drawing.Color]::FromArgb(127, 236, 205)
  $dim = [System.Drawing.Color]::FromArgb(150, 170, 182)
  $mk = { param($txt, $x, $y, $w, $h, $size, $bold, $color, $align)
    $lb = New-Object System.Windows.Forms.Label
    $lb.Text = $txt; $lb.AutoSize = $false; $lb.Bounds = New-Object System.Drawing.Rectangle($x, $y, $w, $h)
    $lb.TextAlign = $align
    $lb.Font = New-Object System.Drawing.Font('Microsoft YaHei UI', $size, $(if ($bold) { [System.Drawing.FontStyle]::Bold } else { [System.Drawing.FontStyle]::Regular }))
    $lb.ForeColor = $color; $lb.BackColor = [System.Drawing.Color]::Transparent
    $fm.Controls.Add($lb); return $lb }
  [void](& $mk 'StarBox 桥接  ·  配对码 PAIRING CODE' 0 16 580 26 10 $true $mint ([System.Drawing.ContentAlignment]::MiddleCenter))
  $lblCode = & $mk $code 0 46 580 96 54 $true ([System.Drawing.Color]::FromArgb(246, 250, 252)) ([System.Drawing.ContentAlignment]::MiddleCenter)
  [void](& $mk ('桥接 v' + $(try { ([string](Invoke-RestMethod -Uri 'http://127.0.0.1:8787/api/status' -TimeoutSec 2).version) } catch { '—' }) + '  ·  后台运行中（无窗口 / 不在任务栏）') 0 146 580 22 9 $false $dim ([System.Drawing.ContentAlignment]::MiddleCenter))
  $addrLines = @()
  if ($urls.Count -gt 0) { foreach ($u in $urls) { $addrLines += (($u[0]).Trim() + '   ' + $u[1]) } }
  else { $addrLines += '（暂时没取到地址：请确认电脑已连上 Wi-Fi / 已开热点）' }
  [void](& $mk ("手机 / 平板 / 电脑可连接的地址（同一 Wi-Fi 或热点）：`r`n" + ($addrLines -join "`r`n")) 28 178 524 86 10 $false ([System.Drawing.Color]::FromArgb(224, 234, 240)) ([System.Drawing.ContentAlignment]::MiddleLeft))
  [void](& $mk ("1. 在 App 或网页版「游戏连接」里填入上面的配对码（地址一般会自动发现）。`r`n2. 电脑端 StarBox.exe 会自动读取配对码，无需手动填写。`r`n3. 支持手机 / 平板 / 电脑多端同时连接，互不影响。") 28 270 524 62 8.5 $false $dim ([System.Drawing.ContentAlignment]::MiddleLeft))
  $btnCopy = New-Object System.Windows.Forms.Button
  $btnCopy.Text = '复制配对码'; $btnCopy.Bounds = New-Object System.Drawing.Rectangle(190, 342, 150, 34)
  $btnCopy.FlatStyle = [System.Windows.Forms.FlatStyle]::Flat; $btnCopy.FlatAppearance.BorderColor = $mint
  $btnCopy.BackColor = [System.Drawing.Color]::FromArgb(24, 44, 50); $btnCopy.ForeColor = $mint
  $btnCopy.Add_Click({
    try {
      $txt = [string]$script:pairCode
      if (-not $txt) { $txt = [string](Get-Code) }
      [System.Windows.Forms.Clipboard]::SetText($txt)
      if ($script:btnCopy) { $script:btnCopy.Text = '已复制 ✓  ' + $txt }
    } catch { if ($script:btnCopy) { try { $script:btnCopy.Text = '复制失败，请手动记下' } catch { } } }
  })
  $fm.Controls.Add($btnCopy)
  $btnClose = New-Object System.Windows.Forms.Button
  $btnClose.Text = '关闭（Esc）'; $btnClose.Bounds = New-Object System.Drawing.Rectangle(352, 342, 150, 34)
  $btnClose.FlatStyle = [System.Windows.Forms.FlatStyle]::Flat; $btnClose.FlatAppearance.BorderColor = [System.Drawing.Color]::FromArgb(90, 110, 122)
  $btnClose.BackColor = [System.Drawing.Color]::FromArgb(22, 32, 42); $btnClose.ForeColor = [System.Drawing.Color]::FromArgb(230, 238, 242)
  $btnClose.Add_Click({ try { if ($script:codeForm) { $script:codeForm.Close() } } catch { } })
  $fm.Controls.Add($btnClose)
  $fm.AcceptButton = $btnClose; $fm.CancelButton = $btnClose
  $fm.KeyPreview = $true
  $fm.Add_KeyDown({ try { if ($_.KeyCode -eq [System.Windows.Forms.Keys]::Escape) { $_.Handled = $true; if ($script:codeForm) { $script:codeForm.Close() } } } catch { } })
  $fm.Add_FormClosing({ try { $script:codeForm = $null } catch { } })
  $script:codeForm = $fm
  $script:btnCopy = $btnCopy
  $script:btnClose = $btnClose
  $fm.Show()
  try { $fm.TopMost = $true; $fm.BringToFront(); $fm.Activate(); $fm.Focus() } catch { }
}
function Stop-Bridge {
  $pids = @()
  try {
    $pids = Get-NetTCPConnection -LocalPort 8787 -State Listen -ErrorAction SilentlyContinue | Select-Object -ExpandProperty OwningProcess
  } catch { }
  if (-not $pids -or $pids.Count -eq 0) {
    $pids = @()
    foreach ($ln in (netstat -ano | Select-String ':8787' | Select-String 'LISTENING')) {
      $parts = ($ln.ToString().Trim() -split '\s+')
      if ($parts.Length -ge 5) { $pids += [int]$parts[4] }
    }
  }
  foreach ($id in ($pids | Select-Object -Unique)) {
    if ($id -and $id -gt 0) { Stop-Process -Id $id -Force -ErrorAction SilentlyContinue }
  }
}

$script:ni = New-Object System.Windows.Forms.NotifyIcon
$iconPath = Join-Path $Root 'StarBox.ico'
$exePath = Join-Path $Root 'StarBox.exe'
$icon = $null
if (Test-Path -LiteralPath $iconPath) { try { $script:icon = New-Object System.Drawing.Icon($iconPath) } catch { } }
if (-not $script:icon -and (Test-Path -LiteralPath $exePath)) { try { $script:icon = [System.Drawing.Icon]::ExtractAssociatedIcon($exePath) } catch { } }
if (-not $script:icon) { $script:icon = [System.Drawing.SystemIcons]::Application }
$script:ni.Icon = $script:icon

$code = Get-Code
$tip = 'StarBox 桥接'
if ($code) { $tip = 'StarBox 桥接 · 配对码 ' + $code }
if ($tip.Length -gt 63) { $tip = $tip.Substring(0, 63) }
$script:ni.Text = $tip

$menu = New-Object System.Windows.Forms.ContextMenuStrip
$miCode = New-Object System.Windows.Forms.ToolStripMenuItem
$miCode.Text = if ($code) { '查看配对码（' + $code + '）' } else { '查看配对码' }
$miCode.Add_Click({ Show-Code })
$miSep = New-Object System.Windows.Forms.ToolStripSeparator
$miStop = New-Object System.Windows.Forms.ToolStripMenuItem
$miStop.Text = '停止桥接并退出'
$miStop.Add_Click({
  Stop-Bridge
  $script:Quit = $true
  $script:ni.Visible = $false
  $script:ni.Dispose()
  [System.Windows.Forms.Application]::Exit()
})
[void]$menu.Items.Add($miCode)
[void]$menu.Items.Add($miSep)
[void]$menu.Items.Add($miStop)
$script:ni.ContextMenuStrip = $menu
$script:ni.Add_DoubleClick({ Show-Code })
$script:ni.Add_BalloonTipClicked({ Show-Code })
$script:ni.Visible = $true
try {
  $msg = '桥接已在后台运行'
  if ($code) { $msg += ' · 配对码 ' + $code }
  $msg += ' · 右键托盘图标可查看配对码或停止桥接'
  $script:ni.ShowBalloonTip(4000, 'StarBox 桥接', $msg, [System.Windows.Forms.ToolTipIcon]::Info)
} catch { }

$script:Timer = New-Object System.Windows.Forms.Timer
$script:Timer.Interval = 5000
$script:Timer.Add_Tick({
  if ($script:Quit -or -not (Test-Bridge)) {
    $script:Timer.Stop()
    $script:ni.Visible = $false
    $script:ni.Dispose()
    [System.Windows.Forms.Application]::Exit()
  }
})
$script:Timer.Start()
[System.Windows.Forms.Application]::Run()
$script:Timer.Dispose()
$menu.Dispose()
try { $mutex.ReleaseMutex() } catch { }