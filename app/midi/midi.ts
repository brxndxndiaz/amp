/**
 * DJ controllers over Web MIDI: a controller plays amp's decks and mixer the way
 * the screen does, with the same rules (in a room, only your decks and the
 * shared mixer answer; listeners have no controls).
 *
 * - Known controllers (app/midi/controllers.ts) work as soon as they're plugged
 *   in. Anything else can be taught control by control with LEARN; what's taught
 *   is kept on this device, by the port's name.
 * - Faders and knobs take over softly, like rekordbox's soft takeover: once
 *   something else has moved a control (the screen, SYNC, the partner in a room),
 *   the hardware only takes it back when it reaches or crosses the value. While
 *   nothing is playing, the hardware just sets it, since nobody hears a jump.
 * - LEDs follow amp's state on controllers amp knows.
 *
 * Web MIDI exists in Chrome, Edge and Firefox, on desktop and Android; Safari and
 * every browser on iPhone have none, so amp doesn't offer it there.
 */
import type { Ch } from "../mix/mixer";
import type { Jog } from "../deck/jog";
import { controllerFor, type Bind, type ButtonAction, type Controller, type FxAction, type Target } from "./controllers";
import { PAD_MODES, type PadMode } from "../deck/pads";
import type { FxTarget } from "../fx/rack.svelte";

export interface MidiHost {
  press(ch: Ch, b: ButtonAction, down: boolean): void;
  hot(ch: Ch, i: number): void;
  loop(ch: Ch, beats: number): void;
  /** A performance pad pressed or let go, in a pad mode (the deck's own, unless the controller says). */
  pad(ch: Ch, i: number, down: boolean, opts: { mode?: PadMode; shift?: boolean }): void;
  padMode(ch: Ch): PadMode;
  setPadMode(ch: Ch, mode: PadMode): void;
  /** The BEAT FX section. */
  fx(a: FxAction): void;
  fxTarget(t: FxTarget): void;
  fxTargetNow(): FxTarget;
  jog(ch: Ch): Jog;
  /** The control's value in amp's own units. */
  value(t: Target, ch?: Ch): number;
  /** Set it (the host applies the room's rules). */
  set(t: Target, ch: Ch | undefined, v: number): void;
  /** Does this phone play this deck? */
  plays(ch: Ch): boolean;
  /** Is anything (or this deck) playing? */
  live(ch?: Ch): boolean;
  /** LED state for a bound control. */
  lit(b: Bind): boolean;
  /** Devices or status changed. */
  changed(): void;
  /** A short note on a deck (a fader waiting to be picked up). */
  hint(ch: Ch, text: string): void;
}

/** Everything LEARN can teach, in the order the sheet lists it. */
export interface LearnRow { key: string; label: string; bind: Bind; jog?: boolean }
export const LEARN_ROWS: LearnRow[] = (["a", "b"] as Ch[]).flatMap((ch): LearnRow[] => {
  const D = ch.toUpperCase();
  return [
    { key: `play:${ch}`, label: `${D} PLAY`, bind: { k: "button", b: "play", ch } },
    { key: `cue:${ch}`, label: `${D} CUE`, bind: { k: "button", b: "cue", ch } },
    { key: `sync:${ch}`, label: `${D} SYNC`, bind: { k: "button", b: "sync", ch } },
    { key: `vinyl:${ch}`, label: `${D} VINYL`, bind: { k: "button", b: "vinyl", ch } },
    { key: `loopIn:${ch}`, label: `${D} LOOP IN`, bind: { k: "button", b: "loopIn", ch } },
    { key: `loopOut:${ch}`, label: `${D} LOOP OUT`, bind: { k: "button", b: "loopOut", ch } },
    { key: `reloop:${ch}`, label: `${D} RELOOP/EXIT`, bind: { k: "button", b: "reloop", ch } },
    { key: `loopHalf:${ch}`, label: `${D} LOOP ½`, bind: { k: "button", b: "loopHalf", ch } },
    { key: `loopDouble:${ch}`, label: `${D} LOOP 2×`, bind: { k: "button", b: "loopDouble", ch } },
    { key: `slip:${ch}`, label: `${D} SLIP`, bind: { k: "button", b: "slip", ch } },
    { key: `quantize:${ch}`, label: `${D} QUANTIZE`, bind: { k: "button", b: "quantize", ch } },
    { key: `reverse:${ch}`, label: `${D} REVERSE`, bind: { k: "button", b: "reverse", ch } },
    { key: `censor:${ch}`, label: `${D} CENSOR (hold)`, bind: { k: "button", b: "censor", ch } },
    ...[0, 1, 2, 3].map((i): LearnRow => ({ key: `hot${i}:${ch}`, label: `${D} HOT CUE ${"ABCD"[i]}`, bind: { k: "hot", i, ch } })),
    ...[1, 2, 4, 8].map((beats): LearnRow => ({ key: `loop${beats}:${ch}`, label: `${D} LOOP ${beats}`, bind: { k: "loop", beats, ch } })),
    // Pads that follow the deck's pad mode (chosen on screen, or with the mode rows below).
    ...[0, 1, 2, 3, 4, 5, 6, 7].map((i): LearnRow => ({ key: `pad${i}:${ch}`, label: `${D} PAD ${i + 1}`, bind: { k: "pad", i, ch } })),
    ...PAD_MODES.map((m): LearnRow => ({ key: `mode-${m.mode}:${ch}`, label: `${D} ${m.name} MODE`, bind: { k: "padmode", mode: m.mode, ch } })),
    { key: `touch:${ch}`, label: `${D} JOG TOUCH`, bind: { k: "touch", ch } },
    { key: `jog:${ch}`, label: `${D} JOG`, bind: { k: "wheel", part: "any", ch }, jog: true },
    { key: `ring:${ch}`, label: `${D} JOG RING`, bind: { k: "wheel", part: "ring", ch }, jog: true },
    { key: `tempo:${ch}`, label: `${D} TEMPO`, bind: { k: "abs", t: "tempo", ch, bits: "7" } },
    { key: `hi:${ch}`, label: `${D} HI`, bind: { k: "abs", t: "hi", ch, bits: "7" } },
    { key: `mid:${ch}`, label: `${D} MID`, bind: { k: "abs", t: "mid", ch, bits: "7" } },
    { key: `low:${ch}`, label: `${D} LOW`, bind: { k: "abs", t: "low", ch, bits: "7" } },
    { key: `filter:${ch}`, label: `${D} FILTER`, bind: { k: "abs", t: "filter", ch, bits: "7" } },
    { key: `pfl:${ch}`, label: `${D} HEADPHONE CUE`, bind: { k: "button", b: "pfl", ch } },
    { key: `fader:${ch}`, label: `${D} CHANNEL FADER`, bind: { k: "abs", t: "fader", ch, bits: "7" } },
  ];
}).concat([
  { key: "xfader", label: "CROSSFADER", bind: { k: "abs", t: "xfader", bits: "7" } },
  { key: "phonesMix", label: "PHONES CUE · MST", bind: { k: "abs", t: "phonesMix", bits: "7" } },
  { key: "phonesLevel", label: "PHONES LEVEL", bind: { k: "abs", t: "phonesLevel", bits: "7" } },
  { key: "fx-onoff", label: "BEAT FX ON/OFF", bind: { k: "fx", a: "onoff" } },
  { key: "fx-next", label: "BEAT FX SELECT", bind: { k: "fx", a: "next" } },
  { key: "fx-beatdown", label: "BEAT FX ◀", bind: { k: "fx", a: "beatdown" } },
  { key: "fx-beatup", label: "BEAT FX ▶", bind: { k: "fx", a: "beatup" } },
  { key: "fxLevel", label: "BEAT FX LEVEL/DEPTH", bind: { k: "abs", t: "fxLevel", bits: "7" } },
]);

/** What LEARN keeps for a port. */
interface Taught {
  enc: "center" | "twos";
  ticksPerTurn: number;
  ringTicksPerTurn?: number;
  binds: [number, number, string][]; // status, data1, LEARN_ROWS key (and ":lsb" for a 14-bit partner)
}

export interface Device {
  name: string;
  input: MIDIInput;
  output: MIDIOutput | null;
  known: Controller | null;
  taught: Taught | null;
}

const STORE = "amp.midi.taught.";
const NEAR = 0.035;

// ---------- hardware position (0..1) <-> amp's units ----------
const centred = (v: number, dead: number) => { const x = Math.max(-1, Math.min(1, (v - 0.5) * 2)); return Math.abs(x) < dead ? 0 : x; };
function toAmp(t: Target, v: number): number {
  switch (t) {
    case "tempo": { let pct = (v * 2 - 1) * 8; if (Math.abs(pct) < 0.15) pct = 0; return Math.round(pct * 10) / 10; }
    case "fader": case "fxLevel": return v;
    case "xfader": return centred(v, 0.04);
    case "phonesLevel": return v * 2 - 1;
    default: return centred(v, 0.03); // EQ, filter, headphone mix: centre detent
  }
}
function fromAmp(t: Target, x: number): number {
  switch (t) {
    case "tempo": return (x / 8 + 1) / 2;
    case "fader": case "fxLevel": return x;
    default: return (x + 1) / 2;
  }
}
const isDeckTarget = (t: Target) => t === "tempo";

export class Midi {
  static supported(): boolean {
    return typeof navigator !== "undefined" && typeof navigator.requestMIDIAccess === "function";
  }

  status: "off" | "asking" | "denied" | "on" = "off";
  devices: Device[] = [];
  /** LEARN in progress: the port, the row, and what's been seen. */
  learning: { device: string; row: LearnRow; ticks: number; first: [number, number] | null; enc: "center" | "twos" | null; lsbWait: number } | null = null;

  private access: MIDIAccess | null = null;
  private binds = new Map<string, Map<number, Bind>>();
  private touchHeld = new Map<string, Record<Ch, boolean>>();
  private msb = new Map<string, number>();
  private msbTimer = new Map<string, number>();
  private takeover = new Map<string, { picked: boolean; lastHw?: number; lastSet?: number }>();
  private leds = new Map<string, number>();

  constructor(private readonly host: MidiHost) {}

  /** Connect without asking if this site already has MIDI permission. */
  async autoConnect(): Promise<void> {
    if (!Midi.supported()) return;
    try {
      const p = await navigator.permissions.query({ name: "midi" as PermissionName });
      if (p.state === "granted") await this.connect();
    } catch { /* no permissions API for MIDI here: wait for a tap */ }
  }

  async connect(): Promise<void> {
    if (!Midi.supported() || this.status === "on" || this.status === "asking") return;
    this.status = "asking";
    this.host.changed();
    try {
      this.access = await navigator.requestMIDIAccess({ sysex: false });
    } catch {
      this.status = "denied";
      this.host.changed();
      return;
    }
    this.status = "on";
    this.access.onstatechange = () => this.scan();
    this.scan();
  }

  private scan(): void {
    if (!this.access) return;
    const outs: MIDIOutput[] = [], ins: MIDIInput[] = [];
    this.access.outputs.forEach((o) => outs.push(o));
    this.access.inputs.forEach((i) => ins.push(i));
    const next: Device[] = [];
    for (const input of ins) {
      if (input.state !== "connected") continue;
      const name = input.name ?? "MIDI device";
      const known = controllerFor(name);
      const output = outs.find((o) => o.state === "connected" && o.name === name)
        ?? (known ? outs.find((o) => o.state === "connected" && known.match.test(o.name ?? "")) ?? null : null);
      const old = this.devices.find((d) => d.input === input);
      next.push({ name, input, output, known, taught: old?.taught ?? load(name) });
      input.onmidimessage = (e: MIDIMessageEvent) => this.message(name, e.data);
    }
    for (const d of this.devices) if (!next.some((n) => n.input === d.input)) { d.input.onmidimessage = null; this.forgetState(d.name); }
    this.devices = next;
    for (const d of next) this.index(d);
    this.leds.clear(); // a re-plugged controller starts dark: send every LED again
    this.host.changed();
  }

  private forgetState(name: string): void {
    for (const m of [this.takeover, this.msb, this.leds] as Map<string, unknown>[]) for (const k of [...m.keys()]) if (k.startsWith(name + "|")) m.delete(k);
  }

  /** The device's message table: built-in bindings, then anything taught on top. */
  private index(d: Device): void {
    const m = new Map<number, Bind>();
    for (const [s, n, b] of d.known?.binds ?? []) m.set((s << 8) | n, b);
    for (const [s, n, key] of d.taught?.binds ?? []) {
      const lsb = key.endsWith(":lsb");
      const row = LEARN_ROWS.find((r) => r.key === (lsb ? key.slice(0, -4) : key));
      if (!row) continue;
      let b: Bind = row.bind;
      if (b.k === "abs") b = { ...b, bits: lsb ? "lsb" : d.taught!.binds.some(([, , k]) => k === key + ":lsb") ? "msb" : "7" };
      m.set((s << 8) | n, b);
    }
    this.binds.set(d.name, m);
    if (!this.touchHeld.has(d.name)) this.touchHeld.set(d.name, { a: false, b: false });
  }

  private device(name: string): Device | undefined {
    return this.devices.find((d) => d.name === name);
  }

  // ---------- incoming ----------

  private message(name: string, data: Uint8Array | null): void {
    if (!data || data.length < 3) return;
    let status = data[0];
    const d1 = data[1], d2 = data[2];
    const type = status & 0xf0;
    if (type !== 0x80 && type !== 0x90 && type !== 0xb0) return;
    let value = d2;
    if (type === 0x80) { status = 0x90 | (status & 0x0f); value = 0; }
    if (this.learning?.device === name) { this.learnMessage(status, d1, value); return; }
    const b = this.binds.get(name)?.get((status << 8) | d1);
    const dev = this.device(name);
    if (!b || !dev) return;
    this.apply(dev, status, d1, b, value);
  }

  private apply(dev: Device, status: number, d1: number, b: Bind, value: number): void {
    const h = this.host;
    const down = value > 0;
    switch (b.k) {
      case "button":
        if (!h.plays(b.ch) && b.b !== "pfl" && !((b.b === "cue" || b.b === "censor") && !down)) return;
        if (b.b === "cue" || b.b === "censor") h.press(b.ch, b.b, down);
        else if (down) h.press(b.ch, b.b, true);
        return;
      case "hot": if (down && h.plays(b.ch)) h.hot(b.ch, b.i); return;
      case "loop": if (down && h.plays(b.ch)) h.loop(b.ch, b.beats); return;
      case "pad": {
        // A four-pad controller that only follows the mode: hot cues A–D, or loops of 1, 2, 4 and 8 beats.
        const mode = b.mode ?? h.padMode(b.ch);
        if (!b.mode && mode === "hot") { if (down && h.plays(b.ch)) h.hot(b.ch, b.i); return; }
        if (!b.mode && mode === "loop" && dev.known) { if (down && h.plays(b.ch)) h.loop(b.ch, [1, 2, 4, 8][b.i]); return; }
        h.pad(b.ch, b.i, down, { mode: b.mode, shift: b.shift });
        return;
      }
      case "padmode": if (down) h.setPadMode(b.ch, b.mode); return;
      case "fx": if (down) h.fx(b.a); return;
      case "fxch": {
        // A lever: the position it moves to says "on"; the one it leaves says "off".
        if (down) h.fxTarget(b.t);
        else if (b.t !== "master" && h.fxTargetNow() === b.t) h.fxTarget("master");
        return;
      }
      case "touch": {
        this.touchHeld.get(dev.name)![b.ch] = down;
        if (h.plays(b.ch) || !down) h.jog(b.ch).touchTop(down, dev.known?.vinylTop || undefined);
        return;
      }
      case "wheel": {
        if (!h.plays(b.ch)) return;
        const enc = dev.known?.enc ?? dev.taught?.enc ?? "twos";
        const ticks = enc === "center" ? value - 64 : value < 64 ? value : value - 128;
        const ring = b.part === "ring" && !dev.known && dev.taught?.ringTicksPerTurn;
        const perTurn = (ring ? dev.taught!.ringTicksPerTurn : dev.known?.ticksPerTurn ?? dev.taught?.ticksPerTurn) || 300;
        const hasTouch = dev.known ? dev.known.touch : !!dev.taught?.binds.some(([, , k]) => k === `touch:${b.ch}`);
        const part = b.part !== "any" ? b.part : hasTouch && !this.touchHeld.get(dev.name)![b.ch] ? "ring" : "top";
        h.jog(b.ch).ticks(ticks / perTurn, part);
        return;
      }
      case "abs": {
        const key = `${dev.name}|${b.t}:${b.ch ?? ""}`;
        if (b.bits === "7") { this.absolute(key, b, value / 127); return; }
        if (b.bits === "msb") {
          // Wait a moment for the LSB, which follows straight after; use the MSB alone if it doesn't come.
          this.msb.set(key, value);
          clearTimeout(this.msbTimer.get(key));
          this.msbTimer.set(key, window.setTimeout(() => this.absolute(key, b, value / 127), 4));
          return;
        }
        clearTimeout(this.msbTimer.get(key));
        const hi = this.msb.get(key);
        if (hi === undefined) return;
        this.absolute(key, b, ((hi << 7) | value) / 16383);
        return;
      }
    }
  }

  /** A fader or knob at hardware position v (0..1), with soft takeover. */
  private absolute(key: string, b: Extract<Bind, { k: "abs" }>, raw: number): void {
    const h = this.host;
    if (b.ch && isDeckTarget(b.t) && !h.plays(b.ch)) return;
    const v = b.flip ? 1 - raw : raw;
    const st = this.takeover.get(key) ?? { picked: false };
    this.takeover.set(key, st);
    const curV = fromAmp(b.t, h.value(b.t, b.ch));
    // Something else moved it since the hardware last did: take over again.
    if (st.picked && st.lastSet !== undefined && Math.abs(curV - fromAmp(b.t, st.lastSet)) > 0.01) st.picked = false;
    if (!st.picked) {
      const silent = !h.live(isDeckTarget(b.t) ? b.ch : undefined);
      const near = Math.abs(v - curV) < NEAR;
      const crossed = st.lastHw !== undefined && (st.lastHw - curV) * (v - curV) <= 0;
      if (silent || near || crossed) st.picked = true;
    }
    st.lastHw = v;
    if (!st.picked) {
      // Say so, or a fader that waits to be picked up looks broken.
      if (b.ch && isDeckTarget(b.t)) {
        h.hint(b.ch, `tempo fader: slide it toward ${v < curV ? "+" : "−"} until it meets the deck's tempo`);
      }
      return;
    }
    h.set(b.t, b.ch, toAmp(b.t, v));
    st.lastSet = h.value(b.t, b.ch);
  }

  // ---------- LEDs ----------

  /** Send any LED that changed. Cheap: call it every frame. */
  updateLeds(): void {
    for (const d of this.devices) {
      if (!d.output || !d.known) continue;
      for (const [s, n, b] of d.known.binds) {
        if (b.k !== "button" && b.k !== "hot" && b.k !== "loop" && b.k !== "pad" && b.k !== "padmode" && !(b.k === "fx" && b.a === "onoff")) continue;
        if ((s & 0xf0) !== 0x90) continue;
        const on = this.host.lit(b);
        const val = on ? 0x7f : d.known.ledOff;
        const key = `${d.name}|${s}:${n}`;
        if (this.leds.get(key) === val) continue;
        this.leds.set(key, val);
        try { d.output.send([s, n, val]); } catch { /* unplugged mid-send */ }
      }
    }
  }

  // ---------- LEARN ----------

  startLearn(device: string, row: LearnRow): void {
    this.learning = { device, row, ticks: 0, first: null, enc: null, lsbWait: 0 };
    this.host.changed();
  }

  cancelLearn(): void {
    if (this.learning) clearTimeout(this.learning.lsbWait);
    this.learning = null;
    this.host.changed();
  }

  /** For a jog: the wheel has been turned once round. */
  finishJog(): void {
    const l = this.learning;
    if (!l || !l.row.jog || !l.first || !l.enc) return;
    const t = this.taughtFor(l.device);
    t.enc = l.enc;
    const turns = Math.max(16, Math.abs(l.ticks));
    if (l.row.bind.k === "wheel" && l.row.bind.part === "ring") t.ringTicksPerTurn = turns;
    else t.ticksPerTurn = turns;
    this.teach(l.device, l.first[0], l.first[1], l.row.key);
    this.learning = null;
    this.saveAndIndex(l.device);
  }

  forget(device: string): void {
    const d = this.device(device);
    try { localStorage.removeItem(STORE + device); } catch { /* storage off */ }
    if (d) { d.taught = null; this.index(d); }
    this.host.changed();
  }

  /** Which LEARN rows this device answers (built in or taught). */
  mapped(device: string): Set<string> {
    const out = new Set<string>();
    const m = this.binds.get(device);
    if (!m) return out;
    for (const b of m.values()) {
      const row = LEARN_ROWS.find((r) => sameBind(r.bind, b));
      if (row) out.add(row.key);
      if (b.k === "pad" && b.mode && !b.shift) out.add(`pad${b.i}:${b.ch}`);
      if (b.k === "pad" && (!b.mode || b.mode === "hot") && b.i < 4) out.add(`hot${b.i}:${b.ch}`);
      if (b.k === "pad" && (!b.mode || b.mode === "loop")) { const beats = [1, 2, 4, 8][b.i - (b.mode ? 2 : 0)]; if (beats) out.add(`loop${beats}:${b.ch}`); }
      if (b.k === "wheel" && (b.part === "top" || b.part === "scratch")) out.add(`jog:${b.ch}`);
    }
    return out;
  }

  private learnMessage(status: number, d1: number, value: number): void {
    const l = this.learning!;
    const type = status & 0xf0;
    const b = l.row.bind;
    if (l.row.jog) {
      if (type !== 0xb0) return; // touch notes while turning: not this
      if (!l.first) {
        l.first = [status, d1];
        l.enc = value > 64 && value < 112 ? "center" : "twos";
      }
      if (l.first[0] !== status || l.first[1] !== d1) return;
      l.ticks += l.enc === "center" ? value - 64 : value < 64 ? value : value - 128;
      this.host.changed();
      return;
    }
    if (b.k === "abs") {
      if (type !== 0xb0) return;
      if (!l.first) {
        l.first = [status, d1];
        this.teach(l.device, status, d1, l.row.key);
        // A 14-bit control sends its LSB 32 numbers higher, straight after: wait briefly for it.
        l.lsbWait = window.setTimeout(() => this.doneLearning(), 250);
        return;
      }
      if (status === l.first[0] && d1 === l.first[1] + 0x20) {
        clearTimeout(l.lsbWait);
        this.teach(l.device, status, d1, l.row.key + ":lsb");
        this.doneLearning();
      }
      return;
    }
    // Buttons, pads, touch: the next press.
    if (type !== 0x90 || value === 0) return;
    this.teach(l.device, status, d1, l.row.key);
    this.doneLearning();
  }

  private doneLearning(): void {
    const l = this.learning;
    this.learning = null;
    if (l) this.saveAndIndex(l.device);
  }

  private taughtFor(device: string): Taught {
    const d = this.device(device)!;
    d.taught ??= { enc: d.known?.enc ?? "twos", ticksPerTurn: d.known?.ticksPerTurn ?? 300, binds: [] };
    return d.taught;
  }

  /** One message, one control: re-teaching a control or a message replaces the old binding. */
  private teach(device: string, status: number, d1: number, key: string): void {
    const t = this.taughtFor(device);
    const base = key.replace(/:lsb$/, "");
    t.binds = t.binds.filter(([s, n, k]) => !(s === status && n === d1) && k !== key && !(key === base && k === base + ":lsb"));
    t.binds.push([status, d1, key]);
  }

  private saveAndIndex(device: string): void {
    const d = this.device(device);
    if (!d) return;
    try { if (d.taught) localStorage.setItem(STORE + device, JSON.stringify(d.taught)); } catch { /* storage off: kept until reload */ }
    // Taught controls replace any built-in binding for the same message.
    this.index(d);
    this.host.changed();
  }
}

function load(name: string): Taught | null {
  try {
    const raw = localStorage.getItem(STORE + name);
    if (!raw) return null;
    const t = JSON.parse(raw) as Taught;
    if (!Array.isArray(t.binds) || (t.enc !== "center" && t.enc !== "twos") || !(t.ticksPerTurn > 0)) return null;
    return t;
  } catch {
    return null;
  }
}

function sameBind(a: Bind, b: Bind): boolean {
  if (a.k !== b.k) return false;
  switch (a.k) {
    case "button": return b.k === "button" && a.b === b.b && a.ch === b.ch;
    case "hot": return b.k === "hot" && a.i === b.i && a.ch === b.ch;
    case "loop": return b.k === "loop" && a.beats === b.beats && a.ch === b.ch;
    case "touch": return b.k === "touch" && a.ch === b.ch;
    case "pad": return b.k === "pad" && a.i === b.i && a.ch === b.ch && !b.mode;
    case "padmode": return b.k === "padmode" && a.mode === b.mode && a.ch === b.ch;
    case "fx": return b.k === "fx" && a.a === b.a;
    case "wheel": return b.k === "wheel" && a.ch === b.ch && (a.part === b.part || (a.part === "any" && b.part === "top"));
    case "abs": return b.k === "abs" && a.t === b.t && a.ch === b.ch;
    default: return false;
  }
}
