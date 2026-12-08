/**
 * DeepSeek Harness live wallpaper agent.
 *
 * Keeps the live wallpaper painted in the Harness window without depending on the
 * app's third-party client-plugin lifecycle (which disposes the layer at boot).
 *
 * It attaches to the Electron renderer through the DevTools protocol opened by
 * --remote-debugging-port=9222 and paints/repairs the wallpaper layer inside the page:
 * waits for the app (or a later reload), injects the layer plus the measured
 * translucency rules, then re-checks every few seconds and repairs whenever the
 * layer is missing. Nothing outside this folder is modified.
 */
import fs from 'node:fs';

const CDP_LIST = 'http://127.0.0.1:9222/json/list';
const VIDEO_URL = 'http://127.0.0.1:8787/wallpaper.mp4';
const POSTER_URL = 'http://127.0.0.1:8787/wallpaper.webp';
const CHECK_MS = 3000;
const LOG = process.env.DSH_WALLPAPER_LOG || '';

function say() {
  const line = new Date().toISOString().slice(11, 19) + ' ' + [].slice.call(arguments).join(' ');
  console.log(line);
  if (LOG) { try { fs.appendFileSync(LOG, line + '\n'); } catch (e) {} }
}

const CSS_LAYER = 'html{background-color:#05070c !important}' +
  '#dsh-live-wallpaper{position:fixed;inset:0;z-index:-1;pointer-events:none;overflow:hidden;background:#05070c}' +
  '#dsh-live-wallpaper video,#dsh-live-wallpaper img{position:absolute;inset:0;width:100%;height:100%;object-fit:cover;display:block}' +
  '#dsh-live-wallpaper .scrim{position:absolute;inset:0;background:' +
  'linear-gradient(90deg, rgba(4,6,11,.34) 0%, rgba(4,6,11,.20) 40%, rgba(4,6,11,.10) 70%, rgba(4,6,11,.22) 100%),' +
  'linear-gradient(180deg, rgba(4,6,11,.30) 0%, rgba(4,6,11,.06) 22%, rgba(4,6,11,.08) 72%, rgba(4,6,11,.40) 100%)}';

const CSS_ON = 'html,body{background:transparent !important}' +
  '[class*="_frame"]{background-color:rgba(27,27,28,.42) !important}' +
  '[class*="_sidebarCol"]{background-color:rgba(27,27,28,.40) !important}' +
  '[class*="_centerCol"]{background-color:rgba(21,21,23,.34) !important}' +
  // The conversation footer is painted by this SHORTHAND rule; a `background-color`
  // override loses to it at equal !important weight, so keep it identical to the
  // client plugin or the agent paints the strip back to opaque whenever it runs.
  '[class*="_tabHost"]:not([class*="_float"]){background:rgba(21,21,23,.34) !important}' +
  '[class*="_emptyTabHost"]{background:rgba(21,21,23,.34) !important}' +
  '[class*="_dockScrim"]{background:rgba(5,7,12,.50) !important;' +
  'backdrop-filter:none !important;-webkit-backdrop-filter:none !important}' +
  '[class*="_editor_"]{background:rgba(21,21,23,.34) !important}' +
  '.ProseMirror,[contenteditable="true"]{background:transparent !important}' +
  '[class*="_root"]{background-color:transparent !important}' +
  ':root{--dsw-alias-bg-base:rgba(5,7,12,.45) !important;' +
  '--dsw-alias-bg-layer-1:rgba(9,12,19,.55) !important;' +
  '--dsw-alias-bg-layer-2:rgba(11,14,22,.70) !important}';

const PILL_CSS = '#dsh-wallpaper-pill{position:fixed;left:10px;bottom:10px;z-index:2147483000;' +
  'display:flex;align-items:center;gap:6px;padding:5px 9px;border-radius:999px;' +
  'background:rgba(8,10,16,.82);border:1px solid rgba(120,170,255,.35);color:#cfe3ff;' +
  'font:11px/1.4 ui-monospace,Consolas,monospace;cursor:pointer;user-select:none;backdrop-filter:blur(4px)}' +
  '#dsh-wallpaper-pill:hover{background:rgba(14,18,28,.92)}' +
  '#dsh-wallpaper-pill b{color:#8fd0ff;font-weight:600}';

const PAINT = `(() => {
  const CSS_LAYER = ${JSON.stringify(CSS_LAYER)};
  const CSS_ON = ${JSON.stringify(CSS_ON)};
  const CSS_PILL = ${JSON.stringify(PILL_CSS)};
  const VIDEO = ${JSON.stringify(VIDEO_URL)};
  const POSTER = ${JSON.stringify(POSTER_URL)};

  function style(id, css) {
    let el = document.getElementById(id);
    if (!el) { el = document.createElement('style'); el.id = id; (document.head || document.documentElement).appendChild(el); }
    el.textContent = css;
  }
  if (window.__dshWallpaperOff) return { skipped: 'toggled-off' };

  style('dsh-inject-layer-css', CSS_LAYER);
  style('dsh-inject-pill-css', CSS_PILL);
  style('dsh-inject-on-css', CSS_ON);

  let box = document.getElementById('dsh-live-wallpaper');
  const fresh = !box;
  if (!box) {
    box = document.createElement('div');
    box.id = 'dsh-live-wallpaper';
    const poster = document.createElement('img'); poster.src = POSTER; poster.alt = '';
    const v = document.createElement('video');
    v.src = VIDEO; v.muted = true; v.loop = true; v.autoplay = true; v.playsInline = true;
    v.setAttribute('muted', ''); v.setAttribute('playsinline', ''); v.setAttribute('disablepictureinpicture', '');
    v.preload = 'auto';
    const scrim = document.createElement('div'); scrim.className = 'scrim';
    box.appendChild(poster); box.appendChild(v); box.appendChild(scrim);
    const host = document.body || document.documentElement;
    if (host.firstChild) host.insertBefore(box, host.firstChild); else host.appendChild(box);
  }
  const v = box.querySelector('video');
  if (v && v.paused) { const p = v.play(); if (p && p.catch) p.catch(() => {}); }

  let pill = document.getElementById('dsh-wallpaper-pill');
  if (!pill) {
    pill = document.createElement('div');
    pill.id = 'dsh-wallpaper-pill';
    pill.title = 'click to toggle the Harness wallpaper';
    pill.addEventListener('click', () => {
      const off = !window.__dshWallpaperOff;
      window.__dshWallpaperOff = off;
      const b = document.getElementById('dsh-live-wallpaper');
      const onStyle = document.getElementById('dsh-inject-on-css');
      if (b) b.style.display = off ? 'none' : '';
      if (onStyle) onStyle.textContent = off ? '' : CSS_ON;
      const vid = b && b.querySelector('video');
      if (vid) { if (off) { try { vid.pause(); } catch (e) {} } else { const p = vid.play(); if (p && p.catch) p.catch(() => {}); } }
      paint();
    });
    (document.body || document.documentElement).appendChild(pill);
  }
  function paint() {
    const off = !!window.__dshWallpaperOff;
    const vid = document.querySelector('#dsh-live-wallpaper video');
    const state = off ? 'OFF' : (vid && vid.readyState >= 3 ? 'ON - live ' + vid.videoWidth + 'x' + vid.videoHeight : 'ON - loading');
    pill.innerHTML = '<b>wallpaper</b> ' + state + ' (click)';
  }
  paint();
  if (v && !v.__dshPainted) {
    v.__dshPainted = true;
    v.addEventListener('canplay', paint, { once: true });
  }
  return { painted: true, fresh: fresh, video: !!v };
})()`;
let ws = null;
let attached = false;
let lastLog = '';

async function findPage() {
  try {
    const r = await fetch(CDP_LIST, { cache: 'no-store' });
    const list = await r.json();
    return list.find((t) => t.type === 'page' && /^dsh-app:|^http:\/\/127\.0\.0\.1/.test(t.url)) || null;
  } catch (e) { return null; }
}

async function attach() {
  const page = await findPage();
  if (!page) return false;
  const sock = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((res, rej) => {
    const t = setTimeout(() => rej(new Error('ws timeout')), 5000);
    sock.onopen = () => { clearTimeout(t); res(); };
    sock.onerror = () => { clearTimeout(t); rej(new Error('ws error')); };
  });
  let id = 1;
  const pending = new Map();
  sock.onmessage = (e) => {
    const m = JSON.parse(e.data);
    if (m.id && pending.has(m.id)) {
      const p = pending.get(m.id); pending.delete(m.id);
      m.error ? p.reject(new Error(JSON.stringify(m.error))) : p.resolve(m.result);
    }
  };
  sock.onclose = () => { attached = false; ws = null; };
  const send = (method, params) => new Promise((resolve, reject) => {
    const i = id++; pending.set(i, { resolve: resolve, reject: reject });
    sock.send(JSON.stringify({ id: i, method: method, params: params || {} }));
  });
  await send('Runtime.enable');
  ws = { send: send };
  attached = true;
  return true;
}

async function tick() {
  if (!attached) {
    try {
      if (await attach()) say('attached to the Harness renderer');
      else return;
    } catch (e) { return; }
  }
  try {
    const r = await ws.send('Runtime.evaluate', { expression: PAINT, returnByValue: true });
    const state = JSON.stringify(r.result ? r.result.value : null);
    if (state !== lastLog) { say('paint ->', state); lastLog = state; }
  } catch (e) {
    attached = false; ws = null;
  }
}

say('wallpaper agent started; waiting for devtools port 9222 ...');
setInterval(tick, CHECK_MS);
tick();
