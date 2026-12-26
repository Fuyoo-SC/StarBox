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
using System.Text.Json;
using System.Text.RegularExpressions;
using System.Threading;
using System.Threading.Tasks;
using System.Windows.Forms;
using System.Runtime.InteropServices;
using StarBoxUI;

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

    readonly string root, appDir;
    readonly System.Windows.Forms.Timer timer = new() { Interval = 16 };
    readonly HttpClient http = new() { Timeout = TimeSpan.FromMilliseconds(900) };
    readonly NotifyIcon tray = new();
    readonly Icon appIcon;
    bool maxed, borderHover; Rectangle normalBounds;
    string tbHot = "";
    string closeMode = "ask";   // ask / exit / tray：三选一，始终由底部对应按钮高亮指示当前关闭行为
    GraphicsPath? pathExit, pathMin, pathAsk;
    float btnY0, btnY1;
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
        // 17.0.6 修复：桥接运行时只认 LocalAppData\StarBox\core，不再从 exe/当前目录向上找
        // 源码目录或旧版本目录里的 app，避免复用到另一套运行时与另一套令牌（桌面端 401）。
        root = RuntimeRoot;
        appDir = Path.Combine(root, "app");
        Text = "星盒 StarBox 桥接";
        try { appIcon = Icon.ExtractAssociatedIcon(Application.ExecutablePath) ?? SystemIcons.Application; Icon = appIcon; } catch { appIcon = SystemIcons.Application; }
        AutoScaleMode = AutoScaleMode.None;
        ClientSize = new Size(1324, 794);
        MinimumSize = new Size(1040, 660);
        FormBorderStyle = FormBorderStyle.None;
        MaximizeBox = true;
        MinimizeBox = true;
        StartPosition = FormStartPosition.CenterScreen;
        BackColor = C_BG0;
        DoubleBuffered = true;
        KeyPreview = true;
        normalBounds = Bounds;
        LoadClosePolicy();
        SetStyle(ControlStyles.AllPaintingInWmPaint | ControlStyles.OptimizedDoubleBuffer | ControlStyles.UserPaint | ControlStyles.ResizeRedraw, true);
        Font = new Font("Microsoft YaHei UI", 9f, FontStyle.Regular, GraphicsUnit.Point);

        tray.Icon = appIcon;
        tray.Text = "星盒 StarBox 桥接";
        // 17.0.6Beta v4：托盘图标左右键 —— MouseUp + MouseClick 去重并延迟 80ms，修复任务栏图标点不动/菜单拉不出
        long lastTrayClick = 0;
        Action<MouseButtons> onTray = btn =>
        {
            long nt = Environment.TickCount64;
            if (nt - lastTrayClick < 250) return;
            lastTrayClick = nt;
            System.Threading.Tasks.Task.Delay(80).ContinueWith(_ =>
            {
                try { if (!IsDisposed && IsHandleCreated) BeginInvoke((Action)(() => { if (IsDisposed) return; HandleTrayClick(btn); })); } catch { }
            });
        };
        tray.MouseUp += (_, e) => onTray(e.Button);
        tray.MouseClick += (_, e) => onTray(e.Button);
        tray.DoubleClick += (_, _) => ShowFromTray();
        tray.Visible = true;

        timer.Tick += (_, _) => OnTick();
        timer.Start();
        StartSoundPipe();
        Shown += async (_, _) => { enterAt = Now; RefreshLan(); await EnsureBridgeAsync(); };

        KeyDown += (_, e) =>
        {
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
                if (h == "min") { HideToTray(); return; }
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
        NetworkChange.NetworkAddressChanged += (_, _) =>
        {
            try { BeginInvoke(new Action(() => { RefreshLan(); Invalidate(); })); } catch { }
        };
        Resize += (_, _) => { bgCache?.Dispose(); bgCache = null; Invalidate(); };
    }

    // ------------------------------------------------------------------ close policy / native titlebar
    static string PolicyFile => Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "StarBox", "bridge-close-policy.txt");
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
    void SaveClosePolicy()
    {
        try
        {
            Directory.CreateDirectory(Path.GetDirectoryName(PolicyFile)!);
            File.WriteAllText(PolicyFile, "ask=" + (closeMode == "ask" ? "1" : "0") + "\nremember=" + (closeMode == "ask" ? "" : closeMode) + "\n");
        }
        catch { }
    }
    void RequestCloseAction()
    {
        if (closeMode == "ask")
        {
            using var dlg = new CloseChoiceDialog("桥接", "星盒桥接", C_MINT, false);
            dlg.ShowDialog(this);
            var action = dlg.Action;
            if (action != "exit" && action != "tray") return;
            if (dlg.Remember) { closeMode = action; SaveClosePolicy(); Invalidate(); }
            if (action == "exit") ExitAndStop(); else HideToTray();
        }
        else
        {
            if (closeMode == "exit") ExitAndStop(); else HideToTray();
        }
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
            g.DrawString("星盒 StarBox 桥接", f, b, new RectangleF(16, 0, W - 160, T), sf);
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
    // 精简分发包（只含 exe 与教程）没有 app/voice 文件夹：首次启动时把内嵌运行时解压到 LocalAppData，
    // 后续启动直接复用；配对码 / 设备令牌保存在该目录的 app 下，升级与重装前不会丢失。
    // 17.0.6 修复：运行时根目录固定为 LocalAppData\StarBox\core，不再从 exe/当前目录向上查找
    // app\server.js —— 否则在源码目录 / 其它版本目录里运行时会复用旧运行时与旧配对码，
    // 桌面端读到另一套 .device-token 后 /api/ping 返回 401 → 显示「无法连接桥接」。
    static string RuntimeRoot => Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "StarBox", "core");

    // 内嵌 runtime.zip 带 runtime.stamp（版本号 + 内容指纹），每次重新构建都会变化；
    // 修复同一版本号（17.0.6Beta）下升级 v4→v5 仍复用旧运行时的问题。
    static readonly Lazy<string> BundledStampLazy = new(() =>
    {
        try
        {
            using var res = Assembly.GetExecutingAssembly().GetManifestResourceStream("runtime.zip");
            if (res != null)
            {
                using var zip = new ZipArchive(res, ZipArchiveMode.Read);
                var e = zip.GetEntry("runtime.stamp");
                if (e != null)
                {
                    using var sr = new StreamReader(e.Open(), Encoding.UTF8);
                    var s = sr.ReadToEnd().Trim();
                    if (s.Length > 0) return s;
                }
            }
        }
        catch { }
        return "17.0.6Beta";
    });
    string RuntimeStamp => BundledStampLazy.Value;
    string lastExtractError = "";
    bool statusReachable;
    string statusStamp = "";

    bool RuntimeReady()
    {
        try
        {
            string stampFile = Path.Combine(root, "runtime.version");
            return File.Exists(stampFile) && File.ReadAllText(stampFile).Trim() == RuntimeStamp
                && File.Exists(Path.Combine(appDir, "server.js"))
                && File.Exists(Path.Combine(root, "voice", "starvoice_worker.py"));
        }
        catch { return false; }
    }

    // 停掉占用 8787 的旧桥接 / 其它目录里的桥接（连同它启动的语音子进程）：
    // 既避免旧进程锁住运行时文件导致解压失败，也避免旧令牌导致桌面端 401。
    static void StopStaleBridge()
    {
        try
        {
            var psi = new ProcessStartInfo("netstat.exe", "-ano -p tcp") {
                RedirectStandardOutput = true, UseShellExecute = false, CreateNoWindow = true, StandardOutputEncoding = Encoding.UTF8
            };
            using var p = Process.Start(psi);
            if (p != null)
            {
                string output = p.StandardOutput.ReadToEnd();
                try { p.WaitForExit(1500); } catch { }
                int self = Environment.ProcessId;
                var pids = new HashSet<int>();
                foreach (var raw in output.Split('\n'))
                {
                    var line = raw.Trim();
                    if (line.Length == 0 || !line.Contains("LISTENING")) continue;
                    var m = Regex.Match(line, @":8787\s+\S+\s+LISTENING\s+(\d+)\s*$");
                    if (m.Success && int.TryParse(m.Groups[1].Value, out int pid) && pid > 4 && pid != self) pids.Add(pid);
                }
                foreach (int pid in pids)
                {
                    try
                    {
                        using var proc = Process.GetProcessById(pid);
                        proc.Kill(true);
                        try { proc.WaitForExit(1500); } catch { }
                    }
                    catch { }
                }
            }
        }
        catch { }
    }

    bool ExtractBundledRuntime()
    {
        lastExtractError = "";
        for (int attempt = 0; attempt < 3; attempt++)
        {
            try
            {
                if (RuntimeReady()) return true;
                Directory.CreateDirectory(root);
                using var res = Assembly.GetExecutingAssembly().GetManifestResourceStream("runtime.zip");
                if (res == null) { lastExtractError = "内嵌运行时缺失"; return false; }
                using var zip = new ZipArchive(res, ZipArchiveMode.Read);
                zip.ExtractToDirectory(root, true);
                File.WriteAllText(Path.Combine(root, "runtime.version"), RuntimeStamp);
                if (RuntimeReady()) return true;
                lastExtractError = "解压后缺少 server.js";
            }
            catch (Exception ex)
            {
                lastExtractError = ex.Message;
                try { StopStaleBridge(); } catch { }
                Thread.Sleep(350);
            }
        }
        return false;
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
            bridgeStarting = true;
            err = "";
            if (!RuntimeReady())
            {
                // 先停掉占用 8787 的旧桥接 / 其它目录里的桥接，避免文件被锁 + 令牌错位
                StopStaleBridge();
                await Task.Delay(250);
                bool ok = await Task.Run(ExtractBundledRuntime);
                if (!ok)
                {
                    err = "内置桥接组件解压失败：" + (string.IsNullOrEmpty(lastExtractError) ? "请关闭旧版桥接后重试，或重新下载 StarBoxBridge.exe" : lastExtractError);
                    UpdateDisplays(); Invalidate(); return;
                }
                Invalidate();
            }
            if (await FetchStatusAsync()) return;   // 已是当前运行时指纹且可用
            if (statusReachable)
            {
                // 8787 有响应但运行时指纹不符（旧版或其它目录里的桥接）：强制切换
                err = "检测到旧版桥接占用 8787，正在切换到当前版本…";
                UpdateDisplays(); Invalidate();
                StopStaleBridge();
                await Task.Delay(450);
                if (await FetchStatusAsync()) return;
            }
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
            err = "";
            try
            {
                var log = Path.Combine(appDir, "bridge.log");
                var psi = new ProcessStartInfo("cmd.exe", "/c \"\"" + node + "\" server.js 1>\"" + log + "\" 2>&1\"") {
                    WorkingDirectory = appDir, UseShellExecute = false, CreateNoWindow = true, WindowStyle = ProcessWindowStyle.Hidden
                };
                psi.Environment["STARBOX_RUNTIME_STAMP"] = RuntimeStamp;
                Process.Start(psi);
            } catch (Exception ex) { err = ex.Message; }
            for (int i = 0; i < 40 && !exiting; i++)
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
            if (!resp.IsSuccessStatusCode) { statusReachable = false; statusStamp = ""; SetBridge(false); UpdateDisplays(); return false; }
            string txt = await resp.Content.ReadAsStringAsync();
            using var doc = JsonDocument.Parse(txt);
            var r = doc.RootElement;
            statusReachable = true;
            statusStamp = r.TryGetProperty("runtimeStamp", out var rs) && rs.ValueKind == JsonValueKind.String ? (rs.GetString() ?? "") : "";
            if (!string.Equals(statusStamp, RuntimeStamp, StringComparison.Ordinal))
            {
                // 监听的不是当前内嵌运行时（例如别的目录残留的旧桥接）：不能算已连接
                SetBridge(false); UpdateDisplays(); return false;
            }
            bridgeVer = r.TryGetProperty("version", out var v) ? (v.GetString() ?? "") : "";
            voiceReady = r.TryGetProperty("voiceReady", out var vr) && vr.ValueKind == JsonValueKind.True;
            voiceStarting = r.TryGetProperty("voiceStarting", out var vs) && vs.ValueKind == JsonValueKind.True;
            voiceError = r.TryGetProperty("voiceError", out var ve) && ve.ValueKind == JsonValueKind.String ? (ve.GetString() ?? "") : "";
            SetBridge(true); err = "";
            UpdateDisplays();
            return true;
        } catch { statusReachable = false; statusStamp = ""; SetBridge(false); UpdateDisplays(); return false; }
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
            case "exit": closeMode = "exit"; SaveClosePolicy(); Invalidate(); break;
            case "min": closeMode = "tray"; SaveClosePolicy(); Invalidate(); break;
            case "ask": closeMode = "ask"; SaveClosePolicy(); Invalidate(); break;
        }
    }

    // ------------------------------------------------------------------ 按键音效（由移动端选择「电脑」播放源时调用）
    [DllImport("winmm.dll", CharSet = CharSet.Unicode)] static extern bool PlaySound(IntPtr psz, IntPtr hmod, uint flags);
    [DllImport("winmm.dll", CharSet = CharSet.Unicode)] static extern int mciSendString(string cmd, StringBuilder? ret, int retLen, IntPtr hwnd);
    static readonly object soundLock = new();
    GCHandle soundWavPin; // PlaySound 异步播放内存 WAV 期间必须保持缓冲区固定，不能被 GC 移动或回收
    byte[]? customWavBytes;
    bool customReady, customUsesMci;
    string customPath = "";
    string soundExt = ".mp3";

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
                if (kind >= 1 && kind <= 4) { PlayPresetSound(kind, vol); return; }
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
                }
            }
        }
        catch { }
    }

    static byte[] BuildToneWav(int kind, int vol)
    {
        const int sr = 44100;
        float dur, decay; int wave;
        switch (kind)
        {
            case 1: dur = 0.055f; decay = 55f; wave = 1; break;
            case 2: dur = 0.095f; decay = 22f; wave = 2; break;
            case 3: dur = 0.060f; decay = 62f; wave = 3; break;
            default: dur = 0.280f; decay = 11f; wave = 4; break;
        }
        int n = (int)(sr * dur);
        byte[] wav = new byte[44 + n * 2];
        void W(int off, uint v) { wav[off] = (byte)v; wav[off + 1] = (byte)(v >> 8); wav[off + 2] = (byte)(v >> 16); wav[off + 3] = (byte)(v >> 24); }
        void W16(int off, int v) { wav[off] = (byte)v; wav[off + 1] = (byte)(v >> 8); }
        System.Text.Encoding.ASCII.GetBytes("RIFF").CopyTo(wav, 0); W(4, (uint)(36 + n * 2));
        System.Text.Encoding.ASCII.GetBytes("WAVEfmt ").CopyTo(wav, 8); W(16, 16); W16(20, 1); W16(22, 1); W(24, sr); W(28, sr * 2); W16(32, 2); W16(34, 16);
        System.Text.Encoding.ASCII.GetBytes("data").CopyTo(wav, 36); W(40, (uint)(n * 2));
        float amp = 0.55f * vol / 100f; double phase = 0;
        for (int i = 0; i < n; i++)
        {
            // 去掉开头 120 采样(约 2.7ms)的静音斜坡并从第 0.25 采样起振：按下即刻出声
            float t = (i + 0.25f) / (float)sr;
            float env = (float)Math.Exp(-decay * t);
            if (i > n - 240) env *= (n - i) / 240f;
            float s;
            if (wave == 1) s = (float)(Math.Sin(2 * Math.PI * 1900f * t) * 0.7 + Math.Sin(2 * Math.PI * 2800f * t) * 0.3);
            else if (wave == 2) { double f = 360 + (1080 - 360) * (t / dur); phase += 2 * Math.PI * f / sr; s = (float)Math.Sin(phase); }
            else if (wave == 3) { double sq = Math.Sin(2 * Math.PI * 420f * t); s = (float)((sq >= 0 ? 1.0 : -1.0) * 0.35 + Math.Sin(2 * Math.PI * 840f * t) * 0.45 + Math.Sin(2 * Math.PI * 2100f * t) * 0.2); }
            else s = (float)((Math.Sin(2 * Math.PI * 880f * t) + Math.Sin(2 * Math.PI * 1109f * t) + Math.Sin(2 * Math.PI * 1319f * t)) / 3f);
            int smp = (int)(Math.Max(-1f, Math.Min(1f, s * amp * env)) * 32767f);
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
            var dir = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "StarBox");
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
        Hide();
        timer.Interval = 500;   // 隐藏到托盘后降低定时器频率，减少后台 CPU/GPU 占用
        if (!hiddenOnce)
        {
            hiddenOnce = true;
            try { tray.ShowBalloonTip(2200, "星盒桥接仍在后台运行", "单击托盘里的星盒图标可再次打开桥接；右键图标可退出桥接。", ToolTipIcon.Info); } catch { }
        }
    }

    public void ShowFromTray()
    {
        timer.Interval = 16;
        Show(); if (WindowState == FormWindowState.Minimized) WindowState = FormWindowState.Normal;
        try { TopMost = true; TopMost = false; } catch { }
        Activate();
        try { Win32Tray.SetForegroundWindow(Handle); } catch { }
        Invalidate();
    }

    void HandleTrayClick(MouseButtons btn)
    {
        if (btn == MouseButtons.Left) ShowFromTray();
        else if (btn == MouseButtons.Right)
        {
            try { var pm = new DarkPopupMenu(new[] { new MenuEntry("退出", false, ExitAndStop) }); pm.ShowUpperLeftOf(Cursor.Position); } catch { }
        }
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
        rStar = R(rAddr.Right + gap, M, lw - 2 * M - 2 * sideW - 2 * gap, topH);
        // 17.0.4-r2：底部三段正梯形按钮组（左梯形 + 中间倒梯形 + 右梯形），比速度表小并保持底部边距 M
        float bh = 66f;
        btnY1 = lh - M;
        btnY0 = btnY1 - bh;
        float cx = lw / 2f;
        // 三段按钮之间留出清晰隔断：顶部间隔 12，底部间隔 16
        var topL = new PointF(cx - 242f, btnY0); var topR = new PointF(cx + 242f, btnY0);
        var botL = new PointF(cx - 259f, btnY1); var botR = new PointF(cx + 259f, btnY1);
        pathExit?.Dispose(); pathMin?.Dispose(); pathAsk?.Dispose();
        pathExit = new GraphicsPath();
        pathExit.AddPolygon(new[] { topL, new PointF(cx - 118f, btnY0), new PointF(cx - 85f, btnY1), botL });
        pathAsk = new GraphicsPath();
        pathAsk.AddPolygon(new[] { new PointF(cx + 118f, btnY0), topR, botR, new PointF(cx + 85f, btnY1) });
        pathMin = new GraphicsPath();
        pathMin.AddPolygon(new[] { new PointF(cx - 106f, btnY0), new PointF(cx + 106f, btnY0), new PointF(cx + 69f, btnY1), new PointF(cx - 69f, btnY1) });
        lcx = lw / 2f;
        // 中心圈位于「顶栏下沿」与「底部按钮组（含最小化上方小标签）上沿」之间的正中；背景大字与中心圈同心
        float areaMidTop = rAddr.Bottom;
        float areaMidBottom = btnY0 - 52f;
        lcy = (areaMidTop + areaMidBottom) / 2f;
        float availH = Math.Max(300f, Math.Min(lcy - rAddr.Bottom, btnY0 - lcy - 62f) * 2f);
        ringSize = Math.Min(520f, Math.Min(lw * 0.36f, availH * 0.72f));
        if (ringSize < 300f) ringSize = 300f;
    }

    string Hit(PointF p)
    {
        float k = ScaleK(out float lw, out float lh);
        ComputeLayout(lw, lh);
        if (pathExit != null && pathExit.IsVisible(p)) return "exit";
        if (pathMin != null && pathMin.IsVisible(p)) return "min";
        if (pathAsk != null && pathAsk.IsVisible(p)) return "ask";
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
        // 2) exact StarBox player/ship centre radar rings
        DrawRadar(g, lcx, lcy, ringSize, t);
        // 3) inner disc content: pairing code or ERROR
        DrawCenterContent(g, ringSize, t);
        // 4) top bar: copy network address / voice link star bar / copy web link
        DrawTopAction(g, rAddr, "复制网络地址", "COPY NETWORK ADDRESS", "addr", string.IsNullOrEmpty(AddrUrl), t);
        DrawStarBar(g, rStar, t);
        DrawTopAction(g, rLink, "复制网页版链接", "COPY WEB LINK", "link", string.IsNullOrEmpty(WebLink), t);
        // 5) bottom row: 左梯形 + 中间倒梯形 + 右梯形（参照载具速度表的位置/圆角斜切风格，但整体更小）
        DrawBottomTrapezoids(g, t);
        // 6) offline reason bubble
        if (!bridgeUp) DrawReasonBubble(g, lw, lh, t);
        // subtle version footer
        string ver = string.IsNullOrEmpty(bridgeVer) ? "17.0.6Beta" : bridgeVer;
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

    void DrawBottomTrapezoids(Graphics g, double t)
    {
        if (pathExit == null || pathMin == null || pathAsk == null) return;
        DrawTrap(g, pathExit, "exit", "退出", "EXIT", closeMode == "exit", t);
        DrawTrap(g, pathMin, "min", "最小化", "MINIMIZE", closeMode == "tray", t);
        DrawTrap(g, pathAsk, "ask", "每次询问", closeMode == "ask" ? "ASK · ON" : "ASK · OFF", closeMode == "ask", t);
        // 最小化按钮正上方的正梯形小标签：仅作说明，不可点击、不参与命中与悬停高亮
        float lx = lcx, lBottom = btnY0 - 12f, lTop = lBottom - 30f;
        using var lp = new GraphicsPath();
        lp.AddPolygon(new[] { new PointF(lx - 54f, lTop), new PointF(lx + 54f, lTop), new PointF(lx + 66f, lBottom), new PointF(lx - 66f, lBottom) });
        using (var lb = new SolidBrush(Al(Mix(C_PANEL, C_BG0, 0.25f), 0.92f))) g.FillPath(lb, lp);
        using (var lpen = new Pen(Al(C_LINE2, 0.72f), 1.2f) { LineJoin = LineJoin.Miter }) g.DrawPath(lpen, lp);
        Str(g, "关闭界面时", lx, (lTop + lBottom) / 2f - 0.5f, 12.5f, Al(C_CREAM, 0.86f), FontStyle.Bold, StringAlignment.Center, "Microsoft YaHei UI", 116f);
    }

    void DrawTrap(Graphics g, GraphicsPath path, string key, string label, string sub, bool active, double t)
    {
        bool hov = hot == key, pr = pressed == key;
        var bounds = path.GetBounds();
        var st = PressTransform(g, bounds, key, pr, 0.03f, 2f);
        Color fill1, fill2, stroke;
        if (key == "exit")
        {
            fill1 = Mix(C_PANEL2, C_RED, active ? (hov ? 0.38f : 0.30f) : (hov ? 0.28f : 0.16f));
            fill2 = Mix(C_PANEL, C_RED, active ? (hov ? 0.30f : 0.22f) : (hov ? 0.20f : 0.10f));
            stroke = active ? Mix(C_RED, C_CREAM, hov ? 0.32f : 0.20f) : Mix(C_RED, C_CREAM, hov ? 0.25f : 0.05f);
        }
        else if (active)
        {
            fill1 = Mix(C_PANEL2, C_MINT, hov ? 0.34f : 0.26f); fill2 = Mix(C_PANEL, C_MINT, hov ? 0.24f : 0.16f);
            stroke = C_MINT;
        }
        else
        {
            fill1 = Mix(C_PANEL2, C_PANEL, 0.45f); fill2 = Mix(C_PANEL, C_BG0, 0.20f);
            stroke = hov ? Mix(C_MINT, C_LINE2, 0.25f) : Mix(C_LINE2, C_CREAM, 0.10f);
        }
        if (hov || active)
        {
            using var glow = new Pen(Al(key == "exit" ? C_RED : C_MINT, active ? 0.18f : 0.13f), 10f) { LineJoin = LineJoin.Miter };
            g.DrawPath(glow, path);
        }
        using (var lg = new LinearGradientBrush(bounds, Al(fill1, 0.95f), Al(fill2, 0.94f), 90f)) g.FillPath(lg, path);
        using (var pen = new Pen(Al(stroke, hov || active ? 0.98f : 0.82f), hov || active ? 2.2f : 1.6f) { LineJoin = LineJoin.Miter }) g.DrawPath(pen, path);

        float midY = bounds.Y + bounds.Height * 0.44f;
        Color tc = active || hov ? Mix(C_CREAM, C_MINT, active ? 0.18f : 0.08f) : C_CREAM;
        Str(g, label, bounds.X + bounds.Width / 2f, midY, key == "ask" ? 21f : 22f, tc, FontStyle.Bold, StringAlignment.Center, "Microsoft YaHei UI", bounds.Width - 78f);
        Str(g, sub, bounds.X + bounds.Width / 2f, bounds.Y + bounds.Height * 0.77f, 9.5f, Al(active ? C_MINT : C_DIM, 0.90f), FontStyle.Bold, StringAlignment.Center, "Arial Narrow", bounds.Width - 78f);
        if (active)
        {
            Dot(g, bounds.X + bounds.Width - 40f, bounds.Y + 17f, 3.4f, Al(key == "exit" ? Mix(C_RED, C_CREAM, 0.3f) : C_MINT, 0.95f));
        }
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
}


