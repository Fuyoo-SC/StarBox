using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Drawing.Text;
using System.IO;
using System.IO.Compression;
using System.Linq;
using System.Net.Http;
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
    const string AppVersion = "17.0.6Beta";
    const int WM_NCHITTEST = 0x0084, WM_NCLBUTTONDOWN = 0x00A1, WM_NCLBUTTONDBLCLK = 0x00A3;
    const int WM_NCMOUSEMOVE = 0x00A0, WM_NCMOUSELEAVE = 0x02A2, WM_GETMINMAXINFO = 0x0024, WM_SETCURSOR = 0x0020;
    const int HTCLIENT = 1, HTCAPTION = 2, HTMINBUTTON = 8, HTMAXBUTTON = 9, HTCLOSE = 20;
    const int HTLEFT = 10, HTRIGHT = 11, HTTOP = 12, HTTOPLEFT = 13, HTTOPRIGHT = 14, HTBOTTOM = 15, HTBOTTOMLEFT = 16, HTBOTTOMRIGHT = 17;
    const int TME_LEAVE = 0x00000010;
    const int TitleLogical = 34;

    [DllImport("user32.dll")] static extern bool ReleaseCapture();
    [DllImport("user32.dll")] static extern IntPtr SendMessage(IntPtr hWnd, int msg, IntPtr wParam, IntPtr lParam);
    [DllImport("user32.dll")] static extern bool TrackMouseEvent(ref TRACKMOUSEEVENT tme);
    [DllImport("user32.dll")] static extern IntPtr SetCursor(IntPtr hCursor);
    [DllImport("dwmapi.dll")] static extern int DwmSetWindowAttribute(IntPtr hwnd, int attr, ref int value, int size);
    [DllImport("dwmapi.dll")] static extern int DwmGetColorizationColor(out uint color, out bool opaqueBlend);

    [StructLayout(LayoutKind.Sequential)] struct TRACKMOUSEEVENT { public uint cbSize; public uint dwFlags; public IntPtr hwndTrack; public uint dwHoverTime; }
    [StructLayout(LayoutKind.Sequential)] struct POINT { public int X, Y; }
    [StructLayout(LayoutKind.Sequential)] struct MINMAXINFO { public POINT ptReserved, ptMaxSize, ptMaxPosition, ptMinTrackSize, ptMaxTrackSize; }

    static readonly Color BootBg = Color.FromArgb(10, 18, 28);
    readonly WebView2 web = new() { Dock = DockStyle.Fill, DefaultBackgroundColor = BootBg };
    readonly System.Windows.Forms.Timer revealTimer = new() { Interval = 9000 };
    NotifyIcon? tray;
    System.Threading.Mutex? trayMutex;
    bool trayOwner, revealed;
    bool full, maximized, fixingSize, forceExit, hiddenOnce;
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
        // 恢复正式版开场流程：窗口先不显示（Opacity=0），由网页端官方中心圈进入动画的首帧负责出现；
        // 不再使用原生自绘动画，也不在 WebView2 首帧合成前露出黑/深蓝空窗。
        Opacity = 0;
        DoubleBuffered = true;
        Padding = new Padding(BorderPx, TitleH, BorderPx, BorderPx);
        Controls.Add(web);
        KeyDown += (_, e) => {
            if (e.KeyCode == Keys.F11) { e.Handled = true; ToggleFullscreen(); }
            else if (e.KeyCode == Keys.Escape && full) { e.Handled = true; ToggleFullscreen(); }
        };
        revealTimer.Tick += (_, _) => { revealTimer.Stop(); RevealWindow(); };
        Shown += async (_, _) => {
            TryRoundCorners();
            ApplyAccentBorder();
            InitTray();
            revealTimer.Start();
            await InitWebAsync();
        };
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
                Opacity = 1;
                Activate();
                BringToFront();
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
    static string PolicyFile => Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "StarBoxDesktop", "close-policy.txt");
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
    void SaveClosePolicy() {
        try {
            Directory.CreateDirectory(Path.GetDirectoryName(PolicyFile)!);
            File.WriteAllText(PolicyFile, "ask=" + (policyAsk ? "1" : "0") + "\nremember=" + policyRemember + "\n");
        } catch { }
    }
    string PolicyJson() => "{\"ask\":" + (policyAsk ? "true" : "false") + ",\"action\":\"" + policyRemember + "\"}";
    void PostPolicyToWeb() {
        try { web.CoreWebView2?.ExecuteScriptAsync("window.__sbDeskPolicy && window.__sbDeskPolicy(" + PolicyJson() + ");"); } catch { }
    }

    void InitTray() {
        TryBecomeTrayOwner();
    }
    void TryBecomeTrayOwner() {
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
            // 17.0.6Beta v4：托盘图标左右键点击 —— 同时监听 MouseUp 与 MouseClick（250ms 去重），
// 并延迟 80ms 再执行（等任务栏把焦点交还、鼠标抬起事件完全结束），修复“左右键都点不动、拉不出小菜单”。
            long lastTrayClick = 0;
            Action<MouseButtons> onTray = btn =>
            {
                long nt = Environment.TickCount64;
                if (nt - lastTrayClick < 250) return;
                lastTrayClick = nt;
                System.Threading.Tasks.Task.Delay(80).ContinueWith(_ =>
                {
                    try { if (!IsDisposed && IsHandleCreated) BeginInvoke((Action)(() => { if (!IsDisposed) HandleTrayClick(btn); })); } catch { }
                });
            };
            tray.MouseUp += (_, e) => onTray(e.Button);
            tray.MouseClick += (_, e) => onTray(e.Button);
        } catch { }
    }
    void HandleTrayClick(MouseButtons btn) {
        try {
            if (btn == MouseButtons.Left) RestoreFromTraySmart();
            else if (btn == MouseButtons.Right) ShowTrayMenu();
        } catch { }
    }
    void ShowTrayMenu() {
        try {
            var inst = Win32Tray.Instances(Process.GetCurrentProcess().ProcessName, "星盒 StarBox");
            var entries = new List<MenuEntry>();
            int idx = 1;
            foreach (var it in inst) {
                var hwnd = it.hwnd;
                // 悬停/点击「星盒X」在其右侧展开二级菜单，二级菜单只有「退出」；点它只关闭该星盒实例
                var kids = new List<MenuEntry> { new MenuEntry("退出", false, () => { try { Win32Tray.PostMessage(hwnd, Win32Tray.ForceExitMsg, IntPtr.Zero, IntPtr.Zero); } catch { } }) };
                entries.Add(new MenuEntry("星盒" + (idx++), it.dot, () => { RestoreWindowAt(hwnd); }, kids));
            }
            entries.Add(new MenuEntry("退出", false, ExitAllInstances));
            var menu = new DarkPopupMenu(entries);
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
            // 强制回到前台：TopMost 轻弹一次 + SetForegroundWindow
            try { TopMost = true; TopMost = false; } catch { }
            Activate();
            BringToFront();
            try { Win32Tray.SetForegroundWindow(Handle); } catch { }
            Invalidate();
        } catch { }
    }
    void HideToTray() {
        try {
            // 先隐藏再取消任务栏按钮，避免可见状态下切换 ShowInTaskbar 触发窗口重排/重绘闪烁
            Hide();
            ShowInTaskbar = false;
            if (full) ToggleFullscreen();
            if (tray != null && !hiddenOnce) {
                hiddenOnce = true;
                try { tray.ShowBalloonTip(1800, "星盒仍在后台运行", "单击托盘里的星盒图标可重新打开；右键可切换或退出。", ToolTipIcon.Info); } catch { }
            }
        } catch { }
    }
    void ExitAllInstances() {
        try {
            var inst = Win32Tray.Instances(Process.GetCurrentProcess().ProcessName, "星盒 StarBox");
            if (inst.Count == 0) { ExitApplication(); return; }
            foreach (var it in inst) Win32Tray.PostMessage(it.hwnd, Win32Tray.ForceExitMsg, IntPtr.Zero, IntPtr.Zero);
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
                policyRemember = action;
                policyAsk = false;
                SaveClosePolicy();
                PostPolicyToWeb();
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
        // 原生拖拽吸附 / 系统最大化时同步给网页
        if (!full && !maximized && WindowState == FormWindowState.Maximized) maximized = true;
        else if (!full && maximized && WindowState == FormWindowState.Normal && Bounds != normalBounds) {
            if (Bounds.Width >= MinW && Bounds.Height >= MinH && Bounds.Location != Screen.FromControl(this).WorkingArea.Location) normalBounds = Bounds;
        }
        PostWindowState();
        if (full || maximized || fixingSize || WindowState != FormWindowState.Normal) return;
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
            if (r.TryGetProperty("ask", out var a) && (a.ValueKind == JsonValueKind.True || a.ValueKind == JsonValueKind.False)) policyAsk = a.GetBoolean();
            if (r.TryGetProperty("action", out var act) && act.ValueKind == JsonValueKind.String) {
                var s = act.GetString();
                if (s == "exit" || s == "tray") policyRemember = s;
                else if (string.IsNullOrEmpty(s)) policyRemember = "";
            }
            SaveClosePolicy();
            PostPolicyToWeb();
        } catch { }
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
            MessageBox.Show(this, "无法再开一端：" + ex.Message, "星盒 StarBox", MessageBoxButtons.OK, MessageBoxIcon.Warning);
        }
    }

    string ExtractWeb() {
        var asm = typeof(MainForm).Assembly;
        using var s = asm.GetManifestResourceStream("StarBoxDesktop.web.zip")
            ?? throw new InvalidOperationException("缺少内嵌界面资源");
        byte[] bytes = new byte[s.Length];
        s.ReadExactly(bytes);
        string hash = Convert.ToHexString(SHA256.HashData(bytes)).Substring(0, 12).ToLowerInvariant();
        string root = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "StarBoxDesktop");
        string dir = Path.Combine(root, "web-" + hash);
        string marker = Path.Combine(dir, ".ready");
        if (!File.Exists(marker)) {
            Directory.CreateDirectory(root);
            string tmp = Path.Combine(root, "web-tmp-" + Guid.NewGuid().ToString("N"));
            Directory.CreateDirectory(tmp);
            using (var ms = new MemoryStream(bytes))
                ZipFile.ExtractToDirectory(ms, tmp, true);
            if (Directory.Exists(dir)) Directory.Delete(dir, true);
            Directory.Move(tmp, dir);
            File.WriteAllText(marker, "ok");
        }
        return dir;
    }

    // 17.0.6 修复：桥接 exe 把运行时固定解压到 LocalAppData\StarBox\core，
    // 桌面端必须优先读取同一目录的 .device-token / .pairing，避免在源码目录或旧版目录里
    // 读到另一套令牌导致 /api/ping 401（界面显示「无法连接桥接」）。
    static string CoreAppDir => Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "StarBox", "core", "app");

    static string? ReadFirstSecret(string name, params string[] roots)
    {
        foreach (var r in roots)
        {
            try
            {
                if (string.IsNullOrWhiteSpace(r)) continue;
                var p = Path.Combine(r, name);
                if (File.Exists(p))
                {
                    var t = File.ReadAllText(p).Trim();
                    if (t.Length > 0) return t;
                }
            }
            catch { }
        }
        return null;
    }

    static readonly string[] SecretRoots = new[] {
        CoreAppDir,
        Path.Combine(AppContext.BaseDirectory, "core", "app"),
        Path.Combine(AppContext.BaseDirectory, "app"),
        Path.Combine(Environment.CurrentDirectory, "core", "app"),
        Path.Combine(Environment.CurrentDirectory, "app"),
        AppContext.BaseDirectory,
    };

    string? FindToken() => ReadFirstSecret(".device-token", SecretRoots);

    static string? FindPairing() => ReadFirstSecret(".pairing", SecretRoots);

    static async System.Threading.Tasks.Task<bool> BridgePingOkAsync(HttpClient hc, string token)
    {
        try
        {
            using var req = new HttpRequestMessage(HttpMethod.Get, "http://127.0.0.1:8787/api/ping");
            req.Headers.Add("X-MFD-Token", token);
            using var r = await hc.SendAsync(req);
            return r.IsSuccessStatusCode;
        }
        catch { return false; }
    }

    static async System.Threading.Tasks.Task<bool> BridgeReachableAsync(HttpClient hc)
    {
        try
        {
            using var r = await hc.GetAsync("http://127.0.0.1:8787/api/status");
            return r.IsSuccessStatusCode;
        }
        catch { return false; }
    }

    // 桥接未启动，或 8787 上监听的旧桥接令牌不匹配时：自动拉起同目录的 StarBoxBridge.exe，
    // 由它切换到当前版本运行时并启动；随后等待令牌可用。用户只需打开 StarBox.exe。
    async System.Threading.Tasks.Task EnsureLocalBridgeAsync()
    {
        try
        {
            using var hc = new HttpClient { Timeout = TimeSpan.FromMilliseconds(1200) };
            bool up = await BridgeReachableAsync(hc);
            string? tok = FindToken();
            if (up && !string.IsNullOrEmpty(tok) && await BridgePingOkAsync(hc, tok)) return;
            string exe = Path.Combine(AppContext.BaseDirectory, "StarBoxBridge.exe");
            if (!File.Exists(exe)) return;
            try
            {
                Process.Start(new ProcessStartInfo(exe) { UseShellExecute = true, WorkingDirectory = Path.GetDirectoryName(exe) ?? AppContext.BaseDirectory });
            }
            catch { return; }
            for (int i = 0; i < 50; i++)
            {
                await System.Threading.Tasks.Task.Delay(300);
                tok = FindToken();
                if (string.IsNullOrEmpty(tok)) continue;
                if (await BridgeReachableAsync(hc) && await BridgePingOkAsync(hc, tok)) return;
            }
        }
        catch { }
    }

    async System.Threading.Tasks.Task InitWebAsync() {
        try {
            var webDirTask = System.Threading.Tasks.Task.Run(ExtractWeb);
            // 17.0.6 修复：先确保本机桥接在线且令牌匹配，再带 host/token 打开界面
            await EnsureLocalBridgeAsync();
            string udf = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "StarBoxDesktop", "WebView2");
            Directory.CreateDirectory(udf);
            // 17.0.4-r2: Chromium 159 已将 Private Network Access 更名为 Local Network Access；
            // 同时禁用新旧开关，保证 https://starbox.local 的 exe 页面可以直连局域网 http://IP:8787。
            var opts = new CoreWebView2EnvironmentOptions("--autoplay-policy=no-user-gesture-required --disable-background-timer-throttling --disable-renderer-backgrounding --disable-backgrounding-occluded-windows --allow-running-insecure-content --disable-features=msWebOOUI,msPdfOOUI,SkiaGraphite,BlockInsecurePrivateNetworkRequests,PrivateNetworkAccessSendPreflights,PrivateNetworkAccessRespectPreflightResults,LocalNetworkAccessChecks,LocalNetworkAccessChecksWarn");
            CoreWebView2Environment? env = null;
            Exception? envErr = null;
            for (int attempt = 0; attempt < 4 && env == null; attempt++) {
                try { env = await CoreWebView2Environment.CreateAsync(null, udf, opts); }
                catch (Exception ex) { envErr = ex; await System.Threading.Tasks.Task.Delay(250 * (attempt + 1)); }
            }
            if (env == null) throw envErr ?? new InvalidOperationException("无法创建 WebView2 环境");
            webDir = await webDirTask;
            for (int attempt = 0; attempt < 3; attempt++) {
                try { await web.EnsureCoreWebView2Async(env); break; }
                catch (Exception ex) when (attempt < 2) { await System.Threading.Tasks.Task.Delay(250 * (attempt + 1)); }
            }
            var core = web.CoreWebView2;
            core.SetVirtualHostNameToFolderMapping("starbox.local", webDir, CoreWebView2HostResourceAccessKind.Allow);
            core.Settings.AreDefaultContextMenusEnabled = false;
            core.Settings.AreDevToolsEnabled = false;
            core.Settings.IsStatusBarEnabled = false;
            core.Settings.IsZoomControlEnabled = false;
            core.Settings.AreBrowserAcceleratorKeysEnabled = false;
            core.Settings.IsBuiltInErrorPageEnabled = false;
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
                "openExternal: function(u){ try { window.chrome.webview.postMessage('openExternal|' + String(u)); } catch(e){} }, " +
                "setClosePolicy: function(p){ try { window.chrome.webview.postMessage('close-policy|' + JSON.stringify(p)); } catch(e){} }, " +
                "setTitlebarTheme: function(t){ try { window.chrome.webview.postMessage('titlebar-theme|' + JSON.stringify(t)); } catch(e){} } }; " +
                "try { window.chrome.webview.addEventListener('message', function(ev){ var d = ev.data; if (d && d.sb === 'close-policy') { try { window.__sbDeskPolicy(d); } catch(e){} } if (d && (d.sb === 'fullscreen' || d.sb === 'window')) { window.StarBoxDesktop.fullscreen = !!d.full; window.StarBoxDesktop.maximized = !!d.maximized; try { window.dispatchEvent(new CustomEvent(d.sb === 'fullscreen' ? 'starbox-desktop-fullscreen' : 'starbox-desktop-window', { detail: { full: !!d.full, maximized: !!d.maximized } })); } catch(e){} } }); } catch(e){} " +
                "try { Object.defineProperty(navigator, 'vibrate', { value: function(){ return false; }, configurable: true }); } catch (e) { try { navigator.vibrate = function(){ return false; }; } catch (_) {} }");
            core.WebMessageReceived += (_, e) => {
                try {
                    string msg = e.TryGetWebMessageAsString();
                    if (msg == null) return;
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
                        revealTimer.Stop();
                        RevealWindow();
                        PostWindowState();
                    });
                } catch { }
            };
            core.NewWindowRequested += (_, e) => {
                try {
                    if (Uri.TryCreate(e.Uri, UriKind.Absolute, out var u) && (u.Scheme == "http" || u.Scheme == "https")) OpenExternalUrl(u.AbsoluteUri);
                } catch { }
                e.Handled = true;
            };
            var url = "https://starbox.local/index.html?desktop=1&nosw=1&host=" + Uri.EscapeDataString("127.0.0.1:8787");
            string? tok = FindToken();
            if (!string.IsNullOrWhiteSpace(tok)) url += "&token=" + Uri.EscapeDataString(tok);
            // 配对码用独立的 code 参数传递（不能塞进遥测口令 pass），界面在令牌失效时可自动重配对自愈
            string? pairing = FindPairing();
            if (!string.IsNullOrWhiteSpace(pairing)) url += "&code=" + Uri.EscapeDataString(pairing);
            if (!string.IsNullOrEmpty(spawnCfgArg)) url += "&spawncfg=" + Uri.EscapeDataString(spawnCfgArg);
            core.Navigate(url);
        } catch (Exception ex) {
            try { revealTimer.Stop(); RevealWindow(); } catch { }
            MessageBox.Show(this, "无法启动星盒界面：\n" + ex.Message + "\n\n请确认系统已安装 Microsoft Edge WebView2 Runtime。", "星盒 StarBox", MessageBoxButtons.OK, MessageBoxIcon.Error);
        }
    }

    }
