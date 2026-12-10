/**
 * rekordbox keeps hot cues, memory cues and beat grids in its own library, not in
 * the music files. Its "Export Collection in xml format" writes them all out; amp
 * reads that file and puts each track's cues and grid on the same track here,
 * matched by file name and size (the XML has no audio, and amp can't open the
 * paths it lists).
 *
 * In the XML: TRACK has Location (file URL), Size (bytes), Tonality, and children
 * TEMPO (Inizio = seconds of a beat, Bpm, Battito = that beat's place in its bar,
 * 1–4) and POSITION_MARK (Num 0–7 = hot cues A–H, -1 = memory cue; Start = seconds;
 * Type 0 = cue, 4 = loop).
 */
import { camelot } from "./tags";

export interface RbTrack {
  bpm?: number;
  /** A beat, seconds, and which beat of the bar it is (0 = the 1). */
  first?: number;
  barBeat?: number;
  key?: string;
  /** The first memory cue: where CUE sits. */
  cue?: number;
  /** Hot cues A–D. */
  hot: (number | null)[];
}

/** File name without extension, lower case, and size: how a track is matched. */
export const rbKey = (name: string, size?: number) => `${name.replace(/\.[^.]+$/, "").toLowerCase()}|${size ?? ""}`;

export function parseRekordbox(xml: string): Map<string, RbTrack> {
  const doc = new DOMParser().parseFromString(xml, "application/xml");
  if (!doc.querySelector("DJ_PLAYLISTS")) throw new Error("that isn't a rekordbox collection (rekordbox: File → Export Collection in xml format)");
  const out = new Map<string, RbTrack>();
  for (const t of Array.from(doc.querySelectorAll("COLLECTION > TRACK"))) {
    const loc = t.getAttribute("Location") ?? "";
    let file = loc.split("/").pop() ?? "";
    try { file = decodeURIComponent(file); } catch { /* keep as is */ }
    if (!file) continue;
    const size = Number(t.getAttribute("Size")) || undefined;
    const r: RbTrack = { hot: Array<number | null>(8).fill(null) };
    const tempo = t.querySelector("TEMPO");
    if (tempo) {
      const bpm = Number(tempo.getAttribute("Bpm"));
      const at = Number(tempo.getAttribute("Inizio"));
      const battito = Number(tempo.getAttribute("Battito")) || 1;
      if (bpm > 0 && Number.isFinite(at)) { r.bpm = bpm; r.first = at; r.barBeat = (battito - 1) % 4; }
    }
    const tone = t.getAttribute("Tonality");
    if (tone) r.key = camelot(tone);
    for (const m of Array.from(t.querySelectorAll("POSITION_MARK"))) {
      const num = Number(m.getAttribute("Num"));
      const start = Number(m.getAttribute("Start"));
      if (!Number.isFinite(start)) continue;
      if (num >= 0 && num < 8) r.hot[num] = start;
      else if (num === -1 && r.cue === undefined) r.cue = start;
    }
    if (r.bpm === undefined && r.cue === undefined && !r.hot.some((h) => h !== null) && !r.key) continue;
    out.set(rbKey(file, size), r);
    out.set(rbKey(file), r); // also by name alone, for a copy whose size changed (re-tagged)
  }
  return out;
}
