/**
 * Performance pads: eight per deck, and what they do in each pad mode, as on a
 * Pioneer DDJ with rekordbox. The modes and their layouts are data; Controls
 * (app/core/controls.ts) carries them out with the room's rules.
 *
 * - HOT CUE: eight hot cues, A–H. Empty: sets one; set: jumps there. SHIFT clears.
 * - BEAT LOOP: loops of 1/4 to 32 beats from where the deck is (again: exit).
 * - BEAT JUMP: back and forward by 1, 2, 4 and 8 beats; SHIFT on the last two
 *   halves or doubles those sizes.
 * - PAD FX 1 and 2: an effect on this channel while the pad is held.
 * - SAMPLER: the sampler's eight sounds (shared by both decks); SHIFT stops one.
 * - KEY SHIFT: the key up or down a few semitones, the tempo as it is.
 * - KEYBOARD: hot cue A (or the cue) played at the notes of a scale.
 * - INTRO/OUTRO (not on a DDJ; Mixxx's): INTRO START, INTRO END, OUTRO START,
 *   OUTRO END. Not set: sets it; set: jumps there. SHIFT clears. AUTO guesses
 *   them again from the track.
 */
import { beatsLabel as fraction, type FxType } from "../fx/effects";

export type PadMode = "hot" | "loop" | "jump" | "padfx1" | "padfx2" | "sampler" | "keyshift" | "keyboard" | "marks";

/** In the order a DDJ-FLX4 prints them: the four mode buttons, then their SHIFT layer. */
export const PAD_MODES: { mode: PadMode; name: string; short: string }[] = [
  { mode: "hot", name: "HOT CUE", short: "CUE" },
  { mode: "padfx1", name: "PAD FX 1", short: "FX1" },
  { mode: "jump", name: "BEAT JUMP", short: "JUMP" },
  { mode: "sampler", name: "SAMPLER", short: "SMPL" },
  { mode: "keyboard", name: "KEYBOARD", short: "KEYS" },
  { mode: "padfx2", name: "PAD FX 2", short: "FX2" },
  { mode: "loop", name: "BEAT LOOP", short: "LOOP" },
  { mode: "keyshift", name: "KEY SHIFT", short: "KEY" },
  // Not on a DDJ: Mixxx's intro and outro markers.
  { mode: "marks", name: "INTRO/OUTRO", short: "MARK" },
];
/** INTRO/OUTRO, pads 1–4 (pad 5: guess them again from the track). */
export const MARK_PADS = ["introStart", "introEnd", "outroStart", "outroEnd"] as const;

export const PADS = 8;
export const HOT_LETTERS = "ABCDEFGH";
/** BEAT LOOP sizes, pads 1–8. */
export const LOOP_BEATS = [1 / 4, 1 / 2, 1, 2, 4, 8, 16, 32];
/** BEAT JUMP, pads 1–8: back and forward in pairs, times the deck's jump size. */
export const JUMPS = [-1, 1, -2, 2, -4, 4, -8, 8];
/** KEY SHIFT, pads 1–8, in semitones: up along the top row, down along the bottom. */
export const KEY_SHIFTS = [0, 1, 2, 3, -3, -2, -1, 0];
/** KEYBOARD, pads 1–8: a major scale, the bottom row the root up, the top row on to the octave. */
export const KEYBOARD = [7, 9, 11, 12, 0, 2, 4, 5];

export interface PadFxPreset { type: FxType; beats: number; level: number }
/** PAD FX banks: held, an effect on the deck's channel. */
export const PAD_FX: Record<"padfx1" | "padfx2", PadFxPreset[]> = {
  padfx1: [
    { type: "echo", beats: 1 / 2, level: 0.7 }, { type: "echo", beats: 3 / 4, level: 0.7 }, { type: "echo", beats: 1, level: 0.7 }, { type: "pingpong", beats: 1 / 2, level: 0.7 },
    { type: "roll", beats: 1 / 4, level: 1 }, { type: "roll", beats: 1 / 2, level: 1 }, { type: "roll", beats: 1, level: 1 }, { type: "trans", beats: 1 / 4, level: 1 },
  ],
  padfx2: [
    { type: "reverb", beats: 2, level: 0.7 }, { type: "flanger", beats: 16, level: 0.9 }, { type: "phaser", beats: 8, level: 0.9 }, { type: "filter", beats: 4, level: 1 },
    { type: "roll", beats: 1 / 16, level: 1 }, { type: "roll", beats: 1 / 8, level: 1 }, { type: "trans", beats: 1 / 8, level: 1 }, { type: "delay", beats: 3 / 4, level: 0.8 },
  ],
};

/** BEAT JUMP sizes SHIFT + pads 7 / 8 step through. */
export const JUMP_SCALES = [1 / 4, 1 / 2, 1, 2, 4, 8];

/** What a pad shows: its label, for a mode. */
export function padLabel(mode: PadMode, i: number, jumpScale = 1): string {
  switch (mode) {
    case "hot": return HOT_LETTERS[i];
    case "loop": return fraction(LOOP_BEATS[i]);
    case "jump": { const b = JUMPS[i] * jumpScale; return `${b < 0 ? "◀" : "▶"} ${fraction(Math.abs(b))}`; }
    case "padfx1": case "padfx2": { const p = PAD_FX[mode][i]; return `${p.type === "pingpong" ? "P.PONG" : p.type.toUpperCase()} ${fraction(p.beats)}`; }
    case "sampler": return String(i + 1);
    case "keyshift": return KEY_SHIFTS[i] > 0 ? `+${KEY_SHIFTS[i]}` : KEY_SHIFTS[i] < 0 ? String(KEY_SHIFTS[i]) : "0";
    case "marks": return ["INTRO ▸", "INTRO ◂", "OUTRO ▸", "OUTRO ◂", "AUTO", "", "", ""][i];
    case "keyboard": return ["C", "C♯", "D", "D♯", "E", "F", "F♯", "G", "G♯", "A", "A♯", "B", "C"][KEYBOARD[i]] + (KEYBOARD[i] === 12 ? "'" : "");
  }
}
