/* The shell all scales share: units, saved settings, weather color tables, page layout, controls, challenge menu and progress.
   The picture fills the window. Everything else sits in a sheet that the Menu and Layers buttons open.
   Each scale calls UI.scene() with its own dials, views and actions, and keeps only its physics link and drawing. */
{
  'use strict';
  const byId = id => document.getElementById(id), clamp = (v, a, b) => v < a ? a : v > b ? b : v, mix = (a, b, t) => a + (b - a) * t;
  const store = { get(k) { try { return JSON.parse(localStorage.getItem('weather-' + k)); } catch { return null; } }, set(k, v) { try { localStorage.setItem('weather-' + k, JSON.stringify(v)); } catch { } } };

  // ---------- units ----------
  let us = store.get('us') ?? /^en-(US|LR)/.test(navigator.language || '');
  const F = {
    temp: c => us ? Math.round(c * 1.8 + 32) + ' °F' : c.toFixed(1) + ' °C',
    diff: c => us ? (c * 1.8).toFixed(1) + ' °F' : c.toFixed(1) + ' °C',
    speed: v => us ? Math.round(v * 2.237) + ' mph' : Math.round(v * 3.6) + ' km/h',
    height: m => us ? (Math.round(m * 3.281 / 100) * 100).toLocaleString() + ' ft' : (Math.round(m / 50) * 50).toLocaleString() + ' m',
    length: k => us ? (k * 0.6214).toFixed(1) + ' mi' : k.toFixed(1) + ' km',
    rain: mm => us ? (mm / 25.4).toFixed(2) + ' in' : mm.toFixed(1) + ' mm',
    lapse: v => us ? (v * 1.8 / 3.281).toFixed(1) + ' °F per 1,000 ft' : v.toFixed(1) + ' °C per km',
    count: n => String(Math.floor(n)), pct: v => Math.round(v) + '%', pct1: v => v.toFixed(1) + '%', lost: v => Math.round(v) + '%',
    flow: v => Math.abs(v) < 0.5 ? 'Calm' : F.speed(Math.abs(v)) + (v > 0 ? ' from the sea' : ' from the land'),
    north: v => Math.abs(v).toFixed(1) + '° ' + (v < 0 ? 'south' : 'north'), days: v => v.toFixed(1) + ' days'
  };
  const say = t => t.replace(/\{(\w+):([\d.]+)\}/g, (_, k, v) => F[k](+v)); // challenge text carries metric tokens such as {length:5}
  const clockText = h => { const m = Math.floor(h * 6) * 10, H = Math.floor(m / 60) % 24, M = String(m % 60).padStart(2, '0'); return us ? ((H + 11) % 12 + 1) + ':' + M + (H < 12 ? ' am' : ' pm') : H + ':' + M; };

  // ---------- weather colors ----------
  // National Weather Service Standard Color Curves (2018 summary) and the NEXRAD reflectivity colors. Limits are given in the service's own units and turned into the model's
  const hex = h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16));
  const band = (colors, limits, to) => { // code(v) is the number of the color for v, or -1 below the first limit
    const css = colors.split(' ').map(c => '#' + c), at = limits.map(to), lo = at[0], span = at[at.length - 1] - lo, table = new Uint8Array(4097); let i = 0; for (let n = 0; n <= 4096; n++) { const v = lo + span * (n / 4096) ** 4; while (i < css.length - 1 && v >= at[i + 1]) i++; table[n] = i; }
    return { css, rgb: css.map(hex), at, code: v => v < lo ? -1 : table[v >= lo + span ? 4096 : Math.sqrt(Math.sqrt((v - lo) / span)) * 4096 | 0] };
  };
  const steps = (a, b, d) => Array.from({ length: Math.round((b - a) / d) + 1 }, (_, i) => a + i * d);
  const NWS = {
    temp: band('91003f ce1256 e7298a df65b0 ff73df ffbee8 ffffff dadaeb bcbddc 9e9ac8 756bb1 54278f 0d007d 0d3d9c 0066c2 299eff 4ac7ff 73d7ff adffff 30cfc2 009996 125757 066d2c 31a354 74c476 a1d99b d3ffbe ffffb3 ffeda0 fed176 feae2a fd8d3c fc4e2a e31a1c b10026 800026 590042 280028', steps(-65, 125, 5), f => (f - 32) / 1.8),
    rh: band('910022 a61122 bd2e24 d44e33 e36d42 fa8f43 fcad58 fed884 fff2aa e6f49d bce378 71b55c 26914b 00572e', [0, 5, 10, 15, 20, 25, 30, 35, 40, 50, 60, 70, 80, 90, 100], v => v),
    wind: band('103f78 225ea8 1d91c0 41b6c4 7fcdbb b4d79e dfff9e ffffa6 ffe873 ffc400 ffaa00 ff5900 ff0000 a80000 6e0000 ffbee8 ff73df', [0, 5, 10, 15, 20, 25, 30, 35, 40, 45, 50, 60, 70, 80, 100, 120, 140, 160], v => v / 2.23694),
    rain: band('ffffff c7e9c0 a1d99b 74c476 31a353 006d2c fffa8a ffcc4f fe8d3c fc4e2a d61a1c ad0026 700026 3b0030 4c0073 ffdbff', [0, 0.01, 0.1, 0.25, 0.5, 1, 1.5, 2, 3, 4, 6, 8, 10, 15, 20, 30, 50], v => v * 25.4),
    radar: band('00ecec 01a0f6 0000f6 00ff00 00c800 009000 ffff00 e7c000 ff9000 ff0000 d60000 c00000 ff00ff 9955c9 ffffff', steps(5, 80, 5), z => (10 ** (z / 10) / 300) ** (1 / 1.4)) // mm an hour, by the service's usual rule Z = 300 R^1.4
  };
  // Lines of equal value through a grid: level -> [x0, y0, x1, y1, ...] in cells
  function contours(f, nx, ny, step, ok, shift = 0) {
    const out = new Map(); for (let j = 0; j < ny - 1; j++) for (let i = 0; i < nx - 1; i++) {
      const c = j * nx + i; if (ok && !ok(c)) continue; const a = [f[c], f[c + 1], f[c + nx + 1], f[c + nx]], lo = Math.min(...a), hi = Math.max(...a);
      for (let n = Math.ceil(lo / step - shift); (n + shift) * step <= hi; n++) { const v = (n + shift) * step, p = []; for (let e = 0; e < 4; e++) { const u = a[e], w = a[(e + 1) % 4]; if ((u < v) !== (w < v)) { const t = (v - u) / (w - u); p.push(...[[t, 0], [1, t], [1 - t, 1], [0, 1 - t]][e].map((q, k) => q + 0.5 + (k ? j : i))); } } if (p.length) { if (!out.has(v)) out.set(v, []); out.get(v).push(...p); } }
    } return out;
  }
  // Draws those lines with their values on them. at(x, y) gives the place on screen, or null where it is out of sight
  function drawLines(g, lines, at, o) {
    const put = o.avoid ? o.avoid.slice() : [], names = []; g.lineCap = 'round'; g.lineJoin = 'round';
    for (const [v, p] of lines) {
      const main = !o.main || o.main(v), path = new Path2D(); let since = 1e9;
      for (let n = 0; n + 3 < p.length; n += 4) {
        const a = at(p[n], p[n + 1]), b = at(p[n + 2], p[n + 3]); if (!a || !b || Math.abs(a[0] - b[0]) > 200) continue; path.moveTo(a[0], a[1]); path.lineTo(b[0], b[1]);
        if (main && a[0] > 30 && a[0] < o.W - 30 && a[1] > 20 && a[1] < o.H - 20 && !put.some(q => q.length < 4 ? Math.hypot(q[0] - a[0], q[1] - a[1]) < o.gap : a[0] > q[0] - 24 && a[0] < q[2] + 24 && a[1] > q[1] - 12 && a[1] < q[3] + 12)) { put.push(a); names.push([o.text(v), a[0], a[1]]); }
      }
      g.strokeStyle = o.halo; g.lineWidth = main ? 4 : 2.6; g.stroke(path); g.strokeStyle = o.color; g.lineWidth = main ? 1.9 : 0.9; g.stroke(path);
    }
    g.font = '600 14px Barlow,sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle'; for (const [t, x, y] of names) { g.lineWidth = 5; g.strokeStyle = o.halo; g.strokeText(t, x, y); g.fillStyle = o.color; g.fillText(t, x, y); } g.textBaseline = 'alphabetic'; g.textAlign = 'left';
  }
  function letter(g, t, x, y) { g.font = '700 30px "Barlow Semi Condensed",sans-serif'; g.textAlign = 'center'; g.lineJoin = 'round'; g.lineWidth = 5; g.strokeStyle = '#fffdf3'; g.strokeText(t, x, y + 10); g.fillStyle = t === 'H' ? '#0b3fd0' : '#d01616'; g.fillText(t, x, y + 10); g.textAlign = 'left'; } // blue H and red L, as on the service's surface maps
  const ISOBARS = { color: '#17232b', halo: 'rgba(255,253,243,.55)', main: v => v % 4 === 0, text: v => v.toFixed(0), gap: 190 };
  // The color key. A layer gives its table, title, the colors it uses and which limits to label
  function key(v) {
    const [a, b] = v.range || [0, v.band.css.length], name = typeof v.title === 'function' ? v.title() : v.title;
    return `<div class="key"><b>${name}</b><i>${v.band.css.slice(a, b).map(c => `<u style="background:${c}"></u>`).join('')}</i><span>${v.marks.map(m => { const x = (m - a) / (b - a) * 100; return `<em style="left:${x}%;transform:translateX(-${clamp(x, 0, 100)}%)">${v.label(v.band.at[m], m)}</em>`; }).join('')}</span></div>`;
  }

  // ---------- one scale's page ----------
  const scenes = {}; let mode = null;
  const buttons = (list, at) => list.map(([k, n]) => `<button data-${at}="${k}">${n}</button>`).join('');
  const starText = n => '★'.repeat(n) + '☆'.repeat(3 - n);

  const ICON = { menu: '<path d="M4 7h16M4 12h16M4 17h16"/>', layers: '<path d="M12 4l9 5-9 5-9-5zM3 14l9 5 9-5"/>', pause: '<path d="M8 5v14M16 5v14"/>', play: '<path d="M8 5l11 7-11 7z" fill="currentColor"/>', close: '<path d="M6 6l12 12M18 6L6 18"/>' }, icon = k => `<svg class="icon" viewBox="0 0 24 24" aria-hidden="true">${ICON[k]}</svg>`;
  const small = matchMedia('(max-width:699.98px)');

  /* o: name, root, noun (hours or days), dials [key, name, min, max, step, format, why], dialTitle, presets [name, ..., watch], views (one at a time), overs (any number on top),
        speeds, tools, missions, doneKey, canvas, extras, more, side (markup), and actions load(id), dial(k, v), values(), normal(), intro(), changed(what), units(), show(on), state(), restore(s).
     A view or an over with a color table has band, title, range, marks and label, as key() uses them */
  function scene(p, o) {
    const root = byId(o.root), $ = id => byId(p + id), on = (id, ev, fn) => $(id).addEventListener(ev, fn);
    root.innerHTML = `
<div class="stage" id="${p}stage">${o.canvas}
  <div class="top">
    <div class="clock" id="${p}clock"></div>
    <div class="keys" id="${p}keys"></div>
    <div class="task" id="${p}task" hidden>
      <div class="goal"><div><span id="${p}gtext"></span><b id="${p}gheld"></b></div><div class="bar"><i id="${p}gbar"></i></div></div>
      <details open id="${p}about"><summary><span id="${p}gttl"></span></summary><p id="${p}gbrief"></p><p id="${p}hint" hidden></p><small id="${p}gnote"></small>
      <div class="row"><button id="${p}hintbtn">Hint</button><button id="${p}restart">Restart</button><button id="${p}leave">Leave</button></div></details>
    </div>
  </div>${o.extras || ''}
  <div class="hud" id="${p}hud">
    <button class="peek" id="${p}peek"></button>
    <div class="row"><button class="main" id="${p}menu">${icon('menu')}Menu</button><button id="${p}layers">${icon('layers')}Layers</button><button id="${p}play"></button><button id="${p}brush" hidden></button><button id="${p}back" hidden>Back to the globe</button></div>
  </div>
  <div class="win" id="${p}win" role="status" hidden></div>
</div>
<div class="sheet" id="${p}sheet" role="dialog" aria-label="Menu" hidden>
  <div class="head"><div class="seg" id="${p}tabs" role="group" aria-label="Panel">${buttons([['dials', 'Menu'], ['layers', 'Layers'], ['place', 'This place'], ['charts', 'Charts']], 'tab')}</div><button id="${p}close" aria-label="Close and show the weather">${icon('close')}</button></div>
  <div class="panes">
    <section class="pane" data-pane="dials">
      <h1>Weather workshop</h1>
      <div class="seg wide" role="group" aria-label="Scale">${buttons([['globe', 'Globe'], ['region', 'Region'], ['local', 'Local']], 'mode')}</div>
      <div class="row"><button data-act="missions"></button><button data-act="units" aria-label="Switch units"></button></div>
      <div class="words"><h2 id="${p}ttl"></h2><p id="${p}brief"></p></div>
      <label class="pick" id="${p}presetwrap" for="${p}preset"><span>Start from</span><select id="${p}preset">${o.presets.map((x, i) => `<option value="${i}">${x[0]}</option>`).join('')}</select></label>
      <div class="pick"><span>Speed</span><div class="seg wide" id="${p}speeds" role="group" aria-label="Speed">${buttons(o.speeds, 'rate')}</div></div>
      <div class="pick" id="${p}toolwrap"><span>Touching the picture</span><div class="picks" id="${p}tools" role="group" aria-label="What touching the picture does"></div></div>
    </section>
    <section class="pane" data-pane="dials">
      <div class="head"><h2>${o.dialTitle}</h2><button class="quiet" id="${p}reset">Reset dials</button></div>
      <div class="dials" id="${p}dials">${o.dials.map(([k, n, a, b, st, , why]) => `<label for="${p}d-${k}" id="${p}l-${k}"><span>${n}</span><b id="${p}v-${k}"></b><span class="range"><input type="range" id="${p}d-${k}" data-k="${k}" min="${a}" max="${b}" step="${st}"><i></i></span><small id="${p}w-${k}">${why}</small></label>`).join('')}</div>
      <small id="${p}locked" hidden></small>
    </section>
    <section class="pane" data-pane="layers">
      <div class="pick"><span>Background, pick one</span><div class="picks" id="${p}views" role="group" aria-label="Background">${buttons(Object.entries(o.views).map(([k, v]) => [k, v.name]), 'view')}</div></div>
      <div class="pick"><span>On top, pick any</span><div class="picks" id="${p}overs" role="group" aria-label="On top">${buttons(Object.entries(o.overs).map(([k, v]) => [k, v.name]), 'over')}</div></div>${o.more || ''}
    </section>
    ${o.side}
  </div>
</div>`;
    root.dataset.tab = 'dials'; const kept = store.get('over-' + o.name) || {};

    const ui = {
      $, level: null, view: 'sky', tool: 'probe', preset: o.preset || 0, rate: o.rate, lastRate: o.rate || o.speeds[2][0], hints: 0, over: Object.fromEntries(Object.entries(o.overs).map(([k, v]) => [k, typeof kept[k] === 'boolean' ? kept[k] : !!v.on])), done: store.get(o.doneKey) || {}, name: o.name, missions: o.missions, scene: o,
      setRate(r) { if (ui.rate) ui.lastRate = ui.rate; ui.rate = r; ui.render(); o.changed('rate'); },
      pause() { ui.setRate(ui.rate ? 0 : ui.lastRate); },
      // Called by the scale whenever a challenge or free play begins
      begin(level) { ui.level = level; ui.hints = 0; ui.tool = 'probe'; $('win').hidden = true; $('about').open = innerHeight > 480; if (level) ui.close(); ui.render(); },
      // One dial: label, thumb, and a bar from the normal setting to the current one
      dial(k, v, move = true) {
        const [, , a, b, st, f] = o.dials.find(d => d[0] === k), el = $('d-' + k), n = o.normal()[k], at = x => (clamp(x, a, b) - a) / (b - a), i = el.parentNode;
        if (move) el.value = v; $('v-' + k).textContent = f(v);
        const free = n === undefined; i.style.setProperty('--n', free ? 0 : at(n)); i.style.setProperty('--lo', free ? 0 : Math.min(at(n), at(v))); i.style.setProperty('--hi', free ? 0 : Math.max(at(n), at(v)));
        $('l-' + k).classList.toggle('moved', !free && Math.abs(v - n) > st / 2); i.classList.toggle('free', free);
      },
      render() {
        const { level } = ui, values = o.values(), press = (id, at, val) => { for (const b of $(id).children) b.setAttribute('aria-pressed', b.dataset[at] === String(val)); };
        const tools = o.tools.filter(t => !level || t[0] === 'probe' || (level.tools || []).includes(t[0])), tool = o.tools.find(t => t[0] === ui.tool); $('tools').innerHTML = buttons(tools, 'tool'); $('toolwrap').hidden = tools.length < 2;
        press('views', 'view', ui.view); press('speeds', 'rate', ui.rate); press('tools', 'tool', ui.tool); press('tabs', 'tab', root.dataset.tab); for (const b of $('overs').children) b.setAttribute('aria-pressed', !!ui.over[b.dataset.over]);
        $('play').innerHTML = icon(ui.rate ? 'pause' : 'play'); $('play').setAttribute('aria-label', ui.rate ? 'Pause' : 'Play'); $('brush').hidden = ui.tool === 'probe'; $('brush').textContent = tool[1] + ' brush: stop';
        ui.keys(); const text = level ? { title: level.title, brief: say(level.brief) } : o.intro(); $('ttl').textContent = $('gttl').textContent = text.title; $('brief').textContent = $('gbrief').textContent = text.brief; $('back').hidden = !text.back;
        $('task').hidden = !level; $('presetwrap').hidden = !!level || !!text.back; $('reset').hidden = !!level; $('preset').value = ui.preset;
        $('hint').hidden = !ui.hints; if (level) { $('hint').textContent = say(level.hints.slice(0, ui.hints).join(' ')); $('hintbtn').hidden = ui.hints >= level.hints.length; $('hintbtn').textContent = ui.hints ? 'Another hint' : 'Hint'; }
        const fixed = []; for (const [k, n] of o.dials) { const lock = !!level && level.lock.includes(k); ui.dial(k, values[k] ?? 0); $('d-' + k).disabled = lock; $('l-' + k).hidden = lock || !!level && k === o.freeOnly; if (lock) fixed.push(n); }
        $('locked').hidden = !fixed.length; $('locked').textContent = fixed.length === o.dials.length ? 'Every dial is fixed for this challenge. Use the tools instead.' : 'Fixed for this challenge: ' + fixed.join(', ').toLowerCase() + '.';
      },
      keys() { $('keys').innerHTML = [o.views[ui.view], ...Object.keys(o.overs).filter(k => ui.over[k]).map(k => o.overs[k])].filter(v => v.band).map(key).join(''); },
      progress(value, spent, note) { const { level } = ui, f = F[level.unit]; $('gtext').textContent = (level.label ? level.label + ': ' : '') + f(value) + ' of ' + f(level.target); $('gbar').style.width = clamp(value / level.target * 100, 0, 100) + '%'; $('gheld').textContent = spent.toFixed(1) + ' ' + o.noun; $('gnote').textContent = note || `3 stars within ${level.par} ${o.noun}`; },
      win(spent) {
        const { level } = ui, st = level.stars(spent), n = o.missions[o.missions.indexOf(level) + 1]; ui.done[level.id] = Math.max(ui.done[level.id] || 0, st); store.set(o.doneKey, ui.done); tally();
        $('win').innerHTML = `<h2>${level.term}</h2><p class="stars" aria-label="${st} of 3 stars">${starText(st)} <span>Solved in ${spent.toFixed(1)} ${o.noun}</span></p><p>${say(level.why)}</p><div class="row"><button class="main" data-go="${n ? n.id : ''}">${n ? 'Next: ' + n.title : 'Free play'}</button><button data-go="stay">Keep watching</button></div>`; $('win').hidden = false;
      },
      // The sheet over the picture. Its first tab is the menu with the dials
      tab(t) { const was = $('sheet').hidden; root.dataset.tab = t; $('sheet').hidden = false; for (const b of $('tabs').children) b.setAttribute('aria-pressed', b.dataset.tab === t); root.querySelector('.panes').scrollTop = 0; if (was) { ui.from = document.activeElement; $('close').focus({ preventScroll: true }); } o.changed('tab'); },
      close() { if ($('sheet').hidden) return; $('sheet').hidden = true; if (ui.from && ui.from.isConnected) ui.from.focus({ preventScroll: true }); }
    };
    const hit = (id, fn) => on(id, 'click', e => { const b = e.target.closest('button'); if (b) fn(b.dataset); });
    hit('views', d => { ui.view = d.view; if ('clouds' in ui.over) ui.over.clouds = !!o.views[d.view].clouds; ui.render(); o.changed('view'); }); hit('speeds', d => ui.setRate(+d.rate)); hit('tabs', d => ui.tab(d.tab));
    hit('overs', d => { ui.over[d.over] = !ui.over[d.over]; store.set('over-' + o.name, ui.over); ui.render(); o.changed('view'); });
    const pick = t => { ui.tool = t; ui.render(); o.changed('tool'); }; hit('tools', d => { pick(d.tool); if (d.tool !== 'probe' && small.matches) ui.close(); }); on('brush', 'click', () => pick('probe'));
    hit('win', d => { if (d.go === 'stay') $('win').hidden = true; else o.load(d.go); });
    on('dials', 'input', e => { const k = e.target.dataset.k, v = +e.target.value; o.dial(k, v); ui.dial(k, v, false); });
    on('reset', 'click', () => { const n = o.normal(); for (const [k] of o.dials) if (n[k] !== undefined) { o.dial(k, n[k]); ui.dial(k, n[k]); } });
    on('preset', 'change', e => { ui.preset = +e.target.value; o.load(''); if (small.matches) ui.close(); }); on('restart', 'click', () => o.load(ui.level.id)); on('leave', 'click', () => o.load('')); on('hintbtn', 'click', () => { ui.hints++; ui.render(); });
    on('menu', 'click', () => ui.tab('dials')); on('layers', 'click', () => ui.tab('layers')); on('peek', 'click', () => ui.tab('place')); on('close', 'click', ui.close); on('play', 'click', ui.pause); on('back', 'click', () => show('globe'));
    root.addEventListener('keydown', e => { if (e.key === 'Escape') ui.close(); });
    const { state, restore } = o; o.state = () => ({ ...state(), over: { ...ui.over } });
    o.restore = s => { const old = { rate: 'rain', rain: 'rain', slp: 'press', press: 'press' }[s.view]; if (old && !o.views[s.view]) { s = { ...s, view: o.views.map ? 'map' : 'sky' }; ui.over[old] = true; } for (const k in ui.over) if (s.over && typeof s.over[k] === 'boolean') ui.over[k] = s.over[k]; restore(s); };
    return scenes[o.name] = ui;
  }

  // ---------- whole page ----------
  function show(name) {
    if (!scenes[name]) name = 'globe'; mode = name; for (const k in scenes) { byId(scenes[k].scene.root).hidden = k !== name; scenes[k].close(); scenes[k].scene.show(k === name); }
    for (const b of document.querySelectorAll('[data-mode]')) b.setAttribute('aria-pressed', b.dataset.mode === name); store.set('mode', name);
  }
  const label = (act, t) => { for (const b of document.querySelectorAll(`[data-act=${act}]`)) b.textContent = t; }, unitLabel = () => label('units', us ? '°F, mph' : '°C, km/h');
  const tally = () => { let got = 0, all = 0; for (const k in scenes) { got += Object.keys(scenes[k].done).length; all += scenes[k].missions.length; } label('missions', `Challenges ${got}/${all}`); };
  function menu() {
    byId('menulist').innerHTML = Object.values(scenes).filter(s => s.missions.length).sort(s => s.name === mode ? -1 : 1).map(s => `<h3>${s.scene.menuTitle}</h3><div class="cards">${s.missions.map(m => `<button data-scene="${s.name}" data-l="${m.id}"><b>${m.title}</b>${s.done[m.id] ? `<span class="stars" aria-label="${s.done[m.id]} of 3 stars">${starText(s.done[m.id])}</span>` : ''}<small>${say(m.brief)}</small></button>`).join('')}</div>`).join('');
    byId('missions').showModal();
  }
  function start() {
    document.addEventListener('click', e => { const b = e.target.closest('[data-mode],[data-act]'); if (!b) return; if (b.dataset.mode) return show(b.dataset.mode); if (b.dataset.act === 'missions') return menu(); us = !us; store.set('us', us); unitLabel(); for (const k in scenes) scenes[k].scene.units(); });
    byId('menuclose').addEventListener('click', () => byId('missions').close());
    byId('missions').addEventListener('click', e => { if (e.target === byId('missions')) return byId('missions').close(); const b = e.target.closest('[data-l]'); if (b) { byId('missions').close(); show(b.dataset.scene); scenes[b.dataset.scene].scene.load(b.dataset.l); } });
    unitLabel(); tally();
    const hot = window.claude && window.claude.hot, go = s => { s = s && typeof s === 'object' ? s : {}; for (const k in scenes) if (s[k] && typeof s[k] === 'object') scenes[k].scene.restore(s[k]); show(s.mode || store.get('mode') || 'globe'); };
    if (hot && hot.snapshot) hot.snapshot(() => ({ mode, ...Object.fromEntries(Object.entries(scenes).map(([k, s]) => [k, s.scene.state()])) }));
    if (hot && hot.ready) hot.ready(go); else go((hot && hot.data) || {});
  }
  window.UI = { byId, clamp, mix, store, F, say, clockText, NWS, contours, drawLines, letter, ISOBARS, scene, show, start, get us() { return us; }, get mode() { return mode; } };
}
