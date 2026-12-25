/* The globe: drawing, controls and explanations. Physics is in globe-sim.js, run in a background worker when possible. */
{
  'use strict';
  const { F, say, store } = weatherGame, MS = GLOBE_MISSIONS, E = EARTH, NX = E.NX, NY = E.NY, N = NX * NY;
  const $ = id => document.getElementById('g-' + id), cv = $('cv'), g = cv.getContext('2d'), PI = Math.PI, D = 180 / PI;
  const clamp = (v, a, b) => v < a ? a : v > b ? b : v, mix = (a, b, t) => a + (b - a) * t, wrap = x => ((x + PI) % (2 * PI) + 2 * PI) % (2 * PI) - PI;
  const still = matchMedia('(prefers-reduced-motion: reduce)').matches;

  // ---------- content ----------
  const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'], LEN = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  const dateText = d => { let m = 0, x = Math.floor(d) % 365; while (x >= LEN[m]) x -= LEN[m++]; return (x + 1) + ' ' + MONTHS[m]; };
  Object.assign(F, { north: v => Math.abs(v).toFixed(1) + '° ' + (v < 0 ? 'south' : 'north'), lost: v => Math.round(v) + '%', pct1: v => v.toFixed(1) + '%', days: v => v.toFixed(1) + ' days' });
  const DIALS = [
    ['spin', 'Spin', -2, 4, 0.1, v => Math.abs(v) < 0.05 ? 'Stopped' : Math.abs(v).toFixed(1) + '× ' + (v < 0 ? 'backward' : 'normal'), 'Bends winds into jets, trades and swirling storms. Days stay 24 hours long, so you see the effect of spin alone.'],
    ['tilt', 'Tilt', 0, 90, 1, v => Math.round(v) + '°', 'Makes the seasons. Earth leans 23°.'],
    ['sun', 'Sunlight', 80, 120, 1, F.pct, 'The energy that drives everything.'],
    ['co2', 'Greenhouse gas', -2, 3, 0.5, v => { const x = 2 ** v; return (x < 1 ? x.toFixed(2).replace(/0$/, '') : +x.toFixed(1)) + '× normal'; }, 'Slows the escape of heat. Poles warm most.'],
    ['sea', 'Sea temperature', -5, 8, 0.5, v => (v > 0 ? '+' : v < 0 ? '−' : '') + F.diff(Math.abs(v)), 'Warm water feeds rain and hurricanes.'],
    ['mount', 'Mountains', 0, 2, 0.1, v => v < 0.05 ? 'Flattened' : v.toFixed(1) + '× height', 'Ranges bend the jet stream into waves.'],
    ['doy', 'Day of year', 0, 364, 1, v => dateText(v), 'Moves the overhead sun, and with it the rain.']
  ];
  const BASE = { spin: 1, tilt: 23.4, sun: 100, co2: 0, sea: 0, mount: 1 }, model = d => ({ ...d, co2: 2 ** d.co2 });
  const PRESETS = [['Real Earth, January', 0, {}], ['Real Earth, April', 1, {}], ['Real Earth, July', 2, {}], ['Real Earth, October', 3, {}], ['No spin', 0, { spin: 0 }], ['Backward Earth', 0, { spin: -1 }], ['Fast spin', 0, { spin: 4 }], ['Ice age', 3, { sun: 88, co2: -2 }], ['Hothouse', 2, { co2: 3, sea: 4 }], ['Sideways planet', 2, { tilt: 90 }]];
  const TOOLS = [['probe', 'Turn and probe'], ['warm', 'Warm'], ['cool', 'Cool'], ['moisten', 'Moisten'], ['dry', 'Dry'], ['push', 'Push'], ['storm', 'Drop a hurricane']];
  const SPEEDS = [[0, 'Pause'], [2, 'Slow'], [6, 'Normal'], [24, 'Fast']];
  const VIEWS = {
    sky: { name: 'Satellite' },
    temp: { name: 'Temperature', title: 'Air temperature', f: 'temp', lo: -45, hi: 45, ends: () => [F.temp(-45), F.temp(45)], stops: ['#4b2f8f', '#3b6fd8', '#6cc7e6', '#eef3e2', '#f7dc5a', '#ee8434', '#a3211b'] },
    slp: { name: 'Pressure', title: 'Sea-level pressure', f: 'slp', lo: 970, hi: 1050, line: 5, ends: () => ['970 hPa', '1050 hPa'], stops: ['#8e1f16', '#e0694c', '#f6d9c6', '#f4f2e9', '#bcd8ee', '#4f94d0', '#123f86'] },
    wind: { name: 'Surface wind', title: 'Surface wind', wind: ['u', 'v'], lo: 0, hi: 22, ends: () => ['Calm', F.speed(22)], stops: ['#173a4d', '#1f7f8b', '#55bd8f', '#d8dc63', '#f29a3c', '#d13b2a'] },
    jet: { name: 'Jet stream', title: () => 'Wind near ' + F.height(11500), wind: ['uj', 'vj'], lo: 0, hi: 65, ends: () => ['Calm', F.speed(65)], stops: ['#1a2350', '#2d58a8', '#3fb1c4', '#e9e36a', '#f0852f', '#d42a55'] },
    rain: { name: 'Rain and snow', title: 'Rain and snow per day', f: 'rain', lo: 0, hi: 25, ends: () => ['Dry', F.rain(25) + ' or more'], stops: ['#d9c79a', '#e4e2c0', '#8fcbb9', '#3c93c4', '#2450a8', '#3a1c78', '#a02a8c'] },
    sst: { name: 'Sea temperature', title: 'Sea temperature', f: 'sst', sea: 1, lo: -2, hi: 34, ends: () => [F.temp(-2), F.temp(34)], stops: ['#123a7a', '#2f86c9', '#6fd0cf', '#d6ec9a', '#f8d34a', '#f07f2e', '#b41f3a'] }
  };
  const READS = [
    ['temp', 'Air temperature', 'Set by sunlight, the surface below, and air blown in from elsewhere.'],
    ['slp', 'Pressure', 'Weight of the air above, corrected to sea level so places can be compared. Air flows from high toward low.'],
    ['wind', 'Surface wind', 'Named for where it comes from. Friction with the ground slows it and lets it leak into lows.'],
    ['jet', 'Wind at jet height', 'High winds that grow wherever warm air sits beside cold. They steer storms.'],
    ['shear', 'Wind shear', 'Difference between low and high winds. Strong shear tears hurricanes apart, but helps build ordinary storms.'],
    ['rh', 'Humidity', 'How close surface air is to saturation.'],
    ['cloud', 'Cloud and rain', 'Cloud forms where rising air cools to its dew point.'],
    ['ground', 'Surface', 'Sea temperature hardly changes from day to day; land can swing widely.']
  ];
  const PLACES = 'London 51 0,Paris 49 2,Madrid 40 -4,Rome 42 12,Berlin 52 13,Oslo 60 11,Moscow 56 38,Istanbul 41 29,Cairo 30 31,Lagos 6 3,Nairobi -1 37,Johannesburg -26 28,Cape Town -34 18,Dakar 15 -17,the Sahara 23 10,Madagascar -19 47,Riyadh 25 47,Tehran 36 51,Karachi 25 67,Delhi 29 77,Mumbai 19 73,Chennai 13 80,Dhaka 24 90,Tibet 32 88,Bangkok 14 100,Singapore 1 104,Jakarta -6 107,Manila 15 121,Hong Kong 22 114,Shanghai 31 121,Beijing 40 116,Seoul 37 127,Tokyo 36 140,Siberia 62 105,Yakutsk 62 130,Kamchatka 56 160,Darwin -12 131,Perth -32 116,Alice Springs -24 134,Sydney -34 151,Auckland -37 175,Fiji -18 178,Hawaii 21 -157,Tahiti -18 -149,Anchorage 61 -150,Vancouver 49 -123,Seattle 48 -122,San Francisco 38 -122,Los Angeles 34 -118,Denver 40 -105,Mexico City 19 -99,Houston 30 -95,Chicago 42 -88,Winnipeg 50 -97,Toronto 44 -79,New York 41 -74,Washington 39 -77,Miami 26 -80,Havana 23 -82,Puerto Rico 18 -66,Bermuda 32 -65,Newfoundland 48 -55,Greenland 72 -40,Iceland 65 -19,the Azores 38 -28,Bogotá 5 -74,Lima -12 -77,the Amazon -4 -62,Rio de Janeiro -23 -43,Buenos Aires -35 -58,Patagonia -46 -70,Santiago -33 -71,Easter Island -27 -109,the Galápagos -1 -90,the North Pole 89 0,the South Pole -89 0,Cape Horn -57 -67,the Ross Sea -74 -175,Kerguelen -49 69,Mauritius -20 57,Baffin Bay 74 -68,the Barents Sea 75 40,the Bering Sea 58 -178,the mid-Atlantic 10 -35,the South Atlantic -35 -15,the Southern Ocean -56 100,the Southern Ocean -58 -140,the North Pacific 42 -170,the central Pacific 2 -165,the Indian Ocean -15 85'.split(',').map(s => { const m = s.match(/^(.*) (-?\d+) (-?\d+)$/); return [m[1], m[2] / D, m[3] / D]; });

  // ---------- state ----------
  const done = store.get('gdone') || {};
  let o = null, prev = null, first = null, level = null, preset = 2, view = 'sky', tool = 'probe', rate = still ? 0 : 6, lastRate = 6, dials = { ...BASE }, flat = false;
  let lon0 = -1.15, lat0 = 0.35, zoom = 1, vx = 0, vy = 0, spot = { lat: 26 / D, lon: -78 / D }, tag = 0, hints = 0, held = 0, began = 0, days = 0, won = false, base = {}, seen = null, shown = true, brush = null, booted = false, cloudy = store.get('clouds') ?? 1;
  const land = GlobeSim.unpack(E.land);

  // ---------- model runner ----------
  let post; const inbox = m => { if (m.tag !== tag) return; prev = o; o = m; if (!first) first = m; if (!level && booted) dials.doy = m.doy; fresh = true; score(); };
  const local = () => { const r = new GlobeSim.Runner(E, inbox, 18); post = m => r.tell(m); };
  function connect(then) {
    let ok = false; const fall = () => { if (!ok) { ok = true; local(); then(); } };
    try { const w = new Worker('globe-sim.js'); w.onmessage = e => inbox(e.data); w.onerror = e => { e.preventDefault(); fall(); }; post = m => w.postMessage(m); w.postMessage({ cmd: 'rate', v: 0 }); const t = setTimeout(() => { ok = true; then(); }, 60); w.onerror = e => { e.preventDefault(); clearTimeout(t); if (ok) { local(); then(); } else fall(); }; } catch { fall(); }
  }

  // ---------- controls ----------
  $('dials').innerHTML = DIALS.map(([k, n, a, b, st, , why]) => `<label for="gd-${k}"><span>${n}</span><b id="g-v-${k}"></b><input type="range" id="gd-${k}" min="${a}" max="${b}" step="${st}"><small id="g-w-${k}">${why}</small></label>`).join('') + '<button id="g-reset">Reset to real Earth</button>';
  $('reads').innerHTML = READS.map(([k, n, t]) => `<details><summary><span>${n}</span><b id="g-r-${k}"></b></summary><p>${t}</p></details>`).join('');
  $('preset').innerHTML = PRESETS.map((p, i) => `<option value="${i}">${p[0]}</option>`).join('');
  const group = (el, items, at) => $(el).innerHTML = items.map(([k, n]) => `<button data-${at}="${k}">${n}</button>`).join('');
  group('views', Object.entries(VIEWS).map(([k, v]) => [k, v.name]), 'view'); group('speeds', SPEEDS, 'rate');
  const pick = (el, at, val) => { for (const b of $(el).children) b.setAttribute('aria-pressed', b.dataset[at] === String(val)); };
  const slider = k => document.getElementById('gd-' + k);
  function showControls() {
    $('levels').innerHTML = `<button data-l="" aria-pressed="${!level}">Free play</button>` + MS.map(m => `<button data-l="${m.id}" aria-pressed="${level === m}">${m.title}${done[m.id] ? ` <span aria-label="${done[m.id]} of 3 stars">${'★'.repeat(done[m.id])}</span>` : ''}</button>`).join('');
    const allowed = TOOLS.filter(t => !level || t[0] === 'probe' || (level.tools || []).includes(t[0])); group('tools', allowed, 'tool'); $('tools').hidden = allowed.length < 2;
    pick('views', 'view', view); pick('speeds', 'rate', rate); pick('tools', 'tool', tool); $('flat').setAttribute('aria-pressed', flat);
    const v = VIEWS[view]; $('scale').hidden = !v.stops; $('cloudwrap').hidden = view !== 'sky'; $('clouds').value = cloudy * 100;
    if (v.stops) { $('sname').textContent = typeof v.title === 'function' ? v.title() : v.title; $('sbar').style.background = `linear-gradient(90deg,${v.stops})`; const e = v.ends(); $('sends').innerHTML = `<span>${e[0]}</span><span>${e[1]}</span>`; }
    $('goal').hidden = $('taskbtns').hidden = !level; $('presetwrap').hidden = !!level; $('reset').hidden = !!level; $('preset').value = preset;
    $('ttl').textContent = level ? level.title : 'Free play';
    $('brief').textContent = level ? say(level.brief) : 'Drag to turn the Earth. Move a dial, or pick a brush and paint on the globe, and watch the weather rearrange itself over the next few days.';
    $('hint').hidden = !hints; if (level) { $('hint').textContent = say(level.hints.slice(0, hints).join(' ')); $('hintbtn').hidden = hints >= level.hints.length; $('hintbtn').textContent = hints ? 'Another hint' : 'Hint'; }
    for (const [k, , , , , f, why] of DIALS) { const el = slider(k), lock = !!level && level.lock.includes(k); el.value = dials[k] ?? 0; el.disabled = lock; $('v-' + k).textContent = f(dials[k] ?? 0); $('w-' + k).textContent = lock ? 'Fixed for this challenge.' : why; }
  }
  function load(id, keep) {
    level = MS.find(m => m.id === id) || null; const p = PRESETS[preset], start = level ? level.start : p[1];
    dials = { ...BASE, ...(level ? level.dials : p[2]), ...(keep || {}) }; dials.doy = E.states[start].doy;
    tag++; first = null; o = prev = null; hints = held = days = 0; won = false; base = {}; $('win').hidden = true; tool = 'probe'; for (const h of dots) h.n = 0;
    const d = model(dials); delete d.doy;
    if (level && level.look) { lat0 = level.look[0] / D; lon0 = wrap(level.look[1] / D); zoom = 1.8; }
    if (level && level.storms) spot = { lat: level.storms[0][0] / D, lon: wrap(level.storms[0][1] / D) };
    post({ cmd: 'load', start, dials: d, tag, wild: level ? level.wild : true, storms: (level && level.storms || (!level && start === 2 && !Object.keys(p[2]).length ? [[15, 310, 38], [17, 140, 45]] : [])).map(([a, b, v]) => [a / D, b / D, v]) });
    post({ cmd: 'rate', v: shown ? rate : 0 }); showControls(); $('levels').querySelector('[aria-pressed=true]').scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }
  const setRate = r => { if (rate) lastRate = rate; rate = r; post({ cmd: 'rate', v: shown ? r : 0 }); showControls(); };
  const hit = (el, fn) => $(el).addEventListener('click', e => { const b = e.target.closest('button'); if (b) fn(b.dataset, b); });
  hit('levels', d => load(d.l)); hit('views', d => { view = d.view; lutDirty = fresh = true; showControls(); }); hit('tools', d => { tool = d.tool; showControls(); }); hit('speeds', d => setRate(+d.rate));
  hit('win', d => { if (d.go === 'stay') $('win').hidden = true; else load(d.go); });
  $('dials').addEventListener('input', e => { const k = e.target.id.slice(3), v = +e.target.value; dials[k] = v; $('v-' + k).textContent = DIALS.find(d => d[0] === k)[5](v); post({ cmd: 'set', k, v: k === 'co2' ? 2 ** v : v }); });
  $('reset').addEventListener('click', () => { if (PRESETS[preset][1] === undefined || Object.keys(PRESETS[preset][2]).length) preset = 2; load(''); });
  $('preset').addEventListener('change', e => { preset = +e.target.value; load(''); });
  $('restart').addEventListener('click', () => load(level.id)); $('hintbtn').addEventListener('click', () => { hints++; showControls(); });
  $('clouds').addEventListener('input', e => { cloudy = e.target.value / 100; store.set('clouds', cloudy); fresh = true; });
  $('flat').addEventListener('click', () => { flat = !flat; zoom = 1; if (flat) lat0 = 0; showControls(); });
  const doZoom = f => { zoom = clamp(zoom * f, flat ? 1 : 0.8, 6); }; $('in').addEventListener('click', () => doZoom(1.35)); $('out').addEventListener('click', () => doZoom(1 / 1.35));

  // ---------- projection ----------
  let W = 0, H = 0, R = 1;
  const radius = () => { R = flat ? Math.min(W / (2 * PI), H / PI) * zoom : Math.min(W, H) * 0.47 * zoom; if (flat) lat0 = clamp(lat0, -Math.max(0, PI / 2 - H / 2 / R), Math.max(0, PI / 2 - H / 2 / R)); };
  function project(lat, lon) { // x, y and whether it faces the viewer
    const l = lon - lon0; if (flat) { const x = W / 2 + wrap(l) * R; return [x, H / 2 - (lat - lat0) * R, 1]; }
    const c = Math.cos(lat), s = Math.sin(lat), cl = Math.cos(l), c0 = Math.cos(lat0), s0 = Math.sin(lat0);
    return [W / 2 + R * c * Math.sin(l), H / 2 - R * (c0 * s - s0 * c * cl), s0 * s + c0 * c * cl];
  }
  function unproject(x, y) {
    if (flat) { const la = lat0 - (y - H / 2) / R, lo = (x - W / 2) / R; return Math.abs(la) > PI / 2 || Math.abs(lo) > PI ? null : { lat: la, lon: wrap(lo + lon0) }; }
    const a = (x - W / 2) / R, b = -(y - H / 2) / R, q = 1 - a * a - b * b; if (q < 0) return null; const z = Math.sqrt(q), c0 = Math.cos(lat0), s0 = Math.sin(lat0);
    return { lat: Math.asin(clamp(b * c0 + z * s0, -1, 1)), lon: wrap(lon0 + Math.atan2(a, z * c0 - b * s0)) };
  }
  const cellOf = (lat, lon) => clamp(Math.floor((lat / PI + 0.5) * NY), 0, NY - 1) * NX + ((Math.floor(lon / (2 * PI) * NX) % NX) + NX) % NX;
  function sample(f, lat, lon) { const x = (lon / (2 * PI) * NX - 0.5 + 2 * NX) % NX, y = clamp((lat / PI + 0.5) * NY - 0.5, 0, NY - 1.001), i = x | 0, j = y | 0, e = (i + 1) % NX, a = x - i, b = y - j; return (f[j * NX + i] * (1 - a) + f[j * NX + e] * a) * (1 - b) + (f[(j + 1) * NX + i] * (1 - a) + f[(j + 1) * NX + e] * a) * b; }

  // ---------- pointer and keys ----------
  const touch = new Map(); let pinch = 0, moved = 0;
  const pos = e => { const r = cv.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
  const rotate = (dx, dy) => { lon0 = wrap(lon0 - dx / R / (flat ? 1 : Math.max(0.35, Math.cos(lat0)))); lat0 = clamp(lat0 + dy / R, -PI / 2, PI / 2); };
  cv.addEventListener('pointerdown', e => {
    const p = pos(e); touch.set(e.pointerId, p); moved = 0; vx = vy = 0; try { cv.setPointerCapture(e.pointerId); } catch { }
    const at = unproject(...p); if (touch.size > 1) { brush = null; pinch = 0; return; }
    if (tool === 'storm' && at) { post({ cmd: 'storm', lat: at.lat, lon: at.lon, v: 28 }); spot = at; fresh = true; } else if (tool !== 'probe' && at) brush = { ...at, dx: 0, dy: 0, x: p[0], y: p[1] };
  });
  cv.addEventListener('pointermove', e => {
    const was = touch.get(e.pointerId); if (!was) return; const p = pos(e); touch.set(e.pointerId, p); const dx = p[0] - was[0], dy = p[1] - was[1]; moved += Math.abs(dx) + Math.abs(dy);
    if (touch.size > 1) { const [a, b] = [...touch.values()], d = Math.hypot(a[0] - b[0], a[1] - b[1]); if (pinch) doZoom(d / pinch); pinch = d; rotate(dx / 2, dy / 2); return; }
    if (brush) { const at = unproject(...p); if (at) { Object.assign(brush, at); brush.dx = clamp(brush.dx + dx * 0.4, -14, 14); brush.dy = clamp(brush.dy - dy * 0.4, -14, 14); } brush.x = p[0]; brush.y = p[1]; return; }
    if (tool === 'storm') return; rotate(dx, dy); vx = dx; vy = dy;
  });
  const lift = e => { if (!touch.has(e.pointerId)) return; const p = touch.get(e.pointerId); touch.delete(e.pointerId); if (brush) { spot = { lat: brush.lat, lon: brush.lon }; brush = null; } else if (moved < 7 && tool === 'probe' && e.type === 'pointerup') { const at = unproject(...p); if (at) { spot = at; readouts(); } vx = vy = 0; } };
  cv.addEventListener('pointerup', lift); cv.addEventListener('pointercancel', lift);
  cv.addEventListener('wheel', e => { if (!e.ctrlKey && document.activeElement !== cv && !touch.size && moved === 0 && !cv.matches(':focus')) return; e.preventDefault(); doZoom(Math.exp(-e.deltaY * 0.0015)); }, { passive: false });
  cv.addEventListener('keydown', e => {
    const d = { ArrowLeft: [40, 0], ArrowRight: [-40, 0], ArrowUp: [0, 40], ArrowDown: [0, -40] }[e.key];
    if (d) rotate(...d); else if (e.key === '+' || e.key === '=') doZoom(1.2); else if (e.key === '-') doZoom(1 / 1.2); else if (e.key === ' ') setRate(rate ? 0 : lastRate); else if (e.key === 'Enter') { spot = { lat: lat0, lon: lon0 }; readouts(); } else return; e.preventDefault();
  });

  // ---------- shader ----------
  const VS = '#version 300 es\nin vec2 p;void main(){gl_Position=vec4(p,0.,1.);}';
  const FS = `#version 300 es
precision highp float;out vec4 col;uniform vec2 res;uniform float R,lat0,lon0,time,flatMap,mode,lo,hi,line,seaOnly,cloudy;uniform vec3 sun;uniform sampler2D baseT,A,B,lut;
const float PI=3.14159265;
float h3(vec3 p){p=fract(p*vec3(.1031,.1030,.0973));p+=dot(p,p.yxz+33.33);return fract((p.x+p.y)*p.z);}
float vn(vec3 p){vec3 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);return mix(mix(mix(h3(i),h3(i+vec3(1,0,0)),f.x),mix(h3(i+vec3(0,1,0)),h3(i+vec3(1,1,0)),f.x),f.y),mix(mix(h3(i+vec3(0,0,1)),h3(i+vec3(1,0,1)),f.x),mix(h3(i+vec3(0,1,1)),h3(i+vec3(1,1,1)),f.x),f.y),f.z);}
float fbm(vec3 p){float s=0.,a=.5;for(int i=0;i<5;i++){s+=a*vn(p);p=p*2.07+7.1;a*=.5;}return s;}
vec4 cubS(sampler2D t,vec2 uv,vec2 s){vec2 c=uv*s-.5,f=fract(c);c-=f;vec2 f2=f*f,f3=f2*f,w0=(1.-f)*(1.-f)*(1.-f)/6.,w1=(4.-6.*f2+3.*f3)/6.,w3=f3/6.,w2=1.-w0-w1-w3,g0=w0+w1,g1=w2+w3,a=(c-.5+w1/g0)/s,b=(c+1.5+w3/g1)/s;return g0.y*(g0.x*texture(t,a)+g1.x*texture(t,vec2(b.x,a.y)))+g1.y*(g0.x*texture(t,vec2(a.x,b.y))+g1.x*texture(t,b));}
vec4 cub(sampler2D t,vec2 uv){return cubS(t,uv,vec2(${NX}.,${NY}.));}
vec3 sph(vec2 l){return vec3(cos(l.y)*cos(l.x),cos(l.y)*sin(l.x),sin(l.y));}
void main(){vec2 q=(gl_FragCoord.xy-res*.5)/R;float rim=1.,edge=1.;vec2 ll;
 if(flatMap>.5){ll=vec2(q.x+lon0,q.y+lat0);if(abs(ll.y)>PI*.5||abs(q.x)>PI){col=vec4(0);return;}}
 else{float r2=dot(q,q),r=sqrt(r2);if(r2>1.){float a=exp(-(r-1.)*16.)*.55;float lit=clamp(dot(vec3(q/r,0.),vec3(0.))+.8,0.,1.);col=vec4(vec3(.42,.68,.95)*a*lit,a*lit);return;}
  float z=sqrt(1.-r2);edge=smoothstep(1.,1.-2.5/R,r);rim=z;ll=vec2(lon0+atan(q.x,z*cos(lat0)-q.y*sin(lat0)),asin(clamp(q.y*cos(lat0)+z*sin(lat0),-1.,1.)));}
 vec3 n=sph(ll);vec2 uv=vec2(ll.x/(2.*PI),ll.y/PI+.5);
 float lod=max(0.,log2(1024./(6.283*R)));vec4 b=textureLod(baseT,uv,lod);vec4 a=cub(A,uv),d=cub(B,uv);
 float up=dot(n,sun),dayl=smoothstep(-.12,.22,up);
 vec3 c=b.rgb;float shore=lod<.5?cubS(baseT,uv,vec2(1024.,512.)).a:b.a;
 float sn=0.;if(b.a>.5&&d.g>.8)sn=smoothstep(2.,16.,d.g+(fbm(n*45.)-.48)*min(d.g,30.)*2.2);c=mix(c,vec3(.95,.97,1.),sn*.92);
 float ic=smoothstep(.25,.65,d.r+(vn(n*60.)-.5)*.35)*(1.-step(.5,b.a));c=mix(c,vec3(.86,.93,.97),ic*.95);
 if(mode<.5){
  vec2 w=d.ba;vec3 east=vec3(-sin(ll.x),cos(ll.x),0.),nor=vec3(-sin(ll.y)*cos(ll.x),-sin(ll.y)*sin(ll.x),cos(ll.y));vec3 fl=(east*w.x+nor*w.y)*.011;
  float t1=fract(time),t2=fract(time+.5);float n1=fbm((n-fl*t1)*vec3(13.,13.,19.)+floor(time)*3.7),n2=fbm((n-fl*t2)*vec3(13.,13.,19.)+floor(time+.5)*3.7+50.);
  float ns=mix(n2,n1,1.-abs(2.*t1-1.));
  float thick=clamp(a.b*.45+a.a*.05,0.,1.);float k=smoothstep(.5,1.,a.g+(ns-.48)*1.9)*(.72+.28*thick)*cloudy;
  float spec=b.a<.5?pow(max(0.,dot(n,normalize(sph(vec2(lon0,lat0))+sun))),50.)*.22*dayl*(1.-ic)*(1.-flatMap):0.;c+=spec;
  vec3 night=c*vec3(.24,.32,.48)+vec3(.012,.02,.04);vec3 day=c*(.62+.55*clamp(up,0.,1.));vec3 g=mix(night,day,dayl);
  vec3 wh=mix(vec3(.30,.36,.48),mix(vec3(.80,.84,.89),vec3(1.),thick)*(.72+.34*clamp(up,0.,1.)),dayl);
  c=mix(g,wh,k*.93);
 }else{
  float v=a.r;vec3 f=texture(lut,vec2(clamp((v-lo)/(hi-lo),.003,.997),.5)).rgb;if(seaOnly>.5&&b.a>.5)f=vec3(.30,.33,.33)+.12*c;
  if(line>.0){float x=v/line,fw=max(fwidth(x),1e-4);float l=1.-smoothstep(.6,1.5,abs(fract(x-.5)-.5)/fw);f=mix(f,vec3(.09,.14,.17),l*.55);}
  f*=mix(.72,1.,dayl);float fs=max(fwidth(shore),.02);
  c=mix(f,vec3(.07,.11,.14),(1.-smoothstep(.5,1.3,abs(shore-.5)/fs))*.85);
 }
 if(flatMap<.5){float at=pow(1.-rim,3.);c=mix(c,vec3(.45,.70,.96)*(.25+.75*dayl),at*.55);}
 col=vec4(c*edge,edge);}`;
  const gc = $('gl'), gl = gc.getContext('webgl2', { premultipliedAlpha: true, antialias: false }); let U = {}, texA, texB, texL, bufA = new Float32Array(N * 4), bufB = new Float32Array(N * 4), lutDirty = true, fresh = false, map2d = null;
  const hex = h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16));
  const lutOf = v => { const c = v.stops.map(hex), l = new Uint8Array(256 * 4); for (let i = 0; i < 256; i++) { const f = i / 255 * (c.length - 1), a = Math.min(f | 0, c.length - 2); for (let j = 0; j < 3; j++) l[i * 4 + j] = mix(c[a][j], c[a + 1][j], f - a); l[i * 4 + 3] = 255; } return l; };

  function basePixels() { // land colour from vegetation and height, with hill shading; alpha marks land
    const w = E.coast.W, h = E.coast.H, bits = atob(E.coast.d), fw = E.fine.W, fh = E.fine.H, ht = GlobeSim.unpack(E.fine.height), vg = GlobeSim.unpack(E.fine.veg), px = new Uint8Array(w * h * 4);
    const at = (f, x, y) => { x = (x + fw) % fw; y = clamp(y, 0, fh - 1.001); const i = x | 0, j = y | 0, e = (i + 1) % fw, a = x - i, b = y - j; return (f[j * fw + i] * (1 - a) + f[j * fw + e] * a) * (1 - b) + (f[(j + 1) * fw + i] * (1 - a) + f[(j + 1) * fw + e] * a) * b; };
    for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) {
      const k = j * w + i, isLand = bits.charCodeAt(k >> 3) >> (i & 7) & 1, x = i / w * fw - 0.5, y = j / h * fh - 0.5, lat = Math.abs((j + 0.5) / h - 0.5) * 180, z = at(ht, x, y), v = at(vg, x, y); let c;
      if (isLand) {
        const cold = clamp((lat - 48) / 22, 0, 1), dry = [206, 172, 112], lush = [58, 112, 52], tundra = [122, 126, 92], green = [mix(lush[0], tundra[0], cold), mix(lush[1], tundra[1], cold), mix(lush[2], tundra[2], cold)], bare = [mix(dry[0], 150, cold), mix(dry[1], 144, cold), mix(dry[2], 124, cold)], t = clamp(v * 1.25, 0, 1);
        c = [0, 1, 2].map(n => mix(bare[n], green[n], t)); const hi = clamp(z / 5200, 0, 0.7); c = c.map((q, n) => mix(q, [150, 132, 112][n], hi));
        const s = clamp(1 + ((at(ht, x - 0.6, y + 0.6) - at(ht, x + 0.6, y - 0.6)) / 900) * 0.32, 0.6, 1.35); c = c.map(q => q * s);
      } else { const deep = clamp(lat / 80, 0, 1); c = [mix(14, 20, deep), mix(72, 58, deep), mix(124, 92, deep)]; }
      px.set([clamp(c[0], 0, 255), clamp(c[1], 0, 255), clamp(c[2], 0, 255), isLand ? 255 : 0], k * 4);
    }
    return { w, h, px };
  }
  const baseMap = basePixels();
  function setupGL() {
    if (!gl) return false; const sh = (t, s) => { const x = gl.createShader(t); gl.shaderSource(x, s); gl.compileShader(x); if (!gl.getShaderParameter(x, gl.COMPILE_STATUS)) throw Error(gl.getShaderInfoLog(x)); return x; };
    const p = gl.createProgram(); gl.attachShader(p, sh(gl.VERTEX_SHADER, VS)); gl.attachShader(p, sh(gl.FRAGMENT_SHADER, FS)); gl.linkProgram(p); gl.useProgram(p); gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW); gl.enableVertexAttribArray(0); gl.bindAttribLocation(p, 0, 'p'); gl.vertexAttribPointer(gl.getAttribLocation(p, 'p'), 2, gl.FLOAT, false, 0, 0);
    for (const n of ['res', 'R', 'lat0', 'lon0', 'time', 'flatMap', 'mode', 'lo', 'hi', 'line', 'seaOnly', 'cloudy', 'sun', 'baseT', 'A', 'B', 'lut']) U[n] = gl.getUniformLocation(p, n);
    const tex = (u, f) => { const t = gl.createTexture(); gl.activeTexture(gl.TEXTURE0 + u); gl.bindTexture(gl.TEXTURE_2D, t); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, f); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR); return t; };
    tex(0, gl.LINEAR_MIPMAP_LINEAR); gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, baseMap.w, baseMap.h, 0, gl.RGBA, gl.UNSIGNED_BYTE, baseMap.px); gl.generateMipmap(gl.TEXTURE_2D);
    texA = tex(1, gl.LINEAR); texB = tex(2, gl.LINEAR); texL = tex(3, gl.LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    ['baseT', 'A', 'B', 'lut'].forEach((n, i) => gl.uniform1i(U[n], i)); return true;
  }
  let useGL = false; try { useGL = setupGL(); } catch (e) { console.warn('Globe shader unavailable, drawing a flat map', e.message); }
  if (!useGL) { flat = true; $('flat').hidden = true; map2d = document.createElement('canvas'); map2d.width = 384; map2d.height = 192; }
  const value = (v, c) => v.f ? o[v.f][c] : Math.hypot(o[v.wind[0]][c], o[v.wind[1]][c]);
  function upload() {
    const v = VIEWS[view], q = v.stops;
    for (let c = 0; c < N; c++) { const a = c * 4; bufA[a] = q ? value(v, c) : 0; bufA[a + 1] = o.cloud[c]; bufA[a + 2] = o.cloudHi[c]; bufA[a + 3] = o.rain[c]; bufB[a] = o.ice[c]; bufB[a + 1] = Math.min(20, o.snow[c]); bufB[a + 2] = o.u5[c]; bufB[a + 3] = o.v5[c]; }
    for (const [u, t, b] of [[1, texA, bufA], [2, texB, bufB]]) { gl.activeTexture(gl.TEXTURE0 + u); gl.bindTexture(gl.TEXTURE_2D, t); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, NX, NY, 0, gl.RGBA, gl.FLOAT, b); }
    if (lutDirty && q) { gl.activeTexture(gl.TEXTURE3); gl.bindTexture(gl.TEXTURE_2D, texL); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 256, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, lutOf(v)); lutDirty = false; }
  }
  function flatFallback() { // no graphics card: colour a small map and stretch it
    const w = 384, h = 192, x = map2d.getContext('2d'), im = x.createImageData(w, h), v = VIEWS[view], l = v.stops && lutOf(v);
    for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) { const lat = (0.5 - (j + 0.5) / h) * PI, lon = (i + 0.5) / w * 2 * PI, q = (j * w + i) * 4, m = ((baseMap.h - 1 - Math.floor((j + 0.5) / h * baseMap.h)) * baseMap.w + Math.floor((i + 0.5) / w * baseMap.w)) * 4, c = cellOf(lat, lon); let r = [baseMap.px[m], baseMap.px[m + 1], baseMap.px[m + 2]]; if (l && !(v.sea && baseMap.px[m + 3])) { const s = v.f ? sample(o[v.f], lat, lon) : Math.hypot(sample(o[v.wind[0]], lat, lon), sample(o[v.wind[1]], lat, lon)), k = clamp((s - v.lo) / (v.hi - v.lo), 0, 1) * 255 | 0; r = r.map((b, n) => mix(b, l[k * 4 + n], 0.8)); } else { const s = o.snow[c] > 8 || o.ice[c] > 0.4 ? 0.9 : 0, cl = clamp(sample(o.cloud, lat, lon) * 1.6 - 0.75, 0, 0.9) * cloudy; r = r.map(b => mix(mix(b, 240, s), 250, l ? 0 : cl)); } im.data.set([...r, 255], q); }
    x.putImageData(im, 0, 0);
  }
  const size = new ResizeObserver(() => { const r = cv.getBoundingClientRect(), d = Math.min(2, devicePixelRatio || 1); W = r.width; H = r.height; if (!W) return; cv.width = Math.round(W * d); cv.height = Math.round(H * d); g.setTransform(d, 0, 0, d, 0, 0); const q = Math.min(d, 1.5); gc.width = Math.round(W * q); gc.height = Math.round(H * q); if (o) readouts(); });

  // ---------- overlay drawing ----------
  const dots = Array.from({ length: 1500 }, () => ({ la: 0, lo: 0, a: 1e9, n: 0, t: new Float32Array(16) }));
  function streaks(dt) {
    const hi = view === 'jet', U5 = hi ? o.uj : o.u, V5 = hi ? o.vj : o.v, k = (hi ? 0.0045 : 0.011) / Math.sqrt(zoom), dim = view === 'sky' ? 0.42 : 0.85, bright = view === 'slp' || view === 'temp' || view === 'rain';
    const count = Math.min(dots.length, Math.round(W * H / 420)), fast = new Path2D(), slow = new Path2D();
    for (let n = 0; n < count; n++) {
      const p = dots[n]; p.a += dt;
      if (p.a > 2.6 || p.n === 0) { const at = unproject(Math.random() * W, Math.random() * H); if (!at) { p.n = 0; p.a = 9; continue; } p.la = at.lat; p.lo = at.lon; p.a = p.a > 8 ? Math.random() * 2 : 0; p.n = 1; p.t[0] = p.la; p.t[1] = p.lo; continue; }
      const u = sample(U5, p.la, p.lo), v = sample(V5, p.la, p.lo); p.la = clamp(p.la + v * dt * k, -1.55, 1.55); p.lo = wrap(p.lo + u * dt * k / Math.max(0.08, Math.cos(p.la)));
      p.t.copyWithin(2, 0, 14); p.t[0] = p.la; p.t[1] = p.lo; p.n = Math.min(8, p.n + 1); const path = u * u + v * v > (hi ? 700 : 60) ? fast : slow; let on = false, lx = 0;
      for (let q = 0; q < p.n; q++) { const [x, y, z] = project(p.t[q * 2], p.t[q * 2 + 1]); if (z < 0.04 || (on && Math.abs(x - lx) > 60)) break; if (on) path.lineTo(x, y); else path.moveTo(x, y); on = true; lx = x; }
    }
    g.lineCap = 'round'; const ink = bright ? '20,35,45' : '255,255,255'; g.strokeStyle = `rgba(${ink},${dim * 0.55})`; g.lineWidth = 1; g.stroke(slow); g.strokeStyle = `rgba(${ink},${dim})`; g.lineWidth = 1.7; g.stroke(fast);
  }
  function text(t, x, y, al = 'center', sz = 14) { g.font = `600 ${sz}px Barlow,sans-serif`; g.textAlign = al; g.lineJoin = 'round'; g.lineWidth = 4; g.strokeStyle = 'rgba(16,28,38,.8)'; g.strokeText(t, x, y); g.fillStyle = '#fff'; g.fillText(t, x, y); }
  const cat = v => v < 18 ? 'Depression' : v < 33 ? 'Tropical storm' : 'Category ' + (v < 43 ? 1 : v < 50 ? 2 : v < 58 ? 3 : v < 70 ? 4 : 5);
  function storms(now) {
    for (const s of o.storms) {
      g.beginPath(); let on = false, lx = 0; for (const [la, lo] of s.track) { const [x, y, z] = project(la, lo); if (z < 0.05 || Math.abs(x - lx) > 200 && on) { on = false; continue; } if (on) g.lineTo(x, y); else g.moveTo(x, y); on = true; lx = x; } g.strokeStyle = '#ffd21f'; g.lineWidth = 2; g.setLineDash([2, 5]); g.stroke(); g.setLineDash([]);
      const [x, y, z] = project(s.lat, s.lon); if (z < 0.08) continue; const r = clamp(R * 0.075 * (0.7 + s.v / 110), 11, 90), dir = Math.sign(s.lat * (o.spin || 1)) || 1, sq = flat ? 1 : Math.max(0.35, z);
      g.save(); g.translate(x, y); if (!flat) { const a = Math.atan2(y - H / 2, x - W / 2); g.rotate(a); g.scale(sq, 1); g.rotate(-a); } g.rotate(-dir * now * (0.5 + s.v / 45));
      const gr = g.createRadialGradient(0, 0, r * 0.1, 0, 0, r); gr.addColorStop(0, 'rgba(255,255,255,.95)'); gr.addColorStop(0.45, 'rgba(240,245,250,.8)'); gr.addColorStop(1, 'rgba(230,238,246,0)'); g.fillStyle = gr; g.beginPath(); g.arc(0, 0, r * 0.8, 0, 7); g.fill();
      g.strokeStyle = 'rgba(255,255,255,.92)'; g.lineCap = 'round'; for (let arm = 0; arm < 3; arm++) { g.beginPath(); for (let q = 0; q <= 14; q++) { const t = q / 14, a = arm * 2.094 - dir * -t * 3.1, rr = r * (0.2 + 0.95 * t); g[q ? 'lineTo' : 'moveTo'](Math.cos(a) * rr, Math.sin(a) * rr); } g.lineWidth = r * 0.13; g.globalAlpha = 0.75; g.stroke(); } g.globalAlpha = 1;
      if (s.v > 32) { g.fillStyle = '#16324a'; g.beginPath(); g.arc(0, 0, Math.max(2, r * 0.1), 0, 7); g.fill(); } g.restore();
      text(cat(s.v), x, y - r - 5); if (zoom > 1.3 || W > 700) text(F.speed(s.v), x, y + r + 15);
    }
  }
  function highsLows() {
    const p = o.slp, put = []; for (let j = 5; j < NY - 5; j++) for (let i = 0; i < NX; i++) { const c = j * NX + i; if (o.zs[c] > 900) continue; let hi = true, lo = true, sum = 0, n = 0; const wide = Math.min(8, Math.round(3 / Math.cos((j + 0.5 - NY / 2) * PI / NY))); for (let a = -3; a <= 3 && (hi || lo); a++) for (let b = -wide; b <= wide; b++) { if (!a && !b) continue; const v = p[(j + a) * NX + (i + b + NX) % NX]; if (v >= p[c]) hi = false; if (v <= p[c]) lo = false; sum += v; n++; } if (hi && p[c] - sum / n > 3) put.push([c, 'H']); if (lo && sum / n - p[c] > 3) put.push([c, 'L']); }
    for (const [c, t] of put) { const [x, y, z] = project(((c / NX | 0) + 0.5) / NY * PI - PI / 2, (c % NX + 0.5) / NX * 2 * PI); if (z < 0.15) continue; g.font = '700 26px "Barlow Semi Condensed",sans-serif'; g.textAlign = 'center'; g.lineWidth = 4; g.strokeStyle = '#fffdf3'; g.strokeText(t, x, y + 9); g.fillStyle = t === 'H' ? '#123f86' : '#8e1f16'; g.fillText(t, x, y + 9); }
  }
  function graticule() { g.strokeStyle = 'rgba(255,255,255,.22)'; g.lineWidth = 1; for (const la of [0, 23.4, -23.4]) { g.beginPath(); let on = false, lx = 0; g.setLineDash(la ? [3, 6] : []); for (let q = 0; q <= 120; q++) { const [x, y, z] = project(la / D, lon0 - PI + q / 120 * 2 * PI + 1e-6); if (z < 0.01 || on && Math.abs(x - lx) > 80) { on = false; if (z < 0.01) continue; } if (on) g.lineTo(x, y); else g.moveTo(x, y); on = true; lx = x; } g.stroke(); } g.setLineDash([]); }

  let cloudClock = 0;
  function draw(dt, now) {
    radius(); g.clearRect(0, 0, W, H); if (!o) return;
    cloudClock += dt * clamp(rate / 6, 0, 2) * 0.22;
    if (useGL) {
      if (fresh || lutDirty) upload(); const v = VIEWS[view], k = gc.width / W, sd = o.sub[1], sl = o.sub[0]; gl.viewport(0, 0, gc.width, gc.height);
      gl.uniform2f(U.res, gc.width, gc.height); gl.uniform1f(U.R, R * k); gl.uniform1f(U.lat0, lat0); gl.uniform1f(U.lon0, lon0); gl.uniform1f(U.time, cloudClock % 997); gl.uniform1f(U.flatMap, flat ? 1 : 0); gl.uniform1f(U.mode, v.stops ? 1 : 0); gl.uniform1f(U.lo, v.lo || 0); gl.uniform1f(U.hi, v.hi || 1); gl.uniform1f(U.line, v.line || 0); gl.uniform1f(U.seaOnly, v.sea || 0); gl.uniform1f(U.cloudy, cloudy); gl.uniform3f(U.sun, Math.cos(sd) * Math.cos(sl), Math.cos(sd) * Math.sin(sl), Math.sin(sd));
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    } else { if (fresh) flatFallback(); const w = 2 * PI * R, h = PI * R, y = H / 2 - (PI / 2 - lat0) * R; g.imageSmoothingEnabled = true; g.save(); g.beginPath(); g.rect(W / 2 - w / 2, 0, w, H); g.clip(); for (let x = W / 2 + wrap(-lon0) * R - w; x < W; x += w) g.drawImage(map2d, x, y, w + 1, h); g.restore(); }
    fresh = false; graticule(); if (!still) streaks(rate ? dt : dt * 0.25); if (view === 'slp') highsLows(); storms(rate ? now : 0);
    const [x, y, z] = project(spot.lat, spot.lon); if (z > 0.03) { g.strokeStyle = '#17232b'; g.lineWidth = 6; g.beginPath(); g.arc(x, y, 9, 0, 7); g.stroke(); g.strokeStyle = '#ffd21f'; g.lineWidth = 3; g.stroke(); }
    if (brush) { g.strokeStyle = '#ffd21f'; g.lineWidth = 2; g.beginPath(); g.arc(brush.x, brush.y, R * 1100 / 6371, 0, 7); g.stroke(); if (tool === 'push') { g.beginPath(); g.moveTo(brush.x, brush.y); g.lineTo(brush.x + brush.dx * 5, brush.y - brush.dy * 5); g.lineWidth = 4; g.stroke(); } }
  }

  // ---------- readings ----------
  const compass = (u, v) => ['north', 'northeast', 'east', 'southeast', 'south', 'southwest', 'west', 'northwest'][Math.round(((Math.atan2(-u, -v) * D + 360) % 360) / 45) % 8];
  const coord = (la, lo) => Math.round(Math.abs(la * D)) + '°' + (la < 0 ? 'S' : 'N') + ' ' + Math.round(Math.abs(wrap(lo) * D)) + '°' + (wrap(lo) < 0 ? 'W' : 'E');
  function place(p) { let best = null, bd = 9; for (const q of PLACES) { const d = Math.acos(clamp(Math.sin(p.lat) * Math.sin(q[1]) + Math.cos(p.lat) * Math.cos(q[1]) * Math.cos(p.lon - q[2]), -1, 1)); if (d < bd) { bd = d; best = q[0]; } } return bd < 0.24 ? (bd < 0.05 ? best : 'near ' + best) : coord(p.lat, p.lon); }
  function here() {
    const { lat, lon } = spot, S = f => sample(f, lat, lon), h = PI / NY, f = 2 * GlobeSim.OMEGA * o.spin * Math.sin(lat), la = clamp(lat, -1.45, 1.45);
    const px = (sample(o.slp, la, lon + h) - sample(o.slp, la, lon - h)) * 100 / (2 * h * 6.371e6 * Math.cos(la)), py = (sample(o.slp, la + h, lon) - sample(o.slp, la - h, lon)) * 100 / (2 * h * 6.371e6);
    const u = S(o.u), v = S(o.v), c = cellOf(lat, lon), dr = S(o.drag); return { lat, lon, c, u, v, f, spd: Math.hypot(u, v), P: [-px / 1.2, -py / 1.2], C: [f * v, -f * u], Fr: [-dr * u, -dr * v], slp: S(o.slp), temp: S(o.temp), uj: S(o.uj), vj: S(o.vj), rh: S(o.rh), cloud: S(o.cloud), rain: S(o.rain), ground: o.ground[c], land: land[c] > 0.5, ice: o.ice[c], snow: o.snow[c], high: o.zs[c] > 1200 };
  }
  const stormNear = p => o.storms.find(s => Math.hypot(s.lat - p.lat, wrap(s.lon - p.lon) * Math.cos(p.lat)) < 0.14);
  function explain(p) {
    const st = stormNear(p), Pm = Math.hypot(...p.P), Cm = Math.hypot(...p.C), north = p.lat > 0, dir = p.spd < 2 ? '' : compass(p.u, p.v), t = Math.abs(p.lat * D);
    if (st) { const e = st.env, why = e.land ? 'It is over land, cut off from warm water, and is dying.' : e.sst < 26 ? 'The water here is too cool to feed it.' : e.spin < 0.3 ? 'There is too little Coriolis here to keep it turning.' : e.shear > 15 ? 'Strong wind shear is tearing it apart.' : 'Warm water is feeding it, and winds aloft are light enough to leave it standing.'; return `${cat(st.v)}, winds ${F.speed(st.v)}, over ${F.temp(e.sst)} water with ${F.speed(e.shear)} of shear. ${why}`; }
    if (Math.abs(o.spin) < 0.08) return `With almost no spin, nothing bends the wind. Air simply flows from high pressure toward low${dir ? `, here from the ${dir}` : ''}.`;
    if (p.high) return 'High ground reaches well into the atmosphere here, so the air is thin and cold and the wind has to bend around or climb over.';
    if (p.rain > 12) return t < 25 ? 'Heavy tropical rain. Moist winds meet here, rise and condense, and the heat released pulls in more air.' : 'Heavy rain or snow along a storm track, where warm moist air is riding up over colder air.';
    if (p.spd < 2.5) return p.slp > 1018 ? 'Light winds under high pressure. Air is sinking here, which warms it and clears the sky.' : 'Light winds. Pressure is nearly even across this area.';
    if (Cm < Pm * 0.35) return `Close to the equator Coriolis is weak, so air flows almost straight from high to low pressure. The wind here is from the ${dir}.`;
    if (t < 28 && p.u < -2 && o.spin > 0) return `Trade wind from the ${dir}. Air heading for the equator is bent west by the planet's spin.`;
    if (t < 28 && p.u > 2 && o.spin < 0) return `Trade wind from the ${dir}. Earth is spinning backward, so air heading for the equator is bent east.`;
    const right = north === (o.spin > 0); return `Wind from the ${dir}. Pressure pushes the air toward the low, Coriolis bends it to the ${right ? 'right' : 'left'}, and the two nearly cancel, so it blows along the pressure lines and circles the low.`;
  }
  function readouts() {
    if (!o || !W) return; const p = here(), set = (k, v) => $('r-' + k).textContent = v;
    const nm = place(p); $('where').textContent = nm[0].toUpperCase() + nm.slice(1); $('say').textContent = explain(p);
    set('temp', F.temp(p.temp)); set('slp', p.slp.toFixed(0) + ' hPa'); set('wind', p.spd < 0.5 ? 'Calm' : F.speed(p.spd) + ' from ' + compass(p.u, p.v)); const j = Math.hypot(p.uj, p.vj); set('jet', F.speed(j) + ' from ' + compass(p.uj, p.vj)); set('shear', F.speed(Math.hypot(p.uj - p.u, p.vj - p.v)));
    set('rh', F.pct(p.rh)); set('cloud', F.pct(100 * p.cloud) + ', ' + F.rain(Math.max(0, p.rain)) + ' a day'); set('ground', (p.land ? p.snow > 8 ? 'Snow, ' : 'Land, ' : p.ice > 0.5 ? 'Sea ice, ' : 'Sea, ') + F.temp(p.ground));
    $('clock').innerHTML = `${dateText(o.doy)}<br><span style="font-size:16px">Day ${Math.floor(o.time / 86400) + 1}, planet average ${F.temp(o.mean)}</span>`;
    if (!level || !level.lock.includes('doy')) { const el = slider('doy'); if (document.activeElement !== el) { el.value = o.doy; $('v-doy').textContent = dateText(o.doy); } }
    arrows(p); zonal();
    if (level) { const v = seen ?? 0, f = F[level.unit]; $('gtext').textContent = level.label + ': ' + f(v) + ' of ' + f(level.target); $('gbar').style.width = clamp(v / level.target * 100, 0, 100) + '%'; $('gheld').textContent = days.toFixed(1) + ' days'; $('gnote').textContent = base.lost || `3 stars within ${level.par} days`; }
  }
  function arrows(p) {
    const el = $('arrows'), w = el.clientWidth || 300, h = 210, cx = w / 2, cy = h / 2, per = 3600, list = [['Pressure push', p.P, '--hot'], ['Coriolis', p.C, '--wet'], ['Friction', p.Fr, '--soft']], m = Math.max(...list.map(l => Math.hypot(...l[1])), 1e-5), L = 74;
    const arrow = (dx, dy, c, t, wd) => { const n = Math.hypot(dx, dy); if (n < 5) return ''; const ux = dx / n, uy = dy / n, x = cx + dx, y = cy - dy, tx = clamp(x + ux * 10, 4, w - 4), side = Math.abs(ux) < 0.35 ? 'middle' : ux > 0 ? 'start' : 'end'; return `<path d="M${cx} ${cy}L${x - ux * 7} ${y + uy * 7}" stroke="var(${c})" stroke-width="${wd}"/><path d="M${x} ${y}l${-ux * 12 - uy * 6} ${uy * 12 - ux * 6}l${uy * 12} ${ux * 12}z" fill="var(${c})"/><text x="${tx}" y="${clamp(y - uy * 13 + 4, 13, h - 5)}" text-anchor="${side}">${t}</text>`; };
    const s = Math.min(1, p.spd / 12) * L; el.innerHTML = `<circle cx="${cx}" cy="${cy}" r="${L}" fill="none" stroke="var(--line)"/><text x="${w - 4}" y="14" text-anchor="end">North is up</text>` + list.map(([t, a, c]) => arrow(a[0] / m * L, a[1] / m * L, c, t, 4)).join('') + (p.spd > 0.5 ? arrow(p.u / p.spd * s, p.v / p.spd * s, '--ink', 'Wind', 7) : '');
    $('force').textContent = `Speed gained per hour: pressure ${F.speed(Math.hypot(...p.P) * per)}, Coriolis ${F.speed(Math.hypot(...p.C) * per)}, friction ${F.speed(Math.hypot(...p.Fr) * per)}. When they balance, the wind holds steady.`;
  }
  const band = f => Array.from({ length: NY }, (_, j) => { let t = 0; for (let i = 0; i < NX; i++) t += f[j * NX + i]; return t / NX; });
  function zonal() {
    const el = $('zonal'), w = el.clientWidth || 300, h = 330, L = 44, B = 40, lim = 60, x = u => L + (clamp(u, -lim, lim) + lim) / (2 * lim) * (w - L - 4), y = la => 6 + (90 - la) / 180 * (h - B - 6), path = a => a.map((u, j) => (j ? 'L' : 'M') + x(u).toFixed(1) + ' ' + y((j + 0.5) * 180 / NY - 90).toFixed(1)).join('');
    let s = ''; for (const la of [60, 30, 0, -30, -60]) s += `<path d="M${L} ${y(la)}H${w - 4}" stroke="var(--line)"/><text x="${L - 6}" y="${y(la) + 4}" text-anchor="end">${la ? Math.abs(la) + '°' + (la > 0 ? 'N' : 'S') : 'Equator'}</text>`.replace('Equator', '0°');
    s += `<path d="M${x(0)} 6V${h - B}" stroke="var(--ink)"/>`; for (const u of [-40, 40]) s += `<text x="${x(u)}" y="${h - B + 15}" text-anchor="middle">${F.speed(Math.abs(u))} ${u < 0 ? 'west' : 'east'}</text>`;
    const j = band(o.uj), sf = band(o.u); s += `<path d="${path(band(first.uj))}" fill="none" stroke="var(--soft)" stroke-width="1.5" stroke-dasharray="4 4"/><path d="${path(j)}" fill="none" stroke="var(--hot)" stroke-width="3"/><path d="${path(sf)}" fill="none" stroke="var(--wet)" stroke-width="3"/><g transform="translate(${L} ${h - 5})"><path d="M0 -4h18" stroke="var(--hot)" stroke-width="3"/><text x="23">Jet height</text><path d="M108 -4h18" stroke="var(--wet)" stroke-width="3"/><text x="131">Surface</text></g>`;
    el.innerHTML = s;
  }

  // ---------- challenges ----------
  function score() {
    if (!level) return; const t = o.time / 86400, was = prev ? prev.time / 86400 : 0; if (won) { seen = level.measure(o, base); return; } if (!base.lost) days = t; seen = level.measure(o, base);
    held = seen >= level.target ? held + Math.max(0, t - was) : 0; if (seen < level.target || held < level.hold || base.lost || t < 0.2) return;
    won = true; const st = level.stars(days), n = MS[MS.indexOf(level) + 1]; done[level.id] = Math.max(done[level.id] || 0, st); store.set('gdone', done);
    $('win').innerHTML = `<h2>${level.term}: solved in ${days.toFixed(1)} days <span aria-label="${st} of 3 stars">${'★'.repeat(st)}${'☆'.repeat(3 - st)}</span></h2><p>${say(level.why)}</p><div class="row"><button class="main" data-go="${n ? n.id : ''}">${n ? 'Next: ' + n.title : 'Free play'}</button><button data-go="stay">Keep watching</button></div>`; $('win').hidden = false; showControls();
  }

  // ---------- zoom in to the side view ----------
  function localDials() {
    const p = here(), c = p.c, sea0 = (() => { let best = c, bd = 1e9; for (let q = 0; q < N; q++) if (land[q] < 0.5) { const la = ((q / NX | 0) + 0.5) / NY * PI - PI / 2, lo = (q % NX + 0.5) / NX * 2 * PI, d = (la - p.lat) ** 2 + (wrap(lo - p.lon) * Math.cos(p.lat)) ** 2; if (d < bd) { bd = d; best = q; } } return best; })();
    let ax = 0, ay = 0; for (let b = -3; b <= 3; b++) for (let a = -3; a <= 3; a++) { const w = 0.5 - land[cellOf(clamp(p.lat + b * PI / NY, -1.5, 1.5), p.lon + a * PI / NY)]; ax -= a * w; ay -= b * w; } // points inland
    const n = Math.hypot(ax, ay) || 1, on = (p.u * ax + p.v * ay) / n, noon = Math.max(0, Math.cos(p.lat - o.sub[1])), zs = o.zs[c];
    return { air: p.temp + 0.0065 * zs, lapse: clamp((p.temp - o.t5[c]) / ((5200 - zs) / 1000 || 1), 4.5, 8.5), humidity: p.rh, sea: o.sst[sea0], wind: Math.sign(on || 1) * p.spd, shear: Math.hypot(p.uj - p.u, p.vj - p.v), sun: o.dials.sun * noon * (1 - 0.35 * p.cloud), hour: ((o.hour + (o.spin < 0 ? -1 : 1) * p.lon / (2 * PI) * 24) % 24 + 24) % 24 };
  }
  function mode(m) {
    shown = m === 'globe'; document.getElementById('world').hidden = !shown; document.getElementById('here').hidden = shown; weatherGame.show(!shown); if (booted) post({ cmd: 'rate', v: shown ? rate : 0 });
    for (const b of document.getElementById('modes').children) b.setAttribute('aria-pressed', b.dataset.mode === m); store.set('mode', m);
  }
  document.getElementById('modes').addEventListener('click', e => { const b = e.target.closest('button'); if (b) mode(b.dataset.mode); });
  $('open').addEventListener('click', () => { if (!o) return; const d = localDials(), h = d.hour; delete d.hour; mode('local'); weatherGame.load('', d, h, place(spot)); });
  document.getElementById('back').addEventListener('click', () => mode('globe'));

  // ---------- loop ----------
  let last = 0, told = 0;
  function frame(ms) {
    requestAnimationFrame(frame); const dt = Math.min(0.1, (ms - last) / 1000 || 0); last = ms; if (!shown || !W) return;
    if (!touch.size && (vx || vy) && !still) { rotate(vx, vy); vx *= 0.93; vy *= 0.93; if (Math.abs(vx) + Math.abs(vy) < 0.15) vx = vy = 0; }
    if (brush && o) { post({ cmd: 'paint', lat: brush.lat, lon: brush.lon, kind: tool, amt: dt * (tool === 'push' ? 0.8 : 2.2), size: 1100, du: brush.dx, dv: brush.dy }); brush.dx *= 0.97; brush.dy *= 0.97; }
    draw(dt, ms / 1000); if (o && ms - told > 300) { told = ms; readouts(); }
  }
  function restore(s) {
    if (!s || typeof s !== 'object') return; if (VIEWS[s.view]) view = s.view; if (PRESETS[s.preset]) preset = s.preset; if (SPEEDS.some(r => r[0] === s.rate)) rate = s.rate; if (s.spot && Number.isFinite(s.spot.lat) && Number.isFinite(s.spot.lon)) spot = s.spot; if (Number.isFinite(s.lon0) && Number.isFinite(s.lat0)) { lon0 = s.lon0; lat0 = s.lat0; }
    lutDirty = true; if (booted) { const keep = {}; for (const [k, , a, b] of DIALS) if (k !== 'doy' && s.dials && Number.isFinite(s.dials[k])) keep[k] = clamp(s.dials[k], a, b); load(s.level || '', keep); if (s.mode) mode(s.mode); }
  }
  window.globeGame = { state: () => ({ view, preset, rate, spot, lon0, lat0, dials: { ...dials }, level: level ? level.id : '', mode: shown ? 'globe' : 'local' }), restore, units() { showControls(); readouts(); }, get data() { return o; }, get won() { return won; }, localDials, load, mode, look(a, b, z) { lat0 = a / D; lon0 = b / D; zoom = z || zoom; }, spotAt(a, b) { spot = { lat: a / D, lon: b / D }; readouts(); }, gl: useGL, send: m => post(m) };
  mode((window.globeSaved && window.globeSaved.mode) || (store.get('mode') === 'local' ? 'local' : 'globe'));
  size.observe(cv); connect(() => { booted = true; load(''); if (window.globeSaved) restore(window.globeSaved); }); requestAnimationFrame(frame);
}
