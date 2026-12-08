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

    // ---- composer strip: find it by ROLE, not by class name --------------------
    // The dist CSS ships `_tabHost_123xe_164` / `_editor_61ozo_1`, but the app that
    // actually runs renders a DIFFERENT build whose CSS-module names are
    // `GRgSLq_card` / `an3WzG_composerSeat` / `an3WzG_composerStack`. Matching a hashed
    // class is hopeless across builds, and a stylesheet rule loses to the app's
    // `background:` shorthand plus node re-mounts anyway. So: locate the composer by its
    // role, sample a few points inside it, walk the paint chain and stamp every ancestor
    // that actually paints an opaque layer with an inline !important declaration.
    var COMPOSER_ANCHORS = [
      '[class*="composerSeat"]',
      '[class*="composerStack"]',
      '[class*="_composer"]',
      '[class*="_editor_"]',
      '[class*="_tabHost"]'
    ];
    var PAINT_ATTR = 'data-dsh-wp-painted';

    // Computed background-color -> alpha in 0..1 ("transparent"/"rgba(…)" aware).
    function alphaOf(color) {
      if (!color || color === 'transparent') return 0;
      var m = /^rgba?\(([^)]+)\)$/.exec(color);
      if (!m) return 0;
      var p = m[1].split(',');
      if (p.length < 4) return 1;
      var a = parseFloat(p[3]);
      return isFinite(a) ? a : 1;
    }

    function onCss(o) {
      return 'html,body{background:transparent !important}' +
        '[class*="_frame"]{background-color:rgba(27,27,28,' + n2(o.frame) + ') !important}' +
        '[class*="_sidebarCol"]{background-color:rgba(27,27,28,' + n2(o.sidebar) + ') !important}' +
        '[class*="_centerCol"]{background-color:rgba(21,21,23,' + n2(o.center) + ') !important}' +
        // conversation footer: `_tabHost_123xe_164:not(._float_*),._emptyTabHost_*` paints
        // this strip with the SHORTHAND `background:var(--dsw-alias-bg-base)`. A shorthand
        // at the same !important weight RESETS background-color, which is why a
        // `background-color` rule here never showed up — the strip stayed at ~76% opacity
        // behind the composer. Use the shorthand too, so the strip matches the editor box.
        // :not(_float) mirrors the original selector, so a floating tab keeps its own paint.
        '[class*="_tabHost"]:not([class*="_float"]){background:rgba(21,21,23,' + n2(o.dock) + ') !important}' +
        '[class*="_emptyTabHost"]{background:rgba(21,21,23,' + n2(o.dock) + ') !important}' +
        // dockScrim lays color-mix(bg-base 72%) + blur(6px) over the composer.
        '[class*="_dockScrim"]{background:rgba(5,7,12,' + n2(Math.min(1, o.dock + .16)) + ') !important;' +
        'backdrop-filter:none !important;-webkit-backdrop-filter:none !important}' +
        // The composer box itself: _editor_61ozo_1 reads --dsw-alias-bg-base, which is
        // re-defined in an inner scope, so overriding :root alone never reached it.
        // Paint the element directly instead of trusting the token.
        '[class*="_editor_"]{background:rgba(21,21,23,' + n2(o.dock) + ') !important}' +
        '.ProseMirror,[contenteditable="true"]{background:transparent !important}' +
        '[class*="_root"]{background-color:transparent !important}' +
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
        var video = null, poster = null, retryTimer = null, gestureHooked = false, healTimer = null, healLogged = false;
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
          paintComposer();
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

        // Re-tint a CSS gradient so its opaque stops carry our alpha instead of the
        // app's solid background colour. The composer's fade is
        // `linear-gradient(color(srgb 0 0 0 / 0) 0px, rgb(21, 21, 23) 36px)`, so the
        // shape (transparent -> tinted) survives while the tint becomes translucent.
        function retint(img, color) {
          return img.replace(/color\(\s*srgb[^)]*\)|rgba?\([^)]*\)/g, function (token) {
            if (token.charAt(0) === 'c') {
              return /\/\s*0(\.0*)?\s*\)$/.test(token) ? 'rgba(0,0,0,0)' : color;
            }
            var body = token.slice(token.indexOf('(') + 1, -1).split(/[,/]/).map(function (s) { return s.trim(); });
            var al = body.length > 3 ? parseFloat(body[3]) : 1;
            return !isFinite(al) || al <= 0.001 ? 'rgba(0,0,0,0)' : color;
          });
        }

        // Paint the carrier layer, blank the layers stacked above it. The carrier's
        // ORIGINAL gradient is cached on the node: computed style reflects our own last
        // write, so re-tinting from it would decay the alpha to zero after a few passes.
        function stamp(el, color, carrier) {
          var cs = window.getComputedStyle(el);
          if (carrier && !el.__dshWpImg) el.__dshWpImg = cs.backgroundImage;
          var base = el.__dshWpImg && el.__dshWpImg !== 'none' ? el.__dshWpImg : null;
          var img = carrier && base ? retint(base, color) : 'none';
          var bg = !carrier ? 'transparent' : img === 'none' ? color : 'transparent';
          if (el.style.getPropertyValue('background-color') !== bg ||
            el.style.getPropertyValue('background-image') !== img) {
            el.style.setProperty('background-color', bg, 'important');
            el.style.setProperty('background-image', img, 'important');
            el.style.setProperty('backdrop-filter', 'none', 'important');
            el.style.setProperty('-webkit-backdrop-filter', 'none', 'important');
          }
          el.setAttribute(PAINT_ATTR, carrier ? 'carrier' : 'blank');
        }

        function paintComposer() {
          if (!on) return;
          var a = Number(opts && opts.dock);
          if (!isFinite(a)) a = .2;
          a = Math.max(0, Math.min(1, a));
          var color = 'rgba(21,21,23,' + n2(a) + ')';

          // 1) locate the composer band by role; 2) sample points inside it; 3) collect
          // the layers that paint. Fully independent of build-specific class names.
          var band = null;
          for (var i = 0; i < COMPOSER_ANCHORS.length && !band; i++) {
            var found = document.querySelectorAll(COMPOSER_ANCHORS[i]);
            for (var j = 0; j < found.length; j++) {
              var r = found[j].getBoundingClientRect();
              if (r.width >= 120 && r.height >= 8) { band = r; break; }
            }
          }
          var pts;
          if (band) {
            var cx = Math.round(band.left + band.width / 2);
            var cy = Math.round(band.top + band.height / 2);
            pts = [
              [cx, Math.round(band.bottom - 18)],
              [cx, Math.round(band.top + 16)],
              [Math.round(band.left + 40), cy],
              [Math.round(band.right - 40), cy]
            ];
          } else {
            pts = [[Math.round(window.innerWidth / 2), window.innerHeight - 55],
              [Math.round(window.innerWidth / 2), window.innerHeight - 120]];
          }

          // Only layers confined to the composer band may be re-tinted; a page-wide
          // container in the ancestry must never get a background of ours.
          var limit = band
            ? { l: band.left - 24, t: band.top - 24, r: band.right + 24, b: band.bottom + 24 }
            : null;
          var layers = [];
          for (var p = 0; p < pts.length; p++) {
            var el = document.elementFromPoint(pts[p][0], pts[p][1]);
            for (var k = 0; el && k < 12; k++, el = el.parentElement) {
              if (layers.indexOf(el) >= 0) continue;
              var cs = window.getComputedStyle(el);
              if (alphaOf(cs.backgroundColor) <= 0.02 && cs.backgroundImage === 'none') continue;
              if (limit) {
                var er = el.getBoundingClientRect();
                if (er.width > 0 && (er.left < limit.l || er.right > limit.r ||
                  er.top < limit.t || er.bottom > limit.b)) continue;
              }
              layers.push(el);
            }
          }

          // The BIGGEST layer carries the tint: it is the one that also covers the fade
          // above the input box, and it does not depend on which sample point saw it
          // first. Inner layers are blanked, otherwise two stacked 48% layers would
          // composite to ~73%.
          var carrier = -1, carrierArea = -1;
          for (var q = 0; q < layers.length; q++) {
            var qr = layers[q].getBoundingClientRect();
            var area = qr.width * qr.height;
            if (area > carrierArea) { carrierArea = area; carrier = q; }
          }
          var painted = 0;
          for (var n = 0; n < layers.length; n++) {
            stamp(layers[n], color, n === carrier);
            painted++;
          }
          try {
            window.__dshWallpaperComposer = {
              count: painted,
              color: color,
              band: band ? [Math.round(band.left), Math.round(band.top), Math.round(band.width), Math.round(band.height)] : null,
              layers: layers.map(function (e) { return String(e.className).slice(0, 40); }),
              at: Date.now()
            };
          } catch (e) {}
        }

        // Undo every inline paint so switching the wallpaper off really restores the
        // app's own opaque composer.
        function clearComposer() {
          var nodes = document.querySelectorAll('[' + PAINT_ATTR + ']');
          for (var i = 0; i < nodes.length; i++) {
            var st = nodes[i].style;
            st.removeProperty('background-color');
            st.removeProperty('background-image');
            st.removeProperty('backdrop-filter');
            st.removeProperty('-webkit-backdrop-filter');
            nodes[i].removeAttribute(PAINT_ATTR);
            try { delete nodes[i].__dshWpImg; } catch (e) {}
          }
        }

        // Diagnostic that leaves a trace readable WITHOUT a devtools port: the
        // composer's real paint chain goes to localStorage, which persists into the
        // app's LevelDB. Read it back offline to learn which element still paints an
        // opaque strip.
        var DIAG_KEY = 'dsh.wallpaper.diag.v1';
        function diag() {
          try {
            var vw = window.innerWidth, vh = window.innerHeight;
            var pts = [
              [Math.round(vw / 2), vh - 55],
              [Math.round(vw / 2), vh - 120],
              [Math.round(vw * 0.34), vh - 55]
            ];
            var samples = [];
            for (var i = 0; i < pts.length; i++) {
              var el = document.elementFromPoint(pts[i][0], pts[i][1]);
              var chain = [];
              for (var k = 0; el && k < 10; k++, el = el.parentElement) {
                var cs = window.getComputedStyle(el);
                var r = el.getBoundingClientRect();
                chain.push({
                  tag: el.tagName.toLowerCase(),
                  cls: String(el.className || '').slice(0, 110),
                  bg: cs.backgroundColor,
                  img: cs.backgroundImage === 'none' ? '' : 'has-image',
                  op: cs.opacity,
                  rect: [Math.round(r.width), Math.round(r.height)]
                });
              }
              samples.push({ at: pts[i], chain: chain });
            }
            window.localStorage.setItem(DIAG_KEY, JSON.stringify({
              v: window.__dshWallpaperVersion,
              on: on,
              dock: opts && opts.dock,
              center: opts && opts.center,
              vw: vw, vh: vh,
              paint: window.__dshWallpaperComposer || null,
              samples: samples,
              at: new Date().toISOString()
            }));
          } catch (e) {}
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
          paintComposer();
          tryPlay('toggle-on');
        }
        function turnOff() {
          on = false;
          if (layer) layer.style.display = 'none';
          if (video) { try { video.pause(); } catch (e) {} }
          if (retryTimer) { clearInterval(retryTimer); retryTimer = null; }
          dropOnStyle();
          clearComposer();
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
          if (healTimer) { clearInterval(healTimer); healTimer = null; }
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
          paintComposer();
          // The strip nodes are re-created on conversation switches; keep stamping.
          var rafPending = false;
          var mo = new MutationObserver(function () {
            if (rafPending) return;
            rafPending = true;
            requestAnimationFrame(function () {
              rafPending = false;
              paintComposer();
            });
          });
          try { mo.observe(document.documentElement, { childList: true, subtree: true, attributes: true, attributeFilter: ['class', 'style'] }); } catch (e) {}
          window.addEventListener('resize', paintComposer);
          diag();
          setInterval(diag, 3000);
          // Self-heal: the app re-mounts the chat panes (and may drop our <style> tags)
          // when a conversation is switched, so re-assert the rules every couple of
          // seconds. If something already claimed the ids, we adopt it instead of
          // fighting over it (that happens when the legacy CDP agent is also attached).
          healTimer = setInterval(function () {
            if (disposed || !on) return;
            var mine = document.getElementById('dsh-live-wallpaper-on');
            var ours = document.getElementById('dsh-live-wallpaper');
            var livePill = document.getElementById('dsh-wp-dock');
            if (livePill && livePill !== dock) { dock = livePill; }
            if (!ours) { log('layer missing -> rebuilding'); layer = null; build(); }
            else if (mine !== onStyle) {
              if (mine) {
                if (!healLogged) { healLogged = true; log('another painter owns the style tag; adopting it'); }
                onStyle = mine; layer = ours;
              } else ensureOnStyle();
            }
            if (!document.getElementById('dsh-wp-dock')) { dock = null; ensurePill(); }
            paintComposer();
          }, 2000);
        }

        if (document.readyState === 'loading') {
          document.addEventListener('DOMContentLoaded', start, { once: true });
        } else {
          start();
        }

        // NOTE: deliberately NO ctx.effect(teardown) here: the app releases this client
        // entry shortly after activation, and a teardown effect would remove the layer.
        // leave a breadcrumb so the loaded/not-loaded question can be answered from the
        // page (or a saved page dump) without the devtools port.
        window.__dshWallpaperVersion = '2.3.0+carrier-cache';
        log('live wallpaper v2.3 installed; readyState = ' + document.readyState);
      },
    };
  },
});