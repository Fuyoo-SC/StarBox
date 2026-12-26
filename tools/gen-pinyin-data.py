#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""从 pypinyin 生成 PinyinData.java（常用汉字 -> 去声调拼音，单字只取一个读音）。

用法（需要 pypinyin）:
    PYTHONPATH=.../_toolchain/py python tools/gen-pinyin-data.py
"""
import os
import sys

import pypinyin
from pypinyin import Style

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, "android", "java", "com", "scmfd", "app", "PinyinData.java")


def main():
    parts = []
    for cp in range(0x4E00, 0xA000):
        ch = chr(cp)
        try:
            r = pypinyin.pinyin(ch, style=Style.NORMAL, heteronym=False, errors=lambda x: None)
        except Exception:
            r = []
        if not r or not r[0] or not r[0][0]:
            continue
        py = r[0][0].strip().lower().replace("ü", "v")
        py = "".join(c for c in py if "a" <= c <= "z")
        if not py:
            continue
        parts.append(ch + py)
    table = "".join(parts)
    lines = []
    lines.append("package com.fuyoo.starbox;")
    lines.append("")
    lines.append("/** 由 tools/gen-pinyin-data.py 用 pypinyin 生成，别手改：汉字后面紧跟它的拼音字母（去声调，只取一个读音）。 */")
    lines.append("public final class PinyinData {")
    lines.append("    private PinyinData() {}")
    lines.append("    private static final String[] CHUNKS = {")
    step = 8000
    for i in range(0, len(table), step):
        lines.append('            "' + table[i:i + step] + '",')
    lines.append("    };")
    lines.append("    /** 汉字后面紧跟它的拼音字母；运行时拼起来，单个字面量会超 64KB */")
    lines.append("    public static final String TABLE = join();")
    lines.append("    private static String join() {")
    lines.append("        StringBuilder sb = new StringBuilder(90000);")
    lines.append("        for (String c : CHUNKS) sb.append(c);")
    lines.append("        return sb.toString();")
    lines.append("    }")
    lines.append("}")
    lines.append("")
    os.makedirs(os.path.dirname(OUT), exist_ok=True)
    with open(OUT, "w", encoding="utf-8", newline="\n") as f:
        f.write("\n".join(lines))
    print("wrote %s: %d chars, table %d chars" % (OUT, len(parts), len(table)))


if __name__ == "__main__":
    main()
