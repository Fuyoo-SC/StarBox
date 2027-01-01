package com.fuyoo.starbox;

import android.app.Dialog;
import android.content.Context;
import android.content.res.ColorStateList;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.Paint;
import android.graphics.Path;
import android.graphics.RectF;
import android.graphics.Typeface;
import android.graphics.drawable.ColorDrawable;
import android.graphics.drawable.GradientDrawable;
import android.text.TextPaint;
import android.view.Gravity;
import android.view.MotionEvent;
import android.view.View;
import android.view.ViewGroup;
import android.view.Window;
import android.view.WindowManager;
import android.view.inputmethod.InputMethodManager;
import android.widget.CheckBox;
import android.widget.EditText;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.SeekBar;
import android.widget.TextView;

import java.util.ArrayList;
import java.util.List;

/**
 * StarBox's own dark, cut-corner dialog (no system AlertDialog chrome).
 *
 * It is a real {@link Dialog} so it gets a normal window token, back-button handling and
 * {@link OnDismissListener}, but everything visible is drawn by {@link StarFrame} in the same
 * dark / bevel language as the cockpit. It supports a title, wrapped (scrollable) message,
 * item lists, single-choice lists, a custom View (EditText / SeekBar / CheckBox layouts),
 * neutral/negative/positive buttons, cancelable/outside-tap cancellation and internal scrolling.
 *
 * All callbacks are invoked before the dialog dismisses, matching AlertDialog's observable
 * behaviour for the call sites replaced in this project.
 */
public final class StarDialog extends Dialog {
    public interface OnItemClick { void onItem(int index); }

    /** Fixed dark palette matching the default StarBox cockpit, independent of the light theme. */
    static final int D_BG = 0xFF06101F;
    static final int D_PANEL = 0xFF0B1C36;
    static final int D_PANEL2 = 0xFF15325A;
    static final int D_LINE = 0xFF1B3A66;
    static final int D_LINE2 = 0xFF3D70B0;
    static final int D_MINT = 0xFF8FC4F5;
    static final int D_CREAM = 0xFFDCEBFF;
    static final int D_DIM = 0xFF7C9CC4;
    static final int D_DIM2 = 0xFF3F6090;
    static final int D_HOT = 0xFFFFB24A;
    static final int D_RED = 0xFFFF6B6B;

    private final StarFrame frame;
    private boolean cancelable = true;

    private StarDialog(Context context, Builder b) {
        super(context);
        requestWindowFeature(Window.FEATURE_NO_TITLE);
        frame = new StarFrame(context, b);
        frame.owner = this;
        if (b.customView != null) {
            styleTree(b.customView, context);
            ScrollView sv = new ScrollView(context);
            sv.setBackgroundColor(Color.TRANSPARENT);
            sv.setFillViewport(false);
            sv.setVerticalScrollBarEnabled(false);
            sv.setOverScrollMode(View.OVER_SCROLL_NEVER);
            sv.setClipToPadding(false);
            sv.addView(b.customView, new ScrollView.LayoutParams(
                    ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));
            frame.setCustomHost(sv);
        }
        setContentView(frame, new ViewGroup.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        setCanceledOnTouchOutside(false);
        setCancelable(b.cancelable);
        cancelable = b.cancelable;
        setOnCancelListener(d -> { if (b.onCancel != null) b.onCancel.run(); });
    }

    @Override
    protected void onStart() {
        super.onStart();
        Window w = getWindow();
        if (w != null) {
            w.setLayout(WindowManager.LayoutParams.MATCH_PARENT, WindowManager.LayoutParams.MATCH_PARENT);
            w.setBackgroundDrawable(new ColorDrawable(Color.TRANSPARENT));
            w.clearFlags(WindowManager.LayoutParams.FLAG_DIM_BEHIND);
            // 修复：系统 Dialog 默认浮动窗口会给内容加左右/位置偏移，导致弹窗看起来右移、左侧留空隙。
            // 强制铺满真实屏幕左上角对齐，弹窗几何按整屏宽高居中。
            try {
                android.util.DisplayMetrics dm = new android.util.DisplayMetrics();
                android.view.Display dp = (android.view.Display) w.getWindowManager().getDefaultDisplay();
                dp.getRealMetrics(dm);
                WindowManager.LayoutParams lp = w.getAttributes();
                lp.width = dm.widthPixels;
                lp.height = dm.heightPixels;
                lp.x = 0; lp.y = 0;
                lp.gravity = Gravity.TOP | Gravity.START;
                lp.flags |= WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN
                        | WindowManager.LayoutParams.FLAG_LAYOUT_NO_LIMITS;
                w.setAttributes(lp);
                w.getDecorView().setPadding(0, 0, 0, 0);
            } catch (Throwable ignored) {}
            if (frame.hasEditText()) {
                w.setSoftInputMode(WindowManager.LayoutParams.SOFT_INPUT_STATE_ALWAYS_VISIBLE
                        | WindowManager.LayoutParams.SOFT_INPUT_ADJUST_RESIZE);
            }
        }
        if (frame.hasEditText()) frame.focusEdit();
    }

    @Override
    public void onBackPressed() {
        if (cancelable) cancel();
    }

    boolean canCancel() { return cancelable; }

    /** Builder: AlertDialog.Builder-compatible for the subset used by StarBox. */
    public static final class Builder {
        final Context context;
        CharSequence title = "", message = "";
        CharSequence[] items;
        int selected = -1;
        boolean singleChoice = false;
        OnItemClick itemClick;
        CharSequence positive, negative, neutral;
        Runnable positiveAction, negativeAction, neutralAction;
        boolean danger = false;
        View customView;
        boolean cancelable = true;
        Runnable onCancel;

        public Builder(Context context) {
            if (context == null) throw new IllegalArgumentException("context");
            this.context = context;
        }
        public Builder title(CharSequence v) { title = v == null ? "" : v; return this; }
        public Builder message(CharSequence v) { message = v == null ? "" : v; return this; }
        public Builder items(CharSequence[] v, OnItemClick click) {
            items = v; itemClick = click; singleChoice = false; selected = -1; return this;
        }
        public Builder singleChoiceItems(CharSequence[] v, int selectedIndex, OnItemClick click) {
            items = v; itemClick = click; singleChoice = true;
            selected = Math.max(0, Math.min(selectedIndex, v == null ? 0 : Math.max(0, v.length - 1)));
            return this;
        }
        public Builder positive(CharSequence label, Runnable action) { positive = label; positiveAction = action; return this; }
        public Builder negative(CharSequence label, Runnable action) { negative = label; negativeAction = action; return this; }
        public Builder neutral(CharSequence label, Runnable action) { neutral = label; neutralAction = action; return this; }
        public Builder danger() { danger = true; return this; }
        public Builder view(View v) { customView = v; return this; }
        public Builder cancelable(boolean v) { cancelable = v; return this; }
        public Builder onCancel(Runnable r) { onCancel = r; return this; }
        public StarDialog create() { return new StarDialog(context, this); }
        public StarDialog show() {
            StarDialog d = create();
            d.show();
            return d;
        }
    }

    // ---------------------------------------------------------------- custom view styling

    private static float dp(Context c, float v) {
        return v * c.getResources().getDisplayMetrics().density;
    }

    private static void styleTree(View v, Context c) {
        if (v == null) return;
        float d = c.getResources().getDisplayMetrics().density;
        float sd = c.getResources().getDisplayMetrics().scaledDensity;
        if (v instanceof EditText) {
            EditText e = (EditText) v;
            e.setTextColor(C.CREAM);
            e.setHintTextColor(C.DIM);
            e.setTextSize(android.util.TypedValue.COMPLEX_UNIT_SP, 17f);
            e.setGravity(Gravity.CENTER_VERTICAL | Gravity.START);
            GradientDrawable g = new GradientDrawable();
            g.setShape(GradientDrawable.RECTANGLE);
            g.setColor(C.al(C.PANEL2, 220));
            g.setCornerRadius(12f * d);
            g.setStroke(Math.max(2, Math.round(1.5f * d)), C.al(C.MINT, 170));
            e.setBackground(g);
            e.setPadding(Math.round(13f * d), Math.round(11f * d), Math.round(13f * d), Math.round(11f * d));
            e.setSelectAllOnFocus(false);
        } else if (v instanceof CheckBox) {
            CheckBox cb = (CheckBox) v;
            cb.setTextColor(C.CREAM);
            cb.setTextSize(android.util.TypedValue.COMPLEX_UNIT_SP, 16f);
            cb.setButtonTintList(new ColorStateList(
                    new int[][]{ {android.R.attr.state_checked}, {-android.R.attr.state_checked} },
                    new int[]{C.MINT, C.DIM}));
            cb.setPadding(Math.round(2f * d), Math.round(7f * d), Math.round(2f * d), Math.round(7f * d));
        } else if (v instanceof SeekBar) {
            SeekBar sb = (SeekBar) v;
            sb.setProgressTintList(ColorStateList.valueOf(C.MINT));
            sb.setThumbTintList(ColorStateList.valueOf(C.HOT));
            sb.setProgressBackgroundTintList(ColorStateList.valueOf(C.LINE2));
            sb.setPadding(Math.round(2f * d), Math.round(8f * d), Math.round(2f * d), Math.round(8f * d));
        } else if (v instanceof TextView) {
            TextView t = (TextView) v;
            t.setTextColor(C.CREAM);
            if (t.getTextSize() < 14f * sd) t.setTextSize(android.util.TypedValue.COMPLEX_UNIT_SP, 16f);
        }
        if (v instanceof ViewGroup) {
            ViewGroup g = (ViewGroup) v;
            if (g instanceof LinearLayout) g.setBackgroundColor(Color.TRANSPARENT);
            for (int i = 0; i < g.getChildCount(); i++) styleTree(g.getChildAt(i), c);
        }
    }

    // ---------------------------------------------------------------- custom Canvas frame

    private static final class StarFrame extends ViewGroup {
        StarDialog owner;
        final Builder b;
        final float density, scaled;
        final TextPaint titlePaint = new TextPaint(Paint.ANTI_ALIAS_FLAG);
        final TextPaint msgPaint = new TextPaint(Paint.ANTI_ALIAS_FLAG);
        final TextPaint itemPaint = new TextPaint(Paint.ANTI_ALIAS_FLAG);
        final TextPaint buttonPaint = new TextPaint(Paint.ANTI_ALIAS_FLAG);
        final Paint fillPaint = new Paint(Paint.ANTI_ALIAS_FLAG);
        final Paint strokePaint = new Paint(Paint.ANTI_ALIAS_FLAG);
        final Path path = new Path();
        final RectF rect = new RectF();

        ScrollView customHost;
        boolean hasEdit;
        EditText firstEdit;

        float pad, cut, panelL, panelT, panelW, panelH, innerW;
        float titleH, msgH, itemsH, customDesiredH, contentH, contentTop, contentBottom, contentAreaH;
        float scroll, maxScroll;
        float customTop, customHostH;
        List<String> titleLines = new ArrayList<>();
        List<String> msgLines = new ArrayList<>();
        final List<List<String>> itemLines = new ArrayList<>();
        final List<Float> itemTops = new ArrayList<>();
        final List<Float> itemHeights = new ArrayList<>();
        final List<RectF> buttonRects = new ArrayList<>();
        final List<Integer> buttonKinds = new ArrayList<>();   // 0 neutral, 1 negative, 2 positive
        final List<String> buttonLabels = new ArrayList<>();
        int pressedButton = -1, pressedItem = -1;
        boolean pressedOutside;
        float downY, lastY;
        boolean scrolling;
        float slop;

        StarFrame(Context c, Builder b) {
            super(c);
            this.b = b;
            this.density = c.getResources().getDisplayMetrics().density;
            this.scaled = c.getResources().getDisplayMetrics().scaledDensity;
            slop = 8f * density;
            setWillNotDraw(false);
            setFocusable(true);
            setClickable(true);
            setBackgroundColor(Color.TRANSPARENT);
            titlePaint.setTypeface(Typeface.create("sans-serif", Typeface.BOLD));
            titlePaint.setTextSize(20f * scaled);
            msgPaint.setTypeface(Typeface.create("sans-serif", Typeface.NORMAL));
            msgPaint.setTextSize(15f * scaled);
            itemPaint.setTypeface(Typeface.create("sans-serif", Typeface.BOLD));
            itemPaint.setTextSize(15f * scaled);
            buttonPaint.setTypeface(Typeface.create("sans-serif", Typeface.BOLD));
            buttonPaint.setTextSize(14f * scaled);
            fillPaint.setStyle(Paint.Style.FILL);
            strokePaint.setStyle(Paint.Style.STROKE);
            strokePaint.setStrokeJoin(Paint.Join.ROUND);
            strokePaint.setStrokeCap(Paint.Cap.ROUND);
        }

        void setCustomHost(ScrollView sv) {
            customHost = sv;
            addView(sv, new ViewGroup.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));
            findEdit(sv);
        }

        @Override
        protected ViewGroup.LayoutParams generateDefaultLayoutParams() {
            return new ViewGroup.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        }

        @Override
        public ViewGroup.LayoutParams generateLayoutParams(ViewGroup.LayoutParams p) {
            return p;
        }

        void findEdit(View v) {
            if (v instanceof EditText && firstEdit == null) { firstEdit = (EditText) v; hasEdit = true; }
            if (v instanceof ViewGroup) {
                ViewGroup g = (ViewGroup) v;
                for (int i = 0; i < g.getChildCount(); i++) findEdit(g.getChildAt(i));
            }
        }
        boolean hasEditText() { return hasEdit; }
        void focusEdit() {
            if (firstEdit == null) return;
            try { if (firstEdit.getText() != null && firstEdit.getText().length() > 0) firstEdit.selectAll(); } catch (Throwable ignored) {}
            firstEdit.requestFocus();
            firstEdit.post(() -> {
                try {
                    InputMethodManager im = (InputMethodManager) getContext().getSystemService(Context.INPUT_METHOD_SERVICE);
                    if (im != null) im.showSoftInput(firstEdit, InputMethodManager.SHOW_IMPLICIT);
                } catch (Throwable ignored) {}
            });
        }

        private float dp(float v) { return v * density; }
        private float sp(float v) { return v * scaled; }

        private List<String> wrap(CharSequence text, Paint p, float maxW) {
            List<String> out = new ArrayList<>();
            if (text == null) return out;
            String s = text.toString().replace("\r\n", "\n").replace('\r', '\n');
            if (s.isEmpty()) return out;
            String[] paras = s.split("\n", -1);
            for (int pi = 0; pi < paras.length; pi++) {
                String para = paras[pi];
                if (para.isEmpty()) { out.add(""); continue; }
                StringBuilder line = new StringBuilder();
                for (int i = 0; i < para.length(); i++) {
                    char ch = para.charAt(i);
                    line.append(ch);
                    if (line.length() > 1 && p.measureText(line.toString()) > maxW) {
                        line.setLength(line.length() - 1);
                        out.add(line.toString());
                        line.setLength(0);
                        line.append(ch);
                    }
                }
                if (line.length() > 0) out.add(line.toString());
            }
            return out;
        }

        private float lineH(Paint p) { return p.getTextSize() * 1.42f; }

        private void buildButtonSpecs() {
            buttonRects.clear(); buttonKinds.clear(); buttonLabels.clear();
            if (b.neutral != null && b.neutral.length() > 0) { buttonKinds.add(0); buttonLabels.add(b.neutral.toString()); }
            if (b.negative != null && b.negative.length() > 0) { buttonKinds.add(1); buttonLabels.add(b.negative.toString()); }
            if (b.positive != null && b.positive.length() > 0) { buttonKinds.add(2); buttonLabels.add(b.positive.toString()); }
        }

        @Override
        protected void onMeasure(int widthSpec, int heightSpec) {
            int W = MeasureSpec.getSize(widthSpec);
            int H = MeasureSpec.getSize(heightSpec);
            if (W <= 0) W = getResources().getDisplayMetrics().widthPixels;
            if (H <= 0) H = getResources().getDisplayMetrics().heightPixels;
            setMeasuredDimension(W, H);

            pad = dp(22f);
            cut = dp(14f);
            panelW = Math.min(W - dp(32f), dp(560f));
            if (panelW < dp(240f)) panelW = Math.max(dp(200f), W - dp(16f));
            innerW = panelW - pad * 2f;
            float maxPanelH = H - dp(48f);

            titleLines = wrap(b.title, titlePaint, innerW);
            titleH = titleLines.size() * lineH(titlePaint);
            msgLines = wrap(b.message, msgPaint, innerW);
            msgH = msgLines.size() * lineH(msgPaint);

            itemLines.clear(); itemTops.clear(); itemHeights.clear();
            itemsH = 0f;
            if (b.items != null) {
                float itemPadX = dp(14f);
                float itemLineH = lineH(itemPaint);
                for (int i = 0; i < b.items.length; i++) {
                    List<String> lines = wrap(b.items[i], itemPaint, Math.max(dp(40f), innerW - itemPadX * 2f));
                    if (lines.isEmpty()) lines.add("");
                    itemLines.add(lines);
                    float rh = Math.max(dp(46f), lines.size() * itemLineH + dp(16f));
                    itemHeights.add(rh);
                }
                float gap = dp(6f);
                for (int i = 0; i < itemHeights.size(); i++) itemsH += itemHeights.get(i) + (i > 0 ? gap : 0f);
            }

            customDesiredH = 0f;
            if (customHost != null) {
                customHost.measure(MeasureSpec.makeMeasureSpec(Math.max(1, Math.round(innerW)), MeasureSpec.EXACTLY),
                        MeasureSpec.makeMeasureSpec(0, MeasureSpec.UNSPECIFIED));
                customDesiredH = customHost.getMeasuredHeight();
                if (customDesiredH <= 0f) customDesiredH = dp(48f);
            }

            float gap = dp(12f);
            float bodyH = 0f;
            if (msgH > 0f) bodyH += msgH;
            if (itemsH > 0f) bodyH += (bodyH > 0f ? gap : 0f) + itemsH;
            if (customDesiredH > 0f) bodyH += (bodyH > 0f ? gap : 0f) + customDesiredH;

            buildButtonSpecs();
            float buttonH = dp(44f);
            float buttonArea = buttonKinds.isEmpty() ? 0f : dp(14f) + buttonH;
            float contentGap = (titleH > 0f && bodyH > 0f) ? gap : 0f;
            float desiredH = pad + titleH + contentGap + bodyH + buttonArea + pad;
            panelH = Math.min(maxPanelH, Math.max(dp(130f), desiredH));
            panelL = (W - panelW) / 2f;
            panelT = (H - panelH) / 2f;

            contentTop = panelT + pad + titleH + contentGap;
            float buttonsTop = panelT + panelH - pad - buttonH;
            contentBottom = buttonKinds.isEmpty() ? panelT + panelH - pad : buttonsTop - dp(14f);
            contentAreaH = Math.max(0f, contentBottom - contentTop);

            // layout for purely textual content (message + items)
            contentH = 0f;
            if (msgH > 0f) contentH += msgH;
            if (itemsH > 0f) contentH += (contentH > 0f ? gap : 0f) + itemsH;
            maxScroll = customHost == null ? Math.max(0f, contentH - contentAreaH) : 0f;
            scroll = Math.max(0f, Math.min(scroll, maxScroll));

            float y = 0f;
            for (int i = 0; i < itemHeights.size(); i++) {
                itemTops.add(y);
                y += itemHeights.get(i) + dp(6f);
            }

            // custom view occupies the content area below any message
            customTop = contentTop + (msgH > 0f ? msgH + gap : 0f);
            float availCustom = Math.max(0f, contentBottom - customTop);
            customHostH = customHost == null ? 0f : Math.min(customDesiredH, availCustom);
            if (customHost != null) {
                customHost.measure(MeasureSpec.makeMeasureSpec(Math.max(1, Math.round(innerW)), MeasureSpec.EXACTLY),
                        MeasureSpec.makeMeasureSpec(Math.max(1, Math.round(customHostH)), MeasureSpec.EXACTLY));
            }

            // button row geometry (centred; neutral | negative | positive)
            if (!buttonKinds.isEmpty()) {
                int n = buttonKinds.size();
                float gapB = dp(10f);
                float bw = n == 1 ? Math.min(dp(220f), innerW)
                        : Math.min(dp(170f), (innerW - gapB * (n - 1)) / n);
                float total = n * bw + gapB * (n - 1);
                float x0 = panelL + (panelW - total) / 2f;
                float y0 = buttonsTop;
                for (int i = 0; i < n; i++) {
                    buttonRects.add(new RectF(x0 + i * (bw + gapB), y0, x0 + i * (bw + gapB) + bw, y0 + buttonH));
                }
            } else {
                buttonsTop = panelT + panelH - pad;
            }

            // measure customHost was already done; scroll offset only applies to text/items.
            if (customHost != null && getChildCount() == 0) addView(customHost);
        }

        @Override
        protected void onLayout(boolean changed, int l, int t, int r, int b) {
            if (customHost != null) {
                int left = Math.round(panelL + pad);
                int top = Math.round(customTop);
                int right = Math.round(panelL + pad + innerW);
                int bottom = Math.round(customTop + customHostH);
                if (bottom < top) bottom = top;
                customHost.layout(left, top, right, bottom);
            }
        }

        private void bevelPath(float l, float t, float r, float b, float c) {
            path.reset();
            path.moveTo(l + c, t);
            path.lineTo(r - c, t);
            path.lineTo(r, t + c);
            path.lineTo(r, b - c);
            path.lineTo(r - c, b);
            path.lineTo(l + c, b);
            path.lineTo(l, b - c);
            path.lineTo(l, t + c);
            path.close();
        }

        private float fitSize(String s, float base, float min, float maxW) {
            if (s == null || s.isEmpty()) return base;
            float w = buttonPaint.measureText(s);
            if (w <= maxW || w <= 0f) return base;
            return Math.max(min, base * maxW / w);
        }

        @Override
        protected void onDraw(Canvas c) {
            super.onDraw(c);
            int W = getWidth(), H = getHeight();
            // 最终口径：确认弹窗改用星盒当前主题色（C 调色板，随主题实时变化）+ 圆角面板 + 同一套主题按钮。
            int tBg = C.BG, tPanel = C.PANEL, tMint = C.MINT, tCream = C.CREAM, tDim = C.DIM, tLine2 = C.LINE2, tHot = C.HOT, tPanel2 = C.PANEL2;
            float rad = dp(20f);
            RectF pr = new RectF(panelL, panelT, panelL + panelW, panelT + panelH);
            // modal dim (theme background, translucent)
            fillPaint.setColor(C.al(tBg, 196));
            c.drawRect(0, 0, W, H, fillPaint);

            // outer glow + rounded theme panel
            strokePaint.setStrokeWidth(dp(7f));
            strokePaint.setColor(C.al(tMint, 44));
            c.drawRoundRect(pr, rad, rad, strokePaint);
            fillPaint.setColor(C.al(C.mix(tBg, tPanel, 0.72f), 252));
            c.drawRoundRect(pr, rad, rad, fillPaint);
            strokePaint.setStrokeWidth(dp(1.8f));
            strokePaint.setColor(C.al(C.mix(tLine2, tMint, 0.35f), 235));
            c.drawRoundRect(pr, rad, rad, strokePaint);

            // top accent line + small corner ticks
            float lineY = panelT + dp(1.4f);
            strokePaint.setStrokeWidth(dp(2.6f));
            strokePaint.setColor(tMint);
            c.drawLine(panelL + rad + dp(6f), lineY, panelL + rad + dp(44f), lineY, strokePaint);
            strokePaint.setStrokeWidth(dp(1.6f));
            strokePaint.setColor(C.al(tMint, 120));
            c.drawLine(panelL + panelW - rad - dp(44f), panelT + panelH - dp(1.4f),
                    panelL + panelW - rad - dp(6f), panelT + panelH - dp(1.4f), strokePaint);

            // title (centred, bold)
            titlePaint.setColor(tCream);
            float y = panelT + pad;
            for (String line : titleLines) {
                drawCentered(c, line, panelL + panelW / 2f, y + lineH(titlePaint) / 2f, titlePaint);
                y += lineH(titlePaint);
            }

            // content clip region
            int save = c.save();
            c.clipRect(panelL + pad, contentTop, panelL + panelW - pad, contentBottom);
            float cy = contentTop - scroll;
            if (!msgLines.isEmpty()) {
                msgPaint.setColor(C.al(tCream, 232));
                for (String line : msgLines) {
                    drawCentered(c, line, panelL + panelW / 2f, cy + lineH(msgPaint) / 2f, msgPaint);
                    cy += lineH(msgPaint);
                }
                if (!itemLines.isEmpty()) cy += dp(12f);
            }
            if (!itemLines.isEmpty()) {
                float itemPadX = dp(14f);
                float itemLineH = lineH(itemPaint);
                for (int i = 0; i < itemLines.size(); i++) {
                    float top = cy + itemTops.get(i);
                    float h = itemHeights.get(i);
                    boolean sel = b.singleChoice && i == b.selected;
                    boolean press = i == pressedItem;
                    RectF rr = rect;
                    rr.set(panelL + pad, top, panelL + panelW - pad, top + h);
                    float irad = dp(12f);
                    fillPaint.setColor(press ? C.al(C.mix(tPanel, tMint, 0.24f), 242)
                            : (sel ? C.al(C.mix(tPanel, tMint, 0.18f), 236) : C.al(C.mix(tBg, tPanel, 0.6f), 200)));
                    c.drawRoundRect(rr, irad, irad, fillPaint);
                    strokePaint.setStrokeWidth(dp(sel ? 2.0f : 1.2f));
                    strokePaint.setColor(sel ? tMint : (press ? C.al(tMint, 232) : C.al(tLine2, 170)));
                    c.drawRoundRect(rr, irad, irad, strokePaint);
                    // centred wrapped text
                    List<String> lines = itemLines.get(i);
                    float block = lines.size() * itemLineH;
                    float ty = top + (h - block) / 2f;
                    itemPaint.setColor(tCream);
                    for (String line : lines) {
                        drawCenteredFit(c, line, panelL + panelW / 2f, ty + itemLineH / 2f, itemPaint,
                                innerW - itemPadX * 2f);
                        ty += itemLineH;
                    }
                }
            }
            c.restoreToCount(save);

            // scrollbar for text / item content
            if (maxScroll > 0.5f) {
                float trackH = contentAreaH;
                float thumbH = Math.max(dp(28f), trackH * trackH / Math.max(1f, contentH));
                float thumbY = contentTop + (trackH - thumbH) * (scroll / maxScroll);
                fillPaint.setColor(C.al(tLine2, 112));
                c.drawRoundRect(new RectF(panelL + panelW - dp(7f), contentTop, panelL + panelW - dp(4f), contentBottom),
                        dp(2f), dp(2f), fillPaint);
                fillPaint.setColor(tMint);
                c.drawRoundRect(new RectF(panelL + panelW - dp(8f), thumbY, panelL + panelW - dp(3f), thumbY + thumbH),
                        dp(2.5f), dp(2.5f), fillPaint);
            }

            // keyboard-focus / edit hint not needed; draw buttons last
            for (int i = 0; i < buttonRects.size(); i++) {
                RectF rr = buttonRects.get(i);
                int kind = buttonKinds.get(i);
                boolean press = i == pressedButton;
                float brad = dp(12f);
                int sFill, sStroke, sInk;
                if (kind == 2) {
                    // 主按钮：主题主色实心 + 深色字（与其它确认弹窗/主题页同一套，不再红块）
                    sFill = press ? C.lighten(tMint, 0.22f) : tMint;
                    sStroke = C.lighten(tMint, 0.45f);
                    sInk = C.al(tBg, 255);
                    strokePaint.setStrokeWidth(dp(6f));
                    strokePaint.setColor(C.al(tMint, press ? 95 : 58));
                    c.drawRoundRect(new RectF(rr.left - dp(3f), rr.top - dp(3f), rr.right + dp(3f), rr.bottom + dp(3f)), brad + dp(3f), brad + dp(3f), strokePaint);
                    strokePaint.setStrokeWidth(dp(2.2f));
                } else {
                    sFill = press ? C.al(tPanel2, 250) : C.al(C.mix(tPanel, C.PANEL2, 0.55f), 246);
                    sStroke = press ? C.lighten(tMint, 0.2f) : C.al(tLine2, 232);
                    sInk = press ? tCream : C.al(tCream, 240);
                    strokePaint.setStrokeWidth(dp(1.6f));
                }
                fillPaint.setColor(sFill);
                c.drawRoundRect(rr, brad, brad, fillPaint);
                strokePaint.setColor(sStroke);
                c.drawRoundRect(rr, brad, brad, strokePaint);
                buttonPaint.setColor(sInk);
                String label = buttonLabels.get(i);
                float size = buttonPaint.getTextSize();
                float fit = fitSize(label, size, sp(11f), rr.width() - dp(16f));
                buttonPaint.setTextSize(fit);
                drawCentered(c, label, rr.centerX(), rr.centerY(), buttonPaint);
                buttonPaint.setTextSize(size);
            }
        }

        private void drawCentered(Canvas c, String s, float cx, float cy, Paint p) {
            if (s == null) return;
            Paint.FontMetrics fm = p.getFontMetrics();
            float baseline = cy - (fm.ascent + fm.descent) / 2f;
            float w = p.measureText(s);
            c.drawText(s, cx - w / 2f, baseline, p);
        }

        private void drawCenteredFit(Canvas c, String s, float cx, float cy, Paint p, float maxW) {
            if (s == null) return;
            float base = p.getTextSize();
            float w = p.measureText(s);
            if (w > maxW && w > 0f) p.setTextSize(Math.max(sp(11f), base * maxW / w));
            drawCentered(c, s, cx, cy, p);
            p.setTextSize(base);
        }

        private int itemAt(float y) {
            if (y < contentTop || y > contentBottom) return -1;
            float local = y - contentTop + scroll;
            // item coordinates are offset by message height + gap if message exists
            float base = msgH > 0f ? msgH + dp(12f) : 0f;
            local -= base;
            for (int i = 0; i < itemTops.size(); i++) {
                if (local >= itemTops.get(i) && local <= itemTops.get(i) + itemHeights.get(i)) return i;
            }
            return -1;
        }

        private int buttonAt(float x, float y) {
            for (int i = 0; i < buttonRects.size(); i++) if (buttonRects.get(i).contains(x, y)) return i;
            return -1;
        }

        private boolean insidePanel(float x, float y) {
            return x >= panelL && x <= panelL + panelW && y >= panelT && y <= panelT + panelH;
        }

        @Override
        public boolean onTouchEvent(MotionEvent ev) {
            float x = ev.getX(), y = ev.getY();
            switch (ev.getActionMasked()) {
                case MotionEvent.ACTION_DOWN:
                    pressedButton = -1; pressedItem = -1; scrolling = false; pressedOutside = false;
                    downY = lastY = y;
                    if (!insidePanel(x, y)) {
                        pressedOutside = true;
                        return true;
                    }
                    pressedButton = buttonAt(x, y);
                    if (pressedButton < 0) pressedItem = itemAt(y);
                    invalidate();
                    return true;
                case MotionEvent.ACTION_MOVE:
                    if (pressedOutside) return true;
                    if (Math.abs(y - downY) > slop) {
                        scrolling = true;
                        pressedButton = -1;
                        pressedItem = -1;
                    }
                    if (scrolling && maxScroll > 0f) {
                        scroll = Math.max(0f, Math.min(maxScroll, scroll - (y - lastY)));
                        invalidate();
                    }
                    lastY = y;
                    return true;
                case MotionEvent.ACTION_UP: {
                    boolean outside = pressedOutside;
                    int btn = pressedButton, item = pressedItem;
                    boolean wasScrolling = scrolling;
                    pressedButton = -1; pressedItem = -1; pressedOutside = false; scrolling = false;
                    invalidate();
                    if (outside) {
                        if (owner != null && owner.canCancel()) owner.cancel();
                        return true;
                    }
                    if (!wasScrolling && btn >= 0 && btn < buttonRects.size() && buttonRects.get(btn).contains(x, y)) {
                        activateButton(btn);
                        return true;
                    }
                    if (!wasScrolling && item >= 0 && item == itemAt(y)) {
                        activateItem(item);
                        return true;
                    }
                    return true;
                }
                case MotionEvent.ACTION_CANCEL:
                    pressedButton = -1; pressedItem = -1; pressedOutside = false; scrolling = false;
                    invalidate();
                    return true;
                default:
                    return super.onTouchEvent(ev);
            }
        }

        private void activateButton(int idx) {
            int kind = buttonKinds.get(idx);
            Runnable r = kind == 2 ? b.positiveAction : (kind == 1 ? b.negativeAction : b.neutralAction);
            try {
                if (r != null) r.run();
            } finally {
                if (owner != null) owner.dismiss();
            }
        }

        private void activateItem(int idx) {
            try {
                if (b.itemClick != null) b.itemClick.onItem(idx);
            } finally {
                if (owner != null) owner.dismiss();
            }
        }
    }
}
