import type { DamDesign, Section } from './sim/section/geometry';
import type { Slip } from './sim/section/stability';
import type { Conduit } from './sim/conduit';
import type { Phase, Report, SaveData } from './level/game';
import type { Pt } from './level/dam';

export type Command = 'brush' | 'channel' | 'berm' | 'layConduit' | 'setAxis' | 'setDesign' | 'undo' | 'reset' | 'revise'
  | 'startBuild' | 'startFill' | 'startFlood' | 'load';

export type ToWorker =
  | { type: 'cmd'; id: number; name: Command; args: unknown[] }
  | { type: 'speed'; value: number };

export interface LayoutInfo {
  a: Pt; b: Pt; length: number; section: Section; spill: [number, number];
  fill: number; cut: number; cost: number; warnings: string[]; storage: number;
  /** level above the dam base and the volume behind it */
  curve: { z: number; v: number }[];
}
export interface AnalysisInfo {
  steady: Slip; drawdown: Slip; construction: Slip;
  piping: number; exitGradient: number; critical: number; exitX: number; exitZ: number;
  seepage: number;
  phreatic: [number, number][];
}
export interface StateInfo {
  phase: Phase; spent: number; design: DamDesign; spillPos: number; conduit: Conduit | null;
  message: string; report: Report | null; progress: number; inflow: number; outflow: number;
  pool: number; poolVolume: number; clock: number; rate: number; overtop: number; canUndo: boolean;
}
export type FromWorker =
  | { type: 'ready' }
  | { type: 'reply'; id: number; error: string | null }
  | { type: 'state'; state: StateInfo }
  | { type: 'history'; history: { t: number; qin: number; qout: number; pool: number }[] }
  | { type: 'layout'; layout: LayoutInfo | null; ghost: Float32Array | null }
  | { type: 'analysis'; analysis: AnalysisInfo | null }
  | { type: 'save'; data: SaveData }
  | { type: 'frame'; z: Float32Array; h: Float32Array; speed: Float32Array; tau: Float32Array; diff: Float32Array; mat: Uint8Array };
