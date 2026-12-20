// Builds Lang.java from lang/strings-*.tsv (zh || en || ja || fr || ru || es || de || pt || it || ko || tr || pl || nl || ar || hi).
// The Traditional-Chinese column and the Simplified→Traditional character table are produced with the
// Windows locale mapper so no hand-written conversion table can drift.
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const DIR = __dirname;
const ROOT = path.join(DIR, '..');
const SRC = path.join(ROOT, 'java', 'com', 'scmfd', 'app');
const COLS = ['zh', 'en', 'ja', 'fr', 'ru', 'es', 'de', 'pt', 'it', 'ko', 'tr', 'pl', 'nl', 'ar', 'hi'];

// ---------------------------------------------------------------- read tables
const files = fs.readdirSync(DIR).filter(f => /^strings-\d+\.tsv$/.test(f)).sort();
const rows = [];
const seen = new Map();
for (const f of files) {
  const lines = fs.readFileSync(path.join(DIR, f), 'utf8').split(/\r?\n/);
  lines.forEach((ln, i) => {
    if (!ln.trim()) return;
    const parts = ln.split('||').map(s => s.trim());
    if (parts.length !== COLS.length) {
      throw new Error(`${f}:${i + 1} has ${parts.length} columns, expected ${COLS.length}: ${ln.slice(0, 60)}`);
    }
    if (seen.has(parts[0])) throw new Error(`duplicate key ${parts[0]} (${f}:${i + 1})`);
    seen.set(parts[0], true);
    rows.push(parts);
  });
}

// ---------------------------------------------------------------- coverage check
const javaFiles = ['CockpitView.java', 'Notif.java', 'MainActivity.java', 'Snapshot.java', 'TelemetryClient.java', 'BridgeFinder.java', 'UpdateChecker.java', 'BuildInfo.java'];
const used = new Set();
for (const jf of javaFiles) {
  const src = fs.readFileSync(path.join(SRC, jf), 'utf8');
  src.split('\n').forEach(ln => {
    if (/^\s*(\/\/|\*|\/\*)/.test(ln)) return;
    const re = /"((?:[^"\\]|\\.)*)"/g;
    let m;
    while ((m = re.exec(ln))) {
      const s = m[1].replace(/\\"/g, '"').replace(/\\\\/g, '\\');
      if (/[\u4e00-\u9fff]/.test(s)) used.add(s);
    }
  });
}
const missing = [...used].filter(s => !seen.has(s));
const extra = rows.map(r => r[0]).filter(s => !used.has(s));
if (missing.length) console.log('MISSING (not in tsv):\n  ' + missing.join('\n  '));
console.log(`keys: ${rows.length}, used in source: ${used.size}, missing: ${missing.length}, unused rows: ${extra.length}`);
if (extra.length) console.log('unused rows: ' + extra.join(' | '));

// ---------------------------------------------------------------- catalogue en → zh pairs (for tEn)
const cv = fs.readFileSync(path.join(SRC, 'CockpitView.java'), 'utf8');
const en2zh = [];
{
  const seenEn = new Set();
  const push = (zh, en) => {
    if (!/[\u4e00-\u9fff]/.test(zh) || seenEn.has(en)) return;
    seenEn.add(en);
    en2zh.push([en, zh]);
  };
  // button catalogue rows
  const re = /\{"([a-z_0-9:]+)", "([^"]+)", "([^"]+)", "([a-z]+)", "([01]?)"\}/g;
  let m;
  while ((m = re.exec(cv))) push(m[2], m[3]);
  // info panel titles
  const rt = /\.title\("([^"]+)", "([^"]+)"\)/g;
  while ((m = rt.exec(cv))) push(m[1], m[2]);
  // notification types
  const nf = fs.readFileSync(path.join(SRC, 'Notif.java'), 'utf8');
  const rn = /new Type\("([a-z_]+)", "([^"]+)", "([^"]+)", (true|false)\)/g;
  while ((m = rn.exec(nf))) push(m[2], m[3]);
}
console.log('catalogue en→zh pairs: ' + en2zh.length);

// ---------------------------------------------------------------- traditional chinese via Windows
function toTraditional(list) {
  const tmpIn = path.join(DIR, '.tw-in.json');
  const tmpOut = path.join(DIR, '.tw-out.json');
  const tmpPs = path.join(DIR, '.tw.ps1');
  if (fs.existsSync(tmpOut)) fs.unlinkSync(tmpOut);
  fs.writeFileSync(tmpIn, JSON.stringify(list), 'utf8');
  fs.writeFileSync(tmpPs, [
    'param([string]$In, [string]$Out)',
    'Add-Type -TypeDefinition @"',
    'using System; using System.Text; using System.Runtime.InteropServices;',
    'public class L {',
    '  [DllImport("kernel32.dll", CharSet=CharSet.Unicode)]',
    '  public static extern int LCMapStringW(uint Locale, uint Flags, string src, int len, StringBuilder dst, int dstlen);',
    '  public static string ToT(string s){ var sb=new StringBuilder(s.Length*4+16); int n = LCMapStringW(0x0404, 0x04000000, s, s.Length, sb, sb.Capacity); return n > 0 ? sb.ToString(0, n) : s; }',
    '}',
    '"@',
    '$list = [IO.File]::ReadAllText($In, [Text.Encoding]::UTF8) | ConvertFrom-Json',
    '$res = New-Object System.Collections.ArrayList',
    'foreach ($s in $list) { [void]$res.Add([L]::ToT([string]$s)) }',
    '$json = ConvertTo-Json -InputObject @($res) -Compress -Depth 3',
    '[IO.File]::WriteAllText($Out, $json, (New-Object Text.UTF8Encoding($false)))',
  ].join('\n'), 'utf8');
  execFileSync('powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', tmpPs, '-In', tmpIn, '-Out', tmpOut], { maxBuffer: 1 << 26 });
  const out = fs.readFileSync(tmpOut, 'utf8');
  fs.unlinkSync(tmpIn); fs.unlinkSync(tmpOut); fs.unlinkSync(tmpPs);
  return JSON.parse(out);
}

const zhList = rows.map(r => r[0]);
const twList = toTraditional(zhList);
rows.forEach((r, i) => { r.push(twList[i]); });

// simplified → traditional character table over every CJK char the UI uses
const chars = new Set();
const collect = s => { for (const ch of s) if (/[\u4e00-\u9fff]/.test(ch)) chars.add(ch); };
rows.forEach(r => r.forEach(collect));
en2zh.forEach(p => p.forEach(collect));
const charArr = [...chars].sort();
const twChars = toTraditional(charArr);
const pairs = charArr.map((c, i) => [c, twChars[i]]).filter(p => p[0] !== p[1]);
const T2S = pairs.map(p => p[0]).join('');
const S2T = pairs.map(p => p[1]).join('');

// ---------------------------------------------------------------- emit
const esc = s => s.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
const CHUNK = 110;
let body = '';
for (let i = 0; i < rows.length; i += CHUNK) {
  const part = rows.slice(i, i + CHUNK);
  body += `    private static final String[][] ROWS${Math.floor(i / CHUNK)} = {\n`;
  body += part.map(r => '            {' + r.map(c => '"' + esc(c) + '"').join(', ') + '},').join('\n');
  body += '\n    };\n\n';
}
const chunks = Math.ceil(rows.length / CHUNK);
const allRows = Array.from({ length: chunks }, (_, i) => `ROWS${i}`);

const java = `package com.scmfd.app;

import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;

/**
 * UI language. Every string in the cockpit is written in Simplified Chinese and translated on the fly:
 * {@link #t(String)} looks the Chinese source up in the current language and falls back to English,
 * then to Traditional Chinese and finally to the Chinese source itself, so a missing translation
 * never blanks a label. Generated by android/lang/gen.js from strings-*.tsv — edit the tsv, not this file.
 *
 * Row layout: {简体中文, English, 日本語, Français, Русский, Español, Deutsch, Português, Italiano,
 * 한국어, Türkçe, Polski, Nederlands, العربية, हिन्दी, 繁體中文}
 */
public final class Lang {
    /** {code, native name, English name} — shown in the language panel. */
    public static final String[][] LANGS = {
            {"zh", "简体中文", "Chinese (Simplified)"},
            {"tw", "繁體中文", "Chinese (Traditional)"},
            {"en", "English", "English"},
            {"ja", "日本語", "Japanese"},
            {"fr", "Français", "French"},
            {"ru", "Русский", "Russian"},
            {"es", "Español", "Spanish"},
            {"de", "Deutsch", "German"},
            {"pt", "Português", "Portuguese"},
            {"it", "Italiano", "Italian"},
            {"ko", "한국어", "Korean"},
            {"tr", "Türkçe", "Turkish"},
            {"pl", "Polski", "Polish"},
            {"nl", "Nederlands", "Dutch"},
            {"ar", "العربية", "Arabic"},
            {"hi", "हिन्दी", "Hindi"},
    };

    private static final String[] CODES = {"zh", "en", "ja", "fr", "ru", "es", "de", "pt", "it", "ko", "tr", "pl", "nl", "ar", "hi", "tw"};

${body}    private static final String[][] ROWS = merge(${allRows.join(', ')});

    /** Catalogue pairs {English, 简体中文} so an English sub-label can be translated too. */
    private static final String[][] EN2ZH = {
${en2zh.map(p => '            {"' + esc(p[0]) + '", "' + esc(p[1]) + '"},').join('\n')}
    };

    private static final String T2S = "${T2S}";
    private static final String S2T = "${S2T}";

    private static String code = "zh";
    private static final Map<String, Map<String, String>> MAPS = new HashMap<>();
    private static Map<String, String> en2zh = null;

    private Lang() {}

    public static String code() { return code; }

    public static void set(String c) {
        code = c == null || c.isEmpty() ? "zh" : c;
        for (String[] l : LANGS) if (l[0].equals(code)) return;
        code = "zh";
    }

    public static String nativeName(String c) {
        for (String[] l : LANGS) if (l[0].equals(c)) return l[1];
        return c;
    }

    private static String[][] merge(String[][]... parts) {
        List<String[]> all = new ArrayList<>();
        for (String[][] p : parts) for (String[] r : p) all.add(r);
        return all.toArray(new String[0][]);
    }

    private static Map<String, String> map(String c) {
        Map<String, String> m = MAPS.get(c);
        if (m != null) return m;
        m = new HashMap<>();
        int col = -1;
        for (int i = 0; i < CODES.length; i++) if (CODES[i].equals(c)) col = i;
        if (col > 0) for (String[] r : ROWS) m.put(r[0], r[col]);
        MAPS.put(c, m);
        return m;
    }

    /** Translate a Simplified-Chinese source string into the current language. */
    public static String t(String s) {
        if (s == null || s.isEmpty() || "zh".equals(code)) return s;
        String v = map(code).get(s);
        if (v != null && !v.isEmpty()) return v;
        String en = map("en").get(s);
        if (en != null && !en.isEmpty()) return en;
        if ("tw".equals(code)) return toTraditional(s);
        return s;
    }

    /** Translate a template with {0} / {1} placeholders. */
    public static String f(String template, Object... args) {
        String s = t(template);
        if (args == null) return s;
        for (int i = 0; i < args.length; i++) {
            String v = args[i] == null ? "" : String.valueOf(args[i]);
            s = s.replace("{" + i + "}", v);
        }
        return s;
    }

    /** Translate an English catalogue sub-label (falls back to the English text itself). */
    public static String tEn(String en) {
        if (en == null || en.isEmpty() || "zh".equals(code)) return en;
        if (en2zh == null) {
            en2zh = new HashMap<>();
            for (String[] p : EN2ZH) en2zh.put(p[0], p[1]);
        }
        String zh = en2zh.get(en);
        if (zh == null) return en;
        String tr = t(zh);
        if (en.contains("HOLD") && !tr.contains(t("长按"))) tr = tr + " · " + t("长按");
        return tr;
    }

    /** Simplified → Traditional for the characters this UI uses. */
    public static String toTraditional(String s) {
        if (s == null) return null;
        StringBuilder sb = new StringBuilder(s.length());
        for (int i = 0; i < s.length(); i++) {
            char c = s.charAt(i);
            int k = T2S.indexOf(c);
            sb.append(k >= 0 && k < S2T.length() ? S2T.charAt(k) : c);
        }
        return sb.toString();
    }
}
`;

fs.writeFileSync(path.join(SRC, 'Lang.java'), java, 'utf8');
console.log('wrote Lang.java: ' + rows.length + ' rows, ' + T2S.length + ' converted characters');
