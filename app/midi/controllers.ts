import type { WheelPart } from "../deck/jog";
import type { PadMode } from "../deck/pads";
import type { FxTarget } from "../fx/rack.svelte";
/**
 * Built-in mappings for DJ controllers, by the MIDI messages each one sends.
 *
 * The numbers come from Mixxx's controller mappings (github.com/mixxxdj/mixxx,
 * res/controllers, GPL-2.0-or-later), which are tested by owners of the gear:
 * the note and CC numbers, the jog encodings and ticks per turn, and which end of
 * the tempo fader each sends as 0. Anything else can be taught with LEARN
 * (app/midi/midi.ts).
 *
 * Conventions here:
 * - Buttons are listed by their note-on status (0x9n); a note-off (0x8n) or a
 *   note-on with velocity 0 is the release.
 * - "abs" controls are 7-bit, or 14-bit as an MSB and an LSB message.
 * - Tempo: v = 0 is the top of the fader. amp, like a CDJ, is slower at the top.
 *   `flip` marks a fader that sends 0 at the bottom.
 * - Jog encodings: "center" is 64 + ticks, "twos" is ticks as a 7-bit two's
 *   complement (1 = one tick forward, 127 = one tick back).
 */
import type { Ch } from "../mix/mixer";

export type Target = "tempo" | "fader" | "hi" | "mid" | "low" | "filter" | "xfader" | "phonesMix" | "phonesLevel" | "fxLevel";
/** The BEAT FX section's buttons. */
export type FxAction = "next" | "prev" | "beatdown" | "beatup" | "onoff" | "alloff";
export type ButtonAction = "play" | "cue" | "sync" | "pfl" | "vinyl" | "loopIn" | "loopOut" | "reloop" | "loopHalf" | "loopDouble" | "slip" | "quantize" | "reverse" | "censor";

export type Bind =
  | { k: "button"; b: ButtonAction; ch: Ch }
  | { k: "hot"; i: number; ch: Ch }
  | { k: "loop"; beats: number; ch: Ch }
  /**
   * A performance pad. With `mode`, the controller says which pad mode it's in (a
   * Pioneer DDJ sends each mode's pads as different notes); without, the pad
   * follows the deck's pad mode. `shift`: pressed with SHIFT.
   */
  | { k: "pad"; i: number; ch: Ch; mode?: PadMode; shift?: boolean }
  | { k: "padmode"; mode: PadMode; ch: Ch }
  | { k: "fx"; a: FxAction }
  /** BEAT FX CH SELECT: on for this target (a channel or the master); off for a channel puts it back on the master. */
  | { k: "fxch"; t: FxTarget }
  | { k: "touch"; ch: Ch }
  /** A jog turn: by the top (touched), the ring, or either (decided by touch). */
  | { k: "wheel"; part: WheelPart | "any"; ch: Ch }
  | { k: "abs"; t: Target; ch?: Ch; bits: "7" | "msb" | "lsb"; flip?: boolean };

export interface Controller {
  id: string;
  name: string;
  /** Matched against the MIDI port's name. */
  match: RegExp;
  enc: "center" | "twos";
  ticksPerTurn: number;
  /** Has a touch sensor on the jog top. */
  touch: boolean;
  /** Its top always scratches, as its own software has it (whatever amp's JOG MODE says). */
  vinylTop?: boolean;
  /** LED value for "off": some controllers dim instead. */
  ledOff: number;
  binds: [status: number, data1: number, bind: Bind][];
}

const decks: [Ch, number][] = [["a", 0], ["b", 1]];
const each = (f: (ch: Ch, n: number) => [number, number, Bind][]) => decks.flatMap(([ch, n]) => f(ch, n));

/**
 * The pads of a Pioneer DDJ (Mixxx: Pioneer-DDJ-400, Pioneer-DDJ-FLX4): each pad
 * mode sends its pads as its own eight notes, 0x97 for deck 1 and 0x99 for deck 2
 * (+1 with SHIFT). A mode button's SHIFT layer is the mode 0x40 notes higher.
 */
const PIONEER_PADS: [PadMode, number, number][] = [
  // mode, pads' first note, mode button's note
  ["hot", 0x00, 0x1b], ["padfx1", 0x10, 0x1e], ["jump", 0x20, 0x20], ["sampler", 0x30, 0x22],
  ["keyboard", 0x40, 0x69], ["padfx2", 0x50, 0x6b], ["loop", 0x60, 0x6d], ["keyshift", 0x70, 0x6f],
];

const pioneerPads = (): Controller["binds"] => each((ch, n) => PIONEER_PADS.flatMap(([mode, first, button]): [number, number, Bind][] => [
  [0x90 + n, button, { k: "padmode", mode, ch }],
  ...[0, 1, 2, 3, 4, 5, 6, 7].flatMap((i): [number, number, Bind][] => [
    [0x97 + 2 * n, first + i, { k: "pad", i, ch, mode }],
    [0x98 + 2 * n, first + i, { k: "pad", i, ch, mode, shift: true }],
  ]),
]));

/**
 * The BEAT FX section (Mixxx: Pioneer-DDJ-400 and -FLX4): SELECT (SHIFT: back),
 * BEAT ◀ ▶, CH SELECT, LEVEL/DEPTH and ON/OFF (SHIFT: all off). The FLX4 sends
 * CH 2 and ON/OFF on MIDI channel 6 as well; the DDJ-400 has a MASTER position.
 */
const pioneerFx = (): Controller["binds"] => [
  [0x94, 0x63, { k: "fx", a: "next" }],
  [0x94, 0x64, { k: "fx", a: "prev" }],
  [0x94, 0x4a, { k: "fx", a: "beatdown" }],
  [0x94, 0x4b, { k: "fx", a: "beatup" }],
  [0x94, 0x47, { k: "fx", a: "onoff" }],
  [0x95, 0x47, { k: "fx", a: "onoff" }],
  [0x94, 0x43, { k: "fx", a: "alloff" }],
  [0x95, 0x43, { k: "fx", a: "alloff" }],
  [0x94, 0x10, { k: "fxch", t: "a" }],
  [0x94, 0x11, { k: "fxch", t: "b" }],
  [0x95, 0x11, { k: "fxch", t: "b" }],
  [0x94, 0x14, { k: "fxch", t: "master" }],
  [0xb4, 0x02, { k: "abs", t: "fxLevel", bits: "7" }],
];

/** Pioneer DJ DDJ-400 and DDJ-FLX4: the same messages for everything amp has (Mixxx: Pioneer-DDJ-400, Pioneer-DDJ-FLX4). */
const pioneer = (headphones: boolean): Controller["binds"] => [
  ...each((ch, n) => [
    [0x90 + n, 0x0b, { k: "button", b: "play", ch }],
    [0x90 + n, 0x0c, { k: "button", b: "cue", ch }],
    [0x90 + n, 0x58, { k: "button", b: "sync", ch }],
    [0x90 + n, 0x54, { k: "button", b: "pfl", ch }],
    // The loop section: LOOP IN, LOOP OUT, RELOOP/EXIT, CUE/LOOP CALL ◀ ▶ (half and double the loop), SHIFT + CUE (QUANTIZE)
    [0x90 + n, 0x10, { k: "button", b: "loopIn", ch }],
    [0x90 + n, 0x11, { k: "button", b: "loopOut", ch }],
    [0x90 + n, 0x4d, { k: "button", b: "reloop", ch }],
    [0x90 + n, 0x51, { k: "button", b: "loopHalf", ch }],
    [0x90 + n, 0x53, { k: "button", b: "loopDouble", ch }],
    [0x90 + n, 0x68, { k: "button", b: "quantize", ch }],
    // SHIFT + PLAY: CENSOR (backwards while held, then on from where the track would be)
    [0x90 + n, 0x47, { k: "button", b: "censor", ch }],
    // The wheel as the controller describes it (Mixxx: Pioneer-DDJ-400): touching the top
    // scratches (0x22, its vinyl mode), spinning the platter untouched (0x23) and the side
    // ring (0x21) nudge, SHIFT + turn (0x29) searches; SHIFT + touch (0x67) is a touch too.
    [0x90 + n, 0x36, { k: "touch", ch }],
    [0x90 + n, 0x67, { k: "touch", ch }],
    [0xb0 + n, 0x21, { k: "wheel", part: "ring", ch }],
    [0xb0 + n, 0x22, { k: "wheel", part: "scratch", ch }],
    [0xb0 + n, 0x23, { k: "wheel", part: "ring", ch }],
    [0xb0 + n, 0x29, { k: "wheel", part: "search", ch }],
    [0xb0 + n, 0x00, { k: "abs", t: "tempo", ch, bits: "msb" }],
    [0xb0 + n, 0x20, { k: "abs", t: "tempo", ch, bits: "lsb" }],
    [0xb0 + n, 0x13, { k: "abs", t: "fader", ch, bits: "msb" }],
    [0xb0 + n, 0x33, { k: "abs", t: "fader", ch, bits: "lsb" }],
    [0xb0 + n, 0x07, { k: "abs", t: "hi", ch, bits: "msb" }],
    [0xb0 + n, 0x27, { k: "abs", t: "hi", ch, bits: "lsb" }],
    [0xb0 + n, 0x0b, { k: "abs", t: "mid", ch, bits: "msb" }],
    [0xb0 + n, 0x2b, { k: "abs", t: "mid", ch, bits: "lsb" }],
    [0xb0 + n, 0x0f, { k: "abs", t: "low", ch, bits: "msb" }],
    [0xb0 + n, 0x2f, { k: "abs", t: "low", ch, bits: "lsb" }],
    [0xb6, 0x17 + n, { k: "abs", t: "filter", ch, bits: "msb" }],
    [0xb6, 0x37 + n, { k: "abs", t: "filter", ch, bits: "lsb" }],
  ]),
  ...pioneerPads(),
  ...pioneerFx(),
  [0xb6, 0x1f, { k: "abs", t: "xfader", bits: "msb" }],
  [0xb6, 0x3f, { k: "abs", t: "xfader", bits: "lsb" }],
  ...(headphones ? ([
    [0xb6, 0x0d, { k: "abs", t: "phonesLevel", bits: "msb" }],
    [0xb6, 0x2d, { k: "abs", t: "phonesLevel", bits: "lsb" }],
  ] as Controller["binds"]) : []),
];

export const CONTROLLERS: Controller[] = [
  {
    id: "ddj-400", name: "Pioneer DJ DDJ-400", match: /ddj-?400/i,
    enc: "center", ticksPerTurn: 720, touch: true, vinylTop: true, ledOff: 0x00,
    binds: pioneer(true),
  },
  {
    id: "ddj-flx4", name: "Pioneer DJ DDJ-FLX4", match: /flx-?4/i,
    enc: "center", ticksPerTurn: 720, touch: true, vinylTop: true, ledOff: 0x00,
    binds: pioneer(false), // its headphone level is analog
  },
  {
    // Mixxx: Pioneer DDJ-200. No mid EQ messages beyond 7-bit; no headphone knobs.
    id: "ddj-200", name: "Pioneer DJ DDJ-200", match: /ddj-?200/i,
    enc: "center", ticksPerTurn: 128, touch: true, ledOff: 0x00,
    binds: [
      ...each((ch, n) => [
        [0x90 + n, 0x0b, { k: "button", b: "play", ch }],
        [0x90 + n, 0x0c, { k: "button", b: "cue", ch }],
        [0x90 + n, 0x58, { k: "button", b: "sync", ch }],
        [0x90 + n, 0x54, { k: "button", b: "pfl", ch }],
        [0x90 + n, 0x36, { k: "touch", ch }],
        [0xb0 + n, 0x21, { k: "wheel", part: "ring", ch }],
        [0xb0 + n, 0x22, { k: "wheel", part: "top", ch }],
        [0xb0 + n, 0x00, { k: "abs", t: "tempo", ch, bits: "msb" }],
        [0xb0 + n, 0x20, { k: "abs", t: "tempo", ch, bits: "lsb" }],
        [0xb0 + n, 0x13, { k: "abs", t: "fader", ch, bits: "msb" }],
        [0xb0 + n, 0x33, { k: "abs", t: "fader", ch, bits: "lsb" }],
        [0xb0 + n, 0x07, { k: "abs", t: "hi", ch, bits: "7" }],
        [0xb0 + n, 0x0b, { k: "abs", t: "mid", ch, bits: "7" }],
        [0xb0 + n, 0x0f, { k: "abs", t: "low", ch, bits: "7" }],
        [0xb6, 0x17 + n, { k: "abs", t: "filter", ch, bits: "7" }],
        ...[0, 1, 2, 3].map((i): [number, number, Bind] => [0x97 + 2 * n, i, { k: "hot", i, ch }]),
      ]),
      [0xb6, 0x1f, { k: "abs", t: "xfader", bits: "msb" }],
      [0xb6, 0x3f, { k: "abs", t: "xfader", bits: "lsb" }],
    ],
  },
  {
    // Mixxx: Numark Party Mix. No touch sensor: SCRATCH makes the wheel scratch, as amp's VINYL.
    // The pads follow the pad mode buttons: CUES (hot cues) or AUTO LOOP.
    id: "party-mix", name: "Numark Party Mix", match: /party\s*mix(?!\s*(ii|2|mk|live|pro))/i,
    enc: "twos", ticksPerTurn: 340, touch: false, ledOff: 0x01,
    binds: [
      ...each((ch, n) => [
        [0x90 + n, 0x00, { k: "button", b: "play", ch }],
        [0x90 + n, 0x01, { k: "button", b: "cue", ch }],
        [0x90 + n, 0x02, { k: "button", b: "sync", ch }],
        [0x90 + n, 0x1b, { k: "button", b: "pfl", ch }],
        [0x90 + n, 0x07, { k: "button", b: "vinyl", ch }],
        [0xb0 + n, 0x06, { k: "wheel", part: "any", ch }],
        [0xb0 + n, 0x09, { k: "abs", t: "tempo", ch, bits: "7", flip: true }],
        [0xb0 + n, 0x1c, { k: "abs", t: "fader", ch, bits: "7" }],
        [0xb0 + n, 0x18, { k: "abs", t: "hi", ch, bits: "7" }],
        [0xb0 + n, 0x19, { k: "abs", t: "low", ch, bits: "7" }],
        [0x94 + n, 0x00, { k: "padmode", mode: "hot", ch }],
        [0x94 + n, 0x0b, { k: "padmode", mode: "loop", ch }],
        ...[0, 1, 2, 3].map((i): [number, number, Bind] => [0x94 + n, 0x14 + i, { k: "pad", i, ch }]),
      ]),
      [0xbf, 0x08, { k: "abs", t: "xfader", bits: "7" }],
      [0xbf, 0x0d, { k: "abs", t: "phonesMix", bits: "7" }],
      [0xbf, 0x0c, { k: "abs", t: "phonesLevel", bits: "7" }],
    ],
  },
  {
    // Mixxx: Numark DJ2GO2 Touch. Its knob above the fader drives the filter in Mixxx; amp does the same.
    id: "dj2go2-touch", name: "Numark DJ2GO2 Touch", match: /dj2go2\s*touch/i,
    enc: "twos", ticksPerTurn: 236, touch: true, ledOff: 0x00,
    binds: [
      ...each((ch, n) => [
        [0x90 + n, 0x00, { k: "button", b: "play", ch }],
        [0x90 + n, 0x01, { k: "button", b: "cue", ch }],
        [0x90 + n, 0x02, { k: "button", b: "sync", ch }],
        [0x90 + n, 0x1b, { k: "button", b: "pfl", ch }],
        [0x90 + n, 0x06, { k: "touch", ch }],
        [0xb0 + n, 0x06, { k: "wheel", part: "any", ch }],
        [0xb0 + n, 0x09, { k: "abs", t: "tempo", ch, bits: "7" }],
        [0xb0 + n, 0x16, { k: "abs", t: "filter", ch, bits: "7" }],
        ...[0, 1, 2, 3].map((i): [number, number, Bind] => [0x94 + n, 0x01 + i, { k: "hot", i, ch }]),
        ...[1, 2, 4, 8].map((beats, i): [number, number, Bind] => [0x94 + n, 0x11 + i, { k: "loop", beats, ch }]),
      ]),
      [0xbf, 0x08, { k: "abs", t: "xfader", bits: "7" }],
      [0xbf, 0x0c, { k: "abs", t: "phonesLevel", bits: "7" }],
    ],
  },
  ...([200, 300] as const).map((model): Controller => ({
    // Mixxx: Hercules DJControl Inpulse 200 / 300. Deck A is MIDI channel 2, deck B channel 3.
    // The wheel sends one tick per message, 248 a turn; top turns and ring turns come on separate CCs.
    id: `inpulse-${model}`, name: `Hercules DJControl Inpulse ${model}`, match: new RegExp(`inpulse\\s*${model}(?!\\s*mk)`, "i"),
    enc: "twos", ticksPerTurn: 248, touch: true, ledOff: 0x00,
    binds: [
      ...each((ch, n) => [
        [0x91 + n, 0x07, { k: "button", b: "play", ch }],
        [0x91 + n, 0x06, { k: "button", b: "cue", ch }],
        [0x91 + n, 0x05, { k: "button", b: "sync", ch }],
        [0x91 + n, 0x0c, { k: "button", b: "pfl", ch }],
        [0x91 + n, 0x03, { k: "button", b: "vinyl", ch }],
        [0x91 + n, 0x08, { k: "touch", ch }],
        [0xb1 + n, 0x0a, { k: "wheel", part: "top", ch }],
        [0xb1 + n, 0x09, { k: "wheel", part: "ring", ch }],
        [0xb1 + n, 0x08, { k: "abs", t: "tempo", ch, bits: "msb", flip: true }],
        [0xb1 + n, 0x28, { k: "abs", t: "tempo", ch, bits: "lsb", flip: true }],
        [0xb1 + n, 0x00, { k: "abs", t: "fader", ch, bits: "7" }],
        [0xb1 + n, 0x04, { k: "abs", t: "hi", ch, bits: "7" }],
        ...(model === 300 ? [[0xb1 + n, 0x03, { k: "abs", t: "mid", ch, bits: "7" }] as [number, number, Bind]] : []),
        [0xb1 + n, 0x02, { k: "abs", t: "low", ch, bits: "7" }],
        [0xb1 + n, 0x01, { k: "abs", t: "filter", ch, bits: "7" }],
        ...[0, 1, 2, 3].map((i): [number, number, Bind] => [0x96 + n, i, { k: "hot", i, ch }]),
        ...(model === 200 ? [1, 2, 4, 8].map((beats, i): [number, number, Bind] => [0x96 + n, 0x10 + i, { k: "loop", beats, ch }]) : []),
      ]),
      [0xb0, 0x00, { k: "abs", t: "xfader", bits: "7" }],
    ],
  })),
];

export function controllerFor(portName: string): Controller | null {
  return CONTROLLERS.find((c) => c.match.test(portName)) ?? null;
}
