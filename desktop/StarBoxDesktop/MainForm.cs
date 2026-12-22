using System;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.IO.Compression;
using System.Linq;
using System.Security.Cryptography;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

namespace StarBoxDesktop;

public sealed class MainForm : Form {
    const int MinW = 1024, MinH = 640;
    // 17.0.0 final: 去掉第一段原生启动画面，只保留网页端第二段进入动画；WebView2 就绪前仅显示深色底，不播放动画
    static readonly Color BootBg = Color.FromArgb(10, 18, 28);
    readonly WebView2 web = new() { Dock = DockStyle.Fill, DefaultBackgroundColor = BootBg };
    readonly System.Windows.Forms.Timer revealTimer = new() { Interval = 6000 };
    bool full, fixingSize; Rectangle prevBounds; FormWindowState prevState = FormWindowState.Normal;
    string spawnCfgArg = "";
    DateTime lastSpawn = DateTime.MinValue;

    public MainForm(string[] args) {
        Text = "星盒 StarBox 17.0.1";
        try { Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath); } catch { }
        AutoScaleMode = AutoScaleMode.None;
        MinimumSize = new Size(MinW + 16, MinH + 39);
        StartPosition = FormStartPosition.Manual;
        BackColor = BootBg;
        KeyPreview = true;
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
        // 不在 WebView 就绪前露出空白窗口：等网页第二段进入动画首帧绘制后再显示窗口
        Opacity = 0;

        // 17.0.0 final: the dark-blue top strip is gone. The WebView owns the full client area;
        // 再加一端 / 全屏 now live inside the in-game settings page (bottom centre), driven by
        // window.StarBoxDesktop.spawn() / toggleFullscreen() via postMessage.
        Controls.Add(web);
        KeyDown += (_, e) => {
            if (e.KeyCode == Keys.F11) { e.Handled = true; ToggleFullscreen(); }
            else if (e.KeyCode == Keys.Escape && full) { e.Handled = true; ToggleFullscreen(); }
        };
        revealTimer.Tick += (_, _) => { revealTimer.Stop(); if (Opacity < 1) { Opacity = 1; Activate(); } };
        Shown += async (_, _) => { revealTimer.Start(); await InitWebAsync(); };
    }

    // 最小宽高比 4:3：窗口可以被任意拉高拉宽，但不会被拉成比 4:3 更窄的竖条，UI 不变形。
    protected override void OnResize(EventArgs e) {
        base.OnResize(e);
        if (full || fixingSize || WindowState != FormWindowState.Normal) return;
        try {
            if (ClientSize.Width < 40 || ClientSize.Height < 40) return;
            double wantW = Math.Ceiling(ClientSize.Height * 4.0 / 3.0);
            if (ClientSize.Width < wantW - 1) {
                fixingSize = true;
                try { ClientSize = new Size((int)wantW, ClientSize.Height); } finally { fixingSize = false; }
            }
        } catch { fixingSize = false; }
    }

    void PostFull() {
        try { web.CoreWebView2?.PostWebMessageAsJson("{\"sb\":\"fullscreen\",\"full\":" + (full ? "true" : "false") + "}"); } catch { }
    }

    void ToggleFullscreen() {
        if (!full) {
            prevBounds = WindowState == FormWindowState.Normal ? Bounds : RestoreBounds;
            prevState = WindowState;
            FormBorderStyle = FormBorderStyle.None;
            WindowState = FormWindowState.Maximized;
            full = true;
        } else {
            FormBorderStyle = FormBorderStyle.Sizable;
            WindowState = FormWindowState.Normal;
            Bounds = prevBounds;
            if (prevState == FormWindowState.Maximized) WindowState = FormWindowState.Maximized;
            full = false;
        }
        PostFull();
    }

    void SpawnAnother(string cfgJson = "") {
        if ((DateTime.UtcNow - lastSpawn).TotalMilliseconds < 900) return;
        lastSpawn = DateTime.UtcNow;
        try {
            var b = WindowState == FormWindowState.Normal ? Bounds : RestoreBounds;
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

    string? FindToken() {
        var candidates = new[] {
            Path.Combine(AppContext.BaseDirectory, "app", ".device-token"),
            Path.Combine(Environment.CurrentDirectory, "app", ".device-token"),
            Path.Combine(AppContext.BaseDirectory, "core", "app", ".device-token"),
            Path.Combine(Environment.CurrentDirectory, "core", "app", ".device-token"),
            Path.Combine(AppContext.BaseDirectory, ".device-token"),
            Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "StarBox", "core", "app", ".device-token"),
        };
        foreach (var p in candidates) {
            try { if (File.Exists(p)) { var t = File.ReadAllText(p).Trim(); if (t.Length > 0) return t; } } catch { }
        }
        return null;
    }

    static string? FindPairing() {
        var candidates = new[] {
            Path.Combine(AppContext.BaseDirectory, "app", ".pairing"),
            Path.Combine(Environment.CurrentDirectory, "app", ".pairing"),
            Path.Combine(AppContext.BaseDirectory, "core", "app", ".pairing"),
            Path.Combine(Environment.CurrentDirectory, "core", "app", ".pairing"),
            Path.Combine(AppContext.BaseDirectory, ".pairing"),
            Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "StarBox", "core", "app", ".pairing"),
        };
        foreach (var p in candidates) {
            try { if (File.Exists(p)) { var t = File.ReadAllText(p).Trim(); if (t.Length > 0) return t; } } catch { }
        }
        return null;
    }

    async System.Threading.Tasks.Task InitWebAsync() {
        try {
            // 资源解包与 WebView2 环境创建并行，冷启动到首帧更快；原生启动画面立刻开始播放
            var webDirTask = System.Threading.Tasks.Task.Run(ExtractWeb);
            string udf = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "StarBoxDesktop", "WebView2");
            Directory.CreateDirectory(udf);
            var opts = new CoreWebView2EnvironmentOptions("--autoplay-policy=no-user-gesture-required --disable-background-timer-throttling --disable-renderer-backgrounding --disable-backgrounding-occluded-windows --disable-features=msWebOOUI,msPdfOOUI,SkiaGraphite");
            var envTask = CoreWebView2Environment.CreateAsync(null, udf, opts);
            await System.Threading.Tasks.Task.WhenAll(envTask, webDirTask);
            string webDir = await webDirTask;
            var env = await envTask;
            await web.EnsureCoreWebView2Async(env);
            var core = web.CoreWebView2;
            core.SetVirtualHostNameToFolderMapping("starbox.local", webDir, CoreWebView2HostResourceAccessKind.Allow);
            core.Settings.AreDefaultContextMenusEnabled = false;
            core.Settings.AreDevToolsEnabled = false;
            core.Settings.IsStatusBarEnabled = false;
            core.Settings.IsZoomControlEnabled = false;
            core.Settings.AreBrowserAcceleratorKeysEnabled = false;
            core.Settings.IsBuiltInErrorPageEnabled = false;
            // 只保留第二段进入动画：从 Web 首帧起完整播放（不再按原生启动耗时跳过）
            int bootElapsed = 0;
            await core.AddScriptToExecuteOnDocumentCreatedAsync(
                "window.__SB_BOOT_ELAPSED__ = " + bootElapsed + "; " +
                "window.StarBoxDesktop = { version: '17.0.1', fullscreen: false, " +
                "spawn: function(){ try { window.chrome.webview.postMessage('spawn'); } catch(e){} }, " +
                "toggleFullscreen: function(){ try { window.chrome.webview.postMessage('fullscreen'); } catch(e){} } }; " +
                "try { window.chrome.webview.addEventListener('message', function(ev){ var d = ev.data; if (d && d.sb === 'fullscreen') { window.StarBoxDesktop.fullscreen = !!d.full; try { window.dispatchEvent(new CustomEvent('starbox-desktop-fullscreen', { detail: { full: !!d.full } })); } catch(e){} } }); } catch(e){} " +
                "try { Object.defineProperty(navigator, 'vibrate', { value: function(){ return false; }, configurable: true }); } catch (e) { try { navigator.vibrate = function(){ return false; }; } catch (_) {} }");
            core.WebMessageReceived += (_, e) => {
                try {
                    string msg = e.TryGetWebMessageAsString();
                    if (msg == "fullscreen") BeginInvoke(ToggleFullscreen);
                    else if (msg == "spawn" || msg.StartsWith("spawn|")) {
                        string cfg = msg.StartsWith("spawn|") ? msg.Substring(6) : "";
                        BeginInvoke((Action)(() => SpawnAnother(cfg)));
                    }
                    else if (msg == "page-ready") BeginInvoke(() => {
                        // 网页第二段进入动画的首帧已绘制：显示窗口，从动画第一帧开始完整播放
                        revealTimer.Stop();
                        if (Opacity < 1) { Opacity = 1; Activate(); }
                    });
                } catch { }
            };
            core.NewWindowRequested += (_, e) => {
                try {
                    if (Uri.TryCreate(e.Uri, UriKind.Absolute, out var u) && (u.Scheme == "http" || u.Scheme == "https")) {
                        var psi = new ProcessStartInfo(u.AbsoluteUri) { UseShellExecute = true };
                        Process.Start(psi);
                    }
                } catch { }
                e.Handled = true;
            };
            var url = "https://starbox.local/index.html?desktop=1&nosw=1";
            string? tok = FindToken();
            if (!string.IsNullOrWhiteSpace(tok)) {
                url += "&host=" + Uri.EscapeDataString("127.0.0.1:8787") + "&token=" + Uri.EscapeDataString(tok);
            } else {
                string? pairing = FindPairing();
                if (!string.IsNullOrWhiteSpace(pairing)) url += "&pass=" + Uri.EscapeDataString(pairing);
            }
            if (!string.IsNullOrEmpty(spawnCfgArg)) url += "&spawncfg=" + Uri.EscapeDataString(spawnCfgArg);
            core.Navigate(url);
        } catch (Exception ex) {
            MessageBox.Show(this, "无法启动星盒界面：\n" + ex.Message + "\n\n请确认系统已安装 Microsoft Edge WebView2 Runtime。", "星盒 StarBox", MessageBoxButtons.OK, MessageBoxIcon.Error);
        }
    }
}
