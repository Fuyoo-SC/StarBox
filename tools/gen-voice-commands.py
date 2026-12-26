#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""从 android/voice-commands.tsv 生成 VoiceCommandsData.java。

改完词表跑一下：python tools/gen-voice-commands.py
顺便检查别名有没有重复 —— 归一化规则和 VoiceCommandMatcher.normalize() 保持一致。
"""
import os
import re
import sys
import unicodedata

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
TSV = os.path.join(ROOT, "android", "voice-commands.tsv")
OUT = os.path.join(ROOT, "android", "java", "com", "scmfd", "app", "VoiceCommandsData.java")

FILLERS = ["请", "帮我", "帮忙", "麻烦", "一下", "把", "给我", "那个", "嗯", "呃",
           "谢谢", "可以吗", "好吗", "我想要", "我想", "我要", "现在", "请帮我"]


def norm(s):
    s = unicodedata.normalize("NFKC", s or "").lower()
    s = "".join(ch for ch in s if ch.isalnum())
    for f in FILLERS:
        s = s.replace(f, "")
    return s


def java_str(s):
    return '"' + s.replace("\\", "\\\\").replace('"', '\\"') + '"'


def main():
    rows = []
    seen = {}
    errors = []
    with open(TSV, "r", encoding="utf-8") as f:
        for ln, line in enumerate(f, 1):
            raw = line.rstrip("\r\n")
            if not raw.strip() or raw.lstrip().startswith("#"):
                continue
            parts = raw.split("\t")
            if len(parts) != 4:
                errors.append(f"line {ln}: expected 4 tab-separated columns, got {len(parts)}")
                continue
            action, label, confirm, aliases = [p.strip() for p in parts]
            if not action or not label:
                errors.append(f"line {ln}: empty action/label")
                continue
            if confirm not in ("0", "1"):
                errors.append(f"line {ln}: confirm must be 0 or 1")
                continue
            alist = [a.strip() for a in aliases.split("|") if a.strip()]
            if not alist:
                errors.append(f"line {ln}: no aliases")
                continue
            for a in alist:
                n = norm(a)
                if len(n) < 2:
                    errors.append(f"line {ln}: alias '{a}' is too short after normalization")
                if n in seen and seen[n] != action:
                    errors.append(f"line {ln}: alias '{a}' duplicates action {seen[n]}")
                seen[n] = action
            rows.append((action, label, confirm, alist))

    # duplicate action ids
    ids = [r[0] for r in rows]
    for i in ids:
        if ids.count(i) > 1:
            errors.append(f"duplicate action id: {i}")
    if errors:
        print("ERRORS:")
        for e in sorted(set(errors)):
            print("  " + e)
        sys.exit(1)

    os.makedirs(os.path.dirname(OUT), exist_ok=True)
    lines = []
    lines.append("package com.fuyoo.starbox;")
    lines.append("")
    lines.append("/** 由 tools/gen-voice-commands.py 从 android/voice-commands.tsv 生成，别手改 */")
    lines.append("public final class VoiceCommandsData {")
    lines.append("    private VoiceCommandsData() {}")
    lines.append("")
    lines.append("    /** {action, 中文名, confirm(\"1\"/\"0\"), alias1|alias2|...} */")
    lines.append("    public static final String[][] COMMANDS = {")
    for action, label, confirm, alist in rows:
        lines.append("            {%s, %s, %s, %s}," % (java_str(action), java_str(label), java_str(confirm), java_str("|".join(alist))))
    lines.append("    };")
    lines.append("}")
    lines.append("")
    with open(OUT, "w", encoding="utf-8", newline="\n") as f:
        f.write("\n".join(lines))
    total_aliases = sum(len(r[3]) for r in rows)
    print(f"wrote {OUT}: {len(rows)} commands, {total_aliases} aliases")


if __name__ == "__main__":
    main()
