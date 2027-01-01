package com.fuyoo.starbox;

import android.graphics.Canvas;
import android.graphics.Paint;
import android.graphics.RectF;
import android.graphics.Typeface;
import android.view.MotionEvent;
import android.view.View;

import org.json.JSONArray;
import org.json.JSONObject;

import java.util.ArrayList;
import java.util.List;
import java.util.Locale;

/**
 * 17.0.7：通缉键点开的「游戏日志」面板。
 * 17.0.6-Alpha1261231_2 #6：重做为与「自定义菜单 / 矿物计算器」同规格的小界面（同样的面板框、
 * 标题栏、返回 / 刷新键与尺寸，画在自定义菜单区域内，不再整屏接管）；
 * 只显示「当前日志」（星桥 /api/gamelog 缺省 file = 当前 Game.log），
 * 新行在底部、自动跟随到最新、按日志级别着色；原顶栏的文件切换 / 级别筛选 / 关键字搜索全部移除。
 *
 * 面板自绘、自管命中与滚动；CockpitView 只做最小挂接（打开/绘制/触摸/返回/回包转发）。
 */
final class GameLogPanel {
    /** 数据请求回调：query 已含 "?" 与参数（如 "?refresh=1"）。 */
    interface Bridge { void request(String query); }
    /** 关闭面板：回宿主清 glogOpen 并重建命中表（面板自身只管自己的 open 标记）。 */
    interface Close { void close(); }

    private final View host;
    private final Bridge bridge;
    private final Close closer;
    private final Paint p = new Paint(Paint.ANTI_ALIAS_FLAG);
    private final RectF rect = new RectF();
    private final Typeface mono = Typeface.create("monospace", Typeface.NORMAL);
    private final Typeface cond = Typeface.create("sans-serif-condensed", Typeface.BOLD);

    // 布局（虚拟坐标；面板矩形由 CockpitView 按自定义菜单区域传入，draw() 内现算其余）
    private final float[] rBack = new float[4], rRefresh = new float[4], rList = new float[4];

    // 状态
    private static final class Item {
        String kind = "", at = "", text = "", sub = "";
        double seconds = -1;
    }
    private final List<Item> items = new ArrayList<>();
    private String installPath = "", current = "", status = "", note = "";
    private boolean loading = false, open = false, available = false;
    private float scroll = 0f, scrollMax = 0f;
    private float downY = -1f, lastY = -1f;
    private float lastVY = 0f;
    private long lastMoveAt = 0L;
    // #6：面板矩形（l/t/r/b）与自动跟随（新数据到来时若已在底部则继续贴底）
    private final float[] area = new float[4];
    private boolean follow = true;

    GameLogPanel(View host, Bridge bridge, Close closer) {
        this.host = host;
        this.bridge = bridge;
        this.closer = closer;
    }

    boolean isOpen() { return open; }

    /** 打开面板并请求第一份数据（当前 Game.log）。 */
    void open() {
        open = true;
        scroll = 0f;
        follow = true;   // #6：开面板即贴到最新一条
        reload(false);
        host.invalidate();
    }

    void close() {
        open = false;
        host.postInvalidateOnAnimation();
    }

    // ------------------------------------------------------------- data
    private void reload(boolean force) {
        loading = true;
        status = "";
        // #6：不传 file —— 星桥缺省返回当前 Game.log；force 时强读绕过缓存
        bridge.request(force ? "?refresh=1" : "");
        host.postInvalidateOnAnimation();
    }

    /** 星桥回包（CockpitView.onGameLogResult 转发）。 */
    void onResult(boolean ok, JSONObject json, String err) {
        loading = false;
        if (!ok || json == null) {
            status = err == null || err.trim().isEmpty() ? "星桥未响应，请检查连接" : err.trim();
            host.postInvalidateOnAnimation();
            return;
        }
        available = json.optBoolean("available", false);
        installPath = json.optString("installPath", "");
        note = json.optString("note", "");
        current = json.optString("current", "");
        // #6：不再解析 files / 切换备份文件 —— 面板只显示当前日志
        items.clear();
        JSONArray es = json.optJSONArray("entries");
        if (es != null) for (int i = 0; i < es.length(); i++) {
            JSONObject e = es.optJSONObject(i);
            if (e == null) continue;
            Item it = new Item();
            it.kind = e.optString("kind", "");
            it.at = e.optString("at", "");
            it.seconds = e.optDouble("seconds", -1);
            String t = e.optString("text", "");
            if ("launch".equals(it.kind)) {
                it.text = "游戏启动";
                String b = e.optString("build", "");
                it.sub = b.isEmpty() ? "" : ("Build " + b);
            } else if ("login".equals(it.kind)) {
                String pl = e.optString("player", "");
                it.text = pl.isEmpty() ? "玩家登录" : ("玩家 " + pl + " 登录");
                it.sub = "";
            } else if ("load".equals(it.kind)) {
                String nm = e.optString("name", ""), mode = e.optString("mode", "");
                it.text = nm.isEmpty() ? "游戏加载" : ("游戏加载 · " + nm);
                it.sub = "模式：" + (mode.isEmpty() ? "—" : mode)
                        + (it.seconds >= 0 ? (" · 用时 " + fmtSeconds(it.seconds)) : "");
            } else if ("joinpu".equals(it.kind)) {
                it.text = "加入 PU 分片";
                it.sub = e.optString("shard", "");
            } else if ("duration".equals(it.kind)) {
                it.text = "游玩时长";
                it.sub = it.seconds >= 0 ? humanDuration(it.seconds) : "";
            } else {
                it.text = t.isEmpty() ? it.kind : t;
                it.sub = "";
            }
            if (it.at.isEmpty()) it.at = "";
            items.add(it);
        }
        if (!available && items.isEmpty()) status = note.isEmpty() ? "未找到游戏日志：请确认星桥能定位 SC 安装路径" : note;
        clampScroll();
        if (follow) scroll = scrollMax;   // #6：贴底跟随最新一条
        host.postInvalidateOnAnimation();
    }

    // ------------------------------------------------------------- layout
    /** 面板占用的区域（CockpitView 传入自定义菜单同款矩形：左右侧栏之间的中央区）。 */
    private void layout(float l, float t, float r, float b) {
        area[0] = l; area[1] = t; area[2] = r; area[3] = b;
        // #6：标题行与自定义菜单同规格 —— 左上返回键 176×58，右上刷新键，其余为列表
        final float cm = 22f;
        set(rBack, l + cm, t + cm, 176f, 58f);
        set(rRefresh, r - cm - 96f, t + cm, 96f, 58f);
        float ly = t + cm + 58f + cm;
        set(rList, l + 18f, ly, r - l - 36f, b - ly - 18f);
    }

    private static void set(float[] r, float l, float t, float w, float h) {
        r[0] = l; r[1] = t; r[2] = l + w; r[3] = t + h;
    }

    private static boolean in(float[] r, float x, float y) {
        return x >= r[0] && x <= r[2] && y >= r[1] && y <= r[3];
    }

    private void clampScroll() {
        // #6：紧凑条目行（84 高 + 8 间距），只列当前日志、不做过滤
        float rowH = 84f;
        float max = Math.max(0f, items.size() * (rowH + 8f) - (rList[3] - rList[1]));
        scrollMax = max;
        if (scroll > max) scroll = max;
        if (scroll < 0f) scroll = 0f;
        follow = scroll >= max - 1f;   // 贴底时保持跟随；用户上滑翻看旧条目则暂停跟随
    }

    // ------------------------------------------------------------- touch
    boolean onTouch(MotionEvent ev, float px, float py) {
        float x = px, y = py;
        // #6：面板外按下 = 关闭（小界面与底层的交互约定，同系统返回）
        if (ev.getActionMasked() == MotionEvent.ACTION_DOWN
                && (x < area[0] || x > area[2] || y < area[1] || y > area[3])) {
            open = false;
            if (closer != null) closer.close();
            return true;
        }
        switch (ev.getActionMasked()) {
            case MotionEvent.ACTION_DOWN:
                downY = y; lastY = y; lastVY = 0f; lastMoveAt = android.os.SystemClock.elapsedRealtime();
                return true;
            case MotionEvent.ACTION_MOVE: {
                if (downY < 0f) return true;
                float dy = y - lastY;
                lastY = y;
                if (in(rList, x, y) || Math.abs(y - downY) > 14f) {
                    scroll -= dy;
                    long now2 = android.os.SystemClock.elapsedRealtime();
                    if (now2 - lastMoveAt > 0) lastVY = dy * (1000f / Math.max(1L, now2 - lastMoveAt));
                    lastMoveAt = now2;
                    clampScroll();
                    host.postInvalidateOnAnimation();
                }
                return true;
            }
            case MotionEvent.ACTION_UP: {
                boolean tap = Math.abs(y - downY) < 14f;
                float dY = downY;
                downY = -1f;
                if (tap) tapAt(x, dY);
                else if (Math.abs(lastVY) > 260f) {
                    // 简单惯性：一次小位移衰减（不做持续动画，避免常驻回调）
                    // 17.0.6-Alpha1261231_2 #6：方向修正 —— 滚动与位移反向（scroll -= dy），惯性也要同号反向
                    scroll -= lastVY * 0.06f;
                    clampScroll();
                }
                host.postInvalidateOnAnimation();
                return true;
            }
            case MotionEvent.ACTION_CANCEL:
                downY = -1f;
                return true;
            default:
                return true;
        }
    }

    private void tapAt(float x, float y) {
        if (in(rBack, x, y)) { open = false; if (closer != null) closer.close(); return; }
        if (in(rRefresh, x, y)) { reload(true); return; }
    }

    // ------------------------------------------------------------- draw
    void draw(Canvas c, float l, float t, float r, float b, long tm) {
        layout(l, t, r, b);
        if (rList[3] > rList[1]) clampScroll();   // #6：首帧/换布局后重算滚动范围（回包可能先于首帧到达）
        // #6：面板框与自定义菜单同款 —— 不透明深底 + 细描边 + 四角括号 + 顶部薄荷高亮线
        rr(c, l, t, r, b, 18, C.al(C.BG, 248));
        p.reset();
        p.setAntiAlias(true);
        p.setStyle(Paint.Style.STROKE);
        p.setStrokeWidth(1.8f);
        p.setColor(C.al(C.LINE2, 210));
        rect.set(l, t, r, b);
        c.drawRoundRect(rect, 18f, 18f, p);
        brackets(c, l + 12f, t + 12f, r - 12f, b - 12f, C.al(C.MINT, 160));
        p.reset();
        p.setAntiAlias(true);
        p.setStrokeWidth(3f);
        p.setColor(C.al(C.MINT, 225));
        c.drawLine(l + 26f, t + 1.2f, l + 86f, t + 1.2f, p);

        // 标题行：‹ 返回 | 游戏日志 / GAME LOG | 刷新
        drawKey(c, rBack, "‹ 返回", true);
        p.reset();
        p.setAntiAlias(true);
        p.setColor(C.CREAM);
        p.setTypeface(cond);
        p.setTextSize(30f);
        p.setTextAlign(Paint.Align.LEFT);
        c.drawText("游戏日志", rBack[2] + 18f, rBack[1] + 40f, p);
        p.setColor(C.al(C.DIM, 225));
        p.setTypeface(mono);
        p.setTextSize(15f);
        c.drawText("GAME LOG · 当前会话", rBack[2] + 18f, rBack[1] + 60f, p);
        drawKey(c, rRefresh, loading ? "读取中" : "刷新", !loading);

        // 状态条（错误 / 空态 / 计数）
        if (!status.isEmpty()) {
            p.reset();
            p.setAntiAlias(true);
            p.setColor(C.al(C.RED, 220));
            p.setTextSize(26f);
            p.setTextAlign(Paint.Align.LEFT);
            c.drawText(status, rList[0], rList[1] + 40f, p);
        } else if (items.isEmpty()) {
            p.reset();
            p.setAntiAlias(true);
            p.setColor(C.DIM);
            p.setTextSize(26f);
            p.setTextAlign(Paint.Align.LEFT);
            c.drawText(loading ? "正在读取游戏日志…" : "当前日志暂无条目", rList[0], rList[1] + 40f, p);
        } else if (!installPath.isEmpty()) {
            p.reset();
            p.setAntiAlias(true);
            p.setColor(C.al(C.DIM, 210));
            p.setTextSize(17f);
            p.setTextAlign(Paint.Align.LEFT);
            c.drawText("SC 安装：" + installPath, rList[0], rList[1] - 6f, p);
        }

        // 条目行（按时间排列，新行在底部；跟随滚动由 clampScroll 维持）
        c.save();
        c.clipRect(rList[0], rList[1], rList[2], rList[3]);
        float rowH = 84f, gap = 8f, y = rList[1] + 10f - scroll;
        for (int i = 0; i < items.size(); i++) {
            drawCard(c, items.get(i), rList[0], y, rList[2] - rList[0], rowH);
            y += rowH + gap;
        }
        // 底部渐隐 + 滚动条
        p.reset();
        p.setColor(C.al(C.BG, 170));
        c.drawRect(rList[0], rList[3] - 20f, rList[2], rList[3], p);
        if (scrollMax > 0f) {
            float barH = Math.max(40f, (rList[3] - rList[1]) * (rList[3] - rList[1]) / (scrollMax + rList[3] - rList[1]));
            float barY = rList[1] + (rList[3] - rList[1] - barH) * (scroll / scrollMax);
            p.setColor(C.al(C.MINT, 120));
            c.drawRect(rList[2] - 5f, barY, rList[2] - 1f, barY + barH, p);
        }
        c.restore();
    }

    /** 四角括号（与自定义菜单面板同款的取景框角标）。 */
    private void brackets(Canvas c, float l, float t, float r, float b, int color) {
        p.reset();
        p.setAntiAlias(true);
        p.setStyle(Paint.Style.STROKE);
        p.setStrokeWidth(1.6f);
        p.setColor(color);
        float s = 20f;
        float[][] cs = {{l, t, 1, 1}, {r, t, -1, 1}, {l, b, 1, -1}, {r, b, -1, -1}};
        for (float[] k : cs) {
            c.drawLine(k[0], k[1], k[0] + s * k[2], k[1], p);
            c.drawLine(k[0], k[1], k[0], k[1] + s * k[3], p);
        }
    }

    private void drawCard(Canvas c, Item it, float x, float y, float w, float h) {
        p.reset();
        p.setAntiAlias(true);
        p.setColor(C.al(C.PANEL, 210));
        rect.set(x, y, x + w, y + h);
        c.drawRoundRect(rect, 10f, 10f, p);
        int badge = kindColor(it.kind);
        p.setColor(C.al(badge, 26));   // 类型色的极淡底调（200 会把整张卡片盖成实色）
        c.drawRoundRect(rect, 10f, 10f, p);
        rect.set(x, y, x + 8f, y + h);
        p.setColor(C.al(badge, 230));
        c.drawRect(rect, p);
        // 标题
        p.setColor(C.CREAM);
        p.setTypeface(cond);
        p.setTextSize(30f);
        p.setTextAlign(Paint.Align.LEFT);
        c.drawText(it.text, x + 22f, y + 36f, p);
        // 副文本
        p.setColor(C.DIM);
        p.setTextSize(21f);
        c.drawText(it.sub.isEmpty() ? "—" : it.sub, x + 22f, y + 64f, p);
        // 时间戳（本地时区）
        p.setColor(C.DIM2);
        p.setTypeface(mono);
        p.setTextSize(19f);
        p.setTextAlign(Paint.Align.RIGHT);
        c.drawText(fmtTime(it.at), x + w - 14f, y + 36f, p);
        p.reset();
    }

    private void drawKey(Canvas c, float[] r, String label, boolean enabled) {
        p.reset();
        p.setAntiAlias(true);
        p.setColor(enabled ? C.al(C.PANEL2, 230) : C.al(C.LINE, 120));
        rect.set(r[0], r[1], r[2], r[3]);
        c.drawRoundRect(rect, 10f, 10f, p);
        p.setColor(enabled ? C.CREAM : C.DIM2);
        p.setTypeface(cond);
        p.setTextSize(32f);
        p.setTextAlign(Paint.Align.CENTER);
        c.drawText(label, (r[0] + r[2]) / 2f, (r[1] + r[3]) / 2f + 12f, p);
        p.reset();
    }

    private void rr(Canvas c, float l, float t, float r, float b2, int radius, int color) {
        p.reset();
        p.setAntiAlias(true);
        p.setColor(color);
        rect.set(l, t, r, b2);
        c.drawRoundRect(rect, radius, radius, p);
    }

    private static int kindColor(String kind) {
        // 启动=薄荷 / 登录=天蓝 / 加载=琥珀 / 分片=紫 / 时长=青绿
        if ("launch".equals(kind)) return C.MINT;
        if ("login".equals(kind)) return C.SKY;
        if ("load".equals(kind)) return C.AMBER;
        if ("joinpu".equals(kind)) return C.VIOLET;
        return C.LIME;
    }

    /** ISO 时间戳 → 本地 MM-dd HH:mm:ss（解析失败时原样裁剪显示）。 */
    private static String fmtTime(String iso) {
        try {
            java.text.SimpleDateFormat in = new java.text.SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss", Locale.ROOT);
            in.setTimeZone(java.util.TimeZone.getTimeZone("UTC"));
            java.text.SimpleDateFormat out = new java.text.SimpleDateFormat("MM-dd HH:mm:ss", Locale.ROOT);
            java.util.Date d = in.parse((iso == null ? "" : iso).replaceAll("(\\.\\d+)?Z$", ""));
            return out.format(d);
        } catch (Exception e) {
            return iso == null ? "" : iso.replaceFirst("T", " ").replaceAll("(\\.\\d+)?Z$", "");
        }
    }

    private static String fmtSeconds(double s) {
        double v = Math.max(0, s);
        if (v >= 10.0) return String.format(Locale.ROOT, "%.0f 秒", v);
        return String.format(Locale.ROOT, "%.1f 秒", v);
    }

    /** N 小时 N 分钟 N 秒（与 SC汉化盒子一致口径）。 */
    private static String humanDuration(double seconds) {
        long s = Math.max(0, Math.round(seconds));
        long h = s / 3600, m = (s % 3600) / 60, r = s % 60;
        return h + " 小时 " + m + " 分钟 " + r + " 秒";
    }
}