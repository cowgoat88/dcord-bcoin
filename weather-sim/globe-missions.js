/* Globe challenges, same shape as missions.js. measure(o) reads a snapshot from globe-sim.js. Times are in days. */
(function (root) {
  'use strict';
  const NX = 96, NY = 48, D = 180 / Math.PI, lat = j => (j + 0.5) * 180 / NY - 90, w = j => Math.cos(lat(j) / D);
  const zonal = (f, j) => { let t = 0; for (let i = 0; i < NX; i++) t += f[j * NX + i]; return t / NX; };
  const M = {
    // Share of the deep lows in northern middle latitudes whose surface winds turn clockwise
    clockwise(o) {
      let a = 0, b = 0;
      for (let j = 32; j < 43; j++) for (let i = 0; i < NX; i++) {
        const c = j * NX + i, e = j * NX + (i + 1) % NX, x = j * NX + (i + NX - 1) % NX, p = o.slp[c], ring = (o.slp[j * NX + (i + 3) % NX] + o.slp[j * NX + (i + NX - 3) % NX] + o.slp[c + 2 * NX] + o.slp[c - 2 * NX]) / 4;
        if (ring - p < 4) continue; const z = (o.v[e] - o.v[x]) / (2 * w(j)) - (o.u[c + NX] - o.u[c - NX]) / 2; if (Math.abs(z) < 0.3) continue; a += w(j); if (z < 0) b += w(j);
      }
      return a ? 100 * b / a : 0;
    },
    jet(o) { let m = 0; for (let j = 4; j < NY - 4; j++) m = Math.max(m, zonal(o.uj, j)); return m; },
    rainLat(o) { let a = 0, b = 0; for (let j = 0; j < NY; j++) if (Math.abs(lat(j)) < 26) { const r = zonal(o.rain, j) ** 2 * w(j); a += r * lat(j); b += r; } return b ? a / b : 0; },
    seasonGap(o) { let n = 0, s = 0, q = 0; for (let j = NY / 2; j < NY; j++) { n += zonal(o.temp, j) * w(j); s += zonal(o.temp, NY - 1 - j) * w(j); q += w(j); } return Math.abs(n - s) / q; },
    ice(o) { let a = 0, b = 0; for (let j = 0; j < NY; j++) { a += zonal(o.ice, j) * w(j); b += w(j); } return 100 * a / b; }
  };
  const MISSIONS = [
    { id: 'swirl', title: 'Turn the storms around', term: 'Coriolis effect', start: 0, dials: {}, lock: ['tilt', 'sun', 'co2', 'sea', 'doy', 'mount'], par: 6, hold: 0.25, unit: 'pct', target: 75, label: 'Lows turning clockwise',
      brief: 'North of the equator, storms turn counter-clockwise. Make at least {pct:75} of the strong ones turn clockwise.',
      hints: ['Air rushes toward low pressure, but the planet turns underneath it, so the air misses and circles.', 'The direction of that miss depends on which way the planet spins.'],
      why: 'Air moving over a spinning planet bends to one side: right in the north, left in the south. Reversing the spin reversed the bend, so lows wound up the other way. The trade winds and jet streams flipped too.', measure: M.clockwise },
    { id: 'jet', title: 'Race the jet stream', term: 'Thermal wind', start: 0, dials: {}, lock: ['sun', 'co2', 'sea', 'doy', 'mount'], par: 14, hold: 1, unit: 'speed', target: 50, label: 'Average jet speed',
      brief: 'Push the average jet stream at any latitude to {speed:50}. The energy dials are fixed.',
      hints: ['Air drifting toward the pole moves closer to the axis and speeds up, like a skater pulling in their arms.', 'On a planet that turns more slowly, tropical air travels farther toward the pole before it is bent aside.'],
      why: 'With a slower spin, warm tropical air traveled farther toward the poles before Coriolis bent it east. That gave it longer to speed up, so the jets grew stronger and moved toward the poles.', measure: M.jet },
    { id: 'rain', title: 'Move the rain belt', term: 'Intertropical convergence zone', start: 0, dials: {}, lock: ['spin', 'sun', 'co2', 'sea', 'mount'], par: 20, hold: 0.5, unit: 'north', target: 0.5, label: 'Center of tropical rain',
      brief: 'In January the tropical rain sits south of the equator. Bring its three-day average center across to {north:0.5}.',
      hints: ['The trade winds meet where the ground is warmest, and air rises there.', 'The warmest latitude follows the overhead sun through the year.'],
      why: 'The rain belt follows the strongest heating. Moving to northern summer put the sun overhead north of the equator, so the trade winds met there and brought the monsoon rains with them.', measure(o, base) { const v = M.rainLat(o), t = o.time / 86400; if (base.t === undefined || t > base.t) { const a = base.t === undefined ? 1 : 1 - Math.exp(-(t - base.t) / 3); base.r = base.r === undefined ? v : base.r + (v - base.r) * a; base.t = t; } return base.r; } },
    { id: 'seasons', title: 'Erase the seasons', term: 'Axial tilt', start: 2, dials: {}, lock: ['spin', 'sun', 'co2', 'sea', 'doy', 'mount'], par: 15, hold: 0.5, unit: 'lost', target: 55, label: 'Summer-winter gap removed',
      brief: 'It is July: the north is in summer and the south in winter. Remove {lost:55} of the temperature gap between the two halves of the planet.',
      hints: ['Seasons have little to do with distance from the sun.', 'Each half of the planet leans toward the sun for half the year.'],
      why: 'Seasons come from the tilt of the axis. With no tilt, both halves get equal sunlight every day of the year. The gap that is left exists because the north has more land and the south has Antarctica.', measure: (o, base) => Math.max(0, 100 * (1 - M.seasonGap(o) / (base.gap ||= M.seasonGap(o)))) },
    { id: 'ice', title: 'Start an ice age', term: 'Ice-albedo feedback', start: 3, dials: {}, lock: ['spin', 'doy', 'mount', 'sea'], par: 12, hold: 0.5, unit: 'pct1', target: 5.5, label: 'Planet covered by sea ice',
      brief: 'Sea ice covers about 4% of the planet. Grow it to {pct1:5.5}.',
      hints: ['Give the planet less energy, or let more of its heat escape.', 'White ice reflects sunlight, so each new patch helps the next one form.'],
      why: 'Less incoming sunlight, or less greenhouse gas, cooled the sea until it froze. Ice reflects far more sunlight than open water, which cooled the planet further. That loop helped drive the real ice ages.', measure: M.ice },
    { id: 'cane', title: 'Grow a monster hurricane', term: 'Hurricane fuel', start: 2, dials: { sea: -3 }, lock: ['spin', 'tilt', 'sun', 'doy', 'mount'], tools: ['storm'], par: 12, hold: 0, unit: 'speed', target: 58, label: 'Strongest hurricane', wild: false,
      brief: 'The sea is too cool for hurricanes. Raise one to category 4, with winds of {speed:58}.',
      hints: ['Hurricanes run on heat from water warmer than about {temp:26.5}. Turn on the Sea temperature layer.', 'Place the storm over the warmest open water, at least 8 degrees from the equator so it can spin, and far from land.'],
      why: 'Warm water evaporated into the storm, and the vapor released its heat as it condensed in the eyewall. With calm winds aloft to leave it upright, and enough Coriolis to keep it turning, the storm could keep growing.', measure: o => Math.max(0, ...o.storms.map(s => s.v)) },
    { id: 'steer', title: 'Save the coast', term: 'Steering winds', start: 3, dials: {}, lock: ['spin', 'tilt', 'sun', 'co2', 'sea', 'doy', 'mount'], tools: ['push', 'warm', 'cool', 'dry'], par: 11, hold: 0, unit: 'days', target: 9, label: 'Days kept off land', wild: false, storms: [[17, 291, 45]], look: [24, 285],
      brief: 'A hurricane is in the Caribbean, heading for land. Keep it at sea for {days:9}, or until it dies out over water.',
      hints: ['A hurricane goes where the winds around it carry it. Drag the Push brush across the storm.', 'You can also starve it: cool the water beneath it, or dry out the air.'],
      why: 'Hurricanes barely steer themselves. They drift with the broad winds around them, much like a cork in a stream. That is why forecasters watch the surrounding highs and lows to predict landfall.',
      measure: (o, base) => { const s = o.storms.find(x => x.id === 1); if (base.lost) return 0; if (s && s.landed) { base.lost = 'It made landfall. Restart to try again.'; return 0; } if (!s && o.time > 86400) return 9; return s ? s.age : 0; } }
  ];
  for (const m of MISSIONS) m.stars = days => days <= m.par ? 3 : days <= m.par * 2 ? 2 : 1;
  const api = { GLOBE_MISSIONS: MISSIONS, globeMeasures: M };
  if (typeof module !== 'undefined') module.exports = api; else Object.assign(root, api);
})(typeof self !== 'undefined' ? self : this);
