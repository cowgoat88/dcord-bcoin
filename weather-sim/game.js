/* Interface and drawing. Physics lives in sim.js, challenges in missions.js. */
{
  'use strict';
  const Sim = WeatherSim, { NX, NZ, COAST } = Sim, { MISSIONS, TOWN } = WeatherMissions;
  const $ = id => document.getElementById(id), cv = $('cv'), g = cv.getContext('2d');
  const clamp = (v, a, b) => v < a ? a : v > b ? b : v, mix = (a, b, t) => a + (b - a) * t;
  const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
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
    count: n => String(Math.floor(n)), pct: v => Math.round(v) + '%',
    flow: v => Math.abs(v) < 0.5 ? 'Calm' : F.speed(Math.abs(v)) + (v > 0 ? ' from the sea' : ' from the land')
  };
  // Challenge text carries metric tokens such as {length:5}
  const say = t => t.replace(/\{(\w+):([\d.]+)\}/g, (_, k, v) => F[k](+v));
  const clockText = h => { const m = Math.floor(h * 6) * 10, H = Math.floor(m / 60) % 24, M = String(m % 60).padStart(2, '0'); return us ? ((H + 11) % 12 + 1) + ':' + M + (H < 12 ? ' am' : ' pm') : H + ':' + M; };

  // ---------- content ----------
  const DIALS = [
    ['sun', 'Sunshine', 0, 100, 5, F.pct, 'Heats the ground, which heats the air above it.'],
    ['air', 'Air temperature', -10, 35, 1, v => F.temp(v), 'Warm air can hold more water vapor.'],
    ['lapse', 'Cooling with height', 4.5, 8.5, 0.1, v => F.lapse(v), 'A faster drop makes air unstable, so storms can grow.'],
    ['humidity', 'Humidity', 10, 98, 1, F.pct, 'How close incoming air is to forming cloud.'],
    ['sea', 'Sea temperature', 0, 30, 1, v => F.temp(v), 'Warm water evaporates faster and heats the air.'],
    ['wind', 'Wind', -20, 20, 1, v => F.flow(v), 'Large-scale wind. Right of center blows in from the sea.'],
    ['shear', 'Wind shear', 0, 30, 1, v => '+' + F.speed(v) + ' aloft', 'Extra wind high up. It tilts storms.']
  ];
  const PRESETS = [
    ['Rain on the mountain', { sun: 45, wind: 12, shear: 8, humidity: 86, air: 16, sea: 16, lapse: 6.5 }, 9],
    ['Fair afternoon', { sun: 70, air: 20, lapse: 6.5, humidity: 60, sea: 18, wind: 3, shear: 5 }, 11],
    ['Sea breeze', { sun: 95, air: 20, lapse: 6, humidity: 45, sea: 14, wind: 0, shear: 0 }, 9],
    ['Thunderstorms', { sun: 95, air: 28, lapse: 7.6, humidity: 75, sea: 25, wind: 2, shear: 10 }, 9],
    ['Morning fog', { sun: 60, air: 13, lapse: 6, humidity: 90, sea: 12, wind: 0, shear: 0 }, 20],
    ['Snow showers', { sun: 40, air: 0, lapse: 6, humidity: 90, sea: 11, wind: 6, shear: 4 }, 7]
  ];
  const TOOLS = [['probe', 'Probe'], ['warm', 'Warm'], ['cool', 'Cool'], ['moisten', 'Moisten'], ['dry', 'Dry'], ['gust', 'Push']];
  const SPEEDS = [[0, 'Pause'], [18, 'Slow'], [60, 'Normal'], [150, 'Fast']];
  const VIEWS = {
    sky: { name: 'Sky' },
    temp: { name: 'Temperature', title: 'Temperature', lo: -50, hi: 35, get: (s, c) => s.T[c] - 273.15, ends: () => [F.temp(-50), F.temp(35)], line: 10, stops: ['#5b3f9e', '#3b6fd8', '#58bfe0', '#d9f0e4', '#f7dc5a', '#f0913a', '#c92f22'] },
    rh: { name: 'Humidity', title: 'Relative humidity', lo: 0, hi: 100, get: (s, c) => 100 * s.qv[c] / s.qs[c], ends: () => ['0%', '100%, cloud'], stops: ['#b98545', '#e6cf96', '#d5e8c9', '#58b7ad', '#165fa8', '#0c2f78'] },
    press: { name: 'Pressure', title: 'Pressure against level average', lo: -1.2, hi: 1.2, get: (s, c) => s.p[c] / 100, ends: () => ['Lower −' + VIEWS.press.hi.toFixed(1), '+' + VIEWS.press.hi.toFixed(1) + ' hPa higher'], line: 0.2, half: 0.5, stops: ['#a52719', '#ea7a5b', '#f7d9c8', '#f5f3ea', '#c3dcf0', '#5b9ed6', '#164f9c'] },
    wind: { name: 'Wind', title: 'Wind speed', lo: 0, hi: 25, get: (s, c) => Math.hypot(s.u[c], s.w[c]), ends: () => ['Calm', F.speed(25)], stops: ['#173a4d', '#1f7f8b', '#55bd8f', '#d8dc63', '#f29a3c', '#d13b2a'] },
    lift: { name: 'Buoyancy', title: 'Buoyancy', lo: -6, hi: 6, get: (s, c) => lift[c], ends: () => ['Heavy, sinks', 'Light, rises'], stops: ['#164f9c', '#5b9ed6', '#c3dcf0', '#f5f3ea', '#f7d0b8', '#ea7a5b', '#a52719'] }
  };
  const READS = [
    ['temp', 'Temperature', 'How fast the air molecules move. Rising air expands and cools by about 10 °C per km (5.4 °F per 1,000 ft) until cloud forms, and about half that afterward.'],
    ['dew', 'Dew point', 'The temperature this air must cool to before its vapor starts to condense. It measures how much water is really there.'],
    ['rh', 'Relative humidity', 'Vapor present as a share of the most this air can hold. It changes when moisture changes and also when temperature does.'],
    ['press', 'Pressure', 'The weight of all the air overhead. It falls with height. Warm columns are lighter, so surface pressure drops beneath them.'],
    ['slope', 'Pressure push', 'How hard the pressure difference between neighbors shoves this air sideways, as speed gained per hour. This is what makes wind.'],
    ['wind', 'Wind', 'Air moving sideways, from higher toward lower pressure. Friction with the ground slows it.'],
    ['vert', 'Rising or sinking', 'Rising air cools and can form cloud. Sinking air is squeezed, warms and dries out.'],
    ['water', 'Cloud and rain', 'Grams of liquid water or ice in each kilogram of air. Cloud droplets float; once they merge they fall.'],
    ['latent', 'Latent heat', 'Heat released when vapor condenses, or taken up when rain evaporates. It powers thunderstorms and makes cold downdraughts.'],
    ['ground', 'Surface temperature', 'Land heats and cools quickly. Water hardly changes within a day. That contrast drives sea breezes.']
  ];

  // ---------- state ----------
  const done = store.get('done') || {};
  let active = true, origin = null;
  let sim, level = null, preset = 0, view = 'sky', tool = 'probe', rate = calm ? 0 : 60, lastRate = 60;
  let probe = { x: 97, z: 11 }, held = 0, hours = 0, won = false, hints = 0, flash = 0, lastFlash = -9, bolt = null, seenStrike = 0;
  const lift = new Float32Array(NX * NZ);

  // ---------- controls ----------
  $('dials').innerHTML = DIALS.map(([k, n, a, b, st, , why]) => `<label for="d-${k}"><span>${n}</span><b id="v-${k}"></b><input type="range" id="d-${k}" min="${a}" max="${b}" step="${st}"><small id="w-${k}">${why}</small></label>`).join('') +
    `<label for="d-hour" id="hourwrap"><span>Time of day</span><b id="v-hour"></b><input type="range" id="d-hour" min="0" max="23.9" step="0.1"><small>Jump the sun to another hour.</small></label>`;
  $('reads').innerHTML = READS.map(([k, n, t]) => `<details><summary><span>${n}</span><b id="r-${k}"></b></summary><p>${t}</p></details>`).join('');
  $('pushes').innerHTML = [['heat', 'Warmth'], ['vap', 'Water vapor'], ['load', 'Weight of water'], ['net', 'Total']].map(([k, n]) => `<div class="push"><span>${n}</span><div><i id="p-${k}"></i></div><b id="pv-${k}"></b></div>`).join('') + '<p class="note">Right lifts, left sinks, in cm/s of speed gained each second.</p>';
  $('preset').innerHTML = PRESETS.map((p, i) => `<option value="${i}">${p[0]}</option>`).join('');
  const group = (el, items, attr) => $(el).innerHTML = items.map(([k, n]) => `<button data-${attr}="${k}">${n}</button>`).join('');
  group('views', Object.entries(VIEWS).map(([k, v]) => [k, v.name]), 'view'); group('speeds', SPEEDS, 'rate'); group('tools', TOOLS, 'tool');

  function press(el, attr, val) { for (const b of $(el).children) b.setAttribute('aria-pressed', b.dataset[attr] === String(val)); }
  function showControls() {
    $('levels').innerHTML = `<button data-l="" aria-pressed="${!level}">Free play</button>` + MISSIONS.map(m => `<button data-l="${m.id}" aria-pressed="${level === m}">${m.title}${done[m.id] ? ` <span aria-label="${done[m.id]} of 3 stars">${'★'.repeat(done[m.id])}</span>` : ''}</button>`).join('');
    press('views', 'view', view); press('speeds', 'rate', rate); press('tools', 'tool', tool);
    const v = VIEWS[view]; $('scale').hidden = view === 'sky';
    if (v.stops) { $('sname').textContent = v.title; $('sbar').style.background = `linear-gradient(90deg,${v.stops})`; const e = v.ends(); $('sends').innerHTML = `<span>${e[0]}</span><span>${e[1]}</span>`; }
    $('tools').hidden = !!level; $('hourwrap').hidden = !!level; $('goal').hidden = $('taskbtns').hidden = !level;
    $('units').textContent = us ? 'Use °C and km/h' : 'Use °F and mph';
    $('ttl').textContent = level ? level.title : origin ? 'Weather from ' + origin : 'Free play'; $('back').hidden = !origin; $('presetwrap').hidden = !!level || !!origin;
    $('brief').textContent = level ? say(level.brief) : origin ? 'The dials below were set from the globe. The landscape stays the same sea, town and mountain; the weather is from there.' : 'Turn a dial, or pick a brush and paint heat, moisture or wind into the sky. Then try a challenge above.';
    $('hint').hidden = !hints; if (level && hints) $('hint').textContent = say(level.hints.slice(0, hints).join(' '));
    $('hintbtn').disabled = level && hints >= level.hints.length; $('hintbtn').textContent = hints ? 'Another hint' : 'Hint';
    $('hintbtn').hidden = level && hints >= level.hints.length;
    cv.style.touchAction = tool === 'probe' ? 'pan-y' : 'none';
    for (const [k, , , , , f, why] of DIALS) {
      const el = $('d-' + k), lock = !!level && level.lock.includes(k);
      el.value = sim.dials[k]; el.disabled = lock; $('v-' + k).textContent = f(sim.dials[k]); $('w-' + k).textContent = lock ? 'Fixed for this challenge.' : why;
    }
  }
  function load(id, dials, hour, from) {
    origin = from || null;
    level = MISSIONS.find(m => m.id === id) || null; const p = PRESETS[preset];
    const start = Object.assign({}, level ? level.start : p[1]), h = hour ?? (level ? level.hour : p[2]);
    if (sim) sim.reset(start, h); else sim = new Sim(start, h);
    if (dials) for (const [k, , a, b] of DIALS) if (Number.isFinite(dials[k])) { sim.dials[k] = clamp(dials[k], a, b); if (!level) sim.live[k] = sim.dials[k]; }
    if (!level) { if (dials) sim.reset(sim.dials, h); for (let n = 0; n < 150; n++) sim.step(); }
    held = hours = hints = seenStrike = 0; won = false; bolt = null; $('win').hidden = true; if (level) tool = 'probe';
    seenStrike = sim.strikes.length; $('preset').value = preset;
    const b = document.querySelector('#levels [aria-pressed=true]'); showControls(); readouts();
    if (b) $('levels').querySelector('[aria-pressed=true]').scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }

  $('levels').addEventListener('click', e => { const b = e.target.closest('button'); if (b) load(b.dataset.l); });
  $('views').addEventListener('click', e => { const b = e.target.closest('button'); if (b) { view = b.dataset.view; showControls(); } });
  $('tools').addEventListener('click', e => { const b = e.target.closest('button'); if (b) { tool = b.dataset.tool; showControls(); } });
  const setRate = r => { if (rate) lastRate = rate; rate = r; showControls(); };
  $('speeds').addEventListener('click', e => { const b = e.target.closest('button'); if (b) setRate(+b.dataset.rate); });
  $('dials').addEventListener('input', e => {
    const k = e.target.id.slice(2), v = +e.target.value;
    if (k === 'hour') { sim.hour = v; $('v-hour').textContent = clockText(v); return; }
    sim.dials[k] = v; $('v-' + k).textContent = DIALS.find(d => d[0] === k)[5](v);
  });
  $('preset').addEventListener('change', e => { preset = +e.target.value; load(''); });
  $('restart').addEventListener('click', () => load(level.id));
  $('hintbtn').addEventListener('click', () => { hints++; showControls(); });
  $('units').addEventListener('click', () => { us = !us; store.set('us', us); showControls(); readouts(); if (window.globeGame) globeGame.units(); });
  $('win').addEventListener('click', e => { const b = e.target.closest('button'); if (!b) return; if (b.dataset.go === 'stay') $('win').hidden = true; else load(b.dataset.go); });

  // Pointer: probe or paint
  let W = 0, H = 0, GY = 0, brush = null; // GY is the y of sea level
  const at = e => { const r = cv.getBoundingClientRect(); return { x: clamp((e.clientX - r.left) / r.width * NX, 0, NX - 0.01), z: clamp((GY - (e.clientY - r.top)) / GY * NZ, 0, NZ - 0.01) }; };
  cv.addEventListener('pointerdown', e => { const p = at(e); probe = p; brush = { ...p, dx: 0, dz: 0, on: tool !== 'probe' }; try { cv.setPointerCapture(e.pointerId); } catch { } readouts(); });
  cv.addEventListener('pointermove', e => { if (!brush) return; const p = at(e); brush.dx = clamp(brush.dx + (p.x - brush.x) * 1.5, -25, 25); brush.dz = clamp(brush.dz + (p.z - brush.z) * 1.5, -20, 20); brush.x = p.x; brush.z = p.z; probe = p; });
  for (const n of ['pointerup', 'pointercancel']) cv.addEventListener(n, () => brush = null);
  cv.addEventListener('keydown', e => {
    const d = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1] }[e.key];
    if (d) { probe = { x: clamp(probe.x + d[0], 0, NX - 1), z: clamp(probe.z + d[1], 0, NZ - 1) }; readouts(); e.preventDefault(); }
    if (e.key === ' ') { setRate(rate ? 0 : lastRate); e.preventDefault(); }
  });

  // ---------- explanations ----------
  function explain(p) {
    const gap = p.T - p.dew, need = gap / 8 * 1000, up = p.w > 0.4, down = p.w < -0.4;
    if (p.rain > 0.3 && p.cloud < 0.05 && p.latent < -0.5) return `Rain is falling through drier air and evaporating. That takes heat out of the air at ${F.diff(-p.latent)} an hour, so it turns cold and heavy and sinks.`;
    if (p.cloud > 0.1 && p.ground) return 'This is fog, or cloud resting on the ground. The air here has cooled to its dew point.';
    if (p.cloud > 0.05 && up) return `Air is rising at ${F.speed(p.w)}. It has cooled to its dew point, so vapor is condensing into cloud and releasing latent heat. ${p.buoyHeat + p.buoyVap + p.buoyLoad > 0 ? 'That keeps it lighter than its surroundings, so it goes on rising.' : 'It is still heavier than its surroundings, so wind, terrain or momentum is forcing it up.'}`;
    if (p.cloud > 0.05) return down ? 'This cloud is sinking. Sinking air warms, so the droplets will evaporate and the cloud will thin.' : 'The air is saturated, so the cloud holds. Nothing is lifting it strongly right now.';
    if (p.rain > 0.1) return p.T < 0 ? 'Snow is falling through here. The air is below freezing.' : 'Rain is falling through here from the cloud above.';
    if (up) return `Air is rising at ${F.speed(p.w)} and cooling as it expands. It would form cloud after climbing about ${F.height(need)} more.`;
    if (down) return 'Air is sinking. Greater pressure lower down squeezes and warms it, so its relative humidity falls and the sky stays clear.';
    if (p.ground && Math.abs(p.u) > 1.5) return `Wind is blowing ${p.u > 0 ? 'in from the sea' : 'out toward the sea'}. ${Math.abs(p.push) < 0.5 ? 'Pressure is almost even here, so momentum is carrying it.' : p.push * p.u > 0 ? 'Pressure is lower ahead, which is speeding it up.' : 'Pressure is higher ahead, which is slowing it down.'}`;
    if (p.ground && p.land && p.surface > p.T + 3) return `The ground is ${F.diff(p.surface - p.T)} warmer than the air and is heating it from below. Warm air will soon break away and rise.`;
    if (p.ground && p.land && p.surface < p.T - 1) return `The ground is colder than the air and is chilling it. ${gap < 1.5 ? 'It is very close to its dew point, so fog may form.' : `It must cool ${F.diff(gap)} more before fog forms.`}`;
    return `The air is fairly still. ${gap < 1.5 ? 'It is almost saturated, so a little cooling would make cloud.' : `It is ${F.diff(gap)} above its dew point, so no cloud forms.`}`;
  }
  function readouts() {
    const p = sim.probe(probe.x, probe.z), i = p.i;
    const place = i < COAST ? 'the sea' : i < 58 ? 'the coast' : i < 84 ? 'the plain' : i < 113 ? 'the mountain' : 'the far valley';
    $('where').textContent = p.ground ? 'Surface at ' + place : F.height(p.z) + ' over ' + place;
    const set = (k, v) => $('r-' + k).textContent = v;
    $('say').textContent = explain(p);
    set('temp', F.temp(p.T)); set('dew', F.temp(p.dew)); set('rh', F.pct(p.rh)); set('press', p.p.toFixed(1) + ' hPa');
    set('slope', Math.abs(p.push) < 0.3 ? 'Almost none' : F.speed(Math.abs(p.push)) + ' per hour ' + (p.push > 0 ? 'inland' : 'seaward'));
    set('wind', F.flow(p.u)); set('vert', Math.abs(p.w) < 0.1 ? 'Level' : (p.w > 0 ? 'Rising ' : 'Sinking ') + (us ? Math.round(Math.abs(p.w) * 196.85).toLocaleString() + ' ft/min' : Math.abs(p.w).toFixed(1) + ' m/s'));
    set('water', p.cloud + p.rain < 0.01 ? 'None' : p.cloud.toFixed(2) + ' + ' + p.rain.toFixed(2) + ' g/kg');
    set('latent', Math.abs(p.latent) < 0.05 ? 'None' : (p.latent > 0 ? '+' : '−') + F.diff(Math.abs(p.latent)) + ' per hour'); set('ground', F.temp(p.surface));
    const b = { heat: p.buoyHeat, vap: p.buoyVap, load: p.buoyLoad }; b.net = b.heat + b.vap + b.load;
    for (const k in b) {
      const w = Math.min(50, Math.sqrt(Math.abs(b[k])) * 14), el = $('p-' + k);
      el.style.cssText = `width:${w}%;${b[k] >= 0 ? 'left:50%' : 'right:50%'};background:var(${b[k] >= 0 ? '--hot' : '--wet'})`;
      $('pv-' + k).textContent = Math.abs(b[k]) < 0.05 ? '0' : (b[k] > 0 ? '+' : '−') + Math.abs(b[k]).toFixed(1);
    }
    $('clock').textContent = clockText(sim.hour);
    if (view === 'press') VIEWS.press.ends().forEach((t, n) => $('sends').children[n].textContent = t);
    if (document.activeElement !== $('d-hour')) $('d-hour').value = sim.hour; $('v-hour').textContent = clockText(sim.hour);
    if (level) {
      const v = level.measure(sim), f = F[level.unit];
      $('gtext').textContent = f(v) + ' of ' + f(level.target); $('gbar').style.width = clamp(v / level.target * 100, 0, 100) + '%';
      $('gheld').textContent = hours.toFixed(1) + ' h elapsed'; const n = level.note && level.note(sim);
      $('gnote').textContent = n ? n.label + ': ' + F[n.unit](n.value) : `3 stars within ${level.par} hours`;
    }
    sounding(i);
  }
  function sounding(i) {
    const s = sim.sounding(i), el = $('snd'), w = el.clientWidth || 320, h = 330, L = 50, B = 26, top = 8;
    const y = z => top + (1 - z / 12000) * (h - B - top), lean = 5.2, lo = -28, hi = 42; // °C of lean per km
    const x = (t, z) => L + (t + lean * z / 1000 - lo) / (hi - lo) * (w - L - 6);
    const path = a => a.map((t, n) => (n ? 'L' : 'M') + clamp(x(t, s.z[n]), L, w).toFixed(1) + ' ' + y(s.z[n]).toFixed(1)).join('');
    let o = '';
    for (const km of [0, 3, 6, 9]) o += `<path d="M${L} ${y(km * 1000)}H${w}" stroke="var(--line)"/><text x="${L - 6}" y="${y(km * 1000) + 4}" text-anchor="end">${us ? Math.round(km * 3.281) + 'k ft' : km + ' km'}</text>`;
    for (const t of (us ? [-6.67, 10, 26.67] : [-10, 10, 30])) o += `<path d="M${x(t, 0)} ${y(0)}L${x(t, 12000)} ${y(12000)}" stroke="var(--line)" stroke-dasharray="2 4"/><text x="${x(t, 0)}" y="${h - 6}" text-anchor="middle">${us ? Math.round(t * 1.8 + 32) + ' °F' : t + ' °C'}</text>`;
    o = `<clipPath id="cl"><rect x="${L}" y="0" width="${w - L}" height="${h - B}"/></clipPath>` + o;
    if (s.lcl) o += `<path d="M${L} ${y(s.lcl)}H${w}" stroke="var(--soft)"/><text x="${L + 6}" y="${y(s.lcl) - 5}">Cloud base if lifted</text>`;
    o += `<g clip-path="url(#cl)" fill="none" stroke-width="3" stroke-linejoin="round"><path d="${path(s.D)}" stroke="var(--wet)"/><path d="${path(s.T)}" stroke="var(--hot)"/><path d="${path(s.P)}" stroke="var(--ink)" stroke-width="2" stroke-dasharray="6 5"/></g>`;
    el.innerHTML = o;
    const c = Math.round(s.cape);
    $('sndsay').textContent = `Storm energy (CAPE) is ${c.toLocaleString()} J/kg: ` + (c < 100 ? 'the air is stable, so nothing tall can grow.' : c < 1000 ? 'enough for showers.' : c < 2500 ? 'enough for thunderstorms.' : 'enough for violent storms.') + (c >= 100 && s.cin > 15 ? ' A warm layer is holding it down for now.' : '');
  }

  // ---------- challenge progress ----------
  function score() {
    if (!level || won) return;
    hours += Sim.DT / 3600;
    held = level.measure(sim) >= level.target ? held + Sim.DT : 0;
    if (!held || held <= level.hold * 3600) return;
    won = true; const st = level.stars(hours), n = MISSIONS[MISSIONS.indexOf(level) + 1];
    done[level.id] = Math.max(done[level.id] || 0, st); store.set('done', done);
    $('win').innerHTML = `<h2>${level.term}: solved in ${hours.toFixed(1)} hours <span aria-label="${st} of 3 stars">${'★'.repeat(st)}${'☆'.repeat(3 - st)}</span></h2><p>${say(level.why)}</p><div class="row"><button class="main" data-go="${n ? n.id : ''}">${n ? 'Next: ' + n.title : 'Free play'}</button><button data-go="stay">Keep watching</button></div>`;
    $('win').hidden = false; showControls();
  }

  // ---------- drawing ----------
  const layer = (w, h) => { const c = document.createElement('canvas'); c.width = w; c.height = h; const x = c.getContext('2d'); return { c, x, d: x.createImageData(w, h) }; };
  const Q = 4, fieldL = layer(NX, NZ), cloudL = layer(NX * Q, NZ * Q), lit = new Float32Array(NX * NZ), dens = new Float32Array(NX * NZ);
  const NS = 256, noise = new Float32Array(NS * NS); // tileable value noise gives clouds their ragged edge
  for (const [cell, amp] of [[32, 0.45], [16, 0.28], [8, 0.17], [4, 0.1]]) {
    const n = NS / cell, r = Array.from({ length: n * n }, Math.random), e = t => t * t * (3 - 2 * t);
    for (let y = 0; y < NS; y++) for (let x = 0; x < NS; x++) {
      const a = x / cell | 0, b = y / cell | 0, u = e(x / cell - a), v = e(y / cell - b), a1 = (a + 1) % n, b1 = (b + 1) % n;
      noise[y * NS + x] += amp * mix(mix(r[b * n + a], r[b * n + a1], u), mix(r[b1 * n + a], r[b1 * n + a1], u), v);
    }
  }
  const hex = h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16));
  for (const v of Object.values(VIEWS)) if (v.stops) {
    v.lut = new Uint8Array(256 * 3); const c = v.stops.map(hex);
    for (let i = 0; i < 256; i++) { const f = i / 255 * (c.length - 1), a = Math.min(f | 0, c.length - 2); for (let j = 0; j < 3; j++) v.lut[i * 3 + j] = mix(c[a][j], c[a + 1][j], f - a); }
  }
  const blend = (a, b, t) => { const x = hex(a), y = hex(b); return `rgb(${x.map((v, i) => Math.round(mix(v, y[i], t)))})`; };
  const X = i => i / NX * W, Y = z => GY * (1 - z / 12000);
  const hAt = i => sim.h[clamp(Math.round(i), 0, NX - 1)];
  const dots = Array.from({ length: 260 }, () => ({ x: Math.random() * NX, z: Math.random() * NZ, a: Math.random() * 80 }));
  const drops = Array.from({ length: 1100 }, () => [Math.random(), Math.random(), Math.random()]);
  const stars = Array.from({ length: 70 }, () => [Math.random(), Math.random() * 0.6, Math.random() * 1.2 + 0.4]);
  let drift = 0, spin = 0;

  const size = new ResizeObserver(() => {
    const r = cv.getBoundingClientRect(), d = Math.min(2, devicePixelRatio || 1); W = r.width; H = r.height; GY = H - Math.max(30, H * 0.075);
    cv.width = Math.round(W * d); cv.height = Math.round(H * d); g.setTransform(d, 0, 0, d, 0, 0); if (sim) { draw(0); readouts(); }
  });

  function land(day) {
    // Far hills, then sea, then the ground profile
    g.fillStyle = blend('#26384c', '#86b3c4', day); g.beginPath(); g.moveTo(0, GY);
    for (let x = 0; x <= W; x += 8) { const f = x / W; g.lineTo(x, GY - H * (0.035 + 0.05 * Math.max(0, Math.sin(f * 9 + 1)) * (f > 0.3 ? 1 : 0.35) + 0.02 * Math.sin(f * 23))); }
    g.lineTo(W, GY); g.fill();
    let w = g.createLinearGradient(0, GY, 0, H); w.addColorStop(0, blend('#1c4a66', '#2f93b4', day)); w.addColorStop(1, blend('#0d2b41', '#135a80', day));
    g.fillStyle = w; g.fillRect(0, GY - 1, X(COAST) + 3, H - GY + 1);
    const wind = Math.abs(sim.probe(25, 0).u); g.strokeStyle = 'rgba(255,255,255,.4)'; g.lineWidth = 1.2;
    for (let n = 0; n < 16; n++) { const x = ((n * 0.0631 + drift * 0.002) % 1 + 1) % 1 * X(COAST - 1), y = GY + 5 + (n * 7 % 5) * (H - GY) / 7; g.beginPath(); g.moveTo(x, y); g.quadraticCurveTo(x + 5, y - 1 - Math.min(4, wind * 0.4), x + 10, y); g.stroke(); }
    const outline = off => { g.beginPath(); g.moveTo(X(COAST) - 2, H); g.lineTo(X(COAST) - 2, GY + 3); for (let i = COAST; i <= NX; i++) g.lineTo(X(i), Y(Sim.terrainAt(Math.min(i, NX - 0.01))) + off); g.lineTo(W + 2, H); g.closePath(); };
    const soil = g.createLinearGradient(0, Y(2300), 0, H); soil.addColorStop(0, blend('#3c4650', '#8d9291', day)); soil.addColorStop(0.45, blend('#2c4039', '#62865a', day)); soil.addColorStop(0.8, blend('#22392c', '#569246', day)); soil.addColorStop(1, blend('#1a2c22', '#3d6d36', day));
    outline(0); g.fillStyle = soil; g.fill(); g.save(); g.clip();
    g.fillStyle = 'rgba(15,30,45,.22)'; g.beginPath(); g.moveTo(X(104), Y(2300)); g.lineTo(X(101), Y(1300)); g.lineTo(X(106), Y(900)); g.lineTo(X(102), H); g.lineTo(W, H); g.lineTo(X(117), Y(560)); g.closePath(); g.fill(); // shaded side
    const dry = g.createLinearGradient(X(110), 0, X(120), 0); dry.addColorStop(0, 'rgba(205,172,98,0)'); dry.addColorStop(1, `rgba(205,172,98,${mix(0.25, 0.7, day)})`); g.fillStyle = dry; g.fillRect(X(110), 0, W, H);
    // Fields on the plain
    for (const [a, b, c] of [[76, 80, '#d9bd4e'], [80, 83, '#7fb04c'], [84, 87, '#c7a83f']]) { g.globalAlpha = mix(0.3, 0.9, day); g.fillStyle = c; g.beginPath(); g.moveTo(X(a), Y(110) + 5); g.lineTo(X(b), Y(110) + 5); g.lineTo(X(b + 1.5), H); g.lineTo(X(a + 1), H); g.fill(); } g.globalAlpha = 1;
    // Snow lies where the model has put it
    for (let i = COAST; i < NX; i++) if (sim.snow[i] > 0.05) { const t = Math.min(16, 3 + sim.snow[i] * 1.6) * H / 480; g.strokeStyle = blend('#9fb2cc', '#ffffff', day); g.lineWidth = t * 2; g.beginPath(); g.moveTo(X(i) - 1, Y(Sim.terrainAt(i))); g.lineTo(X(i + 1) + 1, Y(Sim.terrainAt(Math.min(i + 1, NX - 0.01)))); g.stroke(); }
    g.restore(); sprites(day);
  }
  function sprites(day) {
    const s = clamp(H / 460, 0.7, 1.15) * clamp(W / 800, 0.62, 1.1), put = (i, f) => { g.save(); g.translate(X(i), Y(hAt(i)) + 2); g.scale(s, s); f(); g.restore(); };
    const box = (c, x, y, w, h) => { g.fillStyle = c; g.fillRect(x, y, w, h); }, tri = (c, ...p) => { g.fillStyle = c; g.beginPath(); g.moveTo(p[0], p[1]); for (let n = 2; n < p.length; n += 2) g.lineTo(p[n], p[n + 1]); g.fill(); };
    const night = day < 0.35, glow = night ? '#ffe08a' : '#4b6b7d', u = sim.probe(COAST + 1, 0).u;
    for (const [i, z] of [[58, 1], [60, .8], [62, 1.1], [86, 1], [88, 1.2], [89.5, .9], [91, 1.1], [92.6, .8]]) put(i, () => { box('#5c452f', -1, -7 * z, 2, 8 * z); tri(blend('#17362a', '#2f7040', day), -7 * z, -5 * z, 0, -24 * z, 7 * z, -5 * z); tri(blend('#122c22', '#235a34', day), 0, -5 * z, 0, -24 * z, 7 * z, -5 * z); });
    put(COAST + 1.6, () => { // lighthouse with a flag that follows the model wind
      tri(blend('#7d8790', '#fff8ec', day), -7, 0, -4.5, -40, 4.5, -40, 7, 0); tri('#cf3a24', -6.2, -12, -5.4, -25, 5.4, -25, 6.2, -12); tri('rgba(20,35,50,.2)', 1, 0, 1, -40, 4.5, -40, 7, 0);
      box('#26343d', -6, -42, 12, 2); box(night ? '#fff0a8' : '#9cc8dc', -3.5, -50, 7, 8); tri('#cf3a24', -6, -50, 0, -57, 6, -50);
      if (night) { g.fillStyle = 'rgba(255,240,168,.16)'; g.beginPath(); g.moveTo(0, -46); g.lineTo(-190, -78); g.lineTo(-190, -22); g.fill(); }
      box('#26343d', -0.6, -72, 1.2, 15); const f = clamp(u / 6, -1, 1), e = 15 * f, dr = 9 * (1 - Math.abs(f)); tri('#ffd21f', 0, -72, e || 1, -70 + dr, e || 1, -65 + dr, 0, -64);
    });
    const houses = [[TOWN - 6, 15, 12, '#e9d8bd', '#a1452f'], [TOWN - 3.6, 13, 17, '#d98f6b', '#5a3b36'], [TOWN - 1.4, 11, 26, '#f1e6cf', '#4d6b7a'], [TOWN + 0.8, 16, 13, '#c9d3cc', '#a1452f'], [TOWN + 3, 12, 16, '#e3b95c', '#5a3b36']];
    for (const [i, w, h, wall, roof] of houses) put(i, () => {
      box(blend('#4a525a', wall, day), -w / 2, -h, w, h); box('rgba(20,35,50,.18)', w * 0.15, -h, w * 0.35, h); tri(blend('#2b2f36', roof, day), -w / 2 - 2, -h, 0, -h - 9, w / 2 + 2, -h);
      for (let y = -h + 4; y < -4; y += 8) { box(glow, -w / 2 + 2.5, y, 3, 4); box(glow, w / 2 - 5.5, y, 3, 4); }
    });
    for (const i of [80, 83]) put(i, () => { // turbines spin with the local wind
      tri(blend('#7d8790', '#f4f6f3', day), -1.6, 0, -0.8, -44, 0.8, -44, 1.6, 0); g.translate(0, -44); g.rotate(spin + i); g.fillStyle = blend('#97a1a9', '#ffffff', day); for (let n = 0; n < 3; n++) { g.rotate(Math.PI * 2 / 3); g.beginPath(); g.moveTo(0, 0); g.lineTo(2.4, -6); g.lineTo(0, -21); g.lineTo(-1, -5); g.fill(); }
    });
    g.save(); g.translate(X(30), GY + 5 + Math.sin(drift * 0.3) * 1.2); g.scale(s, s); g.rotate(clamp(sim.probe(30, 0).u * 0.02, -0.2, 0.2)); // boat
    tri('#8e2f22', -15, -5, 15, -5, 10, 3, -10, 3); box('#3b2b22', -0.8, -34, 1.6, 30); tri(blend('#8b949c', '#fffaf0', day), 1.5, -33, 14, -8, 1.5, -8); tri(blend('#7b848c', '#ffd21f', day), -1.5, -29, -11, -8, -1.5, -8); g.restore();
  }

  function paintClouds(day) {
    const s = sim; let any = false;
    for (let i = 0; i < NX; i++) { let sum = 0; for (let k = NZ - 1; k >= 0; k--) { const c = k * NX + i, q = s.fluid[c] ? s.qc[c] * 1000 + (s.T[c] < 262 ? s.qr[c] * 500 : 0) : 0; dens[c] = q; if (q > 0.02) any = true; lit[c] = 1 / (1 + sum * 0.16); sum += q; } }
    for (let i = COAST; i < NX; i++) { const k = s.kb[i]; { const c = k * NX + i; dens[c] = Math.min(dens[c] * 4, Math.max(dens[c], 0.6)); if (k) dens[c - NX] = dens[c], lit[c - NX] = lit[c]; } } // thin fog is seen edge-on, so it looks thick
    if (!any) return;
    const d = cloudL.d.data, WQ = NX * Q, HQ = NZ * Q, b0 = mix(150, 255, day), blue = (1 - day) * 34, warm = clamp(1 - Math.abs(s.sunHeight() - 0.12) * 5, 0, 1) * 40 * clamp(s.sunHeight() * 12, 0, 1), off = drift * 0.6;
    for (let y = 0, o = 0; y < HQ; y++) {
      const zf = clamp((HQ - 1 - y + 0.5) / Q - 0.5, 0, NZ - 1.001), k = zf | 0, v = zf - k;
      for (let x = 0; x < WQ; x++, o += 4) {
        const xf = clamp((x + 0.5) / Q - 0.5, 0, NX - 1.001), i = xf | 0, u = xf - i, c = k * NX + i;
        const a = dens[c], b = dens[c + 1], e = dens[c + NX], f = dens[c + NX + 1];
        if (a + b + e + f < 0.03) { d[o + 3] = 0; continue; }
        const q = mix(mix(a, b, u), mix(e, f, u), v), n = noise[((y * 2) & 255) * NS + (((x * 1.4 - off) | 0) & 255)];
        const t = clamp((q * (0.3 + 1.6 * n) - 0.05) / 0.4, 0, 1), l = mix(mix(lit[c], lit[c + 1], u), mix(lit[c + NX], lit[c + NX + 1], u), v);
        const br = b0 * clamp(0.3 + 0.72 * l + (n - 0.5) * 0.24, 0.2, 1);
        d[o] = Math.min(255, br + warm * l); d[o + 1] = br + warm * 0.2 * l; d[o + 2] = Math.min(255, br * 1.02 + 6 * (1 - l) + blue); d[o + 3] = 250 * t * t * (3 - 2 * t);
      }
    }
    cloudL.x.putImageData(cloudL.d, 0, 0); g.imageSmoothingEnabled = true; g.imageSmoothingQuality = 'high'; g.drawImage(cloudL.c, 0, 0, W, GY);
  }
  function paintField(v) {
    const d = fieldL.d.data; if (view === 'lift') for (let k = 0; k < NZ; k++) { let m = 0, n = 0; for (let i = 0, c = k * NX; i < NX; i++, c++) if (sim.fluid[c]) { m += sim.th[c]; n++; } m /= n; for (let i = 0, c = k * NX; i < NX; i++, c++) lift[c] = 981 * ((sim.th[c] - m) / m + 0.61 * (sim.qv[c] - sim.bgQ[k]) - sim.qc[c] - sim.qr[c]); }
    const val = c => v.get(sim, c);
    if (view === 'press') { // fit the color range to the weather, easing so it does not flicker
      let m = 0; for (let c = 0; c < NX * NZ; c++) m = Math.max(m, Math.abs(val(c)));
      v.hi = mix(v.hi, clamp(m * 0.8, 0.2, 4), 0.08); v.lo = -v.hi; v.line = v.hi / 5;
    }
    for (let k = 0, c = 0; k < NZ; k++) for (let i = 0; i < NX; i++, c++) {
      const o = ((NZ - 1 - k) * NX + i) * 4, src = sim.fluid[c] ? c : sim.kb[i] * NX + i, j = clamp((val(src) - v.lo) / (v.hi - v.lo), 0, 1) * 255 | 0;
      d[o] = v.lut[j * 3]; d[o + 1] = v.lut[j * 3 + 1]; d[o + 2] = v.lut[j * 3 + 2]; d[o + 3] = 255;
    }
    fieldL.x.putImageData(fieldL.d, 0, 0); g.imageSmoothingEnabled = true; g.drawImage(fieldL.c, 0, 0, W, GY);
    if (!v.line) return;
    const segs = {}; // marching squares, one path per weight
    for (let k = 0; k < NZ - 1; k++) for (let i = 0; i < NX - 1; i++) {
      const c = k * NX + i; if (!sim.fluid[c] || !sim.fluid[c + 1]) continue;
      const a = [val(c), val(c + 1), val(c + NX + 1), val(c + NX)], lo = Math.min(...a), hi = Math.max(...a);
      const h0 = v.half || 0;
      for (let n = Math.ceil(lo / v.line - h0); (n + h0) * v.line <= hi; n++) {
        const L = (n + h0) * v.line, p = []; for (let e = 0; e < 4; e++) { const f = a[e], h = a[(e + 1) % 4]; if ((f < L) !== (h < L)) { const t = (L - f) / (h - f); p.push([[t, 0], [1, t], [1 - t, 1], [0, 1 - t]][e]); } }
        const path = segs[n === 0 && !h0 ? 'z' : 'o'] ||= new Path2D(); for (let q = 0; q + 1 < p.length; q += 2) { path.moveTo(X(i + 0.5 + p[q][0]), GY * (1 - (k + 0.5 + p[q][1]) / NZ)); path.lineTo(X(i + 0.5 + p[q + 1][0]), GY * (1 - (k + 0.5 + p[q + 1][1]) / NZ)); }
      }
    }
    g.strokeStyle = 'rgba(23,35,43,.45)'; g.lineWidth = 1; if (segs.o) g.stroke(segs.o); if (segs.z) { g.strokeStyle = '#17232b'; g.lineWidth = view === 'temp' ? 2.5 : 1; g.stroke(segs.z); }
  }
  function fieldMarks() { // drawn over the landscape so hills cannot hide them
    const val = c => VIEWS[view].get(sim, c);
    if (view === 'temp') { let k = sim.kb[16]; while (k < NZ - 1 && sim.T[k * NX + 16] > 273.15) k++; if (k > 1) tag('Freezing level', X(16), GY * (1 - k / NZ) - 8, 'left'); }
    if (view === 'press') { let hi = [-9, 0], lo = [9, 0]; for (let k = 0; k < NZ - 4; k++) for (let i = 8; i < NX - 8; i++) { const c = k * NX + i; if (!sim.fluid[c]) continue; const p = val(c); if (p > hi[0]) hi = [p, c]; if (p < lo[0]) lo = [p, c]; } for (const [p, t] of [[hi, 'H'], [lo, 'L']]) { const x = X(p[1] % NX + 0.5), y = GY * (1 - ((p[1] / NX | 0) + 0.5) / NZ); g.font = '700 34px "Barlow Semi Condensed",sans-serif'; g.textAlign = 'center'; g.lineWidth = 5; g.strokeStyle = '#fffdf3'; g.strokeText(t, x, y + 11); g.fillStyle = t === 'H' ? '#164f9c' : '#a52719'; g.fillText(t, x, y + 11); } }
  }
  function tag(t, x, y, al) { g.font = '600 14px Barlow,sans-serif'; g.textAlign = al || 'center'; g.lineJoin = 'round'; g.lineWidth = 4; g.strokeStyle = 'rgba(23,35,43,.75)'; g.strokeText(t, x, y); g.fillStyle = '#fff'; g.fillText(t, x, y); }

  function precipitation(dt) {
    const rain = new Path2D(), snow = new Path2D();
    drops.forEach((d, n) => {
      const i = d[0] * NX | 0, k = clamp(d[1] * NZ | 0, 0, NZ - 1), c = k * NX + i, q = sim.fluid[c] ? sim.qr[c] * 1000 : 0, cold = sim.T[c] < 273.4;
      d[1] -= dt * (cold ? 0.12 : 0.75) * (0.8 + d[2] * 0.4); d[0] += dt * sim.u[c] * (cold ? 0.004 : 0.003);
      if (d[1] < 0 || !sim.fluid[c]) { d[1] = Math.random(); d[0] = Math.random(); return; } d[0] = (d[0] % 1 + 1) % 1;
      if (q < 0.03 || d[2] > 0.15 + q * 0.7) { if (Math.random() < 0.15) { d[0] = Math.random(); d[1] = Math.random(); } return; }
      const x = d[0] * W, y = GY * (1 - d[1]);
      if (cold) { snow.moveTo(x + 1.6, y); snow.arc(x, y, 1 + d[2], 0, 7); } else { const l = 9 + 6 * d[2]; rain.moveTo(x, y); rain.lineTo(x - sim.u[c] * 0.35, y - l); }
    });
    g.strokeStyle = view === 'sky' ? 'rgba(205,228,245,.8)' : 'rgba(23,35,43,.6)'; g.lineWidth = 1.3; g.stroke(rain); g.fillStyle = 'rgba(255,255,255,.95)'; g.fill(snow);
  }
  function streaks(dt, strong) {
    g.strokeStyle = strong ? 'rgba(255,255,255,.9)' : 'rgba(255,255,255,.3)'; g.lineWidth = strong ? 1.8 : 1.2; g.beginPath();
    dots.forEach((d, n) => {
      const c = (d.z | 0) * NX + (d.x | 0), u = sim.u[c] || 0, w = sim.w[c] || 0;
      d.x += u * dt * 0.5; d.z += w * dt * 1; d.a += dt * 25;
      if (d.a > 100 || d.x < 0 || d.x >= NX || d.z < 0 || d.z >= NZ || !sim.fluid[(d.z | 0) * NX + (d.x | 0)]) { d.x = Math.random() * NX; d.z = Math.random() * NZ; d.a = Math.random() * 50; return; }
      if (!strong && n % 3) return;
      const x = X(d.x), y = GY * (1 - d.z / NZ), m = strong ? 1.7 : 1.3; g.moveTo(x, y); g.lineTo(x - u * m, y + w * m * GY / NZ * NX / W);
    });
    g.stroke();
  }
  function strike(now) {
    if (sim.strikes.length > seenStrike) { const s = sim.strikes[sim.strikes.length - 1]; seenStrike = sim.strikes.length; const pts = []; let x = s.i + 0.5, z = s.k; const e = sim.h[s.i] / 250; while (z > e) { pts.push([x, z]); z -= 1 + Math.random() * 1.6; x += (Math.random() - 0.5) * 2.6; } pts.push([x, e]); bolt = { pts, t: now }; if (!calm && now - lastFlash > 2.5) { flash = 0.22; lastFlash = now; } }
    if (sim.strikes.length < seenStrike) seenStrike = sim.strikes.length;
    if (bolt && now - bolt.t < 0.45) { g.beginPath(); bolt.pts.forEach(([x, z], n) => g[n ? 'lineTo' : 'moveTo'](X(x), GY * (1 - z / NZ))); g.lineJoin = 'round'; g.strokeStyle = 'rgba(255,244,180,.45)'; g.lineWidth = 8; g.stroke(); g.strokeStyle = '#fffbe0'; g.lineWidth = 2.4; g.stroke(); }
    if (flash > 0.01) { g.fillStyle = `rgba(255,255,240,${flash})`; g.fillRect(0, 0, W, H); flash *= 0.88; }
  }

  function draw(dt, now = 0) {
    if (!W) return;
    const el = Math.sin((sim.hour - 6) / 12 * Math.PI), day = clamp(el * 3 + 0.35, 0, 1), dusk = clamp(1 - Math.abs(el) * 3.2, 0, 1);
    drift += dt * clamp(sim.live.wind + 1.5, -12, 12); spin += dt * sim.probe(81, sim.kb[81]).u * 0.5;
    const sky = g.createLinearGradient(0, 0, 0, GY); sky.addColorStop(0, blend('#0b1836', '#2d7fc0', day)); sky.addColorStop(0.6, blend('#1d3355', '#7fc0e2', day)); sky.addColorStop(1, dusk > 0 ? blend(day > 0.5 ? '#d6ecf0' : '#38506f', '#f5a06a', dusk * 0.85) : day > 0.5 ? '#d6ecf0' : '#38506f');
    g.globalAlpha = 1; g.fillStyle = sky; g.fillRect(0, 0, W, H);
    if (day < 0.6) { g.fillStyle = `rgba(255,255,255,${0.8 * (0.6 - day)})`; for (const [a, b, r] of stars) g.fillRect(a * W, b * GY, r * 1.5, r * 1.5); }
    const a = ((sim.hour - 6 + 24) % 12) / 12 * Math.PI, sx = W * (0.5 - 0.44 * Math.cos(a)), sy = GY * (1.02 - 0.86 * Math.sin(a)), R = clamp(H * 0.05, 15, 26);
    if (el >= 0) { const s = mix(0.45, 1, sim.live.sun / 100), gl = g.createRadialGradient(sx, sy, R * 0.5, sx, sy, R * 5); gl.addColorStop(0, `rgba(255,244,190,${0.75 * s})`); gl.addColorStop(1, 'rgba(255,244,190,0)'); g.fillStyle = gl; g.fillRect(sx - R * 5, sy - R * 5, R * 10, R * 10); g.fillStyle = blend('#ff9a4d', '#fff3b8', clamp(el * 2, 0, 1)); g.beginPath(); g.arc(sx, sy, R, 0, 7); g.fill(); }
    else { g.fillStyle = '#e9edf2'; g.beginPath(); g.arc(sx, sy, R * 0.8, 0, 7); g.fill(); g.fillStyle = 'rgba(120,135,160,.35)'; for (const [x, y, r] of [[-5, -4, 4], [5, 3, 3], [-2, 7, 2.5]]) { g.beginPath(); g.arc(sx + x, sy + y, r, 0, 7); g.fill(); } }
    if (view !== 'sky') paintField(VIEWS[view]);
    land(day);
    if (view === 'sky') paintClouds(day); else if (view !== 'wind') { g.globalAlpha = 0.45; paintClouds(1); g.globalAlpha = 1; }
    if (view !== 'sky') fieldMarks(); precipitation(dt); if (!calm) streaks(dt, view === 'wind'); strike(now);
    for (const km of [3, 6, 9]) { const y = Y(km * 1000); g.fillStyle = 'rgba(255,255,255,.55)'; g.fillRect(0, y, 8, 1.5); if (km < 9 || H > 380) tag(us ? Math.round(km * 3.281) + ',000 ft' : km + ' km', 12, y + 5, 'left'); }
    for (const [n, i] of [['Sea', 14], ['Town', TOWN], ['Mountain', 103], [W < 600 ? 'Valley' : 'Far valley', 131]]) tag(n, X(i), H - 9);
    const p = sim.probe(probe.x, probe.z), px = X(p.i + 0.5), py = GY * (1 - (p.k + 0.5) / NZ);
    if (brush && brush.on) { g.strokeStyle = '#fff'; g.lineWidth = 2; g.beginPath(); g.ellipse(px, py, W / 24, GY / 12 / 1.1, 0, 0, 7); g.stroke(); }
    g.strokeStyle = '#17232b'; g.lineWidth = 6; g.beginPath(); g.arc(px, py, 10, 0, 7); g.stroke(); g.strokeStyle = '#ffd21f'; g.lineWidth = 3; g.stroke(); g.fillStyle = '#ffd21f'; g.beginPath(); g.arc(px, py, 2.5, 0, 7); g.fill();
    const label = F.temp(p.T), right = px > W - 90; tag(label, px + (right ? -17 : 17), py + 5, right ? 'right' : 'left');
  }

  // ---------- loop ----------
  let last = 0, owed = 0, shown = 0;
  function frame(ms) {
    const dt = Math.min(0.1, (ms - last) / 1000 || 0); last = ms;
    if (!active) { requestAnimationFrame(frame); return; }
    if (brush && brush.on) { sim.paint(brush.x, brush.z, tool, dt, 2.6, brush.dx * 6, brush.dz * 6); if (!rate) sim.diagnose(); brush.dx *= 0.9; brush.dz *= 0.9; }
    owed = Math.min(owed + dt * rate, 12); const t0 = performance.now();
    while (owed >= 1 && performance.now() - t0 < 13) { sim.step(); score(); owed--; }
    draw(rate ? dt * (rate < 60 ? 0.5 : 1) : 0, ms / 1000);
    if (ms - shown > 250) { shown = ms; readouts(); }
    requestAnimationFrame(frame);
  }
  function start(s) {
    s = s && typeof s === 'object' ? s : {}; window.globeSaved = s.globe; if (window.globeGame) globeGame.restore(s.globe);
    if (VIEWS[s.view]) view = s.view; if (SPEEDS.some(r => r[0] === s.rate)) rate = s.rate; if (PRESETS[s.preset]) preset = s.preset;
    if (s.probe && Number.isFinite(s.probe.x) && Number.isFinite(s.probe.z)) probe = s.probe;
    load(s.level || '', s.dials, s.hour); size.observe(cv); requestAnimationFrame(frame);
  }
  const hot = window.claude && window.claude.hot;
  if (hot && hot.snapshot) hot.snapshot(() => ({ globe: window.globeGame ? globeGame.state() : null, view, rate, preset, probe, level: level ? level.id : '', dials: { ...sim.dials }, hour: level ? undefined : sim.hour }));
  if (hot && hot.ready) hot.ready(start); else start((hot && hot.data) || {});
  window.weatherGame = { get sim() { return sim; }, load, get won() { return won; }, F, say, clockText, store, get us() { return us; }, show(on) { active = on; } }; // handy in the console and in tests
}
