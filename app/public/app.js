/* SC-MFD dashboard client: consumes the bridge's SSE stream and renders the MFD. */
(function () {
  'use strict';

  const $ = (id) => document.getElementById(id);
  const stage = $('stage');
  const RING_C = 2 * Math.PI * 172;       // hero shield ring circumference
  const DIAL_LEN = 243.1;                   // speed dial arc length
  const KEY_LABEL = {
    couple: '耦合', cruise: '巡航', gear: '起落架',
    master_scm: 'SCM 模式', master_nav: 'NAV 模式', master_stealth: '隐身模式',
    decoy: '诱饵', noise: '噪声', ping: '扫描',
  };

  // ------------------------------------------------------------------ pairing
  // The bridge prints a six-digit pairing code when it starts. Nothing that reads telemetry
  // or triggers a game action answers without it.
  const TOKEN_KEY = 'scmfd.token';
  let token = (localStorage.getItem(TOKEN_KEY) || '').trim();

  function authHeaders(extra) {
    const h = Object.assign({}, extra || {});
    if (token) h['X-MFD-Token'] = token;
    return h;
  }
  function apiFetch(path, opts) {
    const o = Object.assign({}, opts || {});
    o.headers = authHeaders(o.headers);
    return fetch(path, o);
  }
  function askToken() {
    const entered = window.prompt('请输入桥接控制台打印的 6 位配对码', token || '');
    if (entered === null) return false;
    token = entered.trim();
    if (!token) { localStorage.removeItem(TOKEN_KEY); return false; }
    localStorage.setItem(TOKEN_KEY, token);
    return true;
  }

  function fit() {
    const vw = window.innerWidth, vh = window.innerHeight;
    const designW = 1280, designH = 900;
    let s = Math.min(vw / designW, vh / designH);
    let w = designW;
    if (vw / vh > designW / designH) {
      // Wider than the design (e.g. a phone in landscape): scale by height and let the
      // flexible columns fill the extra width instead of leaving black side bars.
      s = vh / designH;
      w = Math.ceil(vw / s);
    }
    stage.style.width = w + 'px';
    stage.style.setProperty('--s', Math.max(0.2, s).toFixed(4));
  }
  window.addEventListener('resize', fit);
  window.addEventListener('orientationchange', () => setTimeout(fit, 120));
  fit();

  // ------------------------------------------------------------------ utils
  const t = (id, text) => { const el = $(id); if (el && el.textContent !== text) el.textContent = text; };
  const clamp01 = (v) => Math.max(0, Math.min(1, Number(v) || 0));
  function setRing(f) {
    const el = $('ringFill');
    el.style.strokeDasharray = RING_C.toFixed(1);
    el.style.strokeDashoffset = (RING_C * (1 - clamp01(f))).toFixed(1);
  }
  function setBar(id, f) {
    const el = $(id);
    el.style.width = (clamp01(f) * 100).toFixed(1) + '%';
  }
  function fmtHz(hz) {
    if (!isFinite(hz) || hz <= 0) return '0';
    return hz >= 10 ? String(Math.round(hz)) : hz.toFixed(1);
  }

  function showNotice(msg, warn) {
    const el = $('notice');
    el.textContent = msg;
    el.className = 'notice show' + (warn ? '' : ' cool');
  }
  function hideNotice() { $('notice').className = 'notice'; }

  // ------------------------------------------------------- annunciator logic
  const ANN = {
    NOMINAL: ['正常', 'ok'],
    OFF: ['关', 'off'],
    MINOR_FLASHING: ['轻微', 'warn'],
    MINOR_ON: ['轻微', 'warn'],
    MAJOR_FLASHING: ['严重', 'bad'],
    MAJOR_ON: ['严重', 'bad'],
  };
  function annText(state) {
    const s = String(state || '').replace('ANNUNCIATOR_STATE_', '');
    return ANN[s] || ['—', 'none'];
  }
  function annRaw(st, key) {
    const ann = st && st.annunciators;
    return ann && ann[key] ? String(ann[key]) : '';
  }
  function annAlert(st, key) {
    return /ANNUNCIATOR_STATE_(MINOR|MAJOR)_/.test(annRaw(st, key));
  }
  function annEffective(st, key) {
    const raw = annRaw(st, key);
    if (raw && raw !== 'ANNUNCIATOR_STATE_UNSPECIFIED') return raw;
    const pw = st && st.power;
    if (!pw) return 'ANNUNCIATOR_STATE_UNSPECIFIED';
    const map = { pwr: 'powerplants', wpn: 'weapons', thr: 'engines', shld: 'shieldGenerators', cool: 'coolers', radr: 'sensors' };
    if (map[key]) return pw[map[key]] ? 'ANNUNCIATOR_STATE_NOMINAL' : 'ANNUNCIATOR_STATE_OFF';
    if (key === 'qdrv') {
      const q = st.quantumTravel;
      if (!q) return 'ANNUNCIATOR_STATE_UNSPECIFIED';
      return q.state === 'QUANTUM_TRAVEL_STATE_OFF' ? 'ANNUNCIATOR_STATE_OFF' : 'ANNUNCIATOR_STATE_NOMINAL';
    }
    return 'ANNUNCIATOR_STATE_UNSPECIFIED';
  }

  // ------------------------------------------------------------- tile helper
  function setCtrl(ids, text, on, known) {
    const valEl = $(ids[1]), sqEl = $(ids[2]);
    t(ids[1], text);
    if (valEl) valEl.className = 'st' + (known && !on ? ' off' : '');
    if (sqEl) sqEl.className = 'sq' + (on ? ' on' : '');
  }

  // ------------------------------------------------------ ship silhouette sync
  // 中心飞船轮廓跟随游戏内当前驾驶的飞船（vehicle.className）实时切换：
  //   桥上按 className 匹配舰船俯视图（FleetYards 图库，本地缓存），加载失败/未匹配时用内置通用剪影。
  const SHIP = { cls: null, name: null, imgOk: false };
  function syncShipVisual(st) {
    const img = $('shipImg'), svg = $('shipSvg');
    if (!st) { SHIP.cls = null; SHIP.name = null; SHIP.imgOk = false; img.hidden = true; svg.hidden = false; svg.classList.add('dim'); return; }
    const cls = String(st.className || ''), nm = String(st.name || '');
    if (cls !== SHIP.cls || nm !== SHIP.name) {
      SHIP.cls = cls; SHIP.name = nm; SHIP.imgOk = false;
      img.hidden = true;
      const clsAt = cls, nmAt = nm;
      img.onload = () => {
        if (SHIP.cls !== clsAt || SHIP.name !== nmAt) return;
        SHIP.imgOk = true; img.hidden = false; svg.hidden = true; svg.classList.remove('dim');
      };
      img.onerror = () => {
        if (SHIP.cls !== clsAt || SHIP.name !== nmAt) return;
        SHIP.imgOk = false; img.hidden = true; svg.hidden = false; svg.classList.remove('dim');
      };
      img.src = '/api/ship-image?cls=' + encodeURIComponent(cls) + '&name=' + encodeURIComponent(nm);
    }
    if (SHIP.imgOk) { img.hidden = false; svg.hidden = true; }
    else if (img.hidden) { svg.hidden = false; svg.classList.remove('dim'); }
  }

  // ------------------------------------------------------------ frame render
  function renderFrame(frame) {
    const st = frame && frame.vehicle && frame.vehicle.state ? frame.vehicle.state : null;
    const fl = st && st.flight ? st.flight : null;
    const ins = fl && fl.instruments ? fl.instruments : null;
    const settings = fl && fl.settings ? fl.settings : null;
    const fstate = fl && fl.state ? fl.state : null;
    const ws = frame && frame.weapons ? frame.weapons : null;
    const actor = frame && frame.actor && frame.actor.state ? frame.actor.state : null;
    const dbg = frame && frame.game && frame.game.debug ? frame.game.debug : null;

    // ---- hero：外圈 = 护盾，左上角 = 总图（船体），中心 = 当前驾驶飞船轮廓
    const health = st && st.health != null ? clamp01(st.health) : null;
    const shield = st && st.shields && st.shields.level != null ? clamp01(st.shields.level) : null;
    t('shieldRingPct', shield == null ? '—' : Math.round(shield * 100) + '%');
    t('miniHull', health == null ? '—' : String(Math.round(health * 100)));
    setRing(shield == null ? 0 : shield);
    t('makerName', st && st.manufacturer ? String(st.manufacturer).toUpperCase() : '—');
    t('shipName', st ? String(st.name || st.className || '—').toUpperCase() : '未在载具中');
    syncShipVisual(st);

    if (!frame) showNotice('等待游戏遥测…', false);
    else if (!st) showNotice('未在驾驶座 · 上船就座后显示飞船仪表', true);
    else hideNotice();

    // ---- system status rows
    const SYS = ['pwr', 'wpn', 'thr', 'shld', 'cool', 'qdrv', 'radr'];
    let worst = 0;
    for (const k of SYS) {
      const li = $('row-' + k);
      if (!li) continue;
      const span = li.querySelector('.st');
      const state = st ? annEffective(st, k) : '';
      const [text, cls] = st ? annText(state) : ['—', 'none'];
      span.textContent = text;
      span.className = 'st ' + cls;
      li.className = cls === 'warn' ? 'warn' : cls === 'bad' ? 'bad' : cls === 'off' ? 'off' : '';
      if (cls === 'warn') worst = Math.max(worst, 1);
      if (cls === 'bad') worst = 2;
    }
    const sf = $('sysFoot');
    sf.textContent = !st ? '—' : worst === 2 ? '检测到严重异常' : worst === 1 ? '存在轻微异常' : '系统已就绪';
    sf.className = 'sys-foot' + (worst === 2 ? ' bad' : worst === 1 ? ' warn' : '');

    // ---- speed
    const speed = ins && isFinite(ins.speed) ? Math.max(0, Number(ins.speed)) : 0;
    t('speedVal', String(Math.round(speed)));
    const frac = Math.min(1, speed / 500);
    $('speedBar').style.width = (frac * 100).toFixed(1) + '%';
    $('speedPtr').style.left = (frac * 100).toFixed(1) + '%';
    $('speedArc').style.strokeDasharray = DIAL_LEN.toFixed(1);
    $('speedArc').style.strokeDashoffset = (DIAL_LEN * (1 - frac)).toFixed(1);
    $('speedNeedle').setAttribute('transform', 'rotate(' + (-130.6 + frac * 261.2).toFixed(1) + ' 60 60)');

    // ---- countermeasures
    let decoy = null, noise = null;
    if (ws && Array.isArray(ws.countermeasures)) {
      for (const c of ws.countermeasures) {
        const type = String(c.type || '');
        if (type.indexOf('DECOY') >= 0) decoy = (decoy || 0) + (Number(c.amount) || 0);
        else if (type.indexOf('NOISE') >= 0) noise = (noise || 0) + (Number(c.amount) || 0);
      }
    }
    t('decoyVal', decoy == null ? '—' : String(decoy));
    t('noiseVal', noise == null ? '—' : String(noise));

    // ---- weapons ready
    let wpnText = '—';
    if (ws && Array.isArray(ws.weapons) && ws.weapons.length) {
      const inPreset = ws.weapons.filter(w => w.containedInPreset);
      const list = inPreset.length ? inPreset : ws.weapons;
      const ready = list.filter(w => w.readyToFire).length;
      wpnText = ready + '/' + list.length + ' 就绪';
    }
    t('wpnReady', wpnText);

    // ---- shield / hull bars
    t('shieldPct', shield == null ? '—' : Math.round(shield * 100) + '%');
    setBar('shieldBar', shield == null ? 0 : shield);
    t('hullPct', health == null ? '—' : Math.round(health * 100) + '%');
    setBar('hullBar', health == null ? 0 : health);

    // ---- boost vertical gauge
    const boost = ins && ins.boost ? ins.boost : null;
    const reserves = boost && boost.reserves != null ? clamp01(boost.reserves) : null;
    $('vgFill').style.height = ((reserves == null ? 0 : reserves) * 100).toFixed(0) + '%';
    t('vgTop', reserves == null ? '—' : Math.round(reserves * 100) + '%');

    // ---- control tiles
    const coupled = settings && settings.ifcsCoupled ? settings.ifcsCoupled.active : null;
    setCtrl(['ctrlCouple', 'coupleVal', 'coupleSq'], coupled == null ? '—' : coupled ? '开' : '关', !!coupled, coupled != null);
    const cruise = settings && settings.ifcsCruiseMode ? settings.ifcsCruiseMode.active : null;
    setCtrl(['ctrlCruise', 'cruiseVal', 'cruiseSq'], cruise == null ? '—' : cruise ? '开' : '关', !!cruise, cruise != null);

    let gearTxt = '—', gearOn = false;
    const gearRaw = fstate && fstate.gear ? String(fstate.gear).replace('VEHICLE_COMPONENT_DEPLOYMENT_STATE_', '') : '';
    if (gearRaw === 'DEPLOYED') { gearTxt = '放下'; gearOn = true; }
    else if (gearRaw === 'RETRACTED') gearTxt = '收起';
    else if (gearRaw === 'DEPLOYING') gearTxt = '展开中';
    else if (gearRaw === 'RETRACTING') gearTxt = '收起中';
    setCtrl(['ctrlGear', 'gearVal', 'gearSq'], gearTxt, gearOn, gearRaw !== '' && gearRaw !== 'UNSPECIFIED');

    let vtolTxt = '—', vtolOn = false;
    const vtolRaw = fstate && fstate.vtol ? String(fstate.vtol).replace('VEHICLE_COMPONENT_DEPLOYMENT_STATE_', '') : '';
    if (vtolRaw === 'DEPLOYED') { vtolTxt = '开'; vtolOn = true; }
    else if (vtolRaw === 'RETRACTED') vtolTxt = '关';
    setCtrl(['ctrlVtol', 'vtolVal', 'vtolSq'], vtolTxt, vtolOn, vtolRaw !== '' && vtolRaw !== 'UNSPECIFIED');

    // ---- master mode
    const mm = st && st.masterMode ? st.masterMode : null;
    let m1 = '—', mActive = false;
    if (mm) {
      const mode = String(mm.mode || '');
      if (mode.indexOf('SCM') >= 0) { m1 = 'SCM'; mActive = true; }
      else if (mode.indexOf('NAV') >= 0) m1 = 'NAV';
      else if (mode.indexOf('STEALTH') >= 0) m1 = '隐身';
    }
    t('masterLine1', m1);
    $('masterBox').classList.toggle('dim', !(st && mActive));

    // ---- alert chips
    $('chipHit').classList.toggle('on', !!st && annAlert(st, 'hit'));
    $('chipMisl').classList.toggle('on', !!st && annAlert(st, 'misl'));
    $('chipProx').classList.toggle('on', !!st && annAlert(st, 'prox'));

    // ---- altitude
    const alt = ins && ins.altitude != null ? ins.altitude : null;
    t('altVal', alt == null ? '—' : Math.round(alt) + ' m');
    const ra = ins && ins.radarAltitude != null ? ins.radarAltitude : null;
    t('radarAltVal', ra != null && ra > 0.5 ? Math.round(ra) + ' m' : '—');

    // ---- location / jurisdiction
    const loc = actor && actor.location ? actor.location : null;
    const hier = loc && Array.isArray(loc.hierarchy) ? loc.hierarchy.filter(x => x && (x.displayName || x.id)) : [];
    const lastLoc = hier.length ? hier[hier.length - 1] : null;
    t('locName', lastLoc ? (lastLoc.displayName || lastLoc.id) : '—');
    const jur = loc && loc.jurisdiction ? (loc.jurisdiction.displayName || loc.jurisdiction.id) : '';
    t('jurName', jur || '—');

    // ---- advisory / tracked contract
    let adv = '未提供故障通告 —';
    const contract = actor && actor.trackedContract && actor.trackedContract.details ? actor.trackedContract.details : null;
    if (contract) {
      const obj = contract.currentObjective && contract.currentObjective.text ? ' · ' + contract.currentObjective.text : '';
      adv = (contract.title || '已追踪合约') + obj;
    }
    t('advisory', adv);

    // ---- debug stats
    t('statFps', dbg && isFinite(dbg.fps) ? Number(dbg.fps).toFixed(1) : '—');
    const net = dbg && dbg.network ? dbg.network : null;
    t('statPing', net && isFinite(net.pingMs) ? Number(net.pingMs).toFixed(1) : '—');
    t('statUtc', new Date().toISOString().slice(11, 19));
  }

  // ------------------------------------------------------------- status chip
  const S = { status: null, lastFrameAt: 0, keys: {}, clickLock: {}, actionsTriedAt: 0 };
  let es = null;

  function updateActionKeys(keys) {
    S.keys = keys || {};
    document.querySelectorAll('[data-key]').forEach((el) => {
      const key = el.dataset.key;
      const on = !!S.keys[key];
      el.classList.toggle('clickable', on);
    });
  }

  function renderStatus(st) {
    S.status = st;
    const c = $('conn');
    let cls = 'null', text = '未连接桥接';
    if (!st) { cls = 'null'; text = '未连接桥接'; }
    else if (st.status === 'live') { cls = 'live'; text = 'LIVE · ' + fmtHz(st.hz) + ' Hz'; }
    else if (st.status === 'stale') { cls = 'stale'; text = '数据停更'; }
    else if (st.status === 'auth_error') { cls = 'auth_error'; text = '口令被拒绝 · 请核对遥测口令'; }
    else if (st.status === 'offline' || st.status === 'connecting') { cls = 'offline'; text = '等待游戏…'; }
    c.className = 'conn ' + cls;
    t('connText', text);
    t('statHz', st && st.connected ? fmtHz(st.hz) : '—');
    updateActionKeys(st && st.actionKeys ? st.actionKeys : {});

    if (st && st.connected && Object.keys(st.actionKeys || {}).length === 0 && Date.now() - S.actionsTriedAt > 15000) {
      S.actionsTriedAt = Date.now();
      apiFetch('/api/actions').catch(() => {});
    }
    if (!st || !st.connected) {
      if (!S.lastFrameAt || Date.now() - S.lastFrameAt > 2500) renderFrame(null);
    }
  }

  function connectES() {
    if (es) { try { es.close(); } catch (_) {} es = null; }
    es = new EventSource('/events' + (token ? '?token=' + encodeURIComponent(token) : ''));
    es.addEventListener('frame', (ev) => {
      try {
        const d = JSON.parse(ev.data);
        S.lastFrameAt = Date.now();
        renderStatus(d.status);
        renderFrame(d.frame);
      } catch (_) { /* ignore malformed */ }
    });
    es.addEventListener('status', (ev) => {
      try { renderStatus(JSON.parse(ev.data).status); } catch (_) {}
    });
    es.onerror = () => { renderStatus(null); };
  }

  /** Pair first (the bridge answers 401 / authRequired without the code), then open the stream. */
  async function boot() {
    for (let i = 0; i < 3; i++) {
      let j = null;
      try { j = await (await apiFetch('/api/status')).json(); } catch (_) { break; }
      if (j && !j.authRequired) { renderStatus(j); break; }
      if (!askToken()) { renderStatus(null); return; }
    }
    connectES();
  }

  // --------------------------------------------------------------- actions
  let toastTimer = null;
  function toast(msg, bad) {
    const el = $('toast');
    el.textContent = msg;
    el.className = 'toast show' + (bad ? ' bad' : '');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { el.className = 'toast' + (bad ? ' bad' : ''); }, 1700);
  }

  async function fireAction(key, el) {
    if (!S.keys[key]) return;
    const now = Date.now();
    if (S.clickLock[key] && now - S.clickLock[key] < 700) return;
    S.clickLock[key] = now;
    try {
      let r = await apiFetch('/api/trigger', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ key }),
      });
      if (r.status === 401 && askToken()) {
        r = await apiFetch('/api/trigger', {
          method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ key }),
        });
        connectES();
      }
      const j = await r.json();
      if (j && j.ok) toast('已发送：' + (KEY_LABEL[key] || key), false);
      else toast('未执行：' + (KEY_LABEL[key] || key) + (j && j.status ? ' · ' + String(j.status).replace('TRIGGER_GAME_ACTION_STATUS_', '') : ''), true);
    } catch (_) { toast('桥接未响应', true); }
  }

  document.querySelectorAll('[data-key]').forEach((el) => {
    el.addEventListener('click', () => fireAction(el.dataset.key, el));
  });

  // -------------------------------------------------------------- watchdogs
  setInterval(() => {
    t('statUtc', new Date().toISOString().slice(11, 19));
    if (S.lastFrameAt && Date.now() - S.lastFrameAt > 4000 && S.status && S.status.status === 'live') {
      $('conn').className = 'conn stale';
      t('connText', '数据停更');
    }
  }, 1000);

  // -------------------------------------------------------------- PWA extras
  // 作为手机 App 使用：Service Worker（离线缓存外壳）、安装提示、屏幕常亮、横屏锁定
  if ('serviceWorker' in navigator) {
    window.addEventListener('load', () => { navigator.serviceWorker.register('/sw.js').catch(() => {}); });
  }
  let wakeLock = null;
  async function requestWakeLock() {
    try {
      if ('wakeLock' in navigator && document.visibilityState === 'visible') {
        wakeLock = await navigator.wakeLock.request('screen');
        wakeLock.addEventListener('release', () => { wakeLock = null; });
      }
    } catch (_) { /* not supported / denied */ }
  }
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') requestWakeLock(); });
  requestWakeLock();
  let oriented = false;
  document.addEventListener('pointerdown', () => {
    requestWakeLock();
    if (!oriented) {
      oriented = true;
      try { if (screen.orientation && screen.orientation.lock) screen.orientation.lock('landscape').catch(() => {}); } catch (_) {}
    }
  }, { passive: true });
  document.addEventListener('contextmenu', (e) => e.preventDefault());

  let deferredPrompt = null;
  const installBtn = $('installBtn');
  const isStandalone = (window.matchMedia && (window.matchMedia('(display-mode: standalone)').matches || window.matchMedia('(display-mode: fullscreen)').matches)) || window.navigator.standalone === true;
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault(); deferredPrompt = e;
    if (!isStandalone) installBtn.hidden = false;
  });
  installBtn.addEventListener('click', async () => {
    if (!deferredPrompt) { installBtn.hidden = true; return; }
    installBtn.hidden = true;
    try { deferredPrompt.prompt(); await deferredPrompt.userChoice; } catch (_) {}
    deferredPrompt = null;
  });
  window.addEventListener('appinstalled', () => { installBtn.hidden = true; });

  // initial paint (placeholders) then pair + connect
  renderFrame(null);
  renderStatus(null);
  boot();
})();