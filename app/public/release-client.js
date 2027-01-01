/* Standalone pages stay pinned to the version they opened. Switching is a user action. */
(() => {
  'use strict';
  const path = /^\/releases\/([a-f0-9]{64})\//.exec(location.pathname);
  if (!path || !/^https?:$/.test(location.protocol)) return;
  const current = path[1];
  const request = {credentials: 'omit', cache: 'no-store', redirect: 'error', referrerPolicy: 'no-referrer'};
  let warned = '', fatal = false, confirmed = false, inFlight = false;
  addEventListener('error', event => {
    if (event.filename?.includes('/releases/' + current + '/')) fatal = true;
  }, true);

  // The HTML contains a canvas even if cockpit.js never starts.
  function rendered(build) {
    const canvas = document.getElementById('cockpit');
    const metrics = window.__sbPerf;
    // Build 68 reports the first completed scene after the splash. Earlier signed
    // pages only reported frame counters. Do not depend on pairing or telemetry.
    const sceneReady = metrics?.bootDone === true ||
      (build >= 65 && build < 68 && metrics?.bootDone === undefined && performance.now() >= 4300);
    return !fatal && !window.__sbDrawErr && !document.hidden &&
      sceneReady && document.readyState === 'complete' &&
      window.SB_DATA && window.SB_LANG && window.SBBridge && window.SBAtlas && window.SBFleet &&
      canvas && metrics?.drawCount > 0 && metrics.failedDraws === 0 &&
      metrics.canvasW > 0 && metrics.canvasH > 0 &&
      canvas.width === metrics.canvasW && canvas.height === metrics.canvasH &&
      getComputedStyle(canvas).position === 'fixed' &&
      [...document.querySelectorAll('link[rel="stylesheet"]')].every(link => link.sheet);
  }

  const finish = {
    zh: '请先结束对讲和当前操作，再打开新页面。',
    tw: '請先結束對講和目前操作，再開啟新頁面。',
    en: 'Finish transmitting and complete the current action before opening the page.',
    ja: '送信と現在の操作を終えてから、新しいページを開いてください。',
    fr: 'Terminez la transmission et l’action en cours avant d’ouvrir la page.',
    ru: 'Завершите передачу и текущее действие перед открытием страницы.',
    es: 'Termina la transmisión y la acción en curso antes de abrir la página.',
    de: 'Beende die Übertragung und die aktuelle Aktion, bevor du die Seite öffnest.',
    pt: 'Termine a transmissão e a ação atual antes de abrir a página.',
    it: 'Termina la trasmissione e l’azione in corso prima di aprire la pagina.',
    ko: '송신과 현재 작업을 마친 후 새 페이지를 여세요.',
    tr: 'Sayfayı açmadan önce iletimi ve geçerli işlemi tamamlayın.',
    pl: 'Przed otwarciem strony zakończ nadawanie i bieżącą czynność.',
    nl: 'Beëindig de uitzending en de huidige actie voordat je de pagina opent.',
    ar: 'أنه الإرسال والإجراء الحالي قبل فتح الصفحة.',
    hi: 'पेज खोलने से पहले प्रसारण और मौजूदा कार्रवाई पूरी करें।'
  };

  function notifyRelease(version, id) {
    if (warned === id || !document.body) return;
    warned = id;
    document.getElementById('sb-standalone-update')?.remove();
    let language = (navigator.language || 'zh').slice(0, 2);
    try {
      language = JSON.parse(localStorage.getItem('scmfd.cockpit.v1') || '{}').lang || language;
    } catch { /* A private tab may have disabled storage. */ }
    const index = window.SB_LANG?.codes.indexOf(language);
    const text = (label, fallback) => window.SB_LANG?.rows.find(row => row[0] === label)?.[index] || fallback;
    const box = document.createElement('aside');
    box.id = 'sb-standalone-update';
    box.setAttribute('role', 'status');
    box.dir = language === 'ar' ? 'rtl' : 'ltr';
    box.style.cssText = 'position:fixed;bottom:max(4%,env(safe-area-inset-bottom));left:50%;transform:translateX(-50%);z-index:2147483500;width:max-content;max-width:88vw;display:flex;align-items:center;flex-wrap:wrap;gap:10px;background:#092432f5;border:1px solid #5692a2;color:#ddf7ff;padding:10px 14px;border-radius:9px;font:14px/1.5 system-ui,sans-serif;box-shadow:0 8px 30px #0006';
    const label = document.createElement('span');
    label.textContent = text('当前版本', 'Current version') + ' ' + version;
    label.style.cssText = 'flex:1 1 200px;overflow-wrap:anywhere';
    const open = document.createElement('button');
    open.type = 'button';
    open.textContent = text('打开', 'Open');
    open.style.cssText = 'padding:9px 12px;min-height:40px;white-space:nowrap;background:#a7eced;color:#13313a;border:0;border-radius:4px;cursor:pointer';
    open.onclick = () => {
      if (typeof window.__sbCanOpenRelease !== 'function' || !window.__sbCanOpenRelease()) {
        label.textContent = finish[language] || finish.en;
        return;
      }
      window.open('/', '_blank', 'noopener,noreferrer');
    };
    const close = document.createElement('button');
    close.type = 'button';
    close.textContent = text('关闭', 'Close');
    close.style.cssText = 'padding:9px;min-height:40px;white-space:nowrap;background:none;border:0;color:#b3ccd4;cursor:pointer';
    close.onclick = () => box.remove();
    box.append(label, open, close);
    document.body.append(box);
  }

  async function check() {
    if (inFlight || document.hidden) return;
    inFlight = true;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 10000);
    const options = {...request, signal: controller.signal};
    try {
      const reply = await fetch('/_starbox/health', options);
      if (!reply.ok) return;
      const state = await reply.json();
      if (!state.ok || !Number.isSafeInteger(state.build) || !/^[a-f0-9]{64}$/.test(state.id)) return;
      if (state.id !== current) {
        confirmed = false;
        notifyRelease(state.version, state.id);
        return;
      }
      if (warned) {
        document.getElementById('sb-standalone-update')?.remove();
        warned = '';
      }
      if (!state.pending) {
        confirmed = true;
        return;
      }
      if (!rendered(state.build)) return;
      const ready = await fetch('/_starbox/ready', {
        ...options, method: 'POST', headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({id: current})
      });
      confirmed = ready.ok && (await ready.json()).ok;
    } catch { /* An offline page keeps its own verified resources. */ }
    finally {
      clearTimeout(timer);
      inFlight = false;
    }
  }

  addEventListener('load', () => {
    setTimeout(check, 1800);
    const retry = setInterval(() => { if (!confirmed) check(); }, 5000);
    setTimeout(() => clearInterval(retry), 120000);
  }, {once: true});
  setInterval(check, 60000);
  document.addEventListener('visibilitychange', check);
  addEventListener('online', check);
})();
