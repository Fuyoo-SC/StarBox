using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Linq;
using System.Runtime.InteropServices;
using System.Text;
using System.Windows.Forms;

namespace StarBoxUI;

public sealed record MenuEntry(string Label, bool Dot, Action? OnClick, IReadOnlyList<MenuEntry>? Children = null, bool KeepOpen = false);

/// <summary>17.0.4-r3 黑底白字圆角托盘小菜单（左上侧弹出，支持右侧二级菜单）。</summary>
public sealed class DarkPopupMenu : Form
{
    List<MenuEntry> entries;
    int hover = -1, subHover = -1, activeSub = -1, subY = 0;
    /// <summary>点击二级菜单项后若要求保持菜单打开，则回调此动作让宿主刷新列表。</summary>
    public Action? OnRefreshRequested;
    long shownAtTicks;
    const int ItemH = 34, PadY = 6, W = 198, SubW = 136, SubGap = 6;
    static readonly Color Bg = Color.FromArgb(16, 19, 24);
    static readonly Color Border = Color.FromArgb(48, 56, 68);
    static readonly Color HoverBg = Color.FromArgb(38, 44, 54);
    static readonly Color SubBg = Color.FromArgb(22, 26, 32);

    public DarkPopupMenu(IEnumerable<MenuEntry> items)
    {
        entries = items.ToList();
        FormBorderStyle = FormBorderStyle.None;
        ShowInTaskbar = false;
        StartPosition = FormStartPosition.Manual;
        TopMost = true;
        BackColor = Bg;
        DoubleBuffered = true;
        KeyPreview = true;
        LayoutMenu();
        MouseMove += (_, e) =>
        {
            int oldH = hover, oldS = subHover;
            if (activeSub >= 0 && e.X >= W + SubGap && e.X < W + SubGap + SubW)
            {
                var kids = entries[activeSub].Children;
                int sy = e.Y - subY;
                int si = (sy >= PadY && kids != null) ? (sy - PadY) / ItemH : -1;
                if (si < 0 || si >= kids!.Count) si = -1;
                hover = -1;
                subHover = si;
            }
            else
            {
                hover = Idx(e.X, e.Y);
                subHover = -1;
            }
            if (hover != oldH || subHover != oldS) Invalidate();
        };
        MouseLeave += (_, _) => { if (hover != -1 || subHover != -1) { hover = -1; subHover = -1; Invalidate(); } };
        MouseClick += (_, e) =>
        {
            // 左键点击右侧二级菜单项
            if (e.Button == MouseButtons.Left && activeSub >= 0 && e.X >= W + SubGap && e.X < W + SubGap + SubW)
            {
                var kids = entries[activeSub].Children;
                int sy = e.Y - subY;
                int si = (sy >= PadY && kids != null) ? (sy - PadY) / ItemH : -1;
                if (si >= 0 && si < kids!.Count)
                {
                    // KeepOpen：只退出被右键选中的那一个星盒实例，小菜单保持打开并刷新剩余实例列表
                    var kid = kids[si];
                    if (!kid.KeepOpen) Close();
                    try { kid.OnClick?.Invoke(); } catch { }
                    if (kid.KeepOpen) { try { OnRefreshRequested?.Invoke(); } catch { } }
                }
                return;
            }
            int i = Idx(e.X, e.Y);
            if (i < 0 || i >= entries.Count) return;
            var en = entries[i];
            if (e.Button == MouseButtons.Right)
            {
                // 右键点击「星盒X」等带子项的条目：在右侧展开二级菜单（仅「退出」）
                if (en.Children != null && en.Children.Count > 0)
                {
                    activeSub = i; subHover = -1; LayoutMenu(); Invalidate();
                }
                return;
            }
            if (e.Button == MouseButtons.Left)
            {
                // 左键点击「星盒X」直接打开/激活该实例；不再因悬停或左键自动改为展开二级菜单
                Close();
                try { en.OnClick?.Invoke(); } catch { }
            }
        };
        KeyDown += (_, e) => { if (e.KeyCode == Keys.Escape) Close(); };
        // 17.0.6Beta v4：托盘小菜单刚弹出时（Windows 会把前台焦点还给任务栏/托盘）触发的 Deactivate
        // 曾在 Show→Activate 失败的同一瞬间把菜单关掉，表现为“托盘图标右键完全拉不出菜单”。
        // 显示后 450ms 内的 Deactivate 一律忽略并重新抢回前台，之后再失活才关闭。
        Deactivate += (_, _) =>
        {
            try
            {
                if (Environment.TickCount64 - shownAtTicks < 450)
                {
                    try { Win32Tray.SetForegroundWindow(Handle); } catch { }
                    try { Activate(); } catch { }
                    return;
                }
                Close();
            }
            catch { }
        };
    }

    protected override CreateParams CreateParams
    {
        get
        {
            var cp = base.CreateParams;
            cp.ExStyle |= 0x00000080; // WS_EX_TOOLWINDOW
            cp.ClassStyle |= 0x00020000; // CS_DROPSHADOW
            return cp;
        }
    }

    /// <summary>刷新菜单条目（例如某个实例退出后），不关闭小菜单。</summary>
    public void ReloadEntries(IEnumerable<MenuEntry> items)
    {
        entries = items.ToList();
        activeSub = -1; hover = -1; subHover = -1;
        LayoutMenu();
        Invalidate();
        Update();
    }
    int BaseHeight => PadY * 2 + Math.Max(1, entries.Count) * ItemH;
    int Idx(int x, int y) { if (x >= W) return -1; int i = (y - PadY) / ItemH; return (y >= PadY && i >= 0 && i < entries.Count) ? i : -1; }
    static GraphicsPath Rounded(Rectangle r, int rad)
    {
        var p = new GraphicsPath();
        int d = Math.Min(rad * 2, Math.Min(r.Width, r.Height));
        p.AddArc(r.X, r.Y, d, d, 180, 90);
        p.AddArc(r.Right - d, r.Y, d, d, 270, 90);
        p.AddArc(r.Right - d, r.Bottom - d, d, d, 0, 90);
        p.AddArc(r.X, r.Bottom - d, d, d, 90, 90);
        p.CloseFigure();
        return p;
    }

    void LayoutMenu()
    {
        int baseH = BaseHeight;
        var kids = activeSub >= 0 && activeSub < entries.Count ? entries[activeSub].Children : null;
        bool hasSub = kids != null && kids.Count > 0;
        subY = PadY + Math.Max(0, activeSub) * ItemH;
        int subH = hasSub ? PadY * 2 + kids!.Count * ItemH : 0;
        int nw = hasSub ? W + SubGap + SubW : W;
        int nh = hasSub ? Math.Max(baseH, subY + subH) : baseH;
        if (Width != nw || Height != nh) Size = new Size(nw, nh);
        var main = Rounded(new Rectangle(0, 0, W - 1, baseH - 1), 10);
        if (hasSub)
        {
            var sub = Rounded(new Rectangle(W + SubGap, subY, SubW - 1, subH - 1), 10);
            var reg = new Region(main); reg.Union(sub); Region = reg;
        }
        else Region = new Region(main);
        // 展开二级菜单时若超出屏幕右侧，整体左移，保证二级菜单始终显示在主菜单右侧
        try
        {
            if (hasSub && IsHandleCreated)
            {
                var wa = Screen.FromControl(this).WorkingArea;
                if (Right > wa.Right) Left = wa.Right - Width;
                if (Left < wa.Left) Left = wa.Left;
                if (Bottom > wa.Bottom) Top = wa.Bottom - Height;
            }
        } catch { }
    }

    protected override void OnPaint(PaintEventArgs e)
    {
        var g = e.Graphics;
        g.SmoothingMode = SmoothingMode.AntiAlias;
        g.Clear(Bg);
        int baseH = BaseHeight;
        using (var bp = new Pen(Border, 1f)) using (var path = Rounded(new Rectangle(0, 0, W - 1, baseH - 1), 10)) g.DrawPath(bp, path);
        using var f = new Font("Microsoft YaHei UI", 13.2f, FontStyle.Regular, GraphicsUnit.Pixel);
        using var b = new SolidBrush(Color.FromArgb(240, 245, 250));
        using var red = new SolidBrush(Color.FromArgb(244, 72, 72));
        using var sf = new StringFormat { LineAlignment = StringAlignment.Center, Alignment = StringAlignment.Near, FormatFlags = StringFormatFlags.NoWrap };
        var kids = activeSub >= 0 && activeSub < entries.Count ? entries[activeSub].Children : null;
        bool hasSub = kids != null && kids.Count > 0;
        int subH = hasSub ? PadY * 2 + kids!.Count * ItemH : 0;
        for (int i = 0; i < entries.Count; i++)
        {
            var r = new Rectangle(4, PadY + i * ItemH, W - 8, ItemH);
            if (i == hover || (i == activeSub && hasSub)) using (var hb = new SolidBrush(HoverBg)) using (var hp = Rounded(r, 7)) g.FillPath(hb, hp);
            g.DrawString(entries[i].Label, f, b, new RectangleF(r.X + 12, r.Y, r.Width - 40, r.Height), sf);
            if (entries[i].Dot) g.FillEllipse(red, r.Right - 20, r.Y + r.Height / 2 - 4, 8, 8);
            if (entries[i].Children != null && entries[i].Children!.Count > 0)
            {
                using var arrow = new Pen(Color.FromArgb(198, 214, 228), 1.6f);
                float ax = r.Right - 37, ay = r.Y + r.Height / 2f;
                g.DrawLines(arrow, new[] { new PointF(ax, ay - 4f), new PointF(ax + 4f, ay), new PointF(ax, ay + 4f) });
            }
        }
        if (hasSub)
        {
            var sr = new Rectangle(W + SubGap, subY, SubW - 1, subH - 1);
            using (var sb = new SolidBrush(SubBg)) using (var sp = Rounded(sr, 10)) g.FillPath(sb, sp);
            using (var spen = new Pen(Border, 1f)) g.DrawPath(spen, Rounded(sr, 10));
            for (int j = 0; j < kids!.Count; j++)
            {
                var r = new Rectangle(W + SubGap + 4, subY + PadY + j * ItemH, SubW - 9, ItemH);
                if (j == subHover) using (var hb = new SolidBrush(HoverBg)) using (var hp = Rounded(r, 7)) g.FillPath(hb, hp);
                g.DrawString(kids[j].Label, f, b, new RectangleF(r.X + 12, r.Y, r.Width - 22, r.Height), sf);
            }
        }
    }

    public void ShowUpperLeftOf(Point screenPt)
    {
        var wa = Screen.FromPoint(screenPt).WorkingArea;
        int x = screenPt.X - W, y = screenPt.Y - BaseHeight;
        if (x < wa.X) x = wa.X;
        if (y < wa.Y) y = wa.Y;
        if (x + W > wa.Right) x = wa.Right - W;
        if (y + BaseHeight > wa.Bottom) y = wa.Bottom - BaseHeight;
        Location = new Point(x, y);
        shownAtTicks = Environment.TickCount64;
        Show();
        try { Win32Tray.SetForegroundWindow(Handle); } catch { }
        Activate();
        BringToFront();
    }
}

/// <summary>17.0.4-r2 关闭策略小界面：退出 / 最小化至托盘 + 记住此选项。</summary>
public sealed class CloseChoiceDialog : Form
{
    readonly string kind;
    readonly Color acc, accent2;
    public string Action = "";
    public bool Remember;
    bool rememberBox;
    int hover = 0;
    Rectangle rExit, rTray, rRemember, rX;

    public CloseChoiceDialog(string kindLabel, string appName, Color accent, bool preRemember = false)
    {
        kind = kindLabel; acc = accent; accent2 = accent; rememberBox = preRemember;
        Text = "关闭" + appName;
        FormBorderStyle = FormBorderStyle.None;
        ShowInTaskbar = false;
        StartPosition = FormStartPosition.CenterParent;
        TopMost = true;
        BackColor = Color.FromArgb(9, 24, 38);
        DoubleBuffered = true;
        ClientSize = new Size(470, 252);
        using var p = Round(ClientRectangle, 14);
        Region = new Region(p);
        rX = new Rectangle(ClientSize.Width - 42, 14, 26, 26);
        rExit = new Rectangle(44, 128, 180, 50);
        rTray = new Rectangle(246, 128, 180, 50);
        rRemember = new Rectangle(44, 198, 360, 28);
        MouseMove += (_, e) =>
        {
            int h = 0;
            if (rX.Contains(e.Location)) h = 4;
            else if (rExit.Contains(e.Location)) h = 1;
            else if (rTray.Contains(e.Location)) h = 2;
            else if (rRemember.Contains(e.Location)) h = 3;
            if (h != hover) { hover = h; Invalidate(); }
        };
        MouseClick += (_, e) =>
        {
            if (rX.Contains(e.Location)) { Action = ""; Close(); return; }
            if (rExit.Contains(e.Location)) { Action = "exit"; Remember = rememberBox; DialogResult = DialogResult.OK; Close(); return; }
            if (rTray.Contains(e.Location)) { Action = "tray"; Remember = rememberBox; DialogResult = DialogResult.OK; Close(); return; }
            if (rRemember.Contains(e.Location)) { rememberBox = !rememberBox; Invalidate(); }
        };
        KeyDown += (_, e) => { if (e.KeyCode == Keys.Escape) { Action = ""; Close(); } };
    }

    protected override CreateParams CreateParams
    {
        get { var cp = base.CreateParams; cp.ExStyle |= 0x00000080; cp.ClassStyle |= 0x00020000; return cp; }
    }

    static GraphicsPath Round(Rectangle r, int rad)
    {
        var p = new GraphicsPath();
        int d = rad * 2;
        p.AddArc(r.X, r.Y, d, d, 180, 90);
        p.AddArc(r.Right - d, r.Y, d, d, 270, 90);
        p.AddArc(r.Right - d, r.Bottom - d, d, d, 0, 90);
        p.AddArc(r.X, r.Bottom - d, d, d, 90, 90);
        p.CloseFigure();
        return p;
    }

    protected override void OnPaint(PaintEventArgs e)
    {
        var g = e.Graphics;
        g.SmoothingMode = SmoothingMode.AntiAlias;
        g.TextRenderingHint = System.Drawing.Text.TextRenderingHint.ClearTypeGridFit;
        using (var lg = new LinearGradientBrush(ClientRectangle, Color.FromArgb(12, 35, 54), Color.FromArgb(5, 16, 26), 90f)) g.FillRectangle(lg, ClientRectangle);
        using (var bp = new Pen(Color.FromArgb(120, acc.R / 2 + 40, acc.G / 2 + 40, acc.B / 2 + 40), 1.4f)) using (var path = Round(new Rectangle(1, 1, Width - 3, Height - 3), 14)) g.DrawPath(bp, path);
        using var fTitle = new Font("Microsoft YaHei UI", 19f, FontStyle.Bold, GraphicsUnit.Pixel);
        using var fDesc = new Font("Microsoft YaHei UI", 13.5f, FontStyle.Regular, GraphicsUnit.Pixel);
        using var fBtn = new Font("Microsoft YaHei UI", 15.5f, FontStyle.Bold, GraphicsUnit.Pixel);
        using var fRem = new Font("Microsoft YaHei UI", 13f, FontStyle.Regular, GraphicsUnit.Pixel);
        using var cream = new SolidBrush(Color.FromArgb(240, 248, 255));
        using var dim = new SolidBrush(Color.FromArgb(168, 196, 216));
        using var mint = new SolidBrush(acc);
        using var center = new StringFormat { Alignment = StringAlignment.Center, LineAlignment = StringAlignment.Center };
        using var near = new StringFormat { Alignment = StringAlignment.Near, LineAlignment = StringAlignment.Center };
        g.DrawString("关闭" + kind, fTitle, cream, 44, 30);
        g.DrawString("请选择点击关闭键时的行为，可勾选记住此次选择。", fDesc, dim, 44, 64);
        // close X
        var xp = hover == 4 ? Color.FromArgb(196, 43, 58) : Color.FromArgb(30, 52, 74);
        using (var xb = new SolidBrush(xp)) using (var xpath = Round(rX, 7)) g.FillPath(xb, xpath);
        using (var xpen = new Pen(Color.FromArgb(230, 242, 255), 1.8f)) { g.DrawLine(xpen, rX.X + 8, rX.Y + 8, rX.Right - 8, rX.Bottom - 8); g.DrawLine(xpen, rX.Right - 8, rX.Y + 8, rX.X + 8, rX.Bottom - 8); }

        DrawButton(g, rExit, "退出" + kind, hover == 1, false, fBtn, cream, center);
        DrawButton(g, rTray, "最小化至托盘", hover == 2, true, fBtn, cream, center);
        // remember checkbox
        var cb = new Rectangle(rRemember.X, rRemember.Y + 6, 16, 16);
        using (var fill = new SolidBrush(rememberBox ? acc : Color.FromArgb(10, 26, 40))) g.FillRectangle(fill, cb);
        using (var pen = new Pen(rememberBox ? Color.White : Color.FromArgb(110, 150, 185), 1.6f)) g.DrawRectangle(pen, cb);
        if (rememberBox) using (var ck = new Pen(Color.FromArgb(8, 22, 34), 2.2f)) { g.DrawLine(ck, cb.X + 3, cb.Y + 8, cb.X + 6.5f, cb.Y + 11.5f); g.DrawLine(ck, cb.X + 6.5f, cb.Y + 11.5f, cb.X + 13, cb.Y + 4.5f); }
        using (var rb = new SolidBrush(hover == 3 ? Color.FromArgb(245, 250, 255) : Color.FromArgb(214, 232, 246))) g.DrawString("记住此选项（以后不再询问）", fRem, rb, rRemember.X + 26, rRemember.Y + 14, near);
    }

    void DrawButton(Graphics g, Rectangle r, string label, bool hot, bool primary, Font f, Brush text, StringFormat sf)
    {
        Color fill1 = primary ? Color.FromArgb(34, 98, 124) : Color.FromArgb(18, 46, 68);
        Color fill2 = primary ? Color.FromArgb(24, 74, 98) : Color.FromArgb(12, 32, 49);
        if (hot) { fill1 = Color.FromArgb(48, 128, 158); fill2 = Color.FromArgb(34, 98, 124); }
        var path = new GraphicsPath();
        int cut = 9;
        path.AddPolygon(new[] { new PointF(r.X + cut, r.Y), new PointF(r.Right, r.Y), new PointF(r.Right, r.Bottom - cut), new PointF(r.Right - cut, r.Bottom), new PointF(r.X, r.Bottom), new PointF(r.X, r.Y + cut) });
        using (var lg = new LinearGradientBrush(r, fill1, fill2, 90f)) g.FillPath(lg, path);
        using (var pen = new Pen(Color.FromArgb(hot ? 255 : 190, acc.R, acc.G, acc.B), hot ? 2.2f : 1.4f)) g.DrawPath(pen, path);
        g.DrawString(label, f, text, new RectangleF(r.X, r.Y, r.Width, r.Height), sf);
        path.Dispose();
    }
}

/// <summary>
/// StarBox 17.0.7：替代 MessageBox 的深色切角提示/确认框。
/// Windows 原生 MessageBox 使用系统视觉与系统按钮语言，与应用风格割裂；本框只依赖
/// WinForms 自绘，不引入 WebView 或额外依赖，也可被隐藏运行的更新助手直接调用。
/// </summary>
public enum NoticeButtons { Ok, OkCancel, YesNoCancel }

public sealed class NoticeDialog : Form
{
    readonly string title, message;
    readonly NoticeButtons buttons;
    readonly Color accent;
    readonly List<Rectangle> rects = new();
    readonly List<string> labels = new();
    readonly List<DialogResult> results = new();
    int hover = -1;
    public DialogResult Result { get; private set; } = DialogResult.Cancel;

    public NoticeDialog(string title, string message, NoticeButtons buttons = NoticeButtons.Ok, bool warning = false)
    {
        this.title = string.IsNullOrWhiteSpace(title) ? "星盒" : title;
        this.message = message ?? "";
        this.buttons = buttons;
        accent = warning ? Color.FromArgb(255, 139, 118) : Color.FromArgb(130, 236, 220);
        if (buttons == NoticeButtons.YesNoCancel) { labels.Add("是"); results.Add(DialogResult.Yes); labels.Add("否"); results.Add(DialogResult.No); labels.Add("取消"); results.Add(DialogResult.Cancel); }
        else if (buttons == NoticeButtons.OkCancel) { labels.Add("确定"); results.Add(DialogResult.OK); labels.Add("取消"); results.Add(DialogResult.Cancel); }
        else { labels.Add("确定"); results.Add(DialogResult.OK); }
        Text = this.title;
        FormBorderStyle = FormBorderStyle.None;
        ShowInTaskbar = false;
        StartPosition = FormStartPosition.CenterParent;
        BackColor = Color.FromArgb(7, 21, 34);
        DoubleBuffered = true;
        AutoScaleMode = AutoScaleMode.None;
        int width = 560, height;
        using (var bmp = new Bitmap(1, 1))
        using (var g = Graphics.FromImage(bmp))
        using (var f = new Font("Microsoft YaHei UI", 14f, FontStyle.Regular, GraphicsUnit.Pixel))
        {
            var size = g.MeasureString(this.message.Replace("\r\n", "\n"), f, width - 88);
            height = Math.Max(190, 108 + (int)Math.Ceiling(size.Height) + 82);
        }
        ClientSize = new Size(width, height);
        using var p = Round(ClientRectangle, 14);
        Region = new Region(p);
        int bw = 146, bh = 46, gap = 12;
        int x = width - 44 - bw * labels.Count - gap * (labels.Count - 1);
        int y = height - 44 - bh;
        for (int i = 0; i < labels.Count; i++) rects.Add(new Rectangle(x + i * (bw + gap), y, bw, bh));
        MouseMove += (_, e) =>
        {
            int h = -1;
            for (int i = 0; i < rects.Count; i++) if (rects[i].Contains(e.Location)) { h = i; break; }
            if (h != hover) { hover = h; Invalidate(); }
        };
        MouseLeave += (_, _) => { if (hover != -1) { hover = -1; Invalidate(); } };
        MouseClick += (_, e) =>
        {
            for (int i = 0; i < rects.Count; i++)
            {
                if (!rects[i].Contains(e.Location)) continue;
                Result = results[i];
                DialogResult = Result;
                Close();
                return;
            }
        };
        KeyPreview = true;
        KeyDown += (_, e) =>
        {
            if (e.KeyCode == Keys.Escape) { Result = DialogResult.Cancel; DialogResult = Result; Close(); }
            else if (e.KeyCode == Keys.Enter) { Result = results[0]; DialogResult = Result; Close(); }
        };
    }

    /// <summary>显示应用内提示/确认；owner 可为空（更新助手等后台路径）。</summary>
    public static DialogResult Show(IWin32Window? owner, string title, string message, NoticeButtons buttons = NoticeButtons.Ok, bool warning = false)
    {
        using var dlg = new NoticeDialog(title, message, buttons, warning);
        dlg.TopMost = owner == null;
        if (owner == null) dlg.StartPosition = FormStartPosition.CenterScreen;
        return dlg.ShowDialog(owner);
    }

    protected override CreateParams CreateParams
    {
        get { var cp = base.CreateParams; cp.ExStyle |= 0x00000080; cp.ClassStyle |= 0x00020000; return cp; }
    }

    static GraphicsPath Round(Rectangle r, int rad)
    {
        var p = new GraphicsPath();
        int d = rad * 2;
        p.AddArc(r.X, r.Y, d, d, 180, 90);
        p.AddArc(r.Right - d, r.Y, d, d, 270, 90);
        p.AddArc(r.Right - d, r.Bottom - d, d, d, 0, 90);
        p.AddArc(r.X, r.Bottom - d, d, d, 90, 90);
        p.CloseFigure();
        return p;
    }

    protected override void OnPaint(PaintEventArgs e)
    {
        var g = e.Graphics;
        g.SmoothingMode = SmoothingMode.AntiAlias;
        g.TextRenderingHint = System.Drawing.Text.TextRenderingHint.ClearTypeGridFit;
        using (var lg = new LinearGradientBrush(ClientRectangle, Color.FromArgb(11, 34, 52), Color.FromArgb(5, 15, 25), 90f))
            g.FillRectangle(lg, ClientRectangle);
        using (var bp = new Pen(Color.FromArgb(120, accent.R / 2 + 35, accent.G / 2 + 35, accent.B / 2 + 35), 1.4f))
        using (var path = Round(new Rectangle(1, 1, Width - 3, Height - 3), 14)) g.DrawPath(bp, path);
        using var fTitle = new Font("Microsoft YaHei UI", 19f, FontStyle.Bold, GraphicsUnit.Pixel);
        using var fDesc = new Font("Microsoft YaHei UI", 14f, FontStyle.Regular, GraphicsUnit.Pixel);
        using var fBtn = new Font("Microsoft YaHei UI", 15f, FontStyle.Bold, GraphicsUnit.Pixel);
        using var cream = new SolidBrush(Color.FromArgb(240, 248, 255));
        using var dim = new SolidBrush(Color.FromArgb(196, 220, 235));
        using var center = new StringFormat { Alignment = StringAlignment.Center, LineAlignment = StringAlignment.Center };
        using var near = new StringFormat { Alignment = StringAlignment.Near, LineAlignment = StringAlignment.Near };
        g.FillRectangle(new SolidBrush(accent), 44, 52, 34, 3);
        g.DrawString(title, fTitle, cream, 42, 24);
        g.DrawString(message, fDesc, dim, new RectangleF(44, 72, Width - 88, Height - 72 - 108), near);
        for (int i = 0; i < rects.Count; i++)
        {
            var r = rects[i];
            bool hot = hover == i;
            bool primary = i == 0;
            Color fill1 = !primary ? Color.FromArgb(18, 46, 68) : (hot ? Color.FromArgb(48, 128, 158) : Color.FromArgb(34, 98, 124));
            Color fill2 = !primary ? Color.FromArgb(12, 32, 49) : (hot ? Color.FromArgb(34, 98, 124) : Color.FromArgb(24, 74, 98));
            using var path = new GraphicsPath();
            int cut = 9;
            path.AddPolygon(new[] { new PointF(r.X + cut, r.Y), new PointF(r.Right, r.Y), new PointF(r.Right, r.Bottom - cut),
                new PointF(r.Right - cut, r.Bottom), new PointF(r.X, r.Bottom), new PointF(r.X, r.Y + cut) });
            using (var lg = new LinearGradientBrush(r, fill1, fill2, 90f)) g.FillPath(lg, path);
            using (var pen = new Pen(Color.FromArgb(hot ? 255 : 200, accent.R, accent.G, accent.B), hot ? 2f : 1.4f)) g.DrawPath(pen, path);
            g.DrawString(labels[i], fBtn, cream, new RectangleF(r.X, r.Y, r.Width, r.Height), center);
        }
    }
}

public static class Win32Tray
{
    public delegate bool EnumWindowsProc(IntPtr hWnd, IntPtr lParam);
    [DllImport("user32.dll")] public static extern bool EnumWindows(EnumWindowsProc lpEnumFunc, IntPtr lParam);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern int GetWindowText(IntPtr hWnd, StringBuilder sb, int max);
    [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint pid);
    [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr hWnd);
    [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr hWnd);
    [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr hWnd, int cmd);
    [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hWnd);
    [DllImport("user32.dll")] public static extern bool PostMessage(IntPtr hWnd, uint msg, IntPtr w, IntPtr l);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern uint RegisterWindowMessage(string lpString);
    public static readonly uint ForceExitMsg = RegisterWindowMessage("StarBox.ForceExit.1704");
    public static readonly uint TrayReleasedMsg = RegisterWindowMessage("StarBox.TrayIconReleased.1704");

    public static List<(int pid, IntPtr hwnd, bool dot)> Instances(string processName, string titlePrefix)
    {
        var list = new List<(int pid, IntPtr hwnd, bool dot)>();
        try
        {
            var procObjs = Process.GetProcessesByName(processName).ToList();
            var procs = procObjs.Select(p => p.Id).ToHashSet();
            var starts = new Dictionary<int, long>();
            foreach (var pr in procObjs) { try { starts[pr.Id] = pr.StartTime.Ticks; } catch { starts[pr.Id] = long.MaxValue - pr.Id; } }
            var byPid = new Dictionary<int, IntPtr>();
            EnumWindows((h, _) =>
            {
                uint pid; GetWindowThreadProcessId(h, out pid);
                if (!procs.Contains((int)pid)) return true;
                var sb = new StringBuilder(256); GetWindowText(h, sb, sb.Capacity);
                if (sb.ToString().StartsWith(titlePrefix, StringComparison.Ordinal) && !byPid.ContainsKey((int)pid)) byPid[(int)pid] = h;
                return true;
            }, IntPtr.Zero);
            IntPtr fg = GetForegroundWindow();
            foreach (var kv in byPid.OrderBy(k => starts.TryGetValue(k.Key, out var st) ? st : long.MaxValue))
            {
                bool dot = kv.Value == fg && IsWindowVisible(kv.Value) && !IsIconic(kv.Value);
                list.Add((kv.Key, kv.Value, dot));
            }
        }
        catch { }
        return list;
    }

    public static void ActivateWindow(IntPtr h)
    {
        if (h == IntPtr.Zero) return;
        ShowWindow(h, 9);   // SW_RESTORE
        ShowWindow(h, 5);   // SW_SHOW
        SetForegroundWindow(h);
    }
}
