'use strict';
/*
 * 语音助手扩展包：OpenAI 兼容大模型客户端（/chat/completions）。
 * 只支持 http/https；Key 只在电脑端保存，日志里绝不打印。
 */
const http = require('http');
const https = require('https');
const { URL } = require('url');

function cleanBase(baseUrl) {
  let s = String(baseUrl || '').trim();
  while (s.endsWith('/')) s = s.slice(0, -1);
  if (!s) return '';
  if (!/^https?:\/\//i.test(s)) s = 'http://' + s;
  return s;
}

function endpoint(baseUrl) {
  const b = cleanBase(baseUrl);
  if (!b) return '';
  return /\/chat\/completions$/i.test(b) ? b : (b + '/chat/completions');
}

function chat(cfg, systemPrompt, userText, timeoutMs) {
  return new Promise((resolve) => {
    const base = cleanBase(cfg && cfg.baseUrl);
    const model = String((cfg && cfg.model) || '').trim();
    const key = String((cfg && cfg.apiKey) || '').trim();
    const url = endpoint(base);
    if (!url || !model) { resolve({ ok: false, error: 'missing_config', text: '' }); return; }
    let u;
    try { u = new URL(url); } catch (_) { resolve({ ok: false, error: 'bad_url', text: '' }); return; }
    if (u.protocol !== 'http:' && u.protocol !== 'https:') { resolve({ ok: false, error: 'bad_url', text: '' }); return; }
    const body = JSON.stringify({
      model,
      messages: [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: userText }
      ],
      temperature: 0,
      max_tokens: 120,
      stream: false
    });
    const mod = u.protocol === 'https:' ? https : http;
    const headers = { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body) };
    if (key) headers['Authorization'] = 'Bearer ' + key;
    const req = mod.request(u, { method: 'POST', headers, timeout: timeoutMs || 6000 }, (res) => {
      let buf = '';
      res.setEncoding('utf8');
      res.on('data', (d) => { if (buf.length < 200000) buf += d; });
      res.on('end', () => {
        if (res.statusCode < 200 || res.statusCode >= 300) {
          resolve({ ok: false, error: 'http_' + res.statusCode, text: '' });
          return;
        }
        try {
          const j = JSON.parse(buf);
          const msg = j && j.choices && j.choices[0] && j.choices[0].message;
          const content = msg && typeof msg.content === 'string' ? msg.content : '';
          resolve({ ok: true, text: content.trim(), error: '' });
        } catch (_) { resolve({ ok: false, error: 'bad_json', text: '' }); }
      });
    });
    req.on('timeout', () => { try { req.destroy(); } catch (_) {} resolve({ ok: false, error: 'timeout', text: '' }); });
    req.on('error', (e) => { resolve({ ok: false, error: 'network', text: '' }); });
    req.write(body);
    req.end();
  });
}

function cleanReply(text, raw) {
  let s = String(text || '').trim();
  if (!s) return '';
  s = s.replace(/^```[a-zA-Z]*\s*/g, '').replace(/```$/g, '').trim();
  s = s.split(/\r?\n/)[0].trim();
  s = s.replace(/^["'“”‘’「」]+|["'“”‘’「」]+$/g, '').trim();
  if (!s) return '';
  const rawLen = String(raw || '').length;
  if (s.length > Math.max(60, rawLen + 12)) return '';
  if (/^(抱歉|无法|作为|以下是|解释|注[:：])/.test(s)) return '';
  return s;
}

function buildCorrectPrompt(hotwords) {
  const words = Array.isArray(hotwords) ? hotwords.filter(Boolean).slice(0, 220) : [];
  const list = words.length ? ('可用指令与热词：' + words.join('、') + '。') : '';
  return '你是星盒（StarBox）《星际公民》语音指令的纠错器。' +
    '把用户口语里的同音字、漏字、多余语气词修正成最接近的星盒指令短句，保持原意，不要解释、不要加引号。' +
    '如果原句不是指令或拿不准，就原样输出原句。' + list;
}

async function correctText(assistantCfg, rawText, hotwords) {
  const sys = buildCorrectPrompt(hotwords);
  const r = await chat(assistantCfg, sys, String(rawText || ''), (assistantCfg && assistantCfg.timeoutMs) || 6000);
  if (!r.ok) return { ok: false, text: String(rawText || ''), error: r.error || 'llm_error' };
  const cleaned = cleanReply(r.text, rawText);
  if (!cleaned) return { ok: false, text: String(rawText || ''), error: 'bad_reply' };
  return { ok: true, text: cleaned, error: '' };
}

function buildAssistantPrompt(actions) {
  const list = Array.isArray(actions) ? actions.filter(a => a && a.id).slice(0, 120) : [];
  const lines = list.map(a => a.id + '=' + String(a.label || a.id)).join('；');
  return '你是星盒（StarBox）语音指令助手。根据用户的话，从允许的动作列表里挑一个最合适的动作 id；' +
    '找不到就返回 null。只输出 JSON：{"action":"动作id或null","text":"修正后的简短中文指令"}，不要输出其它内容。动作列表：' + lines;
}

function parseActionReply(text) {
  let s = String(text || '').trim();
  s = s.replace(/^```[a-zA-Z]*\s*/g, '').replace(/```$/g, '').trim();
  const i = s.indexOf('{');
  const j = s.lastIndexOf('}');
  if (i >= 0 && j > i) s = s.slice(i, j + 1);
  try {
    const o = JSON.parse(s);
    return { action: typeof o.action === 'string' && o.action.trim() ? o.action.trim() : null, text: typeof o.text === 'string' ? o.text.trim() : '' };
  } catch (_) { return null; }
}

async function assistantAct(assistantCfg, rawText, actions, hotwords) {
  const r = await chat(assistantCfg, buildAssistantPrompt(actions), String(rawText || ''), (assistantCfg && assistantCfg.timeoutMs) || 6000);
  if (!r.ok) return { ok: false, text: String(rawText || ''), action: null, error: r.error || 'llm_error' };
  const parsed = parseActionReply(r.text);
  if (!parsed) {
    const fixed = cleanReply(r.text, rawText);
    return { ok: !!fixed, text: fixed || String(rawText || ''), action: null, error: fixed ? '' : 'bad_reply' };
  }
  const allowed = new Set((Array.isArray(actions) ? actions : []).map(a => a && a.id).filter(Boolean));
  let act = parsed.action;
  if (act && !allowed.has(act)) act = null;
  const fixed = cleanReply(parsed.text, rawText) || String(rawText || '');
  return { ok: true, text: fixed, action: act, error: '' };
}

async function testLlm(assistantCfg) {
  const r = await chat(assistantCfg, '你是连通性测试助手，只回复 OK。', '回复 OK', 8000);
  return { ok: r.ok, ms: 0, error: r.error || '', text: r.ok ? r.text.slice(0, 40) : '' };
}

module.exports = { chat, correctText, assistantAct, testLlm, cleanBase, endpoint };
