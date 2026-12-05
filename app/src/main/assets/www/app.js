/* Photobooth – interfaccia per tablet Android + Sony A7II */
'use strict';

// ------------------------------------------------------------ impostazioni
const DEFAULTS = {
  title: 'Photobooth',
  subtitle: '',
  countdown: 3,
  stripCount: 3,
  mirror: true,
  sound: true,
  accent: '#ff4757',
  autoReturn: 30,
  pin: ''
};
let S = loadSettings();

function loadSettings() {
  try {
    return Object.assign({}, DEFAULTS, JSON.parse(localStorage.getItem('pb-settings') || '{}'));
  } catch (e) {
    return Object.assign({}, DEFAULTS);
  }
}
function saveSettings() {
  try { localStorage.setItem('pb-settings', JSON.stringify(S)); } catch (e) { /* niente */ }
  applySettings();
}

// Misure della striscia (in pixel)
const STRIP = { W: 1200, M: 40, PH: 747, FOOT: 300 };
function stripHeight(n) { return STRIP.M + n * (STRIP.PH + STRIP.M) + STRIP.FOOT; }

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

// Suoni semplici generati al volo (niente file esterni)
let audioCtx;
function beep(freq = 880, dur = 0.12, vol = 0.25) {
  if (!S.sound) return;
  try {
    audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)();
    const o = audioCtx.createOscillator();
    const g = audioCtx.createGain();
    o.frequency.value = freq;
    o.type = 'sine';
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

// ------------------------------------------------------------ fotocamera
let cam = { connected: false, connecting: false, liveview: false, wifi: false, error: '' };
let connectRunning = false;

async function refreshStatus() {
  try {
    const r = await fetch('/api/status');
    cam = await r.json();
  } catch (e) {
    cam = { connected: false, error: 'App non pronta' };
  }
  renderStatus();
  return cam;
}

async function connectCamera() {
  if (connectRunning) return;
  connectRunning = true;
  cam.connecting = true;
  renderStatus();
  try {
    const r = await fetch('/api/connect', { method: 'POST' });
    cam = await r.json();
  } catch (e) {
    cam = { connected: false, error: 'Errore di collegamento' };
  }
  connectRunning = false;
  renderStatus();
}

function renderStatus() {
  const chip = $('camStatus');
  let text, cls;
  if (cam.connected && cam.liveview) { text = 'Fotocamera pronta'; cls = 'ok'; }
  else if (cam.connected) { text = 'Fotocamera collegata'; cls = 'ok'; }
  else if (cam.connecting || connectRunning) { text = 'Collego la fotocamera…'; cls = 'wait'; }
  else if (!cam.wifi) { text = 'Wi-Fi della fotocamera non collegato'; cls = 'err'; }
  else { text = 'Fotocamera non trovata'; cls = 'err'; }
  chip.textContent = text;
  chip.className = 'chip ' + cls;

  $('setCamState').textContent = text;
  $('setCamDetail').textContent = cam.error || cam.endpoint || '';

  const ready = !!cam.connected;
  document.querySelectorAll('.choice').forEach((b) => b.classList.toggle('disabled', !ready));

  if (!liveOn) {
    $('liveEmptyText').textContent = cls === 'err'
      ? (cam.error || text) + '\nApri “Controllo remoto intell. incorporato” sulla macchina e collega il tablet al suo Wi-Fi.'
      : text;
  }
}

// Ricollega da solo se la fotocamera si perde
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
        const blob = await r.blob();
        const url = URL.createObjectURL(blob);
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
  const blob = await r.blob();
  return loadImage(URL.createObjectURL(blob));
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

async function session(mode) {
  if (busy) return;
  if (!cam.connected) {
    toast('La fotocamera non è collegata');
    connectCamera();
    return;
  }
  busy = true;
  const n = mode === 'strip' ? Number(S.stripCount) : 1;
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
    const canvas = mode === 'strip' ? await composeStrip(shots) : await composeSingle(shots[0]);
    const blob = await new Promise((res) => canvas.toBlob(res, 'image/jpeg', 0.92));
    let savedOk = true;
    try {
      const r = await fetch('/api/save', { method: 'POST', body: blob });
      if (!r.ok) throw new Error();
    } catch (e) {
      savedOk = false;
    }
    showResult(URL.createObjectURL(blob), savedOk);
  } catch (e) {
    console.error(e);
    show('home');
    toast('Ops! ' + e.message + '. Riprova.', 5000);
    busy = false;
  }
}

// ------------------------------------------------------------ composizione
function drawCover(ctx, img, x, y, w, h) {
  const r = Math.max(w / img.naturalWidth, h / img.naturalHeight);
  const sw = w / r, sh = h / r;
  const sx = (img.naturalWidth - sw) / 2, sy = (img.naturalHeight - sh) / 2;
  ctx.drawImage(img, sx, sy, sw, sh, x, y, w, h);
}

async function getFrame(type) {
  try {
    const r = await fetch('/api/frame?type=' + type + '&t=' + Date.now());
    if (r.status !== 200) return null;
    return await loadImage(URL.createObjectURL(await r.blob()));
  } catch (e) {
    return null;
  }
}

function dateText() {
  return new Date().toLocaleDateString('it-IT', { day: 'numeric', month: 'long', year: 'numeric' });
}

async function composeSingle(photo) {
  const frame = await getFrame('single');
  const c = document.createElement('canvas');
  if (frame) {
    c.width = frame.naturalWidth;
    c.height = frame.naturalHeight;
  } else {
    c.width = photo.naturalWidth;
    c.height = photo.naturalHeight;
  }
  const ctx = c.getContext('2d');
  if (frame) {
    // la foto va nella zona trasparente della cornice
    const h = findHole(frame);
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, c.width, c.height);
    drawCover(ctx, photo, h.x, h.y, h.w, h.h);
  } else {
    drawCover(ctx, photo, 0, 0, c.width, c.height);
  }
  if (frame) {
    ctx.drawImage(frame, 0, 0, c.width, c.height);
  } else if (S.title || S.subtitle) {
    // piccola etichetta in basso se non c'e' una cornice
    const h = Math.round(c.height * 0.11);
    const grad = ctx.createLinearGradient(0, c.height - h * 1.8, 0, c.height);
    grad.addColorStop(0, 'rgba(0,0,0,0)');
    grad.addColorStop(1, 'rgba(0,0,0,0.65)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, c.height - h * 1.8, c.width, h * 1.8);
    ctx.fillStyle = '#fff';
    ctx.textBaseline = 'alphabetic';
    ctx.textAlign = 'left';
    ctx.font = `800 ${Math.round(h * 0.5)}px system-ui, sans-serif`;
    const pad = Math.round(c.width * 0.035);
    ctx.fillText(S.title, pad, c.height - h * 0.75);
    ctx.font = `500 ${Math.round(h * 0.26)}px system-ui, sans-serif`;
    ctx.fillText(S.subtitle || dateText(), pad, c.height - h * 0.3);
  }
  return c;
}

// Trova il rettangolo trasparente della cornice (dove va la foto)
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
  if (x1 < 0) return { x: 0, y: 0, w: W, h: H }; // cornice senza trasparenza
  return { x: x0 / scale, y: y0 / scale, w: (x1 - x0 + 1) / scale, h: (y1 - y0 + 1) / scale };
}

async function composeStrip(photos) {
  const n = photos.length;
  const frame = await getFrame('strip');
  const c = document.createElement('canvas');
  c.width = STRIP.W;
  c.height = stripHeight(n);
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, c.width, c.height);
  const pw = STRIP.W - 2 * STRIP.M;
  photos.forEach((p, i) => {
    drawCover(ctx, p, STRIP.M, STRIP.M + i * (STRIP.PH + STRIP.M), pw, STRIP.PH);
  });
  if (frame) {
    ctx.drawImage(frame, 0, 0, c.width, c.height);
  } else {
    const top = c.height - STRIP.FOOT;
    ctx.fillStyle = S.accent;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = '900 96px system-ui, sans-serif';
    fitText(ctx, S.title || 'Photobooth', c.width / 2, top + STRIP.FOOT * 0.42, c.width - 120, 96, 900);
    ctx.fillStyle = '#555';
    ctx.font = '500 40px system-ui, sans-serif';
    fitText(ctx, S.subtitle || dateText(), c.width / 2, top + STRIP.FOOT * 0.72, c.width - 120, 40, 500);
  }
  return c;
}

function fitText(ctx, text, x, y, maxW, size, weight) {
  let s = size;
  ctx.font = `${weight} ${s}px system-ui, sans-serif`;
  while (ctx.measureText(text).width > maxW && s > 16) {
    s -= 4;
    ctx.font = `${weight} ${s}px system-ui, sans-serif`;
  }
  ctx.fillText(text, x, y);
}

// ------------------------------------------------------------ risultato
let resultTimer;
function showResult(url, savedOk) {
  $('resultImg').src = url;
  $('savedText').textContent = savedOk ? 'Salvata sul tablet' : 'Attenzione: non salvata!';
  show('result');
  const bar = $('autobackBar');
  bar.style.transition = 'none';
  bar.style.transform = 'scaleX(1)';
  void bar.offsetWidth;
  bar.style.transition = `transform ${S.autoReturn}s linear`;
  bar.style.transform = 'scaleX(0)';
  clearTimeout(resultTimer);
  resultTimer = setTimeout(goHome, S.autoReturn * 1000);
  busy = false;
}

function goHome() {
  clearTimeout(resultTimer);
  busy = false;
  show('home');
}

// ------------------------------------------------------------ impostazioni (UI)
function applySettings() {
  document.documentElement.style.setProperty('--accent', S.accent);
  document.body.classList.toggle('mirror', !!S.mirror);
  $('homeTitle').textContent = S.title;
  $('homeSubtitle').textContent = S.subtitle;
  $('stripLabel').textContent = 'Striscia da ' + S.stripCount;
  $('stripSizeInfo').textContent = `Misura ${STRIP.W} × ${stripHeight(Number(S.stripCount))} (verticale)`;
}

function fillSettingsForm() {
  $('sTitle').value = S.title;
  $('sSubtitle').value = S.subtitle;
  $('sCountdown').value = String(S.countdown);
  $('sStripCount').value = String(S.stripCount);
  $('sMirror').checked = !!S.mirror;
  $('sSound').checked = !!S.sound;
  $('sAccent').value = S.accent;
  $('sAutoReturn').value = String(S.autoReturn);
  $('sPin').value = S.pin;
  refreshFramePreviews();
}

function bindSettings() {
  const bind = (id, key, conv = (v) => v, prop = 'value') => {
    $(id).addEventListener('change', () => { S[key] = conv($(id)[prop]); saveSettings(); });
    $(id).addEventListener('input', () => { S[key] = conv($(id)[prop]); saveSettings(); });
  };
  bind('sTitle', 'title');
  bind('sSubtitle', 'subtitle');
  bind('sCountdown', 'countdown', Number);
  bind('sStripCount', 'stripCount', Number);
  bind('sMirror', 'mirror', Boolean, 'checked');
  bind('sSound', 'sound', Boolean, 'checked');
  bind('sAccent', 'accent');
  bind('sAutoReturn', 'autoReturn', Number);
  bind('sPin', 'pin', (v) => v.replace(/\D/g, ''));

  document.querySelectorAll('input[data-frame]').forEach((inp) => {
    inp.addEventListener('change', async () => {
      const f = inp.files && inp.files[0];
      if (!f) return;
      try {
        const r = await fetch('/api/frame?type=' + inp.dataset.frame, { method: 'POST', body: f });
        if (!r.ok) throw new Error();
        toast('Cornice salvata');
      } catch (e) {
        toast('Non sono riuscito a salvare la cornice');
      }
      inp.value = '';
      refreshFramePreviews();
    });
  });
  document.querySelectorAll('[data-remove]').forEach((b) => {
    b.addEventListener('click', async () => {
      await fetch('/api/frame?type=' + b.dataset.remove, { method: 'DELETE' });
      refreshFramePreviews();
      toast('Cornice tolta');
    });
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

async function refreshFramePreviews() {
  for (const [type, id] of [['single', 'prevSingle'], ['strip', 'prevStrip']]) {
    const box = $(id);
    const img = await getFrame(type);
    box.innerHTML = '';
    if (img) {
      box.appendChild(img);
      if (type === 'single' && Math.abs(img.naturalWidth / img.naturalHeight - 1.5) > 0.05) {
        toast('Nota: la cornice singola non è 3:2, la foto verrà ritagliata');
      }
    } else {
      box.innerHTML = '<span>Nessuna cornice</span>';
    }
  }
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
let pinEntry = '';
function askPin() {
  return new Promise((resolve) => {
    pinEntry = '';
    const scr = $('pinScreen');
    const dots = $('pinDots');
    const kp = $('keypad');
    const render = () => { dots.innerHTML = '<i></i>'.repeat(pinEntry.length); };
    kp.innerHTML = '';
    ['1', '2', '3', '4', '5', '6', '7', '8', '9', '', '0', '⌫'].forEach((k) => {
      const b = document.createElement('button');
      b.textContent = k;
      if (!k) b.style.visibility = 'hidden';
      b.addEventListener('click', () => {
        if (k === '⌫') pinEntry = pinEntry.slice(0, -1);
        else pinEntry += k;
        render();
        if (pinEntry.length >= S.pin.length) {
          const ok = pinEntry === S.pin;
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

// Pressione lunga nell'angolo in alto a sinistra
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

// Tasto Indietro di Android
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
  document.querySelectorAll('.choice').forEach((b) => b.addEventListener('click', () => session(b.dataset.mode)));
  $('againBtn').addEventListener('click', () => { clearTimeout(resultTimer); show('home'); });
  $('doneBtn').addEventListener('click', goHome);
  liveLoop();
  watchdog();
}
init();
