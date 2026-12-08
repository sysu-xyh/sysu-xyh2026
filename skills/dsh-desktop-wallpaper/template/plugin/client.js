/**
 * Browser half: paints the wallpaper behind the Harness Web UI.
 *
 * The shell's layout surfaces use HARD-CODED colours (rgb(27,27,28) frame/sidebar,
 * rgb(21,21,23) centre column), not the --dsw-alias-* tokens, so token overrides alone
 * leave the UI opaque. While the wallpaper is ON we therefore make those measured
 * surfaces translucent with attribute selectors that survive build-hash changes, and
 * raise the scrim so text stays readable. Toggling off removes every injected rule.
 *
 * Playback: the window should be launched with --autoplay-policy=no-user-gesture-required
 * (see scripts/bootstrap.ps1). If the policy still blocks play(), the retry ladder below
 * resumes on the first pointer/key event and reports the state in the pill.
 */
window.__ModuleLoader__.load({
  id: '@local/dsh-wallpaper-live',
  factory(require) {
    'use strict';

    var VIDEO_URL = 'http://127.0.0.1:8787/wallpaper.mp4';
    var POSTER_URL = 'http://127.0.0.1:8787/wallpaper.webp';

    // Surface opacities. Override them in cordis.patch.yml (no code edit needed):
    //   config: { frame: 0.42, sidebar: 0.40, center: 0.34, dock: 0.34, scrim: 1 }
    // `dock` is the conversation footer strip (the composer bar under the transcript);
    // it is painted by tabHost/dockScrim, which the other four keys do not reach.
    var DEFAULT_OPTS = { frame: 0.42, sidebar: 0.40, center: 0.34, dock: 0.34, scrim: 1 };
    var opts = null;

    function normOpts(raw) {
      var k, v, out = {};
      for (k in DEFAULT_OPTS) out[k] = DEFAULT_OPTS[k];
      if (raw && typeof raw === 'object') {
        for (k in DEFAULT_OPTS) {
          if (!Object.prototype.hasOwnProperty.call(DEFAULT_OPTS, k)) continue;
          v = Number(raw[k]);
          if (!isFinite(v)) continue;
          out[k] = (k === 'scrim') ? Math.max(0, Math.min(2, v)) : Math.max(0, Math.min(1, v));
        }
      }
      return out;
    }
    function n2(x) { return (Math.round(x * 100) / 100).toString(); }

    function layerCss(o) {
      var s = o.scrim;
      return 'html{background-color:#05070c !important}' +
        '#dsh-live-wallpaper{position:fixed;inset:0;z-index:-1;pointer-events:none;overflow:hidden;background:#05070c}' +
        '#dsh-live-wallpaper video,#dsh-live-wallpaper img{position:absolute;inset:0;width:100%;height:100%;object-fit:cover;display:block}' +
        '#dsh-live-wallpaper .scrim{position:absolute;inset:0;' +
        'background:linear-gradient(90deg, rgba(4,6,11,' + n2(.34 * s) + ') 0%, rgba(4,6,11,' + n2(.20 * s) + ') 40%, ' +
        'rgba(4,6,11,' + n2(.10 * s) + ') 70%, rgba(4,6,11,' + n2(.22 * s) + ') 100%),' +
        'linear-gradient(180deg, rgba(4,6,11,' + n2(.30 * s) + ') 0%, rgba(4,6,11,' + n2(.06 * s) + ') 22%, ' +
        'rgba(4,6,11,' + n2(.08 * s) + ') 72%, rgba(4,6,11,' + n2(.40 * s) + ') 100%)}';
    }

    function onCss(o) {
      return 'html,body{background:transparent !important}' +
        '[class*="_frame"]{background-color:rgba(27,27,28,' + n2(o.frame) + ') !important}' +
        '[class*="_sidebarCol"]{background-color:rgba(27,27,28,' + n2(o.sidebar) + ') !important}' +
        '[class*="_centerCol"]{background-color:rgba(21,21,23,' + n2(o.center) + ') !important}' +
        // conversation footer: tabHost paints bg-base as a shorthand (which wins over
        // token overrides), and dockScrim lays a 72% veil on top of the composer.
        '[class*="_tabHost"]{background-color:rgba(21,21,23,' + n2(o.dock) + ') !important}' +
        '[class*="_dockScrim"]{background:rgba(5,7,12,' + n2(Math.min(1, o.dock + .16)) + ') !important;' +
        'backdrop-filter:none !important}' +
        '[class*="_root"]{background-color:transparent !important}' +
        '[class*="_emptyTabHost"]{background-color:transparent !important}' +
        ':root{--dsw-alias-bg-base:rgba(5,7,12,' + n2(Math.min(1, o.frame + .03)) + ') !important;' +
        '--dsw-alias-bg-layer-1:rgba(9,12,19,' + n2(Math.min(1, o.sidebar + .15)) + ') !important;' +
        '--dsw-alias-bg-layer-2:rgba(11,14,22,' + n2(Math.min(1, o.center + .36)) + ') !important}';
    }

    // ---- persisted user overrides (localStorage), merged over config ----
    var STORE_KEY = 'dsh.wallpaper.settings.v1';

    function readStore() {
      try {
        var raw = window.localStorage.getItem(STORE_KEY);
        return raw ? JSON.parse(raw) : null;
      } catch (e) { return null; }
    }
    function writeStore(o) {
      try {
        window.localStorage.setItem(STORE_KEY, JSON.stringify({ frame: o.frame, sidebar: o.sidebar, center: o.center, dock: o.dock, scrim: o.scrim }));
      } catch (e) { /* private mode / quota: settings just will not persist */ }
    }
    function mergeOpts(base, over) {
      var out = {}, k;
      for (k in DEFAULT_OPTS) out[k] = base[k];
      if (over && typeof over === 'object') {
        for (k in DEFAULT_OPTS) {
          if (!Object.prototype.hasOwnProperty.call(over, k)) continue;
          var v = Number(over[k]);
          if (isFinite(v)) out[k] = v;
        }
      }
      return normOpts(out);
    }

    var PILL_CSS =
      '#dsh-wp-dock{position:fixed;right:12px;bottom:12px;z-index:2147483000;' +
      'font:11px/1.45 ui-monospace,Consolas,monospace;color:#cfe3ff;user-select:none;' +
      'display:flex;flex-direction:column;align-items:flex-end;gap:6px}' +
      // collapsed pill
      '#dsh-wp-dock .pill{display:flex;align-items:center;gap:6px;padding:5px 10px;border-radius:999px;' +
      'background:rgba(8,10,16,.82);border:1px solid rgba(120,170,255,.35);cursor:pointer;' +
      'backdrop-filter:blur(6px);transition:background .15s}' +
      '#dsh-wp-dock .pill:hover{background:rgba(14,18,28,.95)}' +
      '#dsh-wp-dock .pill b{color:#8fd0ff;font-weight:600}' +
      '#dsh-wp-dock .pill .dot{width:6px;height:6px;border-radius:50%;background:#5cf08a;box-shadow:0 0 6px #5cf08a}' +
      '#dsh-wp-dock.off .pill .dot{background:#7a8497;box-shadow:none}' +
      '#dsh-wp-dock .pill .caret{opacity:.55;font-size:9px}' +
      // expanded panel
      '#dsh-wp-dock .panel{display:none;width:236px;padding:10px 12px 11px;border-radius:12px;' +
      'background:rgba(8,10,16,.9);border:1px solid rgba(120,170,255,.3);backdrop-filter:blur(10px);' +
      'box-shadow:0 10px 30px rgba(0,0,0,.45)}' +
      '#dsh-wp-dock.open .panel{display:block}' +
      '#dsh-wp-dock .panel h4{margin:0 0 9px;font-size:11px;font-weight:600;color:#8fd0ff;letter-spacing:.06em}' +
      '#dsh-wp-dock .row{display:flex;align-items:center;gap:8px;margin:7px 0}' +
      '#dsh-wp-dock .row label{flex:0 0 62px;opacity:.8}' +
      '#dsh-wp-dock .row input[type=range]{flex:1;height:14px;accent-color:#6cb6ff;cursor:pointer}' +
      '#dsh-wp-dock .row .val{flex:0 0 34px;text-align:right;color:#8fd0ff}' +
      '#dsh-wp-dock .actions{display:flex;gap:6px;margin-top:10px;padding-top:9px;border-top:1px solid rgba(120,170,255,.18)}' +
      '#dsh-wp-dock .actions button{flex:1;padding:4px 0;border-radius:6px;font:11px/1.4 ui-monospace,Consolas,monospace;' +
      'color:#cfe3ff;background:rgba(90,140,220,.18);border:1px solid rgba(120,170,255,.3);cursor:pointer}' +
      '#dsh-wp-dock .actions button:hover{background:rgba(90,140,220,.34)}' +
      '#dsh-wp-dock .hint{margin-top:7px;opacity:.5;font-size:10px;line-height:1.4}';

    return {
      inject: [],
      apply(ctx) {
        var layer = null, layerStyle = null, onStyle = null, pillStyleEl = null, pill = null;
        var dock = null, panel = null, dockOpen = false, sliders = {}, saveTimer = null;
        var video = null, poster = null, retryTimer = null, gestureHooked = false;
        var disposed = false, on = true, state = 'init';

        var cfgOpts = null;
        try { cfgOpts = normOpts(ctx && ctx.config); } catch (e) { cfgOpts = normOpts(null); }
        opts = mergeOpts(cfgOpts, readStore());
        var LAYER_CSS = layerCss(opts);
        var ON_CSS = onCss(opts);

        function log() { console.log.apply(console, ['[dsh-wallpaper]'].concat([].slice.call(arguments))); }

        // Recompute every generated rule after a slider move. Only the two
        // <style> texts change, so nothing is re-created and playback is untouched.
        function restyle() {
          opts = normOpts(opts);
          if (layerStyle) layerStyle.textContent = layerCss(opts);
          if (onStyle) onStyle.textContent = onCss(opts);
          paint();
        }

        function ensureOnStyle() {
          if (!onStyle) {
            onStyle = document.createElement('style');
            onStyle.id = 'dsh-live-wallpaper-on';
            onStyle.textContent = onCss(opts);
            (document.head || document.documentElement).appendChild(onStyle);
          }
        }
        function dropOnStyle() {
          if (onStyle && onStyle.parentNode) onStyle.parentNode.removeChild(onStyle);
          onStyle = null;
        }

        function paint() {
          if (!pill) return;
          var view = video && video.readyState >= 3
            ? (video.videoWidth + 'x' + video.videoHeight)
            : (state === 'blocked' ? 'autoplay blocked' : 'loading');
          var suffix = state === 'blocked' ? ' - click anywhere' : (state === 'source' ? ' - video source down' : '');
          if (dock) dock.className = (dockOpen ? 'open' : '') + (on ? '' : ' off');
          pill.innerHTML = '<span class="dot"></span><b>wallpaper</b> ' + (on ? 'ON' : 'OFF') +
            (on ? ' \u00b7 ' + view + suffix : '') +
            ' <span class="caret">' + (dockOpen ? '\u25be' : '\u25b4') + '</span>';
          pill.title = 'wallpaper ' + (on ? 'ON' : 'OFF') + ' \u00b7 frame ' + opts.frame + ' / sidebar ' + opts.sidebar +
            ' / center ' + opts.center + ' / scrim ' + opts.scrim + '\nclick to ' + (dockOpen ? 'collapse' : 'open the controls');
        }

        function ensurePill() {
          if (dock || !document.body) return;
          pillStyleEl = document.createElement('style');
          pillStyleEl.id = 'dsh-live-wallpaper-pill-style';
          pillStyleEl.textContent = PILL_CSS;
          (document.head || document.documentElement).appendChild(pillStyleEl);

          dock = document.createElement('div');
          dock.id = 'dsh-wp-dock';

          pill = document.createElement('div');
          pill.className = 'pill';
          pill.title = 'click: expand the wallpaper controls';
          pill.addEventListener('click', function (ev) {
            ev.stopPropagation();
            dockOpen = !dockOpen;
            dock.className = dockOpen ? 'open' : '';
            if (!dockOpen) dock.className = on ? '' : 'off';
            paint();
          });

          panel = document.createElement('div');
          panel.className = 'panel';
          panel.addEventListener('click', function (ev) { ev.stopPropagation(); });

          var h = document.createElement('h4');
          h.textContent = 'WALLPAPER';
          panel.appendChild(h);

          [
            { k: 'frame', label: '主框架', min: 0, max: 100 },
            { k: 'sidebar', label: '侧栏', min: 0, max: 100 },
            { k: 'center', label: '对话区', min: 0, max: 100 },
            { k: 'dock', label: '输入栏', min: 0, max: 100 },
            { k: 'scrim', label: '暗压', min: 0, max: 200 },
          ].forEach(function (spec) {
            var row = document.createElement('div');
            row.className = 'row';
            var lab = document.createElement('label');
            lab.textContent = spec.label;
            var input = document.createElement('input');
            input.type = 'range';
            input.min = String(spec.min);
            input.max = String(spec.max);
            input.step = '1';
            input.value = String(Math.round(opts[spec.k] * 100));
            var val = document.createElement('div');
            val.className = 'val';
            val.textContent = input.value + '%';
            input.addEventListener('input', function () {
              opts[spec.k] = Number(input.value) / 100;
              val.textContent = input.value + '%';
              restyle();
              // debounce: 'input' fires continuously while dragging, 'change' may not
              // fire at all in some hosts, so persist here with a short delay.
              if (saveTimer) clearTimeout(saveTimer);
              saveTimer = setTimeout(function () { saveTimer = null; writeStore(opts); }, 300);
            });
            input.addEventListener('change', function () {
              if (saveTimer) { clearTimeout(saveTimer); saveTimer = null; }
              writeStore(opts);
            });
            sliders[spec.k] = { input: input, val: val };
            row.appendChild(lab); row.appendChild(input); row.appendChild(val);
            panel.appendChild(row);
          });

          var actions = document.createElement('div');
          actions.className = 'actions';
          var reset = document.createElement('button');
          reset.textContent = '恢复默认';
          reset.title = 'reset to the values in cordis.patch.yml';
          reset.addEventListener('click', function (ev) {
            ev.stopPropagation();
            opts = mergeOpts(cfgOpts, null);
            syncSliders();
            try { window.localStorage.removeItem(STORE_KEY); } catch (e) {}
            restyle();
          });
          var hide = document.createElement('button');
          hide.textContent = on ? '关闭壁纸' : '开启壁纸';
          hide.addEventListener('click', function (ev) {
            ev.stopPropagation();
            if (on) turnOff(); else turnOn();
            hide.textContent = on ? '关闭壁纸' : '开启壁纸';
          });
          actions.appendChild(reset);
          actions.appendChild(hide);
          panel.appendChild(actions);

          var hint = document.createElement('div');
          hint.className = 'hint';
          hint.textContent = '数值越小越透 · 自动记住';
          panel.appendChild(hint);

          dock.appendChild(panel);
          dock.appendChild(pill);
          document.body.appendChild(dock);

          document.addEventListener('click', function () {
            if (!dockOpen) return;
            dockOpen = false;
            dock.className = on ? '' : 'off';
            paint();
          });

          paint();
        }

        function syncSliders() {
          for (var k in sliders) {
            if (!Object.prototype.hasOwnProperty.call(sliders, k)) continue;
            sliders[k].input.value = String(Math.round(opts[k] * 100));
            sliders[k].val.textContent = sliders[k].input.value + '%';
          }
        }

        // ---------------- playback with a gesture fallback ----------------
        function tryPlay(reason) {
          if (disposed || !video || !on) return;
          var p = video.play();
          if (!p || !p.then) { state = 'playing'; paint(); return; }
          p.then(function () {
            state = 'playing';
            paint();
            log('playing (' + reason + ')');
          }).catch(function (err) {
            // A failed source (server down / 404) also rejects play(); that is NOT an
            // autoplay problem, so classify it separately instead of crying "blocked".
            var srcFailed = !!(video && video.error) || (video && video.networkState === 3);
            state = srcFailed ? 'source' : 'blocked';
            paint();
            log('play() rejected (' + reason + '): ' + (err && err.name) + ' ' + (err && err.message) +
                (srcFailed ? ' | media error code ' + (video.error ? video.error.code : '?') +
                  ' - the video source is unavailable (is the server on 127.0.0.1:8787 running?)'
                : ' | muted=' + video.muted + ' volume=' + video.volume));
            hookGesture();
            // keep trying quietly: a policy change or a later gesture may unblock it
            if (retryTimer) clearInterval(retryTimer);
            var n = 0;
            retryTimer = setInterval(function () {
              n += 1;
              if (disposed || n > 40) { clearInterval(retryTimer); retryTimer = null; return; }
              if (!video.paused || !on) { clearInterval(retryTimer); retryTimer = null; return; }
              video.play().then(function () { state = 'playing'; paint(); clearInterval(retryTimer); retryTimer = null; }).catch(function () {});
            }, 1500);
          });
        }

        function hookGesture() {
          if (gestureHooked) return;
          gestureHooked = true;
          var resume = function () {
            if (disposed) return;
            log('user gesture seen; resuming playback');
            tryPlay('gesture');
            document.removeEventListener('pointerdown', resume, true);
            document.removeEventListener('keydown', resume, true);
            document.removeEventListener('wheel', resume, true);
          };
          document.addEventListener('pointerdown', resume, true);
          document.addEventListener('keydown', resume, true);
          document.addEventListener('wheel', resume, true);
        }

        function turnOn() {
          on = true;
          if (layer) layer.style.display = '';
          ensureOnStyle();
          tryPlay('toggle-on');
        }
        function turnOff() {
          on = false;
          if (layer) layer.style.display = 'none';
          if (video) { try { video.pause(); } catch (e) {} }
          if (retryTimer) { clearInterval(retryTimer); retryTimer = null; }
          dropOnStyle();
          paint();
        }

        function build() {
          if (document.getElementById('dsh-live-wallpaper')) return;
          var host = document.body || document.documentElement;

          layerStyle = document.createElement('style');
          layerStyle.id = 'dsh-live-wallpaper-style';
          layerStyle.textContent = LAYER_CSS;
          (document.head || document.documentElement).appendChild(layerStyle);

          layer = document.createElement('div');
          layer.id = 'dsh-live-wallpaper';

          poster = document.createElement('img');
          poster.src = POSTER_URL;
          poster.alt = '';
          poster.setAttribute('aria-hidden', 'true');
          poster.addEventListener('error', function () { poster.remove(); }, { once: true });

          video = document.createElement('video');
          video.src = VIDEO_URL;
          video.muted = true;             // required for autoplay
          video.defaultMuted = true;
          video.volume = 0;
          video.loop = true;
          video.autoplay = true;
          video.playsInline = true;
          video.preload = 'auto';
          video.setAttribute('muted', '');
          video.setAttribute('playsinline', '');
          video.setAttribute('webkit-playsinline', '');
          video.setAttribute('disablepictureinpicture', '');
          video.setAttribute('aria-hidden', 'true');

          var scrim = document.createElement('div');
          scrim.className = 'scrim';
          scrim.setAttribute('aria-hidden', 'true');

          layer.appendChild(poster);
          layer.appendChild(video);
          layer.appendChild(scrim);
          if (host.firstChild) host.insertBefore(layer, host.firstChild);
          else host.appendChild(layer);

          video.addEventListener('canplay', function () {
            log('video ready ' + video.videoWidth + 'x' + video.videoHeight + ' readyState ' + video.readyState);
            paint();
            tryPlay('canplay');
          }, { once: true });
          video.addEventListener('playing', function () { state = 'playing'; paint(); });
          video.addEventListener('error', function () {
            state = 'failed';
            log('video ERROR code ' + (video.error ? video.error.code : '?') + ' - is the server on 127.0.0.1:8787?');
            paint();
          }, { once: true });

          ensureOnStyle();
          tryPlay('build');
          log('layer inserted into ' + (host === document.body ? '<body>' : '<html>'));
        }

        function teardown() {
          disposed = true;
          if (retryTimer) clearInterval(retryTimer);
          dropOnStyle();
          if (video) { try { video.pause(); } catch (e) {} video.removeAttribute('src'); video.load(); }
          [layer, layerStyle, pillStyleEl, pill].forEach(function (el) {
            if (el && el.parentNode) el.parentNode.removeChild(el);
          });
          layer = layerStyle = pillStyleEl = pill = video = poster = null;
        }

        function start() {
          if (disposed) return;
          if (!document.body) { setTimeout(start, 30); return; }
          build();
          ensurePill();
        }

        if (document.readyState === 'loading') {
          document.addEventListener('DOMContentLoaded', start, { once: true });
        } else {
          start();
        }

        // NOTE: deliberately NO ctx.effect(teardown) here: the app releases this client
        // entry shortly after activation, and a teardown effect would remove the layer.
        log('live wallpaper v1.8 installed; readyState = ' + document.readyState);
      },
    };
  },
});