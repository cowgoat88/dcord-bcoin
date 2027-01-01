/* The Region view: one stretch of the Earth from above, with its real terrain. Physics is in region-sim.js, run in a background worker
   when possible; live starts come through gfs.js; shared controls are in ui.js. */
{
  'use strict';
  const { F, clamp, mix, say } = UI, still = matchMedia('(prefers-reduced-motion: reduce)').matches, FOLDER = 'regions/', ID = 'california';

  // ---------- content ----------
  const BASE = { sun: 100, co2: 0, sea: 0, moist: 100, mount: 1 };
  const DIALS = [
    ['sea', 'Sea temperature', -5, 8, 0.5, v => v ? (v > 0 ? '+' : '−') + F.diff(Math.abs(v)) : 'Normal', 'Warm water adds vapor and weakens the cool layer over the sea.'],
    ['moist', 'Incoming water vapor', 50, 130, 5, F.pct, 'How much vapor arrives from outside, against the real amount.'],
    ['sun', 'Sunlight', 0, 120, 5, F.pct, 'Heats the valleys and deserts by day.'],
    ['co2', 'Greenhouse gas', -2, 3, 0.5, v => { const x = 2 ** v; return (x < 1 ? x.toFixed(2).replace(/0$/, '') : +x.toFixed(1)) + '× normal'; }, 'Slows cooling at night. A few days is too short for its larger effects.'],
    ['mount', 'Mountains', 0, 1.5, 0.1, v => v < 0.05 ? 'Flattened' : v.toFixed(1) + '× height', 'Changing this starts the run again.']
  ];
  const EVENTS = [['2022-12', "New Year's Eve storm, 2022"], ['2023-01', 'Bomb cyclone, January 2023'], ['2021-01', 'Big Sur storm, January 2021'], ['2019-02', 'Russian River flood, 2019'], ['2017-02', 'Oroville storms, 2017'], ['2017-12', 'Santa Ana winds, 2017'], ['2020-09', 'Record heat, September 2020'], ['2020-07', 'Summer sea cloud, July 2020']];
  const PRESETS = [...EVENTS.map(([id, n]) => [n, id]), ['The globe, as it is now', 'globe'], ['Live, from the National Weather Service', 'live']];
  const SPEEDS = [[0, 'Pause'], [0.25, 'Slow'], [1, 'Normal'], [6, 'Fast']];
  const N = UI.NWS;
  // Backgrounds, one at a time. Colors and limits are the National Weather Service's
  const VIEWS = {
    sky: { name: 'Satellite', clouds: 1 }, map: { name: 'Plain map' },
    temp: { name: 'Temperature', f: 't2', band: N.temp, title: () => 'Air temperature' + (stations.length ? now === 'live' ? '. Dots: measured' : ". Dots: day's measured high" : ''), range: [13, 38], marks: [13, 19, 25, 31, 37], label: v => F.temp(v).replace(/\.\d/, '') },
    wind: { name: 'Wind speed', wind: 1, band: N.wind, title: 'Wind near the ground', range: [0, 13], marks: [0, 4, 8, 12], label: v => F.speed(v) },
    rh: { name: 'Humidity', f: 'rh', band: N.rh, title: 'Relative humidity', marks: [0, 4, 8, 11, 14], label: v => F.pct(v) },
    total: { name: 'Rain total', f: 'rain', band: N.rain, from: 1, title: () => 'Rain and snow so far' + (stations.length && now !== 'live' ? '. Dots: measured, full days' : ''), range: [1, 14], marks: [1, 5, 8, 11, 14], label: v => UI.us ? +(v / 25.4).toFixed(2) + '"' : v < 1 ? v.toFixed(1) : v.toFixed(0) + ' mm' }
  };
  const OVERS = {
    rain: { name: 'Rain and snow', on: 1, band: N.radar, title: () => `Rain now, dBZ. 30 is ${F.rain(N.radar.at[5])} an hour`, marks: [0, 3, 6, 9, 12, 15], label: (v, i) => 5 + i * 5 },
    press: { name: 'Pressure', on: 1 }, clouds: { name: 'Clouds', on: 1 }, wind: { name: 'Wind', on: 1 }
  };
  const READS = [
    ['temp', 'Temperature', 'Two meters above the ground, averaged over about 15 km. Valleys and peaks inside that area differ.'],
    ['rh', 'Humidity', 'Relative humidity, then the dew point: the temperature at which this air would start to form fog or dew.'],
    ['wind', 'Wind', 'Ten meters above the ground. Mountains block, bend and squeeze it.'],
    ['slp', 'Pressure', 'Corrected to sea level, so high ground and coast can be compared.'],
    ['rate', 'Rain now', 'Rain or snow reaching the ground, per hour.'],
    ['total', 'Rain so far', 'Everything that has fallen here since the run began.'],
    ['snow', 'Snow on the ground', 'Given as the water it holds. Fresh snow is about ten times deeper than that.'],
    ['cloud', 'Low and high cloud', 'Low cloud is below about 2.5 km (8,000 ft). Sea fog and drizzle come from it.'],
    ['pbl', 'Stirred layer', 'How deep the air is mixed from the ground up. Shallow over cool sea, deep over hot desert.'],
    ['height', 'Ground height', 'The average over 15 km that the model uses.']
  ];

  // ---------- state ----------
  let R = null, o = null, active = false, dials = { ...BASE }, tag = 0, post = null, spot = { lat: 37.77, lon: -122.42 }, picked = null, zoom = 1, cx = 0.5, cy = 0.5, W = 0, H = 0, stations = [], marks = {}, fresh = false, now = '', job = null, status = null, ready = null, lastLoad = null;
  const model = d => ({ ...d, co2: 2 ** d.co2 });
  const script = src => new Promise((ok, no) => { const s = document.createElement('script'); s.src = src; s.onload = () => { s.remove(); ok(); }; s.onerror = () => { s.remove(); no(Error('the file ' + src + ' could not be loaded')); }; document.head.append(s); });

  const ui = UI.scene('a-', {
    name: 'region', root: 'area', noun: 'hours', doneKey: 'adone', menuTitle: 'Region', dialTitle: 'Change the setting', rate: still ? 0 : 1, preset: 0,
    dials: DIALS, presets: PRESETS, views: VIEWS, overs: OVERS, speeds: SPEEDS, tools: [['probe', 'Probe']], missions: [],
    canvas: '<canvas id="a-cv" tabindex="0" role="img" aria-label="Map of the region and its weather. Drag to move it, plus and minus zoom, arrow keys move the chosen place, space pauses."></canvas>',
    extras: '<div id="a-zoom"><button id="a-in" aria-label="Zoom in">+</button><button id="a-out" aria-label="Zoom out">−</button></div><div class="note" id="a-note" role="status" hidden></div>',
    side: `<section class="pane" data-pane="place"><h2 id="a-where">Click the map</h2><p id="a-say"></p><p id="a-station" hidden></p><button class="main" id="a-open">Open local weather here</button><div>${READS.map(([k, n, t]) => `<details><summary><span>${n}</span><b id="a-r-${k}"></b></summary><p>${t}</p></details>`).join('')}</div></section>
<section class="pane" data-pane="charts" id="a-scorepane"><h3>Against real stations</h3><svg id="a-scatter" role="img" aria-label="Simulated against measured values at weather stations"></svg><small id="a-scoresay"></small></section>
<section class="pane" data-pane="charts"><h3>Air above this place</h3><svg id="a-snd" role="img" aria-label="Temperature and dew point against height"></svg><small>Red is temperature, blue is dew point. Where they meet there is cloud. Where red leans right with height, a warm lid keeps the air below from rising.</small></section>
<section class="pane" data-pane="charts"><h3>About this model</h3><small>It solves airflow, heat, vapor, cloud and rain in blocks about 15 km (9 mi) wide, 12 layers deep, over real terrain. Weather from outside enters at the edges of the map. Single canyons, towns, thunderstorms and thin fog banks are smaller than a block. This is a simulation, not a forecast or a warning. For those, use <a href="https://www.weather.gov" target="_blank" rel="noopener">weather.gov</a>.</small><small id="a-credit"></small></section>`,
    values: () => dials, normal: () => BASE,
    dial(k, v) { dials[k] = v; if (k === 'mount') { clearTimeout(ui.later); ui.later = setTimeout(() => again(), 350); } else if (post) post({ cmd: 'set', k, v: k === 'co2' ? 2 ** v : v }); },
    intro: () => { const k = PRESETS[ui.preset][1], e = R && R.events.find(x => x.id === k); return e ? { title: e.name, brief: say(e.about) + ' The storm or calm is real; what happens inside the map is simulated.' } : k === 'globe' ? { title: 'California, from the globe', brief: 'The planet you set up carries on around the map and feeds its weather in at the edges. Its blocks are coarse, so storms arrive smooth.' } : k === 'live' ? { title: 'Live start', brief: 'Starts from the newest run of the National Weather Service global model. A simulation, not a forecast. It tends to make too little rain in ordinary storms.' } : { title: 'Region', brief: 'Loading.' }; },
    changed(what) { if (what === 'rate' && post) post({ cmd: 'rate', v: active ? ui.rate : 0 }); fresh = true; readouts(); },
    load: () => open(PRESETS[ui.preset][1]), units() { ui.render(); fresh = true; readouts(); },
    show(on) { active = on; if (on) begin(); if (post) post({ cmd: 'rate', v: on ? ui.rate : 0 }); },
    state: () => ({ view: ui.view, preset: PRESETS[ui.preset][1], rate: ui.rate, spot, dials: { ...dials } }),
    restore(s) { if (VIEWS[s.view]) ui.view = s.view; const n = PRESETS.findIndex(p => p[1] === s.preset); if (n >= 0 && n < EVENTS.length) ui.preset = n; if (SPEEDS.some(r => r[0] === s.rate)) ui.rate = s.rate; for (const [k, , a, b] of DIALS) if (s.dials && Number.isFinite(s.dials[k])) dials[k] = clamp(s.dials[k], a, b); if (s.spot && Number.isFinite(s.spot.lat) && Number.isFinite(s.spot.lon)) spot = s.spot; ui.render(); }
  });
  const { $ } = ui, cv = $('cv'), g = cv.getContext('2d'); $('clock').textContent = 'Loading';

  // ---------- starting ----------
  function note(html) { $('note').hidden = !html; $('note').innerHTML = html || ''; }
  const trouble = (what, e) => note(`<b>${what}</b><span>${String(e && e.message || e).replace(/[<&]/g, '')}</span><div class="row"><button data-do="event">Use a past event instead</button></div>`);
  // Some hosts forbid outside downloads. The browser says so without sending anything; then the live start is not offered
  function askLive() { const no = e => { if (!/noaa-gfs/.test(e.blockedURI)) return; document.removeEventListener('securitypolicyviolation', no); const q = $('preset').querySelector(`option[value="${PRESETS.length - 1}"]`); if (q) q.remove(); }; document.addEventListener('securitypolicyviolation', no); fetch('https://noaa-gfs-bdp-pds.s3.amazonaws.com/?list-type=2&max-keys=1').catch(() => { }); }
  function begin() { return ready ||= (async () => { try { await script(FOLDER + ID + '.js'); R = window.REGION; prepare(); connect(); ui.render(); askLive(); if (!now) await open(PRESETS[ui.preset][1]); } catch (e) { ready = null; trouble('The map could not be loaded.', e); } })(); }
  function connect() {
    const local = () => { const r = new RegionSim.Runner(R, inbox, 18); post = m => r.tell(m); }, replay = () => { local(); if (lastLoad) post(lastLoad); post({ cmd: 'rate', v: active ? ui.rate : 0 }); post({ cmd: 'spot', v: cellAt(spot) }); };
    try { const w = new Worker('region-sim.js'); let fell = false; w.onmessage = e => inbox(e.data); w.onerror = e => { e.preventDefault(); if (!fell) { fell = true; replay(); } }; w.postMessage({ region: R }); post = m => w.postMessage(m); } catch { local(); }
  }
  const inbox = m => { if (m.tag !== tag) return; if (m.error || m.failed) return trouble(m.error ? 'The simulation could not start.' : 'These settings made the simulation fail. Reset the dials and start again.', m.error || ''); o = m; fresh = true; compare(); if (m.ended && status !== 'end') { status = 'end'; note('<b>The recorded weather ends here.</b><div class="row"><button class="main" data-do="again">Run it again</button></div>'); } };
  function run(m, keep) { tag++; o = null; marks = {}; status = null; lastLoad = { cmd: 'load', tag, dials: model(dials), ...m }; post(lastLoad); post({ cmd: 'spot', v: cellAt(spot) }); post({ cmd: 'rate', v: active ? ui.rate : 0 }); note(''); ui.begin(null); if (!keep) $('clock').textContent = 'Starting'; $('scorepane').hidden = !stations.length; }
  function again() { if (lastLoad) run(lastLoad.globe ? { globe: lastLoad.globe } : { data: lastLoad.data }, true); }
  async function open(id) {
    now = id; if (job) job.abort(); job = null; picked = null; ui.render(); if (!R || !post) await ready; if (now !== id || !R) return;
    if (id === 'globe') { stations = []; note('<b>Copying the globe</b>'); const t = setTimeout(() => { if (now === id && status !== 'got') trouble('The globe did not answer.', ''); }, 8000); status = null; globeGame.save(s => { clearTimeout(t); if (now !== id) return; status = 'got'; const d = globeGame.state().dials; Object.assign(dials, { sun: clamp(d.sun, 0, 120), co2: d.co2, mount: clamp(d.mount, 0, 1.5), sea: 0, moist: 100 }); lastLoad = null; run({ globe: s, dials: { ...model(dials), spin: s.spin } }); }); return; }
    if (id === 'live') return live();
    try { window.REGION_EVENT = null; note('<b>Loading this event</b>'); await script(`${FOLDER}${ID}-${id}.js`); if (now !== id) return; const d = window.REGION_EVENT; stations = d.stations.map(([name, lat, lon, elev, rows]) => ({ name: title(name), lat, lon, elev, rows })); place(); run({ data: d }); } catch (e) { if (now === id) trouble('This event could not be loaded.', e); }
  }
  async function live() {
    const me = job = new AbortController(), mine = () => job === me; stations = []; if (post) post({ cmd: 'rate', v: 0 }); note('<b>Looking for the newest run</b>');
    try {
      const p = await GFS.plan(48, { signal: me.signal }); if (!mine()) return; const at = clock(p.run);
      note(`<b>Newest run: ${at}</b><span>It covers the next 48 hours. The download is ${Math.round(p.bytes / 1e6)} MB from NOAA's public copy.</span><div class="row"><button class="main" data-do="get">Download and start</button><button data-do="event">Cancel</button></div>`);
      await new Promise(r => { me.go = r; }); if (!mine()) return; note('<b>Downloading</b><div class="bar"><i id="a-got"></i></div>');
      const d = await GFS.fetchAll(p, R, { signal: me.signal, progress: f => { const b = $('got'); if (mine() && b) b.style.width = f * 100 + '%'; } }); if (!mine()) return;
      observations(me); run({ data: d });
    } catch (e) { if (mine()) trouble('Live weather could not be reached.', e); }
  }
  // Readings from airports now, shown when the simulation reaches the same hour. The run works without them
  async function observations(me) {
    const got = await Promise.all(R.live.map(async id => { try { const r = await fetch(`https://api.weather.gov/stations/${id}/observations/latest`, { signal: me.signal }); if (!r.ok) return null; const j = await r.json(), q = j.properties, [lon, lat] = j.geometry.coordinates, v = x => x && Number.isFinite(x.value) ? x.value : null; return v(q.temperature) === null ? null : { name: id, lat, lon, elev: v(q.elevation) ?? 0, rows: [], live: { time: Date.parse(q.timestamp), temp: v(q.temperature) } }; } catch { return null; } }));
    if (job === me && now === 'live') { stations = got.filter(s => s && s.lat > R.south && s.lat < R.south + R.NY * R.dlat && s.lon > R.west && s.lon < R.west + R.NX * R.dlon); place(); $('scorepane').hidden = !stations.length; }
  }
  $('note').addEventListener('click', e => { const d = e.target.closest('button'); if (!d) return; const k = d.dataset.do; if (k === 'again') again(); if (k === 'get' && job && job.go) job.go(); if (k === 'event') { ui.preset = 0; open(PRESETS[0][1]); } });

  // ---------- map ----------
  let base = null, img = null, pic = null, noise = null, MW = 0, MH = 0, landBits = null, heights = null, landCell = null, zCell = null;
  const title = s => s.toLowerCase().replace(/\b[a-z]/g, c => c.toUpperCase()).replace(/\b(Ap|Intl|Muni|Rs|Afb|Rgnl|Wfo|Asos|Uss|Usc)\b/g, m => ({ Ap: 'Airport', Intl: 'International', Muni: 'Municipal', Rs: 'Ranger Station', Afb: 'AFB', Rgnl: 'Regional' }[m] || '')).replace(/\s+/g, ' ').trim();
  const place = () => { for (const s of stations) s.cell = cellAt(s); };
  const cellAt = p => clamp(Math.floor((p.lat - R.south) / R.dlat), 0, R.NY - 1) * R.NX + clamp(Math.floor((p.lon - R.west) / R.dlon), 0, R.NX - 1);
  function prepare() {
    MW = R.map.W; MH = R.map.H; landBits = RegionSim.bytes(R.map.land); heights = RegionSim.unpack(R.map.height); const forest = RegionSim.unpack(R.forest), grass = RegionSim.unpack(R.grass), { NX, NY } = R, m = MW / NX; landCell = RegionSim.unpack(R.land); zCell = RegionSim.unpack(R.zs);
    base = new Float32Array(MW * MH * 3); noise = new Float32Array(MW * MH); const isLand = n => landBits[n >> 3] >> (n & 7) & 1, smooth = (f, x, y) => { x = clamp(x / m - 0.5, 0, NX - 1.001); y = clamp(y / m - 0.5, 0, NY - 1.001); const i = x | 0, j = y | 0, a = x - i, b = y - j, c = j * NX + i; return (f[c] * (1 - a) + f[c + 1] * a) * (1 - b) + (f[c + NX] * (1 - a) + f[c + NX + 1] * a) * b; };
    for (let y = 0; y < MH; y++) for (let x = 0; x < MW; x++) {
      const n = y * MW + x; let c; if (isLand(n)) {
        const z = heights[n], e = heights[y * MW + Math.min(MW - 1, x + 1)] - heights[y * MW + Math.max(0, x - 1)], s = heights[Math.min(MH - 1, y + 1) * MW + x] - heights[Math.max(0, y - 1) * MW + x], shade = clamp(1 + (e - s) / 1100, 0.55, 1.4), t = clamp(smooth(forest, x, y) * 1.15, 0, 1), gr = smooth(grass, x, y);
        const dry = [201, 181, 141], green = [150, 158, 104], tree = [82, 112, 76]; c = dry.map((v, k) => mix(mix(v, green[k], gr * 0.8), tree[k], t)); const rock = clamp((z - 2300) / 1200, 0, 0.8); c = c.map((v, k) => mix(v, [168, 160, 150][k], rock) * shade);
      } else { let near = 0; for (const [a, b] of [[3, 0], [-3, 0], [0, 3], [0, -3]]) { const X = x + a, Y = y + b; if (X >= 0 && Y >= 0 && X < MW && Y < MH && isLand(Y * MW + X)) near++; } c = near ? [74, 130, 150] : [45, 90, 116]; }
      base.set(c, n * 3);
    }
    let seed = 7; const rnd = () => (seed = seed * 16807 % 2147483647) / 2147483647; for (let s = 48, amp = 0.5; s > 2; s /= 2, amp /= 1.7) { const w = Math.ceil(MW / s) + 2, h = Math.ceil(MH / s) + 2, t = Float32Array.from({ length: w * h }, rnd); for (let y = 0; y < MH; y++) for (let x = 0; x < MW; x++) { const a = x / s, b = y / s, i = a | 0, j = b | 0, u = a - i, v = b - j, p = u * u * (3 - 2 * u), q = v * v * (3 - 2 * v), c = j * w + i; noise[y * MW + x] += amp * ((t[c] * (1 - p) + t[c + 1] * p) * (1 - q) + (t[c + w] * (1 - p) + t[c + w + 1] * p) * q - 0.5); } }
    pic = document.createElement('canvas'); pic.width = MW; pic.height = MH; img = pic.getContext('2d').createImageData(MW, MH); $('credit').textContent = R.credit; fresh = true;
  }
  // Cell values spread smoothly over the map's pixels
  const up = {}; function spread(name) {
    const f = o[name], { NX, NY } = R, m = MW / NX, out = up[name] ||= new Float32Array(MW * MH), row = new Float32Array(MW * NY), soft = (t, a, b, c, d) => { const t2 = t * t, t3 = t2 * t; return ((1 - 3 * t + 3 * t2 - t3) * a + (4 - 6 * t2 + 3 * t3) * b + (1 + 3 * t + 3 * t2 - 3 * t3) * c + t3 * d) / 6; };
    for (let j = 0; j < NY; j++) for (let x = 0; x < MW; x++) { const p = x / m - 0.4, i = Math.floor(p), at = k => f[j * NX + clamp(i + k, 0, NX - 1)]; row[j * MW + x] = soft(p - i, at(-1), at(0), at(1), at(2)); }
    for (let y = 0; y < MH; y++) { const p = y / m - 0.4, j = Math.floor(p), t = p - j, r = [-1, 0, 1, 2].map(k => clamp(j + k, 0, NY - 1) * MW); for (let x = 0; x < MW; x++) out[y * MW + x] = soft(t, row[r[0] + x], row[r[1] + x], row[r[2] + x], row[r[3] + x]); } return out;
  }
  function paint() {
    const d = img.data, v = VIEWS[ui.view], flip = n => (MH - 1 - (n / MW | 0)) * MW + n % MW, N = MW * MH, sky = ui.view === 'sky', isLand = n => landBits[n >> 3] >> (n & 7) & 1;
    if (!o) { for (let n = 0; n < N; n++) { const q = flip(n) * 4; d[q] = base[n * 3]; d[q + 1] = base[n * 3 + 1]; d[q + 2] = base[n * 3 + 2]; d[q + 3] = 255; } pic.getContext('2d').putImageData(img, 0, 0); return; }
    const clouds = ui.over.clouds, lo = clouds && spread('low'), hi = clouds && spread('high'), sn = sky && spread('snow'), day = sky ? daylight() : 1, dim = [0.44, 0.5, 0.62].map(a => mix(a, 1, day)), rain = ui.over.rain && spread('rate'), radar = OVERS.rain.band;
    let f = null; if (v.wind) { const a = spread('u'), b = spread('v'); f = up.speed ||= new Float32Array(N); for (let n = 0; n < N; n++) f[n] = Math.hypot(a[n], b[n]); } else if (v.f) f = spread(v.f);
    const c = [0, 0, 0];
    for (let n = 0; n < N; n++) {
      const q = flip(n) * 4, ld = isLand(n), i = n * 3, z = noise[n];
      if (sky) { const snow = ld ? clamp((sn[n] + z * 12 - 4) / 25, 0, 0.9) : 0; for (let k = 0; k < 3; k++) c[k] = mix(base[i + k], 244, snow); }
      else {
        const lum = (base[i] + base[i + 1] + base[i + 2]) / 3, gray = ld ? 205 + (lum - 140) * 0.45 : 168, code = f ? v.band.code(f[n]) : -1; c[0] = gray; c[1] = gray + (ld ? 0 : 6); c[2] = gray + (ld ? -6 : 14);
        if (code >= (v.from || 0)) { const t = v.band.rgb[code], sh = ld ? clamp(0.84 + lum / 900, 0.9, 1.06) : 1; for (let k = 0; k < 3; k++) c[k] = t[k] * sh; }
      }
      if (clouds) { const a = clamp((lo[n] + z * 0.55 * (lo[n] > 0.02) - 0.18) / 0.62, 0, 1) * 0.92, b = clamp((hi[n] + z * 0.8 * (hi[n] > 0.02) - 0.25) / 0.9, 0, 1) * 0.85, lump = clamp(0.93 + z * 0.55, 0.62, 1.1), less = f ? 0.55 : 1; for (let k = 0; k < 3; k++) c[k] = mix(mix(c[k], (212 + k * 6) * lump, a * less), Math.min(255, (244 + k * 3) * (0.35 + 0.65 * lump)), b * less); }
      if (sky) for (let k = 0; k < 3; k++) c[k] *= dim[k];
      if (rain) { const e = radar.code(rain[n]); if (e >= 0) { const t = f && n % MW && n >= MW && (rain[n - 1] < radar.at[0] || rain[n - MW] < radar.at[0]) ? [255, 255, 255] : radar.rgb[e]; for (let k = 0; k < 3; k++) c[k] = mix(c[k], t[k], e ? 0.85 : 0.6); } }
      if (n % MW && n >= MW && (!sky || rain || clouds) && (isLand(n - 1) !== ld || isLand(n - MW) !== ld)) for (let k = 0; k < 3; k++) c[k] *= 0.45;
      d[q] = c[0]; d[q + 1] = c[1]; d[q + 2] = c[2]; d[q + 3] = 255;
    }
    pic.getContext('2d').putImageData(img, 0, 0);
  }
  // Pressure corrected to sea level is rough over mountains, so it is smoothed before lines are drawn
  let bars = null, centers = [], smooth = null, soft = null; function isobars() {
    const { NX, NY } = R, n = NX * NY; if (!smooth) { smooth = new Float32Array(n); soft = new Float32Array(n); } smooth.set(o.slp);
    for (let t = 0; t < 8; t++) { for (let c = 0; c < n; c++) { const i = c % NX, j = c / NX | 0, e = i < NX - 1 ? 1 : 0, w = i ? 1 : 0, u = j < NY - 1 ? NX : 0, d = j ? NX : 0; soft[c] = (smooth[c] * 2 + smooth[c + e] + smooth[c - w] + smooth[c + u] + smooth[c - d]) / 6; } [smooth, soft] = [soft, smooth]; }
    bars = UI.contours(smooth, NX, NY, 2); centers = []; const w = 12;
    for (let j = w; j < NY - w; j++) for (let i = w; i < NX - w; i++) { const c = j * NX + i, v = smooth[c]; if (zCell[c] > 900) continue; let hi = true, low = true, sum = 0, m = 0; for (let b = -w; b <= w && (hi || low); b++) for (let a = -w; a <= w; a++) { if (!a && !b) continue; const q = smooth[c + b * NX + a]; if (q >= v) hi = false; if (q <= v) low = false; sum += q; m++; } if (hi && v - sum / m > 0.8) centers.push([i + 0.5, j + 0.5, 'H']); if (low && sum / m - v > 0.8) centers.push([i + 0.5, j + 0.5, 'L']); }
  }
  function daylight() { const t = new Date(o.now), doy = (o.now - Date.UTC(t.getUTCFullYear(), 0, 1)) / 864e5, de = 0.40928 * Math.sin(2 * Math.PI * (doy - 80.5) / 365), la = (R.south + R.NY * R.dlat / 2) * Math.PI / 180, lo = (R.west + R.NX * R.dlon / 2) * Math.PI / 180, mu = Math.sin(la) * Math.sin(de) + Math.cos(la) * Math.cos(de) * Math.cos(((doy % 1) * 24 - 12) / 12 * Math.PI + lo); return clamp((mu + 0.1) / 0.3, 0, 1) * (dials.sun > 5 ? 1 : 0.2); }

  // Fractions of the map to pixels on screen. The picture keeps true proportions at the middle latitude
  const box = () => { const shape = R.NX * R.dlon * Math.cos((R.south + R.NY * R.dlat / 2) * Math.PI / 180) / (R.NY * R.dlat), h = Math.max(H, W / shape) * zoom, w = h * shape; cx = clamp(cx, W / 2 / w, 1 - W / 2 / w); cy = clamp(cy, H / 2 / h, 1 - H / 2 / h); return { w, h, x: W / 2 - cx * w, y: H / 2 - (1 - cy) * h }; };
  const toScreen = (p, b) => [b.x + (p.lon - R.west) / (R.NX * R.dlon) * b.w, b.y + (1 - (p.lat - R.south) / (R.NY * R.dlat)) * b.h];
  const toMap = (x, y, b) => ({ lon: R.west + clamp((x - b.x) / b.w, 0, 0.9999) * R.NX * R.dlon, lat: R.south + clamp(1 - (y - b.y) / b.h, 0, 0.9999) * R.NY * R.dlat });
  const size = new ResizeObserver(() => { const r = cv.getBoundingClientRect(), k = Math.min(2, devicePixelRatio || 1); W = r.width; H = r.height; cv.width = W * k; cv.height = H * k; g.setTransform(k, 0, 0, k, 0, 0); fresh = true; });

  // Wind drawn as drifting streaks
  const bits = Array.from({ length: 650 }, () => ({ n: 0, age: 0, tail: [] }));
  function streaks(b, dt) {
    if (!ui.over.wind || !o) return; const { NX, NY } = R; g.lineWidth = 1.3; g.lineCap = 'round'; const paths = [new Path2D(), new Path2D(), new Path2D()];
    for (const p of bits) {
      if (p.age <= 0) { p.x = Math.random() * NX; p.y = Math.random() * NY; p.age = 1 + Math.random() * 2.5; p.tail = []; } p.age -= Math.max(dt, 0.001); const c = clamp(p.y | 0, 0, NY - 1) * NX + clamp(p.x | 0, 0, NX - 1), k = dt * 0.8;
      p.x += o.u[c] * k; p.y += o.v[c] * k; if (p.x < 0 || p.y < 0 || p.x >= NX || p.y >= NY) { p.age = 0; continue; } if (dt) { p.tail.push(p.x, p.y); if (p.tail.length > 26) p.tail.splice(0, 2); }
      const t = p.tail; if (t.length < 6) continue; for (let s = 0; s < 3; s++) { const a = Math.floor(t.length / 2 * s / 3), e = Math.floor(t.length / 2 * (s + 1) / 3); for (let q = a; q <= Math.min(e, t.length / 2 - 1); q++) { const X = b.x + t[q * 2] / NX * b.w, Y = b.y + (1 - t[q * 2 + 1] / NY) * b.h; if (q === a) paths[s].moveTo(X, Y); else paths[s].lineTo(X, Y); } }
    }
    const dark = ui.view !== 'sky'; paths.forEach((p, s) => { g.strokeStyle = dark ? `rgba(20,32,40,${0.14 + s * 0.17})` : `rgba(255,255,255,${0.12 + s * 0.2})`; g.stroke(p); });
  }
  let boxes = [], boxed = 0; // panels lying on the map, so names are not drawn beneath them
  function blocked() { const t = performance.now(); if (t - boxed > 700) { boxed = t; const a = cv.getBoundingClientRect(); boxes = [$('clock'), $('zoom'), $('peek'), ...$('keys').children, ...$('menu').parentNode.children].map(k => k.getBoundingClientRect()).filter(q => q.width).map(q => [q.left - a.left, (q.top + q.bottom) / 2 - a.top, q.width - 8, q.height / 2 + 10]); } return boxes.slice(); }
  function draw(dt) {
    if (!R || !W) return; if (fresh) { paint(); if (o && ui.over.press) isobars(); fresh = false; } const b = box(); g.clearRect(0, 0, W, H); g.imageSmoothingEnabled = true; g.imageSmoothingQuality = 'high'; g.drawImage(pic, b.x, b.y, b.w, b.h); if (!still) streaks(b, ui.rate && o && !o.ended ? dt : 0);
    const over = o && ui.over.press && bars, put = (x, y) => [b.x + x / R.NX * b.w, b.y + (1 - y / R.NY) * b.h], lids = blocked();
    if (over) UI.drawLines(g, bars, put, { ...UI.ISOBARS, W, H, avoid: lids.map(q => [q[0] - 8, q[1] - q[3], q[0] + q[2] + 8, q[1] + q[3]]) });
    const v = VIEWS[ui.view], metric = shown(); if (metric) for (const s of stations) { const r = result(s, metric); if (!r) continue; const [x, y] = toScreen(s, b); if (x < -9 || y < -9 || x > W + 9 || y > H + 9) continue; const e = v.band.code(r[1]), c = e < (v.from || 0) ? [225, 218, 196] : v.band.rgb[e]; g.beginPath(); g.arc(x, y, s === picked ? 8 : 5, 0, 7); g.fillStyle = `rgb(${c[0] | 0},${c[1] | 0},${c[2] | 0})`; g.fill(); g.lineWidth = 1.6; g.strokeStyle = '#17232b'; g.stroke(); }
    g.font = '600 14px Barlow,sans-serif'; g.textBaseline = 'middle'; g.lineJoin = 'round'; const used = lids; for (const [n, lat, lon] of R.places) { const [x, y] = toScreen({ lat, lon }, b), w = g.measureText(n).width; if (x < 4 || y < 10 || x + w > W - 4 || y > H - 8 || used.some(u => Math.abs(u[1] - y) < (u[3] || 19) && x < u[0] + u[2] + 16 && x + w + 16 > u[0])) continue; used.push([x, y, w]); const at = toScreen(spot, b), off = Math.hypot(at[0] - x, at[1] - y) < 14 ? 17 : 7; g.fillStyle = '#17232b'; g.beginPath(); g.arc(x, y, 2.6, 0, 7); g.fill(); g.lineWidth = 3.5; g.strokeStyle = 'rgba(255,253,243,.86)'; g.strokeText(n, x + off, y); g.fillText(n, x + off, y); }
    if (over) for (const [x, y, t] of centers) UI.letter(g, t, ...put(x, y));
    { const [x, y] = toScreen(spot, b); g.strokeStyle = '#17232b'; g.lineWidth = 6; g.beginPath(); g.arc(x, y, 11, 0, 7); g.stroke(); g.strokeStyle = '#ffd21f'; g.lineWidth = 3; g.stroke(); }
  }

  // ---------- against the stations ----------
  // Each daily reading ends at its own hour, so the simulation's running total is kept for exactly those moments
  const ends = r => (Date.UTC(+r[0].slice(0, 4), +r[0].slice(4, 6) - 1, +r[0].slice(6)) + (r[1] - R.utc) * 36e5);
  function compare() {
    if (!stations.length || !o) return; marks.rain ||= {}; marks.day ||= {}; const midnight = Math.floor((o.now + R.utc * 36e5) / 864e5);
    const d = marks.day[midnight] ||= { hi: new Float32Array(stations.length).fill(-99), from: o.now };
    stations.forEach((s, n) => { const t = o.t2[s.cell] + 0.0065 * (zCell[s.cell] * dials.mount - s.elev); if (t > d.hi[n] && o.time > 0) d.hi[n] = t; if (s.live && s.live.sim === undefined && o.now >= s.live.time) s.live.sim = t; });
    if (!marks.times) { const t = new Set([o.start]); for (const s of stations) for (const r of s.rows) { const e = ends(r); if (e > o.start && e <= o.end) t.add(e); if (e - 864e5 > o.start) t.add(e - 864e5); } marks.times = [...t].sort((a, b) => a - b); } while (marks.times.length && marks.times[0] <= o.now + 1000) marks.rain[marks.times.shift()] = Float32Array.from(o.rain);
  }
  const shown = () => ui.view === 'total' ? 'rain' : ui.view === 'temp' ? 'high' : null;
  function result(s, metric) { // simulated and measured so far, or nothing yet
    if (s.live) return metric === 'high' ? s.live.sim === undefined ? null : [s.live.sim, s.live.temp] : null; if (!o || !marks.rain) return null;
    if (metric === 'rain') { let a = 0, b = 0, n = 0; for (const r of s.rows) { const e = ends(r), x = marks.rain[e], y = marks.rain[e - 864e5]; if (r[2] === null || !x || !y) continue; a += x[s.cell] - y[s.cell]; b += r[2]; n++; } return n ? [a, b, n] : null; }
    let last = null; const n = stations.indexOf(s); for (const r of s.rows) { const k = Date.UTC(+r[0].slice(0, 4), +r[0].slice(4, 6) - 1, +r[0].slice(6)) / 864e5, d = marks.day[k]; if (r[1] !== 24 || r[3] === null || !d || o.now < ends(r) - 6 * 36e5 || d.from > ends(r) - 16 * 36e5) continue; last = [d.hi[n], r[3], 1]; } return last;
  }
  function scatter() {
    if (!stations.length) return; const el = $('scatter'), w = el.clientWidth; if (!w) return; const m = shown() || (now === 'live' || /heat|Ana|sea/i.test(PRESETS[ui.preset][0]) ? 'high' : 'rain'), rain = m === 'rain', pts = stations.map(s => ({ s, r: result(s, m) })).filter(p => p.r), h = 290, L = 46, B = 40, what = rain ? 'Rain' : now === 'live' ? 'Temperature' : "Day's high";
    if (!pts.length) { el.style.height = '0px'; el.innerHTML = ''; $('scoresay').textContent = rain ? 'Waiting for the first readings. Stations report daily totals, so points appear once a full day has been simulated.' : 'Waiting for the first readings. Points appear once the simulation passes them.'; return; }
    el.style.height = h + 'px'; const all = pts.flatMap(p => [p.r[0], p.r[1]]), lo = rain ? 0 : Math.floor(Math.min(...all) / 10) * 10, hi = Math.max(lo + 10, Math.ceil(Math.max(...all) / 10) * 10), x = v => L + (v - lo) / (hi - lo) * (w - L - 8), y = v => h - B - (v - lo) / (hi - lo) * (h - B - 10), f = v => rain ? F.rain(v) : F.temp(v);
    el.innerHTML = `<path d="M${L} 10V${h - B}H${w - 8}" fill="none" stroke="var(--ink)"/><path d="M${x(lo)} ${y(lo)}L${x(hi)} ${y(hi)}" stroke="var(--soft)" stroke-dasharray="4 4"/>` + pts.map(p => `<circle cx="${x(p.r[1]).toFixed(1)}" cy="${y(p.r[0]).toFixed(1)}" r="${p.s === picked ? 6 : 3}" fill="var(${p.s === picked ? '--hot' : '--wet'})" fill-opacity="${p.s === picked ? 1 : 0.55}"/>`).join('') + `<text x="${L}" y="${h - B + 16}">${f(lo)}</text><text x="${w - 8}" y="${h - B + 16}" text-anchor="end">${f(hi)}</text><text x="${(L + w) / 2}" y="${h - 6}" text-anchor="middle">Measured</text><text transform="translate(14 ${(h - B) / 2}) rotate(-90)" text-anchor="middle">Simulated</text>`;
    const n = pts.length, avg = k => pts.reduce((t, p) => t + p.r[k], 0) / n, miss = pts.reduce((t, p) => t + Math.abs(p.r[0] - p.r[1]), 0) / n; $('scoresay').textContent = `${what} at ${n} stations. Average simulated ${f(avg(0))}, measured ${f(avg(1))}. A typical station is off by ${rain ? F.rain(miss) : F.diff(miss)}. On the dashed line the two agree.`;
  }

  // ---------- readings ----------
  const clock = t => new Date(t).toLocaleString(navigator.language || 'en', { timeZone: R.zone, weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
  const compass = (u, v) => ['north', 'northeast', 'east', 'southeast', 'south', 'southwest', 'west', 'northwest'][Math.round(((Math.atan2(-u, -v) * 180 / Math.PI + 360) % 360) / 45) % 8];
  const km = (a, b) => Math.hypot(a.lat - b.lat, (a.lon - b.lon) * Math.cos(a.lat * Math.PI / 180)) * 111.2;
  function where(p) { let best = null, bd = 1e9; for (const [n, lat, lon] of R.places) { const d = km(p, { lat, lon }); if (d < bd) { bd = d; best = { n, lat, lon }; } } if (bd < 14) return best.n; const l = Math.round(us() ? bd * 0.6214 : bd) + (us() ? ' mi' : ' km'); return `${l} ${compass(-(p.lon - best.lon) * 0.8, -(p.lat - best.lat))} of ${best.n}`; }
  const us = () => UI.us;
  function explain(c) {
    const { NX } = R, u = o.u[c], v = o.v[c], spd = Math.hypot(u, v), i = c % NX, j = c / NX | 0, land = landCell[c] > 0.5, e = i < NX - 1 ? c + 1 : c, w = i ? c - 1 : c, n = j < R.NY - 1 ? c + NX : c, s = j ? c - NX : c, climb = (u * (zCell[e] - zCell[w]) / 28000 + v * (zCell[n] - zCell[s]) / 29600) * dials.mount, dir = compass(u, v), rate = o.rate[c], t = o.t2[c], low = o.low[c], pbl = o.column ? o.column.pbl : 0, lon = R.west + (i + 0.5) * R.dlon;
    if (Math.min(i, j, NX - 1 - i, R.NY - 1 - j) < 9) return 'This is close to the edge of the map, where outside weather is blended in, so treat it with care.';
    if (rate > 0.3 && climb > 0.05) return `Wet wind from the ${dir} is being pushed up the slope here. Rising air cools, its vapor condenses, and ${o.snowing[c] > rate / 2 ? 'snow' : 'rain'} falls harder than on the flat land around.`;
    if (rate > 0.3) return o.snowing[c] > rate / 2 ? 'Snow is falling. The air near the ground is close to freezing or below.' : 'Rain is falling as moist air rises over a wide area.';
    if (land && spd > 6 && o.rh[c] < 30 && u < 0 && lon < -115) return `Dry wind from the ${dir}, blowing from the desert toward the sea. It warms and dries as it sinks down the slopes.`;
    if (climb < -0.08 && spd > 4) return 'Air is sinking down the far side of high ground. It warms and dries as it goes, so clouds thin out here: a rain shadow.';
    if (!land && low > 0.4) return 'Low cloud sits over cool water. A lid of warmer air above keeps it shallow.';
    if (land && low > 0.4 && pbl < 700) return 'Low cloud or fog. The air near the ground has cooled to its dew point and is not being stirred much.';
    if (land && t > 32) return `Hot and dry. The ground heats the air, and it is stirred up to about ${F.height(pbl)}.`;
    if (land && o.ts[c] < t - 1.5) return 'The ground is losing heat to the sky and chilling the air just above it.';
    if (spd > 9) return `Strong wind from the ${dir}, driven by a steep change in pressure across the map.`;
    return `${low > 0.4 || o.high[c] > 0.5 ? 'Cloudy' : 'Mostly clear'} and ${spd < 2.5 ? 'nearly calm' : 'with wind from the ' + dir}. ${o.slp[c] > 1020 ? 'High pressure is keeping the air sinking gently.' : 'Nothing is lifting the air enough for rain here.'}`;
  }
  function readouts() {
    if (!R) return; $('where').textContent = where(spot); $('open').disabled = !o; if (!o) return; const c = cellAt(spot), set = (k, v) => $('r-' + k).textContent = v, spd = Math.hypot(o.u[c], o.v[c]);
    $('clock').innerHTML = `${clock(o.now)}<span>Hour ${Math.floor(o.time / 3600)}${o.end - o.start < 1e9 ? ' of ' + Math.round((o.end - o.start) / 36e5) : ''}</span>`; $('say').textContent = explain(c);
    set('temp', F.temp(o.t2[c])); set('rh', F.pct(o.rh[c]) + ', dew point ' + F.temp(o.dew[c])); set('wind', spd < 0.5 ? 'Calm' : F.speed(spd) + ' from ' + compass(o.u[c], o.v[c])); set('slp', o.slp[c].toFixed(0) + ' hPa'); set('rate', o.rate[c] < 0.05 ? 'None' : F.rain(o.rate[c]) + ' an hour'); set('total', F.rain(o.rain[c])); set('snow', landCell[c] > 0.5 && o.snow[c] > 1 ? F.rain(o.snow[c]) + ' of water' : 'None'); set('cloud', F.pct(100 * o.low[c]) + ' and ' + F.pct(100 * o.high[c])); set('height', landCell[c] > 0.5 ? F.height(zCell[c] * dials.mount) : 'Sea');
    if (o.column && o.column.cell === c) { set('pbl', F.height(o.column.pbl)); sounding(o.column); }
    const st = $('station'); st.hidden = !picked; if (picked) { const a = result(picked, 'rain'), b = result(picked, 'high'); st.textContent = `Station: ${picked.name}, ${F.height(Math.max(0, picked.elev))}. ` + [a && `Rain over ${a[2]} ${a[2] > 1 ? 'days' : 'day'}: simulated ${F.rain(a[0])}, measured ${F.rain(a[1])}.`, b && `${picked.live ? 'Temperature' : 'Latest daily high'}: simulated ${F.temp(b[0])}, measured ${F.temp(b[1])}.`].filter(Boolean).join(' ') + (a || b ? '' : 'No full day to compare yet.'); }
    $('peek').textContent = $('where').textContent + ', ' + F.temp(o.t2[c]); scatter();
  }
  function sounding(a) {
    const el = $('snd'), w = el.clientWidth; if (!w) return; const h = 330, L = 66, B = 26, top = 10000, x = t => L + (clamp(t, -60, 40) + 60) / 100 * (w - L - 6), y = z => 8 + (1 - clamp(z, 0, top) / top) * (h - B - 8), path = f => a.z.map((z, i) => z <= top + 1500 ? (i ? 'L' : 'M') + x(f[i]).toFixed(1) + ' ' + y(z).toFixed(1) : '').join('');
    let s = ''; for (const z of [0, 2500, 5000, 7500, 10000]) s += `<path d="M${L} ${y(z)}H${w - 6}" stroke="var(--line)"/><text x="${L - 6}" y="${y(z) + 4}" text-anchor="end">${F.height(z)}</text>`; for (const t of [-40, -20, 0, 20]) s += `<path d="M${x(t)} 8V${h - B}" stroke="var(--line)"/><text x="${x(t)}" y="${h - 8}" text-anchor="middle">${F.temp(t).replace('.0', '')}</text>`;
    el.innerHTML = s + (a.ground > 60 && a.land > 0.5 ? `<rect x="${L}" y="${y(a.ground * 1)}" width="${w - L - 6}" height="${h - B - y(a.ground)}" fill="var(--track)"/>` : '') + `<path d="${path(a.dew)}" fill="none" stroke="var(--wet)" stroke-width="3"/><path d="${path(a.T)}" fill="none" stroke="var(--hot)" stroke-width="3"/>`;
  }
  $('open').addEventListener('click', () => {
    if (!o) return; const c = cellAt(spot), { NX, NY } = R, a = o.column && o.column.cell === c ? o.column : null; let sea = 15, bd = 1e9; for (let q = 0; q < NX * NY; q++) if (landCell[q] < 0.1) { const d = (q % NX - c % NX) ** 2 + ((q / NX | 0) - (c / NX | 0)) ** 2; if (d < bd) { bd = d; sea = o.ts[q]; } }
    const at = (f, z) => { let i = 0; while (i < a.z.length - 2 && a.z[i + 1] < z) i++; return mix(f[i], f[i + 1], clamp((z - a.z[i]) / (a.z[i + 1] - a.z[i]), 0, 1)); }, z0 = zCell[c] * dials.mount, u = o.u[c], v = o.v[c], hour = ((o.now / 36e5 + R.utc) % 24 + 24) % 24, noon = Math.cos((spot.lat - 23.4 * Math.sin(2 * Math.PI * ((o.now / 864e5 % 365.25) - 80.5) / 365)) * Math.PI / 180), cloud = Math.max(o.low[c], o.high[c]);
    weatherGame.load('', { air: o.t2[c] + 0.0065 * z0, lapse: a ? clamp((at(a.T, z0 + 300) - at(a.T, z0 + 5300)) / 5, 4.5, 8.5) : 6.5, humidity: o.rh[c], sea, wind: Math.sign(u || 1) * Math.hypot(u, v), shear: a ? Math.hypot(at(a.u, 9000) - u, at(a.v, 9000) - v) : 5, sun: dials.sun * clamp(noon, 0, 1) * (1 - 0.35 * cloud) }, hour, where(spot)); UI.show('local');
  });

  // ---------- pointer and keys ----------
  const touch = new Map(); let pinch = 0, moved = 0; const doZoom = (f, x = W / 2, y = H / 2) => { if (!R) return; const a = box(), px = (x - a.x) / a.w, py = (y - a.y) / a.h; zoom = clamp(zoom * f, 1, 6); const b = box(); cx = px + (W / 2 - x) / b.w; cy = 1 - (py + (H / 2 - y) / b.h); };
  const pos = e => { const r = cv.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; }, pan = (dx, dy) => { const b = box(); cx -= dx / b.w; cy += dy / b.h; };
  function choose(p, exact) { spot = p; picked = null; if (exact) { const b = box(), [x, y] = toScreen(p, b); let bd = 14; for (const s of stations) { const q = toScreen(s, b), d = Math.hypot(q[0] - x, q[1] - y); if (d < bd && shown()) { bd = d; picked = s; } } if (picked) spot = { lat: picked.lat, lon: picked.lon }; } if (post) post({ cmd: 'spot', v: cellAt(spot) }); readouts(); }
  cv.addEventListener('pointerdown', e => { touch.set(e.pointerId, pos(e)); moved = touch.size > 1 ? 99 : 0; pinch = 0; try { cv.setPointerCapture(e.pointerId); } catch { } });
  cv.addEventListener('pointermove', e => { const was = touch.get(e.pointerId); if (!was || !R) return; const p = pos(e), dx = p[0] - was[0], dy = p[1] - was[1]; touch.set(e.pointerId, p); moved += Math.abs(dx) + Math.abs(dy); if (touch.size > 1) { const [a, b] = [...touch.values()], d = Math.hypot(a[0] - b[0], a[1] - b[1]); if (pinch) doZoom(d / pinch, (a[0] + b[0]) / 2, (a[1] + b[1]) / 2); pinch = d; pan(dx / 2, dy / 2); } else if (moved > 6) pan(dx, dy); });
  const lift = e => { const p = touch.get(e.pointerId); touch.delete(e.pointerId); if (p && R && moved < 7 && e.type === 'pointerup') choose(toMap(p[0], p[1], box()), true); }; cv.addEventListener('pointerup', lift); cv.addEventListener('pointercancel', lift);
  cv.addEventListener('wheel', e => { e.preventDefault(); doZoom(Math.exp(-e.deltaY * 0.0015), ...pos(e)); }, { passive: false });
  cv.addEventListener('keydown', e => { if (!R) return; const d = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1] }[e.key]; if (d) choose({ lon: clamp(spot.lon + d[0] * R.dlon, R.west + 0.01, R.west + R.NX * R.dlon - 0.01), lat: clamp(spot.lat + d[1] * R.dlat, R.south + 0.01, R.south + R.NY * R.dlat - 0.01) }); else if (e.key === '+' || e.key === '=') doZoom(1.3); else if (e.key === '-') doZoom(1 / 1.3); else if (e.key === ' ') ui.pause(); else return; e.preventDefault(); });
  $('in').addEventListener('click', () => doZoom(1.35)); $('out').addEventListener('click', () => doZoom(1 / 1.35));

  // ---------- loop ----------
  let last = 0, told = 0;
  function frame(ms) { requestAnimationFrame(frame); const dt = Math.min(0.1, (ms - last) / 1000 || 0); last = ms; if (!active || !W || !R) return; draw(dt); if (ms - told > 300) { told = ms; readouts(); } }
  window.regionGame = { get data() { return o; }, get note() { return $('note').textContent; }, start(id, p) { ui.preset = PRESETS.findIndex(x => x[1] === id); now = id; if (p) spot = { lat: clamp(p.lat, 31.1, 42.9), lon: clamp(p.lon, -127.9, -114) }; return begin().then(() => open(id)); }, choose, result, get stations() { return stations; }, send: m => post(m) }; // for globe.js, the console and tests
  size.observe(cv); requestAnimationFrame(frame);
}
