// Sky geometry. All angles are degrees unless a name ends in "R".
// Observer latitude and local sidereal time are always arguments, never constants.
(function (root) {
  "use strict";
  const D = Math.PI / 180;
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const mod = (v, m) => ((v % m) + m) % m;
  const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

  // Right ascension / declination -> unit vector fixed to the stars.
  function eqVec(ra, dec) {
    const c = Math.cos(dec * D);
    return [c * Math.cos(ra * D), c * Math.sin(ra * D), Math.sin(dec * D)];
  }

  // Rows are the observer's east, north and up directions in star coordinates.
  function skyMatrix(lat, lst) {
    const sp = Math.sin(lat * D), cp = Math.cos(lat * D);
    const st = Math.sin(lst * D), ct = Math.cos(lst * D);
    return [[-st, ct, 0], [-sp * ct, -sp * st, cp], [cp * ct, cp * st, sp]];
  }
  const toLocal = (m, v) => [dot(m[0], v), dot(m[1], v), dot(m[2], v)];

  // Azimuth is a bearing: 0 north, 90 east.
  const altAzOf = (l) => ({
    alt: Math.asin(clamp(l[2], -1, 1)) / D,
    az: mod(Math.atan2(l[0], l[1]) / D, 360),
  });
  const localOf = (az, alt) => {
    const c = Math.cos(alt * D);
    return [c * Math.sin(az * D), c * Math.cos(az * D), Math.sin(alt * D)];
  };
  const altAz = (ra, dec, lat, lst) => altAzOf(toLocal(skyMatrix(lat, lst), eqVec(ra, dec)));

  const turnTo = (from, to) => mod(to - from + 180, 360) - 180; // shortest signed turn
  const angle = (a, b) => Math.acos(clamp(dot(a, b), -1, 1)) / D;

  // Smallest angle from p to the great-circle segment a-b.
  function angleToSegment(p, a, b) {
    const n = [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
    const len = Math.hypot(n[0], n[1], n[2]);
    const ends = Math.min(angle(p, a), angle(p, b));
    if (len < 1e-9) return ends;
    const h = dot(p, n) / len;
    const q = [p[0] - (h * n[0]) / len, p[1] - (h * n[1]) / len, p[2] - (h * n[2]) / len];
    const ql = Math.hypot(q[0], q[1], q[2]);
    if (ql < 1e-9) return ends;
    const foot = q.map((x) => x / ql), ab = angle(a, b);
    if (angle(foot, a) <= ab && angle(foot, b) <= ab) return Math.asin(clamp(Math.abs(h), 0, 1)) / D;
    return ends;
  }

  // Stereographic camera. fov spans the longer screen side.
  function camera(view, w, h) {
    const a = view.az * D, e = view.alt * D;
    const sa = Math.sin(a), ca = Math.cos(a), se = Math.sin(e), ce = Math.cos(e);
    return {
      right: [ca, -sa, 0], up: [-sa * se, -ca * se, ce], fwd: [sa * ce, ca * ce, se],
      s: Math.max(w, h) / (4 * Math.tan((view.fov * D) / 4)), cx: w / 2, cy: h / 2,
    };
  }
  function project(c, l) {
    const z = dot(l, c.fwd);
    if (z < -0.5) return null;
    const k = (2 * c.s) / (1 + z);
    return [c.cx + k * dot(l, c.right), c.cy - k * dot(l, c.up)];
  }
  function unproject(c, px, py) {
    const x = (px - c.cx) / c.s, y = (c.cy - py) / c.s;
    const r2 = x * x + y * y, z = (4 - r2) / (4 + r2), k = (1 + z) / 2;
    return [0, 1, 2].map((i) => x * k * c.right[i] + y * k * c.up[i] + z * c.fwd[i]);
  }

  // Sun on a day of the year (0 = 1 January), good to about a degree.
  function sunAt(day) {
    const g = (357.5 + 0.9856 * day) * D, lon = (280 + 0.9856 * day + 1.915 * Math.sin(g) + 0.02 * Math.sin(2 * g)) * D, tilt = 23.44 * D;
    return { ra: mod(Math.atan2(Math.cos(tilt) * Math.sin(lon), Math.cos(lon)) / D, 360), dec: Math.asin(Math.sin(tilt) * Math.sin(lon)) / D };
  }
  // Sidereal time at a local solar hour, and the day on which that time falls at that hour.
  const lstOn = (day, hour) => mod(sunAt(day).ra + (hour - 12) * 15, 360);
  function dayOf(lst, hour) {
    let best = 0, bd = 999;
    for (let d = 0; d < 365; d++) { const e = Math.abs(mod(lstOn(d, hour) - lst + 180, 360) - 180); if (e < bd) { bd = e; best = d; } }
    return best;
  }
  // The Sun's track over one day, from rising to setting, as local directions.
  function sunTrack(day, lat) {
    const dec = sunAt(day).dec, v = eqVec(0, dec);
    const half = Math.acos(clamp(-Math.tan(lat * D) * Math.tan(dec * D), -1, 1)) / D;
    return Array.from({ length: 61 }, (_, i) => toLocal(skyMatrix(lat, half * (i / 30 - 1)), v));
  }

  // Picture pixel -> star direction, from three [x, y, ra, dec] pins.
  function pinned(pins) {
    const [a, b, c] = pins, V = pins.map((p) => eqVec(p[2], p[3]));
    const det = (b[0] - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (b[1] - a[1]);
    return (x, y) => {
      const v = ((x - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (y - a[1])) / det;
      const w = ((b[0] - a[0]) * (y - a[1]) - (x - a[0]) * (b[1] - a[1])) / det;
      const s = [0, 1, 2].map((i) => (1 - v - w) * V[0][i] + v * V[1][i] + w * V[2][i]), n = Math.hypot(s[0], s[1], s[2]);
      return s.map((q) => q / n);
    };
  }

  function centroid(vs) {
    const s = vs.reduce((a, v) => [a[0] + v[0], a[1] + v[1], a[2] + v[2]], [0, 0, 0]);
    const n = Math.hypot(s[0], s[1], s[2]);
    return s.map((x) => x / n);
  }

  const api = { D, clamp, mod, eqVec, skyMatrix, toLocal, altAzOf, localOf, altAz, angle, turnTo,
    angleToSegment, camera, project, unproject, centroid, sunAt, lstOn, dayOf, sunTrack, pinned };
  if (typeof module !== "undefined") module.exports = api;
  else root.Sky = api;
})(this);
