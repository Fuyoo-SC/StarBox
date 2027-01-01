package com.fuyoo.starbox;

import android.app.Activity;
import android.content.Context;
import android.graphics.Rect;
import android.os.Handler;
import android.os.Looper;
import android.text.Editable;
import android.text.InputFilter;
import android.text.InputType;
import android.text.Spannable;
import android.text.TextWatcher;
import android.view.Gravity;
import android.view.KeyEvent;
import android.view.MotionEvent;
import android.view.View;
import android.view.ViewGroup;
import android.view.ViewTreeObserver;
import android.view.WindowManager;
import android.view.inputmethod.BaseInputConnection;
import android.view.inputmethod.EditorInfo;
import android.view.inputmethod.InputMethodManager;
import android.widget.EditText;
import android.widget.FrameLayout;
import android.widget.TextView;

/**
 * Soft-keyboard carrier for the native star map search bar.
 *
 * <p>The star map draws its own search field on the Canvas. Android IMEs (especially Huawei / OPPO /
 * Baidu) only raise reliably for a real, visible EditText, so this helper attaches one transparent
 * carrier to the Activity's content view while the search bar is focused. It never creates a dialog
 * or a WebView, does not touch the app's main input carrier, and returns false from onTouchEvent so
 * touches still reach the cockpit canvas.</p>
 */
final class StarMapInput {
    interface Listener {
        void onSearchText(String text);
        void onSearchEnter();
        void onSearchFocus(boolean focused);
    }

    private static final long RETRY_1 = 60L, RETRY_2 = 180L, RETRY_3 = 420L;

    private final Context context;
    private final Listener listener;
    private final Handler handler = new Handler(Looper.getMainLooper());
    private Carrier edit;
    private ViewGroup host;
    private boolean active;
    private boolean hiding;
    private long shownAt;
    private boolean kbSeen;
    private final Runnable retry1 = () -> {
        if (!active || edit == null) return;
        edit.requestFocusFromTouch();
        edit.requestFocus();
        edit.setSelection(Math.max(0, Math.min(edit.getSelectionStart(), edit.getText().length())));
        InputMethodManager imm = imm();
        if (imm != null) imm.showSoftInput(edit, InputMethodManager.SHOW_IMPLICIT);
    };
    private final Runnable retry2 = () -> {
        if (!active || edit == null) return;
        if (!edit.hasFocus()) edit.requestFocusFromTouch();
        InputMethodManager imm = imm();
        if (imm != null && !imm.isAcceptingText()) imm.showSoftInput(edit, InputMethodManager.SHOW_FORCED);
    };
    private final Runnable retry3 = () -> {
        if (!active || edit == null) return;
        if (!edit.hasFocus()) { edit.requestFocusFromTouch(); edit.requestFocus(); }
        InputMethodManager imm = imm();
        if (imm != null && !imm.isAcceptingText()) imm.toggleSoftInput(InputMethodManager.SHOW_FORCED, 0);
    };
    private final ViewTreeObserver.OnGlobalLayoutListener layoutWatcher =
            new ViewTreeObserver.OnGlobalLayoutListener() {
                @Override public void onGlobalLayout() {
                    if (!active || host == null || edit == null) return;
                    Rect r = new Rect();
                    host.getWindowVisibleDisplayFrame(r);
                    int screenH = host.getRootView().getHeight();
                    boolean kb = screenH > 0 && (screenH - r.bottom) > screenH * 0.12;
                    if (kb) { kbSeen = true; return; }
                    if (kbSeen && System.currentTimeMillis() - shownAt > 500L) hide();
                }
            };

    StarMapInput(Context ctx, Listener l) {
        context = ctx;
        listener = l;
    }

    private InputMethodManager imm() {
        try {
            return (InputMethodManager) context.getSystemService(Context.INPUT_METHOD_SERVICE);
        } catch (Throwable ignored) {
            return null;
        }
    }

    boolean isActive() { return active; }

    String text() { return edit == null ? "" : edit.getText().toString(); }

    private void ensure() {
        if (edit != null) return;
        if (!(context instanceof Activity)) return;
        Activity act = (Activity) context;
        View content = act.findViewById(android.R.id.content);
        if (!(content instanceof ViewGroup)) return;
        host = (ViewGroup) content;
        Carrier f = new Carrier(act);
        f.setInputType(InputType.TYPE_CLASS_TEXT);
        f.setImeOptions(EditorInfo.IME_ACTION_SEARCH | EditorInfo.IME_FLAG_NO_EXTRACT_UI);
        f.setSingleLine(true);
        f.setFilters(new InputFilter[]{new InputFilter.LengthFilter(96)});
        f.setFocusable(true);
        f.setFocusableInTouchMode(true);
        f.setShowSoftInputOnFocus(true);
        f.setBackgroundColor(0x00000000);
        // Some IMEs ignore a fully transparent field; keep it at 1% alpha like the app's carrier.
        f.setTextColor(0xFF111111);
        f.setHintTextColor(0xFF111111);
        f.setCursorVisible(true);
        f.setAlpha(0.01f);
        f.setClickable(false);
        f.setLongClickable(false);
        f.setPadding(0, 0, 0, 0);
        f.setSaveEnabled(false);
        f.setVisibility(View.GONE);
        f.setOnEditorActionListener(new TextView.OnEditorActionListener() {
            @Override public boolean onEditorAction(TextView v, int actionId, KeyEvent event) {
                boolean enter = actionId == EditorInfo.IME_ACTION_SEARCH
                        || actionId == EditorInfo.IME_ACTION_GO
                        || actionId == EditorInfo.IME_ACTION_DONE
                        || (event != null && event.getKeyCode() == KeyEvent.KEYCODE_ENTER
                        && event.getAction() == KeyEvent.ACTION_DOWN);
                if (enter && !f.isComposingText()) { f.commitEnter(); return true; }
                return false;
            }
        });
        f.addTextChangedListener(new TextWatcher() {
            @Override public void beforeTextChanged(CharSequence s, int start, int count, int after) {}
            @Override public void onTextChanged(CharSequence s, int start, int before, int count) {
                if (!hiding) listener.onSearchText(s == null ? "" : s.toString());
            }
            @Override public void afterTextChanged(Editable s) {}
        });
        f.setOnFocusChangeListener(new View.OnFocusChangeListener() {
            @Override public void onFocusChange(View v, boolean hasFocus) {
                if (!hasFocus && active && !hiding) hide();
            }
        });
        f.setOnEnter(new Runnable() {
            @Override public void run() { listener.onSearchEnter(); }
        });
        int h = Math.max(1, Math.round(44f * act.getResources().getDisplayMetrics().density));
        FrameLayout.LayoutParams lp = new FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.MATCH_PARENT, h);
        lp.gravity = Gravity.BOTTOM | Gravity.START;
        host.addView(f, lp);
        host.getViewTreeObserver().addOnGlobalLayoutListener(layoutWatcher);
        edit = f;
    }

    /** Focus the search bar and raise the IME. Safe to call repeatedly. */
    void show(String current) {
        ensure();
        if (edit == null) return;
        hiding = true;
        if (edit.getVisibility() != View.VISIBLE) edit.setVisibility(View.VISIBLE);
        edit.setAlpha(0.01f);
        if (!current.equals(edit.getText().toString())) {
            edit.setText(current == null ? "" : current);
            edit.setSelection(edit.getText().length());
        }
        hiding = false;
        active = true;
        shownAt = System.currentTimeMillis();
        kbSeen = false;
        edit.setFocusable(true);
        edit.setFocusableInTouchMode(true);
        try {
            Activity act = (Activity) context;
            act.getWindow().setSoftInputMode(WindowManager.LayoutParams.SOFT_INPUT_ADJUST_RESIZE
                    | WindowManager.LayoutParams.SOFT_INPUT_STATE_ALWAYS_VISIBLE);
        } catch (Throwable ignored) {}
        handler.removeCallbacks(retry1); handler.removeCallbacks(retry2); handler.removeCallbacks(retry3);
        handler.postDelayed(retry1, RETRY_1);
        handler.postDelayed(retry2, RETRY_2);
        handler.postDelayed(retry3, RETRY_3);
        listener.onSearchFocus(true);
    }

    void setText(String text) {
        if (edit == null) return;
        hiding = true;
        if (!text.equals(edit.getText().toString())) {
            edit.setText(text == null ? "" : text);
            edit.setSelection(edit.getText().length());
        }
        hiding = false;
    }

    /** Hide the carrier, drop focus and dismiss the keyboard. */
    void hide() {
        if (edit == null) {
            if (active) { active = false; listener.onSearchFocus(false); }
            return;
        }
        if (!active && edit.getVisibility() != View.VISIBLE) return;
        active = false;
        hiding = true;
        handler.removeCallbacks(retry1); handler.removeCallbacks(retry2); handler.removeCallbacks(retry3);
        try {
            InputMethodManager imm = imm();
            if (imm != null) imm.hideSoftInputFromWindow(edit.getWindowToken(), 0);
        } catch (Throwable ignored) {}
        try { edit.clearFocus(); } catch (Throwable ignored) {}
        edit.setVisibility(View.GONE);
        hiding = false;
        listener.onSearchFocus(false);
    }

    /** Detach completely (used when the map closes). */
    void release() {
        hide();
        if (host != null && edit != null) {
            try { host.getViewTreeObserver().removeOnGlobalLayoutListener(layoutWatcher); } catch (Throwable ignored) {}
            try { host.removeView(edit); } catch (Throwable ignored) {}
        }
        edit = null;
        host = null;
        active = false;
    }

    /** Invisible carrier. Never consumes touches and handles Enter only when no IME composition is open. */
    private static final class Carrier extends EditText {
        private final Context ctx;
        private Runnable onEnter;
        private long lastEnterAt;

        Carrier(Context c) {
            super(c);
            ctx = c;
        }

        void setOnEnter(Runnable r) { onEnter = r; }

        boolean isComposingText() {
            try {
                CharSequence t = getText();
                if (t instanceof Spannable) {
                    return BaseInputConnection.getComposingSpanStart((Spannable) t) >= 0;
                }
            } catch (Throwable ignored) {}
            return false;
        }

        void commitEnter() {
            long now = System.currentTimeMillis();
            if (now - lastEnterAt < 220L) return;
            lastEnterAt = now;
            if (onEnter != null) onEnter.run();
        }

        @Override public boolean onTouchEvent(MotionEvent event) {
            // Return false so FrameLayout keeps dispatching the touch to CockpitView underneath.
            return false;
        }

        @Override public boolean onKeyPreIme(int keyCode, KeyEvent event) {
            if (keyCode == KeyEvent.KEYCODE_ENTER && event != null
                    && event.getAction() == KeyEvent.ACTION_DOWN && !isComposingText()) {
                commitEnter();
                return true;
            }
            return super.onKeyPreIme(keyCode, event);
        }

        @Override public boolean onKeyDown(int keyCode, KeyEvent event) {
            if (keyCode == KeyEvent.KEYCODE_ENTER && event != null
                    && event.getAction() == KeyEvent.ACTION_DOWN && !isComposingText()) {
                commitEnter();
                return true;
            }
            return super.onKeyDown(keyCode, event);
        }
    }
}
