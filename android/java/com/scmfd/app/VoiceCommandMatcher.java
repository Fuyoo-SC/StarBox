package com.fuyoo.starbox;

import java.text.Normalizer;
import java.util.ArrayList;
import java.util.Collections;
import java.util.Comparator;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;

/**
 * 把识别出来的一句话对到 VoiceCommandsData 里的某个动作。
 * 纯 Java，不碰 Android 的东西，方便在电脑上直接跑 tools/VoiceCommandMatcherTest.java。
 *
 * 匹配顺序：归一化 → 整句等于别名 → 去掉句首动词后等于别名 → 包含别名 → 差一两个字容错。
 * 打开 pinyinFirst（设置里的「拼音容错」）后，再按拼音比一遍：同音字不一样也能对上。
 */
public final class VoiceCommandMatcher {
    private VoiceCommandMatcher() {}

    public static final class Match {
        public String norm = "";
        public String action = null;   // 没匹配上就是 null
        public String label = "";
        public String alias = "";
        public String method = "";     // exact / core / contains / fuzzy / pinyin / pinyin-contains / pinyin-fuzzy
        public float score = 0f;
        public boolean confirm = false;
        public boolean ambiguous = false;
        public String note = "";       // 歧义时候选的名字
    }

    private static final class Entry {
        String action;
        String label;
        String alias;
        String aliasNorm;
        String aliasPy;
        boolean confirm;
    }

    private static final class Candidate {
        Entry e;
        float score;
        String method;
        int aliasLen;
    }

    // 口语里常带的废话，识别出来先扔掉
    private static final String[] FILLERS = {
            "请", "帮我", "帮忙", "麻烦", "一下", "把", "给我", "那个", "嗯", "呃",
            "谢谢", "可以吗", "好吗", "我想要", "我想", "我要", "现在", "请帮我"
    };
    // 句首动词，去掉后再试一次「核心词」
    private static final String[] PREFIX_VERBS = {
            "打开", "关闭", "关掉", "开启", "启用", "启动", "收起", "放下", "收放",
            "切换", "进入", "切到", "调到", "开", "关"
    };
    private static final String[] CONFIRM_WORDS = {
            "确认", "确定", "是", "是的", "好", "好的", "执行", "执行吧", "可以", "对", "没错", "同意", "继续", "嗯"
    };
    private static final String[] CANCEL_WORDS = {
            "取消", "算了", "不用", "不用了", "不要", "不是", "否", "不", "别执行", "放弃", "停止"
    };

    private static Entry[] entries = null;
    private static Map<Character, String> pyMap = null;

    private static synchronized void ensureInit() {
        if (entries != null) return;
        // 解析 PinyinData.TABLE：一个汉字后面紧跟它的拼音字母
        Map<Character, String> pm = new HashMap<>(24576);
        String t = PinyinData.TABLE;
        int i = 0;
        while (i < t.length()) {
            char ch = t.charAt(i++);
            int s = i;
            while (i < t.length() && t.charAt(i) < 128) i++;
            if (i > s) pm.put(ch, t.substring(s, i));
        }
        pyMap = pm;

        List<Entry> list = new ArrayList<>();
        for (String[] c : VoiceCommandsData.COMMANDS) {
            if (c == null || c.length < 4) continue;
            String action = c[0] == null ? "" : c[0].trim();
            String label = c[1] == null ? "" : c[1].trim();
            boolean confirm = "1".equals(c[2] == null ? "" : c[2].trim());
            String[] aliases = c[3] == null ? new String[0] : c[3].split("\\|");
            for (String rawAlias : aliases) {
                String alias = rawAlias == null ? "" : rawAlias.trim();
                String an = normalize(alias);
                if (action.isEmpty() || an.length() < 2) continue;
                Entry e = new Entry();
                e.action = action; e.label = label; e.alias = alias; e.aliasNorm = an; e.confirm = confirm;
                e.aliasPy = toPinyin(an);
                list.add(e);
            }
        }
        entries = list.toArray(new Entry[0]);
    }

    /** 全角转半角、小写、只留字母数字，再把「请/帮我/一下」这类词删掉。 */
    public static String normalize(String s) {
        if (s == null) return "";
        String n;
        try {
            n = Normalizer.normalize(s, Normalizer.Form.NFKC).toLowerCase(Locale.ROOT);
        } catch (Throwable t) {
            n = s.toLowerCase(Locale.ROOT);
        }
        StringBuilder sb = new StringBuilder(n.length());
        for (int i = 0; i < n.length(); i++) {
            char ch = n.charAt(i);
            if (Character.isLetterOrDigit(ch)) sb.append(ch);
        }
        String r = sb.toString();
        for (String f : FILLERS) r = r.replace(f, "");
        return r;
    }

    /** 汉字转无调拼音；字母数字原样保留，查不到拼音的字也原样保留。 */
    private static String toPinyin(String s) {
        if (s == null || s.isEmpty()) return "";
        StringBuilder sb = new StringBuilder(s.length() * 3);
        for (int i = 0; i < s.length(); i++) {
            char ch = s.charAt(i);
            if (ch < 128) { sb.append(ch); continue; }
            String p = pyMap == null ? null : pyMap.get(ch);
            if (p != null) sb.append(p); else sb.append(ch);
        }
        return sb.toString();
    }

    /** 给唤醒词剥离用：整句转无调拼音（字母数字原样）。 */
    public static String pinyin(String s) { ensureInit(); return toPinyin(s); }

    /** 单个汉字的无调拼音，查不到返回 null。 */
    public static String charPinyin(char ch) { ensureInit(); return pyMap == null ? null : pyMap.get(ch); }

    private static String stripVerb(String n) {
        for (String v : PREFIX_VERBS) {
            if (n.length() > v.length() + 1 && n.startsWith(v)) return n.substring(v.length());
        }
        return n;
    }

    private static int levenshtein(String a, String b) {
        int la = a.length(), lb = b.length();
        if (la == 0) return lb;
        if (lb == 0) return la;
        int[] prev = new int[lb + 1];
        int[] cur = new int[lb + 1];
        for (int j = 0; j <= lb; j++) prev[j] = j;
        for (int i = 1; i <= la; i++) {
            cur[0] = i;
            char ca = a.charAt(i - 1);
            for (int j = 1; j <= lb; j++) {
                int cost = ca == b.charAt(j - 1) ? 0 : 1;
                int v = prev[j] + 1;
                int ins = cur[j - 1] + 1;
                int sub = prev[j - 1] + cost;
                if (ins < v) v = ins;
                if (sub < v) v = sub;
                cur[j] = v;
            }
            int[] tmp = prev; prev = cur; cur = tmp;
        }
        return prev[lb];
    }

    private static float scoreAlias(String norm, String stripped, Entry e) {
        String an = e.aliasNorm;
        if (norm.equals(an)) return 1.0f;
        // 去掉句首动词才命中的给 0.95：不能让它抢过「收起起落架」「打开护盾」这种整句就是别名的
        if (stripped.equals(an)) return 0.95f;
        if (an.length() >= 2 && (norm.contains(an) || stripped.contains(an))) {
            // 别名越长分越高，「放下起落架」要压过里面那个「起落架」
            return 0.86f + Math.min(0.09f, 0.012f * an.length());
        }
        if (an.length() >= 3) {
            int d = Math.min(levenshtein(norm, an), levenshtein(stripped, an));
            int maxD = an.length() >= 6 ? 2 : 1;
            if (d >= 1 && d <= maxD) {
                return 0.74f - 0.07f * (d - 1) + Math.min(0.05f, 0.008f * an.length());
            }
        }
        return 0f;
    }

    private static float scorePinyin(String normPy, String strippedPy, Entry e) {
        String ap = e.aliasPy;
        if (ap == null || ap.isEmpty()) return 0f;
        if (normPy.equals(ap)) return 0.93f;
        if (strippedPy.equals(ap)) return 0.90f;
        if (ap.length() >= 4 && (normPy.contains(ap) || strippedPy.contains(ap))) {
            return 0.83f + Math.min(0.07f, 0.010f * ap.length());
        }
        // 差一两个字母的音近容错，只对长别名开，免得把随便一句话匹配上去
        if (ap.length() >= 6) {
            int d = Math.min(levenshtein(normPy, ap), levenshtein(strippedPy, ap));
            int maxD = ap.length() >= 10 ? 2 : 1;
            if (d >= 1 && d <= maxD) {
                return 0.74f - 0.05f * (d - 1) + Math.min(0.03f, 0.003f * ap.length());
            }
        }
        return 0f;
    }

    private static String methodOf(String norm, String stripped, Entry e, float score) {
        if (score >= 0.999f) return "exact";
        String an = e.aliasNorm;
        if (stripped.equals(an)) return "core";
        if (norm.contains(an) || stripped.contains(an)) return "contains";
        return "fuzzy";
    }

    private static String pinyinMethodOf(String normPy, String strippedPy, Entry e, float score) {
        String ap = e.aliasPy;
        if (normPy.equals(ap) || strippedPy.equals(ap)) return "pinyin";
        if (ap.length() >= 4 && (normPy.contains(ap) || strippedPy.contains(ap))) return "pinyin-contains";
        return "pinyin-fuzzy";
    }

    public static Match match(String rawText) {
        return match(rawText, false);
    }

    /** pinyinFirst=true 时（设置里的「拼音优先」）：先按拼音找关键字，同音不同字也能锁定到正确指令；拼音对不上再按字匹配。 */
    public static Match match(String rawText, boolean pinyinFirst) {
        ensureInit();
        Match m = new Match();
        String norm = normalize(rawText);
        m.norm = norm;
        if (norm.isEmpty()) return m;
        String stripped = stripVerb(norm);
        if (pinyinFirst) {
            Match pm = runMatch(norm, stripped, toPinyin(norm), toPinyin(stripped), true);
            if (pm.action != null || pm.ambiguous) return pm;
        }
        return runMatch(norm, stripped, null, null, false);
    }

    private static Match runMatch(String norm, String stripped, String normPy, String strippedPy, boolean pinyinOnly) {
        Match m = new Match();
        m.norm = norm;
        Map<String, Candidate> bestByAction = new LinkedHashMap<>();
        for (Entry e : entries) {
            float sc;
            String how;
            if (pinyinOnly) {
                sc = scorePinyin(normPy, strippedPy, e);
                how = sc > 0f ? pinyinMethodOf(normPy, strippedPy, e, sc) : "";
            } else {
                sc = scoreAlias(norm, stripped, e);
                how = sc > 0f ? methodOf(norm, stripped, e, sc) : "";
            }
            if (sc <= 0f) continue;
            Candidate old = bestByAction.get(e.action);
            if (old == null || sc > old.score || (sc == old.score && e.aliasNorm.length() > old.aliasLen)) {
                Candidate c = new Candidate();
                c.e = e; c.score = sc; c.method = how; c.aliasLen = e.aliasNorm.length();
                bestByAction.put(e.action, c);
            }
        }
        if (bestByAction.isEmpty()) return m;

        List<Candidate> list = new ArrayList<>(bestByAction.values());
        Collections.sort(list, new Comparator<Candidate>() {
            @Override public int compare(Candidate a, Candidate b) {
                if (a.score != b.score) return a.score > b.score ? -1 : 1;
                if (a.aliasLen != b.aliasLen) return b.aliasLen - a.aliasLen;
                return a.e.action.compareTo(b.e.action);
            }
        });
        Candidate top = list.get(0);
        if (top.score < 0.65f) return m;
        if (list.size() > 1) {
            Candidate second = list.get(1);
            // 两个动作分数咬得太紧就别瞎猜了
            if (top.score - second.score < 0.015f) {
                m.ambiguous = true;
                m.note = top.e.label + " / " + second.e.label;
                m.score = top.score;
                return m;
            }
        }
        m.action = top.e.action;
        m.label = top.e.label;
        m.alias = top.e.alias;
        m.method = top.method;
        m.score = top.score;
        m.confirm = top.e.confirm;
        return m;
    }

    public static boolean isConfirmWord(String raw) {
        String n = normalize(raw);
        if (n.isEmpty()) return false;
        for (String w : CONFIRM_WORDS) if (n.equals(normalize(w))) return true;
        return n.contains("确认") || n.contains("确定") || n.equals("好") || n.equals("嗯");
    }

    public static boolean isCancelWord(String raw) {
        String n = normalize(raw);
        if (n.isEmpty()) return false;
        for (String w : CANCEL_WORDS) if (n.equals(normalize(w))) return true;
        return n.contains("取消") || n.contains("算了") || n.contains("不用");
    }
}
