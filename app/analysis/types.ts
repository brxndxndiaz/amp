import type { Grid } from "../deck/engine";

export interface FittedGrid extends Grid {
  /** 0..1: share of grid beats with a detected beat within 20 ms. */
  fit: number;
  /** Essentia's own confidence (0..5.32 for multifeature). */
  confidence: number;
  /** True when the result should be checked in the grid editor. */
  unsure: boolean;
}

export interface AnalysisResult {
  grid: FittedGrid | null;
  key: { name: string; code: string; strength: number };
  bands: { low: Uint8Array; mid: Uint8Array; high: Uint8Array };
  /** Samples per band value. */
  block: number;
  sampleRate: number;
  ms: number;
  debug?: { ticks: number[]; essentiaBpm: number };
}
