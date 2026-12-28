/* The shell both scales share: units, saved settings, page layout, controls, challenge menu and progress.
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

  // ---------- one scale's page ----------
  const scenes = {}; let mode = null;
  const buttons = (list, at) => list.map(([k, n]) => `<button data-${at}="${k}">${n}</button>`).join('');
  const starText = n => '★'.repeat(n) + '☆'.repeat(3 - n);

  /* o: name, root, noun (hours or days), dials [key, name, min, max, step, format, why], dialTitle, presets [name, ..., watch], views, speeds, tools, missions, doneKey,
        canvas, extras, more, side (markup), and actions load(id), dial(k, v), values(), normal(), intro(), changed(what), units(), show(on), state(), restore(s) */
  function scene(p, o) {
    const root = byId(o.root), $ = id => byId(p + id), on = (id, ev, fn) => $(id).addEventListener(ev, fn);
    root.innerHTML = `
<section class="pane dialpane" data-pane="dials">
  <div class="head"><h2>${o.dialTitle}</h2><button class="quiet" id="${p}reset">Reset dials</button></div>
  <label class="pick" id="${p}presetwrap" for="${p}preset"><span>Start from</span><select id="${p}preset">${o.presets.map((x, i) => `<option value="${i}">${x[0]}</option>`).join('')}</select></label>
  <div class="dials" id="${p}dials">${o.dials.map(([k, n, a, b, st, , why]) => `<label for="${p}d-${k}" id="${p}l-${k}"><span>${n}</span><b id="${p}v-${k}"></b><span class="range"><input type="range" id="${p}d-${k}" data-k="${k}" min="${a}" max="${b}" step="${st}"><i></i></span><small id="${p}w-${k}">${why}</small></label>`).join('')}</div>
  <small id="${p}locked" hidden></small>
</section>
<div class="mid">
  <div class="task" id="${p}task">
    <div class="words"><h2 id="${p}ttl"></h2><p id="${p}brief"></p><p id="${p}hint" hidden></p></div>
    <div class="goal" id="${p}goal"><div><span id="${p}gtext"></span><b id="${p}gheld"></b></div><div class="bar"><i id="${p}gbar"></i></div><small id="${p}gnote"></small></div>
    <div class="row" id="${p}taskbtns"><button id="${p}hintbtn">Hint</button><button id="${p}restart">Restart</button><button id="${p}leave">Leave</button></div>
    <button id="${p}back" class="main" hidden>Back to the globe</button>
  </div>
  <div class="stage" id="${p}stage">${o.canvas}
    <div class="clock" id="${p}clock"></div>
    <div class="scale" id="${p}scale" hidden><b id="${p}sname"></b><i id="${p}sbar"></i><span id="${p}sends"></span></div>${o.extras || ''}
    <button class="peek" id="${p}peek"></button>
    <div class="win" id="${p}win" role="status" hidden></div>
  </div>
  <div class="dock">
    <div class="seg" id="${p}views" role="group" aria-label="What to show">${buttons(Object.entries(o.views).map(([k, v]) => [k, v.name]), 'view')}</div>
    <div class="seg" id="${p}speeds" role="group" aria-label="Speed">${buttons(o.speeds, 'rate')}</div>${o.more || ''}
    <div class="seg" id="${p}tools" role="group" aria-label="What touching the picture does"></div>
  </div>
</div>
<div class="tabs seg" id="${p}tabs" role="group" aria-label="Panel">${buttons([['dials', 'Dials'], ['place', 'This place'], ['charts', 'Charts']], 'tab')}</div>
<div class="side">${o.side}</div>`;
    root.dataset.tab = 'dials';

    const ui = {
      $, level: null, view: 'sky', tool: 'probe', preset: o.preset || 0, rate: o.rate, lastRate: o.rate || o.speeds[2][0], hints: 0, done: store.get(o.doneKey) || {}, name: o.name, missions: o.missions, scene: o,
      setRate(r) { if (ui.rate) ui.lastRate = ui.rate; ui.rate = r; ui.render(); o.changed('rate'); },
      pause() { ui.setRate(ui.rate ? 0 : ui.lastRate); },
      // Called by the scale whenever a challenge or free play begins
      begin(level) { ui.level = level; ui.hints = 0; ui.tool = 'probe'; $('win').hidden = true; ui.render(); },
      // One dial: label, thumb, and a bar from the normal setting to the current one
      dial(k, v, move = true) {
        const [, , a, b, st, f] = o.dials.find(d => d[0] === k), el = $('d-' + k), n = o.normal()[k], at = x => (clamp(x, a, b) - a) / (b - a), i = el.parentNode;
        if (move) el.value = v; $('v-' + k).textContent = f(v);
        const free = n === undefined; i.style.setProperty('--n', free ? 0 : at(n)); i.style.setProperty('--lo', free ? 0 : Math.min(at(n), at(v))); i.style.setProperty('--hi', free ? 0 : Math.max(at(n), at(v)));
        $('l-' + k).classList.toggle('moved', !free && Math.abs(v - n) > st / 2); i.classList.toggle('free', free);
      },
      render() {
        const { level } = ui, v = o.views[ui.view], values = o.values(), press = (id, at, val) => { for (const b of $(id).children) b.setAttribute('aria-pressed', b.dataset[at] === String(val)); };
        const tools = o.tools.filter(t => !level || t[0] === 'probe' || (level.tools || []).includes(t[0])); $('tools').innerHTML = buttons(tools, 'tool'); $('tools').hidden = tools.length < 2;
        press('views', 'view', ui.view); press('speeds', 'rate', ui.rate); press('tools', 'tool', ui.tool); press('tabs', 'tab', root.dataset.tab);
        $('scale').hidden = !v.stops; if (v.stops) { const e = v.ends(); $('sname').textContent = typeof v.title === 'function' ? v.title() : v.title; $('sbar').style.background = `linear-gradient(90deg,${v.stops})`; $('sends').innerHTML = `<span>${e[0]}</span><span>${e[1]}</span>`; }
        const text = level ? { title: level.title, brief: say(level.brief) } : o.intro(); $('ttl').textContent = text.title; $('brief').textContent = text.brief; $('back').hidden = !text.back;
        $('goal').hidden = $('taskbtns').hidden = !level; $('presetwrap').hidden = !!level || !!text.back; $('reset').hidden = !!level; $('preset').value = ui.preset; root.classList.toggle('playing', !!level);
        $('hint').hidden = !ui.hints; if (level) { $('hint').textContent = say(level.hints.slice(0, ui.hints).join(' ')); $('hintbtn').hidden = ui.hints >= level.hints.length; $('hintbtn').textContent = ui.hints ? 'Another hint' : 'Hint'; }
        const fixed = []; for (const [k, n] of o.dials) { const lock = !!level && level.lock.includes(k); ui.dial(k, values[k] ?? 0); $('d-' + k).disabled = lock; $('l-' + k).hidden = lock || !!level && k === o.freeOnly; if (lock) fixed.push(n); }
        $('locked').hidden = !fixed.length; $('locked').textContent = fixed.length === o.dials.length ? 'Every dial is fixed for this challenge. Use the tools instead.' : 'Fixed for this challenge: ' + fixed.join(', ').toLowerCase() + '.';
      },
      progress(value, spent, note) { const { level } = ui, f = F[level.unit]; $('gtext').textContent = (level.label ? level.label + ': ' : '') + f(value) + ' of ' + f(level.target); $('gbar').style.width = clamp(value / level.target * 100, 0, 100) + '%'; $('gheld').textContent = spent.toFixed(1) + ' ' + o.noun; $('gnote').textContent = note || `3 stars within ${level.par} ${o.noun}`; },
      win(spent) {
        const { level } = ui, st = level.stars(spent), n = o.missions[o.missions.indexOf(level) + 1]; ui.done[level.id] = Math.max(ui.done[level.id] || 0, st); store.set(o.doneKey, ui.done); tally();
        $('win').innerHTML = `<h2>${level.term}</h2><p class="stars" aria-label="${st} of 3 stars">${starText(st)} <span>Solved in ${spent.toFixed(1)} ${o.noun}</span></p><p>${say(level.why)}</p><div class="row"><button class="main" data-go="${n ? n.id : ''}">${n ? 'Next: ' + n.title : 'Free play'}</button><button data-go="stay">Keep watching</button></div>`; $('win').hidden = false;
      },
      tab(t) { root.dataset.tab = t; for (const b of $('tabs').children) b.setAttribute('aria-pressed', b.dataset.tab === t); o.changed('tab'); }
    };
    const hit = (id, fn) => on(id, 'click', e => { const b = e.target.closest('button'); if (b) fn(b.dataset); });
    hit('views', d => { ui.view = d.view; ui.render(); o.changed('view'); }); hit('speeds', d => ui.setRate(+d.rate)); hit('tools', d => { ui.tool = d.tool; ui.render(); o.changed('tool'); }); hit('tabs', d => ui.tab(d.tab));
    hit('win', d => { if (d.go === 'stay') $('win').hidden = true; else o.load(d.go); });
    on('dials', 'input', e => { const k = e.target.dataset.k, v = +e.target.value; o.dial(k, v); ui.dial(k, v, false); });
    on('reset', 'click', () => { const n = o.normal(); for (const [k] of o.dials) if (n[k] !== undefined) { o.dial(k, n[k]); ui.dial(k, n[k]); } });
    on('preset', 'change', e => { ui.preset = +e.target.value; o.load(''); }); on('restart', 'click', () => o.load(ui.level.id)); on('leave', 'click', () => o.load('')); on('hintbtn', 'click', () => { ui.hints++; ui.render(); });
    on('peek', 'click', () => { ui.tab('place'); $('tabs').scrollIntoView({ block: 'start' }); }); on('back', 'click', () => show('globe'));
    return scenes[o.name] = ui;
  }

  // ---------- whole page ----------
  function show(name) {
    if (!scenes[name]) name = 'globe'; mode = name; for (const k in scenes) { byId(scenes[k].scene.root).hidden = k !== name; scenes[k].scene.show(k === name); }
    for (const b of byId('modes').children) b.setAttribute('aria-pressed', b.dataset.mode === name); store.set('mode', name);
  }
  const unitLabel = () => byId('units').textContent = us ? '°F, mph' : '°C, km/h';
  const tally = () => { let got = 0, all = 0; for (const k in scenes) { got += Object.keys(scenes[k].done).length; all += scenes[k].missions.length; } byId('menubtn').textContent = `Challenges ${got}/${all}`; };
  function menu() {
    byId('menulist').innerHTML = Object.values(scenes).filter(s => s.missions.length).sort(s => s.name === mode ? -1 : 1).map(s => `<h3>${s.scene.menuTitle}</h3><div class="cards">${s.missions.map(m => `<button data-scene="${s.name}" data-l="${m.id}"><b>${m.title}</b>${s.done[m.id] ? `<span class="stars" aria-label="${s.done[m.id]} of 3 stars">${starText(s.done[m.id])}</span>` : ''}<small>${say(m.brief)}</small></button>`).join('')}</div>`).join('');
    byId('menu').showModal();
  }
  function start() {
    byId('modes').addEventListener('click', e => { const b = e.target.closest('button'); if (b) show(b.dataset.mode); });
    byId('units').addEventListener('click', () => { us = !us; store.set('us', us); unitLabel(); for (const k in scenes) scenes[k].scene.units(); });
    byId('menubtn').addEventListener('click', menu); byId('menuclose').addEventListener('click', () => byId('menu').close());
    byId('menu').addEventListener('click', e => { if (e.target === byId('menu')) return byId('menu').close(); const b = e.target.closest('[data-l]'); if (b) { byId('menu').close(); show(b.dataset.scene); scenes[b.dataset.scene].scene.load(b.dataset.l); } });
    unitLabel(); tally();
    const hot = window.claude && window.claude.hot, go = s => { s = s && typeof s === 'object' ? s : {}; for (const k in scenes) if (s[k] && typeof s[k] === 'object') scenes[k].scene.restore(s[k]); show(s.mode || store.get('mode') || 'globe'); };
    if (hot && hot.snapshot) hot.snapshot(() => ({ mode, ...Object.fromEntries(Object.entries(scenes).map(([k, s]) => [k, s.scene.state()])) }));
    if (hot && hot.ready) hot.ready(go); else go((hot && hot.data) || {});
  }
  window.UI = { byId, clamp, mix, store, F, say, clockText, scene, show, start, get us() { return us; }, get mode() { return mode; } };
}
