using StarBoxCore;
using System.Net.Http;
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Drawing.Text;
using System.IO;
using System.IO.Compression;
using System.Linq;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;
using StarBoxUI;

namespace StarBoxDesktop;

public sealed class MainForm : Form {
    const int MinW = 1024, MinH = 640;
    const string AppVersion = RuntimeFiles.Version;
    bool updateRunning;
    long lastTray;
    bool healthReported;
    bool scriptFailed;
    string? restoreScript;
    TaskCompletionSource<bool>? panelHealth;
    string stamp="";
    Task<bool>? bridgeCheck;
    readonly HttpClient bridgeHttp=new(new HttpClientHandler{UseProxy=false,AllowAutoRedirect=false}){Timeout=TimeSpan.FromSeconds(2)};
    const int WM_NCHITTEST = 0x0084, WM_NCLBUTTONDOWN = 0x00A1, WM_NCLBUTTONDBLCLK = 0x00A3;
    const int WM_NCMOUSEMOVE = 0x00A0, WM_NCMOUSELEAVE = 0x02A2, WM_GETMINMAXINFO = 0x0024, WM_SETCURSOR = 0x0020;
    const int HTCLIENT = 1, HTCAPTION = 2, HTMINBUTTON = 8, HTMAXBUTTON = 9, HTCLOSE = 20;
    const int HTLEFT = 10, HTRIGHT = 11, HTTOP = 12, HTTOPLEFT = 13, HTTOPRIGHT = 14, HTBOTTOM = 15, HTBOTTOMLEFT = 16, HTBOTTOMRIGHT = 17;
    const int TME_LEAVE = 0x00000010;
    const int TitleLogical = 34;

    [DllImport("user32.dll")] static extern bool ReleaseCapture();
    [DllImport("user32.dll")] static extern IntPtr SendMessage(IntPtr hWnd, int msg, IntPtr wParam, IntPtr lParam);
    [DllImport("user32.dll")] static extern bool TrackMouseEvent(ref TRACKMOUSEEVENT tme);
    [DllImport("user32.dll")] static extern bool SetForegroundWindow(IntPtr hWnd);
    [DllImport("user32.dll")] static extern IntPtr SetCursor(IntPtr hCursor);
    [DllImport("dwmapi.dll")] static extern int DwmSetWindowAttribute(IntPtr hwnd, int attr, ref int value, int size);
    [DllImport("dwmapi.dll")] static extern int DwmGetColorizationColor(out uint color, out bool opaqueBlend);

    [StructLayout(LayoutKind.Sequential)] struct TRACKMOUSEEVENT { public uint cbSize; public uint dwFlags; public IntPtr hwndTrack; public uint dwHoverTime; }
    [StructLayout(LayoutKind.Sequential)] struct POINT { public int X, Y; }
    [StructLayout(LayoutKind.Sequential)] struct MINMAXINFO { public POINT ptReserved, ptMaxSize, ptMaxPosition, ptMinTrackSize, ptMaxTrackSize; }

    static readonly Color BootBg = Color.FromArgb(10, 18, 28);
    internal static void DLog(string msg) {
        if(RuntimeFiles.Probe)RuntimeFiles.ProbeEvent("desktop",msg);
    }
    readonly WebView2 web = new() { Dock = DockStyle.Fill, DefaultBackgroundColor = Color.FromArgb(5, 13, 22) };
    readonly System.Windows.Forms.Timer revealTimer = new() { Interval = 9000 };
    // r21：WebView2 黑屏自愈——JS 心跳看门狗 + 渲染/GPU 进程失败重载
    readonly System.Windows.Forms.Timer healthTimer = new() { Interval = 2500 };
    long lastHbTick, lastRecoverTick; int hbLogN;
    int recoverCount;
    bool recovering;
    string? lastNavUrl;
    NotifyIcon? tray;
    System.Threading.Mutex? trayMutex;
    bool trayOwner, revealed;
    bool full, maximized, forceExit;
    Rectangle normalBounds, savedFullBounds;
    bool savedFullMaximized;
    string spawnCfgArg = "";
    DateTime lastSpawn = DateTime.MinValue;
    string? webDir;

    // native titlebar theme / hover
    Color tbBg1 = Color.FromArgb(11, 29, 51), tbBg2 = Color.FromArgb(7, 20, 38);
    Color tbFg = Color.FromArgb(216, 235, 255), tbMute = Color.FromArgb(111, 155, 204);
    Color tbBorder = Color.FromArgb(120, 175, 235), tbHover = Color.FromArgb(122, 192, 255);
    bool tbLight;
    int hoverBtn; // 0 none, 1 min, 2 max, 3 close
    Color accentBorder = Color.FromArgb(76, 194, 255);
    int BorderPx => Math.Max(1, (int)Math.Round(DeviceDpi / 96.0));

    // close policy
    bool policyAsk = true;
    string policyRemember = "";   // "" = 尚未记住动作（未勾选「每次询问」时首次关闭仍会询问一次）

    int TitleH => Math.Max(26, (int)Math.Round(TitleLogical * DeviceDpi / 96.0));

    public MainForm(string[] args) {
        Text = "星盒 StarBox " + AppVersion;
        try { Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath); } catch { }
        AutoScaleMode = AutoScaleMode.None;
        // 17.0.4-r2: 保留无边框视觉，但顶部 34px 由 WinForms 原生绘制标题栏，
        // 从而获得：Win11 吸附布局菜单（WM_NCHITTEST=HTMAXBUTTON）、原生拖拽吸附、正确的上边缩放光标。
        FormBorderStyle = FormBorderStyle.Sizable;
        MinimumSize = new Size(MinW, MinH);
        StartPosition = FormStartPosition.Manual;
        BackColor = BootBg;
        KeyPreview = true;
        LoadClosePolicy();
        int x = -1, y = -1, w = 1280, h = 800;
        foreach (var a in args) {
            if (a.StartsWith("--x=")) int.TryParse(a[4..], out x);
            else if (a.StartsWith("--y=")) int.TryParse(a[4..], out y);
            else if (a.StartsWith("--w=")) int.TryParse(a[4..], out w);
            else if (a.StartsWith("--h=")) int.TryParse(a[4..], out h);
            else if (a.StartsWith("--spawncfg=")) {
                try { spawnCfgArg = System.Text.Encoding.UTF8.GetString(Convert.FromBase64String(a[11..])); } catch { }
            }
        }
        var wa = Screen.PrimaryScreen?.WorkingArea ?? new Rectangle(0, 0, 1280, 800);
        w = Math.Max(MinW, Math.Min(w, wa.Width));
        h = Math.Max(MinH, Math.Min(h, wa.Height));
        if (x < 0 || y < 0) { x = wa.X + (wa.Width - w) / 2; y = wa.Y + (wa.Height - h) / 2; }
        x = Math.Max(wa.X, Math.Min(x, wa.Right - w));
        y = Math.Max(wa.Y, Math.Min(y, wa.Bottom - h));
        Bounds = new Rectangle(x, y, w, h);
        normalBounds = Bounds;
        // r23：黑屏根因是 WinForms Opacity=0→1 会启用 WS_EX_LAYERED 分层窗口，与 WebView2 合成器冲突时整窗纯黑；
        // 改为窗口始终不透明，启动阶段先停放在屏幕外，官方开场动画首帧就绪后再移回 normalBounds。
        Bounds = new Rectangle(normalBounds.X - 30000, normalBounds.Y, normalBounds.Width, normalBounds.Height);
        DoubleBuffered = true;
        Padding = new Padding(BorderPx, TitleH, BorderPx, BorderPx);
        Controls.Add(web);
        KeyDown += (_, e) => {
            if (e.KeyCode == Keys.F11) { e.Handled = true; ToggleFullscreen(); }
            else if (e.KeyCode == Keys.Escape && full) { e.Handled = true; ToggleFullscreen(); }
        };
        revealTimer.Tick += (_, _) => { revealTimer.Stop(); RevealWindow(); };
        healthTimer.Tick += (_, _) => HealthCheck();
        Shown += async (_, _) => {
            TryRoundCorners();
            ApplyAccentBorder();
            if(!RuntimeFiles.Probe)InitTray();
            else{ShowInTaskbar=false;normalBounds=Bounds;}
            bridgeCheck=EnsureLocalBridgeAsync();
            revealTimer.Start();
            healthTimer.Start();
            await InitWebAsync();
        };
        Resize += (_, _) => { if (revealed) { try { web.Invalidate(); } catch { } } };
        Activated += (_, _) => { if (revealed) { try { web.Invalidate(); } catch { } } };
    }
 
    // r21：黑屏看门狗。页面每 1 秒上报一次 hb；可见状态下超过 9 秒无心跳，或收到 WebView2 进程失败事件时重载页面。
    void HealthCheck() {
        if(RuntimeFiles.Probe&&File.Exists(Path.Combine(RuntimeFiles.Home,"stop"))){ExitApplication();return;}
        if (IsDisposed || !revealed || recovering) return;
        try {
            if (WindowState == FormWindowState.Minimized || !Visible) return;
            long now = Environment.TickCount64;
            if (lastHbTick > 0 && now - lastHbTick > 9000) {
                DLog("HealthCheck timeout hbAge=" + (now - lastHbTick));
                lastHbTick = now;   // 给重载留出新的心跳窗口，避免连续重载
                RecoverWeb("heartbeat-timeout");
            }
        } catch { }
    }

    void RecoverWeb(string reason) {
        try {
            DLog("RecoverWeb " + reason + " recovering=" + recovering);
            if (recovering || IsDisposed) return;
            long now = Environment.TickCount64;
            if (lastRecoverTick > 0 && now - lastRecoverTick < 4000) return;
            lastRecoverTick = now;
            recovering = true;
            try { web.Invalidate(); } catch { }
            try {
                if (web.CoreWebView2 != null) {
                    recoverCount++;
                    try { web.CoreWebView2.Reload(); } catch {
                        if (!string.IsNullOrEmpty(lastNavUrl)) web.CoreWebView2.Navigate(lastNavUrl);
                        else web.CoreWebView2.Navigate("https://starbox.local/index.html?desktop=1&nosw=1");
                    }
                } else if (!string.IsNullOrEmpty(lastNavUrl)) {
                    try { web.CoreWebView2?.Navigate(lastNavUrl); } catch { }
                }
            } catch { }
            var t = new System.Windows.Forms.Timer { Interval = 2600 };
            t.Tick += (_, _) => {
                try {
                    t.Stop(); t.Dispose();
                    recovering = false;
                    lastHbTick = Environment.TickCount64;
                    if (revealed) { try { web.Invalidate(); } catch { } }
                } catch { recovering = false; }
            };
            t.Start();
        } catch { recovering = false; }
    }

    void RevealWindow() {
        if (revealed) return;
        revealed = true;
        try { revealTimer.Stop(); } catch { }
        // 等 WebView2 官方开场动画首帧真正提交到合成器后再显示窗口，避免首帧尚未上屏时露出黑屏
        var delay = new System.Windows.Forms.Timer { Interval = 140 };
        delay.Tick += (_, _) => {
            try {
                delay.Stop(); delay.Dispose();
                Bounds = normalBounds;
                DLog("RevealWindow bounds=" + Bounds + " webBounds=" + web.Bounds + " visible=" + web.Visible);
                if(!RuntimeFiles.Probe){
                    // W15：启动/最小化唤起后不可见——强制显示并置前（TopMost 闪切 + SetForegroundWindow）
                    try { if (!Visible) Show(); } catch { }
                    try { WindowState = FormWindowState.Normal; } catch { }
                    try { Activate(); BringToFront(); } catch { }
                    try { TopMost = true; TopMost = false; } catch { }
                    try { SetForegroundWindow(Handle); } catch { }
                }
                try { web.CoreWebView2?.ExecuteScriptAsync("window.__sbStartBoot && window.__sbStartBoot();"); } catch { }
                PostWindowState();
            } catch { }
        };
        delay.Start();
    }

    protected override CreateParams CreateParams {
        get {
            var cp = base.CreateParams;
            cp.Style |= 0x00010000 | 0x00020000 | 0x00040000 | 0x02000000 | 0x04000000; // WS_MAXIMIZEBOX | WS_MINIMIZEBOX | WS_THICKFRAME（Win11 吸附布局） | WS_CLIPCHILDREN | WS_CLIPSIBLINGS
            return cp;
        }
    }

    [DllImport("user32.dll")] static extern int GetWindowLong(IntPtr hWnd, int nIndex);
    [DllImport("user32.dll")] static extern int SetWindowLong(IntPtr hWnd, int nIndex, int dwNewLong);
    [DllImport("user32.dll")] static extern bool SetWindowPos(IntPtr hWnd, IntPtr hAfter, int x, int y, int cx, int cy, uint flags);
    protected override void OnHandleCreated(EventArgs e) {
        base.OnHandleCreated(e);
        // WinForms 的 FormBorderStyle.None 会清掉 WS_THICKFRAME；Win11 吸附布局悬浮菜单需要可调整大小边框
        try {
            int st = GetWindowLong(Handle, -16);
            if ((st & 0x00040000) == 0) SetWindowLong(Handle, -16, st | 0x00040000);
            SetWindowPos(Handle, IntPtr.Zero, 0, 0, 0, 0, 0x27);
        } catch { }
        ApplyTitlePadding();
        ApplyAccentBorder();
    }
    protected override void OnDpiChanged(DpiChangedEventArgs e) {
        base.OnDpiChanged(e);
        ApplyTitlePadding();
        ApplyAccentBorder();
        Invalidate();
    }
    void InvalidateTitle() { try { Invalidate(new Rectangle(0, 0, ClientSize.Width, TitleH)); } catch { } }
    void ApplyTitlePadding() {
        try {
            var want = full ? new Padding(0) : new Padding(BorderPx, TitleH, BorderPx, BorderPx);
            if (Padding != want) Padding = want;
        } catch { }
    }

    void TryRoundCorners() {
        try { int pref = 2; DwmSetWindowAttribute(Handle, 33, ref pref, sizeof(int)); } catch { }
    }

    // Win11 细边框随系统个性色（设置 → 个性化 → 颜色）
    void ApplyAccentBorder() {
        try {
            int color = 0;
            foreach (var path in new[] {
                @"Software\Microsoft\Windows\CurrentVersion\Explorer\Accent",
                @"Software\Microsoft\Windows\DWM" }) {
                using var k = Microsoft.Win32.Registry.CurrentUser.OpenSubKey(path);
                if (k?.GetValue("AccentColor") is int iv && (iv & 0x00FFFFFF) != 0) { color = iv; break; }
            }
            if ((color & 0x00FFFFFF) == 0) {
                uint dc; bool opaque;
                if (DwmGetColorizationColor(out dc, out opaque) == 0) color = unchecked((int)(dc & 0x00FFFFFF));
            }
            int cref = color & 0x00FFFFFF;
            if (cref != 0) {
                accentBorder = Color.FromArgb(cref & 255, (cref >> 8) & 255, (cref >> 16) & 255);
                DwmSetWindowAttribute(Handle, 34, ref cref, sizeof(int)); // DWMWA_BORDER_COLOR（Win11 支持时）
            }
            Invalidate();
        } catch { }
    }

    void DrawWindowBorder(Graphics g) {
        if (full) return;
        int W = ClientSize.Width, H = ClientSize.Height, B = BorderPx;
        if (W < B * 3 || H < B * 3) return;
        using var br = new SolidBrush(accentBorder);
        g.FillRectangle(br, 0, 0, W, B);
        g.FillRectangle(br, 0, H - B, W, B);
        g.FillRectangle(br, 0, B, B, H - B * 2);
        g.FillRectangle(br, W - B, B, B, H - B * 2);
    }

    // ------------------------------------------------------------------ close policy / tray
    static string PolicyFile => Path.Combine(RuntimeFiles.Home,"close-policy.txt");
    void LoadClosePolicy() {
        try {
            if (!File.Exists(PolicyFile)) return;
            foreach (var ln in File.ReadAllLines(PolicyFile)) {
                var kv = ln.Split('=', 2);
                if (kv.Length != 2) continue;
                if (kv[0] == "ask") policyAsk = kv[1].Trim() != "0";
                else if (kv[0] == "remember") { var rv = kv[1].Trim(); policyRemember = (rv == "exit" || rv == "tray") ? rv : ""; }
            }
        } catch { }
    }
    void SaveClosePolicy(bool ask, string action) {
        try {
            RuntimeFiles.WriteAtomic(PolicyFile, "ask=" + (ask ? "1" : "0") + "\nremember=" + action + "\n");
            policyAsk = ask;
            policyRemember = action;
        } catch (Exception e) when (e is IOException or UnauthorizedAccessException) {
            RuntimeFiles.ProbeEvent("close-policy-not-saved", new { ask = policyAsk, action = policyRemember });
            if (!RuntimeFiles.Probe) NoticeDialog.Show(this, "星盒设置", "未能保存关闭选项，仍使用原设置。请检查磁盘空间和数据目录权限。", NoticeButtons.Ok, true);
        }
        PostPolicyToWeb();
    }
    string PolicyJson() => "{\"ask\":" + (policyAsk ? "true" : "false") + ",\"action\":\"" + policyRemember + "\"}";
    void PostPolicyToWeb() {
        try { web.CoreWebView2?.ExecuteScriptAsync("window.__sbDeskPolicy && window.__sbDeskPolicy(" + PolicyJson() + ");"); } catch { }
    }

    void InitTray() {
        TryBecomeTrayOwner();
    }
    void TryBecomeTrayOwner() {
        if(RuntimeFiles.Probe)return;
        if (tray != null) return;
        try {
            // 多个星盒 exe 实例共用一个托盘图标：由最先取得命名互斥量的实例负责创建图标与汇总菜单
            var m = new System.Threading.Mutex(true, "Local\\StarBox.Exe.TrayIcon.1704", out bool created);
            if (!created) { try { m.Dispose(); } catch { } return; }
            trayMutex = m; trayOwner = true;
            tray = new NotifyIcon {
                Icon = Icon ?? SystemIcons.Application,
                Text = "星盒 StarBox",
                Visible = true,
            };
            tray.MouseUp+=OnTray;
            tray.MouseClick+=OnTray;
        } catch { }
    }
    List<MenuEntry> BuildTrayEntries() {
        var inst = Win32Tray.Instances(Process.GetCurrentProcess().ProcessName, "星盒 StarBox");
        var entries = new List<MenuEntry>();
        int idx = 1;
        foreach (var it in inst) {
            var hwnd = it.hwnd; var pid = it.pid;
            // 右键「星盒X」→「退出」只向该实例发送带目标 PID/HWND 的退出消息（wParam=PID, lParam=HWND），
            // 接收端严格校验，确保隐藏菜单中关闭某一个星盒不会误退其它实例。
            var kids = new List<MenuEntry> { new MenuEntry("退出", false, () => { try { Win32Tray.PostMessage(hwnd, Win32Tray.ForceExitMsg, new IntPtr(pid), hwnd); } catch { } }, null, true) };
            entries.Add(new MenuEntry("星盒" + (idx++), it.dot, () => { RestoreWindowAt(hwnd); }, kids));
        }
        entries.Add(new MenuEntry("设备授权",false,OpenDevices));
        entries.Add(new MenuEntry("检查星盒更新",false,()=>_ = CheckUpdateAsync()));
        entries.Add(new MenuEntry("全部退出", false, ExitAllInstances));
        return entries;
    }
    void ShowTrayMenu() {
        try {
            DarkPopupMenu? menu = null;
            menu = new DarkPopupMenu(BuildTrayEntries());
            menu.OnRefreshRequested = () => {
                // 目标实例收到 ForceExitMsg 后异步退出；稍等片刻再刷新剩余实例，期间菜单保持打开
                var timer = new System.Windows.Forms.Timer { Interval = 320 };
                timer.Tick += (_, _) => {
                    timer.Stop(); timer.Dispose();
                    try { if (menu != null && !menu.IsDisposed && menu.Visible) menu.ReloadEntries(BuildTrayEntries()); } catch { }
                };
                timer.Start();
            };
            menu.ShowUpperLeftOf(Cursor.Position);
        } catch { }
    }
    void RestoreWindowAt(IntPtr hwnd) {
        try { Win32Tray.ActivateWindow(hwnd); } catch { }
    }
    void RestoreFromTraySmart() {
        try {
            // 优先恢复本实例（图标拥有者）；本实例已在前台时，恢复第一个隐藏/最小化的其它星盒
            if (!Visible || WindowState == FormWindowState.Minimized) { RestoreFromTray(); return; }
            var inst = Win32Tray.Instances(Process.GetCurrentProcess().ProcessName, "星盒 StarBox");
            foreach (var it in inst) {
                if (it.hwnd == Handle) continue;
                if (!Win32Tray.IsWindowVisible(it.hwnd) || Win32Tray.IsIconic(it.hwnd)) { Win32Tray.ActivateWindow(it.hwnd); return; }
            }
            RestoreFromTray();
        } catch { RestoreFromTray(); }
    }
    void RestoreFromTray() {
        try {
            ShowInTaskbar = true;
            if (WindowState == FormWindowState.Minimized) WindowState = FormWindowState.Normal;
            Show();
            Activate();
            BringToFront();
            Invalidate();
        } catch { }
    }
    void HideToTray() {
        try {
            // 先隐藏再取消任务栏按钮，避免可见状态下切换 ShowInTaskbar 触发窗口重排/重绘闪烁
            Hide();
            ShowInTaskbar = false;
            if (full) ToggleFullscreen();
            // 17.0.7: 隐藏到托盘时不再调用系统气泡通知；托盘图标和提示文字保留。
        } catch { }
    }
    void ExitAllInstances() {
        try {
            var inst = Win32Tray.Instances(Process.GetCurrentProcess().ProcessName, "星盒 StarBox");
            if (inst.Count == 0) { ExitApplication(); return; }
            foreach (var it in inst) Win32Tray.PostMessage(it.hwnd, Win32Tray.ForceExitMsg, new IntPtr(it.pid), it.hwnd);
        } catch { ExitApplication(); }
    }
    void ExitApplication() {
        forceExit = true;
        try { revealTimer.Stop(); } catch { }
        try { Hide(); ShowInTaskbar = false; } catch { }
        try { tray?.Dispose(); tray = null; } catch { }
        try {
            if (trayOwner) {
                trayOwner = false;
                try { trayMutex?.ReleaseMutex(); } catch { }
                try { trayMutex?.Dispose(); } catch { }
                trayMutex = null;
                // 通知其它仍在运行的星盒实例接管托盘图标，保证始终只有一个图标
                Win32Tray.PostMessage((IntPtr)0xFFFF, Win32Tray.TrayReleasedMsg, IntPtr.Zero, IntPtr.Zero);
            }
        } catch { }
        // r23：正常退出前显式释放 WebView2，避免遗留浏览器进程导致下一次启动黑屏/创建环境卡死
        try { web?.Dispose(); } catch { }
        try { Application.Exit(); } catch { }
    }
    public void RequestCloseAction() {
        // policyAsk=true：每次询问；未勾选「每次询问」且尚未记住动作：首次询问一次并自动记住，之后不再询问
        bool firstAskOnly = !policyAsk && policyRemember == "";
        if (policyAsk || firstAskOnly) {
            using var dlg = new CloseChoiceDialog("星盒", "星盒 StarBox", Color.FromArgb(127, 216, 255), firstAskOnly);
            dlg.ShowDialog(this);
            var action = dlg.Action;
            if (action != "exit" && action != "tray") return; // 取消关闭
            if (dlg.Remember || firstAskOnly) {
                SaveClosePolicy(false, action);
            }
            PerformCloseAction(action);
        } else {
            PerformCloseAction(policyRemember == "exit" ? "exit" : "tray");
        }
    }
    void PerformCloseAction(string action) {
        if (action == "exit") ExitApplication();
        else HideToTray();
    }
    protected override void OnFormClosing(FormClosingEventArgs e) {
        if (forceExit) { base.OnFormClosing(e); return; }
        e.Cancel = true;
        RequestCloseAction();
    }

    // ------------------------------------------------------------------ window state / native titlebar
    protected override void OnResize(EventArgs e) {
        base.OnResize(e);
        // 最小化过程中不刷新标题栏/不做布局同步，避免收起动画时重绘闪烁
        if (WindowState == FormWindowState.Minimized) return;
        if (!revealed) return; // 启动停放屏幕外阶段不覆盖 normalBounds
        // 原生拖拽吸附 / 系统最大化时同步给网页
        if (!full && !maximized && WindowState == FormWindowState.Maximized) maximized = true;
        else if (!full && maximized && WindowState == FormWindowState.Normal && Bounds != normalBounds) {
            if (Bounds.Width >= MinW && Bounds.Height >= MinH && Bounds.Location != Screen.FromControl(this).WorkingArea.Location) normalBounds = Bounds;
        }
        PostWindowState();
        if (full || maximized || WindowState != FormWindowState.Normal) return;
        try {
            if (ClientSize.Width < 40 || ClientSize.Height < 40) return;
            // 不再在侧向拖拽时强制改回 4:3：那会与系统拖拽捕获冲突，导致松手后窗口弹到屏幕外、拖动顶栏越拖越大
            if (Bounds.Width >= MinW && Bounds.Height >= MinH) normalBounds = Bounds;
        } catch { }
        InvalidateTitle();
    }

    void PostFull() {
        try {
            web.CoreWebView2?.PostWebMessageAsJson("{\"sb\":\"fullscreen\",\"full\":" + (full ? "true" : "false") +
                ",\"maximized\":" + (maximized ? "true" : "false") + "}");
        } catch { }
    }

    void PostWindowState() {
        try {
            if (web.CoreWebView2 == null) return;
            web.CoreWebView2.PostWebMessageAsJson("{\"sb\":\"window\",\"full\":" + (full ? "true" : "false") +
                ",\"maximized\":" + ((maximized || WindowState == FormWindowState.Maximized) ? "true" : "false") + "}");
        } catch { }
    }

    void ToggleFullscreen() {
        if (!full) {
            savedFullBounds = Bounds;
            savedFullMaximized = maximized;
            maximized = false;
            full = true;
            WindowState = FormWindowState.Normal;
            ApplyTitlePadding();
            Bounds = Screen.FromControl(this).Bounds;
            WindowState = FormWindowState.Maximized;
        } else {
            WindowState = FormWindowState.Normal;
            full = false;
            ApplyTitlePadding();
            Bounds = savedFullBounds;
            if (savedFullMaximized) {
                maximized = true;
                Bounds = Screen.FromControl(this).WorkingArea;
            }
        }
        Invalidate();
        PostFull();
    }

    void ToggleMaximize() {
        if (full) return;
        if (WindowState == FormWindowState.Maximized) {
            WindowState = FormWindowState.Normal;
            if (normalBounds.Width >= MinW) Bounds = normalBounds;
            maximized = false;
        } else if (!maximized) {
            if (WindowState == FormWindowState.Normal) normalBounds = Bounds;
            maximized = true;
            Bounds = Screen.FromControl(this).WorkingArea;
        } else {
            maximized = false;
            Bounds = normalBounds;
        }
        InvalidateTitle();
        PostFull();
    }

    void BeginDrag() {
        if (full) return;
        try {
            if (maximized) {
                var cur = Cursor.Position;
                int w = normalBounds.Width, h = normalBounds.Height;
                var wa = Screen.FromPoint(cur).WorkingArea;
                int nx = Math.Max(wa.X, Math.Min(cur.X - w / 2, wa.Right - w));
                int ny = Math.Max(wa.Y, Math.Min(cur.Y - 14, wa.Bottom - h));
                maximized = false;
                WindowState = FormWindowState.Normal;
                Bounds = new Rectangle(nx, ny, w, h);
                PostFull();
            }
            ReleaseCapture();
            SendMessage(Handle, WM_NCLBUTTONDOWN, (IntPtr)HTCAPTION, IntPtr.Zero);
        } catch { }
    }

    void BeginResize(string dir) {
        if (full || maximized) return;
        int code = dir switch {
            "left" => HTLEFT, "right" => HTRIGHT, "top" => HTTOP, "topleft" => HTTOPLEFT,
            "topright" => HTTOPRIGHT, "bottom" => 15, "bottomleft" => 16, "bottomright" => 17, _ => 0,
        };
        if (code == 0) return;
        try {
            ReleaseCapture();
            SendMessage(Handle, WM_NCLBUTTONDOWN, (IntPtr)code, IntPtr.Zero);
        } catch { }
    }

    int HitTestTitlebar(Point cp) {
        int W = ClientSize.Width, H = ClientSize.Height, T = TitleH, B = BorderPx;
        if (full) return HTCLIENT;
        if (cp.Y >= T) {
            // 内容区四周的细边框留白也可拖拽缩放
            bool bl = cp.X < B, br = cp.X >= W - B, bb = cp.Y >= H - B;
            if (bb && bl) return HTBOTTOMLEFT;
            if (bb && br) return HTBOTTOMRIGHT;
            if (bb) return HTBOTTOM;
            if (bl) return HTLEFT;
            if (br) return HTRIGHT;
            return HTCLIENT;
        }
        if (cp.Y < 0 || cp.X < 0 || cp.X > W) return HTCLIENT;
        float s = DeviceDpi / 96f;
        int edge = Math.Max(5, (int)Math.Round(6 * s));
        if (cp.Y < edge) {
            if (cp.X < edge) return HTTOPLEFT;
            if (cp.X > W - edge) return HTTOPRIGHT;
            return HTTOP;
        }
        if (cp.X < edge) return HTLEFT;
        if (cp.X > W - edge) return HTRIGHT;
        int bw = (int)Math.Round(46 * s);
        if (cp.X >= W - bw) return HTCLOSE;
        if (cp.X >= W - bw * 2) return HTMAXBUTTON;
        if (cp.X >= W - bw * 3) return HTMINBUTTON;
        return HTCAPTION;
    }

    protected override void WndProc(ref Message m) {
        try {
            if (m.Msg == 0x0083 && m.WParam != IntPtr.Zero) { m.Result = IntPtr.Zero; return; } // WM_NCCALCSIZE：保留 WS_THICKFRAME 但去掉系统标题栏，Win11 吸附菜单才可用
            if (m.Msg == 0x0320 || m.Msg == 0x001A) BeginInvoke((Action)ApplyAccentBorder); // WM_DWMCOLORIZATIONCOLORCHANGED / WM_SETTINGCHANGE
            if (m.Msg == (int)Win32Tray.ForceExitMsg) {
                // wParam=目标 PID，lParam=目标 HWND；0/0 仅保留给旧版“全部退出”广播兼容。
                // 非本实例的退出消息直接忽略，修复隐藏菜单中关闭某一个星盒却全部退出的问题。
                long tp = m.WParam.ToInt64();
                IntPtr th = m.LParam;
                bool forMe = (tp == 0 && th == IntPtr.Zero) || (tp == Environment.ProcessId && (th == IntPtr.Zero || th == Handle));
                if (!forMe) return;
                forceExit = true;
                BeginInvoke((Action)(() => ExitApplication()));
                return;
            }
            if (m.Msg == (int)Win32Tray.TrayReleasedMsg) {
                BeginInvoke((Action)TryBecomeTrayOwner);
                return;
            }
            if (!full && m.Msg == WM_SETCURSOR) {
                // 自绘上边框后由窗口自己统一设置缩放光标，避免部分上边缘仍显示普通箭头
                int ht = (int)(m.LParam.ToInt64() & 0xFFFF);
                IntPtr cur = IntPtr.Zero;
                if (ht == HTTOP || ht == HTBOTTOM) cur = Cursors.SizeNS.Handle;
                else if (ht == HTLEFT || ht == HTRIGHT) cur = Cursors.SizeWE.Handle;
                else if (ht == HTTOPLEFT || ht == HTBOTTOMRIGHT) cur = Cursors.SizeNWSE.Handle;
                else if (ht == HTTOPRIGHT || ht == HTBOTTOMLEFT) cur = Cursors.SizeNESW.Handle;
                if (cur != IntPtr.Zero) { SetCursor(cur); m.Result = (IntPtr)1; return; }
            }
            if (!full && m.Msg == WM_NCHITTEST) {
                long lp = m.LParam.ToInt64();
                int sx = (short)(lp & 0xFFFF), sy = (short)((lp >> 16) & 0xFFFF);
                var cp = PointToClient(new Point(sx, sy));
                int hit = HitTestTitlebar(cp);
                int hb = hit == HTMINBUTTON ? 1 : hit == HTMAXBUTTON ? 2 : hit == HTCLOSE ? 3 : 0;
                if (hb != hoverBtn) { hoverBtn = hb; InvalidateTitle(); }
                try {
                    var tme = new TRACKMOUSEEVENT { cbSize = (uint)Marshal.SizeOf<TRACKMOUSEEVENT>(), dwFlags = TME_LEAVE, hwndTrack = Handle };
                    TrackMouseEvent(ref tme);
                } catch { }
                m.Result = (IntPtr)hit;
                return;
            }
            if (m.Msg == WM_NCMOUSELEAVE) {
                if (hoverBtn != 0) { hoverBtn = 0; InvalidateTitle(); }
            }
            if (!full && m.Msg == WM_GETMINMAXINFO) {
                try {
                    var mi = Marshal.PtrToStructure<MINMAXINFO>(m.LParam);
                    var sc = Screen.FromHandle(Handle);
                    var wa = sc.WorkingArea; var sb = sc.Bounds;
                    mi.ptMaxPosition.X = wa.X - sb.X; mi.ptMaxPosition.Y = wa.Y - sb.Y;
                    mi.ptMaxSize.X = wa.Width; mi.ptMaxSize.Y = wa.Height;
                    mi.ptMinTrackSize.X = MinW; mi.ptMinTrackSize.Y = MinH;
                    Marshal.StructureToPtr(mi, m.LParam, false);
                } catch { }
                base.WndProc(ref m);
                return;
            }
            if (!full && m.Msg == WM_NCLBUTTONDOWN) {
                int code = m.WParam.ToInt32();
                if (code == HTCLOSE) { RequestCloseAction(); return; }
                if (code == HTMAXBUTTON) { ToggleMaximize(); return; }
                if (code == HTMINBUTTON) { WindowState = FormWindowState.Minimized; return; }
                if (code == HTCAPTION) { hoverBtn = 0; }
            }
            if (!full && m.Msg == WM_NCLBUTTONDBLCLK) {
                if (m.WParam.ToInt32() == HTCAPTION) { ToggleMaximize(); return; }
            }
        } catch { }
        base.WndProc(ref m);
    }

    protected override void OnMouseLeave(EventArgs e) {
        base.OnMouseLeave(e);
        if (hoverBtn != 0) { hoverBtn = 0; InvalidateTitle(); }
    }

    protected override void OnPaintBackground(PaintEventArgs e) {
        // 只绘制上框区域，绝不整窗擦除（否则最小化/关闭时 WebView 子窗口被短暂揭开，会闪出整片深蓝/深黑）
        try {
            if (full) return;
            // 用 FillRectangle 而不是 Graphics.Clear：Clear 会忽略裁剪区擦掉整窗，导致最小化/关闭闪屏
            using var sb = new SolidBrush(tbBg1);
            e.Graphics.FillRectangle(sb, new Rectangle(0, 0, ClientSize.Width, TitleH));
            // 两侧与底部细边框留白同样用系统个性色填充
            int B = BorderPx, W = ClientSize.Width, H = ClientSize.Height;
            using var ab = new SolidBrush(accentBorder);
            if (W > B * 2 && H > TitleH + B) {
                e.Graphics.FillRectangle(ab, 0, TitleH, B, H - TitleH);
                e.Graphics.FillRectangle(ab, W - B, TitleH, B, H - TitleH);
                e.Graphics.FillRectangle(ab, 0, H - B, W, B);
            }
        } catch { }
    }

    protected override void OnPaint(PaintEventArgs e) {
        var g = e.Graphics;
        g.SmoothingMode = SmoothingMode.AntiAlias;
        g.TextRenderingHint = TextRenderingHint.ClearTypeGridFit;
        if (full || ClientSize.Height < TitleH + 20 || ClientSize.Width < 200) return;
        g.SetClip(new Rectangle(0, 0, ClientSize.Width, TitleH));
        using (var sb = new SolidBrush(tbBg1)) g.FillRectangle(sb, new Rectangle(0, 0, ClientSize.Width, TitleH));
        DrawTitlebar(g);
        DrawWindowBorder(g);
    }

    void DrawTitlebar(Graphics g) {
        int W = ClientSize.Width, T = TitleH;
        float s = DeviceDpi / 96f;
        var tr = new Rectangle(0, 0, W, T);
        // 上框与网页当前界面背景同色：纯色铺满，无渐变
        using (var sb = new SolidBrush(tbBg1)) g.FillRectangle(sb, tr);
        // 上框下边界指示细线：始终为基于当前背景色的浅色
        using (var lb = new SolidBrush(BlendColor(tbBg1, Color.White, 0.24f))) g.FillRectangle(lb, 0, T - 1, W, 1);

        // 品牌标识（与 exe / APK 统一的星盒蓝色四角星图标）
        float iconSize = 19f * s, ix = 12f * s, iy = (T - iconSize) / 2f;
        bool drewIcon = false;
        try {
            if (!string.IsNullOrEmpty(webDir)) {
                string ip = Path.Combine(webDir, "icons", "title-mark.png");
                if (File.Exists(ip)) {
                    using var img = Image.FromFile(ip);
                    g.InterpolationMode = InterpolationMode.HighQualityBicubic;
                    g.DrawImage(img, ix, iy, iconSize, iconSize);
                    drewIcon = true;
                }
            }
        } catch { drewIcon = false; }
        if (!drewIcon) {
            using var rg = new LinearGradientBrush(new RectangleF(ix, iy, iconSize, iconSize), Color.FromArgb(70, 150, 240), Color.FromArgb(24, 84, 168), 90f);
            g.FillEllipse(rg, ix, iy, iconSize, iconSize);
            using var sp = new Pen(Color.White, 1.8f * s) { LineJoin = LineJoin.Miter };
            float cx = ix + iconSize / 2, cy = iy + iconSize / 2, rr = iconSize * 0.30f;
            g.DrawPolygon(sp, new[] {
                new PointF(cx, cy - rr), new PointF(cx + rr * 0.28f, cy - rr * 0.28f), new PointF(cx + rr, cy), new PointF(cx + rr * 0.28f, cy + rr * 0.28f),
                new PointF(cx, cy + rr), new PointF(cx - rr * 0.28f, cy + rr * 0.28f), new PointF(cx - rr, cy), new PointF(cx - rr * 0.28f, cy - rr * 0.28f)
            });
        }

        float tx = ix + iconSize + 8f * s;
        float cyText = T / 2f;
        using var fName = new Font("Microsoft YaHei UI", 12f * s, FontStyle.Bold, GraphicsUnit.Pixel);
        using var fVer = new Font("Microsoft YaHei UI", 10f * s, FontStyle.Bold, GraphicsUnit.Pixel);
        using var fg = new SolidBrush(tbFg);
        using var sf = new StringFormat { LineAlignment = StringAlignment.Center, Alignment = StringAlignment.Near, FormatFlags = StringFormatFlags.NoWrap };
        float nameW = g.MeasureString("星盒 STARBOX", fName).Width;
        g.DrawString("星盒 STARBOX", fName, fg, new RectangleF(tx, 0, nameW + 12, T), sf);
        // version pill
        string ver = AppVersion;
        float vw = g.MeasureString(ver, fVer).Width;
        var pill = new RectangleF(tx + nameW + 8f * s, cyText - 9f * s, vw + 11f * s, 18f * s);
        using (var bp2 = new Pen(Color.FromArgb((int)(255 * 0.34f), tbFg), 1f * s))
            using (var pp = RoundedRect(pill, 3.5f * s)) g.DrawPath(bp2, pp);
        using (var mb = new SolidBrush(tbMute)) g.DrawString(ver, fVer, mb, new RectangleF(pill.X, pill.Y, pill.Width, pill.Height), new StringFormat { Alignment = StringAlignment.Center, LineAlignment = StringAlignment.Center });

        // 窗口按钮（宽 46，与网页原自绘标题栏一致）
        float bw = 46f * s;
        RectangleF BtnRect(int idx) => new RectangleF(W - bw * idx, 0, bw, T);
        using var btnFg = new SolidBrush(tbFg);
        bool maxed = maximized || WindowState == FormWindowState.Maximized;
        for (int i = 1; i <= 3; i++) {
            var br = BtnRect(4 - i);
            bool hot = hoverBtn == i;
            if (hot) {
                Color hc = i == 3 ? Color.FromArgb(196, 43, 58) : Color.FromArgb(38, tbHover.R, tbHover.G, tbHover.B);
                using var hb = new SolidBrush(hc);
                g.FillRectangle(hb, br);
            }
            using var pen = new Pen(i == 3 && hot ? Color.White : tbFg, 1.35f * s) { StartCap = LineCap.Flat, EndCap = LineCap.Flat };
            float cx = br.X + br.Width / 2f, cy = br.Y + br.Height / 2f;
            if (i == 1) { // minimize
                g.DrawLine(pen, cx - 5.5f * s, cy, cx + 5.5f * s, cy);
            } else if (i == 2) { // maximize / restore
                if (!maxed) g.DrawRectangle(pen, cx - 4.6f * s, cy - 4.6f * s, 9.2f * s, 9.2f * s);
                else {
                    g.DrawRectangle(pen, cx - 3.2f * s, cy - 4.8f * s, 7.4f * s, 6.4f * s);
                    g.DrawLines(pen, new[] { new PointF(cx - 4.8f * s, cy - 2.8f * s), new PointF(cx - 4.8f * s, cy + 3.6f * s), new PointF(cx + 2.6f * s, cy + 3.6f * s), new PointF(cx + 2.6f * s, cy + 1.8f * s) });
                }
            } else { // close
                g.DrawLine(pen, cx - 4.6f * s, cy - 4.6f * s, cx + 4.6f * s, cy + 4.6f * s);
                g.DrawLine(pen, cx + 4.6f * s, cy - 4.6f * s, cx - 4.6f * s, cy + 4.6f * s);
            }
        }
    }

    static GraphicsPath RoundedRect(RectangleF r, float rad) {
        var p = new GraphicsPath();
        float d = Math.Min(rad * 2, Math.Min(r.Width, r.Height));
        p.AddArc(r.X, r.Y, d, d, 180, 90);
        p.AddArc(r.Right - d, r.Y, d, d, 270, 90);
        p.AddArc(r.Right - d, r.Bottom - d, d, d, 0, 90);
        p.AddArc(r.X, r.Bottom - d, d, d, 90, 90);
        p.CloseFigure();
        return p;
    }

    void ApplyTitleThemeJson(string json) {
        try {
            using var doc = JsonDocument.Parse(json);
            var r = doc.RootElement;
            tbBg1 = ParseHex(r, "bg1", tbBg1);
            tbBg2 = tbBg1; // 保持单一纯色，忽略渐变第二色
            tbFg = ParseHex(r, "fg", tbFg);
            tbMute = ParseHex(r, "mute", tbMute);
            tbBorder = ParseHex(r, "border", tbBorder);
            tbHover = ParseHex(r, "hover", tbHover);
            tbLight = r.TryGetProperty("light", out var lt) && lt.ValueKind == JsonValueKind.True;
            // 让窗体与 WebView2 的底色跟随当前界面背景：最小化/关闭/恢复时即使子窗口瞬间露出也保持同色，不闪深蓝/深黑
            BackColor = tbBg1;
            try { web.DefaultBackgroundColor = tbBg1; } catch { }
            InvalidateTitle();
        } catch { }
    }
    static Color BlendColor(Color a, Color b, float t) => Color.FromArgb(
        (int)Math.Round(a.R + (b.R - a.R) * t), (int)Math.Round(a.G + (b.G - a.G) * t), (int)Math.Round(a.B + (b.B - a.B) * t));

    static Color ParseHex(JsonElement r, string key, Color fb) {
        try {
            if (r.TryGetProperty(key, out var v) && v.ValueKind == JsonValueKind.String) {
                var s = (v.GetString() ?? "").Trim();
                if (s.StartsWith("#") && s.Length == 7) return Color.FromArgb(
                    Convert.ToInt32(s.Substring(1, 2), 16), Convert.ToInt32(s.Substring(3, 2), 16), Convert.ToInt32(s.Substring(5, 2), 16));
                if (s.StartsWith("#") && s.Length == 9) return Color.FromArgb(
                    Convert.ToInt32(s.Substring(1, 2), 16), Convert.ToInt32(s.Substring(3, 2), 16), Convert.ToInt32(s.Substring(5, 2), 16), Convert.ToInt32(s.Substring(7, 2), 16));
            }
        } catch { }
        return fb;
    }
    void ApplyPolicyJson(string json) {
        try {
            using var doc = JsonDocument.Parse(json);
            var r = doc.RootElement;
            bool ask = policyAsk;
            string action = policyRemember;
            if (r.TryGetProperty("ask", out var a) && (a.ValueKind == JsonValueKind.True || a.ValueKind == JsonValueKind.False)) ask = a.GetBoolean();
            if (r.TryGetProperty("action", out var act) && act.ValueKind == JsonValueKind.String) {
                var s = act.GetString();
                if (s == "exit" || s == "tray") action = s;
                else if (string.IsNullOrEmpty(s)) action = "";
            }
            SaveClosePolicy(ask, action);
        } catch (Exception e) when (e is JsonException or InvalidOperationException) { PostPolicyToWeb(); }
    }
    void OpenExternalUrl(string url) {
        try {
            if (!Uri.TryCreate(url, UriKind.Absolute, out var u) || (u.Scheme != "http" && u.Scheme != "https")) return;
            Process.Start(new ProcessStartInfo(u.AbsoluteUri) { UseShellExecute = true });
        } catch { }
    }

    void SpawnAnother(string cfgJson = "") {
        if ((DateTime.UtcNow - lastSpawn).TotalMilliseconds < 900) return;
        lastSpawn = DateTime.UtcNow;
        try {
            var b = (full || maximized) ? normalBounds : Bounds;
            var wa = Screen.FromControl(this).WorkingArea;
            int w = Math.Max(MinW, Math.Min(b.Width, wa.Width));
            int h = Math.Max(MinH, Math.Min(b.Height, wa.Height));
            int x = b.X + 28, y = b.Y + 28;
            if (x + w > wa.Right) x = wa.X + 24;
            if (y + h > wa.Bottom) y = wa.Y + 24;
            var psi = new ProcessStartInfo(Environment.ProcessPath ?? Application.ExecutablePath) { UseShellExecute = false };
            psi.ArgumentList.Add("--x=" + x);
            psi.ArgumentList.Add("--y=" + y);
            psi.ArgumentList.Add("--w=" + w);
            psi.ArgumentList.Add("--h=" + h);
            if (!string.IsNullOrEmpty(cfgJson))
                psi.ArgumentList.Add("--spawncfg=" + Convert.ToBase64String(System.Text.Encoding.UTF8.GetBytes(cfgJson)));
            Process.Start(psi);
        } catch (Exception ex) {
            NoticeDialog.Show(this, "星盒 StarBox", "无法再开一端：" + ex.Message, NoticeButtons.Ok, true);
        }
    }

    void OnTray(object? sender,MouseEventArgs e) {
        if(Environment.TickCount64-lastTray<240)return;
        lastTray=Environment.TickCount64;
        if(e.Button==MouseButtons.Left)RestoreFromTraySmart();
        else if(e.Button==MouseButtons.Right){
            var timer=new System.Windows.Forms.Timer{Interval=80};
            timer.Tick+=(_,_)=>{timer.Stop();timer.Dispose();if(!IsDisposed)ShowTrayMenu();};
            timer.Start();
        }
    }
    async Task<bool> BridgeRespondsAsync() {
        try {
            using var resp=await bridgeHttp.GetAsync(RuntimeFiles.Url+"/api/status");
            if(!resp.IsSuccessStatusCode)return false;
            using var json=JsonDocument.Parse(await resp.Content.ReadAsByteArrayAsync());
            var v=json.RootElement;
            return v.GetProperty("protocol").GetInt32()==2&&v.GetProperty("mfd").GetString()=="starbox"
                &&v.GetProperty("demo").GetBoolean()==RuntimeFiles.Probe
                &&v.GetProperty("authRequired").GetBoolean()
                &&(!v.TryGetProperty("trustReady",out var trust)||trust.GetBoolean())
                &&v.GetProperty("build").GetInt32()>=RuntimeFiles.MinimumCompatibleBuild
                &&v.TryGetProperty("runtimeStamp",out var st)&&st.GetString()?.Length==64;
        } catch {return false;}
    }
    async Task<bool> EnsureLocalBridgeAsync() {
        var elapsed=Stopwatch.StartNew();
        try {
            await ClearStaleLocalBridgeAsync();
            if(await BridgeRespondsAsync())return true;
            if(RuntimeFiles.Probe&&Environment.GetEnvironmentVariable("SB_NO_AUTOLAUNCH")=="1")return false;
            var bridge=RuntimeFiles.FindBridge(AppContext.BaseDirectory);
            if(bridge==null){DLog("bridge not bundled");return false;}
            using var launched=Process.Start(new ProcessStartInfo(bridge){WorkingDirectory=AppContext.BaseDirectory,UseShellExecute=false,
                CreateNoWindow=true,WindowStyle=RuntimeFiles.Probe?ProcessWindowStyle.Hidden:ProcessWindowStyle.Normal});
            if(launched==null)return false;
            RuntimeFiles.ProbeEvent("bridge-started",new { pid=launched.Id });
            bool exitReported=false;
            while(elapsed.Elapsed<TimeSpan.FromSeconds(100)&&!IsDisposed){
                await Task.Delay(350);
                if(!exitReported&&launched.HasExited){
                    exitReported=true;
                    RuntimeFiles.ProbeEvent("bridge-child-exited",new { pid=launched.Id, code=launched.ExitCode });
                    // A successful short-lived instance may have only signalled an existing bridge.
                    if(launched.ExitCode!=0)return false;
                }
                if(await BridgeRespondsAsync()){
                    RuntimeFiles.ProbeEvent("bridge-http-ready",new { ms=elapsed.ElapsedMilliseconds });
                    return true;
                }
            }
            if(!IsDisposed)RuntimeFiles.ProbeEvent("bridge-timeout",new { ms=elapsed.ElapsedMilliseconds });
        } catch (Exception ex) {
            RuntimeFiles.ProbeEvent("bridge-launch-error",new { type=ex.GetType().Name,code=ex.HResult });
        }
        return false;
    }
    /// R9: a bridge runtime left behind by an older StarBox/Beta build (or an orphaned node.exe whose
    /// StarBridge host already exited) keeps port 8787. The bundled bridge then cannot bind and shows
    /// "端口已被使用", while StarBox silently talks to the old bridge (which lacks the cloud relay).
    /// Before launching the bundled bridge, replace any own bridge that does not provide the R9
    /// cloud-relay runtime. Feature detection is based on the extracted runtime's squad-cloud.js.
    async Task ClearStaleLocalBridgeAsync() {
        if(RuntimeFiles.Probe)return; // isolated probes never touch the user's real bridge
        try {
            string? stamp=null; bool responding=false;
            try {
                using var resp=await bridgeHttp.GetAsync(RuntimeFiles.Url+"/api/status");
                if(resp.IsSuccessStatusCode){
                    using var json=JsonDocument.Parse(await resp.Content.ReadAsByteArrayAsync());
                    if(json.RootElement.TryGetProperty("runtimeStamp",out var st))stamp=st.GetString();
                    responding=true;
                }
            } catch { }
            var candidates=new List<Process>();
            foreach(var name in new[]{"StarBridge","StarBoxBridge"}){
                foreach(var p in Process.GetProcessesByName(name))candidates.Add(p);
            }
            var marker=Path.DirectorySeparatorChar+"StarBox"+Path.DirectorySeparatorChar+"runtimes"+Path.DirectorySeparatorChar;
            foreach(var p in Process.GetProcessesByName("node")){
                try{
                    var file=p.MainModule?.FileName??"";
                    if(file.IndexOf(marker,StringComparison.OrdinalIgnoreCase)>=0)candidates.Add(p);
                }catch{ }
            }
            bool stale=false;
            if(responding&&!string.IsNullOrEmpty(stamp)){
                // R9+ runtime must contain the cloud-relay implementation (Beta v9 port).
                var cloud=Path.Combine(RuntimeFiles.Profile,"StarBox","runtimes",stamp!,"app","squad-cloud.js");
                bool hasCloud=false;
                try{hasCloud=File.Exists(cloud)&&File.ReadAllText(cloud).Contains("CloudLink",StringComparison.Ordinal);}catch{ }
                if(!hasCloud)stale=true;
            }else if(candidates.Count>0){
                // Port busy (or bridge hung with no status) and an own bridge runtime process exists.
                stale=true;
            }
            if(!stale){foreach(var p in candidates)p.Dispose();return;}
            var killed=new List<int>();
            foreach(var p in candidates){
                try{killed.Add(p.Id);p.Kill(true);}catch{ }
                try{p.Dispose();}catch{ }
            }
            RuntimeFiles.ProbeEvent("stale-bridge-replaced",new { stamp,killed });
            if(killed.Count>0)await Task.Delay(800);
        } catch { }
    }
    async void OpenDevices() {
        if(!await BridgeRespondsAsync()){
            NoticeDialog.Show(this,"设备授权","请先运行同目录的新版星桥，再打开设备授权。",NoticeButtons.Ok,true);return;
        }
        try{
            // 17.0.7: 设备授权只在星桥窗口内打开，不再启动系统浏览器。
            var bridge=RuntimeFiles.FindBridge(AppContext.BaseDirectory);
            if(bridge==null)throw new FileNotFoundException("StarBridge not found");
            var psi=new ProcessStartInfo(bridge){WorkingDirectory=AppContext.BaseDirectory,UseShellExecute=false,CreateNoWindow=true,WindowStyle=ProcessWindowStyle.Normal};
            psi.ArgumentList.Add("--devices");
            Process.Start(psi);
        }catch(Exception ex){
            RuntimeFiles.ProbeEvent("devices-open-error",new { type=ex.GetType().Name });
            NoticeDialog.Show(this,"设备授权","无法打开星桥设备面板。请先在电脑运行星桥，再重试。",NoticeButtons.Ok,true);
        }
    }
    async Task CheckUpdateAsync(){
        // An isolated off-screen probe can exercise this same WebView entry against a signed,
        // local fixture. A normal desktop session always reads the fixed public source.
        string? fixture = RuntimeFiles.Probe ? Environment.GetEnvironmentVariable("SB_PROBE_UPDATE_DIR") : null;
        if (updateRunning || (RuntimeFiles.Probe && string.IsNullOrEmpty(fixture))) return;
        updateRunning=true;
        try{
            if(!RuntimeFiles.Probe && Win32Tray.Instances(Process.GetCurrentProcess().ProcessName,"星盒 StarBox").Count>1)
                throw new InvalidDataException("请先保存设置并关闭其它星盒窗口。");
            var item=await SecureUpdate.Check(fixture);
            if (RuntimeFiles.Probe) {
                if (item == null) { RuntimeFiles.ProbeEvent("no-update"); return; }
                bool pairedProbe = Environment.GetEnvironmentVariable("SB_PROBE_JOINT") == "1";
                await SecureUpdate.Start(item, pairedProbe, CapturePanelAsync);
                ExitApplication();
                return;
            }
            if(item==null){NoticeDialog.Show(this,"检查星盒更新","当前星盒 "+AppVersion+"，没有更高版本。");return;}
            string description = "当前 " + AppVersion + "\n新版 " + item.Tag + "\n请先停止对讲并保存设置。";
            bool together = false;
            if (SecureUpdate.CanUpdateTogether(item))
            {
                var choice = NoticeDialog.Show(this, "星盒更新", description + "\n要同时更新星桥吗？\n选“是”同时更新，选“否”仅更新星盒。", NoticeButtons.YesNoCancel);
                if (choice == DialogResult.Cancel) return;
                together = choice == DialogResult.Yes;
            }
            else if (NoticeDialog.Show(this, "星盒更新", description + "\n确认后将校验、安装并重启星盒。", NoticeButtons.OkCancel) != DialogResult.OK) return;
            await SecureUpdate.Start(item, together, CapturePanelAsync);
            ExitApplication();
        }catch(Exception ex){
            if (RuntimeFiles.Probe) RuntimeFiles.ProbeEvent("update-rejected",SecureUpdate.Friendly(ex));
            else NoticeDialog.Show(this,"未更新",SecureUpdate.Friendly(ex),NoticeButtons.Ok,true);
        }
        finally{updateRunning=false;}
    }
    async Task<string> CapturePanelAsync()
    {
        if (web.CoreWebView2 == null || IsDisposed) throw new InvalidDataException("请等待面板加载后重试");
        if (!RuntimeFiles.Probe && Win32Tray.Instances(Process.GetCurrentProcess().ProcessName, "星盒 StarBox").Count > 1)
            throw new InvalidDataException("请先关闭其它星盒窗口。");
        return await web.CoreWebView2.ExecuteScriptAsync(UpdatePreferences.CaptureScript);
    }

    async Task<bool> CheckBrowserConnection(CoreWebView2 core)
    {
        var pending = new TaskCompletionSource<bool>(TaskCreationOptions.RunContinuationsAsynchronously);
        panelHealth = pending;
        try
        {
            await core.ExecuteScriptAsync(
                "(async()=>{let ok=false;try{const base='" + RuntimeFiles.Url + "';" +
                "const health=await window.SBBridge.json(base,'/api/health','',{},4500);" +
                "ok=health.ok&&health.protocol===2&&health.mfd==='starbox';" +
                "const session=window.SBBridge.restore();" +
                "if(ok&&session.token&&session.origin===base){" +
                "try{const data=await window.SBBridge.json(base,'/api/status',session.token,{},4500);" +
                "ok=data.protocol===2&&data.mfd==='starbox'&&(data.authRequired||typeof data.connected==='boolean');}" +
                "catch(err){ok=err.status===401||err.status===403;}}" +
                "}catch{}window.chrome.webview.postMessage(ok?'health-ok':'health-failed');})();");
            return await pending.Task.WaitAsync(TimeSpan.FromSeconds(12));
        }
        catch (TimeoutException) { return false; }
        finally { panelHealth = null; }
    }

    async Task ReportHealthAsync(){
        if(healthReported||IsDisposed)return;
        var core=web.CoreWebView2;
        if(core==null)return;
        healthReported=true;
        try{
            if (SecureUpdate.Updating) {
                await Task.Delay(3300);
                string rendered = await core.ExecuteScriptAsync("!!(window.__sbPerf?.drawCount>1 && window.__sbPerf.failedDraws===0)");
                if (rendered != "true") throw new InvalidDataException("引导或面板绘制异常");
            }
            var ok=await core.ExecuteScriptAsync("!!(document.body && document.body.children.length>2 && document.querySelector('canvas')?.width>0 && typeof window.StarBoxDesktop==='object' && window.SBBridge)");
            if(ok!="true")throw new InvalidDataException("界面尚未加载");
            bool hasBridge=bridgeCheck!=null&&await bridgeCheck;
            if(!hasBridge)hasBridge=await BridgeRespondsAsync();
            bool browserConnected = hasBridge && await CheckBrowserConnection(core);
            RuntimeFiles.ProbeEvent("webview-ready",new{hasBridge,browserConnected,scriptFailed,stamp,version=core.Environment.BrowserVersionString});
            if (SecureUpdate.Updating && (!browserConnected || scriptFailed || recoverCount != 0))
                throw new InvalidDataException("内嵌面板未通过绘制或连接检查");
            SecureUpdate.Ready(stamp);
            if(RuntimeFiles.Probe){
                await Task.Delay(2350);
                if(IsDisposed)return;
                await using var file=File.Create(Path.Combine(RuntimeFiles.Home,"panel.png"));
                await core.CapturePreviewAsync(CoreWebView2CapturePreviewImageFormat.Png,file);
            }
        }catch(Exception e){
            RuntimeFiles.ProbeEvent("ui-health-error",e.GetType().Name);
            healthReported=false;
            if(SecureUpdate.Updating){Environment.ExitCode=35;ExitApplication();}
        }
    }
    string ExtractWeb() {
        var content=RuntimeFiles.Prepare();stamp=content.stamp;return content.root;
    }
    async System.Threading.Tasks.Task InitWebAsync() {
        try {
            DLog("InitWebAsync start");
            var webDirTask = Task.Run(ExtractWeb);
            string udf = Path.Combine(RuntimeFiles.Home,"WebView2");
            Directory.CreateDirectory(udf);
            var opts = new CoreWebView2EnvironmentOptions("--autoplay-policy=no-user-gesture-required --disable-background-timer-throttling --disable-renderer-backgrounding --disable-backgrounding-occluded-windows");
            CoreWebView2Environment? env = null;
            Exception? envErr = null;
            for (int attempt = 0; attempt < 4 && env == null; attempt++) {
                try { env = await CoreWebView2Environment.CreateAsync(null, udf, opts); }
                catch (Exception ex) { envErr = ex; await System.Threading.Tasks.Task.Delay(250 * (attempt + 1)); }
            }
            if (env == null) throw envErr ?? new InvalidOperationException("无法创建 WebView2 环境");
            webDir = await webDirTask;
            DLog("env ok");
            for (int attempt = 0; attempt < 3; attempt++) {
                try { await web.EnsureCoreWebView2Async(env); break; }
                catch (Exception) when (attempt < 2) { await System.Threading.Tasks.Task.Delay(250 * (attempt + 1)); }
            }
            var core = web.CoreWebView2;
            DLog("core ok ver=" + (core.Environment.BrowserVersionString) + " bounds=" + web.Bounds);
            core.SetVirtualHostNameToFolderMapping("starbox.local", webDir, CoreWebView2HostResourceAccessKind.DenyCors);
            core.Settings.AreDefaultContextMenusEnabled = false;
            core.Settings.AreDevToolsEnabled = false;
            core.Settings.IsStatusBarEnabled = false;
            core.Settings.IsZoomControlEnabled = false;
            core.Settings.AreBrowserAcceleratorKeysEnabled = false;
            core.Settings.IsBuiltInErrorPageEnabled = false;
            if (UpdatePreferences.PendingRestore() is { } restore)
                restoreScript = await core.AddScriptToExecuteOnDocumentCreatedAsync(restore);
            int bootElapsed = 0; // 恢复网页官方完整开场动画：不跳过任何中心圈进入帧
            string policyJson = PolicyJson();
            await core.AddScriptToExecuteOnDocumentCreatedAsync(
                "window.__SB_BOOT_ELAPSED__ = " + bootElapsed + "; " +
                "window.__sbDeskPolicy = function(p){ try { window.StarBoxDesktop.closePolicy = p; window.dispatchEvent(new CustomEvent('starbox-desktop-close-policy', { detail: p })); } catch(e){} }; " +
                "window.StarBoxDesktop = { version: '" + AppVersion + "', nativeTitlebar: true, fullscreen: false, maximized: false, closePolicy: " + policyJson + ", " +
                "drag: function(){ try { window.chrome.webview.postMessage('drag'); } catch(e){} }, " +
                "minimize: function(){ try { window.chrome.webview.postMessage('minimize'); } catch(e){} }, " +
                "toggleMaximize: function(){ try { window.chrome.webview.postMessage('maximize'); } catch(e){} }, " +
                "close: function(){ try { window.chrome.webview.postMessage('close'); } catch(e){} }, " +
                "resize: function(d){ try { window.chrome.webview.postMessage('resize|' + d); } catch(e){} }, " +
                "spawn: function(){ try { window.chrome.webview.postMessage('spawn'); } catch(e){} }, " +
                "toggleFullscreen: function(){ try { window.chrome.webview.postMessage('fullscreen'); } catch(e){} }, " +
                "checkUpdate: function(){window.chrome.webview.postMessage('update');}, manageDevices: function(){window.chrome.webview.postMessage('devices');}, " +
                "openExternal: function(u){ try { window.chrome.webview.postMessage('openExternal|' + String(u)); } catch(e){} }, " +
                "setClosePolicy: function(p){ try { window.chrome.webview.postMessage('close-policy|' + JSON.stringify(p)); } catch(e){} }, " +
                "setTitlebarTheme: function(t){ try { window.chrome.webview.postMessage('titlebar-theme|' + JSON.stringify(t)); } catch(e){} } }; " +
                "try { window.chrome.webview.addEventListener('message', function(ev){ var d = ev.data; if (d && d.sb === 'close-policy') { try { window.__sbDeskPolicy(d); } catch(e){} } if (d && (d.sb === 'fullscreen' || d.sb === 'window')) { window.StarBoxDesktop.fullscreen = !!d.full; window.StarBoxDesktop.maximized = !!d.maximized; try { window.dispatchEvent(new CustomEvent(d.sb === 'fullscreen' ? 'starbox-desktop-fullscreen' : 'starbox-desktop-window', { detail: { full: !!d.full, maximized: !!d.maximized } })); } catch(e){} } }); } catch(e){} " +
                "try { Object.defineProperty(navigator, 'vibrate', { value: function(){ return false; }, configurable: true }); } catch (e) { try { navigator.vibrate = function(){ return false; }; } catch (_) {} } " +
                "(function(){ try { if (window.__sbDeskHb) return; window.__sbDeskHb = true; " +
                "function beat(){ try { window.chrome.webview.postMessage('hb|' + Date.now()); } catch(e){} } " +
                "setInterval(beat, 1000); document.addEventListener('visibilitychange', function(){ if (!document.hidden) beat(); }); " +
                "window.addEventListener('pageshow', beat); beat(); " +
                "window.__sbDeskBootKick = function(){ try { if (document.readyState === 'complete') { window.dispatchEvent(new Event('resize')); beat(); } } catch(e){} }; " +
                "window.addEventListener('error', function(ev){ try{ window.chrome.webview.postMessage('jserr|'+ev.message+'|'+(ev.filename||'')+':'+(ev.lineno||0)); }catch(e){} }); " +
                "window.addEventListener('unhandledrejection', function(ev){ try{ var r=ev.reason; window.chrome.webview.postMessage('jserr|rej|'+(r&&(r.stack||r.message)||r)); }catch(e){} }); " +
                "setTimeout(function(){ try{ var cs=document.querySelector('canvas'); window.chrome.webview.postMessage('diag|'+document.readyState+'|'+document.title+'|'+(document.body?getComputedStyle(document.body).backgroundColor:'nobody')+'|'+(cs?cs.width+'x'+cs.height:'nocanvas')+'|'+(document.body?document.body.children.length:-1)); }catch(e){ try{ window.chrome.webview.postMessage('diag_ex|'+e); }catch(_){} } }, 3500); " +
                "} catch(e){} })();");
            core.WebMessageReceived += (_, e) => {
                try {
                    if(!Uri.TryCreate(e.Source,UriKind.Absolute,out var u)||u.Scheme!="https"||u.Host!="starbox.local"||!u.IsDefaultPort)return;
                    string msg = e.TryGetWebMessageAsString();
                    if(msg=="update"){BeginInvoke((Action)(()=>_ = CheckUpdateAsync()));return;}
                    if(msg=="devices"){BeginInvoke((Action)OpenDevices);return;}
                    if (msg == null) return;
                    if (msg.StartsWith("hb|")) { lastHbTick = Environment.TickCount64; if ((++hbLogN % 20) == 1) DLog("HB #" + hbLogN); return; }
                    if (msg.StartsWith("jserr|")) { scriptFailed = true; DLog("JSERR"); return; }
                    if (msg is "health-ok" or "health-failed") { panelHealth?.TrySetResult(msg == "health-ok"); return; }
                    if (msg == "settings-restored" && restoreScript != null) {
                        UpdatePreferences.ConfirmPanelRestore();
                        core.RemoveScriptToExecuteOnDocumentCreated(restoreScript);
                        restoreScript = null;
                        return;
                    }
                    if (msg == "settings-failed") {
                        RuntimeFiles.ProbeEvent("settings-restore-error");
                        if (!RuntimeFiles.Probe) NoticeDialog.Show(this,"星盒设置","未能恢复按键或界面设置，备份已保留。请检查存储空间后重启。",NoticeButtons.Ok,true);
                        return;
                    }
                    if (msg.StartsWith("diag|")) { DLog("DIAG"); return; }
                    if (msg == "fullscreen") BeginInvoke(ToggleFullscreen);
                    else if (msg == "maximize") BeginInvoke(ToggleMaximize);
                    else if (msg == "minimize") BeginInvoke(() => { WindowState = FormWindowState.Minimized; });
                    else if (msg == "close") BeginInvoke(RequestCloseAction);
                    else if (msg == "drag") BeginInvoke(BeginDrag);
                    else if (msg.StartsWith("resize|")) { string dir = msg.Substring(7); BeginInvoke((Action)(() => BeginResize(dir))); }
                    else if (msg == "spawn" || msg.StartsWith("spawn|")) {
                        string cfg = msg.StartsWith("spawn|") ? msg.Substring(6) : "";
                        BeginInvoke((Action)(() => SpawnAnother(cfg)));
                    }
                    else if (msg.StartsWith("openExternal|")) { string url = msg.Substring(13); BeginInvoke((Action)(() => OpenExternalUrl(url))); }
                    else if (msg.StartsWith("close-policy|")) { string json = msg.Substring(13); BeginInvoke((Action)(() => ApplyPolicyJson(json))); }
                    else if (msg.StartsWith("titlebar-theme|")) { string json = msg.Substring(15); BeginInvoke((Action)(() => ApplyTitleThemeJson(json))); }
                    else if (msg == "page-ready") BeginInvoke(() => {
                        DLog("page-ready");
                        _ = ReportHealthAsync();
                        revealTimer.Stop();
                        // A fresh document waits for its own boot signal, even if the native
                        // window was revealed before a renderer restart or a user reload.
                        if (revealed) {
                            _ = core.ExecuteScriptAsync("window.__sbStartBoot && window.__sbStartBoot();");
                            DLog("resume-boot");
                        }
                        else RevealWindow();
                        PostWindowState();
                    });
                } catch { }
            };
            // r21：注册进程失败 / 导航完成 / 渲染恢复事件，防止渲染或 GPU 进程异常后永久黑屏
            core.ProcessFailed += (_, e) => {
                try {
                    string kind = e.ProcessFailedKind.ToString();
                    DLog("ProcessFailed " + kind + " reason=" + e.Reason);
                    if (e.ProcessFailedKind == CoreWebView2ProcessFailedKind.BrowserProcessExited) return;
                    try { web.Invalidate(); } catch { }
                    BeginInvoke((Action)(() => RecoverWeb(kind)));
                } catch { }
            };
            core.NavigationCompleted += async (_, e) => {
                try {
                    DLog("NavCompleted success=" + e.IsSuccess + " status=" + e.WebErrorStatus);
                    lastHbTick = Environment.TickCount64;
                    try { web.Invalidate(); } catch { }
                    PostWindowState();
                    if (!e.IsSuccess) {
                        await System.Threading.Tasks.Task.Delay(600);
                        if (!IsDisposed) BeginInvoke((Action)(() => RecoverWeb("nav-failed:" + e.WebErrorStatus)));
                    } else {
                        // 页面加载完成后确认官方开场动画已运行；若 3 秒后仍无心跳，看门狗会自动重载
                        try { await core.ExecuteScriptAsync("window.__sbDeskBootKick && window.__sbDeskBootKick();"); } catch { }
                    }
                } catch { }
            };
            core.NewWindowRequested += (_, e) => {
                try {
                    if (Uri.TryCreate(e.Uri, UriKind.Absolute, out var u) && (u.Scheme == "http" || u.Scheme == "https")) OpenExternalUrl(u.AbsoluteUri);
                } catch { }
                e.Handled = true;
            };
            var url = "https://starbox.local/index.html?desktop=1&nosw=1";
            url += "&host=" + Uri.EscapeDataString("127.0.0.1:"+RuntimeFiles.Port);
            if (!string.IsNullOrEmpty(spawnCfgArg)) url += "&spawncfg=" + Uri.EscapeDataString(spawnCfgArg);
            lastNavUrl = url;
            lastHbTick = Environment.TickCount64;
            DLog("Navigate panel");
            core.NavigationStarting+=(_,e)=>{
                if(!Uri.TryCreate(e.Uri,UriKind.Absolute,out var uri)||uri.Scheme!="https"||uri.Host!="starbox.local"||!uri.IsDefaultPort)
                    e.Cancel=true;
            };
            core.ContentLoading += (_, e) => { healthReported = false; DLog("ContentLoading"); };
            core.DOMContentLoaded += (_, e) => DLog("DOMContentLoaded");
            core.Navigate(url);
        } catch (Exception ex) {
            DLog("InitWebAsync EX " + ex.GetType().Name+" "+ex.HResult);
            if(RuntimeFiles.Probe||SecureUpdate.Updating){Environment.ExitCode=33;ExitApplication();return;}
            try { revealTimer.Stop(); RevealWindow(); } catch { }
            string reason=ex switch {
                InvalidDataException => ex.Message,
                UnauthorizedAccessException or IOException => "无法读取或写入面板资源。请检查磁盘空间和数据目录权限后重启。",
                _ => "请确认系统已安装 Microsoft Edge WebView2 Runtime，再重新启动星盒。"
            };
            NoticeDialog.Show(this, "星盒 StarBox", "无法启动星盒界面。\n" + reason, NoticeButtons.Ok, true);
        }
    }

    }
