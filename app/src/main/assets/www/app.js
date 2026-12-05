/* Photobooth – interfaccia per tablet Android + Sony A7II */
'use strict';

// ------------------------------------------------------------ impostazioni
const DEFAULTS = {
  title: 'Photobooth',
  subtitle: '',
  countdown: 3,
  stripMode: '3',          // '3' | '4' | 'choose' | 'off'
  mirror: true,
  sound: true,
  accent: '#ff4757',
  autoReturn: 30,
  pin: '',
  logoPos: 'br',           // br | bl | tr | tl | footer
  logoSize: 20,            // % della larghezza della foto
  logoHome: true,
  border: 'thin',          // none | thin | medium | thick
  borderColor: '#ffffff',
  polaroid: true,
  qr: false,
  retention: 24            // ore online prima della cancellazione automatica
};
let S = loadSettings();

function loadSettings() {
  try {
    const s = Object.assign({}, DEFAULTS, JSON.parse(localStorage.getItem('pb-settings') || '{}'));
    if (s.stripCount && !s.stripMode) s.stripMode = String(s.stripCount); // versione precedente
    return s;
  } catch (e) {
    return Object.assign({}, DEFAULTS);
  }
}
function saveSettings() {
  try { localStorage.setItem('pb-settings', JSON.stringify(S)); } catch (e) { /* niente */ }
  applySettings();
}

const BORDER = { none: 0, thin: 0.02, medium: 0.04, thick: 0.07 };
const STRIP_MARGIN = { none: 12, thin: 24, medium: 40, thick: 70 };
const STRIP = { W: 1200, PH: 747, FOOT: 300 };
const SWATCHES = ['#ffffff', '#111111', '#f4e9d8', '#e30613', '#ff4757', '#1e3a8a', '#0f766e', '#d4af37', '#f9a8d4'];

// ------------------------------------------------------------ utilita'
const $ = (id) => document.getElementById(id);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function show(id) {
  document.querySelectorAll('.screen:not(.overlay)').forEach((s) => s.classList.toggle('active', s.id === id));
}
let toastTimer;
function toast(msg, ms = 3500) {
  const t = $('toast');
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('show'), ms);
}

let audioCtx;
function beep(freq = 880, dur = 0.12, vol = 0.25) {
  if (!S.sound) return;
  try {
    audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)();
    const o = audioCtx.createOscillator();
    const g = audioCtx.createGain();
    o.frequency.value = freq;
    g.gain.setValueAtTime(vol, audioCtx.currentTime);
    g.gain.exponentialRampToValueAtTime(0.001, audioCtx.currentTime + dur);
    o.connect(g).connect(audioCtx.destination);
    o.start();
    o.stop(audioCtx.currentTime + dur);
  } catch (e) { /* niente audio */ }
}

function loadImage(src) {
  return new Promise((res, rej) => {
    const i = new Image();
    i.onload = () => res(i);
    i.onerror = () => rej(new Error('immagine non valida'));
    i.src = src;
  });
}

function randomId(n = 14) {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789';
  const v = new Uint32Array(n);
  crypto.getRandomValues(v);
  return Array.from(v, (x) => chars[x % chars.length]).join('');
}

// colore del testo leggibile sopra uno sfondo
function textColorFor(hex) {
  const h = hex.replace('#', '');
  const r = parseInt(h.substr(0, 2), 16), g = parseInt(h.substr(2, 2), 16), b = parseInt(h.substr(4, 2), 16);
  return (0.299 * r + 0.587 * g + 0.114 * b) > 150 ? '#222222' : '#ffffff';
}

// ------------------------------------------------------------ fotocamera
let cam = { connected: false, connecting: false, liveview: false, wifi: false, error: '' };
let connectRunning = false;

async function refreshStatus() {
  try {
    cam = await (await fetch('/api/status')).json();
  } catch (e) {
    cam = { connected: false, error: 'App non pronta' };
  }
  renderStatus();
  return cam;
}

async function connectCamera() {
  if (connectRunning) return;
  connectRunning = true;
  renderStatus();
  try {
    cam = await (await fetch('/api/connect', { method: 'POST' })).json();
  } catch (e) {
    cam = { connected: false, error: 'Errore di collegamento' };
  }
  connectRunning = false;
  renderStatus();
}

function renderStatus() {
  let text, cls;
  if (cam.connected && cam.liveview) { text = 'Fotocamera pronta'; cls = 'ok'; }
  else if (cam.connected) { text = 'Fotocamera collegata'; cls = 'ok'; }
  else if (cam.connecting || connectRunning) { text = 'Collego la fotocamera…'; cls = 'wait'; }
  else if (!cam.wifi) { text = 'Wi-Fi della fotocamera non collegato'; cls = 'err'; }
  else { text = 'Fotocamera non trovata'; cls = 'err'; }
  $('camStatus').textContent = text;
  $('camStatus').className = 'chip ' + cls;
  $('setCamState').textContent = text;
  if (cam.version) $('appVersion').textContent = `Photobooth versione ${cam.version} · Sony A7II via Wi-Fi`;
  $('setCamDetail').textContent = (cam.error || cam.endpoint || '') + (cam.networks ? '\nConnessioni: ' + cam.networks : '');
  document.querySelectorAll('.choice').forEach((b) => b.classList.toggle('disabled', !cam.connected));
  if (!liveOn) {
    $('liveEmptyText').textContent = cls === 'err'
      ? (cam.error || text) + '\nApri “Controllo remoto intell. incorporato” sulla macchina e collega il tablet al suo Wi-Fi.'
      : text;
  }
}

async function watchdog() {
  for (;;) {
    await refreshStatus();
    if (!cam.connected && !connectRunning && !busy) connectCamera();
    await sleep(cam.connected ? 4000 : 8000);
  }
}

// ------------------------------------------------------------ anteprima dal vivo
let liveOn = false;
async function liveLoop() {
  const img = $('live');
  let lastUrl = null;
  let misses = 0;
  for (;;) {
    try {
      const r = await fetch('/api/live.jpg?t=' + Date.now());
      if (r.status === 200) {
        const url = URL.createObjectURL(await r.blob());
        await new Promise((res) => { img.onload = res; img.onerror = res; img.src = url; });
        if (lastUrl) URL.revokeObjectURL(lastUrl);
        lastUrl = url;
        misses = 0;
        if (!liveOn) {
          liveOn = true;
          img.classList.add('on');
          $('liveEmpty').classList.add('hidden');
        }
        await sleep(30);
        continue;
      }
    } catch (e) { /* riprovo */ }
    misses++;
    if (misses > 15 && liveOn) {
      liveOn = false;
      img.classList.remove('on');
      $('liveEmpty').classList.remove('hidden');
      renderStatus();
    }
    await sleep(200);
  }
}

// ------------------------------------------------------------ scatto
let busy = false;

async function shootOne() {
  const r = await fetch('/api/shoot', { method: 'POST' });
  if (!r.ok) {
    let msg = 'La fotocamera non ha scattato';
    try { msg = (await r.json()).error || msg; } catch (e) { /* niente */ }
    throw new Error(msg);
  }
  return loadImage(URL.createObjectURL(await r.blob()));
}

async function countdown(n, info) {
  show('countdown');
  $('shotInfo').textContent = info;
  const el = $('count');
  for (let i = n; i >= 1; i--) {
    el.textContent = i;
    el.classList.remove('pop');
    void el.offsetWidth;
    el.classList.add('pop');
    beep(i === 1 ? 990 : 660);
    await sleep(1000);
  }
  el.textContent = '';
}

function flash() {
  const f = $('flash');
  f.classList.remove('go');
  void f.offsetWidth;
  f.classList.add('go');
  beep(1400, 0.25, 0.3);
}

async function session(n) {
  if (busy) return;
  if (!cam.connected) {
    toast('La fotocamera non è collegata');
    connectCamera();
    return;
  }
  busy = true;
  const shots = [];
  try {
    for (let i = 0; i < n; i++) {
      await countdown(Number(S.countdown), n > 1 ? `Foto ${i + 1} di ${n}` : '');
      flash();
      const img = await shootOne();
      shots.push(img);
      if (i < n - 1) {
        $('betweenImg').src = img.src;
        $('betweenText').textContent = i === n - 2 ? 'Bellissima! Ultima…' : 'Bellissima! Pronti per la prossima…';
        show('between');
        await sleep(1800);
      }
    }
    show('busy');
    $('busyText').textContent = 'Sviluppo la foto…';
    const canvas = n > 1 ? await composeStrip(shots) : await composeSingle(shots[0]);
    const blob = await new Promise((res) => canvas.toBlob(res, 'image/jpeg', 0.9));
    const id = S.qr ? randomId() : '';
    const expiry = Math.floor(Date.now() / 1000) + Number(S.retention) * 3600;
    let saved = null;
    try {
      const r = await fetch('/api/save' + (id ? '?id=' + expiry + '-' + id : ''), { method: 'POST', body: blob });
      if (!r.ok) throw new Error();
      saved = await r.json();
    } catch (e) {
      saved = null;
    }
    showResult(URL.createObjectURL(blob), saved, id, expiry);
  } catch (e) {
    console.error(e);
    show('home');
    toast('Ops! ' + e.message + '. Riprova.', 5000);
    busy = false;
  }
}

// ------------------------------------------------------------ immagini (cornici e logo)
const imgCache = {};
async function getAsset(type, fresh) {
  if (!fresh && type in imgCache) return imgCache[type];
  let img = null;
  try {
    const r = await fetch('/api/frame?type=' + type + '&t=' + Date.now());
    if (r.status === 200) img = await loadImage(URL.createObjectURL(await r.blob()));
  } catch (e) { img = null; }
  imgCache[type] = img;
  return img;
}

// ------------------------------------------------------------ composizione
function drawCover(ctx, img, x, y, w, h) {
  const r = Math.max(w / img.naturalWidth, h / img.naturalHeight);
  const sw = w / r, sh = h / r;
  ctx.drawImage(img, (img.naturalWidth - sw) / 2, (img.naturalHeight - sh) / 2, sw, sh, x, y, w, h);
}

// disegna il logo dentro un riquadro mantenendo le proporzioni
function drawContain(ctx, img, x, y, w, h) {
  const r = Math.min(w / img.naturalWidth, h / img.naturalHeight);
  const dw = img.naturalWidth * r, dh = img.naturalHeight * r;
  ctx.drawImage(img, x + (w - dw) / 2, y + (h - dh) / 2, dw, dh);
}

function drawLogoCorner(ctx, logo, px, py, pw, ph) {
  const w = pw * Number(S.logoSize) / 100;
  const h = w * logo.naturalHeight / logo.naturalWidth;
  const pad = pw * 0.03;
  const x = S.logoPos.endsWith('l') ? px + pad : px + pw - pad - w;
  const y = S.logoPos.startsWith('t') ? py + pad : py + ph - pad - h;
  ctx.drawImage(logo, x, y, w, h);
}

function dateText() {
  return new Date().toLocaleDateString('it-IT', { day: 'numeric', month: 'long', year: 'numeric' });
}

function fitText(ctx, text, x, y, maxW, size, weight) {
  let s = size;
  ctx.font = `${weight} ${s}px system-ui, sans-serif`;
  while (ctx.measureText(text).width > maxW && s > 14) {
    s -= 2;
    ctx.font = `${weight} ${s}px system-ui, sans-serif`;
  }
  ctx.fillText(text, x, y);
}

// Trova il rettangolo trasparente di una cornice PNG (dove va la foto)
function findHole(frame) {
  const W = frame.naturalWidth, H = frame.naturalHeight;
  const scale = Math.min(1, 300 / Math.max(W, H));
  const w = Math.max(1, Math.round(W * scale)), h = Math.max(1, Math.round(H * scale));
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  const ctx = c.getContext('2d');
  ctx.drawImage(frame, 0, 0, w, h);
  const d = ctx.getImageData(0, 0, w, h).data;
  let x0 = w, y0 = h, x1 = -1, y1 = -1;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (d[(y * w + x) * 4 + 3] < 128) {
        if (x < x0) x0 = x; if (x > x1) x1 = x;
        if (y < y0) y0 = y; if (y > y1) y1 = y;
      }
    }
  }
  if (x1 < 0) return { x: 0, y: 0, w: W, h: H };
  return { x: x0 / scale, y: y0 / scale, w: (x1 - x0 + 1) / scale, h: (y1 - y0 + 1) / scale };
}

async function composeSingle(photo) {
  const frame = await getAsset('single');
  const logo = await getAsset('logo');
  const c = document.createElement('canvas');
  const ctx = c.getContext('2d');

  // 1) cornice PNG personalizzata
  if (frame) {
    c.width = frame.naturalWidth;
    c.height = frame.naturalHeight;
    const h = findHole(frame);
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, c.width, c.height);
    drawCover(ctx, photo, h.x, h.y, h.w, h.h);
    ctx.drawImage(frame, 0, 0, c.width, c.height);
    if (logo && S.logoPos !== 'footer') drawLogoCorner(ctx, logo, h.x, h.y, h.w, h.h);
    return c;
  }

  // 2) cornice generata (spessore + colore) ed eventuale fascia polaroid
  const W = photo.naturalWidth, H = photo.naturalHeight;
  const b = Math.round(W * BORDER[S.border]);
  const hasFooter = S.polaroid;
  const foot = hasFooter ? Math.round(H * 0.17) : b;
  c.width = W + 2 * b;
  c.height = H + b + foot;
  ctx.fillStyle = S.borderColor;
  ctx.fillRect(0, 0, c.width, c.height);
  drawCover(ctx, photo, b, b, W, H);

  if (hasFooter) {
    const fy = b + H;
    const fg = textColorFor(S.borderColor);
    if (logo && S.logoPos === 'footer') {
      drawContain(ctx, logo, b, fy + foot * 0.15, W, foot * 0.7);
    } else {
      ctx.fillStyle = fg;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      fitText(ctx, S.title || 'Photobooth', c.width / 2, fy + foot * 0.42, W * 0.9, Math.round(foot * 0.34), 800);
      ctx.globalAlpha = 0.75;
      fitText(ctx, S.subtitle || dateText(), c.width / 2, fy + foot * 0.76, W * 0.9, Math.round(foot * 0.17), 500);
      ctx.globalAlpha = 1;
    }
  }
  if (logo && S.logoPos !== 'footer') drawLogoCorner(ctx, logo, b, b, W, H);
  return c;
}

async function composeStrip(photos) {
  const n = photos.length;
  const frame = await getAsset('strip');
  const logo = await getAsset('logo');
  const M = frame ? 40 : STRIP_MARGIN[S.border];
  const pw = STRIP.W - 2 * M;
  const c = document.createElement('canvas');
  c.width = STRIP.W;
  c.height = M + n * (STRIP.PH + M) + STRIP.FOOT;
  const ctx = c.getContext('2d');
  ctx.fillStyle = frame ? '#ffffff' : S.borderColor;
  ctx.fillRect(0, 0, c.width, c.height);
  photos.forEach((p, i) => drawCover(ctx, p, M, M + i * (STRIP.PH + M), pw, STRIP.PH));
  if (frame) {
    ctx.drawImage(frame, 0, 0, c.width, c.height);
    return c;
  }
  const top = c.height - STRIP.FOOT;
  const fg = textColorFor(S.borderColor);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  if (logo) {
    drawContain(ctx, logo, M, top + 20, pw, STRIP.FOOT * 0.6);
    ctx.fillStyle = fg;
    ctx.globalAlpha = 0.75;
    fitText(ctx, S.subtitle || dateText(), c.width / 2, top + STRIP.FOOT * 0.8, pw, 36, 500);
    ctx.globalAlpha = 1;
  } else {
    ctx.fillStyle = S.borderColor.toLowerCase() === '#ffffff' ? S.accent : fg;
    fitText(ctx, S.title || 'Photobooth', c.width / 2, top + STRIP.FOOT * 0.42, pw, 96, 900);
    ctx.fillStyle = fg;
    ctx.globalAlpha = 0.75;
    fitText(ctx, S.subtitle || dateText(), c.width / 2, top + STRIP.FOOT * 0.72, pw, 40, 500);
    ctx.globalAlpha = 1;
  }
  return c;
}

// ------------------------------------------------------------ QR code
let viewerBase = 'https://danieledima2.github.io/photobooth-foto/';
function drawQR(canvas, text) {
  const q = window.makeQR(text);
  const n = q.getModuleCount();
  const quiet = 2;
  const size = canvas.width;
  const cell = Math.floor(size / (n + quiet * 2));
  const off = Math.floor((size - cell * n) / 2);
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, size, size);
  ctx.fillStyle = '#000';
  for (let r = 0; r < n; r++) {
    for (let col = 0; col < n; col++) {
      if (q.isDark(r, col)) ctx.fillRect(off + col * cell, off + r * cell, cell, cell);
    }
  }
}

// ------------------------------------------------------------ risultato
let resultTimer;
function expiryText(sec) {
  const d = new Date(sec * 1000);
  const day = d.toLocaleDateString('it-IT', { weekday: 'long', day: 'numeric', month: 'long' });
  const time = d.toLocaleTimeString('it-IT', { hour: '2-digit', minute: '2-digit' });
  return `${day} alle ${time}`;
}

function showResult(url, saved, id, expiry) {
  $('resultImg').src = url;
  $('savedText').textContent = saved ? 'Salvata sul tablet' : 'Attenzione: non salvata!';
  $('savedText').classList.toggle('bad', !saved);
  const showQr = !!(id && saved && saved.queued);
  $('qrBox').hidden = !showQr;
  if (showQr) {
    drawQR($('qrCanvas'), viewerBase + '?f=' + id + '&e=' + expiry);
    $('qrNote').textContent = queueInfo.online ? 'Pronta tra pochi istanti' : 'Sarà disponibile dopo l\'evento';
    $('qrExpiry').textContent = `Online per ${S.retention} ore, fino a ${expiryText(expiry)}. Poi verrà cancellata.`;
  }
  show('result');
  const bar = $('autobackBar');
  bar.style.transition = 'none';
  bar.style.transform = 'scaleX(1)';
  void bar.offsetWidth;
  const secs = showQr ? Math.max(S.autoReturn, 45) : S.autoReturn;
  bar.style.transition = `transform ${secs}s linear`;
  bar.style.transform = 'scaleX(0)';
  clearTimeout(resultTimer);
  resultTimer = setTimeout(goHome, secs * 1000);
  busy = false;
}

function goHome() {
  clearTimeout(resultTimer);
  busy = false;
  show('home');
}

// ------------------------------------------------------------ schermata iniziale
function renderChoices() {
  const box = $('choices');
  const opts = [{ n: 1, label: 'Foto singola', ico: 'ico-single' }];
  if (S.stripMode === '3' || S.stripMode === 'choose') opts.push({ n: 3, label: 'Striscia da 3', ico: 'ico-strip' });
  if (S.stripMode === '4' || S.stripMode === 'choose') opts.push({ n: 4, label: 'Striscia da 4', ico: 'ico-strip4' });
  box.innerHTML = '';
  opts.forEach((o) => {
    const b = document.createElement('button');
    b.className = 'choice' + (cam.connected ? '' : ' disabled');
    b.innerHTML = `<span class="ico ${o.ico}" aria-hidden="true"></span><span class="label">${o.label}</span>`;
    b.addEventListener('click', () => session(o.n));
    box.appendChild(b);
  });
}

async function renderHomeLogo() {
  const logo = await getAsset('logo');
  const el = $('homeLogo');
  if (logo && S.logoHome) {
    el.src = logo.src;
    el.hidden = false;
  } else {
    el.hidden = true;
  }
}

// ------------------------------------------------------------ impostazioni (UI)
function applySettings() {
  document.documentElement.style.setProperty('--accent', S.accent);
  document.body.classList.toggle('mirror', !!S.mirror);
  $('homeTitle').textContent = S.title;
  $('homeSubtitle').textContent = S.subtitle;
  renderChoices();
  renderHomeLogo();
}

function fillSettingsForm() {
  $('sTitle').value = S.title;
  $('sSubtitle').value = S.subtitle;
  $('sCountdown').value = String(S.countdown);
  $('sStripMode').value = String(S.stripMode);
  $('sMirror').checked = !!S.mirror;
  $('sSound').checked = !!S.sound;
  $('sAccent').value = S.accent;
  $('sAutoReturn').value = String(S.autoReturn);
  $('sPin').value = S.pin;
  $('sLogoPos').value = S.logoPos;
  $('sLogoSize').value = String(S.logoSize);
  $('sLogoHome').checked = !!S.logoHome;
  $('sBorder').value = S.border;
  $('sBorderColor').value = S.borderColor;
  $('sPolaroid').checked = !!S.polaroid;
  $('sQr').checked = !!S.qr;
  $('sRetention').value = String(S.retention);
  renderSwatches();
  refreshPreviews();
  refreshFolder();
  refreshQueue();
}

function renderSwatches() {
  const box = $('swatches');
  box.innerHTML = '';
  SWATCHES.forEach((col) => {
    const b = document.createElement('button');
    b.style.background = col;
    b.className = col.toLowerCase() === S.borderColor.toLowerCase() ? 'on' : '';
    b.setAttribute('aria-label', 'Colore ' + col);
    b.addEventListener('click', () => {
      S.borderColor = col;
      $('sBorderColor').value = col;
      saveSettings();
      renderSwatches();
    });
    box.appendChild(b);
  });
}

function bindSettings() {
  const bind = (id, key, conv = (v) => v, prop = 'value') => {
    const h = () => { S[key] = conv($(id)[prop]); saveSettings(); };
    $(id).addEventListener('change', h);
    $(id).addEventListener('input', h);
  };
  bind('sTitle', 'title');
  bind('sSubtitle', 'subtitle');
  bind('sCountdown', 'countdown', Number);
  bind('sStripMode', 'stripMode');
  bind('sMirror', 'mirror', Boolean, 'checked');
  bind('sSound', 'sound', Boolean, 'checked');
  bind('sAccent', 'accent');
  bind('sAutoReturn', 'autoReturn', Number);
  bind('sPin', 'pin', (v) => v.replace(/\D/g, ''));
  bind('sLogoPos', 'logoPos');
  bind('sLogoSize', 'logoSize', Number);
  bind('sLogoHome', 'logoHome', Boolean, 'checked');
  bind('sBorder', 'border');
  bind('sBorderColor', 'borderColor');
  bind('sPolaroid', 'polaroid', Boolean, 'checked');
  bind('sQr', 'qr', Boolean, 'checked');
  bind('sRetention', 'retention', Number);
  $('sBorderColor').addEventListener('change', renderSwatches);
  $('sQr').addEventListener('change', () => {
    if (S.qr && !queueInfo.hasToken) toast('Ricordati di inserire la chiave GitHub qui sotto');
  });

  document.querySelectorAll('input[data-frame]').forEach((inp) => {
    inp.addEventListener('change', async () => {
      const f = inp.files && inp.files[0];
      if (!f) return;
      try {
        const r = await fetch('/api/frame?type=' + inp.dataset.frame, { method: 'POST', body: f });
        if (!r.ok) throw new Error();
        toast(inp.dataset.frame === 'logo' ? 'Logo salvato' : 'Cornice salvata');
      } catch (e) {
        toast('Non sono riuscito a salvare l\'immagine');
      }
      inp.value = '';
      await getAsset(inp.dataset.frame, true);
      refreshPreviews();
      renderHomeLogo();
    });
  });
  document.querySelectorAll('[data-remove]').forEach((b) => {
    b.addEventListener('click', async () => {
      await fetch('/api/frame?type=' + b.dataset.remove, { method: 'DELETE' });
      await getAsset(b.dataset.remove, true);
      refreshPreviews();
      renderHomeLogo();
      toast(b.dataset.remove === 'logo' ? 'Logo tolto' : 'Cornice tolta');
    });
  });

  $('pickFolder').addEventListener('click', () => fetch('/api/pickfolder', { method: 'POST' }));
  $('resetFolder').addEventListener('click', async () => {
    await fetch('/api/folder', { method: 'DELETE' });
    refreshFolder();
    toast('Le foto andranno nella Galleria');
  });

  $('saveToken').addEventListener('click', async () => {
    const token = $('sToken').value.trim();
    await saveConfig({ token });
    $('sToken').value = '';
    toast(token ? 'Chiave salvata' : 'Chiave cancellata');
  });
  $('sRepo').addEventListener('change', () => saveConfig({ repo: $('sRepo').value.trim() }));
  $('sViewer').addEventListener('change', () => {
    let v = $('sViewer').value.trim();
    if (v && !v.endsWith('/')) v += '/';
    saveConfig({ viewer: v });
  });
  $('uploadNow').addEventListener('click', async () => {
    await fetch('/api/queue', { method: 'POST' });
    toast('Provo a caricare le foto…');
    setTimeout(refreshQueue, 3000);
  });

  $('closeSettings').addEventListener('click', closeSettings);
  $('reconnectBtn').addEventListener('click', () => { connectCamera(); toast('Ricollego la fotocamera…'); });
  $('testShot').addEventListener('click', async () => {
    if (!cam.connected) { toast('La fotocamera non è collegata'); return; }
    $('testShot').disabled = true;
    try {
      flash();
      const img = await shootOne();
      toast(`Scatto riuscito: ${img.naturalWidth} × ${img.naturalHeight} pixel`);
    } catch (e) {
      toast('Prova non riuscita: ' + e.message, 6000);
    }
    $('testShot').disabled = false;
  });
  $('exitBtn').addEventListener('click', () => fetch('/api/exit', { method: 'POST' }));
}

async function refreshPreviews() {
  for (const [type, id, empty] of [['single', 'prevSingle', 'Nessuna'], ['strip', 'prevStrip', 'Nessuna'], ['logo', 'prevLogo', 'Nessun logo']]) {
    const box = $(id);
    const img = await getAsset(type);
    box.innerHTML = '';
    if (img) {
      const i = document.createElement('img');
      i.src = img.src;
      box.appendChild(i);
    } else {
      box.innerHTML = `<span>${empty}</span>`;
    }
  }
}

async function refreshFolder() {
  try {
    const f = await (await fetch('/api/folder')).json();
    $('folderName').textContent = f.name;
  } catch (e) { /* niente */ }
}
window.onFolderChosen = () => { refreshFolder(); toast('Cartella aggiornata'); };

let queueInfo = { pending: 0, hasToken: false, online: false };
async function refreshQueue() {
  try {
    queueInfo = await (await fetch('/api/queue')).json();
  } catch (e) { return; }
  if (queueInfo.viewer) viewerBase = queueInfo.viewer;
  const p = queueInfo.pending;
  $('queueState').textContent = p === 0 ? 'Tutte le foto sono online' : `${p} foto da caricare`;
  $('queueDetail').textContent = !queueInfo.hasToken
    ? 'Manca la chiave GitHub'
    : queueInfo.uploading ? 'Caricamento in corso…'
    : queueInfo.lastError || (queueInfo.online ? 'Internet disponibile' : 'In attesa di internet');
  $('sRepo').value = queueInfo.repo || '';
  $('sViewer').value = queueInfo.viewer || '';
  $('sToken').placeholder = queueInfo.hasToken ? 'Chiave già salvata (scrivi per sostituirla)' : 'github_pat_…';
}
async function saveConfig(obj) {
  try {
    await fetch('/api/config', { method: 'POST', body: JSON.stringify(obj) });
  } catch (e) { /* niente */ }
  refreshQueue();
}

function openSettings() {
  fillSettingsForm();
  renderStatus();
  $('settings').classList.add('active');
}
function closeSettings() {
  $('settings').classList.remove('active');
  saveSettings();
}

// PIN
function askPin() {
  return new Promise((resolve) => {
    let entry = '';
    const scr = $('pinScreen');
    const dots = $('pinDots');
    const kp = $('keypad');
    const render = () => { dots.innerHTML = '<i></i>'.repeat(entry.length); };
    kp.innerHTML = '';
    ['1', '2', '3', '4', '5', '6', '7', '8', '9', '', '0', '⌫'].forEach((k) => {
      const b = document.createElement('button');
      b.textContent = k;
      if (!k) b.style.visibility = 'hidden';
      b.addEventListener('click', () => {
        if (k === '⌫') entry = entry.slice(0, -1);
        else entry += k;
        render();
        if (entry.length >= S.pin.length) {
          const ok = entry === S.pin;
          scr.classList.remove('active');
          if (!ok) toast('Codice sbagliato');
          resolve(ok);
        }
      });
      kp.appendChild(b);
    });
    $('pinCancel').onclick = () => { scr.classList.remove('active'); resolve(false); };
    render();
    scr.classList.add('active');
  });
}

function bindSecretCorner() {
  const el = $('secret');
  let t;
  const start = (e) => {
    e.preventDefault();
    t = setTimeout(async () => {
      if (busy) return;
      if (S.pin && !(await askPin())) return;
      openSettings();
    }, 3000);
  };
  const stop = () => clearTimeout(t);
  el.addEventListener('touchstart', start, { passive: false });
  el.addEventListener('touchend', stop);
  el.addEventListener('touchcancel', stop);
  el.addEventListener('mousedown', start);
  el.addEventListener('mouseup', stop);
  el.addEventListener('mouseleave', stop);
}

window.onBackButton = () => {
  if ($('settings').classList.contains('active')) closeSettings();
  else if ($('pinScreen').classList.contains('active')) $('pinCancel').click();
  else if ($('result').classList.contains('active')) goHome();
};

// ------------------------------------------------------------ avvio
function init() {
  applySettings();
  bindSettings();
  bindSecretCorner();
  $('againBtn').addEventListener('click', () => { clearTimeout(resultTimer); show('home'); });
  $('doneBtn').addEventListener('click', goHome);
  liveLoop();
  watchdog();
  refreshQueue();
  setInterval(refreshQueue, 15000);
}
init();
