/* Challenges. Each starts from weather that will not do the job; the player changes the dials.
   measure() returns the current reading; text tokens such as {rain:5} are shown in the player's units; a mission is won after the target has held for `hold` hours. */
(function (root) {
  'use strict';
  const avg = (a, from, to) => { let t = 0; for (let i = from; i < to; i++) t += a[i]; return t / (to - from); };
  const COAST = 50, TOWN = 72, PEAK = 104, NX = 144, NZ = 48;

  const MISSIONS = [
    {
      id: 'cloud', title: 'Make the first cloud', term: 'Condensation', hour: 8, par: 8, hold: 0.25,
      start: { sun: 35, air: 20, lapse: 5, humidity: 30, sea: 16, wind: 2, shear: 2 }, lock: ['air', 'shear'],
      brief: 'The air is dry and the sun is weak. Grow cloud over at least {length:5} of land.',
      hints: ['Rising air cools. Cloud appears where it cools to its dew point.', 'Raise humidity so the dew point is close to the temperature, and use more sun to make air rise.'],
      why: 'Sun warmed the ground, the ground warmed the air, and the warm air rose. It cooled about {lapse:9.8} as it climbed until it reached its dew point, and the vapor condensed into droplets.',
      unit: 'length', target: 5,
      measure(s) { let n = 0; for (let i = COAST; i < NX - 7; i++) for (let k = s.kb[i]; k < NZ; k++) if (s.qc[k * NX + i] > 1.5e-4) { n++; break; } return n * 0.5; }
    },
    {
      id: 'breeze', title: 'Start a sea breeze', term: 'Pressure and wind', hour: 7, par: 6, hold: 0.5,
      start: { sun: 20, air: 20, lapse: 6, humidity: 45, sea: 23, wind: 0, shear: 0 }, lock: ['wind', 'shear', 'air'],
      brief: 'The large-scale wind is off and stays off. Get a steady onshore wind at the lighthouse anyway.',
      hints: ['Wind blows from higher pressure toward lower pressure. Warm air is light, so pressure falls under it.', 'Make the land much warmer than the sea: strong sun, cold water.'],
      why: 'Land heats faster than water. Pressure fell over the warm land and stayed higher over the cool sea, and that difference pushed sea air ashore. Watch it reverse after sunset.',
      unit: 'speed', target: 3.5,
      measure(s) { let t = 0; for (let i = COAST; i < COAST + 6; i++) t += s.u[s.kb[i] * NX + i]; return Math.max(0, t / 6); }
    },
    {
      id: 'fog', title: 'Bring in the fog', term: 'Dew point', hour: 19, par: 9, hold: 0.5,
      start: { sun: 60, air: 13, lapse: 6, humidity: 55, sea: 12, wind: 7, shear: 0 }, lock: ['air', 'sun', 'shear'],
      brief: 'Night is falling. Cover at least {length:6} of the plain in fog before morning.',
      hints: ['Fog is cloud that touches the ground. The ground loses heat at night and chills the air above it.', 'Wind stirs drier air down and stops fog. Calm it, and start with humid air.'],
      why: 'With no sun, the ground radiated its heat away and cooled the air touching it. Calm, humid air only had to cool a few degrees to reach its dew point, so cloud formed at ground level.',
      unit: 'length', target: 6,
      measure(s) { let n = 0; for (let i = COAST; i < 90; i++) if (s.qc[s.kb[i] * NX + i] > 5e-5) n++; return n * 0.5; }
    },
    {
      id: 'shadow', title: 'Cast a rain shadow', term: 'Orographic lift', hour: 6, par: 8, hold: 0,
      start: { sun: 30, air: 16, lapse: 6, humidity: 45, sea: 15, wind: 1, shear: 4 }, lock: ['air', 'sun'],
      brief: 'Drop {rain:5} of rain or snow on the seaward slope while the valley behind the mountain gets less than half as much.',
      hints: ['A mountain can lift air just as well as heat can, if wind pushes the air at it.', 'Send strong, humid wind in from the sea.'],
      why: 'The wind had to climb the mountain. Rising air cooled, condensed and rained out on the near side. It came down the far side drier and warmed as it was compressed, leaving a rain shadow.',
      unit: 'rain', target: 5,
      measure(s) { const a = avg(s.rain, 84, PEAK + 1), b = avg(s.rain, 112, 137); return b < a * 0.5 ? a : Math.min(a, 4.9); },
      note(s) { return { label: 'Valley behind', value: avg(s.rain, 112, 137), unit: 'rain' }; }
    },
    {
      id: 'snow', title: 'Snow on the town', term: 'Freezing level', hour: 6, par: 10, hold: 0,
      start: { sun: 40, air: 9, lapse: 6, humidity: 55, sea: 8, wind: 3, shear: 4 }, lock: ['sun', 'shear'],
      brief: 'The air is too warm and too dry. Lay down snow worth {rain:0.5} of water, roughly {rain:5} deep, on the plain.',
      hints: ['Snow needs moisture, lift, and air near or below freezing all the way down.', 'Send very cold, humid air across warm water. The sea adds heat and moisture from below.'],
      why: 'Cold air crossing warm water picked up heat and moisture from below, became unstable and grew snow showers. The air stayed near freezing down to the ground, so the flakes did not melt.',
      unit: 'rain', target: 0.5,
      measure(s) { return avg(s.snow, COAST + 2, 88); }
    },
    {
      id: 'storm', title: 'Build a thunderstorm', term: 'Instability', hour: 9, par: 7, hold: 0,
      start: { sun: 50, air: 26, lapse: 5.5, humidity: 45, sea: 24, wind: 2, shear: 6 }, lock: ['air', 'sea'],
      brief: 'The upper air is too warm and holds everything down. Get 5 lightning strikes.',
      hints: ['A rising bubble keeps rising only while it is warmer than the air around it.', 'Make temperature drop faster with height, add humidity, and use strong sun to set it off.'],
      why: 'Condensing vapor released latent heat, which kept the rising air warmer than the cold air around it all the way up. The energy available to it is called CAPE. The tall cloud carried rain and ice high enough to separate charge.',
      unit: 'count', target: 5,
      measure(s) { return s.strikes.length; }
    }
  ];
  for (const m of MISSIONS) m.stars = hours => hours <= m.par ? 3 : hours <= m.par * 2 ? 2 : 1;
  const api = { MISSIONS, TOWN };
  if (typeof module !== 'undefined') module.exports = api; else root.WeatherMissions = api;
})(typeof self !== 'undefined' ? self : this);
