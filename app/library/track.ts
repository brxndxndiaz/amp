/**
 * A track as amp lists it: one of your files (from a folder, a file, Dropbox or
 * Google Drive), or a track in a room's crate ("c:<id>"). Its audio is decoded
 * only while it is on a deck.
 */
import { ANALYSIS_VERSION, type AnalysisResult } from "../analysis/types";
import type { CrateTrack } from "../room/crate";

export interface Track {
  /** "c:<id>" in the room's crate, or a random id for one of your tracks on this device. */
  id: string;
  name: string;
  source: string;
  /** Decoded audio: only kept while the track is on a deck. */
  buffer: AudioBuffer | null;
  analysis: AnalysisResult | null;
  status: string;
  /** In the crate: who added it (deck letter) and its size. */
  crate?: CrateTrack;
  /** Your tracks: reads the file (from a folder, a file, or a Dropbox / Google Drive download). */
  read?: () => Promise<Blob>;
  size?: number;
  /** Folder it was found in, for the list and search. */
  path?: string;
  /** The waveform alone, while the rest of the analysis is still running. */
  wave?: AnalysisResult;
  /** Analysis cache key on this device (app/library/store.ts). */
  key?: string;
  /** Analysis tried (so a file that can't be read isn't tried forever). */
  tried?: boolean;
  /** In a room: the crate copy of this track, once it was sent. */
  twin?: Track;
  /** A crate track that is the room copy of one of this phone's own tracks. */
  mine?: boolean;
  /** From the file's own tags. */
  title?: string;
  artist?: string;
  album?: string;
  cover?: string;
  tagBpm?: number;
  tagKey?: string;
  /** Length from the file's header, before it's decoded. */
  tagDur?: number;
  tagged?: boolean;
  /** TAGS_VERSION the tags were read with. */
  tagsV?: number;
  /** Where it came from: "file", "folder", "drive:<id>", "dropbox:<link>". */
  ref?: string;
  /** Its audio is kept on this device (app/library/keep.ts). */
  kept?: boolean;
  /** Dropbox / Google Drive: fetch the file or a byte range of it. */
  fetch?: (range?: [number, number]) => Promise<ArrayBuffer>;
  /** Cue and hot cues it had last time, as a CDJ remembers them. */
  cue?: number;
  hot?: (number | null)[];
  /** Each hot cue's colour, name and (a saved loop) end. */
  hotMeta?: (import("../deck/engine").HotMeta | null)[];
  /** INTRO/OUTRO set by hand (else guessed from the analysis on load). */
  marks?: import("../analysis/marks").Marks;
  /** Your rating (0–5 stars) and colour. */
  rating?: number;
  color?: string;
  added?: number;
  keepFailed?: boolean;
  /** When its details last changed here (the account keeps the newest). */
  updated?: number;
}

export const isCrate = (t: Track) => t.id.startsWith("c:");

export const fileName = (n: string) => n.replace(/\.[^.]+$/, "");

/** Made by this version of the analysis (an older one still shows, and is redone in the background). */
export const current = (a: AnalysisResult | null | undefined) => !!a && a.v === ANALYSIS_VERSION;

export const durationOf = (t: Track) =>
  t.buffer?.duration ?? t.crate?.dur ?? (t.analysis ? (t.analysis.bands.low.length * t.analysis.block) / t.analysis.sampleRate : t.tagDur ?? 0);

/** BPM as the deck's beat grid has it; else what the file or the crate says. */
export const rowBpm = (t: Track) => (t.analysis?.grid ? t.analysis.grid.bpm : t.tagBpm ?? t.crate?.bpm ?? 0);

/** The key a DJ's own tools wrote in the file, else amp's. */
export const rowKey = (t: Track) => t.tagKey ?? t.analysis?.key.code ?? t.crate?.key ?? "";

/** Title and artist: from the tags, else from an "Artist - Title" file name. */
export function label(t: Track): { title: string; artist: string } {
  const dash = t.name.indexOf(" - ");
  return { title: t.title || (dash > 0 ? t.name.slice(dash + 3) : t.name), artist: t.artist || (dash > 0 ? t.name.slice(0, dash) : "") };
}

/** Whole BPMs as whole numbers, others to one decimal. */
export const bpmText = (bpm: number) => (bpm ? (Math.abs(bpm - Math.round(bpm)) < 0.05 ? String(Math.round(bpm)) : bpm.toFixed(1)) : "");

/** Camelot order: 1A 1B 2A 2B … 12B, so keys that mix sit together. */
export function keyRank(k: string): number {
  const m = /^(\d{1,2})([AB])$/i.exec(k);
  return m ? Number(m[1]) * 2 + (m[2].toUpperCase() === "B" ? 1 : 0) : 0;
}

/**
 * Keys in the Camelot wheel's colours, as Mixed In Key and rekordbox show them:
 * each number has its own hue going round the wheel, so keys that mix (same
 * number, or one step either way) have neighbouring colours. Minor (A) a shade
 * deeper than major (B). Null for anything that isn't a Camelot code.
 */
export function keyColor(code: string): string | null {
  const m = /^(\d{1,2})([AB])$/i.exec(code.trim());
  if (!m) return null;
  const n = Number(m[1]);
  if (n < 1 || n > 12) return null;
  const hue = (160 - (n - 1) * 30 + 360) % 360;
  return m[2].toUpperCase() === "A" ? `hsl(${hue} 70% 62%)` : `hsl(${hue} 85% 74%)`;
}

/**
 * A Camelot code moved by semitones (rounded to the nearest): one semitone up is
 * seven steps round the wheel. Null for anything that isn't a Camelot code.
 */
export function shiftKey(code: string, semitones: number): string | null {
  const m = /^(\d{1,2})([AB])$/i.exec(code.trim());
  if (!m) return null;
  const n = Number(m[1]);
  if (n < 1 || n > 12) return null;
  const st = Math.round(semitones);
  return `${(((n - 1 + 7 * st) % 12) + 12) % 12 + 1}${m[2].toUpperCase()}`;
}

/**
 * KEY SYNC: the KEY SHIFT (whole semitones, -6..6) that puts a track in `mine` in key with
 * `theirs`: the same key, its relative major or minor (same number), or one step round the
 * wheel (same letter), whichever is the smallest move; 0 when they already mix.
 * `offset` is the deck's key change that isn't its KEY SHIFT (the tempo, without MASTER TEMPO).
 */
export function keyMatch(mine: string, theirs: string, offset = 0): number | null {
  const w = /^(\d{1,2})([AB])$/i.exec(theirs.trim());
  if (!w || !shiftKey(mine, 0)) return null;
  const wn = Number(w[1]), wl = w[2].toUpperCase();
  let best: { s: number; cost: number } | null = null;
  for (let s = -6; s <= 6; s++) {
    const k = shiftKey(mine, s + offset)!, n = Number(k.slice(0, -1)), l = k.slice(-1);
    const step = Math.min((n - wn + 12) % 12, (wn - n + 12) % 12);
    const fit = n === wn ? (l === wl ? 0 : 0.25) : step === 1 && l === wl ? 0.5 : null;
    if (fit === null) continue;
    const cost = Math.abs(s) + fit;
    if (!best || cost < best.cost) best = { s, cost };
  }
  return best ? best.s : null;
}

/** At most `n` at a time. */
export function limiter(n: number) {
  let active = 0;
  const waiting: (() => void)[] = [];
  return {
    async run<T>(job: () => Promise<T>): Promise<T> {
      if (active >= n) await new Promise<void>((r) => waiting.push(r));
      active++;
      try { return await job(); } finally { active--; waiting.shift()?.(); }
    },
  };
}
