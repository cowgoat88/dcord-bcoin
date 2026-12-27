export type UnitSystem = 'us' | 'si';
let sys: UnitSystem = 'us';
export const units = () => sys;
export const setUnits = (u: UnitSystem) => { sys = u; };

const f = (v: number, d: number) => v.toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d });
export const FT = 3.28084;
export const len = (m: number, d = 1) => (sys === 'us' ? `${f(m * FT, d)} ft` : `${f(m, d)} m`);
export const lenValue = (m: number) => (sys === 'us' ? m * FT : m);
export const lenUnit = () => (sys === 'us' ? 'ft' : 'm');
export const flow = (q: number) => (sys === 'us' ? `${f(q * 35.3147, 0)} cfs` : `${f(q, 1)} m³/s`);
export const flowValue = (q: number) => (sys === 'us' ? q * 35.3147 : q);
export const flowUnit = () => (sys === 'us' ? 'cfs' : 'm³/s');
export const earth = (v: number) => (sys === 'us' ? `${f(v * 1.30795, 0)} yd³` : `${f(v, 0)} m³`);
export const water = (v: number) => (sys === 'us' ? `${f(v / 1233.48, 1)} ac-ft` : `${f(v, 0)} m³`);
export const speed = (v: number) => (sys === 'us' ? `${f(v * FT, 1)} ft/s` : `${f(v, 1)} m/s`);
export const stress = (p: number) => (sys === 'us' ? `${f(p * 0.0208854, 1)} psf` : `${f(p, 0)} Pa`);
export const money = (v: number) => (v < 0 ? '−' : '') + `$${f(Math.abs(v) / 1000, 0)}k`;
export const clock = (s: number) => `${Math.floor(s / 3600)}:${String(Math.floor((s % 3600) / 60)).padStart(2, '0')}`;
export const unitCost = (c: number) => (sys === 'us' ? `$${f(c / 1.30795, 0)}/yd³` : `$${c}/m³`);
/** Replace {L:..} {D:..} {Q:..} {V:..} {E:..} tokens in report text. */
export const fillUnits = (t: string) => t.replace(/\{([LDQVE]):([-\d.e+]+)\}/g, (_m, k: string, v: string) =>
  ({ L: (x: number) => len(x), D: (x: number) => len(x, 2), Q: flow, V: water, E: earth })[k as 'L' | 'D' | 'Q' | 'V' | 'E'](Number(v)));
