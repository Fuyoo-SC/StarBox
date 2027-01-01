package com.fuyoo.starbox;

import java.util.ArrayList;
import java.util.List;

/**
 * 语音唤醒词的小工具：预设、自定义校验、拼 KWS 关键词行，以及从识别结果里剥掉开头的唤醒词。
 * 剥词按无调拼音比（编辑距离 1，4 字词放宽到 2），这样「星盒」被识别成「星河 / 心和」也能剥干净。
 * 纯 Java，不碰 Android，电脑上可以直接跑测试。
 */
public final class WakeWords {
    private WakeWords() {}

    public static final String[] PRESETS = {"星盒", "星盒星盒", "小星盒", "星际星盒"};
    // 这 4 行跟唤醒模型 tokens.txt 对应，用 pypinyin 的带调拼音拆成声母/韵母后验证过
    private static final String[] PRESET_LINES = {
            "x īng h é @星盒",
            "x īng h é x īng h é @星盒星盒",
            "x iǎo x īng h é @小星盒",
            "x īng j ì x īng h é @星际星盒",
    };
    public static final String DEFAULT_PRESETS = "星盒";

    public static final class Config {
        public String inline = "";     // 直接喂 KeywordSpotter.createStream 的关键词行
        public String stripCsv = "";   // 剥前缀用的唤醒词，| 分隔
        public String error = "";      // 自定义词不合法的提示（预设不受影响）
    }

    public static boolean isCjk(char c) { return c >= 0x4E00 && c <= 0x9FFF; }

    /** 自定义唤醒词要求 2–4 个汉字，而且每个字都能在唤醒模型词表里找到读音。返回 "" 表示合法。 */
    public static String validateCustom(String word) {
        if (word == null) return "";
        String w = word.trim();
        if (w.isEmpty()) return "";
        if (w.length() < 2 || w.length() > 4) return "自定义唤醒词需要 2–4 个汉字";
        for (int i = 0; i < w.length(); i++) {
            if (!isCjk(w.charAt(i))) return "自定义唤醒词只能包含汉字";
        }
        if (WakeTokens.tokensOf(w) == null) return "这几个字里有模型不认识的读音，换几个常用字试试";
        return "";
    }

    public static boolean isPreset(String w) {
        if (w == null) return false;
        for (String p : PRESETS) if (p.equals(w)) return true;
        return false;
    }

    public static int presetIndex(String w) {
        for (int i = 0; i < PRESETS.length; i++) if (PRESETS[i].equals(w)) return i;
        return -1;
    }

    /** 规整 "星盒|小星盒" 这种多选串：只留合法预设、去重；全空回默认「星盒」。 */
    public static String normalizePresets(String csv) {
        StringBuilder sb = new StringBuilder();
        if (csv != null) {
            for (String p : csv.split("\\|")) {
                String w = p == null ? "" : p.trim();
                if (!isPreset(w)) continue;
                if (("|" + sb + "|").contains("|" + w + "|")) continue;
                if (sb.length() > 0) sb.append('|');
                sb.append(w);
            }
        }
        return sb.toString();
    }

    private static void appendWord(StringBuilder sb, String w) {
        if (("|" + sb + "|").contains("|" + w + "|")) return;
        if (sb.length() > 0) sb.append('|');
        sb.append(w);
    }

    private static void appendLine(StringBuilder sb, String line) {
        if (line == null || line.isEmpty()) return;
        if (sb.length() > 0) sb.append('\n');
        sb.append(line);
    }

    /** 设置里的预设多选 + 自定义词 → KWS 关键词行 + 剥离列表。 */
    public static Config build(String presetsCsv, String custom) {
        Config cfg = new Config();
        StringBuilder strip = new StringBuilder();
        StringBuilder inline = new StringBuilder();
        String presets = normalizePresets(presetsCsv);
        for (String w : presets.split("\\|")) {
            int idx = presetIndex(w);
            if (idx < 0) continue;
            appendWord(strip, w);
            appendLine(inline, PRESET_LINES[idx]);
        }
        String cw = custom == null ? "" : custom.trim();
        if (!cw.isEmpty()) {
            String err = validateCustom(cw);
            if (err.isEmpty()) {
                String t = WakeTokens.tokensOf(cw);
                if (t != null) {
                    appendWord(strip, cw);
                    appendLine(inline, t + " @" + cw);
                } else {
                    cfg.error = "自定义唤醒词无法编码";
                }
            } else {
                cfg.error = err;
            }
        }
        if (strip.length() == 0) {
            // 一个都没选（或者自定义词不合法）就退回默认「星盒」
            appendWord(strip, PRESETS[0]);
            appendLine(inline, PRESET_LINES[0]);
        }
        cfg.inline = inline.toString();
        cfg.stripCsv = strip.toString();
        return cfg;
    }

    public static final class Strip {
        public boolean matched = false;
        public String wake = "";
        public String rest = "";
        public boolean hasCommand = false;   // rest 里还有没有实际内容（汉字/字母/数字）
    }

    private static boolean textChar(char c) { return Character.isLetterOrDigit(c); }

    private static String charPy(char ch) {
        if (ch < 128) return String.valueOf(Character.toLowerCase(ch));
        String p = VoiceCommandMatcher.charPinyin(ch);
        return p == null ? "" : p;
    }

    private static int skipNonText(String s, int i) {
        while (i < s.length() && !textChar(s.charAt(i))) i++;
        return i;
    }

    /**
     * 把 raw 开头连续的唤醒词剥掉（连着说两遍也认，最多剥 3 轮）。
     * 先按拼音近似匹配；实在剥不掉就原样返回，让后面的指令匹配器自己处理。
     */
    public static Strip stripWake(String raw, String stripCsv) {
        Strip out = new Strip();
        String text = raw == null ? "" : raw;
        out.rest = text.trim();
        if (text.isEmpty() || stripCsv == null || stripCsv.isEmpty()) return out;

        List<String> wakes = new ArrayList<>();
        List<String> wakePy = new ArrayList<>();
        for (String w : stripCsv.split("\\|")) {
            String x = w == null ? "" : w.trim();
            if (x.isEmpty()) continue;
            String py = VoiceCommandMatcher.pinyin(x);
            if (py.isEmpty()) continue;
            wakes.add(x);
            wakePy.add(py);
        }
        if (wakes.isEmpty()) return out;

        int pos = 0;
        boolean matchedAny = false;
        String firstWake = "";
        for (int round = 0; round < 3; round++) {
            int start = skipNonText(text, pos);
            if (start >= text.length()) break;
            int bestRawEnd = -1, bestWakeIdx = -1, bestDist = Integer.MAX_VALUE;
            for (int wi = 0; wi < wakes.size(); wi++) {
                String wp = wakePy.get(wi);
                int tol = wp.length() >= 9 ? 2 : 1;
                StringBuilder py = new StringBuilder();
                int idx = start, count = 0;
                int localEnd = -1, localDist = Integer.MAX_VALUE;
                while (idx < text.length() && count < 6) {
                    char ch = text.charAt(idx);
                    if (!textChar(ch)) { idx++; continue; }
                    String cp = charPy(ch);
                    if (cp.isEmpty()) break;      // 认不出读音的字不硬凑
                    py.append(cp);
                    idx++;
                    count++;
                    int d = editDistance(py.toString(), wp);
                    if (d <= tol && (d < localDist || (d == localDist && idx > localEnd))) {
                        localDist = d;
                        localEnd = idx;
                    }
                    if (d == 0) break;            // 完全命中就不用再看更长的前缀
                }
                if (localEnd > 0) {
                    boolean better = localDist < bestDist || (localDist == bestDist && (bestRawEnd < 0 || localEnd > bestRawEnd));
                    if (better) {
                        bestDist = localDist;
                        bestRawEnd = localEnd;
                        bestWakeIdx = wi;
                    }
                }
            }
            if (bestRawEnd < 0) break;
            matchedAny = true;
            if (firstWake.isEmpty() && bestWakeIdx >= 0) firstWake = wakes.get(bestWakeIdx);
            pos = bestRawEnd;
        }
        out.matched = matchedAny;
        out.wake = firstWake;
        int rstart = matchedAny ? skipNonText(text, pos) : 0;
        String rest = matchedAny ? text.substring(rstart).trim() : out.rest;
        out.rest = rest;
        // 至少 2 个有效字符才算有指令：识别一半只蹦出「心」这种单字时别当成指令
        int textCount = 0;
        for (int i = 0; i < rest.length(); i++) {
            if (textChar(rest.charAt(i))) textCount++;
        }
        out.hasCommand = textCount >= 2;
        return out;
    }

    private static int editDistance(String a, String b) {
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
                cur[j] = Math.min(Math.min(cur[j - 1] + 1, prev[j] + 1), prev[j - 1] + cost);
            }
            int[] t = prev; prev = cur; cur = t;
        }
        return prev[lb];
    }
}
