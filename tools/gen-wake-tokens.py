# -*- coding: utf-8 -*-
"""生成 WakeTokens.java：汉字 -> 语音唤醒模型（kws-zipformer-wenetspeech-3.3M）用的拼音 token 串。
用法: python tools/gen-wake-tokens.py <tokens.txt 路径>
tokens.txt 就取模型目录里的 tokens.txt（初始/声母/带调韵母，如 x / īng / zh / ū）。
"""
import io
import os
import sys

_here = os.path.dirname(os.path.abspath(__file__))
for _cand in (os.path.join(_here, "..", "..", "_toolchain", "py"),
              os.path.join(os.getcwd(), "_toolchain", "py"),
              os.path.join(os.getcwd(), "..", "_toolchain", "py")):
    if os.path.isdir(_cand) and _cand not in sys.path:
        sys.path.insert(0, os.path.abspath(_cand))
from pypinyin import lazy_pinyin, Style

OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "android", "java", "com", "scmfd", "app", "WakeTokens.java")


def main():
    if len(sys.argv) < 2:
        raise SystemExit("usage: gen-wake-tokens.py <tokens.txt>")
    toks = set()
    with io.open(sys.argv[1], encoding="utf-8") as f:
        for line in f:
            p = line.rstrip("\n").split(" ")
            if len(p) >= 2:
                toks.add(p[0])

    def tokenize(syl):
        i = 0
        got = []
        while i < len(syl):
            hit = None
            for L in range(len(syl) - i, 0, -1):
                if syl[i:i + L] in toks:
                    hit = syl[i:i + L]
                    break
            if hit is None:
                return None
            got.append(hit)
            i += len(hit)
        return " ".join(got)

    entries = []
    lo, hi = 0x4E00, 0x9FFF
    chars = [chr(c) for c in range(lo, hi + 1)]
    syls = lazy_pinyin(chars, style=Style.TONE)
    for ch, syl in zip(chars, syls):
        if not syl or len(syl) > 6:
            continue
        enc = tokenize(syl)
        if enc:
            entries.append(ch + enc)  # 字 + token串；条目之间用 | 分隔

    # 单条字符串字面量别太大（按 UTF-8 字节 < 65535），按字符数切块
    chunks = []
    cur = []
    size = 0
    for e in entries:
        if size + len(e) + 1 > 5000:
            chunks.append("|".join(cur))
            cur = []
            size = 0
        cur.append(e)
        size += len(e) + 1
    if cur:
        chunks.append("|".join(cur))

    lines = []
    lines.append("package com.fuyoo.starbox;")
    lines.append("")
    lines.append("import java.util.HashMap;")
    lines.append("import java.util.Map;")
    lines.append("")
    lines.append("/** 由 tools/gen-wake-tokens.py 生成，别手改：汉字 -> 唤醒模型的拼音 token 串（声母/带调韵母，空格分隔）。 */")
    lines.append("public final class WakeTokens {")
    lines.append("    private WakeTokens() {}")
    lines.append("    private static final String[] CHUNKS = {")
    for c in chunks:
        lines.append('            "' + c + '",')
    lines.append("    };")
    lines.append("    private static Map<Character, String> map = null;")
    lines.append("")
    lines.append("    private static synchronized Map<Character, String> map() {")
    lines.append("        if (map != null) return map;")
    lines.append("        Map<Character, String> m = new HashMap<>(24576);")
    lines.append("        for (String c : CHUNKS) {")
    lines.append("            int s = 0, n = c.length();")
    lines.append("            while (s < n) {")
    lines.append("                int e = c.indexOf('|', s);")
    lines.append("                if (e < 0) e = n;")
    lines.append("                if (e > s) m.put(c.charAt(s), c.substring(s + 1, e));")
    lines.append("                s = e + 1;")
    lines.append("            }")
    lines.append("        }")
    lines.append("        map = m;")
    lines.append("        return m;")
    lines.append("    }")
    lines.append("")
    lines.append("    /** 一个字对应的 token 串；模型词表里没有的字返回 null。 */")
    lines.append("    public static String tokensOf(char ch) { return map().get(ch); }")
    lines.append("")
    lines.append("    /** 整词转成 \"x īng h é\" 这样的 token 串；有字不支持时返回 null。 */")
    lines.append("    public static String tokensOf(String word) {")
    lines.append("        if (word == null || word.isEmpty()) return null;")
    lines.append("        StringBuilder sb = new StringBuilder();")
    lines.append("        for (int i = 0; i < word.length(); i++) {")
    lines.append("            String t = tokensOf(word.charAt(i));")
    lines.append("            if (t == null) return null;")
    lines.append("            if (sb.length() > 0) sb.append(' ');")
    lines.append("            sb.append(t);")
    lines.append("        }")
    lines.append("        return sb.toString();")
    lines.append("    }")
    lines.append("}")
    lines.append("")
    os.makedirs(os.path.dirname(OUT), exist_ok=True)
    with open(OUT, "w", encoding="utf-8", newline="\n") as f:
        f.write("\n".join(lines))
    print("wrote %s: %d chars, %d chunks, %d bytes" % (OUT, len(entries), len(chunks), os.path.getsize(OUT)))


if __name__ == "__main__":
    main()
