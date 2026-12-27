/**
 * Soil and lining properties. Values are single representative picks from published
 * ranges, chosen for play. Real projects use site-specific laboratory tests.
 *
 * Sources for the ranges:
 *  - unit weight, friction, cohesion, permeability: USBR "Design of Small Dams" (1987)
 *    tables of average properties of compacted soils; Terzaghi, Peck & Mesri (1996).
 *  - tauC, kd: Hanson & Simon (2001) and Briaud (2008) erodibility categories.
 *  - Manning n: Chow (1959).
 *  - unit costs: placeholder game economy, not market prices.
 */
export interface Material {
  id: MatId;
  name: string;
  /** moist and saturated unit weight, kN/m3 */
  gamma: number;
  gammaSat: number;
  /** effective cohesion kPa, effective friction angle deg */
  c: number;
  phi: number;
  /** hydraulic conductivity, m/s */
  k: number;
  /** void ratio */
  e: number;
  /** excess-shear erosion: critical shear Pa, coefficient m3/(N s) */
  tauC: number;
  kd: number;
  /** grain size in m if it moves as bedload (0 = no bedload) */
  d: number;
  /** steepest stable face as rise/run, used by slumping */
  repose: number;
  n: number;
  /** placed cost, $/m3 */
  cost: number;
  /** pore pressure ratio at end of construction */
  ru: number;
  color: number;
  note: string;
}

export const MAT = { CLAY: 0, SILT: 1, SAND: 2, GRAVEL: 3, RIPRAP: 4, CONCRETE: 5, ROCK: 6, TURF: 7, COBBLE: 8 } as const;
export type MatId = (typeof MAT)[keyof typeof MAT];

export const MATERIALS: Material[] = [
  { id: MAT.CLAY, name: 'Clay', gamma: 19, gammaSat: 20, c: 12, phi: 25, k: 1e-9, e: 0.6, tauC: 8, kd: 5e-7, d: 0, repose: 1.3, n: 0.028, cost: 11, ru: 0.35, color: 0x9a5b3c,
    note: 'Nearly watertight and slow to erode. Weak, and holds pore pressure during construction, so it needs flatter slopes.' },
  { id: MAT.SILT, name: 'Silty loam', gamma: 18.5, gammaSat: 19.8, c: 5, phi: 29, k: 1e-7, e: 0.6, tauC: 2, kd: 4e-6, d: 0, repose: 1.0, n: 0.028, cost: 6, ru: 0.2, color: 0xb08b57,
    note: 'Cheap local fill. Moderate seepage. Erodes quickly once water runs over it.' },
  { id: MAT.SAND, name: 'Sand', gamma: 18, gammaSat: 20, c: 0, phi: 34, k: 1e-4, e: 0.6, tauC: 0.4, kd: 1.2e-5, d: 0.0007, repose: 0.65, n: 0.025, cost: 8, ru: 0, color: 0xd9c48a,
    note: 'Strong when dry and drains freely. Leaks heavily and washes out fast.' },
  { id: MAT.GRAVEL, name: 'Gravel', gamma: 20, gammaSat: 21.5, c: 0, phi: 38, k: 3e-3, e: 0.45, tauC: 15, kd: 0, d: 0.03, repose: 0.78, n: 0.035, cost: 13, ru: 0, color: 0x9b9a92,
    note: 'Very strong shell material and an excellent drain. Not a water barrier.' },
  { id: MAT.RIPRAP, name: 'Riprap', gamma: 21, gammaSat: 22, c: 0, phi: 42, k: 1e-1, e: 0.5, tauC: 300, kd: 0, d: 0.45, repose: 0.95, n: 0.045, cost: 48, ru: 0, color: 0x7d8188,
    note: 'Half-metre rock armour. Resists about 300 Pa of shear.' },
  { id: MAT.CONCRETE, name: 'Concrete', gamma: 24, gammaSat: 24, c: 3000, phi: 45, k: 1e-11, e: 0.1, tauC: 1e9, kd: 0, d: 0, repose: 50, n: 0.016, cost: 320, ru: 0, color: 0xcfd2d4,
    note: 'Does not erode in this model.' },
  { id: MAT.ROCK, name: 'Bedrock', gamma: 25, gammaSat: 25, c: 5000, phi: 45, k: 1e-10, e: 0.05, tauC: 1e9, kd: 0, d: 0, repose: 50, n: 0.04, cost: 90, ru: 0, color: 0x6b6460,
    note: 'Limits how deep water or excavators can cut.' },
  { id: MAT.TURF, name: 'Grassed loam', gamma: 18, gammaSat: 19.5, c: 6, phi: 28, k: 5e-7, e: 0.7, tauC: 60, kd: 1.5e-6, d: 0, repose: 1.0, n: 0.045, cost: 7, ru: 0, color: 0x6f8f4e,
    note: 'Vegetated native soil. Roots protect it until shear passes about 60 Pa.' },
  { id: MAT.COBBLE, name: 'Boulder stream bed', gamma: 20.5, gammaSat: 22, c: 0, phi: 38, k: 1e-3, e: 0.4, tauC: 228, kd: 0, d: 0.3, repose: 0.85, n: 0.04, cost: 13, ru: 0, color: 0x8a8578,
    note: 'Natural stream armour. Moves only in floods.' },
];
