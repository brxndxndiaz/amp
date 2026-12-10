/**
 * Practising alone: the decks (paused, where they were), the mixer and each
 * loaded track's cues are kept on this device, so a reload picks up where you
 * left off.
 */
import { saveSession, savedSession } from "./store";
import type { HotMeta, Loop } from "../deck/engine";
import type { DeckBay } from "../deck/bay";
import type { ChannelState, Ch, Mixer } from "../mix/mixer";
import type { Library } from "./library.svelte";
import type { FxRack, FxSnap } from "../fx/rack.svelte";

interface SoloState {
  decks: Partial<Record<Ch, { id: string; pos: number; pitch: number; cue: number; hot: (number | null)[]; hm?: (HotMeta | null)[]; loop: Loop | null; key?: number }>>;
  /** The effects as they were set (none on, nothing held). */
  fx?: FxSnap;
  mix: { a: ChannelState; b: ChannelState; x: number; xc?: number; phones: { mix: number; level: number } };
  cur: Ch;
}

const CHANNEL_KEYS = ["hi", "mid", "low", "filter", "fader"] as const;
/** Also kept here, synchronously: a page going away can't wait for IndexedDB to finish. */
const LOCAL = "amp.solo";

export class Solo {
  private restoring = false;
  private timer = 0;

  constructor(private bay: DeckBay, private mixer: Mixer, private fx: FxRack, private library: Library, private active: () => boolean, private cur: () => Ch) {}

  /** Save a moment after things change (at once when the page goes away). */
  schedule(): void {
    if (!this.active() || this.restoring || this.timer) return;
    this.timer = window.setTimeout(() => this.save(), 1500);
  }

  /** Save the decks, the mixer and each loaded track's cues. */
  save(): void {
    clearTimeout(this.timer);
    this.timer = 0;
    if (!this.active() || this.restoring) return;
    const m = this.mixer;
    const state: SoloState = {
      decks: {},
      mix: { a: { ...m.state.a }, b: { ...m.state.b }, x: m.xfader, xc: m.xCurve, phones: { mix: m.phones.mix, level: m.phones.level } },
      cur: this.cur(),
      fx: (() => { const f = this.fx.snapshot(); return { ...f, beat: { ...f.beat, on: false }, pad: { a: null, b: null }, smp: { ...f.smp, slots: [], hits: [] } }; })(),
    };
    for (const ch of ["a", "b"] as Ch[]) {
      const t = this.bay.loaded[ch], d = this.bay.decks[ch];
      if (!t || !d.buf) continue;
      const src = this.bay.sourceOf(t);
      state.decks[ch] = { id: src.id, pos: d.position(), pitch: d.pitch, cue: d.cue, hot: [...d.hotCues], hm: d.hotMeta.map((m) => (m ? { ...m } : null)), loop: d.loop ? { ...d.loop } : null, key: d.keyShift };
      if (d.marksSet && JSON.stringify(src.marks ?? null) !== JSON.stringify(d.marks)) { src.marks = { ...d.marks }; this.library.remember(src); }
      if (src.cue !== d.cue || JSON.stringify(src.hot) !== JSON.stringify(d.hotCues) || JSON.stringify(src.hotMeta ?? null) !== JSON.stringify(d.hotMeta)) { src.cue = d.cue; src.hot = [...d.hotCues]; src.hotMeta = d.hotMeta.map((m) => (m ? { ...m } : null)); this.library.remember(src); }
    }
    try { localStorage.setItem(LOCAL, JSON.stringify(state)); } catch { /* storage off: IndexedDB only */ }
    void saveSession(state);
  }

  /** Put back what was on the decks (paused, where they were) and the mixer as it was. Returns the deck that was selected. */
  async restore(): Promise<Ch | null> {
    let s: SoloState | null = null;
    try { s = JSON.parse(localStorage.getItem(LOCAL) ?? "null"); } catch { /* none */ }
    s ??= await savedSession<SoloState>();
    if (!s || !this.active()) return null;
    this.restoring = true;
    try {
      const m = this.mixer;
      for (const ch of ["a", "b"] as Ch[]) for (const k of CHANNEL_KEYS) m.set(ch, k, s.mix[ch][k]);
      m.setX(s.mix.x);
      if (typeof s.mix.xc === "number") m.setXCurve(s.mix.xc);
      m.setPhones("mix", s.mix.phones.mix);
      m.setPhones("level", s.mix.phones.level);
      if (s.fx) this.fx.apply(s.fx, 0, () => {});
      await Promise.all((["a", "b"] as Ch[]).map(async (ch) => {
        const d = s.decks[ch];
        const t = d && this.library.find(d.id);
        if (!d || !t || !t.read || this.bay.loaded[ch]) return;
        try {
          this.bay.put(ch, t, await this.bay.audioFor(t));
          this.bay.decks[ch].follow({ pos: d.pos, speed: 0, playing: false, pitch: d.pitch, cue: d.cue, hot: d.hot, hm: d.hm, loop: d.loop, key: d.key ?? 0 });
        } catch { /* that track isn't here any more */ }
      }));
    } finally {
      this.restoring = false;
    }
    return s.cur === "a" || s.cur === "b" ? s.cur : null;
  }
}
