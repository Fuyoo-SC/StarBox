using StarBoxCore;
using System;
using System.Collections.Generic;
using System.ComponentModel;
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Drawing.Imaging;
using System.Drawing.Text;
using System.IO;
using System.IO.Compression;
using System.IO.Pipes;
using System.Reflection;
using System.Linq;
using System.Net.Http;
using System.Net.NetworkInformation;
using System.Net.Sockets;
using System.Text;
using System.Text.RegularExpressions;
using System.Text.Json;
using System.Threading;
using System.Threading.Tasks;
using System.Windows.Forms;
using System.Runtime.InteropServices;
using StarBoxUI;

namespace StarBoxBridge;

internal static class Program
{
    [STAThread]
    static void Main(string[] args)
    {
        if(SecureUpdate.Dispatch(args))return;
        // StarBoxDesktop can ask the already running bridge window to show its device panel by
        // signalling this per-session local event. Launching StarBridge with --devices uses the
        // same path (or forwards to a running instance). Nothing is exposed to the LAN.
        bool wantDevices = args.Any(a => a.Equals("--devices", StringComparison.OrdinalIgnoreCase) ||
            a.Equals("--open-devices", StringComparison.OrdinalIgnoreCase) || a.Equals("devices", StringComparison.OrdinalIgnoreCase));
        bool created;
        using var mutex = new Mutex(true, @"Local\StarBoxBridgeGui"+RuntimeFiles.Instance, out created);
        if (!created)
        {
            RuntimeFiles.ProbeEvent(wantDevices ? "bridge-devices-forwarded" : "bridge-already-running");
            try
            {
                if (wantDevices) EventWaitHandle.OpenExisting(@"Local\StarBoxBridgeDevices"+RuntimeFiles.Instance).Set();
                else EventWaitHandle.OpenExisting(@"Local\StarBoxBridgeShow"+RuntimeFiles.Instance).Set();
            }
            catch
            {
                if (wantDevices) { try { EventWaitHandle.OpenExisting(@"Local\StarBoxBridgeShow"+RuntimeFiles.Instance).Set(); } catch { } }
            }
            return;
        }
        ApplicationConfiguration.Initialize();
        Application.ThreadException += (_, _) => { /* 绘制/交互异常不弹窗打断桥接会话 */ };
        Application.SetUnhandledExceptionMode(UnhandledExceptionMode.CatchException);
        using var showEv = new EventWaitHandle(false, EventResetMode.AutoReset, @"Local\StarBoxBridgeShow"+RuntimeFiles.Instance);
        using var updateEv = new EventWaitHandle(false, EventResetMode.AutoReset, SecureUpdate.StopEvent(Environment.ProcessPath!));
        using var devicesEv = new EventWaitHandle(false, EventResetMode.AutoReset, @"Local\StarBoxBridgeDevices"+RuntimeFiles.Instance);
        using var f = new BridgeForm(wantDevices);
        var listener = new Thread(() =>
        {
            WaitHandle[] signals = [showEv, updateEv, devicesEv];
            while (true)
            {
                try
                {
                    int selected = WaitHandle.WaitAny(signals);
                    // A tray/StarBox signal can arrive while the form handle is still being created.
                    // Wait for it instead of losing the request to BeginInvoke's InvalidOperationException.
                    while (!f.IsHandleCreated && !f.IsDisposed) Thread.Sleep(25);
                    if (f.IsDisposed) break;
                    if (selected == 0) { if (!RuntimeFiles.Probe) f.BeginInvoke(f.ShowFromTray); }
                    else if (selected == 1) { if (SecureUpdate.PairedExitRequested()) f.BeginInvoke(f.ExitForUpdate); }
                    else if (selected == 2) f.BeginInvoke(f.OpenDevicesFromLocal);
                }
                catch (ObjectDisposedException) { break; }
                catch (InvalidOperationException) { break; }
            }
        }) { IsBackground = true };
        listener.Start();
        Application.Run(f);
    }
}

/// <summary>星盒桥接模式：完全沿用星盒驾驶舱的组件、字体、配色与中心圈雷达动效。</summary>
public sealed class BridgeForm : Form
{
    // 17.0.4-r2：无边框自绘标题栏（与界面背景同色）+ 圆角托盘菜单 + 可配置关闭策略
    const int TitleH = 34;
    const int WM_NCLBUTTONDOWN = 0xA1, HTCAPTION = 2;
    [DllImport("user32.dll")] static extern bool ReleaseCapture();
    [DllImport("user32.dll")] static extern IntPtr SendMessage(IntPtr hWnd, int msg, IntPtr wParam, IntPtr lParam);

    // StarBox 17.0.0 cockpit palette (teal preview theme from the reference screen)
    static readonly Color T_BG0 = Color.FromArgb(7, 38, 48);
    static readonly Color T_BG1 = Color.FromArgb(10, 49, 61);
    static readonly Color T_PANEL = Color.FromArgb(16, 70, 85);
    static readonly Color T_PANEL2 = Color.FromArgb(30, 85, 99);
    static readonly Color T_LINE = Color.FromArgb(43, 105, 118);
    static readonly Color T_LINE2 = Color.FromArgb(72, 150, 162);
    static readonly Color T_MINT = Color.FromArgb(110, 215, 225);
    static readonly Color T_CREAM = Color.FromArgb(228, 250, 248);
    static readonly Color T_DIM = Color.FromArgb(152, 192, 197);
    static readonly Color T_DIM2 = Color.FromArgb(96, 140, 148);
    static readonly Color T_SKY = Color.FromArgb(165, 228, 240);
    // Offline/disconnected theme: warm amber cockpit (StarBox alert orange family)
    static readonly Color O_BG0 = Color.FromArgb(28, 15, 9);
    static readonly Color O_BG1 = Color.FromArgb(47, 25, 13);
    static readonly Color O_PANEL = Color.FromArgb(66, 37, 19);
    static readonly Color O_PANEL2 = Color.FromArgb(100, 56, 26);
    static readonly Color O_LINE = Color.FromArgb(138, 78, 36);
    static readonly Color O_LINE2 = Color.FromArgb(212, 126, 56);
    static readonly Color O_MINT = Color.FromArgb(255, 158, 72);
    static readonly Color O_CREAM = Color.FromArgb(255, 242, 226);
    static readonly Color O_DIM = Color.FromArgb(220, 178, 136);
    static readonly Color O_DIM2 = Color.FromArgb(158, 110, 70);
    static readonly Color O_SKY = Color.FromArgb(255, 204, 146);
    static readonly Color C_RED = Color.FromArgb(255, 112, 118);
    static readonly Color C_ORANGE = Color.FromArgb(255, 182, 84);
    static readonly Color C_LINK = Color.FromArgb(159, 243, 178);      // 浅绿色 LINK
    static readonly Color C_NONE = Color.FromArgb(255, 148, 152);      // 浅红色 NONE
    static readonly Color C_GLOW = Color.FromArgb(122, 255, 170);      // 已连接星动栏绿色荧光
    static readonly Color C_RED_GLOW = Color.FromArgb(255, 96, 104);   // 未连接星动栏红色荧光
    // 0 = connected teal cockpit, 1 = disconnected orange cockpit. Interpolated smoothly in OnTick().
    float themeK = 1f;
    Color C_BG0 => Mix(T_BG0, O_BG0, themeK);
    Color C_BG1 => Mix(T_BG1, O_BG1, themeK);
    Color C_PANEL => Mix(T_PANEL, O_PANEL, themeK);
    Color C_PANEL2 => Mix(T_PANEL2, O_PANEL2, themeK);
    Color C_LINE => Mix(T_LINE, O_LINE, themeK);
    Color C_LINE2 => Mix(T_LINE2, O_LINE2, themeK);
    Color C_MINT => Mix(T_MINT, O_MINT, themeK);
    Color C_CREAM => Mix(T_CREAM, O_CREAM, themeK);
    Color C_DIM => Mix(T_DIM, O_DIM, themeK);
    Color C_DIM2 => Mix(T_DIM2, O_DIM2, themeK);
    Color C_SKY => Mix(T_SKY, O_SKY, themeK);

    string runtimeStamp="";
    int pendingCount;
    int statusFailStreak, statusFailTotal;
    DateTime lastStatusOkUtc = DateTime.MinValue;
    string lastStatusErr = "";
    long lastTray;
    bool probing;
    readonly System.Windows.Forms.Timer timer = new() { Interval = 16 };
    readonly HttpClient http = new(new HttpClientHandler { UseProxy=false, AllowAutoRedirect=false }) { Timeout = TimeSpan.FromMilliseconds(1500) };
    readonly HttpClient localHttp = new(new HttpClientHandler { UseProxy=false, AllowAutoRedirect=false }) { Timeout = TimeSpan.FromMilliseconds(2500) };
    // Per-launch key shared only with the Node child process (SB_LOCAL_ADMIN) for /api/local/devices*.
    string localKey = "";
    readonly NotifyIcon tray = new();
    readonly Icon appIcon;
    bool maxed; Rectangle normalBounds;
    string tbHot = "";
    string closeMode = "ask";   // ask / exit / tray：三选一，始终由底部对应按钮高亮指示当前关闭行为
    float btnY0, btnY1;          // 底部大梯形的上/下沿（与旧版位置一致）
    const float TrapHalfTop = 270f, TrapHalfBottom = 288f, TrapCut = 14f;
    readonly Stopwatch sw = Stopwatch.StartNew();
    readonly Dictionary<(string, float, FontStyle), Font> fonts = new();
    Bitmap? bgCache;
    int bgW, bgH;
    float bgThemeK = -1f;
    double lastTickT = 0;
    string voiceSubEn = "VOICE LINK OFFLINE";
    readonly Dictionary<string, (GraphicsPath path, float w, float h)> marqCache = new();

    string code = "", bridgeVer = "", err = "";
    bool bridgeUp, voiceReady, voiceStarting;
    string voiceError = "";
    bool exiting, bridgeStarting = true;
    bool trayHintPending;
    readonly bool startDevices;
    // Probe-only captures for local QA (isolated STARBOX_PROBE runs; never active in normal launches).
    readonly string probeOverlay = RuntimeFiles.Probe ? (Environment.GetEnvironmentVariable("SB_PROBE_OVERLAY") ?? "") : "";
    readonly double probeOverlayDelay = RuntimeFiles.Probe && double.TryParse(Environment.GetEnvironmentVariable("SB_PROBE_OVERLAY_DELAY"), out var probeDelay) ? Math.Max(0, probeDelay) : 0;
    // Probe-only: plain main-scene capture with an optional forced hover/press key (top-bar state shots).
    readonly string probeScene = RuntimeFiles.Probe ? (Environment.GetEnvironmentVariable("SB_PROBE_SHOT") ?? "") : "";
    readonly string probeHot = RuntimeFiles.Probe ? (Environment.GetEnvironmentVariable("SB_PROBE_HOT") ?? "") : "";
    readonly string probePress = RuntimeFiles.Probe ? (Environment.GetEnvironmentVariable("SB_PROBE_PRESS") ?? "") : "";
    bool probeOverlayOpened, probeShotTaken, probeSceneTaken;
    Process? startedBridgeProc;   // 仅本实例拉起的桥接服务进程（退出时只结束它，绝不按端口误杀无关进程）
    DateTime lastPoll = DateTime.MinValue, lastLanScan = DateTime.MinValue, bridgeUpAt = DateTime.MinValue;
    readonly List<LanAddr> lanIps = new();
    int lanSelIdx = 0;
    string preferredAddrKind = "";

    // interaction + animation state (per-key so one button can never animate another)
    double enterAt;
    string hot = "", pressed = "", releaseKey = "", copiedKey = "";
    // r15: 画布内「检测新版本」入口 + 界面内气泡提示（不弹 Windows 对话框）
    RectangleF rUpdate = RectangleF.Empty;
    RectangleF rQr = RectangleF.Empty;
    string updateLabel = "检测新版本", updateSub = "CHECK UPDATE";
    string updateBubble = ""; int updateBubbleKind = 0; double updateBubbleAt = -99, updateBubbleUntil = -99;
    bool updateBusy;
    double copiedAt = -99, pressAt = -99, releaseAt = -99;
    string voiceDisp = "未连接"; Color voiceCol = C_RED;
    double voiceChgAt = -99;
    double radarSceneAt = -99;

    // layout (logical 1500-based canvas; height follows the fixed client aspect)
    RectangleF rAddr, rStar, rLink, rSettings;
    float lcx, lcy, ringSize;

    // in-window overlays (devices / iOS QR / close choice). No native dialogs or browser jumps.
    string overlay = "";
    bool closeRemember;
    sealed record DevRequest(string RequestId, string Name, string Platform, string Address, long Time, long ExpiresAt);
    sealed record LanAddr(string Name, string Ip, string Label, string Kind, int Score);
    sealed record DevInfo(string Id, string Name, string Platform, bool Remember, long Issued, long LastActive);
    readonly List<DevRequest> devRequests = new();
    readonly List<DevInfo> devDevices = new();
    readonly Dictionary<string, bool> devRemember = new();
    bool devFetching, devBusy, devLoaded, devBlocked;
    string devError = "", devNotice = "", devBusyKey = "", devVersion = "";
    int devNoticeKind;
    double devNoticeAt = -99, devNoticeUntil = -99, devNextPoll = 0;
    int devReqScroll, devDevScroll;
    float devPanelX, devPanelY, devPanelW, devPanelH, devReqRowsTop, devDevRowsTop;
    int devReqVisible, devDevVisible;
    string revokeConfirmId = "";
    double revokeConfirmUntil = -99;
    bool qrAutoIos = true;
    QrCode? qrCache;
    string qrCacheText = "";
    RectangleF closePanel, rCloseX, rCloseExit, rCloseTray, rCloseRemember;
    RectangleF rQrPanel, rQrCode, rQrCloseX, rQrToggle, rQrCopy, rQrCloseBtn;

    // 设置面板：语音 AI 模型按需安装 / 扫码连接星桥 / 隐藏测试模式（连点版本号 5 下）
    RectangleF setPanel, setCloseX, setStarCoreBtn, setStarAsrBtn, setStarAllBtn, setStarUninstallBtn;
    RectangleF setQrOpenBtn, setCopyLinkBtn, setQrPreview, setVerR, setTestRefreshBtn, setTestCopyBtn, setTestCard, setFwBtn;
    readonly List<RectangleF> setAddrChips = new();
    const string FirewallCmd = "netsh advfirewall firewall add rule name=\"StarBox Bridge 8787\" dir=in action=allow protocol=TCP localport=8787";
    bool starLoaded, starFetching, starPromptShown;
    bool starCoreInstalled, starAsrInstalled, starCoreWorker, starAsrWorker;
    bool starDlActive, starPython, starOnnx, starSherpa;
    int starActionCount, starDlPercent;
    long starDlReceived, starDlTotal;
    string starCoreVersion = "", starDlPart = "", starDlError = "", starLastError = "", starLoadError = "";
    string setNotice = ""; int setNoticeKind; double setNoticeAt = -99, setNoticeUntil = -99; string setBusyKey = "";
    double starNextPoll = 0;
    bool testMode; int verTaps = 0; double verTapAt = -99;
    static readonly Regex IpUrlRe = new(@"https?://(?:\d{1,3}\.){3}\d{1,3}(?::\d{1,5})?", RegexOptions.IgnoreCase | RegexOptions.Compiled);
    static readonly Regex IpV4Re = new(@"(?<![0-9A-Za-z])(?:\d{1,3}\.){3}\d{1,3}(?::\d{1,5})?(?![0-9A-Za-z])", RegexOptions.Compiled);
    static string NoIp(string? s)
    {
        if (string.IsNullOrEmpty(s)) return "";
        string t = IpUrlRe.Replace(s, "服务器");
        return IpV4Re.Replace(t, "服务器");
    }

    double Now => sw.Elapsed.TotalSeconds;

    public BridgeForm(bool startDevices = false)
    {
        this.startDevices = startDevices;
        Text = "星桥 StarBridge";
        try { appIcon = Icon.ExtractAssociatedIcon(Application.ExecutablePath) ?? SystemIcons.Application; Icon = appIcon; } catch { appIcon = SystemIcons.Application; }
        AutoScaleMode = AutoScaleMode.None;
        ClientSize = new Size(1324, 794);
        // r15: 左下角「检测新版本」改为画布内自绘入口（见 DrawUpdateEntry），不再使用原生 WinForms 按钮
        MinimumSize = new Size(1040, 660);
        // Probe-only: exercise the same layout at the minimum supported size for screenshot checks.
        if (RuntimeFiles.Probe && Environment.GetEnvironmentVariable("SB_PROBE_SIZE") is { Length: > 2 } probeSize)
        {
            var parts = probeSize.Split('x', 'X');
            if (parts.Length == 2 && int.TryParse(parts[0], out int pw) && int.TryParse(parts[1], out int ph) &&
                pw >= MinimumSize.Width && ph >= MinimumSize.Height)
                ClientSize = new Size(Math.Min(pw, 7680), Math.Min(ph, 4320));
        }
        FormBorderStyle = FormBorderStyle.None;
        MaximizeBox = true;
        MinimizeBox = true;
        StartPosition = FormStartPosition.CenterScreen;
        BackColor = C_BG0;
        DoubleBuffered = true;
        KeyPreview = true;
        normalBounds = Bounds;
        LoadClosePolicy();
        LoadUiSettings();
        SetStyle(ControlStyles.AllPaintingInWmPaint | ControlStyles.OptimizedDoubleBuffer | ControlStyles.UserPaint | ControlStyles.ResizeRedraw, true);
        Font = new Font("Microsoft YaHei UI", 9f, FontStyle.Regular, GraphicsUnit.Point);

        tray.Icon = appIcon;
        tray.Text = "星桥 StarBridge";
        tray.MouseClick += TrayAction;
        tray.MouseUp += TrayAction;
        tray.DoubleClick += (_, _) => ShowFromTray();
        tray.Visible = !RuntimeFiles.Probe;
        if(RuntimeFiles.Probe)
        {
            ShowInTaskbar=false; StartPosition=FormStartPosition.Manual;Location=new Point(-25000,-20000);
        }

        timer.Tick += (_, _) => OnTick();
        timer.Start();
        if(!RuntimeFiles.Probe)StartSoundPipe();
        updateSub = "v" + RuntimeFiles.Version + " · CHECK";
        Shown += async (_, _) =>
        {
            enterAt = Now; radarSceneAt = Now; RefreshLan();
            await EnsureBridgeAsync();
            if (startDevices && !exiting) OpenDevicesPanel();
        };

        KeyDown += (_, e) =>
        {
            if (e.KeyCode == Keys.Escape && overlay != "") { CloseOverlay(); e.Handled = true; return; }
            if (e.KeyCode == Keys.C && e.Control) CopyText(code, "code");
        };
        MouseMove += (_, e) =>
        {
            if (e.Y < TitleH)
            {
                string h = TitleBarHit(e.X);
                if (h != tbHot) { tbHot = h; Cursor = h != "" && h != "drag" ? Cursors.Hand : Cursors.Default; InvalidateTitle(); }
                if (hot != "") { hot = ""; Invalidate(); }
                return;
            }
            if (tbHot != "") { tbHot = ""; InvalidateTitle(); }
            string hh = Hit(ToLogical(e.Location));
            if (hh != hot) { hot = hh; Cursor = hh != "" ? Cursors.Hand : Cursors.Default; Invalidate(); }
        };
        MouseLeave += (_, _) =>
        {
            if (hot != "") { hot = ""; Invalidate(); }
            if (tbHot != "") { tbHot = ""; InvalidateTitle(); }
            Cursor = Cursors.Default;
        };
        MouseDown += (_, e) =>
        {
            if (e.Button != MouseButtons.Left) return;
            if (e.Y < TitleH)
            {
                string h = TitleBarHit(e.X);
                if (h == "close") { RequestCloseAction(); return; }
                if (h == "min") { WindowState = FormWindowState.Minimized; return; }
                if (h == "max") { ToggleMax(); return; }
                if (h == "drag")
                {
                    if (e.Clicks >= 2) { ToggleMax(); return; }
                    if (maxed)
                    {
                        var cur = Cursor.Position; int w = normalBounds.Width, hh = normalBounds.Height;
                        var wa = Screen.FromPoint(cur).WorkingArea;
                        int nx = Math.Max(wa.X, Math.Min(cur.X - w / 2, wa.Right - w));
                        int ny = Math.Max(wa.Y, Math.Min(cur.Y - 15, wa.Bottom - hh));
                        maxed = false; WindowState = FormWindowState.Normal; Bounds = new Rectangle(nx, ny, w, hh);
                    }
                    try { ReleaseCapture(); SendMessage(Handle, WM_NCLBUTTONDOWN, (IntPtr)HTCAPTION, IntPtr.Zero); } catch { }
                }
                return;
            }
            pressed = Hit(ToLogical(e.Location)); pressAt = Now; releaseKey = "";
            Invalidate();
        };
        MouseUp += (_, e) =>
        {
            if (e.Y < TitleH) return;
            string p = pressed; pressed = ""; releaseKey = p; releaseAt = Now;
            string at = Hit(ToLogical(e.Location));
            if (p == at && p != "") DoClick(p);
            Invalidate();
        };
        MouseWheel += (_, e) =>
        {
            if (overlay != "devices") return;
            if (devBusy) return;
            var q = ToLogical(PointToClient(Cursor.Position));
            if (q.X < devPanelX || q.X > devPanelX + devPanelW || q.Y < devPanelY || q.Y > devPanelY + devPanelH) return;
            int delta = e.Delta > 0 ? -1 : 1;
            if (q.Y < devDevRowsTop - 22f) devReqScroll = Math.Clamp(devReqScroll + delta, 0, Math.Max(0, devRequests.Count - 3));
            else devDevScroll = Math.Clamp(devDevScroll + delta, 0, Math.Max(0, devDevices.Count - 4));
            Invalidate();
        };
        NetworkChange.NetworkAddressChanged += (_, _) =>
        {
            try { BeginInvoke(new Action(() => { RefreshLan(); Invalidate(); })); } catch { }
        };
        Resize += (_, _) => { bgCache?.Dispose(); bgCache = null; Invalidate(); };
    }

    // ------------------------------------------------------------------ close policy / native titlebar
    static string BridgeSettingsFile => Path.Combine(RuntimeFiles.Home, "bridge-settings.txt");
    void LoadUiSettings()
    {
        try
        {
            if (!File.Exists(BridgeSettingsFile)) return;
            foreach (var ln in File.ReadAllLines(BridgeSettingsFile))
            {
                var kv = ln.Split('=', 2);
                if (kv.Length != 2) continue;
                if (kv[0] == "testMode") testMode = kv[1].Trim() == "1";
                else if (kv[0] == "addrKind") preferredAddrKind = CleanAddrKind(kv[1]);
            }
        }
        catch { }
    }
    static string CleanAddrKind(string? v)
    {
        string k = (v ?? "").Trim().ToLowerInvariant();
        return k is "wifi" or "eth" or "usb" or "bt" or "other" or "virtual" ? k : "";
    }
    void SaveUiSettings()
    {
        try { RuntimeFiles.WriteAtomic(BridgeSettingsFile, "testMode=" + (testMode ? "1" : "0") + "\naddrKind=" + preferredAddrKind + "\n"); }
        catch { }
    }
    static string PolicyFile => Path.Combine(RuntimeFiles.Home, "bridge-close-policy.txt");
    void LoadClosePolicy()
    {
        try
        {
            if (!File.Exists(PolicyFile)) return;
            bool ask = true; string rem = "";
            foreach (var ln in File.ReadAllLines(PolicyFile))
            {
                var kv = ln.Split('=', 2);
                if (kv.Length != 2) continue;
                if (kv[0] == "ask") ask = kv[1].Trim() != "0";
                else if (kv[0] == "remember") { var rv = kv[1].Trim(); rem = (rv == "exit" || rv == "tray") ? rv : ""; }
            }
            closeMode = ask ? "ask" : (rem == "exit" || rem == "tray" ? rem : "ask");
        }
        catch { }
    }
    void SaveClosePolicy(string mode)
    {
        string previous = closeMode;
        try
        {
            RuntimeFiles.WriteAtomic(PolicyFile, "ask=" + (mode == "ask" ? "1" : "0") + "\nremember=" + (mode == "ask" ? "" : mode) + "\n");
            closeMode = mode;
        }
        catch (Exception)
        {
            RuntimeFiles.ProbeEvent("close-policy-not-saved", new { mode = closeMode });
            closeMode = previous;
            SetUpdateBubble("未能保存关闭选项，仍使用原设置。请检查磁盘空间和数据目录权限。", 2, 8);
        }
        Invalidate();
    }
    void RequestCloseAction()
    {
        if (closeMode == "ask")
        {
            closeRemember = false;
            overlay = "close";
            pressed = ""; hot = "";
            Invalidate();
        }
        else
        {
            if (closeMode == "exit") ExitAndStop(); else HideToTray();
        }
    }
    void CloseOverlay()
    {
        overlay = "";
        pressed = ""; hot = ""; revokeConfirmId = "";
        Invalidate();
    }
    void ConfirmCloseAction(string action)
    {
        if (closeRemember) SaveClosePolicy(action);
        overlay = "";
        if (action == "exit") ExitAndStop(); else HideToTray();
    }
    void ToggleMax()
    {
        if (!maxed)
        {
            normalBounds = Bounds; maxed = true;
            WindowState = FormWindowState.Normal;
            Bounds = Screen.FromControl(this).WorkingArea;
        }
        else
        {
            maxed = false;
            Bounds = normalBounds;
        }
        bgCache?.Dispose(); bgCache = null; Invalidate();
    }
    void InvalidateTitle() { try { Invalidate(new Rectangle(0, 0, ClientSize.Width, TitleH)); } catch { } }
    string TitleBarHit(int x)
    {
        int w = ClientSize.Width;
        if (x >= w - 44) return "close";
        if (x >= w - 88) return "max";
        if (x >= w - 132) return "min";
        return "drag";
    }

    // 无边框窗体默认缺少 WS_MINIMIZEBOX，任务栏图标单击无法最小化/还原；
    // 显式补上最小化/最大化样式位，保持普通最小化到任务栏后可用任务栏图标单击切换显示/最小化。
    protected override CreateParams CreateParams
    {
        get
        {
            var cp = base.CreateParams;
            cp.Style |= 0x00010000 | 0x00020000; // WS_MAXIMIZEBOX | WS_MINIMIZEBOX
            return cp;
        }
    }

    protected override void OnPaintBackground(PaintEventArgs e)
    {
        try { e.Graphics.Clear(BackColor); } catch { }
    }

    void DrawBridgeTitlebar(Graphics g)
    {
        int W = ClientSize.Width, T = TitleH;
        using (var lg = new LinearGradientBrush(new Rectangle(0, 0, W, T + 1), C_BG1, C_BG0, 90f)) g.FillRectangle(lg, new Rectangle(0, 0, W, T));
        using (var bp = new Pen(Al(C_LINE2, 0.55f), 1f)) g.DrawLine(bp, 0, T - 1, W, T - 1);
        // 左侧标题：去掉“· 配对码”，使用界面内浅色字体配色
        using (var f = new Font("Microsoft YaHei UI", 13.5f, FontStyle.Bold, GraphicsUnit.Pixel))
        using (var b = new SolidBrush(C_CREAM))
        using (var sf = new StringFormat { LineAlignment = StringAlignment.Center, Alignment = StringAlignment.Near, FormatFlags = StringFormatFlags.NoWrap })
            g.DrawString("星桥 StarBridge", f, b, new RectangleF(16, 0, W - 160, T), sf);
        // window buttons
        int[] xs = { W - 132, W - 88, W - 44 };
        for (int i = 0; i < 3; i++)
        {
            string key = i == 0 ? "min" : i == 1 ? "max" : "close";
            bool hot = tbHot == key;
            var r = new Rectangle(xs[i], 0, 44, T);
            if (hot)
            {
                using var hb = new SolidBrush(i == 2 ? Color.FromArgb(196, 43, 58) : Al(C_MINT, 0.18f));
                g.FillRectangle(hb, r);
            }
            using var pen = new Pen(i == 2 && hot ? Color.White : C_CREAM, 1.4f);
            float cx = r.X + r.Width / 2f, cy = r.Y + r.Height / 2f;
            if (i == 0) g.DrawLine(pen, cx - 5.5f, cy, cx + 5.5f, cy);
            else if (i == 1)
            {
                if (!maxed) g.DrawRectangle(pen, cx - 4.8f, cy - 4.8f, 9.6f, 9.6f);
                else g.DrawLines(pen, new[] { new PointF(cx - 4.5f, cy - 1.5f), new PointF(cx + 4.5f, cy - 1.5f), new PointF(cx + 4.5f, cy + 4.8f), new PointF(cx - 4.5f, cy + 4.8f), new PointF(cx - 4.5f, cy - 1.5f) });
            }
            else { g.DrawLine(pen, cx - 4.6f, cy - 4.6f, cx + 4.6f, cy + 4.6f); g.DrawLine(pen, cx + 4.6f, cy - 4.6f, cx - 4.6f, cy + 4.6f); }
        }
    }

    protected override void OnFormClosing(FormClosingEventArgs e)
    {
        if (exiting) { base.OnFormClosing(e); return; }
        e.Cancel = true;
        RequestCloseAction();
    }

    // ------------------------------------------------------------------ network detection
    static int AddrScoreForKind(string kind) => kind switch { "wifi" => 0, "eth" => 1, "usb" => 2, "bt" => 3, "virtual" => 20, _ => 4 };
    static readonly string[] AddrSlotKinds = { "wifi", "usb", "bt", "eth" };
    static readonly string[] AddrSlotLabels = { "Wi-Fi", "USB 网络共享", "蓝牙网络共享", "有线网络" };
    int LanIndexForKind(string kind) => lanIps.FindIndex(x => x.Kind == kind);
    static string AddrSlotTip(string kind) => kind switch
    {
        "wifi" => "未检测到 Wi-Fi 地址，请先连接 Wi-Fi",
        "usb" => "未检测到 USB 网络共享，请连接数据线并在手机打开「USB 网络共享」",
        "bt" => "未检测到蓝牙网络共享，请先配对蓝牙并打开手机「蓝牙网络共享」",
        _ => "未检测到有线网络，请连接网线/以太网"
    };
    void RefreshLan()
    {
        lastLanScan = DateTime.UtcNow;
        var allFound = new List<LanAddr>();
        try
        {
            foreach (var ni in NetworkInterface.GetAllNetworkInterfaces())
            {
                if (ni.OperationalStatus != OperationalStatus.Up) continue;
                if (ni.NetworkInterfaceType == NetworkInterfaceType.Loopback || ni.NetworkInterfaceType == NetworkInterfaceType.Tunnel) continue;
                string nm = (ni.Name + " " + ni.Description).ToLowerInvariant();
                bool isBt = nm.Contains("bluetooth") || nm.Contains("蓝牙");
                bool isUsb = !isBt && (nm.Contains("usb") || nm.Contains("rndis") || nm.Contains("ndis") || nm.Contains("remote ndis"));
                bool isVirt = !isBt && !isUsb && (nm.Contains("virtual") || nm.Contains("vmware") || nm.Contains("vbox") || nm.Contains("vethernet") || nm.Contains("hyper-v") || nm.Contains("wsl") || nm.Contains("tap") || nm.Contains("loopback") || nm.Contains("docker") || nm.Contains("zerotier") || nm.Contains("radmin") || nm.Contains("wireguard") || nm.Contains("tailscale") || nm.Contains("vpn") || nm.Contains("openvpn") || nm.Contains("clash"));
                bool isWifi = !isBt && !isUsb && !isVirt && (ni.NetworkInterfaceType == NetworkInterfaceType.Wireless80211 || nm.Contains("wlan") || nm.Contains("wi-fi") || nm.Contains("wifi") || nm.Contains("wireless"));
                bool isWired = !isBt && !isUsb && !isVirt && !isWifi && ni.NetworkInterfaceType == NetworkInterfaceType.Ethernet;
                string label, kind; int score;
                if (isBt) { label = "蓝牙网络共享"; kind = "bt"; score = 3; }
                else if (isUsb) { label = "USB 网络共享"; kind = "usb"; score = 2; }
                else if (isWifi) { label = "Wi-Fi"; kind = "wifi"; score = 0; }
                else if (isWired) { label = "有线网络"; kind = "eth"; score = 1; }
                else if (isVirt) { label = nm.Contains("radmin") ? "Radmin VPN" : (nm.Contains("vmware") ? "VMware" : "虚拟 / VPN"); kind = "virtual"; score = 20; }
                else { label = "网络"; kind = "other"; score = 4; }
                foreach (var ua in ni.GetIPProperties().UnicastAddresses)
                {
                    if (ua.Address.AddressFamily != AddressFamily.InterNetwork) continue;
                    string ip = ua.Address.ToString();
                    if (ip.StartsWith("127.") || ip.StartsWith("169.254.") || ip.StartsWith("0.")) continue;
                    allFound.Add(new LanAddr(ni.Name, ip, label, kind, score));
                }
            }
        } catch { }
        if (RuntimeFiles.Probe)
        {
            // 仅 probe 截图测试用：SB_PROBE_LAN="Wi-Fi|wifi|192.168.1.2;USB 网络共享|usb|192.168.42.129"
            string fake = Environment.GetEnvironmentVariable("SB_PROBE_LAN") ?? "";
            if (fake.Length > 0)
            {
                allFound.Clear();
                foreach (var part in fake.Split(';', StringSplitOptions.RemoveEmptyEntries))
                {
                    var kv = part.Split('|');
                    string kind = kv.Length >= 2 ? CleanAddrKind(kv[1]) : "";
                    if (kv.Length < 3 || kind.Length == 0) continue;
                    allFound.Add(new LanAddr(kv[0], kv[2], kv[0], kind, AddrScoreForKind(kind)));
                }
            }
        }
        var usable = allFound.Where(x => x.Kind != "virtual").GroupBy(x => x.Ip).Select(g => g.OrderBy(x => x.Score).First())
            .OrderBy(x => x.Score).ThenBy(x => x.Label).ThenBy(x => x.Ip).ToList();
        var ordered = usable.Count > 0 ? usable
            : allFound.GroupBy(x => x.Ip).Select(g => g.OrderBy(x => x.Score).First()).OrderBy(x => x.Score).ThenBy(x => x.Label).ThenBy(x => x.Ip).ToList();
        bool changed = ordered.Count != lanIps.Count || ordered.Where((x, i) => x.Ip != lanIps[i].Ip || x.Kind != lanIps[i].Kind || x.Label != lanIps[i].Label).Any();
        if (changed) { lanIps.Clear(); lanIps.AddRange(ordered); }
        int idx = 0;
        if (!string.IsNullOrEmpty(preferredAddrKind))
        {
            int pk = lanIps.FindIndex(x => x.Kind == preferredAddrKind);
            if (pk >= 0) idx = pk;
        }
        lanSelIdx = lanIps.Count == 0 ? 0 : Math.Clamp(idx, 0, lanIps.Count - 1);
    }

    LanAddr? SelectedAddr => lanIps.Count == 0 ? null : lanIps[Math.Clamp(lanSelIdx, 0, lanIps.Count - 1)];
    string PrimaryIp => SelectedAddr?.Ip ?? "";
    string AddrUrl => string.IsNullOrEmpty(PrimaryIp) ? "" : "http://" + PrimaryIp + ":" + RuntimeFiles.Port;
    string WebLink => string.IsNullOrEmpty(AddrUrl) ? "" : AddrUrl + "/";
    void SelectAddr(int idx)
    {
        if (idx < 0 || idx >= lanIps.Count) return;
        lanSelIdx = idx;
        preferredAddrKind = lanIps[idx].Kind;
        SaveUiSettings();
        SetUpdateBubble("连接地址：" + lanIps[idx].Label + " · " + lanIps[idx].Ip, 0, 4);
        Invalidate();
    }
    void TrayAction(object? sender,MouseEventArgs e)
    {
        if(Environment.TickCount64-lastTray<240)return;
        lastTray=Environment.TickCount64;
        if(e.Button==MouseButtons.Left)ShowFromTray();
        if(e.Button!=MouseButtons.Right)return;
        var delay=new System.Windows.Forms.Timer{Interval=80};
        delay.Tick+=(_,_)=>{
            delay.Stop();delay.Dispose();
            if(exiting)return;
            var pm=new DarkPopupMenu(new[]{
                new MenuEntry("打开星桥",false,ShowFromTray),
                new MenuEntry("设备授权",pendingCount>0,OpenDevicesPanel),
                new MenuEntry("检查更新",false,()=>{ShowFromTray();StartUpdateCheck();}),
                new MenuEntry("退出",false,ExitAndStop)
            });
            pm.ShowUpperLeftOf(Cursor.Position);
        };
        delay.Start();
    }
    /// <summary>Opens the in-window device panel (called from the top bar, tray and StarBox).</summary>
    public void OpenDevicesFromLocal()
    {
        if (!Visible) ShowFromTray(); else Activate();
        OpenDevicesPanel();
    }
    void OpenDevicesPanel()
    {
        if (exiting) return;
        overlay = "devices";
        pressed = ""; hot = "";
        devRequests.Clear(); devDevices.Clear(); devRemember.Clear();
        devLoaded = false; devBlocked = false; devError = ""; devNotice = ""; devBusy = false; devBusyKey = "";
        devReqScroll = 0; devDevScroll = 0; revokeConfirmId = "";
        devNextPoll = 0;
        Invalidate();
        _ = FetchDevicesAsync();
    }
    void OpenSettingsPanel()
    {
        if (exiting) return;
        overlay = "settings";
        pressed = ""; hot = "";
        setNotice = ""; setNoticeKind = 0; setNoticeAt = -99; setNoticeUntil = -99;
        starLoadError = "";
        starNextPoll = 0;
        Invalidate();
        _ = FetchStarAsync();
    }

    void ShowSetNotice(string msg, int kind, double seconds)
    {
        setNotice = NoIp(msg ?? ""); setNoticeKind = kind; setNoticeAt = Now; setNoticeUntil = Now + seconds;
        Invalidate();
    }

    void RegisterVersionTap()
    {
        double now = Now;
        if (now - verTapAt > 2.2) verTaps = 0;
        verTaps++; verTapAt = now;
        if (verTaps >= 5)
        {
            verTaps = 0;
            testMode = !testMode;
            SaveUiSettings();
            SetUpdateBubble(testMode ? "测试模式已开启" : "测试模式已关闭", testMode ? 1 : 0, 4);
            starNextPoll = 0;
            if (testMode) _ = FetchStarAsync();
        }
        Invalidate();
    }

    string BuildDiagText()
    {
        var sb = new StringBuilder();
        sb.AppendLine("StarBridge " + RuntimeFiles.Version + " (" + RuntimeFiles.Build + ")");
        sb.AppendLine("runtime=" + (runtimeStamp.Length > 8 ? runtimeStamp[..8] : runtimeStamp) + " port=" + RuntimeFiles.Port);
        sb.AppendLine("bridge=" + (bridgeUp ? "online" : "offline") + " voice=" + (voiceReady ? "ready" : (voiceStarting ? "starting" : "idle")));
        sb.AppendLine("star.core=" + (starCoreInstalled ? "installed " + starActionCount : "missing") + " worker=" + (starCoreWorker ? "ready" : "idle"));
        sb.AppendLine("star.asr=" + (starAsrInstalled ? "installed" : "missing") + " worker=" + (starAsrWorker ? "ready" : "idle"));
        sb.AppendLine("download=" + (starDlActive ? (starDlPart + " " + starDlPercent + "%") : "idle") + " error=" + (string.IsNullOrEmpty(starLastError) ? "none" : starLastError));
        sb.AppendLine("statusPoll=failTotal:" + statusFailTotal + " last=" + (string.IsNullOrEmpty(lastStatusErr) ? "none" : lastStatusErr));
        return NoIp(sb.ToString());
    }

    async Task FetchStarAsync()
    {
        if (starFetching) return;
        starFetching = true;
        try
        {
            if (!bridgeUp || localKey.Length == 0) { starLoadError = "星桥服务未连接，正在重试…"; return; }
            using var req = new HttpRequestMessage(HttpMethod.Get, RuntimeFiles.Url + "/api/local/star/status");
            req.Headers.TryAddWithoutValidation("X-StarBox-Local", localKey);
            using var resp = await localHttp.SendAsync(req);
            byte[] raw = await resp.Content.ReadAsByteArrayAsync();
            using var doc = JsonDocument.Parse(raw);
            var root = doc.RootElement;
            if (!resp.IsSuccessStatusCode || !Flag(root, "ok"))
            {
                string em = Str(root, "error");
                starLoadError = NoIp(em.Length > 0 ? em : "语音模型状态读取失败");
                return;
            }
            var st = root.TryGetProperty("status", out var inner) && inner.ValueKind == JsonValueKind.Object ? inner : root;
            bool coreIn = false, asrIn = false, coreW = false, asrW = false, dlActive = false;
            int actionCount = 0, percent = 0; long rec = 0, total = 0;
            string coreVer = "", dlPart = "", dlErr = "", lastErr = "";
            if (st.TryGetProperty("core", out var core) && core.ValueKind == JsonValueKind.Object)
            {
                coreIn = Flag(core, "installed"); coreW = Flag(core, "workerReady");
                actionCount = (int)Num(core, "actionCount"); coreVer = Str(core, "version");
            }
            if (st.TryGetProperty("asr", out var asr) && asr.ValueKind == JsonValueKind.Object)
            {
                asrIn = Flag(asr, "installed"); asrW = Flag(asr, "workerReady");
            }
            if (st.TryGetProperty("runtime", out var rt) && rt.ValueKind == JsonValueKind.Object)
            {
                starPython = Flag(rt, "python"); starOnnx = Flag(rt, "onnxruntime"); starSherpa = Flag(rt, "sherpaOnnx");
            }
            if (st.TryGetProperty("download", out var dl) && dl.ValueKind == JsonValueKind.Object)
            {
                dlActive = Flag(dl, "active"); dlPart = Str(dl, "currentPart");
                if (dlPart.Length == 0) dlPart = Str(dl, "part");
                percent = (int)Num(dl, "percent"); rec = Num(dl, "received"); total = Num(dl, "total");
                dlErr = NoIp(Str(dl, "error"));
            }
            lastErr = NoIp(Str(st, "lastError"));
            starCoreInstalled = coreIn; starAsrInstalled = asrIn; starCoreWorker = coreW; starAsrWorker = asrW;
            starActionCount = actionCount; starCoreVersion = coreVer;
            starDlActive = dlActive; starDlPart = dlPart; starDlPercent = percent; starDlReceived = rec; starDlTotal = total;
            starDlError = dlErr; starLastError = lastErr; starLoadError = ""; starLoaded = true;
            if (!starPromptShown && !coreIn && !dlActive && string.IsNullOrEmpty(overlay))
            {
                starPromptShown = true;
                SetUpdateBubble("语音 AI 模型未安装，点击左下角「设置」安装（核心约 18 MB）", 1, 9);
            }
            if (overlay == "settings") Invalidate();
        }
        catch (Exception)
        {
            starLoadError = "无法读取语音模型状态，请稍后重试";
        }
        finally
        {
            starFetching = false;
            starNextPoll = Now + (overlay == "settings" ? (starDlActive ? 0.5 : 0.9) : 4.0);
            if (overlay == "settings") Invalidate();
        }
    }

    async Task PostStarAsync(string action, string part)
    {
        if (StarBusyState) return;
        setBusyKey = action + "-" + part;
        ShowSetNotice(action == "install" ? "正在提交安装请求…" : "正在提交卸载请求…", 0, 4);
        try
        {
            if (!bridgeUp || localKey.Length == 0) throw new InvalidOperationException("星桥服务未连接");
            string bodyJson = JsonSerializer.Serialize(new Dictionary<string, object?> { ["part"] = part });
            using var content = new StringContent(bodyJson, Encoding.UTF8, "application/json");
            using var req = new HttpRequestMessage(HttpMethod.Post, RuntimeFiles.Url + "/api/local/star/" + action) { Content = content };
            req.Headers.TryAddWithoutValidation("X-StarBox-Local", localKey);
            using var resp = await localHttp.SendAsync(req);
            byte[] raw = await resp.Content.ReadAsByteArrayAsync();
            bool ok = false; string msg = "", errCode = "";
            try
            {
                using var doc = JsonDocument.Parse(raw);
                var root = doc.RootElement;
                ok = resp.IsSuccessStatusCode && Flag(root, "ok");
                msg = NoIp(Str(root, "message"));
                errCode = Str(root, "error");
                if (errCode == "busy" && string.IsNullOrEmpty(msg)) msg = "已有模型下载任务正在进行";
                if (errCode == "pack_unavailable" && string.IsNullOrEmpty(msg)) msg = "模型包尚未配置或下载源不可用";
            }
            catch (JsonException) { }
            if (!ok)
            {
                string em = !string.IsNullOrEmpty(msg) ? msg : (!string.IsNullOrEmpty(errCode) ? errCode : "模型操作失败");
                ShowSetNotice("操作失败：" + NoIp(em), 2, 8);
            }
            else ShowSetNotice(string.IsNullOrEmpty(msg) ? "已提交" : msg, 0, 6);
        }
        catch (Exception)
        {
            ShowSetNotice("无法连接星桥，请稍后重试", 2, 8);
        }
        finally
        {
            setBusyKey = "";
            starNextPoll = 0;
            Invalidate();
            _ = FetchStarAsync();
        }
    }

    async Task EnsureBridgeAsync()
    {
        try
        {
            var (root,stamp)=await Task.Run(RuntimeFiles.Prepare);
            runtimeStamp=stamp;
            if(exiting)return;
            string node=Path.Combine(root,"node","node.exe");
            string appDir=Path.Combine(root,"app");
            if(!File.Exists(node)) throw new InvalidDataException("缺少内置 Node.js，请重启星桥修复，仍失败时请重新获取完整签名包。");
            Directory.CreateDirectory(RuntimeFiles.State);
            using(var socket=new TcpClient())
            {
                try{await socket.ConnectAsync("127.0.0.1",RuntimeFiles.Port).WaitAsync(TimeSpan.FromSeconds(1));}catch{ }
                if(socket.Connected)
                {
                    err="端口已被使用，请关闭旧版星桥或检查端口占用";return;
                }
            }
            code=System.Security.Cryptography.RandomNumberGenerator.GetInt32(100000,1000000).ToString();
            var start=new ProcessStartInfo(node){WorkingDirectory=appDir,UseShellExecute=false,CreateNoWindow=true,WindowStyle=ProcessWindowStyle.Hidden};
            start.ArgumentList.Add(Path.Combine(appDir,"server.js"));
            foreach(var key in new[]{"NODE_OPTIONS","NODE_PATH","MFD_DEMO","SB_BIND","SB_NO_SQUAD","SB_UPDATE_DIR","SB_DEMO_ACTION_LOG","SB_PANEL_ORIGINS","SB_LOCAL_ADMIN"})start.Environment.Remove(key);
            // Random per-launch secret shared only through the child environment. The device
            // endpoints also require loopback Host/peer checks, so it never reaches the LAN.
            localKey=Convert.ToHexString(System.Security.Cryptography.RandomNumberGenerator.GetBytes(32)).ToLowerInvariant();
            start.Environment["SB_LOCAL_ADMIN"]=localKey;
            start.Environment["PORT"]=RuntimeFiles.Port.ToString();
            start.Environment["STARBOX_RUNTIME_STAMP"]=stamp;
            start.Environment["SB_STATE_DIR"]=RuntimeFiles.State;
            start.Environment["SB_STAR_HOME"]=Path.Combine(RuntimeFiles.State,"star");
            start.Environment["SB_VOICE_STATE_DIR"]=Path.Combine(RuntimeFiles.State,"squad","voice");
            start.Environment["SB_UPDATING_MARKER"]=Path.Combine(RuntimeFiles.Home,"update-session.json");
            start.Environment["SB_PANEL_UPDATING_MARKER"]=Path.Combine(RuntimeFiles.Profile,"StarBoxDesktop","update-session.json");
            start.Environment["MFD_PAIRING"]=code;
            start.Environment["PYTHONDONTWRITEBYTECODE"]="1";
            if(RuntimeFiles.Probe)
            {
                start.ArgumentList.Add("--demo");
                start.Environment["SB_BIND"]="127.0.0.1";
                start.Environment["SQUAD_UDP_PORT"]="0";
                start.Environment["SB_SQUAD_RADIO_LOOPBACK"]="1";
                start.Environment["SC_ATTRIBUTES"]=Path.Combine(RuntimeFiles.Home,"demo-only");
                start.Environment["SB_DEMO_ACTION_LOG"]=Path.Combine(RuntimeFiles.Home,"demo-actions.jsonl");
            }
            if(exiting)return;
            startedBridgeProc=Process.Start(start)??throw new IOException("无法启动内置服务");
            RuntimeFiles.ProbeEvent("node-started",new { pid=startedBridgeProc.Id });
            for(int i=0;i<80&&!exiting;i++)
            {
                await Task.Delay(240);
                if(startedBridgeProc.HasExited){
                    RuntimeFiles.ProbeEvent("node-exited",new { code=startedBridgeProc.ExitCode });
                    err="星桥服务已退出，请检查端口和完整包";break;
                }
                if(await FetchStatusAsync()){
                    RuntimeFiles.ProbeEvent("node-status-ready",new { pid=startedBridgeProc.Id });
                    break;
                }
            }
            if(!bridgeUp&&String.IsNullOrEmpty(err))err="星桥未响应，请检查本机端口与完整包";
            if(bridgeUp&&RuntimeFiles.Probe)
            {
                // Keep system tray and desktop untouched during local cold-start probes.
                using var preview=new Bitmap(Width,Height);
                DrawToBitmap(preview,new Rectangle(Point.Empty,Size));
                preview.Save(Path.Combine(RuntimeFiles.Home,"bridge.png"),ImageFormat.Png);
            }
        }
        catch(Exception e)
        {
            err=e switch {
                InvalidDataException => e.Message,
                Win32Exception { NativeErrorCode: 2 or 3 } => "未找到内置 Node.js，请重启星桥修复，仍失败时请重新获取完整签名包。",
                _ => "无法启动内置服务，请检查磁盘空间和数据目录权限后重启。"
            };
            RuntimeFiles.ProbeEvent("startup-error",new { type=e.GetType().Name, code=e.HResult });
        }
        finally
        {
            bridgeStarting=false;UpdateDisplays();Invalidate();
            if(!bridgeUp)
            {
                RuntimeFiles.ProbeEvent("bridge-unavailable",err);
                if(SecureUpdate.Updating||RuntimeFiles.Probe){Environment.ExitCode=34;ExitAndStop();}
            }
        }
    }
    async Task<bool> FetchStatusAsync()
    {
        if(startedBridgeProc==null||startedBridgeProc.HasExited||runtimeStamp.Length==0)
        {
            SetBridge(false);return false;
        }
        try
        {
            using var resp=await http.GetAsync(RuntimeFiles.Url+"/api/status");
            resp.EnsureSuccessStatusCode();
            using var doc=JsonDocument.Parse(await resp.Content.ReadAsByteArrayAsync());
            var r=doc.RootElement;
            if(r.GetProperty("mfd").GetString()!="starbox"||r.GetProperty("protocol").GetInt32()!=2||
               r.GetProperty("version").GetString()!=RuntimeFiles.Version||r.GetProperty("runtimeStamp").GetString()!=runtimeStamp||
               r.GetProperty("build").GetInt32()!=RuntimeFiles.Build||r.GetProperty("demo").GetBoolean()!=RuntimeFiles.Probe)
                throw new InvalidDataException("星桥版本或资源不匹配");
            if (r.TryGetProperty("trustReady", out var trustReady) && !trustReady.GetBoolean())
            {
                err = "设备授权记录异常，请检查数据目录权限后重新启动";
                SetBridge(false);
                return false;
            }
            statusFailStreak=0; lastStatusOkUtc=DateTime.UtcNow;
            SetBridge(true);err="";
            bridgeVer=RuntimeFiles.Version;
            voiceReady=r.GetProperty("voiceReady").GetBoolean();
            voiceStarting=r.GetProperty("voiceStarting").GetBoolean();
            voiceError=r.GetProperty("voiceError").GetString()??"";
            var count=r.GetProperty("pendingCount").GetInt32();
            if(count>pendingCount)
            {
                // In-canvas only: no tray balloon / MessageBox. The top bar badge and the
                // audio-less toast are the notification; clicking the code copies it.
                SetUpdateBubble("有设备请求连接，点击顶栏「设备授权」核对后同意或拒绝",1,6);
                devNextPoll=0;
            }
            pendingCount=count;
            if(!RuntimeFiles.Probe)tray.Text="星桥 StarBridge"+(pendingCount>0?" · 待审批 "+pendingCount:"");
            if (r.GetProperty("authRequired").GetBoolean() && (!RuntimeFiles.Probe || r.GetProperty("connected").GetBoolean()))
                SecureUpdate.Ready(runtimeStamp);
            UpdateDisplays();return true;
        }
        catch (Exception ex)
        {
            statusFailStreak++; statusFailTotal++;
            lastStatusErr = NoIp((ex.GetType().Name + " " + (ex.Message ?? "")).Trim());
            // 单次超时/连接抖动不立刻切成离线：连续失败 3 次才判定断线（Node 进程退出会在开头直接判离线）
            bool confirmedDown = !bridgeUp || statusFailStreak >= 3;
            if (confirmedDown) { SetBridge(false); UpdateDisplays(); }
            if (RuntimeFiles.Probe) RuntimeFiles.ProbeEvent("status-poll-fail", new { streak = statusFailStreak, down = confirmedDown, err = lastStatusErr });
            return false;
        }
    }

    void SetBridge(bool up)
    {
        if (up != bridgeUp) radarSceneAt = Now;
        if (up && !bridgeUp) bridgeUpAt = DateTime.UtcNow;
        bridgeUp = up;
        if (!up) { voiceReady = false; voiceStarting = false; voiceError = ""; }
    }

    void UpdateDisplays()
    {
        string vs, en; Color vc;
        if (!bridgeUp) { vs = "未连接"; en = "VOICE LINK OFFLINE"; vc = C_RED_GLOW; }
        else if (voiceReady) { vs = "已就绪 · 引擎在线"; en = "VOICE ENGINE READY"; vc = C_GLOW; }
        else if (!string.IsNullOrEmpty(voiceError)) { vs = "异常 · " + voiceError; en = "VOICE ENGINE ERROR"; vc = C_RED; }
        else if (voiceStarting) { vs = "初始化中…"; en = "VOICE ENGINE STARTING"; vc = C_ORANGE; }
        else if ((DateTime.UtcNow - bridgeUpAt).TotalSeconds > 5) { vs = "未就绪 · 等待语音引擎"; en = "WAITING FOR VOICE ENGINE"; vc = C_ORANGE; }
        else { vs = "初始化中…"; en = "VOICE ENGINE STARTING"; vc = C_ORANGE; }
        if (vs != voiceDisp) { voiceDisp = vs; voiceCol = vc; voiceChgAt = Now; }
        voiceSubEn = en;
    }

    async void OnTick()
    {
        double now = Now;
        if (lastTickT <= 0) lastTickT = now;
        double dt = Math.Clamp(now - lastTickT, 0, 0.05); lastTickT = now;
        float targetTheme = bridgeUp ? 0f : 1f;
        if (themeK != targetTheme)
        {
            themeK += (targetTheme - themeK) * (float)(1 - Math.Exp(-dt / 0.145));
            if (Math.Abs(targetTheme - themeK) < 0.003f) themeK = targetTheme;
        }
        if ((DateTime.UtcNow - lastPoll).TotalMilliseconds > 700)
        {
            lastPoll=DateTime.UtcNow;
            if(RuntimeFiles.Probe&&File.Exists(Path.Combine(RuntimeFiles.Home,"stop"))){ExitAndStop();return;}
            if(!bridgeStarting&&!probing)
            {
                probing=true;
                try{await FetchStatusAsync();}finally{probing=false;}
            }
            if ((DateTime.UtcNow - lastLanScan).TotalSeconds > 3) RefreshLan();
        }
        if (!string.IsNullOrEmpty(copiedKey) && now - copiedAt > 1.2) copiedKey = "";
        if (!string.IsNullOrEmpty(revokeConfirmId) && now > revokeConfirmUntil)
        {
            revokeConfirmId = "";
            if (overlay == "devices") Invalidate();
        }
        if (overlay == "devices" && now >= devNextPoll && !devFetching) _ = FetchDevicesAsync();
        if (bridgeUp && localKey.Length > 0 && now >= starNextPoll && !starFetching) _ = FetchStarAsync();
        if (RuntimeFiles.Probe && probeOverlay.Length > 0)
        {
            if (!probeOverlayOpened && bridgeUp && now >= radarSceneAt + probeOverlayDelay)
            {
                probeOverlayOpened = true;
                if (probeOverlay == "devices") OpenDevicesPanel();
                else if (probeOverlay == "qr") { overlay = "qr"; pressed = ""; hot = ""; }
                else if (probeOverlay == "settings") OpenSettingsPanel();
                else if (probeOverlay == "settings-test") { testMode = true; OpenSettingsPanel(); }
                else if (probeOverlay == "close") { closeRemember = false; overlay = "close"; pressed = ""; hot = ""; }
            }
            bool probeOverlayReady = probeOverlay == "devices" ? (devLoaded && !devFetching)
                : ((probeOverlay == "settings" || probeOverlay == "settings-test") ? (starLoaded && !starFetching) : true);
            if (probeOverlay.Length > 0 && overlay.Length > 0 && !probeShotTaken && probeOverlayReady)
            {
                probeShotTaken = true;
                try
                {
                    using var shot = new Bitmap(Width, Height);
                    DrawToBitmap(shot, new Rectangle(Point.Empty, Size));
                    shot.Save(Path.Combine(RuntimeFiles.Home, "bridge-" + probeOverlay + ".png"), ImageFormat.Png);
                }
                catch { }
            }
        }
        if (RuntimeFiles.Probe && probeScene.Length > 0 && !probeSceneTaken && now >= radarSceneAt + probeOverlayDelay)
        {
            probeSceneTaken = true;
            // Probe-only hover/press injection so the top-bar feedback can be captured without a real cursor.
            if (probeHot.Length > 0) hot = probeHot;
            if (probePress.Length > 0) { pressed = probePress; pressAt = now - 0.2; releaseKey = ""; }
            try
            {
                using var shot = new Bitmap(Width, Height);
                DrawToBitmap(shot, new Rectangle(Point.Empty, Size));
                shot.Save(Path.Combine(RuntimeFiles.Home, "bridge-" + probeScene + ".png"), ImageFormat.Png);
                RuntimeFiles.ProbeEvent("scene-shot", new { name = probeScene, w = Width, h = Height });
            }
            catch { }
        }
        if (Visible) Invalidate();
    }

    void CopyText(string text, string key)
    {
        if (string.IsNullOrEmpty(text)) return;
        try { Clipboard.SetText(text); copiedKey = key; copiedAt = Now; } catch { copiedKey = ""; }
        Invalidate();
    }

    void DoClick(string key)
    {
        if (key == "ov-outside") { CloseOverlay(); return; }
        if (key.StartsWith("dev-", StringComparison.Ordinal) && key.Contains(':'))
        {
            HandleDeviceClick(key);
            return;
        }
        if (key.StartsWith("set-addr:", StringComparison.Ordinal))
        {
            if (int.TryParse(key[("set-addr:".Length)..], out int ai) && ai >= 0 && ai < AddrSlotKinds.Length)
            {
                int li = LanIndexForKind(AddrSlotKinds[ai]);
                if (li >= 0) SelectAddr(li);
                else SetUpdateBubble(AddrSlotTip(AddrSlotKinds[ai]), 1, 5);
            }
            return;
        }
        switch (key)
        {
            case "copy": CopyText(code, "code"); break;
            case "addr": CopyText(AddrUrl, "addr"); break;
            case "device": OpenDevicesPanel(); break;
            case "qr":
                overlay = "qr"; pressed = ""; hot = ""; Invalidate(); break;
            case "settings": OpenSettingsPanel(); break;
            case "exit": SaveClosePolicy("exit"); break;
            case "min": SaveClosePolicy("tray"); break;
            case "ask": SaveClosePolicy("ask"); break;
            case "update": StartUpdateCheck(); break;
            case "dev-close": case "qr-close": case "close-x": case "set-close": CloseOverlay(); break;
            case "close-exit": ConfirmCloseAction("exit"); break;
            case "close-tray": ConfirmCloseAction("tray"); break;
            case "close-remember": closeRemember = !closeRemember; Invalidate(); break;
            case "qr-toggle": qrAutoIos = !qrAutoIos; Invalidate(); break;
            case "qr-copy": CopyText(QrPayload, "qrlink"); break;
            case "dev-revoke-cancel": revokeConfirmId = ""; Invalidate(); break;
            case "set-qr-open": overlay = "qr"; pressed = ""; hot = ""; Invalidate(); break;
            case "set-copy-link": CopyText(QrPayload, "setlink"); break;
            case "set-copy-fw": CopyText(FirewallCmd, "setfw"); ShowSetNotice("已复制防火墙放行命令（8787）", 0, 4); break;
            case "set-ver": RegisterVersionTap(); break;
            case "set-star-core": _ = PostStarAsync("install", "core"); break;
            case "set-star-asr": _ = PostStarAsync("install", "asr"); break;
            case "set-star-all": _ = PostStarAsync("install", "all"); break;
            case "set-star-uninstall": _ = PostStarAsync("uninstall", "all"); break;
            case "set-test-refresh": starNextPoll = 0; _ = FetchStarAsync(); ShowSetNotice("正在刷新状态…", 0, 2); break;
            case "set-test-copy": CopyText(BuildDiagText(), "setdiag"); ShowSetNotice("诊断信息已复制", 0, 3); break;
        }
    }

    // ------------------------------------------------------------------ local device panel API
    static string Str(JsonElement e, string name) =>
        e.TryGetProperty(name, out var v) && v.ValueKind == JsonValueKind.String ? v.GetString() ?? "" : "";
    static long Num(JsonElement e, string name) =>
        e.TryGetProperty(name, out var v) && v.ValueKind == JsonValueKind.Number && v.TryGetInt64(out var l) ? l : 0;
    static bool Flag(JsonElement e, string name) =>
        e.TryGetProperty(name, out var v) && v.ValueKind == JsonValueKind.True;

    async Task FetchDevicesAsync()
    {
        if (devFetching) return;
        devFetching = true;
        try
        {
            if (!bridgeUp || localKey.Length == 0)
            {
                devError = "星桥服务未连接，正在重试…";
                return;
            }
            using var req = new HttpRequestMessage(HttpMethod.Get, RuntimeFiles.Url + "/api/local/devices");
            req.Headers.TryAddWithoutValidation("X-StarBox-Local", localKey);
            using var resp = await localHttp.SendAsync(req);
            byte[] raw = await resp.Content.ReadAsByteArrayAsync();
            string apiError = "";
            try
            {
                using var doc = JsonDocument.Parse(raw);
                var root = doc.RootElement;
                if (resp.IsSuccessStatusCode && Flag(root, "ok"))
                {
                    devBlocked = Flag(root, "blocked");
                    devVersion = Str(root, "version");
                    if (string.IsNullOrEmpty(devVersion)) devVersion = bridgeVer;
                    var nextReq = new List<DevRequest>();
                    if (root.TryGetProperty("requests", out var rarr) && rarr.ValueKind == JsonValueKind.Array)
                        foreach (var e in rarr.EnumerateArray())
                            nextReq.Add(new DevRequest(Str(e, "requestId"), Str(e, "name"), Str(e, "platform"), Str(e, "address"), Num(e, "time"), Num(e, "expiresAt")));
                    var nextDev = new List<DevInfo>();
                    if (root.TryGetProperty("devices", out var darr) && darr.ValueKind == JsonValueKind.Array)
                        foreach (var e in darr.EnumerateArray())
                            nextDev.Add(new DevInfo(Str(e, "id"), Str(e, "name"), Str(e, "platform"), Flag(e, "remember"), Num(e, "issued"), Num(e, "lastActive")));
                    devRequests.Clear(); devRequests.AddRange(nextReq);
                    devDevices.Clear(); devDevices.AddRange(nextDev);
                    foreach (var gone in devRemember.Keys.Where(k => !nextReq.Any(r => r.RequestId == k)).ToList()) devRemember.Remove(gone);
                    if (revokeConfirmId.Length > 0 && !nextDev.Any(d => d.Id == revokeConfirmId)) revokeConfirmId = "";
                    devError = devBlocked ? "设备授权记录异常，请检查数据目录权限后重新启动星桥" : "";
                    devLoaded = true;
                    pendingCount = devRequests.Count;
                    if (!RuntimeFiles.Probe) tray.Text = "星桥 StarBridge" + (pendingCount > 0 ? " · 待审批 " + pendingCount : "");
                    devReqScroll = Math.Clamp(devReqScroll, 0, Math.Max(0, devRequests.Count - 3));
                    devDevScroll = Math.Clamp(devDevScroll, 0, Math.Max(0, devDevices.Count - 4));
                    return;
                }
                apiError = Str(root, "error");
            }
            catch (JsonException) { }
            devError = string.IsNullOrEmpty(apiError) ? "无法读取设备请求，请稍后重试" : apiError;
        }
        catch (Exception)
        {
            devError = "无法读取设备请求，请稍后重试";
        }
        finally
        {
            devFetching = false;
            devNextPoll = Now + (string.IsNullOrEmpty(devError) ? 0.9 : 1.6);
            if (overlay == "devices") Invalidate();
        }
    }

    async Task PostDeviceAsync(string path, Dictionary<string, object?> payload, string key, string okMessage)
    {
        if (devBusy) return;
        devBusy = true; devBusyKey = key;
        Invalidate();
        try
        {
            if (!bridgeUp || localKey.Length == 0) throw new InvalidOperationException("星桥服务未连接");
            using var content = new StringContent(JsonSerializer.Serialize(payload), Encoding.UTF8, "application/json");
            using var req = new HttpRequestMessage(HttpMethod.Post, RuntimeFiles.Url + path) { Content = content };
            req.Headers.TryAddWithoutValidation("X-StarBox-Local", localKey);
            using var resp = await localHttp.SendAsync(req);
            byte[] raw = await resp.Content.ReadAsByteArrayAsync();
            bool ok = false; string apiError = "";
            try
            {
                using var doc = JsonDocument.Parse(raw);
                ok = resp.IsSuccessStatusCode && Flag(doc.RootElement, "ok");
                if (!ok) apiError = Str(doc.RootElement, "error");
            }
            catch (JsonException) { }
            if (!ok) throw new InvalidOperationException(string.IsNullOrEmpty(apiError) ? "授权记录保存失败，请检查文件夹权限" : apiError);
            devNotice = okMessage; devNoticeKind = 0; devNoticeAt = Now; devNoticeUntil = Now + 4;
        }
        catch (Exception e)
        {
            devNotice = e is InvalidOperationException ? e.Message : "无法连接星桥，请稍后重试";
            devNoticeKind = 2; devNoticeAt = Now; devNoticeUntil = Now + 8;
        }
        finally
        {
            devBusy = false; devBusyKey = ""; devNextPoll = 0;
            Invalidate();
            await FetchDevicesAsync();
        }
    }

    void HandleDeviceClick(string key)
    {
        int sep = key.IndexOf(':');
        if (sep < 0) return;
        string action = key[..sep], id = key[(sep + 1)..];
        if (devBusy) return;
        switch (action)
        {
            case "dev-toggle":
                devRemember[id] = !(devRemember.TryGetValue(id, out var cur) && cur);
                Invalidate();
                break;
            case "dev-reject":
                _ = DecideDeviceAsync(id, false);
                break;
            case "dev-approve":
                _ = DecideDeviceAsync(id, true);
                break;
            case "dev-revoke":
                revokeConfirmId = id; revokeConfirmUntil = Now + 5;
                Invalidate();
                break;
            case "dev-revoke-confirm":
                revokeConfirmId = "";
                _ = RevokeDeviceAsync(id);
                break;
        }
    }

    async Task DecideDeviceAsync(string requestId, bool allow)
    {
        var item = devRequests.FirstOrDefault(r => r.RequestId == requestId);
        string name = item?.Name ?? "设备";
        bool remember = devRemember.TryGetValue(requestId, out var r) && r;
        string key = (allow ? "dev-approve:" : "dev-reject:") + requestId;
        await PostDeviceAsync("/api/local/devices/decide",
            new Dictionary<string, object?> { ["requestId"] = requestId, ["allow"] = allow, ["remember"] = allow && remember },
            key, allow ? (remember ? "已同意并记住：" + name : "已同意（仅本次）：" + name) : "已拒绝：" + name);
    }

    async Task RevokeDeviceAsync(string deviceId)
    {
        var item = devDevices.FirstOrDefault(d => d.Id == deviceId);
        string name = item?.Name ?? "设备";
        await PostDeviceAsync("/api/local/devices/revoke",
            new Dictionary<string, object?> { ["deviceId"] = deviceId },
            "dev-revoke-confirm:" + deviceId, "已撤销并断开：" + name);
    }

    // ------------------------------------------------------------------ 按键音效（由移动端选择「电脑」播放源时调用）
    [DllImport("winmm.dll", CharSet = CharSet.Unicode)] static extern bool PlaySound(IntPtr psz, IntPtr hmod, uint flags);
    [DllImport("winmm.dll", CharSet = CharSet.Unicode)] static extern int mciSendString(string cmd, StringBuilder? ret, int retLen, IntPtr hwnd);
    static readonly object soundLock = new();
    GCHandle soundWavPin; // PlaySound 异步播放内存 WAV 期间必须保持缓冲区固定，不能被 GC 移动或回收
    byte[]? customWavBytes;
    bool customReady, customUsesMci;
    string customPath = "";


    void StartSoundPipe()
    {
        Task.Run(async () =>
        {
            while (!exiting)
            {
                NamedPipeServerStream? pipe = null;
                try
                {
                    pipe = new NamedPipeServerStream("StarBoxBridgeKeySound", PipeDirection.In, 1, PipeTransmissionMode.Byte, PipeOptions.Asynchronous);
                    await pipe.WaitForConnectionAsync();
                    using var sr = new StreamReader(pipe, Encoding.UTF8);
                    while (!exiting)
                    {
                        var line = await sr.ReadLineAsync();
                        if (line == null) break;
                        if (line.Length > 0) HandleSoundJson(line);
                    }
                }
                catch { }
                finally { try { pipe?.Dispose(); } catch { } }
                await Task.Delay(100);
            }
        });
    }

    void HandleSoundJson(string line)
    {
        try
        {
            using var doc = JsonDocument.Parse(line);
            var r = doc.RootElement;
            int kind = r.TryGetProperty("kind", out var k) ? k.GetInt32() : 0;
            int vol = r.TryGetProperty("volume", out var v) ? v.GetInt32() : 80;
            vol = Math.Max(0, Math.Min(100, vol));
            if (kind <= 0 || vol <= 0) return;
            lock (soundLock)
            {
                if (kind == 5)
                {
                    if (r.TryGetProperty("data", out var d) && d.ValueKind == JsonValueKind.String)
                    {
                        string b64 = d.GetString() ?? "";
                        string ext = r.TryGetProperty("ext", out var ex) && ex.ValueKind == JsonValueKind.String ? (ex.GetString() ?? ".mp3") : ".mp3";
                        if (!ext.StartsWith(".")) ext = "." + ext;
                        if (ext.Length > 8) ext = ".mp3";
                        PrepareCustomSound(b64, ext);
                    }
                    PlayCustomSound(vol);
                    return;
                }
                // 1–4 and 6–9 are built-in presets (mirrors cockpit.js buildKeyPresetBuffer).
                // Unknown higher ids fall back to the first preset instead of being dropped.
                PlayPresetSound(kind >= 1 && kind <= 9 ? kind : 1, vol);
            }
        }
        catch { }
    }

    static byte[] BuildToneWav(int kind, int vol)
    {
        const int sr = 44100;
        // Same envelopes, wave shapes and pitch glides as StarBox Web/Android (KEY_TONE_PRESETS).
        // Recording length is the preset's nominal duration; each component may stop earlier.
        float dur = kind switch
        {
            1 => 0.060f, 2 => 0.100f, 3 => 0.070f, 4 => 0.290f,
            6 => 0.085f, 7 => 0.060f, 8 => 0.090f, 9 => 0.380f,
            _ => 0.060f,
        };
        int n = Math.Max(1, (int)Math.Ceiling(sr * dur));
        float[] mix = new float[n];
        void Add(int wave, float f0, float f1, float D, float gain)
        {
            int cnt = Math.Min(n, (int)Math.Ceiling(D * sr));
            double logr = f1 != f0 && f0 > 0 && f1 > 0 ? Math.Log(f1 / f0) : 0;
            for (int i = 0; i < cnt; i++)
            {
                // Start at sample 0.25 so the first frame is already audible (no slow attack).
                double tt = (i + 0.25) / sr, u = tt / D;
                double ph = logr != 0 ? 2 * Math.PI * f0 * D / logr * (Math.Pow(f1 / f0, u) - 1) : 2 * Math.PI * f0 * tt;
                double s;
                if (wave == 0) s = Math.Sin(ph);
                else if (wave == 1) s = Math.Sin(ph) >= 0 ? 1 : -1;
                else { double p = ph / (2 * Math.PI); s = 2 * Math.Abs(2 * (p - Math.Floor(p + 0.5))) - 1; }
                double env = Math.Exp(Math.Log(1e-4) * tt / Math.Max(0.001, D));
                mix[i] += (float)(s * env * gain);
            }
        }
        switch (kind)
        {
            case 2:
                Add(0, 360, 1080, 0.095f, 1.00f); break;
            case 3:
                Add(1, 420, 420, 0.060f, 0.45f); Add(2, 840, 840, 0.045f, 0.55f); break;
            case 4:
                Add(0, 880, 880, 0.28f, 0.42f); Add(0, 1109, 1109, 0.28f, 0.34f); Add(0, 1319, 1319, 0.28f, 0.34f); break;
            case 6:
                Add(0, 2600, 2200, 0.080f, 0.72f); Add(0, 3900, 3300, 0.055f, 0.28f); break;
            case 7:
                Add(2, 560, 380, 0.055f, 0.90f); Add(0, 280, 280, 0.045f, 0.35f); break;
            case 8:
                Add(1, 660, 940, 0.050f, 0.32f); Add(0, 1320, 1560, 0.085f, 0.62f); break;
            case 9:
                Add(0, 1320, 1320, 0.36f, 0.36f); Add(0, 1760, 1760, 0.30f, 0.26f); Add(0, 2640, 2640, 0.22f, 0.18f); break;
            default:
                Add(2, 1900, 1450, 0.055f, 1.00f); break;
        }
        byte[] wav = new byte[44 + n * 2];
        void W(int off, uint v) { wav[off] = (byte)v; wav[off + 1] = (byte)(v >> 8); wav[off + 2] = (byte)(v >> 16); wav[off + 3] = (byte)(v >> 24); }
        void W16(int off, int v) { wav[off] = (byte)v; wav[off + 1] = (byte)(v >> 8); }
        System.Text.Encoding.ASCII.GetBytes("RIFF").CopyTo(wav, 0); W(4, (uint)(36 + n * 2));
        System.Text.Encoding.ASCII.GetBytes("WAVEfmt ").CopyTo(wav, 8); W(16, 16); W16(20, 1); W16(22, 1); W(24, sr); W(28, sr * 2); W16(32, 2); W16(34, 16);
        System.Text.Encoding.ASCII.GetBytes("data").CopyTo(wav, 36); W(40, (uint)(n * 2));
        float amp = 0.55f * vol / 100f;
        for (int i = 0; i < n; i++)
        {
            // Tiny end fade only to guarantee a click-free tail on every preset length.
            float fade = i > n - 64 ? Math.Max(0f, (n - i) / 64f) : 1f;
            int smp = (int)(Math.Max(-1f, Math.Min(1f, mix[i] * amp * fade)) * 32767f);
            W16(44 + i * 2, smp);
        }
        return wav;
    }

    void StopWavPlayback()
    {
        try { PlaySound(IntPtr.Zero, IntPtr.Zero, 0); } catch { }
        if (soundWavPin.IsAllocated) { try { soundWavPin.Free(); } catch { } soundWavPin = default; }
    }

    void PlayWavAsync(byte[] wav)
    {
        StopWavPlayback();
        try
        {
            soundWavPin = GCHandle.Alloc(wav, GCHandleType.Pinned);
            bool ok = PlaySound(soundWavPin.AddrOfPinnedObject(), IntPtr.Zero, 0x0001 | 0x0002 | 0x0004); // ASYNC | NODEFAULT | MEMORY
            if (!ok) { try { soundWavPin.Free(); } catch { } soundWavPin = default; }
        }
        catch
        {
            if (soundWavPin.IsAllocated) { try { soundWavPin.Free(); } catch { } soundWavPin = default; }
        }
    }

    void PlayPresetSound(int kind, int vol)
    {
        try
        {
            // 先停掉自定义音频播放（MCI），再播放内存 WAV
            try { mciSendString("stop sbkey", null, 0, IntPtr.Zero); } catch { }
            PlayWavAsync(BuildToneWav(kind, vol));
        }
        catch { }
    }

    void PrepareCustomSound(string b64, string ext)
    {
        try
        {
            byte[] bytes = Convert.FromBase64String(b64);
            if (bytes.Length < 64) return;
            if (ext.Equals(".wav", StringComparison.OrdinalIgnoreCase))
            {
                customWavBytes = bytes; customUsesMci = false; customReady = true;
                return;
            }
            var dir = RuntimeFiles.Home;
            Directory.CreateDirectory(dir);
            string path = Path.Combine(dir, "key-custom" + ext.ToLowerInvariant());
            if (customPath != path || !File.Exists(path) || new FileInfo(path).Length != bytes.Length)
            {
                mciSendString("close sbkey", null, 0, IntPtr.Zero);
                File.WriteAllBytes(path, bytes);
            }
            customPath = path;
            mciSendString("close sbkey", null, 0, IntPtr.Zero);
            int rc = mciSendString("open \"" + path + "\" alias sbkey", null, 0, IntPtr.Zero);
            if (rc != 0) rc = mciSendString("open \"" + path + "\" type mpegvideo alias sbkey", null, 0, IntPtr.Zero);
            if (rc == 0) mciSendString("set sbkey time format milliseconds", null, 0, IntPtr.Zero);
            customUsesMci = rc == 0; customReady = rc == 0; customWavBytes = null;
        }
        catch { customReady = false; }
    }

    static byte[] ScaleWavVolume(byte[] wav, int vol)
    {
        if (vol >= 100) return wav;
        try
        {
            int pos = 12;
            while (pos + 8 <= wav.Length)
            {
                string id = System.Text.Encoding.ASCII.GetString(wav, pos, 4);
                int sz = BitConverter.ToInt32(wav, pos + 4);
                if (id == "data")
                {
                    int start = pos + 8, len = Math.Min(sz, wav.Length - start);
                    byte[] outb = (byte[])wav.Clone();
                    for (int i = start; i + 1 < start + len; i += 2)
                    {
                        short s = BitConverter.ToInt16(outb, i);
                        short v = (short)(s * vol / 100);
                        outb[i] = (byte)v; outb[i + 1] = (byte)(v >> 8);
                    }
                    return outb;
                }
                pos += 8 + sz + (sz & 1);
            }
        }
        catch { }
        return wav;
    }

    void PlayCustomSound(int vol)
    {
        try
        {
            if (!customReady) return;
            if (!customUsesMci && customWavBytes != null)
            {
                PlayWavAsync(ScaleWavVolume(customWavBytes, vol));
                return;
            }
            StopWavPlayback(); // 打断预置音
            mciSendString("setaudio sbkey volume to " + (vol * 10), null, 0, IntPtr.Zero);
            mciSendString("seek sbkey to start", null, 0, IntPtr.Zero);
            mciSendString("play sbkey from 0", null, 0, IntPtr.Zero); // 每次都从头播放，同时只能有一个音效在播
        }
        catch { }
    }

    void HideToTray()
    {
        overlay = "";
        pressed = ""; hot = "";
        trayHintPending = true;
        Hide();
        timer.Interval = 500;   // 隐藏到托盘后降低定时器频率，减少后台 CPU/GPU 占用
    }

    public void ShowFromTray()
    {
        timer.Interval = 16;
        Show(); if (WindowState == FormWindowState.Minimized) WindowState = FormWindowState.Normal;
        if (trayHintPending)
        {
            trayHintPending = false;
            SetUpdateBubble("星桥仍在后台运行：单击托盘图标可再次打开，右键可退出", 0, 5);
        }
        Activate(); TopMost = true; TopMost = false; Invalidate();
    }

    internal void ExitForUpdate()
    {
        if (exiting || updateBusy) return;
        RuntimeFiles.ProbeEvent("paired-update-exit");
        ExitAndStop();
    }
    void ExitAndStop()
    {
        exiting = true;
        // 评审 F08：只结束本实例启动的桥接进程树，不再用 netstat+端口 误杀恰好占用 8787 的无关进程。
        try
        {
            var p = startedBridgeProc;
            if (p != null && !p.HasExited) p.Kill(true);
        }
        catch { }
        try { tray.Visible = false; timer.Stop(); bgCache?.Dispose(); foreach (var kv in marqCache) kv.Value.path.Dispose(); marqCache.Clear(); } catch { }
        Application.Exit();
    }

    // ------------------------------------------------------------------ layout / hit testing
    float ScaleK(out float lw, out float lh)
    {
        int cw = Math.Max(1, ClientSize.Width), ch = Math.Max(1, ClientSize.Height - TitleH);
        float k = cw / 1500f;                 // fixed StarBox 1500-wide logical canvas, 1:1 component proportions
        if (k <= 0.01f) k = 1f;
        lw = cw / k; lh = ch / k;
        return k;
    }

    PointF ToLogical(Point p)
    {
        float k = ScaleK(out _, out _);
        return new PointF(p.X / k, (p.Y - TitleH) / k);
    }

    void ComputeLayout(float lw, float lh)
    {
        float M = 28f, topH = 92f, sideW = 340f, gap = 22f;
        rAddr = R(M, M, sideW, topH);
        rLink = R(lw - M - sideW, M, sideW, topH);
        // 与 EXE 星盒一致：星动栏顶边与顶栏对齐、下沿比顶栏多凸出 8px（topH+8），
        // 仍是居中单元；DrawTopBar 最后绘制它，压住顶栏底部指示线形成圆角融合。
        rStar = R(rAddr.Right + gap, M, lw - 2 * M - 2 * sideW - 2 * gap, topH + 8f);
        // One beveled trapezoid (top-bar family) split by hairlines into three close-policy zones.
        float bh = 70f;
        btnY1 = lh - M;
        btnY0 = btnY1 - bh;
        lcx = lw / 2f;
        // 中心圈位于「顶栏下沿」与「底部按钮组（含最小化上方小标签）上沿」之间的正中；背景大字与中心圈同心
        float areaMidTop = rAddr.Bottom;
        float areaMidBottom = btnY0 - 58f;
        lcy = (areaMidTop + areaMidBottom) / 2f;
        float availH = Math.Max(300f, Math.Min(lcy - rAddr.Bottom, btnY0 - lcy - 68f) * 2f);
        ringSize = Math.Min(520f, Math.Min(lw * 0.36f, availH * 0.72f));
        if (ringSize < 300f) ringSize = 300f;
        rUpdate = R(M, lh - M - 46f, 236f, 46f);
        rSettings = R(rUpdate.Right + 14f, lh - M - 46f, 164f, 46f);
        rQr = R(lw - M - 236f, lh - M - 46f, 236f, 46f);
        // Close-choice overlay (replaces the former WinForms dialog).
        float cw = Math.Min(580f, lw - 160f), chh = 344f;
        closePanel = R((lw - cw) / 2f, (lh - chh) / 2f, cw, chh);
        rCloseX = R(closePanel.Right - 48f, closePanel.Y + 18f, 28f, 28f);
        float cbw = (cw - 80f - 18f) / 2f, cby = closePanel.Y + chh - 152f;
        rCloseExit = R(closePanel.X + 40f, cby, cbw, 56f);
        rCloseTray = R(rCloseExit.Right + 18f, cby, cbw, 56f);
        rCloseRemember = R(closePanel.X + 40f, cby + 78f, cw - 80f, 42f);
        // iOS QR overlay.
        float qw = Math.Min(660f, lw - 160f), qh = Math.Min(lh - 70f, 720f);
        rQrPanel = R((lw - qw) / 2f, Math.Max(28f, (lh - qh) / 2f), qw, qh);
        rQrCloseX = R(rQrPanel.Right - 48f, rQrPanel.Y + 18f, 28f, 28f);
        float qside = Math.Max(180f, Math.Min(380f, rQrPanel.Width - 200f));
        rQrCode = R(rQrPanel.X + (qw - qside) / 2f, rQrPanel.Y + 96f, qside, qside);
        float qa = rQrCode.Bottom;
        rQrToggle = R(rQrPanel.X + 70f, qa + 64f, qw - 140f, 40f);
        rQrCopy = R(rQrPanel.X + 90f, qa + 140f, 200f, 48f);
        rQrCloseBtn = R(rQrPanel.Right - 90f - 160f, qa + 140f, 160f, 48f);
        ComputeDeviceLayout(lw, lh);
        ComputeSettingsLayout(lw, lh);
    }

    void ComputeSettingsLayout(float lw, float lh)
    {
        float contentH = 98f + 232f + 12f + 224f + 12f + 44f + 34f + (testMode ? 160f : 0f);
        float sw = Math.Min(lw - 120f, 1000f);
        float sh = Math.Min(lh - 44f, contentH);
        setPanel = R((lw - sw) / 2f, Math.Max(22f, (lh - sh) / 2f), sw, sh);
        setCloseX = R(setPanel.Right - 52f, setPanel.Y + 18f, 28f, 28f);
        float x = setPanel.X + 30f, w = setPanel.Width - 60f;
        float card1Y = setPanel.Y + 98f, card1H = 232f;
        float ix = x + 20f, ir = x + w - 20f;
        float btnY = card1Y + 150f;
        setStarCoreBtn = R(ix, btnY, 190f, 44f);
        setStarAsrBtn = R(ix + 202f, btnY, 230f, 44f);
        setStarAllBtn = R(ix + 444f, btnY, 140f, 44f);
        setStarUninstallBtn = R(ir - 130f, btnY, 130f, 44f);
        float card2Y = card1Y + card1H + 12f, card2H = 224f;
        setQrPreview = R(x + w - 20f - 124f, card2Y + 46f, 124f, 124f);
        setCopyLinkBtn = R(ix, card2Y + 132f, 140f, 42f);
        setQrOpenBtn = R(ix + 150f, card2Y + 132f, 150f, 42f);
        setFwBtn = R(ix + 310f, card2Y + 132f, 190f, 42f);
        setAddrChips.Clear();
        float availW = (x + w - 20f - 124f - 16f) - ix;
        float chipW = (availW - 3f * 8f) / 4f;
        for (int i = 0; i < 4; i++) setAddrChips.Add(R(ix + i * (chipW + 8f), card2Y + 44f, chipW, 44f));
        float verY = card2Y + card2H + 12f;
        setVerR = R(x, verY, w, 44f);
        if (testMode)
        {
            setTestCard = R(x, verY + 54f, w, 144f);
            setTestRefreshBtn = R(setTestCard.Right - 20f - 120f, setTestCard.Y + 14f, 120f, 34f);
            setTestCopyBtn = R(setTestRefreshBtn.X - 12f - 120f, setTestCard.Y + 14f, 120f, 34f);
        }
        else
        {
            setTestCard = RectangleF.Empty;
            setTestRefreshBtn = RectangleF.Empty;
            setTestCopyBtn = RectangleF.Empty;
        }
    }

    void ComputeDeviceLayout(float lw, float lh)
    {
        devPanelW = Math.Min(lw - 140f, 1000f);
        devPanelH = Math.Min(lh - 70f, 720f);
        devPanelX = (lw - devPanelW) / 2f;
        devPanelY = Math.Max(28f, (lh - devPanelH) / 2f);
        float reqTitleY = devPanelY + 96f;
        devReqVisible = Math.Min(Math.Max(devRequests.Count, 1), 3);
        devReqRowsTop = reqTitleY + 22f;
        float reqBottom = devReqRowsTop + devReqVisible * 78f;
        float devTitleY = reqBottom + 26f;
        devDevVisible = Math.Min(Math.Max(devDevices.Count, 1), 4);
        devDevRowsTop = devTitleY + 22f;
        devReqScroll = Math.Clamp(devReqScroll, 0, Math.Max(0, devRequests.Count - 3));
        devDevScroll = Math.Clamp(devDevScroll, 0, Math.Max(0, devDevices.Count - 4));
    }

    static GraphicsPath TrapPath(float cx, float y0, float y1)
    {
        var path = new GraphicsPath();
        path.AddPolygon(new[]
        {
            new PointF(cx - TrapHalfTop + TrapCut, y0), new PointF(cx + TrapHalfTop - TrapCut, y0),
            new PointF(cx + TrapHalfTop, y0 + TrapCut), new PointF(cx + TrapHalfBottom, y1 - TrapCut),
            new PointF(cx + TrapHalfBottom - TrapCut, y1), new PointF(cx - TrapHalfBottom + TrapCut, y1),
            new PointF(cx - TrapHalfBottom, y1 - TrapCut), new PointF(cx - TrapHalfTop, y0 + TrapCut),
        });
        return path;
    }

    RectangleF DevCloseRect() => R(devPanelX + devPanelW - 32f - 96f, devPanelY + 22f, 96f, 34f);
    RectangleF ReqRowRect(int i) => R(devPanelX + 32f, devReqRowsTop + i * 78f, devPanelW - 64f, 70f);
    RectangleF DevRowRect(int i) => R(devPanelX + 32f, devDevRowsTop + i * 66f, devPanelW - 64f, 58f);
    static RectangleF ReqToggleRect(RectangleF row) => R(row.X + 424f, row.Y + 16f, 140f, 38f);
    static RectangleF ReqRejectRect(RectangleF row) => R(row.Right - 218f, row.Y + 17f, 88f, 36f);
    static RectangleF ReqApproveRect(RectangleF row) => R(row.Right - 122f, row.Y + 17f, 100f, 36f);
    static RectangleF RevokeRect(RectangleF row) => R(row.Right - 126f, row.Y + 11f, 104f, 36f);
    static RectangleF RevokeConfirmRect(RectangleF row) => R(row.Right - 130f, row.Y + 11f, 108f, 36f);
    static RectangleF RevokeCancelRect(RectangleF row) => R(row.Right - 238f, row.Y + 11f, 92f, 36f);

    string HitDevices(PointF p)
    {
        if (!R(devPanelX, devPanelY, devPanelW, devPanelH).Contains(p)) return "ov-outside";
        if (DevCloseRect().Contains(p)) return "dev-close";
        if (devBusy) return "";
        for (int i = 0; i < devReqVisible; i++)
        {
            int idx = devReqScroll + i;
            if (idx >= devRequests.Count) continue;
            var row = ReqRowRect(i);
            if (!row.Contains(p)) continue;
            var r = devRequests[idx];
            if (ReqToggleRect(row).Contains(p)) return "dev-toggle:" + r.RequestId;
            if (ReqRejectRect(row).Contains(p)) return "dev-reject:" + r.RequestId;
            if (ReqApproveRect(row).Contains(p)) return "dev-approve:" + r.RequestId;
            return "";
        }
        for (int i = 0; i < devDevVisible; i++)
        {
            int idx = devDevScroll + i;
            if (idx >= devDevices.Count) continue;
            var row = DevRowRect(i);
            if (!row.Contains(p)) continue;
            var d = devDevices[idx];
            if (revokeConfirmId == d.Id)
            {
                if (RevokeCancelRect(row).Contains(p)) return "dev-revoke-cancel";
                if (RevokeConfirmRect(row).Contains(p)) return "dev-revoke-confirm:" + d.Id;
                return "";
            }
            if (RevokeRect(row).Contains(p)) return "dev-revoke:" + d.Id;
            return "";
        }
        return "";
    }

    bool StarBusyState => starDlActive || !string.IsNullOrEmpty(setBusyKey);
    bool StarCoreDisabled => StarBusyState || starCoreInstalled;
    bool StarAsrDisabled => StarBusyState || starAsrInstalled;
    bool StarAllDisabled => StarBusyState || (starCoreInstalled && starAsrInstalled);
    bool StarUninstallDisabled => StarBusyState || (!starCoreInstalled && !starAsrInstalled);

    string HitSettings(PointF p)
    {
        if (!setPanel.Contains(p)) return "ov-outside";
        if (setCloseX.Contains(p)) return "set-close";
        if (!StarCoreDisabled && setStarCoreBtn.Contains(p)) return "set-star-core";
        if (!StarAsrDisabled && setStarAsrBtn.Contains(p)) return "set-star-asr";
        if (!StarAllDisabled && setStarAllBtn.Contains(p)) return "set-star-all";
        if (!StarUninstallDisabled && setStarUninstallBtn.Contains(p)) return "set-star-uninstall";
        for (int i = 0; i < setAddrChips.Count; i++)
            if (setAddrChips[i].Contains(p)) return "set-addr:" + i;
        bool canQr = QrPayload.Length > 0;
        if (canQr && (setQrOpenBtn.Contains(p) || setQrPreview.Contains(p))) return "set-qr-open";
        if (canQr && setCopyLinkBtn.Contains(p)) return "set-copy-link";
        if (setFwBtn.Contains(p)) return "set-copy-fw";
        if (setVerR.Contains(p)) return "set-ver";
        if (testMode && setTestCard.Contains(p))
        {
            if (!starFetching && setTestRefreshBtn.Contains(p)) return "set-test-refresh";
            if (setTestCopyBtn.Contains(p)) return "set-test-copy";
        }
        return "";
    }

    string HitQr(PointF p)
    {
        if (!rQrPanel.Contains(p)) return "ov-outside";
        if (rQrCloseX.Contains(p)) return "qr-close";
        if (rQrToggle.Contains(p)) return "qr-toggle";
        if (rQrCopy.Contains(p)) return "qr-copy";
        if (rQrCloseBtn.Contains(p)) return "qr-close";
        return "";
    }

    string HitClose(PointF p)
    {
        if (!closePanel.Contains(p)) return "ov-outside";
        if (rCloseX.Contains(p)) return "close-x";
        if (rCloseExit.Contains(p)) return "close-exit";
        if (rCloseTray.Contains(p)) return "close-tray";
        if (rCloseRemember.Contains(p)) return "close-remember";
        return "";
    }

    string Hit(PointF p)
    {
        float k = ScaleK(out float lw, out float lh);
        ComputeLayout(lw, lh);
        if (overlay == "devices") return HitDevices(p);
        if (overlay == "settings") return HitSettings(p);
        if (overlay == "qr") return HitQr(p);
        if (overlay == "close") return HitClose(p);
        if (rUpdate.Contains(p)) return "update";
        if (rSettings.Contains(p)) return "settings";
        if (rQr.Contains(p)) return "qr";
        if (rAddr.Contains(p)) return string.IsNullOrEmpty(AddrUrl) ? "" : "addr";
        if (rLink.Contains(p)) return "device";
        using (var tp = TrapPath(lcx, btnY0, btnY1))
        {
            if (tp.IsVisible(p))
            {
                float t = Math.Clamp((p.Y - btnY0) / (btnY1 - btnY0), 0f, 1f);
                float half = TrapHalfTop + (TrapHalfBottom - TrapHalfTop) * t;
                float frac = Math.Clamp((p.X - (lcx - half)) / (2f * half), 0f, 1f);
                return frac < 1f / 3f ? "exit" : (frac < 2f / 3f ? "min" : "ask");
            }
        }
        float dx = p.X - lcx, dy = p.Y - lcy, rr = ringSize * 0.298f;
        if (dx * dx + dy * dy <= rr * rr && bridgeUp && !string.IsNullOrEmpty(code)) return "copy";
        return "";
    }

    // ------------------------------------------------------------------ painting helpers
    static RectangleF R(float x, float y, float w, float h) => new(x, y, w, h);
    static float Clamp01(float v) => v < 0 ? 0 : (v > 1 ? 1 : v);
    static float EaseOutCubic(float p) { p = Clamp01(p); float q = 1 - p; return 1 - q * q * q; }
    static float Smooth(float p) { p = Clamp01(p); return p * p * (3 - 2 * p); }
    static Color Mix(Color a, Color b, float k)
    {
        k = Clamp01(k);
        return Color.FromArgb(
            (int)Math.Clamp(a.R + (b.R - a.R) * k, 0, 255),
            (int)Math.Clamp(a.G + (b.G - a.G) * k, 0, 255),
            (int)Math.Clamp(a.B + (b.B - a.B) * k, 0, 255));
    }
    static Color Al(Color c, float a) => Color.FromArgb((int)Math.Clamp(Math.Round(255f * a), 0, 255), c.R, c.G, c.B);

    Font GetFont(string fam, float px, FontStyle st)
    {
        var key = (fam, px, st);
        if (!fonts.TryGetValue(key, out var f)) { f = new Font(fam, px, st, GraphicsUnit.Pixel); fonts[key] = f; }
        return f;
    }

    static GraphicsPath BevelPath(RectangleF r, float cut)
    {
        cut = Math.Min(cut, Math.Min(r.Width, r.Height) * 0.45f);
        var p = new GraphicsPath();
        p.AddPolygon(new[] {
            new PointF(r.X + cut, r.Y), new PointF(r.Right, r.Y),
            new PointF(r.Right, r.Bottom - cut), new PointF(r.Right - cut, r.Bottom),
            new PointF(r.X, r.Bottom), new PointF(r.X, r.Y + cut)
        });
        return p;
    }

    static GraphicsPath RoundPath(RectangleF r, float rad)
    {
        var path = new GraphicsPath();
        float d = Math.Min(rad * 2, Math.Min(r.Width, r.Height));
        path.AddArc(r.X, r.Y, d, d, 180, 90);
        path.AddArc(r.Right - d, r.Y, d, d, 270, 90);
        path.AddArc(r.Right - d, r.Bottom - d, d, d, 0, 90);
        path.AddArc(r.X, r.Bottom - d, d, d, 90, 90);
        path.CloseFigure();
        return path;
    }

    void Bevel(Graphics g, RectangleF r, float cut, Color? fill, Color? stroke, float sw)
    {
        using var path = BevelPath(r, cut);
        if (fill.HasValue) using (var b = new SolidBrush(fill.Value)) g.FillPath(b, path);
        if (stroke.HasValue) using (var p = new Pen(stroke.Value, sw) { LineJoin = LineJoin.Miter }) g.DrawPath(p, path);
    }

    void Str(Graphics g, string s, float x, float y, float px, Color col, FontStyle style = FontStyle.Bold,
        StringAlignment al = StringAlignment.Near, string fam = "Microsoft YaHei UI", float maxW = 0f)
    {
        if (string.IsNullOrEmpty(s)) return;
        if (maxW > 0f)
        {
            var f0 = GetFont(fam, px, style);
            float w0 = g.MeasureString(s, f0).Width;
            if (w0 > maxW) px = Math.Max(8f, px * maxW / w0);
        }
        var f = GetFont(fam, px, style);
        using var b = new SolidBrush(col);
        using var sf = new StringFormat { Alignment = al, LineAlignment = StringAlignment.Center, FormatFlags = StringFormatFlags.NoWrap };
        float bw = 3600f, bh = Math.Max(60f, px * 3f);
        float rx = al == StringAlignment.Center ? x - bw / 2f : (al == StringAlignment.Far ? x - bw : x);
        g.DrawString(s, f, b, new RectangleF(rx, y - bh / 2f, bw, bh), sf);
    }

    void StrShadow(Graphics g, string s, float x, float y, float px, Color col, Color glow, FontStyle style = FontStyle.Bold,
        StringAlignment al = StringAlignment.Center, string fam = "Microsoft YaHei UI")
    {
        Str(g, s, x + 1.5f, y + 1.5f, px, Al(glow, 0.35f), style, al, fam);
        Str(g, s, x, y, px, col, style, al, fam);
    }

    static void PenLine(Graphics g, Color c, float w, PointF a, PointF b)
    {
        using var p = new Pen(c, w) { StartCap = LineCap.Flat, EndCap = LineCap.Flat };
        g.DrawLine(p, a, b);
    }

    static void CircleLine(Graphics g, float cx, float cy, float r, Color c, float w)
    {
        if (r <= 0.2f) return;
        using var p = new Pen(c, w);
        g.DrawEllipse(p, cx - r, cy - r, r * 2, r * 2);
    }

    static void ArcLine(Graphics g, float cx, float cy, float r, float startDeg, float sweepDeg, Color c, float w)
    {
        if (!(sweepDeg > 0) || !(r > 0.2f)) return;
        using var p = new Pen(c, w) { StartCap = LineCap.Flat, EndCap = LineCap.Flat };
        g.DrawArc(p, cx - r, cy - r, r * 2, r * 2, startDeg, sweepDeg);
    }

    static void Dot(Graphics g, float x, float y, float r, Color c)
    {
        using var b = new SolidBrush(c);
        g.FillEllipse(b, x - r, y - r, r * 2, r * 2);
    }

    void EnsureBackground(float k, float lw, float lh, float cw, float ch)
    {
        if (bgCache != null && bgW == (int)cw && bgH == (int)ch && Math.Abs(bgThemeK - themeK) < 0.004f) return;
        bgCache?.Dispose();
        bgW = Math.Max(1, (int)cw); bgH = Math.Max(1, (int)ch); bgThemeK = themeK;
        bgCache = new Bitmap(bgW, bgH, PixelFormat.Format32bppPArgb);
        using var bg = Graphics.FromImage(bgCache);
        bg.SmoothingMode = SmoothingMode.AntiAlias;
        bg.ScaleTransform(k, k);
        // deep cockpit gradient
        using (var lg = new LinearGradientBrush(RectangleF.Inflate(new RectangleF(0, 0, lw, lh), 1, 1), C_BG0, C_BG1, 90f)) bg.FillRectangle(lg, 0, 0, lw, lh);
        // soft center glow
        using (var rg = new GraphicsPath())
        {
            float gr = Math.Max(lw, lh) * 0.55f;
            rg.AddEllipse(lcx - gr, lcy - gr, gr * 2, gr * 2);
            using var pgb = new PathGradientBrush(rg) {
                CenterColor = Al(C_MINT, 0.055f),
                SurroundColors = new[] { Al(C_MINT, 0f) },
                CenterPoint = new PointF(lcx, lcy)
            };
            bg.FillPath(pgb, rg);
        }
        // fine grid, identical to StarBox backdrop family
        using (var gp = new Pen(Al(C_LINE2, 0.10f), 1f))
        {
            for (float x = 0; x <= lw; x += 60f) bg.DrawLine(gp, x, 0, x, lh);
            for (float y = 0; y <= lh; y += 60f) bg.DrawLine(gp, 0, y, lw, y);
        }
        // sparse stars (deterministic)
        var rnd = new Random(1700);
        for (int i = 0; i < 46; i++)
        {
            float x = (float)rnd.NextDouble() * lw, y = (float)rnd.NextDouble() * lh;
            float rr = 0.7f + (float)rnd.NextDouble() * 1.3f;
            Dot(bg, x, y, rr, Al(C_CREAM, 0.06f + (float)rnd.NextDouble() * 0.10f));
        }
        // outer corner brackets (thin, cockpit frame)
        using var bp = new Pen(Al(C_LINE2, 0.50f), 1.6f);
        float m = 12f, len = 20f;
        bg.DrawLines(bp, new[] { new PointF(m, m + len), new PointF(m, m), new PointF(m + len, m) });
        bg.DrawLines(bp, new[] { new PointF(lw - m - len, m), new PointF(lw - m, m), new PointF(lw - m, m + len) });
        bg.DrawLines(bp, new[] { new PointF(m, lh - m - len), new PointF(m, lh - m), new PointF(m + len, lh - m) });
        bg.DrawLines(bp, new[] { new PointF(lw - m - len, lh - m), new PointF(lw - m, lh - m), new PointF(lw - m, lh - m - len) });
    }

    protected override void OnPaint(PaintEventArgs e)
    {
        var g = e.Graphics;
        g.SmoothingMode = SmoothingMode.AntiAlias;
        g.TextRenderingHint = TextRenderingHint.ClearTypeGridFit;
        g.InterpolationMode = InterpolationMode.HighQualityBilinear;
        g.PixelOffsetMode = PixelOffsetMode.HighQuality;
        float k = ScaleK(out float lw, out float lh);
        double t = Now;
        EnsureBackground(k, lw, lh, ClientSize.Width, Math.Max(1, ClientSize.Height - TitleH));
        if (bgCache != null) g.DrawImageUnscaled(bgCache, 0, TitleH);
        var st = g.Save();
        g.TranslateTransform(0, TitleH);
        g.ScaleTransform(k, k);
        ComputeLayout(lw, lh);
        DrawScene(g, lw, lh, t);
        g.Restore(st);
        g.ResetClip();
        DrawBridgeTitlebar(g);
    }

    void DrawScene(Graphics g, float lw, float lh, double t)
    {
        ComputeLayout(lw, lh);
        // 1) giant marquee on the horizontal centre line, behind the radar
        DrawGiantMarquee(g, lw, lh, t);
        // 2) StarBox emblem rings (halo + rings + 72 ticks + 4 alignment arcs), arrival scaled
        DrawRadar(g, lcx, lcy, ringSize, t);
        // 3) inner disc content: pairing code or status
        DrawCenterContent(g, ringSize, t);
        // 4) one horizontal bar: copy address / unchanged star bar / device access
        DrawTopBar(g, t);
        // 5) one beveled trapezoid split by hairlines: exit / minimize / ask
        DrawBottomTrapezoids(g, t);
        DrawUpdateEntry(g, t);
        DrawSettingsEntry(g, t);
        DrawQrEntry(g, t);
        // 6) offline reason bubble
        if (!bridgeUp) DrawReasonBubble(g, lw, lh, t);
        // subtle version footer
        string ver = string.IsNullOrEmpty(bridgeVer) ? RuntimeFiles.Version : bridgeVer;
        Str(g, "STARBRIDGE " + ver, lw / 2f, lh - 10f, 10f, Al(C_DIM2, 0.75f), FontStyle.Bold, StringAlignment.Center, "Arial Narrow");
        // 7) in-window overlays (devices, iOS QR, close choice) — no native dialogs, no browser jumps
        if (overlay != "")
        {
            using (var dim = new SolidBrush(Color.FromArgb(176, C_BG0))) g.FillRectangle(dim, 0, 0, lw, lh);
            if (overlay == "devices") DrawDevicesOverlay(g, t);
            else if (overlay == "settings") DrawSettingsOverlay(g, t);
            else if (overlay == "qr") DrawQrOverlay(g, t);
            else if (overlay == "close") DrawCloseOverlay(g, t);
        }
        DrawUpdateBubble(g, lw, lh, t);
    }

    (GraphicsPath path, float w, float h) GetMarqueePath(string word)
    {
        if (marqCache.TryGetValue(word, out var v)) return v;
        var path = new GraphicsPath();
        try
        {
            using var fam = new FontFamily("Arial Narrow");
            path.AddString(word, fam, (int)FontStyle.Bold, 100f, new PointF(0, 0), StringFormat.GenericTypographic);
        }
        catch
        {
            path.Dispose();
            path = new GraphicsPath();
            path.AddString(word, FontFamily.GenericSansSerif, (int)FontStyle.Bold, 100f, new PointF(0, 0), StringFormat.GenericTypographic);
        }
        var b = path.GetBounds();
        using (var m = new Matrix()) { m.Translate(-b.X, -b.Y); path.Transform(m); }
        var res = (path, b.Width, b.Height);
        marqCache[word] = res;
        return res;
    }

    void DrawGiantMarquee(Graphics g, float lw, float lh, double t)
    {
        // 参照 StarBox 等待页 / 断开页背景大字：只循环滚动一个粗体英文词（LINK / NONE），
        // 字体为星盒 cond 字体 Arial Narrow Bold；用字形轮廓定位，字形高度/上下边界精确可控。
        string word = bridgeUp ? "LINK" : "NONE";
        Color baseCol = bridgeUp ? C_LINK : C_NONE;
        var (path, gw, gh) = GetMarqueePath(word);
        if (!(gw > 0.1f) || !(gh > 0.1f)) return;
        float glyphH = lh * 0.555f;                 // 与参考手机截图背景大字（约占屏高 55%）一致
        float scale = glyphH / gh;
        float tw = gw * scale;
        float gap = glyphH * 0.86f;                 // 星盒原版字间距 size*0.62（size ≈ 1.4×字形高）
        float unit = tw + gap;
        // 微调为星盒 EXE 的节拍：0.020 W/s，呼吸 8.4s，透明度 10..26/255（不抢中心圈与配对码）。
        double speed = lw * 0.020;
        float off = (float)(((t * speed) % unit + unit) % unit);
        float breath = 0.5f + 0.5f * (float)Math.Sin(t / 8.4 * Math.PI * 2);
        using var b = new SolidBrush(Al(baseCol, (10f + 16f * breath) / 255f));
        // 背景大字与中心圈同轴同心于「不含顶栏区域」的水平中线：
        // 字形上边界 = lcy - glyphH/2，下边界 = lcy + glyphH/2，到中心圈距离相等。
        float topY = lcy - glyphH / 2f;
        for (float x = lcx - tw / 2f - unit + off; x < lw + tw; x += unit)
        {
            var st = g.Save();
            g.TranslateTransform(x, topY);
            g.ScaleTransform(scale, scale);
            g.FillPath(b, path);
            g.Restore(st);
        }
    }

    void DrawRadar(Graphics g, float cx, float cy, float size, double t)
    {
        // Mirrors cockpit.js drawEmblemRings()/drawBootSplash(): the emblem arrives with a
        // 0.945→1 scale + 0.48→1 alpha over 310 ms; during bridge startup the same four
        // 80° progress arcs fill over 1.8 s. The old sonar/sweep/orbit decoration is gone.
        bool boot = bridgeStarting && !bridgeUp;
        float arrival = boot ? 1f : EaseOutCubic(Clamp01((float)((t - radarSceneAt) / 0.31f)));
        float k = 0.945f + 0.055f * arrival;
        float a = 0.48f + 0.52f * arrival;
        var st = g.Save();
        if (Math.Abs(k - 1f) > 0.0001f)
        {
            g.TranslateTransform(cx, cy); g.ScaleTransform(k, k); g.TranslateTransform(-cx, -cy);
        }
        DrawEmblemRings(g, cx, cy, size, boot ? 0.76f : 1f, a);
        if (boot)
        {
            float p = Clamp01((float)((t - enterAt) / 1.8));
            for (int i = 0; i < 4; i++)
            {
                ArcLine(g, cx, cy, size * 0.525f, i * 90 - 40, 80, Al(C_LINE2, 0.48f * a), 3f);
                if (p > 0.001f) ArcLine(g, cx, cy, size * 0.525f, i * 90 - 40, 80 * p, Al(C_MINT, 0.95f * a), 3f);
            }
        }
        g.Restore(st);
    }

    void DrawEmblemRings(Graphics g, float cx, float cy, float size, float gain, float alpha)
    {
        // Geometry copied from cockpit.js (Android 17.0.0 emblem): halo r=0.62, outer rings
        // r=0.41/0.50, 72 ticks (12 major), and four fixed 26° arcs at r=0.455.
        const float beat = 0.26f;
        float halo = Clamp01((120f + 95f * beat) * gain / 255f) * alpha;
        float hr = size * 0.62f;
        using (var path = new GraphicsPath())
        {
            path.AddEllipse(cx - hr, cy - hr, hr * 2, hr * 2);
            using var pgb = new PathGradientBrush(path)
            {
                CenterColor = Al(C_MINT, 0.62f * halo),
                SurroundColors = new[] { Al(C_MINT, 0f) },
                CenterPoint = new PointF(cx, cy)
            };
            g.FillPath(pgb, path);
        }
        float outer = size * 0.50f;
        CircleLine(g, cx, cy, size * 0.41f, Al(C_MINT, 44f / 255f * gain * alpha), 1.1f);
        CircleLine(g, cx, cy, outer, Al(C_MINT, 72f / 255f * gain * alpha), 1.2f);
        for (int pass = 0; pass < 2; pass++)
        {
            bool major = pass == 0;
            using var path = new GraphicsPath();
            for (int i = 0; i < 72; i++)
            {
                if ((i % 6 == 0) != major) continue;
                double ang = i * Math.PI / 36.0;
                float r0 = outer - (major ? size * 0.030f : size * 0.012f);
                float ca = (float)Math.Cos(ang), sa = (float)Math.Sin(ang);
                path.AddLine(cx + ca * r0, cy + sa * r0, cx + ca * outer, cy + sa * outer);
            }
            using var p = new Pen(Al(C_MINT, (major ? 120f : 60f) / 255f * gain * alpha), major ? 1.6f : 1f);
            g.DrawPath(p, path);
        }
        for (int i = 0; i < 4; i++)
            ArcLine(g, cx, cy, size * 0.455f, i * 90 - 13, 26, Al(C_MINT, 0.64f * gain * alpha), 2.4f);
    }

    void DrawCenterContent(Graphics g, float size, double t)
    {
        float dr = size * 0.298f;
        // Inner content plate masks the marquee so the code / status stays perfectly legible.
        // The outer ring geometry above still follows the StarBox emblem exactly.
        var disc = new RectangleF(lcx - dr, lcy - dr, dr * 2, dr * 2);
        using (var lg = new LinearGradientBrush(RectangleF.Inflate(disc, 1f, 1f), Al(C_BG1, 0.96f), Al(C_BG0, 0.985f), 90f))
            g.FillEllipse(lg, disc);
        using (var b2 = new SolidBrush(Al(C_PANEL, 0.34f))) g.FillEllipse(b2, lcx - dr * 0.84f, lcy - dr * 0.84f, dr * 1.68f, dr * 1.68f);
        CircleLine(g, lcx, lcy, dr, Al(C_MINT, 0.55f), 1.6f);
        if (!bridgeUp)
        {
            if (bridgeStarting)
            {
                Str(g, "正在启动星桥", lcx, lcy - dr * 0.42f, 15f, Al(C_MINT, 0.96f), FontStyle.Bold, StringAlignment.Center);
                StrShadow(g, "STARTING", lcx, lcy + 4f, size * 0.165f, C_MINT, C_MINT, FontStyle.Bold, StringAlignment.Center, "Arial Narrow");
                Str(g, "STARBRIDGE BOOT", lcx, lcy + dr * 0.58f, 11.5f, Al(C_DIM, 0.88f), FontStyle.Bold, StringAlignment.Center, "Arial Narrow");
            }
            else
            {
                Str(g, "星桥未连接", lcx, lcy - dr * 0.42f, 15f, Al(C_RED, 0.96f), FontStyle.Bold, StringAlignment.Center);
                StrShadow(g, "ERROR", lcx, lcy + 4f, size * 0.185f, C_RED, C_RED, FontStyle.Bold, StringAlignment.Center, "Arial Narrow");
                Str(g, "STARBRIDGE OFFLINE", lcx, lcy + dr * 0.58f, 11.5f, Al(C_DIM, 0.85f), FontStyle.Bold, StringAlignment.Center, "Arial Narrow");
            }
            return;
        }
        Str(g, "配对码  PAIRING CODE", lcx, lcy - dr * 0.42f, 14.5f, Al(C_MINT, 0.96f), FontStyle.Bold, StringAlignment.Center);
        if (string.IsNullOrEmpty(code))
        {
            Str(g, "------", lcx, lcy + 4f, size * 0.15f, Al(C_DIM, 0.75f), FontStyle.Bold, StringAlignment.Center, "Arial Narrow");
            Str(g, "正在读取配对码…", lcx, lcy + dr * 0.58f, 12.5f, Al(C_DIM, 0.9f), FontStyle.Regular, StringAlignment.Center);
            return;
        }
        float pulse = 0.5f + 0.5f * (float)Math.Sin(t * 2.4);
        float codeSize = size * 0.165f;
        Str(g, code, lcx + 2f, lcy + 6f, codeSize, Al(C_MINT, 0.26f), FontStyle.Bold, StringAlignment.Center, "Arial Narrow");
        Str(g, code, lcx, lcy + 4f, codeSize, Mix(C_CREAM, C_MINT, 0.22f + 0.14f * pulse), FontStyle.Bold, StringAlignment.Center, "Arial Narrow");
        if (copiedKey == "code")
            Str(g, "已复制 ✓", lcx, lcy + dr * 0.58f, 13f, C_MINT, FontStyle.Bold, StringAlignment.Center);
        else if (pendingCount > 0)
            Str(g, $"{pendingCount} 台待同意 · 点顶栏「设备授权」", lcx, lcy + dr * 0.58f, 12f, Al(C_MINT, 0.92f), FontStyle.Regular, StringAlignment.Center, "Microsoft YaHei UI", dr * 1.36f);
        else
            Str(g, "点击复制配对码 · Ctrl+C", lcx, lcy + dr * 0.58f, 12f, Al(C_DIM, 0.9f), FontStyle.Regular, StringAlignment.Center, "Microsoft YaHei UI", dr * 1.36f);
    }

    void DrawTopBar(Graphics g, double t)
    {
        // 17.0.6：与 EXE 星盒 drawTopBand 同一视觉语言——一条平直顶栏带。
        // 不再画大圆角外框/卡片：带内透明，仅用底部一条贯穿指示线（x 内缩 8，位于顶栏下沿 +4）
        // 与左右两条细竖分隔线（操作区右沿 +3 / 左沿 -3，上下内缩 20）界定；
        // 「复制网络地址 / 设备授权」是带内的平铺操作区，只在悬停/按下时以 bevel(12) 高亮。
        // 中间星动栏最后绘制：高 topH+8 的居中圆角凸起，下沿盖住指示线，不割裂、不穿线。
        float lineY = rAddr.Bottom + 4f;
        PenLine(g, Al(C_LINE2, 0.52f), 1.2f, new PointF(rAddr.X + 8f, lineY), new PointF(rLink.Right - 8f, lineY));
        PenLine(g, Al(C_LINE2, 0.55f), 1f, new PointF(rAddr.Right + 3f, rAddr.Y + 20f), new PointF(rAddr.Right + 3f, rAddr.Bottom - 20f));
        PenLine(g, Al(C_LINE2, 0.55f), 1f, new PointF(rLink.X - 3f, rLink.Y + 20f), new PointF(rLink.X - 3f, rLink.Bottom - 20f));
        DrawTopZone(g, rAddr, "addr", true, t);
        DrawTopZone(g, rLink, "device", false, t);
        DrawStarBar(g, rStar, t);
    }

    void DrawTopZone(Graphics g, RectangleF r, string key, bool isAddress, double t)
    {
        bool disabled = isAddress && string.IsNullOrEmpty(AddrUrl);
        bool isHot = hot == key && !disabled, isPress = pressed == key && !disabled;
        bool copied = isAddress && copiedKey == "addr";
        // EXE 顶栏键反馈：整区 bevel(12) 平铺高亮。悬停 0.18；按下瞬间 185ms 亮闪衰减、同时 78ms 升到 0.78；
        // 松开后 182ms 回落（对齐 EXE headerTouchWeb 的闪光/过渡节奏），不再有常驻的独立卡片底。
        float hi = 0f;
        if (!disabled)
        {
            if (isHot) hi = 0.18f;
            if (isPress)
            {
                float age = (float)(Now - pressAt);
                hi = Math.Max(hi, 0.78f * Clamp01(age / 0.078f));
                hi = Math.Max(hi, 0.78f * (1f - EaseOutCubic(age / 0.185f)));
            }
            else if (releaseKey == key)
            {
                float age = (float)(Now - releaseAt);
                if (age >= 0f && age < 0.185f) hi = Math.Max(hi, 0.78f * (1f - EaseOutCubic(age / 0.185f)));
                if (age >= 0f && age < 0.182f) hi = Math.Max(hi, 0.78f * (1f - Clamp01(age / 0.182f)));
            }
        }
        if (hi > 0.002f)
        {
            using var zone = BevelPath(r, 12f);
            using var hb = new SolidBrush(Al(C_PANEL2, hi));
            g.FillPath(hb, zone);
        }
        using (var b = new SolidBrush(Al(disabled ? C_DIM2 : C_MINT, disabled ? 0.45f : (isHot ? 1f : 0.82f))))
            g.FillRectangle(b, r.X + 12, r.Y + 20, 4.5f, r.Height - 40);
        if (isAddress)
        {
            DrawCopyGlyph(g, r.X + 28, r.Y + 28, 26f, Al(disabled ? C_DIM2 : (isHot || copied ? C_MINT : C_SKY), disabled ? 0.5f : 0.95f));
            Str(g, "复制网络地址", r.X + 66, r.Y + 37, 23f, Al(disabled ? C_DIM : C_CREAM, disabled ? 0.72f : 1f), FontStyle.Bold, StringAlignment.Near, "Microsoft YaHei UI", r.Width - 150f);
            Str(g, "COPY NETWORK ADDRESS", r.X + 67, r.Y + 65, 11f, Al(disabled ? C_DIM2 : C_DIM, 0.9f), FontStyle.Bold, StringAlignment.Near, "Arial Narrow");
            string right = copied ? "已复制 ✓" : (disabled ? "不可用" : "点击复制");
            Str(g, right, r.Right - 18, r.Y + 47, 12.5f, copied ? C_MINT : Al(C_DIM, isHot ? 0.98f : 0.68f), FontStyle.Bold, StringAlignment.Far);
        }
        else
        {
            Color dcol = pendingCount > 0 ? Mix(C_MINT, C_ORANGE, 0.55f) : (isHot ? C_MINT : C_SKY);
            DrawDeviceGlyph(g, r.X + 28, r.Y + 28, 26f, Al(dcol, 0.95f));
            Str(g, "设备授权", r.X + 66, r.Y + 37, 23f, C_CREAM, FontStyle.Bold, StringAlignment.Near, "Microsoft YaHei UI", r.Width - 170f);
            Str(g, "DEVICE ACCESS", r.X + 67, r.Y + 65, 11f, Al(C_DIM, 0.9f), FontStyle.Bold, StringAlignment.Near, "Arial Narrow");
            string right = pendingCount > 0 ? pendingCount + " 待同意" : "点击打开";
            Str(g, right, r.Right - 18, r.Y + 47, 12.5f, pendingCount > 0 ? Mix(C_MINT, C_ORANGE, 0.55f) : Al(C_DIM, isHot ? 0.98f : 0.68f), FontStyle.Bold, StringAlignment.Far, "Microsoft YaHei UI");
            if (pendingCount > 0)
            {
                float bp = 0.5f + 0.5f * (float)Math.Sin(t * 3.4);
                Dot(g, r.Right - 23, r.Y + 23, 3.4f, Al(C_ORANGE, 0.55f + 0.45f * bp));
            }
        }
    }

    void DrawDeviceGlyph(Graphics g, float x, float y, float s, Color col)
    {
        using var p = new Pen(col, 2f) { LineJoin = LineJoin.Round };
        using (var card = RoundPath(R(x + s * 0.08f, y + s * 0.10f, s * 0.84f, s * 0.74f), s * 0.14f)) g.DrawPath(p, card);
        Dot(g, x + s * 0.33f, y + s * 0.38f, s * 0.09f, col);
        using var l = new Pen(col, 1.8f) { StartCap = LineCap.Round, EndCap = LineCap.Round };
        g.DrawLine(l, x + s * 0.53f, y + s * 0.34f, x + s * 0.76f, y + s * 0.34f);
        g.DrawLine(l, x + s * 0.53f, y + s * 0.50f, x + s * 0.76f, y + s * 0.50f);
        g.DrawLine(l, x + s * 0.25f, y + s * 0.64f, x + s * 0.43f, y + s * 0.64f);
    }

    void DrawCopyGlyph(Graphics g, float x, float y, float s, Color col)
    {
        using var p = new Pen(col, 2f) { LineJoin = LineJoin.Miter };
        float w = s * 0.62f, h = s * 0.72f;
        g.DrawRectangle(p, x + s * 0.34f, y, w, h);
        g.DrawLines(p, new[] {
            new PointF(x + s * 0.24f, y + s * 0.18f), new PointF(x, y + s * 0.18f), new PointF(x, y + s * 0.90f),
            new PointF(x + s * 0.56f, y + s * 0.90f), new PointF(x + s * 0.56f, y + s * 0.82f)
        });
        g.DrawRectangle(p, x + s * 0.20f, y + s * 0.40f, w, h * 0.60f);
    }

    void DrawStarBar(Graphics g, RectangleF r, double t)
    {
        // 已连接：整条星动栏绿色荧光 + 绿色高亮边框；未连接：红色荧光 + 红色高亮边框。
        // themeK 在 0(连接/青绿) 与 1(未连接/橙色) 间平滑变化，星动栏同步丝滑由绿转红。
        // 17.0.6：几何对齐 EXE 星动栏（rr 圆角 16、高 topH+8、外层同款荧光）；填充 0.98 近似实心，
        // 让顶栏底部指示线完全被星动栏盖住，默认态与顶栏下限以圆角过渡融为一体（不割裂、不穿线）。
        // 星动栏内容（左侧竖条/标签/状态/英文）仍按顶栏 92 高度排版，坐标全部不动，新增 8px 只用于下沿凸起。
        float redK = Math.Clamp(themeK, 0f, 1f);
        if (!bridgeUp) redK = Math.Max(redK, 0.35f);
        Color starCol = Mix(C_GLOW, C_RED_GLOW, redK);
        float pulse = 0.5f + 0.5f * (float)Math.Sin(t * 2.6);
        float glowA = 0.82f + 0.18f * pulse;
        using (var path = RoundPath(r, 16f))
        {
            using (var fill = new SolidBrush(Al(Mix(C_PANEL, starCol, 0.17f), 0.98f))) g.FillPath(fill, path);
            // 外层柔和荧光（由宽到窄叠加）
            using (var p1 = new Pen(Al(starCol, 0.055f * glowA), 22f) { LineJoin = LineJoin.Round }) g.DrawPath(p1, path);
            using (var p2 = new Pen(Al(starCol, 0.13f * glowA), 12f) { LineJoin = LineJoin.Round }) g.DrawPath(p2, path);
            using (var p3 = new Pen(Al(starCol, 0.28f * glowA), 5.5f) { LineJoin = LineJoin.Round }) g.DrawPath(p3, path);
            using (var p4 = new Pen(Al(starCol, 0.98f), 2.4f) { LineJoin = LineJoin.Round }) g.DrawPath(p4, path);
            // 内侧高光细线
            var inner = new RectangleF(r.X + 4f, r.Y + 4f, r.Width - 8f, r.Height - 8f);
            using var ipath = RoundPath(inner, 12f);
            using var p5 = new Pen(Al(starCol, 0.24f), 1f);
            g.DrawPath(p5, ipath);
        }
        // 左侧竖条保持原 56 高（r.Height-44），与顶部标签/主状态/英文一起按顶栏 92 高度排版。
        using (var b = new SolidBrush(Al(starCol, 0.92f))) g.FillRectangle(b, r.X + 12, r.Y + 18, 4.5f, r.Height - 44f);
        Color labelCol = Mix(C_MINT, starCol, 0.55f);
        Str(g, "语音播报  VOICE LINK", r.X + 30, r.Y + 19, 12f, Al(Mix(C_CREAM, labelCol, 0.65f), 0.95f), FontStyle.Bold, StringAlignment.Near, "Microsoft YaHei UI");
        Str(g, "STARBOX", r.Right - 18, r.Y + 19, 11f, Al(C_DIM, 0.78f), FontStyle.Bold, StringAlignment.Far, "Arial Narrow");
        float dotPulse = 0.55f + 0.45f * (float)Math.Sin(t * 3.2);
        float voiceFade = Clamp01((float)((Now - voiceChgAt) / 0.2));
        Color vc = voiceCol;
        if (voiceReady || !bridgeUp) vc = starCol;
        Dot(g, r.X + 26, r.Y + 48, 5.2f, Al(starCol, 0.60f + 0.40f * dotPulse));
        CircleLine(g, r.X + 26, r.Y + 48, 8.5f + 2.5f * dotPulse, Al(starCol, 0.25f + 0.2f * (1 - dotPulse)), 1.4f);
        float vsPx = 26f;
        var f0 = GetFont("Microsoft YaHei UI", vsPx, FontStyle.Bold);
        float vsW = g.MeasureString(voiceDisp, f0).Width;
        float vsMax = r.Width - 78f;
        if (vsW > vsMax) vsPx = Math.Max(15f, vsPx * vsMax / vsW);
        float mainY = r.Y + 47f;
        // 主状态行上移；下方补齐与左右组件同规范的小号英文标注
        Str(g, voiceDisp, r.X + r.Width / 2f + 8f + 1.5f, mainY + 1.5f, vsPx, Al(vc, 0.30f), FontStyle.Bold, StringAlignment.Center, "Microsoft YaHei UI");
        Str(g, voiceDisp, r.X + r.Width / 2f + 8f, mainY, vsPx, Al(vc, 0.55f + 0.45f * voiceFade), FontStyle.Bold, StringAlignment.Center, "Microsoft YaHei UI");
        Str(g, voiceSubEn, r.X + r.Width / 2f + 8f, r.Y + 72f, 11f, Al(starCol, 0.90f), FontStyle.Bold, StringAlignment.Center, "Arial Narrow");
    }


    GraphicsState PressTransform(Graphics g, RectangleF r, string key, bool isPress, float pressScale, float lift)
    {
        var st = g.Save();
        float pressK = isPress ? Clamp01((float)((Now - pressAt) / 0.09)) : 0f;
        float reb = (!isPress && releaseKey == key) ? Clamp01(1f - (float)((Now - releaseAt) / 0.09)) : 0f;
        float scale = 1f - pressScale * (isPress ? pressK : reb);
        if (scale < 0.999f || isPress)
        {
            float cx = r.X + r.Width / 2f, cy = r.Y + r.Height / 2f;
            g.TranslateTransform(cx, cy + (isPress ? 1.5f * pressK : 0f));
            g.ScaleTransform(scale, scale);
            g.TranslateTransform(-cx, -cy);
        }
        return st;
    }

    void DrawStarButton(Graphics g, RectangleF r, string label, bool primary, string key, bool disabled, double t)
    {
        bool isHot = hot == key && !disabled, isPress = pressed == key && !disabled;
        var st = PressTransform(g, r, key, isPress, 0.03f, 2f);
        Color fill, stroke; float sw;
        if (primary)
        {
            fill = Al(isPress ? C_PANEL2 : (isHot ? Mix(C_PANEL2, C_MINT, 0.16f) : Mix(C_PANEL, C_PANEL2, 0.55f)), disabled ? 0.45f : 0.94f);
            stroke = Al(disabled ? C_DIM2 : C_MINT, disabled ? 0.45f : (isHot ? 1f : 0.86f));
            sw = isHot ? 2.8f : 2.2f;
        }
        else
        {
            fill = Al(isPress ? C_PANEL2 : (isHot ? Mix(C_PANEL, C_PANEL2, 0.75f) : C_PANEL), 0.88f);
            stroke = Al(isHot ? C_MINT : C_LINE2, isHot ? 0.95f : 0.68f);
            sw = isHot ? 2.2f : 1.6f;
        }
        Bevel(g, r, 14f, fill, stroke, sw);
        Color tc = disabled ? Al(C_DIM, 0.55f) : (primary ? C_CREAM : C_CREAM);
        Str(g, label, r.X + r.Width / 2f, r.Y + r.Height / 2f, 26f, tc, FontStyle.Bold, StringAlignment.Center, "Microsoft YaHei UI", r.Width - 36f);
        g.Restore(st);
    }

    void DrawBottomTrapezoids(Graphics g, double t)
    {
        // One top-bar-family beveled trapezoid split into three zones by hairlines.
        var bounds = R(lcx - TrapHalfBottom, btnY0, TrapHalfBottom * 2f, btnY1 - btnY0);
        var st = g.Save();
        if (pressed is "exit" or "min" or "ask")
        {
            float midY = (btnY0 + btnY1) / 2f, s = 0.988f;
            g.TranslateTransform(lcx, midY); g.ScaleTransform(s, s); g.TranslateTransform(-lcx, -midY);
        }
        using var outer = TrapPath(lcx, btnY0, btnY1);
        using (var baseFill = new LinearGradientBrush(RectangleF.Inflate(bounds, 1f, 1f), Al(Mix(C_PANEL, C_PANEL2, 0.45f), 0.95f), Al(Mix(C_PANEL, C_BG0, 0.18f), 0.95f), 90f))
            g.FillPath(baseFill, outer);
        string[] keys = { "exit", "min", "ask" };
        string[] labels = { "退出", "最小化", "每次询问" };
        for (int i = 0; i < 3; i++)
        {
            string key = keys[i];
            bool active = closeMode == (key == "min" ? "tray" : key);
            bool hov = hot == key;
            Color fill = key == "exit"
                ? (active ? Mix(C_PANEL2, C_RED, hov ? 0.36f : 0.28f) : (hov ? Mix(C_PANEL2, C_RED, 0.20f) : Mix(C_PANEL2, C_PANEL, 0.45f)))
                : (active ? Mix(C_PANEL2, C_MINT, hov ? 0.32f : 0.24f) : (hov ? Mix(C_PANEL2, C_MINT, 0.13f) : Mix(C_PANEL2, C_PANEL, 0.35f)));
            using (var sp = TrapSectionPath(i))
            using (var lg = new LinearGradientBrush(bounds, Al(Mix(fill, C_CREAM, 0.06f), 0.93f), Al(Mix(fill, C_BG0, 0.20f), 0.93f), 90f))
                g.FillPath(lg, sp);
        }
        // Hairline separators mark the three clickable zones without breaking the single trapezoid.
        float topL = lcx - TrapHalfTop, topR = lcx + TrapHalfTop, botL = lcx - TrapHalfBottom, botR = lcx + TrapHalfBottom;
        float slt = topL + (topR - topL) / 3f, smt = topL + 2f * (topR - topL) / 3f;
        float slb = botL + (botR - botL) / 3f, smb = botL + 2f * (botR - botL) / 3f;
        PenLine(g, Al(C_LINE2, 0.62f), 1.2f, new PointF(slt, btnY0), new PointF(slb, btnY1));
        PenLine(g, Al(C_LINE2, 0.62f), 1.2f, new PointF(smt, btnY0), new PointF(smb, btnY1));
        using (var pen = new Pen(Al(C_LINE2, 0.78f), 1.6f) { LineJoin = LineJoin.Miter }) g.DrawPath(pen, outer);
        float midY2 = btnY0 + (btnY1 - btnY0) * 0.44f;
        float halfAtMid = TrapHalfTop + (TrapHalfBottom - TrapHalfTop) * 0.44f;
        for (int i = 0; i < 3; i++)
        {
            string key = keys[i];
            bool active = closeMode == (key == "min" ? "tray" : key);
            bool hov = hot == key;
            float secCx = lcx - halfAtMid + 2f * halfAtMid * (i + 0.5f) / 3f;
            float secW = 2f * halfAtMid / 3f - 26f;
            Color tc = active || hov ? Mix(C_CREAM, key == "exit" ? C_RED : C_MINT, 0.14f) : C_CREAM;
            Str(g, labels[i], secCx, midY2, i == 2 ? 21f : 22f, tc, FontStyle.Bold, StringAlignment.Center, "Microsoft YaHei UI", secW);
            string sub = key == "ask" ? (active ? "ASK · ON" : "ASK · OFF") : (key == "exit" ? "EXIT" : "MINIMIZE");
            Str(g, sub, secCx, btnY0 + (btnY1 - btnY0) * 0.77f, 9.5f, Al(active ? (key == "exit" ? Mix(C_RED, C_CREAM, 0.25f) : C_MINT) : C_DIM, 0.92f), FontStyle.Bold, StringAlignment.Center, "Arial Narrow", secW);
            if (active)
            {
                using var ab = new SolidBrush(Al(key == "exit" ? Mix(C_RED, C_CREAM, 0.15f) : C_MINT, 0.95f));
                g.FillRectangle(ab, secCx - 22f, btnY1 - 10f, 44f, 3f);
            }
        }
        g.Restore(st);

        // Bigger, high-contrast, generously sized "关闭界面时" label above the middle zone.
        float lx = lcx, lBottom = btnY0 - 10f, lH = 42f, lTop = lBottom - lH;
        using var lp = new GraphicsPath();
        lp.AddPolygon(new[]
        {
            new PointF(lx - 88f, lTop), new PointF(lx + 88f, lTop), new PointF(lx + 104f, lBottom), new PointF(lx - 104f, lBottom)
        });
        using (var lg = new LinearGradientBrush(R(lx - 104f, lTop, 208f, lH), Al(Mix(C_PANEL, C_CREAM, 0.10f), 0.97f), Al(Mix(C_PANEL2, C_BG0, 0.10f), 0.97f), 90f))
            g.FillPath(lg, lp);
        using (var lpen = new Pen(Al(C_MINT, 0.72f), 1.5f) { LineJoin = LineJoin.Miter }) g.DrawPath(lpen, lp);
        using (var accent = new SolidBrush(Al(C_MINT, 0.88f))) g.FillRectangle(accent, lx - 48f, lTop + 7f, 96f, 2.5f);
        Str(g, "关闭界面时", lx, (lTop + lBottom) / 2f + 1.5f, 18f, Al(C_CREAM, 1f), FontStyle.Bold, StringAlignment.Center, "Microsoft YaHei UI", 184f);
    }

    GraphicsPath TrapSectionPath(int index)
    {
        float topL = lcx - TrapHalfTop, topR = lcx + TrapHalfTop, botL = lcx - TrapHalfBottom, botR = lcx + TrapHalfBottom;
        float slt = topL + (topR - topL) / 3f, smt = topL + 2f * (topR - topL) / 3f;
        float slb = botL + (botR - botL) / 3f, smb = botL + 2f * (botR - botL) / 3f;
        var p = new GraphicsPath();
        if (index == 0)
            p.AddPolygon(new[]
            {
                new PointF(topL + TrapCut, btnY0), new PointF(slt, btnY0), new PointF(slb, btnY1),
                new PointF(botL + TrapCut, btnY1), new PointF(botL, btnY1 - TrapCut), new PointF(topL, btnY0 + TrapCut)
            });
        else if (index == 1)
            p.AddPolygon(new[] { new PointF(slt, btnY0), new PointF(smt, btnY0), new PointF(smb, btnY1), new PointF(slb, btnY1) });
        else
            p.AddPolygon(new[]
            {
                new PointF(smt, btnY0), new PointF(topR - TrapCut, btnY0), new PointF(topR, btnY0 + TrapCut),
                new PointF(botR, btnY1 - TrapCut), new PointF(botR - TrapCut, btnY1), new PointF(smb, btnY1)
            });
        return p;
    }

    // ------------------------------------------------------------------ in-window overlays
    Color OverlayTone(int kind) => kind == 2 ? C_RED : (kind == 1 ? Mix(C_MINT, C_ORANGE, 0.55f) : C_MINT);

    void DrawOverlayFrame(Graphics g, RectangleF r)
    {
        using (var path = BevelPath(r, 20f))
        {
            using (var lg = new LinearGradientBrush(RectangleF.Inflate(r, 1f, 1f), Al(Mix(C_BG1, C_PANEL, 0.42f), 0.985f), Al(Mix(C_BG0, C_PANEL, 0.18f), 0.985f), 90f))
                g.FillPath(lg, path);
            using (var p = new Pen(Al(C_LINE2, 0.82f), 1.6f) { LineJoin = LineJoin.Miter }) g.DrawPath(p, path);
            using var inner = BevelPath(RectangleF.Inflate(r, -5f, -5f), 15f);
            using var ip = new Pen(Al(C_MINT, 0.10f), 1f);
            g.DrawPath(ip, inner);
        }
        PenLine(g, Al(C_LINE2, 0.42f), 1f, new PointF(r.X + 32f, r.Y + 82f), new PointF(r.Right - 32f, r.Y + 82f));
    }

    void OverlayCloseX(Graphics g, RectangleF r, string key)
    {
        bool isHot = hot == key, isPress = pressed == key;
        var st = PressTransform(g, r, key, isPress, 0.05f, 0f);
        if (isHot || isPress)
        {
            using var hp = RoundPath(RectangleF.Inflate(r, 2f, 2f), 9f);
            using var hb = new SolidBrush(Al(C_RED, isPress ? 0.35f : 0.22f));
            g.FillPath(hb, hp);
        }
        using var pen = new Pen(Al(isHot ? Color.White : C_CREAM, isHot ? 1f : 0.84f), 1.8f) { StartCap = LineCap.Round, EndCap = LineCap.Round };
        float cx = r.X + r.Width / 2f, cy = r.Y + r.Height / 2f, d = 6.2f;
        g.DrawLine(pen, cx - d, cy - d, cx + d, cy + d);
        g.DrawLine(pen, cx + d, cy - d, cx - d, cy + d);
        g.Restore(st);
    }

    void OverlayButton(Graphics g, RectangleF r, string label, string key, bool primary = false, int kind = 0, bool disabled = false)
    {
        bool isHot = hot == key && !disabled, isPress = pressed == key && !disabled;
        var st = PressTransform(g, r, key, isPress, 0.025f, 1f);
        Color accent = OverlayTone(kind);
        Color fill1, fill2, stroke;
        if (disabled) { fill1 = Mix(C_PANEL, C_BG0, 0.25f); fill2 = fill1; stroke = C_DIM2; }
        else if (primary) { fill1 = Mix(C_PANEL2, accent, isPress ? 0.42f : 0.32f); fill2 = Mix(C_PANEL, accent, isPress ? 0.28f : 0.18f); stroke = accent; }
        else { fill1 = Mix(C_PANEL2, C_PANEL, 0.35f); fill2 = Mix(C_PANEL, C_BG0, 0.18f); stroke = isHot ? accent : Mix(C_LINE2, C_CREAM, 0.08f); }
        using var path = BevelPath(r, 10f);
        using (var lg = new LinearGradientBrush(RectangleF.Inflate(r, 1f, 1f), Al(fill1, disabled ? 0.55f : 0.96f), Al(fill2, disabled ? 0.55f : 0.96f), 90f))
            g.FillPath(lg, path);
        using (var pen = new Pen(Al(stroke, disabled ? 0.45f : (isHot || primary ? 0.98f : 0.78f)), isHot || primary ? 1.9f : 1.4f) { LineJoin = LineJoin.Miter })
            g.DrawPath(pen, path);
        Str(g, label, r.X + r.Width / 2f, r.Y + r.Height / 2f, 17f, Al(disabled ? C_DIM : C_CREAM, disabled ? 0.65f : 0.98f), FontStyle.Bold, StringAlignment.Center, "Microsoft YaHei UI", r.Width - 22f);
        g.Restore(st);
    }

    void OverlayCheck(Graphics g, RectangleF box, bool on, string key, Color? accent = null)
    {
        Color ac = accent ?? C_MINT;
        bool isHot = hot == key;
        using var path = RoundPath(box, 5f);
        using (var fill = new SolidBrush(on ? Al(ac, 0.94f) : Al(C_BG0, 0.7f))) g.FillPath(fill, path);
        using (var pen = new Pen(Al(isHot ? C_MINT : C_LINE2, on ? 0.95f : 0.78f), 1.6f)) g.DrawPath(pen, path);
        if (on)
        {
            using var ck = new Pen(Color.FromArgb(8, 22, 30), 2.2f) { StartCap = LineCap.Round, EndCap = LineCap.Round };
            g.DrawLines(ck, new[]
            {
                new PointF(box.X + box.Width * 0.22f, box.Y + box.Height * 0.52f),
                new PointF(box.X + box.Width * 0.43f, box.Y + box.Height * 0.72f),
                new PointF(box.X + box.Width * 0.79f, box.Y + box.Height * 0.28f)
            });
        }
    }

    void DrawCountPill(Graphics g, float x, float centerY, int count, Color accent)
    {
        var r = R(x, centerY - 12f, 36f, 24f);
        using (var path = RoundPath(r, 7f))
        {
            using var b = new SolidBrush(Al(Mix(C_PANEL2, C_BG0, 0.2f), 0.95f));
            g.FillPath(b, path);
            using var p = new Pen(Al(accent, 0.65f), 1.2f);
            g.DrawPath(p, path);
        }
        Str(g, count.ToString(), x + 18f, centerY, 13f, accent, FontStyle.Bold, StringAlignment.Center, "Consolas");
    }

    void DrawScrollbar(Graphics g, float x, float top, float height, int scroll, int total, int visible)
    {
        if (total <= visible || visible <= 0) return;
        using (var tb = new SolidBrush(Al(C_LINE2, 0.22f)))
        using (var tr = RoundPath(R(x, top, 4f, height), 2f)) g.FillPath(tb, tr);
        float th = Math.Max(26f, height * visible / total);
        float ty = top + (height - th) * scroll / Math.Max(1, total - visible);
        using var thumb = new SolidBrush(Al(C_MINT, 0.62f));
        using var trp = RoundPath(R(x, ty, 4f, th), 2f);
        g.FillPath(thumb, trp);
    }

    static string TimeText(long ms, bool date = false)
    {
        if (ms <= 0) return "--:--";
        try
        {
            var t = DateTimeOffset.FromUnixTimeMilliseconds(ms).ToLocalTime();
            return date ? t.ToString("MM-dd HH:mm") : t.ToString("HH:mm");
        }
        catch { return "--:--"; }
    }

    void DrawReqRow(Graphics g, RectangleF row, DevRequest r)
    {
        Bevel(g, row, 10f, Al(Mix(C_PANEL, C_BG1, 0.32f), 0.88f), Al(C_LINE2, 0.38f), 1.2f);
        Str(g, string.IsNullOrEmpty(r.Name) ? "新设备" : r.Name, row.X + 22f, row.Y + 24f, 18f, C_CREAM, FontStyle.Bold, StringAlignment.Near, "Microsoft YaHei UI", 370f);
        string sub = r.Platform + " · " + (string.IsNullOrEmpty(r.Address) ? "未知地址" : r.Address) + " · " + TimeText(r.Time);
        Str(g, sub, row.X + 22f, row.Y + 47f, 12f, Al(C_DIM, 0.9f), FontStyle.Regular, StringAlignment.Near, "Microsoft YaHei UI", 390f);
        bool on = devRemember.TryGetValue(r.RequestId, out var rem) && rem;
        var box = R(row.X + 428f, row.Y + 24f, 22f, 22f);
        OverlayCheck(g, box, on, "dev-toggle:" + r.RequestId);
        Str(g, "记住此设备", box.Right + 10f, row.Y + 35f, 14f, Al(on ? C_CREAM : C_DIM, on ? 0.98f : 0.86f), FontStyle.Bold, StringAlignment.Near, "Microsoft YaHei UI", 92f);
        string rejectKey = "dev-reject:" + r.RequestId, approveKey = "dev-approve:" + r.RequestId;
        OverlayButton(g, ReqRejectRect(row), devBusyKey == rejectKey ? "处理中…" : "拒绝", rejectKey, false, 0, devBusy);
        OverlayButton(g, ReqApproveRect(row), devBusyKey == approveKey ? "处理中…" : "同意", approveKey, true, 0, devBusy);
    }

    void DrawDevRow(Graphics g, RectangleF row, DevInfo d)
    {
        bool confirming = revokeConfirmId == d.Id;
        Bevel(g, row, 10f, Al(Mix(C_PANEL, C_BG1, 0.32f), 0.88f), Al(confirming ? Mix(C_RED, C_LINE2, 0.30f) : C_LINE2, confirming ? 0.72f : 0.38f), 1.2f);
        Str(g, string.IsNullOrEmpty(d.Name) ? "设备" : d.Name, row.X + 22f, row.Y + 21f, 17f, C_CREAM, FontStyle.Bold, StringAlignment.Near, "Microsoft YaHei UI", 380f);
        string sub = d.Platform + " · " + (d.Remember ? "已记住" : "仅本次") + " · 授权 " + TimeText(d.Issued, true);
        Str(g, sub, row.X + 22f, row.Y + 40f, 12f, Al(C_DIM, 0.9f), FontStyle.Regular, StringAlignment.Near, "Microsoft YaHei UI", 400f);
        if (confirming)
        {
            Str(g, "确认后立即断开", row.X + 560f, row.Y + 29f, 12f, Al(C_RED, 0.94f), FontStyle.Bold, StringAlignment.Near, "Microsoft YaHei UI", 120f);
            OverlayButton(g, RevokeCancelRect(row), "取消", "dev-revoke-cancel", false, 0, devBusy);
            string ckey = "dev-revoke-confirm:" + d.Id;
            OverlayButton(g, RevokeConfirmRect(row), devBusyKey == ckey ? "撤销中…" : "确认撤销", ckey, true, 2, devBusy);
        }
        else
        {
            string key = "dev-revoke:" + d.Id;
            OverlayButton(g, RevokeRect(row), "撤销", key, false, 2, devBusy);
        }
    }

    void DrawDevicesOverlay(Graphics g, double t)
    {
        var p = R(devPanelX, devPanelY, devPanelW, devPanelH);
        DrawOverlayFrame(g, p);
        Str(g, "设备授权", p.X + 34f, p.Y + 36f, 26f, C_CREAM, FontStyle.Bold, StringAlignment.Near, "Microsoft YaHei UI");
        Str(g, "DEVICE ACCESS", p.X + 35f, p.Y + 63f, 11f, Al(C_DIM, 0.9f), FontStyle.Bold, StringAlignment.Near, "Arial Narrow");
        string ver = string.IsNullOrEmpty(devVersion) ? (string.IsNullOrEmpty(bridgeVer) ? RuntimeFiles.Version : bridgeVer) : devVersion;
        Str(g, "本机 · v" + ver, DevCloseRect().X - 20f, p.Y + 40f, 12.5f, Al(C_DIM, 0.82f), FontStyle.Bold, StringAlignment.Far, "Microsoft YaHei UI", 380f);
        OverlayButton(g, DevCloseRect(), "关闭", "dev-close");

        float reqTitleY = p.Y + 96f;
        Str(g, "等待同意", p.X + 34f, reqTitleY, 17f, C_CREAM, FontStyle.Bold, StringAlignment.Near);
        DrawCountPill(g, p.X + 34f + 94f, reqTitleY, devRequests.Count, C_MINT);
        if (devRequests.Count > devReqVisible)
            Str(g, "共 " + devRequests.Count + " 条 · 滚轮查看", p.Right - 34f, reqTitleY, 12f, Al(C_DIM, 0.82f), FontStyle.Regular, StringAlignment.Far, "Microsoft YaHei UI", 240f);
        for (int i = 0; i < devReqVisible; i++)
        {
            var row = ReqRowRect(i);
            int idx = devReqScroll + i;
            if (idx >= devRequests.Count)
            {
                if (devRequests.Count == 0 && i == 0)
                {
                    Bevel(g, row, 10f, Al(Mix(C_PANEL, C_BG1, 0.4f), 0.72f), Al(C_LINE2, 0.32f), 1.2f);
                    Str(g, "暂无等待同意的设备", row.X + row.Width / 2f, row.Y + row.Height * 0.38f, 16f, Al(C_CREAM, 0.82f), FontStyle.Bold, StringAlignment.Center);
                    Str(g, "在手机或网页的「游戏连接」中申请配对后，会显示在这里", row.X + row.Width / 2f, row.Y + row.Height * 0.68f, 12f, Al(C_DIM, 0.85f), FontStyle.Regular, StringAlignment.Center, "Microsoft YaHei UI", row.Width - 60f);
                }
                continue;
            }
            DrawReqRow(g, row, devRequests[idx]);
        }
        if (devRequests.Count > devReqVisible)
            DrawScrollbar(g, p.Right - 16f, devReqRowsTop, devReqVisible * 78f - 8f, devReqScroll, devRequests.Count, devReqVisible);

        float devTitleY = devReqRowsTop + devReqVisible * 78f + 26f;
        Str(g, "已授权设备", p.X + 34f, devTitleY, 17f, C_CREAM, FontStyle.Bold, StringAlignment.Near);
        DrawCountPill(g, p.X + 34f + 112f, devTitleY, devDevices.Count, C_MINT);
        if (devDevices.Count > devDevVisible)
            Str(g, "共 " + devDevices.Count + " 台 · 滚轮查看", p.Right - 34f, devTitleY, 12f, Al(C_DIM, 0.82f), FontStyle.Regular, StringAlignment.Far, "Microsoft YaHei UI", 240f);
        for (int i = 0; i < devDevVisible; i++)
        {
            var row = DevRowRect(i);
            int idx = devDevScroll + i;
            if (idx >= devDevices.Count)
            {
                if (devDevices.Count == 0 && i == 0)
                {
                    Bevel(g, row, 10f, Al(Mix(C_PANEL, C_BG1, 0.4f), 0.72f), Al(C_LINE2, 0.32f), 1.2f);
                    Str(g, "尚无已授权设备", row.X + row.Width / 2f, row.Y + row.Height * 0.38f, 16f, Al(C_CREAM, 0.82f), FontStyle.Bold, StringAlignment.Center);
                    Str(g, "同意请求后会出现在这里，可随时撤销", row.X + row.Width / 2f, row.Y + row.Height * 0.68f, 12f, Al(C_DIM, 0.85f), FontStyle.Regular, StringAlignment.Center, "Microsoft YaHei UI", row.Width - 60f);
                }
                continue;
            }
            DrawDevRow(g, row, devDevices[idx]);
        }
        if (devDevices.Count > devDevVisible)
            DrawScrollbar(g, p.Right - 16f, devDevRowsTop, devDevVisible * 66f - 8f, devDevScroll, devDevices.Count, devDevVisible);

        float noteY = p.Bottom - 24f;
        string note; Color ncol;
        if (devBusy) { note = "正在保存授权记录…"; ncol = Al(C_ORANGE, 0.95f); }
        else if (!string.IsNullOrEmpty(devError)) { note = NoIp(devError); ncol = Al(C_RED, 0.96f); }
        else if (!string.IsNullOrEmpty(devNotice) && Now <= devNoticeUntil) { note = NoIp(devNotice); ncol = OverlayTone(devNoticeKind); }
        else if (!devLoaded) { note = "正在读取设备请求…"; ncol = Al(C_DIM, 0.85f); }
        else { note = "仅本机可见 · 设备须经你同意后才能连接 · 撤销会立即断开该设备"; ncol = Al(C_DIM, 0.82f); }
        Str(g, note, p.X + p.Width / 2f, noteY, 12.5f, ncol, FontStyle.Bold, StringAlignment.Center, "Microsoft YaHei UI", p.Width - 80f);
    }

    string QrPayload => string.IsNullOrEmpty(WebLink) ? "" : WebLink + (qrAutoIos ? "#ios" : "");

    QrCode? GetQrMatrix(string payload)
    {
        if (qrCache != null && qrCacheText == payload) return qrCache;
        try { qrCache = QrCode.EncodeText(payload, QrCode.EccLevel.Medium); }
        catch { qrCache = null; }
        qrCacheText = payload;
        return qrCache;
    }

    void DrawQrMatrixPixel(Graphics g, RectangleF logical, QrCode matrix)
    {
        // Draw modules in device pixels with an integer module size so the camera sees crisp edges.
        float kk = ScaleK(out _, out _);
        var st = g.Save();
        g.ResetTransform();
        g.SmoothingMode = SmoothingMode.None;
        g.PixelOffsetMode = PixelOffsetMode.None;
        float px = logical.X * kk, py = TitleH + logical.Y * kk, pw = logical.Width * kk, ph = logical.Height * kk;
        int n = matrix.Size + 8; // 4-module quiet zone
        int mod = Math.Max(1, (int)Math.Floor(Math.Min(pw, ph) / n));
        int side = mod * n;
        int ox = (int)Math.Round(px + (pw - side) / 2f), oy = (int)Math.Round(py + (ph - side) / 2f);
        using (var light = new SolidBrush(Color.FromArgb(247, 253, 251))) g.FillRectangle(light, ox, oy, side, side);
        using (var dark = new SolidBrush(Color.FromArgb(6, 24, 32)))
        {
            for (int y = 0; y < matrix.Size; y++)
                for (int x = 0; x < matrix.Size; x++)
                    if (matrix.GetModule(x, y)) g.FillRectangle(dark, ox + (x + 4) * mod, oy + (y + 4) * mod, mod, mod);
        }
        g.Restore(st);
    }

    void DrawQrOverlay(Graphics g, double t)
    {
        var p = rQrPanel;
        DrawOverlayFrame(g, p);
        Str(g, "扫码连接星桥", p.X + 36f, p.Y + 36f, 26f, C_CREAM, FontStyle.Bold, StringAlignment.Near, "Microsoft YaHei UI");
        Str(g, "SCAN TO CONNECT", p.X + 37f, p.Y + 63f, 11f, Al(C_DIM, 0.9f), FontStyle.Bold, StringAlignment.Near, "Arial Narrow");
        OverlayCloseX(g, rQrCloseX, "qr-close");
        string payload = QrPayload;
        QrCode? matrix = payload.Length > 0 ? GetQrMatrix(payload) : null;
        if (matrix != null)
        {
            using (var bp = BevelPath(RectangleF.Inflate(rQrCode, 8f, 8f), 14f))
            {
                using var b = new SolidBrush(Al(Color.FromArgb(238, 250, 248), 0.98f));
                g.FillPath(b, bp);
            }
            DrawQrMatrixPixel(g, rQrCode, matrix);
        }
        else
        {
            using (var bp = BevelPath(rQrCode, 14f))
            {
                using var b = new SolidBrush(Al(C_PANEL, 0.72f));
                g.FillPath(b, bp);
                using var pen = new Pen(Al(C_LINE2, 0.6f), 1.4f);
                g.DrawPath(pen, bp);
            }
            float qcx = rQrCode.X + rQrCode.Width / 2f, qcy = rQrCode.Y + rQrCode.Height / 2f;
            Str(g, payload.Length == 0 ? "未找到局域网地址" : "二维码生成失败", qcx, qcy - 14f, 18f, Al(C_CREAM, 0.95f), FontStyle.Bold, StringAlignment.Center);
            Str(g, payload.Length == 0 ? "请先连接 Wi-Fi 或以太网，二维码会自动刷新" : "请复制下面的链接手动发送", qcx, qcy + 18f, 12.5f, Al(C_DIM, 0.9f), FontStyle.Regular, StringAlignment.Center, "Microsoft YaHei UI", rQrCode.Width - 50f);
        }
        float uy = rQrCode.Bottom + 26f;
        string shownUrl = payload.Length > 0 ? payload : "http://<局域网地址>:" + RuntimeFiles.Port + (qrAutoIos ? "/#ios" : "/");
        Str(g, shownUrl, p.X + p.Width / 2f, uy, 15f, Al(C_SKY, 0.96f), FontStyle.Bold, StringAlignment.Center, "Consolas", p.Width - 110f);
        Str(g, "仅包含局域网星桥地址" + (qrAutoIos ? "与 #ios" : "") + "，不含配对码或令牌", p.X + p.Width / 2f, uy + 24f, 12f, Al(C_DIM, 0.86f), FontStyle.Regular, StringAlignment.Center, "Microsoft YaHei UI", p.Width - 100f);

        var box = R(rQrToggle.X + 4f, rQrToggle.Y + (rQrToggle.Height - 22f) / 2f, 22f, 22f);
        OverlayCheck(g, box, qrAutoIos, "qr-toggle");
        Str(g, "扫码后自动发起配对请求（iPhone #ios）", rQrToggle.X + 38f, rQrToggle.Y + rQrToggle.Height / 2f, 15f, C_CREAM, FontStyle.Bold, StringAlignment.Near, "Microsoft YaHei UI", rQrToggle.Width - 52f);
        Str(g, "Safari 打开后自动申请一次，配对仍需在电脑星桥同意", p.X + p.Width / 2f, rQrToggle.Bottom + 16f, 12f, Al(C_DIM, 0.84f), FontStyle.Regular, StringAlignment.Center, "Microsoft YaHei UI", p.Width - 100f);

        bool canCopy = payload.Length > 0;
        OverlayButton(g, rQrCopy, copiedKey == "qrlink" ? "已复制 ✓" : "复制链接", "qr-copy", true, 0, !canCopy);
        OverlayButton(g, rQrCloseBtn, "关闭", "qr-close", false, 0);
        Str(g, "手机星盒扫码回填地址；iPhone 相机扫码 → Safari 打开星盒", p.X + p.Width / 2f, p.Bottom - 24f, 12.5f, Al(C_DIM, 0.86f), FontStyle.Bold, StringAlignment.Center, "Microsoft YaHei UI", p.Width - 100f);
    }

    void DrawCloseOverlay(Graphics g, double t)
    {
        var p = closePanel;
        DrawOverlayFrame(g, p);
        Str(g, "关闭星桥", p.X + 40f, p.Y + 36f, 26f, C_CREAM, FontStyle.Bold, StringAlignment.Near, "Microsoft YaHei UI");
        Str(g, "CLOSE STARBRIDGE", p.X + 41f, p.Y + 63f, 11f, Al(C_DIM, 0.9f), FontStyle.Bold, StringAlignment.Near, "Arial Narrow");
        OverlayCloseX(g, rCloseX, "close-x");
        Str(g, "请选择点击关闭键时的行为，可勾选记住此次选择。", p.X + 40f, p.Y + 114f, 14.5f, Al(C_CREAM, 0.92f), FontStyle.Regular, StringAlignment.Near, "Microsoft YaHei UI", p.Width - 80f);
        OverlayButton(g, rCloseExit, "退出星桥", "close-exit", false, 2);
        OverlayButton(g, rCloseTray, "最小化至托盘", "close-tray", true, 0);
        var box = R(rCloseRemember.X, rCloseRemember.Y + (rCloseRemember.Height - 22f) / 2f, 22f, 22f);
        OverlayCheck(g, box, closeRemember, "close-remember");
        Str(g, "记住此选项（以后不再询问）", box.Right + 12f, rCloseRemember.Y + rCloseRemember.Height / 2f, 14.5f, C_CREAM, FontStyle.Bold, StringAlignment.Near, "Microsoft YaHei UI", rCloseRemember.Width - 40f);
        Str(g, "Esc 或点击空白处取消", p.X + p.Width / 2f, p.Bottom - 14f, 11.5f, Al(C_DIM, 0.72f), FontStyle.Regular, StringAlignment.Center, "Microsoft YaHei UI", p.Width - 80f);
    }

    void DrawReasonBubble(Graphics g, float lw, float lh, double t)
    {
        string reason = bridgeStarting ? "星桥服务正在启动，请稍候…" : (string.IsNullOrEmpty(err) ? "星桥服务未连接，请检查运行组件和星桥端口" : NoIp(err));
        if (reason.Length > 64) reason = reason.Substring(0, 63) + "…";
        string text = "原因：" + reason;
        float px = 14f;
        var f = GetFont("Microsoft YaHei UI", px, FontStyle.Regular);
        float maxW = Math.Min(680f, lw - 120f);
        float tw = g.MeasureString(text, f).Width;
        float bw = Math.Min(maxW, tw + 44f), bh = 42f;
        float cx = lcx, top = lcy + ringSize * 0.5f + 16f;
        if (top + bh > btnY0 - 8f) top = btnY0 - 12f - bh;
        var bubble = R(cx - bw / 2f, top, bw, bh);
        // pointer triangle
        using (var path = new GraphicsPath())
        {
            path.AddPolygon(new[] { new PointF(cx - 11f, top + 1f), new PointF(cx, top - 11f), new PointF(cx + 11f, top + 1f) });
            using var pb = new SolidBrush(Al(C_RED, 0.13f));
            using var pp = new Pen(Al(C_RED, 0.62f), 1.4f);
            g.FillPath(pb, path); g.DrawPath(pp, path);
        }
        using (var rp = RoundPath(bubble, 12f))
        {
            using var fb = new SolidBrush(Al(C_PANEL, 0.92f));
            using var sp = new Pen(Al(C_RED, 0.66f), 1.5f);
            g.FillPath(fb, rp); g.DrawPath(sp, rp);
        }
        // cover the seam between triangle and bubble
        using (var fb = new SolidBrush(Al(C_PANEL, 0.92f))) g.FillRectangle(fb, cx - 9f, top + 1f, 18f, 2f);
        Str(g, text, cx, top + bh / 2f, px, Al(C_CREAM, 0.95f), FontStyle.Regular, StringAlignment.Center, "Microsoft YaHei UI", bw - 32f);
    }

    void DrawUpdateEntry(Graphics g, double t)
    {
        if (rUpdate.IsEmpty) return;
        bool isHot = hot == "update" && !updateBusy, isPress = pressed == "update" && !updateBusy;
        var st = PressTransform(g, rUpdate, "update", isPress, 0.03f, 2f);
        float breath = 0.5f + 0.5f * (float)Math.Sin(t * 2.4);
        Color fill = Al(isPress ? C_PANEL2 : (isHot ? Mix(C_PANEL, C_PANEL2, 0.75f) : C_PANEL), 0.92f);
        Color stroke = Al(updateBusy ? C_DIM : (isHot ? C_MINT : Mix(C_MINT, C_LINE2, 0.45f + 0.18f * breath)), isHot ? 0.95f : 0.78f);
        Bevel(g, rUpdate, 14f, fill, stroke, isHot ? 2.4f : 1.6f);
        using (var b = new SolidBrush(Al(C_MINT, isHot ? 1f : 0.85f))) g.FillRectangle(b, rUpdate.X + 11, rUpdate.Y + 12, 4f, rUpdate.Height - 24);
        float ix = rUpdate.X + 28, iy = rUpdate.Y + rUpdate.Height / 2f, ir = 8f;
        using (var pen = new Pen(Al(C_MINT, isHot ? 1f : 0.9f), 2f) { StartCap = LineCap.Round, EndCap = LineCap.Round })
        {
            g.DrawArc(pen, ix - ir, iy - ir, ir * 2, ir * 2, -60f, 280f);
            using var tb = new SolidBrush(Al(C_MINT, isHot ? 1f : 0.9f));
            g.FillPolygon(tb, new[] { new PointF(ix + ir * 0.72f, iy - ir * 0.98f), new PointF(ix + ir * 1.28f, iy - ir * 0.20f), new PointF(ix + ir * 0.30f, iy - ir * 0.30f) });
        }
        Str(g, updateLabel, rUpdate.X + 48, rUpdate.Y + 16f, 19f, Al(updateBusy ? C_DIM : C_CREAM, 0.98f), FontStyle.Bold, StringAlignment.Near, "Microsoft YaHei UI", rUpdate.Width - 64f);
        Str(g, updateSub, rUpdate.X + 49, rUpdate.Y + 32f, 10f, Al(C_DIM, 0.9f), FontStyle.Bold, StringAlignment.Near, "Arial Narrow");
        g.Restore(st);
    }

    static string FmtMb(long bytes) => (Math.Max(0L, bytes) / 1048576.0).ToString("0.0");

    void DrawSettingCard(Graphics g, RectangleF r, Color accent)
    {
        using var path = BevelPath(r, 14f);
        using var lg = new LinearGradientBrush(RectangleF.Inflate(r, 1f, 1f), Al(Mix(C_PANEL, C_BG1, 0.35f), 0.92f), Al(Mix(C_PANEL, C_BG0, 0.20f), 0.90f), 90f);
        g.FillPath(lg, path);
        using var pen = new Pen(Al(accent, 0.36f), 1.2f) { LineJoin = LineJoin.Miter };
        g.DrawPath(pen, path);
    }

    void DrawSettingsEntry(Graphics g, double t)
    {
        if (rSettings.IsEmpty) return;
        bool isHot = hot == "settings", isPress = pressed == "settings";
        var st = PressTransform(g, rSettings, "settings", isPress, 0.03f, 2f);
        float breath = 0.5f + 0.5f * (float)Math.Sin(t * 2.4 + 0.6);
        Color fill = Al(isPress ? C_PANEL2 : (isHot ? Mix(C_PANEL, C_PANEL2, 0.75f) : C_PANEL), 0.92f);
        Color stroke = Al(isHot ? C_MINT : Mix(C_MINT, C_LINE2, 0.45f + 0.18f * breath), isHot ? 0.95f : 0.78f);
        Bevel(g, rSettings, 14f, fill, stroke, isHot ? 2.4f : 1.6f);
        using (var b = new SolidBrush(Al(C_MINT, isHot ? 1f : 0.85f))) g.FillRectangle(b, rSettings.X + 11f, rSettings.Y + 12f, 4f, rSettings.Height - 24f);
        float gx = rSettings.X + 28f, gy = rSettings.Y + rSettings.Height / 2f;
        using (var pen = new Pen(Al(C_MINT, isHot ? 1f : 0.9f), 1.7f) { StartCap = LineCap.Round, EndCap = LineCap.Round })
        {
            for (int i = 0; i < 3; i++)
            {
                float yy = gy - 8f + i * 8f;
                g.DrawLine(pen, gx, yy, gx + 22f, yy);
                float kx = gx + (i == 0 ? 7f : (i == 1 ? 15f : 10f));
                using var kb = new SolidBrush(Al(C_PANEL, 1f));
                g.FillRectangle(kb, kx - 2.5f, yy - 4.5f, 5f, 9f);
                g.DrawRectangle(pen, kx - 2.5f, yy - 4.5f, 5f, 9f);
            }
        }
        Str(g, "设置", rSettings.X + 58f, rSettings.Y + 16f, 19f, Al(C_CREAM, 0.98f), FontStyle.Bold, StringAlignment.Near, "Microsoft YaHei UI", rSettings.Width - 70f);
        Str(g, "SETTINGS", rSettings.X + 59f, rSettings.Y + 32f, 10f, Al(C_DIM, 0.9f), FontStyle.Bold, StringAlignment.Near, "Arial Narrow");
        if (starLoaded && (!starCoreInstalled || starDlActive))
            Dot(g, rSettings.Right - 14f, rSettings.Y + 13f, 4.2f, Al(starDlActive ? C_MINT : C_ORANGE, 0.95f));
        g.Restore(st);
    }

    void DrawSettingsOverlay(Graphics g, double t)
    {
        var p = setPanel;
        DrawOverlayFrame(g, p);
        Str(g, "设置", p.X + 34f, p.Y + 36f, 26f, C_CREAM, FontStyle.Bold, StringAlignment.Near, "Microsoft YaHei UI");
        Str(g, "SETTINGS", p.X + 35f, p.Y + 63f, 11f, Al(C_DIM, 0.9f), FontStyle.Bold, StringAlignment.Near, "Arial Narrow");
        OverlayCloseX(g, setCloseX, "set-close");

        float x = p.X + 30f, w = p.Width - 60f;
        float c1y = p.Y + 98f, c1h = 232f;
        var card1 = R(x, c1y, w, c1h);
        DrawSettingCard(g, card1, starCoreInstalled ? C_MINT : Mix(C_MINT, C_ORANGE, 0.55f));
        float ix = card1.X + 20f, ir = card1.Right - 20f, iw = card1.Width - 40f;
        Str(g, "语音 AI 模型（Star-80）", ix, card1.Y + 26f, 19f, C_CREAM, FontStyle.Bold, StringAlignment.Near);
        string badge; Color bcol;
        if (starDlActive) { badge = "下载中 " + Math.Clamp(starDlPercent, 0, 100) + "%"; bcol = C_ORANGE; }
        else if (!starLoaded) { badge = string.IsNullOrEmpty(starLoadError) ? "读取中…" : "状态未知"; bcol = C_DIM; }
        else if (starCoreInstalled && starAsrInstalled) { badge = "已安装"; bcol = C_MINT; }
        else if (starCoreInstalled) { badge = "核心已装 · 文本未装"; bcol = C_MINT; }
        else { badge = "未安装"; bcol = C_ORANGE; }
        Str(g, badge, ir, card1.Y + 26f, 14f, Al(bcol, 0.96f), FontStyle.Bold, StringAlignment.Far);
        string l1, l2;
        if (starLoaded)
        {
            string cv = string.IsNullOrEmpty(starCoreVersion) ? "" : " · v" + starCoreVersion;
            string cnt = starActionCount > 0 ? " · " + starActionCount + " 动作" : "";
            l1 = starCoreInstalled ? ("核心模型：已安装" + cnt + cv) : "核心模型：未安装（下载约 18 MB，80 条语音指令）";
            l2 = starAsrInstalled ? "文本 ASR 包：已安装（Paraformer-zh）" : "文本 ASR 包：未安装（可选，约 300 MB，用于显示识别文字）";
        }
        else { l1 = string.IsNullOrEmpty(starLoadError) ? "正在读取模型状态…" : NoIp(starLoadError); l2 = ""; }
        Str(g, l1, ix, card1.Y + 58f, 14f, Al(starCoreInstalled ? C_CREAM : Mix(C_CREAM, C_ORANGE, 0.25f), 0.95f), FontStyle.Regular, StringAlignment.Near, "Microsoft YaHei UI", iw);
        if (l2.Length > 0) Str(g, l2, ix, card1.Y + 82f, 14f, Al(C_CREAM, 0.88f), FontStyle.Regular, StringAlignment.Near, "Microsoft YaHei UI", iw);
        string l3; Color l3c;
        if (starDlActive)
        {
            string partName = starDlPart == "core" ? "核心模型" : (starDlPart == "asr" ? "文本 ASR 包" : (string.IsNullOrEmpty(starDlPart) ? "模型" : starDlPart));
            l3 = "正在下载 " + partName + " " + Math.Clamp(starDlPercent, 0, 100) + "%（" + FmtMb(starDlReceived) + " / " + FmtMb(starDlTotal) + " MB）";
            l3c = Al(C_ORANGE, 0.96f);
        }
        else if (Now <= setNoticeUntil && !string.IsNullOrEmpty(setNotice)) { l3 = setNotice; l3c = OverlayTone(setNoticeKind); }
        else if (!string.IsNullOrEmpty(starLoadError)) { l3 = starLoadError; l3c = Al(C_RED, 0.95f); }
        else if (!starCoreInstalled && starLoaded)
        {
            l3 = "安装提示：请先安装核心模型（约 18 MB）；手机端选择「PC Star 模型」即可使用。";
            l3c = Al(Mix(C_MINT, C_ORANGE, 0.55f), 0.96f);
        }
        else if (!string.IsNullOrEmpty(starDlError)) { l3 = "上次下载失败：" + starDlError; l3c = Al(C_RED, 0.94f); }
        else if (!string.IsNullOrEmpty(starLastError)) { l3 = "上次错误：" + starLastError; l3c = Al(C_RED, 0.94f); }
        else { l3 = string.IsNullOrEmpty(setBusyKey) ? "模型包按需从镜像库下载；文本包不装时只返回动作结果。" : "正在处理，请稍候…"; l3c = Al(C_DIM, 0.88f); }
        Str(g, l3, ix, card1.Y + 110f, 13.5f, l3c, FontStyle.Bold, StringAlignment.Near, "Microsoft YaHei UI", iw);
        if (starDlActive)
        {
            float pct = starDlTotal > 0 ? (float)Math.Clamp((double)starDlReceived / starDlTotal, 0, 1) : Math.Clamp(starDlPercent / 100f, 0f, 1f);
            var bar = R(ix, card1.Y + 128f, iw, 8f);
            using (var bp = RoundPath(bar, 4f))
            using (var bb = new SolidBrush(Al(C_BG0, 0.65f))) g.FillPath(bb, bp);
            if (pct > 0.005f)
            {
                var fill = R(bar.X, bar.Y, Math.Max(8f, bar.Width * pct), bar.Height);
                using var fp = RoundPath(fill, 4f);
                using var fb = new SolidBrush(Al(C_ORANGE, 0.95f));
                g.FillPath(fb, fp);
            }
        }
        OverlayButton(g, setStarCoreBtn, "安装核心 18MB", "set-star-core", true, 0, StarCoreDisabled);
        OverlayButton(g, setStarAsrBtn, "安装文本包 300MB", "set-star-asr", false, 0, StarAsrDisabled);
        OverlayButton(g, setStarAllBtn, "全部安装", "set-star-all", false, 0, StarAllDisabled);
        OverlayButton(g, setStarUninstallBtn, "卸载模型", "set-star-uninstall", false, 2, StarUninstallDisabled);

        float c2y = c1y + c1h + 12f, c2h = 224f;
        var card2 = R(x, c2y, w, c2h);
        DrawSettingCard(g, card2, C_MINT);
        LanAddr? curAddr = SelectedAddr;
        Str(g, "连接地址", card2.X + 20f, card2.Y + 26f, 18f, C_CREAM, FontStyle.Bold, StringAlignment.Near);
        Str(g, "MULTI ADDRESS", card2.X + 112f, card2.Y + 27f, 10.5f, Al(C_DIM, 0.9f), FontStyle.Bold, StringAlignment.Near, "Arial Narrow");
        Str(g, curAddr != null ? ("当前：" + curAddr.Label) : "当前：无可用地址", card2.Right - 20f, card2.Y + 26f, 12.5f, Al(curAddr != null ? C_MINT : C_DIM, 0.95f), FontStyle.Bold, StringAlignment.Far);
        for (int i = 0; i < setAddrChips.Count && i < AddrSlotKinds.Length; i++)
        {
            var chip = setAddrChips[i];
            string slotKind = AddrSlotKinds[i], slotLabel = AddrSlotLabels[i];
            int li = LanIndexForKind(slotKind);
            bool active = li >= 0;
            var a = active ? lanIps[li] : null;
            string ck = "set-addr:" + i;
            bool sel = active && li == lanSelIdx;
            bool chHot = hot == ck, chPress = pressed == ck;
            var cst = PressTransform(g, chip, ck, chPress && active, 0.02f, 1f);
            Color cfill = !active ? Mix(C_PANEL, C_BG0, 0.38f)
                : (sel ? Mix(C_PANEL2, C_MINT, chHot ? 0.26f : 0.20f) : (chHot ? Mix(C_PANEL, C_PANEL2, 0.6f) : Mix(C_PANEL, C_BG0, 0.16f)));
            using (var cp = BevelPath(chip, 9f))
            {
                using (var cf = new SolidBrush(Al(cfill, active ? 0.96f : 0.72f))) g.FillPath(cf, cp);
                Color cstroke = !active ? Mix(C_LINE2, C_DIM2, 0.5f) : (sel ? C_MINT : (chHot ? Mix(C_MINT, C_LINE2, 0.3f) : C_LINE2));
                using (var cpen = new Pen(Al(cstroke, !active ? 0.45f : (sel ? 0.98f : 0.62f)), sel ? 1.9f : 1.2f) { LineJoin = LineJoin.Miter }) g.DrawPath(cpen, cp);
            }
            if (sel) { using var sb = new SolidBrush(Al(C_MINT, 0.95f)); g.FillRectangle(sb, chip.X + 8f, chip.Y + 10f, 3f, chip.Height - 20f); }
            float tx = chip.X + (sel ? 16f : 11f);
            Str(g, slotLabel, tx, chip.Y + 14f, 11.5f, Al(active ? C_CREAM : C_DIM2, active ? (sel ? 1f : 0.92f) : 0.8f), FontStyle.Bold, StringAlignment.Near, "Microsoft YaHei UI", chip.Width - 18f);
            Str(g, active ? a!.Ip : "未连接", tx, chip.Y + 30f, 11f, Al(!active ? C_DIM2 : (sel ? C_MINT : C_SKY), active ? 0.95f : 0.72f), FontStyle.Bold, StringAlignment.Near, "Consolas", chip.Width - 18f);
            g.Restore(cst);
        }
        string link = QrPayload;
        string urlShow = link.Length > 0 ? link : ("http://<局域网地址>:" + RuntimeFiles.Port + "/");
        Str(g, urlShow, card2.X + 20f, card2.Y + 110f, 15f, Al(link.Length > 0 ? C_SKY : C_DIM, 0.96f), FontStyle.Bold, StringAlignment.Near, "Consolas", card2.Width - 210f);
        bool canQr = link.Length > 0;
        OverlayButton(g, setCopyLinkBtn, copiedKey == "setlink" ? "已复制 ✓" : "复制链接", "set-copy-link", true, 0, !canQr);
        OverlayButton(g, setQrOpenBtn, "打开二维码", "set-qr-open", false, 0, !canQr);
        OverlayButton(g, setFwBtn, copiedKey == "setfw" ? "已复制 ✓" : "复制放行命令", "set-copy-fw", false, 0);
        Str(g, "默认优先 Wi-Fi；无 Wi-Fi 自动回退 USB / 蓝牙网络共享；扫码或手填，需放行 TCP 8787。", card2.X + 20f, card2.Y + 203f, 11.5f, Al(C_DIM, 0.86f), FontStyle.Regular, StringAlignment.Near, "Microsoft YaHei UI", card2.Width - 40f);
        QrCode? qr = canQr ? GetQrMatrix(link) : null;
        if (qr != null)
        {
            using (var qp = BevelPath(RectangleF.Inflate(setQrPreview, 5f, 5f), 10f))
            using (var qb = new SolidBrush(Al(Color.FromArgb(238, 250, 248), 0.98f))) g.FillPath(qb, qp);
            DrawQrMatrixPixel(g, setQrPreview, qr);
        }
        else
        {
            Bevel(g, setQrPreview, 10f, Al(C_PANEL, 0.72f), Al(C_LINE2, 0.6f), 1.4f);
            Str(g, canQr ? "二维码生成失败" : "未找到局域网地址", setQrPreview.X + setQrPreview.Width / 2f, setQrPreview.Y + setQrPreview.Height / 2f, 13f, Al(C_DIM, 0.9f), FontStyle.Regular, StringAlignment.Center, "Microsoft YaHei UI", setQrPreview.Width - 16f);
        }

        bool verHot = hot == "set-ver" && overlay == "settings";
        if (verHot)
        {
            using var vp = RoundPath(setVerR, 9f);
            using var vb = new SolidBrush(Al(C_MINT, 0.08f));
            g.FillPath(vb, vp);
        }
        Str(g, "星桥 StarBridge v" + RuntimeFiles.Version + " · Build " + RuntimeFiles.Build, setVerR.X + 20f, setVerR.Y + setVerR.Height / 2f, 13.5f, Al(C_DIM, 0.92f), FontStyle.Bold, StringAlignment.Near, "Microsoft YaHei UI", setVerR.Width - 300f);
        string verRight = testMode ? "测试模式已开启" : ((Now - verTapAt < 2.4 && verTaps > 0) ? ("再点 " + Math.Max(0, 5 - verTaps) + " 下开启测试模式") : "");
        if (verRight.Length > 0) Str(g, verRight, setVerR.Right - 18f, setVerR.Y + setVerR.Height / 2f, 12.5f, Al(testMode ? C_ORANGE : C_DIM, 0.95f), FontStyle.Bold, StringAlignment.Far);

        if (testMode)
        {
            DrawSettingCard(g, setTestCard, C_ORANGE);
            Str(g, "测试模式 · 诊断", setTestCard.X + 20f, setTestCard.Y + 26f, 16f, Al(C_ORANGE, 0.98f), FontStyle.Bold, StringAlignment.Near);
            OverlayButton(g, setTestRefreshBtn, starFetching ? "刷新中…" : "刷新状态", "set-test-refresh", false, 0, starFetching);
            OverlayButton(g, setTestCopyBtn, copiedKey == "setdiag" ? "已复制 ✓" : "复制诊断", "set-test-copy", false, 0);
            string stamp = runtimeStamp.Length > 10 ? runtimeStamp[..10] : (string.IsNullOrEmpty(runtimeStamp) ? "-" : runtimeStamp);
            string lineA = "版本 " + RuntimeFiles.Version + " (" + RuntimeFiles.Build + ") · runtime " + stamp + " · 端口 " + RuntimeFiles.Port + " · 语音引擎 " + (voiceReady ? "就绪" : (voiceStarting ? "初始化" : "未就绪"));
            string lineB = "Worker：核心 " + (starCoreWorker ? "就绪" : "未就绪") + " · 文本 " + (starAsrWorker ? "就绪" : "未就绪") + " · Python " + (starPython ? "有" : "无") + " · ONNX " + (starOnnx ? "有" : "无") + " · Sherpa " + (starSherpa ? "有" : "无");
            string lineC = "下载：" + (starDlActive ? (starDlPart + " " + starDlPercent + "%") : "空闲") + " · 最近错误：" + (string.IsNullOrEmpty(starLastError) ? (string.IsNullOrEmpty(starLoadError) ? "无" : starLoadError) : starLastError);
            Str(g, lineA, setTestCard.X + 20f, setTestCard.Y + 66f, 12.5f, Al(C_CREAM, 0.88f), FontStyle.Regular, StringAlignment.Near, "Microsoft YaHei UI", setTestCard.Width - 40f);
            Str(g, lineB, setTestCard.X + 20f, setTestCard.Y + 92f, 12.5f, Al(C_CREAM, 0.88f), FontStyle.Regular, StringAlignment.Near, "Microsoft YaHei UI", setTestCard.Width - 40f);
            Str(g, lineC, setTestCard.X + 20f, setTestCard.Y + 118f, 12.5f, Al(C_CREAM, 0.88f), FontStyle.Regular, StringAlignment.Near, "Microsoft YaHei UI", setTestCard.Width - 40f);
        }
        // 未开启时不外显测试模式入口提示；仅开启后标注连点关闭
        if (testMode) Str(g, "连点版本号 5 下可关闭测试模式", p.X + p.Width / 2f, p.Bottom - 16f, 11.5f, Al(C_DIM, 0.66f), FontStyle.Regular, StringAlignment.Center);
    }

    void DrawQrEntry(Graphics g, double t)
    {
        if (rQr.IsEmpty) return;
        bool isHot = hot == "qr", isPress = pressed == "qr";
        var st = PressTransform(g, rQr, "qr", isPress, 0.03f, 2f);
        float breath = 0.5f + 0.5f * (float)Math.Sin(t * 2.4 + 1.3);
        Color fill = Al(isPress ? C_PANEL2 : (isHot ? Mix(C_PANEL, C_PANEL2, 0.75f) : C_PANEL), 0.92f);
        Color stroke = Al(isHot ? C_MINT : Mix(C_MINT, C_LINE2, 0.45f + 0.18f * breath), isHot ? 0.95f : 0.78f);
        Bevel(g, rQr, 14f, fill, stroke, isHot ? 2.4f : 1.6f);
        using (var b = new SolidBrush(Al(C_MINT, isHot ? 1f : 0.85f))) g.FillRectangle(b, rQr.X + 11f, rQr.Y + 12f, 4f, rQr.Height - 24f);
        DrawQrGlyph(g, rQr.X + 27f, rQr.Y + 11f, 24f, Al(C_MINT, isHot ? 1f : 0.9f));
        Str(g, "扫码连接", rQr.X + 58f, rQr.Y + 16f, 19f, Al(C_CREAM, 0.98f), FontStyle.Bold, StringAlignment.Near, "Microsoft YaHei UI", rQr.Width - 72f);
        Str(g, "SCAN TO CONNECT", rQr.X + 59f, rQr.Y + 32f, 10f, Al(C_DIM, 0.9f), FontStyle.Bold, StringAlignment.Near, "Arial Narrow");
        g.Restore(st);
    }

    void DrawQrGlyph(Graphics g, float x, float y, float s, Color col)
    {
        float q = s * 0.30f;
        void Finder(float fx, float fy)
        {
            using var p = new Pen(col, 1.8f);
            g.DrawRectangle(p, fx, fy, q, q);
            using var b = new SolidBrush(col);
            g.FillRectangle(b, fx + q * 0.32f, fy + q * 0.32f, q * 0.36f, q * 0.36f);
        }
        Finder(x, y); Finder(x + s - q, y); Finder(x, y + s - q);
        using var dots = new SolidBrush(col);
        g.FillRectangle(dots, x + s * 0.58f, y + s * 0.58f, s * 0.12f, s * 0.12f);
        g.FillRectangle(dots, x + s * 0.78f, y + s * 0.56f, s * 0.12f, s * 0.12f);
        g.FillRectangle(dots, x + s * 0.56f, y + s * 0.80f, s * 0.12f, s * 0.12f);
        g.FillRectangle(dots, x + s * 0.80f, y + s * 0.80f, s * 0.12f, s * 0.12f);
    }

    void SetUpdateBubble(string msg, int kind, double seconds)
    {
        updateBubble = NoIp(msg ?? ""); updateBubbleKind = kind; updateBubbleAt = Now; updateBubbleUntil = Now + seconds; Invalidate();
    }

    void DrawUpdateBubble(Graphics g, float lw, float lh, double t)
    {
        if (string.IsNullOrEmpty(updateBubble) || Now > updateBubbleUntil) return;
        float aIn = Clamp01((float)((Now - updateBubbleAt) / 0.18));
        float aOut = Clamp01((float)((updateBubbleUntil - Now) / 0.35));
        float a = Math.Min(aIn, aOut);
        if (a <= 0.01f) return;
        Color accent = updateBubbleKind == 2 ? C_RED : (updateBubbleKind == 1 ? Mix(C_MINT, C_ORANGE, 0.55f) : C_MINT);
        using var fam = new Font("Microsoft YaHei UI", 17f, FontStyle.Bold, GraphicsUnit.Pixel);
        var sz = g.MeasureString(updateBubble, fam, (int)(lw * 0.44f));
        float bw = Math.Min(lw - 64f, Math.Max(260f, sz.Width + 64f)), bh = Math.Max(58f, sz.Height + 32f);
        float rise = (1f - EaseOutCubic(aIn)) * 10f;
        float bx = Math.Max(24f, Math.Min(rUpdate.X, lw - bw - 24f));
        float by = rUpdate.Y - bh - 14f + rise;
        var r = new RectangleF(bx, by, bw, bh);
        using (var path = BevelPath(r, 14f))
        {
            using var fill = new SolidBrush(Al(Mix(C_BG1, C_PANEL, 0.55f), 0.97f * a));
            g.FillPath(fill, path);
            using var pen = new Pen(Al(accent, 0.92f * a), 1.8f) { LineJoin = LineJoin.Miter };
            g.DrawPath(pen, path);
        }
        using (var tri = new SolidBrush(Al(accent, 0.92f * a)))
        using (var triFill = new SolidBrush(Al(Mix(C_BG1, C_PANEL, 0.55f), 0.97f * a)))
        {
            var p1 = new PointF(rUpdate.X + 42f - 9f, r.Bottom - 1f); var p2 = new PointF(rUpdate.X + 42f + 9f, r.Bottom - 1f); var p3 = new PointF(rUpdate.X + 42f, r.Bottom + 9f);
            g.FillPolygon(tri, new[] { p1, p2, p3 });
            g.FillPolygon(triFill, new[] { new PointF(p1.X + 2f, p1.Y), new PointF(p2.X - 2f, p2.Y), new PointF(p3.X, p3.Y - 2f) });
        }
        using (var tb = new SolidBrush(Al(C_CREAM, 0.98f * a)))
        using (var sf = new StringFormat { Alignment = StringAlignment.Near, LineAlignment = StringAlignment.Center, Trimming = StringTrimming.EllipsisCharacter })
            g.DrawString(updateBubble, fam, tb, new RectangleF(r.X + 22f, r.Y + 4f, r.Width - 44f, r.Height - 8f), sf);
    }

    void StartUpdateCheck()
    {
        if (updateBusy) return;
        _ = RunUpdateFlowAsync();
    }

    async Task RunUpdateFlowAsync()
    {
        if(updateBusy)return;
        updateBusy=true;
        try
        {
            // 自定义语音构建：不查询 GitHub 官方发布，避免提示可被官方版本覆盖。
            if (RuntimeFiles.CustomVoiceBuild)
            {
                updateLabel = "自定义构建"; updateSub = "NO AUTO UPDATE";
                SetUpdateBubble("自定义语音构建不提供官方自动更新，请到发布页手动更新", 0, 8);
                return;
            }
            // Check only. Signature / manifest validation stays in SecureUpdate.Check(); the
            // bridge window never downloads, installs or exits on a second click.
            updateLabel="检查中…";updateSub="CHECKING";Invalidate();
            var offer=await SecureUpdate.Check();
            if(offer==null)
            {
                updateLabel="已是最新";updateSub="UP TO DATE";
                SetUpdateBubble("当前版本 v"+RuntimeFiles.Version+" 已是最新，无需更新",0,6);
            }
            else
            {
                updateLabel="发现新版本";updateSub="v"+offer.Tag;
                SetUpdateBubble("发现新版本 v"+offer.Tag+"（当前 v"+RuntimeFiles.Version+"）。仅作检查提示，不会自动下载、安装或退出。",1,14);
            }
        }
        catch(Exception ex)
        {
            updateLabel="检测新版本";updateSub="RETRY";
            SetUpdateBubble(SecureUpdate.Friendly(ex),2,8);
        }
        finally{updateBusy=false;if(!IsDisposed)Invalidate();}
    }
}
