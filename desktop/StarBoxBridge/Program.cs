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
using System.Reflection;
using System.Linq;
using System.Net.Http;
using System.Net.NetworkInformation;
using System.Net.Sockets;
using System.Text.Json;
using System.Threading;
using System.Threading.Tasks;
using System.Windows.Forms;

namespace StarBoxBridge;

internal static class Program
{
    [STAThread]
    static void Main()
    {
        bool created;
        using var mutex = new Mutex(true, @"Local\StarBoxBridgeGui", out created);
        if (!created)
        {
            try { EventWaitHandle.OpenExisting(@"Local\StarBoxBridgeShow").Set(); } catch { }
            return;
        }
        ApplicationConfiguration.Initialize();
        Application.ThreadException += (_, _) => { /* 绘制/交互异常不弹窗打断桥接会话 */ };
        Application.SetUnhandledExceptionMode(UnhandledExceptionMode.CatchException);
        using var showEv = new EventWaitHandle(false, EventResetMode.AutoReset, @"Local\StarBoxBridgeShow");
        using var f = new BridgeForm();
        var listener = new Thread(() =>
        {
            while (true)
            {
                try { if (showEv.WaitOne()) { try { f.BeginInvoke(f.ShowFromTray); } catch { } } } catch { break; }
            }
        }) { IsBackground = true };
        listener.Start();
        Application.Run(f);
    }
}

/// <summary>星盒桥接模式：完全沿用星盒驾驶舱的组件、字体、配色与中心圈雷达动效。</summary>
public sealed class BridgeForm : Form
{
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

    readonly string root, appDir;
    readonly System.Windows.Forms.Timer timer = new() { Interval = 16 };
    readonly HttpClient http = new() { Timeout = TimeSpan.FromMilliseconds(900) };
    readonly NotifyIcon tray = new();
    readonly Icon appIcon;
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
    bool exiting, hiddenOnce, bridgeStarting = true;
    DateTime lastPoll = DateTime.MinValue, lastLanScan = DateTime.MinValue, bridgeUpAt = DateTime.MinValue;
    readonly List<(string name, string ip)> lanIps = new();

    // interaction + animation state (per-key so one button can never animate another)
    double enterAt;
    string hot = "", pressed = "", releaseKey = "", copiedKey = "";
    double copiedAt = -99, pressAt = -99, releaseAt = -99;
    string voiceDisp = "未连接"; Color voiceCol = C_RED;
    double voiceChgAt = -99;

    // layout (logical 1500-based canvas; height follows the fixed client aspect)
    RectangleF rAddr, rStar, rLink, rCopy, rHide;
    float lcx, lcy, ringSize;

    double Now => sw.Elapsed.TotalSeconds;

    public BridgeForm()
    {
        root = FindRoot();
        if (string.IsNullOrEmpty(root)) root = RuntimeRoot;
        appDir = Path.Combine(root, "app");
        Text = "星盒 StarBox 桥接 · 配对码";
        try { appIcon = Icon.ExtractAssociatedIcon(Application.ExecutablePath) ?? SystemIcons.Application; Icon = appIcon; } catch { appIcon = SystemIcons.Application; }
        AutoScaleMode = AutoScaleMode.None;
        ClientSize = new Size(1324, 794);
        MinimumSize = MaximumSize = Size;
        FormBorderStyle = FormBorderStyle.FixedSingle;
        MaximizeBox = false;
        MinimizeBox = true;
        StartPosition = FormStartPosition.CenterScreen;
        BackColor = C_BG0;
        DoubleBuffered = true;
        KeyPreview = true;
        SetStyle(ControlStyles.AllPaintingInWmPaint | ControlStyles.OptimizedDoubleBuffer | ControlStyles.UserPaint | ControlStyles.ResizeRedraw, true);
        Font = new Font("Microsoft YaHei UI", 9f, FontStyle.Regular, GraphicsUnit.Point);

        tray.Icon = appIcon;
        tray.Text = "星盒 StarBox 桥接";
        var menu = new ContextMenuStrip();
        menu.Items.Add("查看配对码", null, (_, _) => ShowFromTray());
        menu.Items.Add("停止桥接并退出", null, (_, _) => ExitAndStop());
        tray.ContextMenuStrip = menu;
        tray.DoubleClick += (_, _) => ShowFromTray();
        tray.Visible = true;

        timer.Tick += (_, _) => OnTick();
        timer.Start();
        Shown += async (_, _) => { enterAt = Now; RefreshLan(); await EnsureBridgeAsync(); };

        KeyDown += (_, e) =>
        {
            if (e.KeyCode == Keys.C && e.Control) CopyText(code, "code");
        };
        MouseMove += (_, e) =>
        {
            string h = Hit(ToLogical(e.Location));
            if (h != hot) { hot = h; Cursor = h != "" ? Cursors.Hand : Cursors.Default; Invalidate(); }
        };
        MouseLeave += (_, _) => { if (hot != "") { hot = ""; Cursor = Cursors.Default; Invalidate(); } };
        MouseDown += (_, e) =>
        {
            if (e.Button != MouseButtons.Left) return;
            pressed = Hit(ToLogical(e.Location)); pressAt = Now; releaseKey = "";
            Invalidate();
        };
        MouseUp += (_, e) =>
        {
            string p = pressed; pressed = ""; releaseKey = p; releaseAt = Now;
            string at = Hit(ToLogical(e.Location));
            if (p == at && p != "") DoClick(p);
            Invalidate();
        };
        NetworkChange.NetworkAddressChanged += (_, _) =>
        {
            try { BeginInvoke(new Action(() => { RefreshLan(); Invalidate(); })); } catch { }
        };
        Resize += (_, _) => { bgCache?.Dispose(); bgCache = null; Invalidate(); };
    }

    protected override void OnFormClosing(FormClosingEventArgs e)
    {
        if (exiting) { base.OnFormClosing(e); return; }
        // 右上角 X：直接完全终止桥接程序（并停止 8787 桥接服务）。隐藏到托盘请用界面下方按钮。
        e.Cancel = true;
        ExitAndStop();
    }

    // ------------------------------------------------------------------ network detection
    void RefreshLan()
    {
        lastLanScan = DateTime.UtcNow;
        var found = new List<(int score, string name, string ip)>();
        try
        {
            foreach (var ni in NetworkInterface.GetAllNetworkInterfaces())
            {
                if (ni.OperationalStatus != OperationalStatus.Up) continue;
                if (ni.NetworkInterfaceType == NetworkInterfaceType.Loopback || ni.NetworkInterfaceType == NetworkInterfaceType.Tunnel) continue;
                string nm = (ni.Name + " " + ni.Description).ToLowerInvariant();
                bool virtualNic = nm.Contains("virtual") || nm.Contains("vmware") || nm.Contains("vbox") || nm.Contains("vethernet") || nm.Contains("hyper-v") || nm.Contains("wsl") || nm.Contains("tap") || nm.Contains("loopback") || nm.Contains("bluetooth") || nm.Contains("docker") || nm.Contains("zerotier");
                int score = ni.NetworkInterfaceType == NetworkInterfaceType.Wireless80211 ? 0 : (ni.NetworkInterfaceType == NetworkInterfaceType.Ethernet ? 1 : 2);
                if (virtualNic) score += 10;
                foreach (var ua in ni.GetIPProperties().UnicastAddresses)
                {
                    if (ua.Address.AddressFamily != AddressFamily.InterNetwork) continue;
                    string ip = ua.Address.ToString();
                    if (ip.StartsWith("127.") || ip.StartsWith("169.254.") || ip.StartsWith("0.")) continue;
                    string label = ni.NetworkInterfaceType == NetworkInterfaceType.Wireless80211 ? "WLAN" : (ni.NetworkInterfaceType == NetworkInterfaceType.Ethernet ? "以太网" : "网络");
                    found.Add((score, label, ip));
                }
            }
        } catch { }
        var ordered = found.OrderBy(x => x.score).Select(x => (x.name, x.ip)).ToList();
        bool changed = ordered.Count != lanIps.Count || ordered.Where((x, i) => x.ip != lanIps[i].ip).Any();
        if (changed) { lanIps.Clear(); lanIps.AddRange(ordered); }
    }

    string PrimaryIp => lanIps.Count > 0 ? lanIps[0].ip : "";
    string AddrUrl => string.IsNullOrEmpty(PrimaryIp) ? "" : "http://" + PrimaryIp + ":8787";
    string WebLink => string.IsNullOrEmpty(PrimaryIp) ? "" : "http://" + PrimaryIp + ":8787/";

    // ------------------------------------------------------------------ bridge management
    static string FindRoot()
    {
        var cands = new List<string> { AppContext.BaseDirectory, Environment.CurrentDirectory };
        try { cands.Add(Path.GetDirectoryName(Application.ExecutablePath) ?? ""); } catch { }
        foreach (var c in cands)
        {
            var d = c;
            for (int i = 0; i < 4 && !string.IsNullOrEmpty(d); i++)
            {
                try
                {
                    if (Directory.Exists(Path.Combine(d, "app")) && File.Exists(Path.Combine(d, "app", "server.js"))) return d;
                    if (Directory.Exists(Path.Combine(d, "core", "app"))) return Path.Combine(d, "core");
                } catch { }
                d = Path.GetDirectoryName(d.TrimEnd('\\', '/')) ?? "";
            }
        }
        return "";
    }

    // 精简分发包（只含 exe 与教程）没有 app/voice 文件夹：首次启动时把内嵌运行时解压到 LocalAppData，
    // 后续启动直接复用；配对码 / 设备令牌保存在该目录的 app 下，升级与重装前不会丢失。
    static string RuntimeRoot => Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "StarBox", "core");
    const string RuntimeStamp = "17.0.1-r1";

    bool ExtractBundledRuntime()
    {
        try
        {
            string stampFile = Path.Combine(root, "runtime.version");
            if (File.Exists(stampFile) && File.ReadAllText(stampFile).Trim() == RuntimeStamp
                && File.Exists(Path.Combine(appDir, "server.js")) && File.Exists(Path.Combine(root, "voice", "starvoice_worker.py")))
                return true;
            Directory.CreateDirectory(root);
            using var res = Assembly.GetExecutingAssembly().GetManifestResourceStream("runtime.zip");
            if (res == null) return false;
            using var zip = new ZipArchive(res, ZipArchiveMode.Read);
            zip.ExtractToDirectory(root, true);
            File.WriteAllText(stampFile, RuntimeStamp);
            return File.Exists(Path.Combine(appDir, "server.js"));
        }
        catch { return false; }
    }

    static string? FindNode()
    {
        foreach (var p in new[] {
            @"C:\Program Files\nodejs\node.exe",
            Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles), "nodejs", "node.exe"),
            Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Programs", "nodejs", "node.exe")
        }) if (File.Exists(p)) return p;
        var path = Environment.GetEnvironmentVariable("PATH") ?? "";
        foreach (var d in path.Split(';'))
        {
            try { var p = Path.Combine(d.Trim(), "node.exe"); if (File.Exists(p)) return p; } catch { }
        }
        return null;
    }

    async Task EnsureBridgeAsync()
    {
        try
        {
            bool stampOk = false;
            try
            {
                string sf = Path.Combine(root, "runtime.version");
                stampOk = File.Exists(sf) && File.ReadAllText(sf).Trim() == RuntimeStamp;
            }
            catch { }
            if (!stampOk || !File.Exists(Path.Combine(appDir, "server.js")) || !File.Exists(Path.Combine(root, "voice", "starvoice_worker.py")))
            {
                bool ok = await Task.Run(ExtractBundledRuntime);
                if (!ok) { err = "未找到内置桥接组件，请重新下载 StarBoxBridge.exe"; UpdateDisplays(); Invalidate(); return; }
                Invalidate();
            }
            if (await FetchStatusAsync()) return;
            string? node = FindNode();
            if (node == null) { err = "未找到 Node.js，请先安装 Node.js"; UpdateDisplays(); Invalidate(); return; }
            if (!File.Exists(Path.Combine(appDir, "node_modules", "@grpc", "grpc-js", "build", "src", "index.js")))
            {
                try
                {
                    var psiN = new ProcessStartInfo("cmd.exe", "/c \"\"" + Path.Combine(Path.GetDirectoryName(node)!, "npm.cmd") + "\" install --no-audit --no-fund\"") {
                        WorkingDirectory = appDir, UseShellExecute = false, CreateNoWindow = true, WindowStyle = ProcessWindowStyle.Hidden
                    };
                    var pn = Process.Start(psiN); if (pn != null) await pn.WaitForExitAsync();
                } catch { }
            }
            try
            {
                var log = Path.Combine(appDir, "bridge.log");
                var psi = new ProcessStartInfo("cmd.exe", "/c \"\"" + node + "\" server.js 1>\"" + log + "\" 2>&1\"") {
                    WorkingDirectory = appDir, UseShellExecute = false, CreateNoWindow = true, WindowStyle = ProcessWindowStyle.Hidden
                };
                Process.Start(psi);
            } catch (Exception ex) { err = ex.Message; }
            for (int i = 0; i < 30 && !exiting; i++)
            {
                await Task.Delay(300);
                if (await FetchStatusAsync()) { err = ""; break; }
            }
            if (!bridgeUp && string.IsNullOrEmpty(err)) err = "桥接服务未响应（127.0.0.1:8787）";
        } catch (Exception ex) { err = ex.Message; }
        finally { bridgeStarting = false; UpdateDisplays(); Invalidate(); }
    }

    async Task<bool> FetchStatusAsync()
    {
        try
        {
            using var resp = await http.GetAsync("http://127.0.0.1:8787/api/status");
            if (!resp.IsSuccessStatusCode) { SetBridge(false); UpdateDisplays(); return false; }
            string txt = await resp.Content.ReadAsStringAsync();
            using var doc = JsonDocument.Parse(txt);
            var r = doc.RootElement;
            SetBridge(true); err = "";
            bridgeVer = r.TryGetProperty("version", out var v) ? (v.GetString() ?? "") : "";
            voiceReady = r.TryGetProperty("voiceReady", out var vr) && vr.ValueKind == JsonValueKind.True;
            voiceStarting = r.TryGetProperty("voiceStarting", out var vs) && vs.ValueKind == JsonValueKind.True;
            voiceError = r.TryGetProperty("voiceError", out var ve) && ve.ValueKind == JsonValueKind.String ? (ve.GetString() ?? "") : "";
            UpdateDisplays();
            return true;
        } catch { SetBridge(false); UpdateDisplays(); return false; }
    }

    void SetBridge(bool up)
    {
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
            lastPoll = DateTime.UtcNow;
            try { await FetchStatusAsync(); } catch { }
            try
            {
                var pf = Path.Combine(appDir, ".pairing");
                if (File.Exists(pf))
                {
                    var c = File.ReadAllText(pf).Trim();
                    if (c.Length > 0 && c != code) code = c;
                }
            } catch { }
            if ((DateTime.UtcNow - lastLanScan).TotalSeconds > 3) RefreshLan();
        }
        if (!string.IsNullOrEmpty(copiedKey) && now - copiedAt > 1.2) copiedKey = "";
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
        switch (key)
        {
            case "copy": CopyText(code, "code"); break;
            case "addr": CopyText(AddrUrl, "addr"); break;
            case "link": CopyText(WebLink, "link"); break;
            case "hide": HideToTray(); break;
        }
    }

    void HideToTray()
    {
        Hide();
        timer.Interval = 500;   // 隐藏到托盘后降低定时器频率，减少后台 CPU/GPU 占用
        if (!hiddenOnce)
        {
            hiddenOnce = true;
            try { tray.ShowBalloonTip(2200, "星盒桥接仍在后台运行", "右下角「显示隐藏的图标」里可再次打开配对码，右键可停止桥接。", ToolTipIcon.Info); } catch { }
        }
    }

    public void ShowFromTray()
    {
        timer.Interval = 16;
        Show(); if (WindowState == FormWindowState.Minimized) WindowState = FormWindowState.Normal;
        Activate(); TopMost = true; TopMost = false; Invalidate();
    }

    void ExitAndStop()
    {
        exiting = true;
        try
        {
            var psi = new ProcessStartInfo("cmd.exe", "/c for /f \"tokens=5\" %P in ('netstat -ano ^| findstr \":8787\" ^| findstr \"LISTENING\"') do taskkill /F /PID %P >nul 2>&1") {
                UseShellExecute = false, CreateNoWindow = true, WindowStyle = ProcessWindowStyle.Hidden
            };
            Process.Start(psi);
        } catch { }
        try { tray.Visible = false; timer.Stop(); bgCache?.Dispose(); foreach (var kv in marqCache) kv.Value.path.Dispose(); marqCache.Clear(); } catch { }
        Application.Exit();
    }

    // ------------------------------------------------------------------ layout / hit testing
    float ScaleK(out float lw, out float lh)
    {
        int cw = Math.Max(1, ClientSize.Width), ch = Math.Max(1, ClientSize.Height);
        float k = cw / 1500f;                 // fixed StarBox 1500-wide logical canvas, 1:1 component proportions
        if (k <= 0.01f) k = 1f;
        lw = cw / k; lh = ch / k;
        return k;
    }

    PointF ToLogical(Point p)
    {
        float k = ScaleK(out _, out _);
        return new PointF(p.X / k, p.Y / k);
    }

    void ComputeLayout(float lw, float lh)
    {
        float M = 28f, topH = 92f, sideW = 340f, gap = 22f;
        rAddr = R(M, M, sideW, topH);
        rLink = R(lw - M - sideW, M, sideW, topH);
        rStar = R(rAddr.Right + gap, M, lw - 2 * M - 2 * sideW - 2 * gap, topH);
        float bh = 82f, bgap = 28f;
        float bw = Math.Min(300f, (lw - 2 * M - bgap) / 2f);
        float by = lh - M - bh;
        rCopy = R((lw - bgap) / 2f - bw, by, bw, bh);
        rHide = R((lw + bgap) / 2f, by, bw, bh);
        float areaTop = rAddr.Bottom + 12f, areaBottom = by - 12f;
        lcx = lw / 2f;
        // 参照图1：中心圈圆心位于「顶栏下沿」与「底部按钮上沿」之间的正中，收紧与顶栏距离；
        // 背景大字与中心圈同心于此，上下边界距离自动相等
        float areaMidTop = rAddr.Bottom;
        float areaMidBottom = rHide.Top;
        lcy = (areaMidTop + areaMidBottom) / 2f;
        float availH = Math.Max(300f, Math.Min(lcy - rAddr.Bottom, rHide.Top - lcy - 62f) * 2f);
        ringSize = Math.Min(520f, Math.Min(lw * 0.36f, availH * 0.72f));
        if (ringSize < 300f) ringSize = 300f;
    }

    string Hit(PointF p)
    {
        float k = ScaleK(out float lw, out float lh);
        ComputeLayout(lw, lh);
        if (rCopy.Contains(p)) return "copy";
        if (rHide.Contains(p)) return "hide";
        if (rAddr.Contains(p)) return string.IsNullOrEmpty(AddrUrl) ? "" : "addr";
        if (rLink.Contains(p)) return string.IsNullOrEmpty(WebLink) ? "" : "link";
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
        EnsureBackground(k, lw, lh, ClientSize.Width, ClientSize.Height);
        if (bgCache != null) g.DrawImageUnscaled(bgCache, 0, 0);
        var st = g.Save();
        g.ScaleTransform(k, k);
        ComputeLayout(lw, lh);
        DrawScene(g, lw, lh, t);
        g.Restore(st);
    }

    void DrawScene(Graphics g, float lw, float lh, double t)
    {
        ComputeLayout(lw, lh);
        // 1) giant marquee on the horizontal centre line, behind the radar
        DrawGiantMarquee(g, lw, lh, t);
        // 2) exact StarBox player/ship centre radar rings
        DrawRadar(g, lcx, lcy, ringSize, t);
        // 3) inner disc content: pairing code or ERROR
        DrawCenterContent(g, ringSize, t);
        // 4) top bar: copy network address / voice link star bar / copy web link
        DrawTopAction(g, rAddr, "复制网络地址", "COPY NETWORK ADDRESS", "addr", string.IsNullOrEmpty(AddrUrl), t);
        DrawStarBar(g, rStar, t);
        DrawTopAction(g, rLink, "复制网页版链接", "COPY WEB LINK", "link", string.IsNullOrEmpty(WebLink), t);
        // 5) bottom row: equal-size StarBox buttons
        DrawStarButton(g, rCopy, copiedKey == "code" ? "已复制 ✓" : "复制配对码", true, "copy", string.IsNullOrEmpty(code), t);
        DrawStarButton(g, rHide, "隐藏至托盘", false, "hide", false, t);
        // 6) offline reason bubble
        if (!bridgeUp) DrawReasonBubble(g, lw, lh, t);
        // subtle version footer
        string ver = string.IsNullOrEmpty(bridgeVer) ? "17.0.1" : bridgeVer;
        Str(g, "STARBOX BRIDGE " + ver, lw / 2f, lh - 10f, 10f, Al(C_DIM2, 0.75f), FontStyle.Bold, StringAlignment.Center, "Arial Narrow");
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
        double speed = lw * 0.024;                  // 略快于原版 0.020 W/s
        float off = (float)(((t * speed) % unit + unit) % unit);
        float breath = 0.5f + 0.5f * (float)Math.Sin(t / 8.4 * Math.PI * 2);
        using var b = new SolidBrush(Al(baseCol, 0.30f + 0.10f * breath));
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
        float beat = 0.5f + 0.5f * (float)Math.Sin(t / 0.72);
        // halo (identical to emblemHalo)
        using (var path = new GraphicsPath())
        {
            float hr = size * 0.62f;
            path.AddEllipse(cx - hr, cy - hr, hr * 2, hr * 2);
            using var pgb = new PathGradientBrush(path) {
                CenterColor = Al(C_MINT, (120 + 95 * beat) / 255f),
                SurroundColors = new[] { Al(C_MINT, 0f) },
                CenterPoint = new PointF(cx, cy)
            };
            g.FillPath(pgb, path);
        }
        float outer = size * 0.50f;
        CircleLine(g, cx, cy, size * 0.41f, Al(C_MINT, 44 / 255f), 1.1f);
        CircleLine(g, cx, cy, outer, Al(C_MINT, 72 / 255f), 1.2f);
        // 72 ticks: two batched paths just like Canvas
        for (int pass = 0; pass < 2; pass++)
        {
            bool major = pass == 0;
            using var path = new GraphicsPath();
            for (int i = 0; i < 72; i++)
            {
                if ((i % 6 == 0) != major) continue;
                double a = i * Math.PI / 36.0;
                float r0 = outer - (major ? size * 0.030f : size * 0.012f);
                float ca = (float)Math.Cos(a), sa = (float)Math.Sin(a);
                path.AddLine(cx + ca * r0, cy + sa * r0, cx + ca * outer, cy + sa * outer);
            }
            using var p = new Pen(Al(C_MINT, (major ? 120 : 60) / 255f), major ? 1.6f : 1f);
            g.DrawPath(p, path);
        }
        // 4 breathing sonar rings
        for (int i = 0; i < 4; i++)
        {
            double ph = ((t / 7.2) + i / 4.0) % 1.0;
            float R = size * (0.335f + 0.165f * (float)ph);
            float alpha = 190f * (float)Math.Pow(1 - ph, 1.6);
            if (alpha <= 2) continue;
            CircleLine(g, cx, cy, R, Al(C_MINT, alpha / 255f), 1.7f);
            CircleLine(g, cx, cy, R + 2.5f, Al(C_MINT, alpha / 4 / 255f), 4.5f);
        }
        // rotating radar sweep wedge (18 slices)
        float sweep = (float)(((t / 9.5) % 1.0) * 360.0);
        const int slices = 18;
        for (int k = 0; k < slices; k++)
        {
            float f = (k + 1f) / slices;
            ArcLine(g, cx, cy, size * 0.33f, sweep - 78 + k * 78f / slices, 78f / slices + 0.6f, Al(C_MINT, 58 * f * f / 255f), 2f);
        }
        double la = sweep * Math.PI / 180.0;
        float nx1 = cx + (float)Math.Cos(la) * size * 0.14f, ny1 = cy + (float)Math.Sin(la) * size * 0.14f;
        float nx2 = cx + (float)Math.Cos(la) * outer, ny2 = cy + (float)Math.Sin(la) * outer;
        PenLine(g, Al(C_SKY, 115 / 255f), 1.2f, new PointF(nx1, ny1), new PointF(nx2, ny2));
        Dot(g, nx2, ny2, 2.6f, Al(Mix(C_SKY, C_CREAM, 0.45f), 190 / 255f));
        ArcLine(g, cx, cy, size * 0.33f, sweep - 16, 16, Al(Mix(C_MINT, C_CREAM, 0.4f), 170 / 255f), 2.6f);
        ArcLine(g, cx, cy, size * 0.33f, sweep - 36, 20, Al(C_MINT, 80 / 255f), 2f);
        // orbiting arcs
        float orbit = -(float)(((t / 16.0) % 1.0) * 360.0);
        for (int i = 0; i < 12; i++)
        {
            int al = i % 3 == 0 ? 92 : 40;
            ArcLine(g, cx, cy, size * 0.452f, orbit + i * 30, i % 3 == 0 ? 10 : 5, Al(C_MINT, al / 255f), 1.8f);
        }
        // inner rings
        CircleLine(g, cx, cy, size * 0.325f, Al(C_MINT, 235 / 255f), 2f);
        CircleLine(g, cx, cy, size * 0.298f, Al(C_MINT, 105 / 255f), 1f);
    }

    void DrawCenterContent(Graphics g, float size, double t)
    {
        float dr = size * 0.298f;
        // inner disc masks the marquee so code / ERROR stays perfectly legible
        using (var b = new SolidBrush(Al(C_BG0, 0.94f))) g.FillEllipse(b, lcx - dr, lcy - dr, dr * 2, dr * 2);
        using (var b2 = new SolidBrush(Al(C_PANEL, 0.55f))) g.FillEllipse(b2, lcx - dr * 0.86f, lcy - dr * 0.86f, dr * 1.72f, dr * 1.72f);
        CircleLine(g, lcx, lcy, dr, Al(C_MINT, 235 / 255f), 2f);
        if (!bridgeUp)
        {
            Str(g, "桥接未连接", lcx, lcy - dr * 0.44f, 15f, Al(C_RED, 0.96f), FontStyle.Bold, StringAlignment.Center);
            StrShadow(g, "ERROR", lcx, lcy + 4f, size * 0.185f, C_RED, C_RED, FontStyle.Bold, StringAlignment.Center, "Arial Narrow");
            Str(g, "BRIDGE OFFLINE", lcx, lcy + dr * 0.58f, 11.5f, Al(C_DIM, 0.85f), FontStyle.Bold, StringAlignment.Center, "Arial Narrow");
            return;
        }
        Str(g, "配对码  PAIRING CODE", lcx, lcy - dr * 0.44f, 14.5f, Al(C_MINT, 0.96f), FontStyle.Bold, StringAlignment.Center);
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
            Str(g, "已复制 ✓", lcx, lcy + dr * 0.60f, 13f, C_MINT, FontStyle.Bold, StringAlignment.Center);
        else
            Str(g, "点击复制配对码", lcx, lcy + dr * 0.60f, 12f, Al(C_DIM, 0.88f), FontStyle.Regular, StringAlignment.Center);
    }

    void DrawTopAction(Graphics g, RectangleF r, string title, string sub, string key, bool disabled, double t)
    {
        bool isHot = hot == key && !disabled, isPress = pressed == key && !disabled;
        var st = PressTransform(g, r, key, isPress, 0.012f, 1.2f);
        bool copied = copiedKey == key;
        Bevel(g, r, 16f, Al(isPress ? C_PANEL2 : (isHot ? Mix(C_PANEL, C_PANEL2, 0.65f) : C_PANEL), 0.88f),
            Al(copied ? C_MINT : (isHot ? C_MINT : C_LINE2), copied ? 0.95f : (isHot ? 0.9f : 0.62f)), isHot || copied ? 2.2f : 1.5f);
        // accent bar
        using (var b = new SolidBrush(Al(disabled ? C_DIM2 : C_MINT, disabled ? 0.55f : 0.9f))) g.FillRectangle(b, r.X + 12, r.Y + 18, 4.5f, r.Height - 36);
        // copy glyph
        DrawCopyGlyph(g, r.X + 28, r.Y + 27, 26f, Al(disabled ? C_DIM2 : (copied ? C_MINT : C_SKY), disabled ? 0.55f : 0.95f));
        Color tc = disabled ? Al(C_DIM, 0.75f) : C_CREAM;
        Str(g, title, r.X + 66, r.Y + 36, 23f, tc, FontStyle.Bold, StringAlignment.Near, "Microsoft YaHei UI", r.Width - 150f);
        Str(g, sub, r.X + 67, r.Y + 64, 11f, Al(disabled ? C_DIM2 : C_DIM, 0.9f), FontStyle.Bold, StringAlignment.Near, "Arial Narrow");
        string right = copied ? "已复制 ✓" : (disabled ? "不可用" : (isHot ? "点击复制" : ""));
        if (right.Length > 0)
            Str(g, right, r.Right - 18, r.Y + 46, 12.5f, copied ? C_MINT : Al(C_DIM, 0.82f), FontStyle.Bold, StringAlignment.Far);
        g.Restore(st);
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
        float redK = Math.Clamp(themeK, 0f, 1f);
        if (!bridgeUp) redK = Math.Max(redK, 0.35f);
        Color starCol = Mix(C_GLOW, C_RED_GLOW, redK);
        float pulse = 0.5f + 0.5f * (float)Math.Sin(t * 2.6);
        float glowA = 0.82f + 0.18f * pulse;
        using (var path = BevelPath(r, 16f))
        {
            using (var fill = new SolidBrush(Al(Mix(C_PANEL, starCol, 0.17f), 0.92f))) g.FillPath(fill, path);
            // 外层柔和荧光（由宽到窄叠加）
            using (var p1 = new Pen(Al(starCol, 0.055f * glowA), 22f) { LineJoin = LineJoin.Miter }) g.DrawPath(p1, path);
            using (var p2 = new Pen(Al(starCol, 0.13f * glowA), 12f) { LineJoin = LineJoin.Miter }) g.DrawPath(p2, path);
            using (var p3 = new Pen(Al(starCol, 0.28f * glowA), 5.5f) { LineJoin = LineJoin.Miter }) g.DrawPath(p3, path);
            using (var p4 = new Pen(Al(starCol, 0.98f), 2.4f) { LineJoin = LineJoin.Miter }) g.DrawPath(p4, path);
            // 内侧高光细线
            var inner = new RectangleF(r.X + 4f, r.Y + 4f, r.Width - 8f, r.Height - 8f);
            using var ipath = BevelPath(inner, 13f);
            using var p5 = new Pen(Al(starCol, 0.24f), 1f);
            g.DrawPath(p5, ipath);
        }
        using (var b = new SolidBrush(Al(starCol, 0.92f))) g.FillRectangle(b, r.X + 12, r.Y + 18, 4.5f, r.Height - 36);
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

    void DrawReasonBubble(Graphics g, float lw, float lh, double t)
    {
        string reason = bridgeStarting ? "桥接服务正在启动，请稍候…" : (string.IsNullOrEmpty(err) ? "桥接服务未连接，请确认 Node.js 已安装且 8787 端口可用" : err);
        if (reason.Length > 64) reason = reason.Substring(0, 63) + "…";
        string text = "原因：" + reason;
        float px = 14f;
        var f = GetFont("Microsoft YaHei UI", px, FontStyle.Regular);
        float maxW = Math.Min(680f, lw - 120f);
        float tw = g.MeasureString(text, f).Width;
        float bw = Math.Min(maxW, tw + 44f), bh = 42f;
        float cx = lcx, top = lcy + ringSize * 0.5f + 16f;
        if (top + bh > rHide.Top - 8f) top = rHide.Top - 12f - bh;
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
}
