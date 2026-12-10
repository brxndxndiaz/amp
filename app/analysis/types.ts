import type { Grid } from "../deck/engine";

export interface FittedGrid extends Grid {
  /** 0..1: share of grid beats with a detected beat within 20 ms. */
  fit: number;
  /** Essentia's own confidence (0..5.32 for multifeature). */
  confidence: number;
  /** True when the result should be checked in the grid editor. */
  unsure: boolean;
  /** Set by hand in the grid editor: kept when the track is analysed again. */
  edited?: boolean;
}

/** Bumped when analysis changes, so tracks analysed before are analysed again. */
export const ANALYSIS_VERSION = 6;

export interface AnalysisResult {
  /** ANALYSIS_VERSION when this was made (none: version 1). */
  v?: number;
  grid: FittedGrid | null;
  key: { name: string; code: string; strength: number };
  bands: { low: Uint8Array; mid: Uint8Array; high: Uint8Array };
  /** Integrated loudness (EBU R128), LUFS: amp plays every track at the same loudness from it. */
  lufs?: number;
  /** Samples per band value. */
  block: number;
  sampleRate: number;
  ms: number;
  debug?: { ticks: number[]; essentiaBpm: number };
}
