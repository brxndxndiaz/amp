/**
 * What the screen shows: which deck the controls drive, which tab, the layout,
 * which sheet is open, and short notes. The decks, mixer and room live in plain
 * classes (app/deck, app/mix, app/room) that the views don't own; whenever they
 * change, `bump()` tells every view that shows them to read them again.
 */
import type { Ch } from "../mix/mixer";
import type { PadMode } from "../deck/pads";

export type Tab = "DECK" | "MIX" | "BROWSE";
/**
 * Three layouts, picked from the screen size:
 * - phone: portrait phone. One deck at a time (A | B switch), DECK / MIX / BROWSE tabs.
 * - landscape: short landscape (phone on its side). Both decks side by side under
 *   both waveforms; the mixer is a tab because it can't fit beside them.
 * - booth: tablet or desktop. Deck A, mixer, deck B, like a real booth; BROWSE is a tab.
 */
export type Layout = "phone" | "landscape" | "booth";
export type Role = "solo" | "dj" | "listen";
export type Sheet = "room" | "account" | "keys" | "midi" | null;

export const other = (ch: Ch): Ch => (ch === "a" ? "b" : "a");
export const CHANNELS: readonly Ch[] = ["a", "b"];

export function pickLayout(w = innerWidth, h = innerHeight): Layout {
  if (w >= 760 && h >= 560) return "booth";
  if (w > h && w >= 600) return "landscape";
  return "phone";
}

export class Ui {
  /** Deck, mixer or room state changed: views that show it read it again. */
  v = $state(0);
  cur = $state<Ch>("a");
  tab = $state<Tab>("DECK");
  layout = $state<Layout>(pickLayout());
  /** Decks, mixer and library all on one screen (no DECK / BROWSE switching). */
  one = $state(false);
  role = $state<Role>("solo");
  sheet = $state<Sheet>(null);
  gridOpen = $state<Record<Ch, boolean>>({ a: false, b: false });
  /** A short note in place of a deck's track title (why SYNC didn't, say). */
  deckNote = $state<Record<Ch, string>>({ a: "", b: "" });
  /** A note above the track list. */
  browseNote = $state("");
  /** DJs: the line over the waveforms to say something in the room's chat. */
  djSay = $state(false);
  /** Each deck's pad mode (the screen's pads and a controller's follow the same one). */
  padMode = $state<Record<Ch, PadMode>>({ a: "hot", b: "hot" });
  /** BEAT JUMP size per deck, times the pads' 1, 2, 4, 8 beats. */
  jumpScale = $state<Record<Ch, number>>({ a: 1, b: 1 });
  /** The deck whose pad mode menu is open. */
  padMenu = $state<Ch | null>(null);
  /** The waveform's zoom (beats across, both decks) and colours, kept on this device. */
  wave = $state<{ beats: number; style: "3band" | "rgb" | "mono" }>(loadWave());
  setWave(change: Partial<{ beats: number; style: "3band" | "rgb" | "mono" }>): void {
    this.wave = { ...this.wave, ...change };
    try { localStorage.setItem("amp.wave", JSON.stringify(this.wave)); } catch { /* storage off */ }
  }
  /** Listeners: the 3D lounge is showing (the plain waveforms step aside). */
  loungeOn = $state(false);
  /** Which eight of the sixteen hot cues the pads show: 0 (A–H) or 1 (I–P). */
  hotPage = $state<Record<Ch, 0 | 1>>({ a: 0, b: 0 });
  /** EDIT on a deck's hot cue pads: a set pad opens its colour and name instead of jumping. */
  hotEdit = $state<Record<Ch, boolean>>({ a: false, b: false });
  /** The hot cue whose colour and name are open. */
  hotOpen = $state<{ ch: Ch; i: number } | null>(null);
  /** SHIFT held on screen: pads clear, stop or step instead. */
  shift = $state(false);
  /** The track picked with the arrow keys in BROWSE. */
  picked = $state("");
  /** Fingers on a shared mixer control: updates from the partner wait. */
  mixerFingers = 0;
  private noteTimers: Partial<Record<Ch | "browse", number>> = {};

  get libraryShown(): boolean {
    return this.tab === "BROWSE" || this.one;
  }

  bump(): void {
    this.v++;
  }

  /** Lay the screen out for its size, as a DJ or listener. */
  applyLayout(): void {
    this.layout = pickLayout();
    // A laptop or bigger: one screen, as in rekordbox's performance view: both decks, the mixer between them, the library below.
    // (Listeners have no decks to play: their page is its own, narrower layout.)
    this.one = this.layout === "booth" && innerWidth >= 1180 && innerHeight >= 780 && this.role !== "listen";
    if (this.layout === "booth" && this.tab === "MIX") this.tab = "DECK"; // the mixer is always out in the booth
  }

  flashDeck(ch: Ch, text: string): void {
    this.deckNote[ch] = text;
    clearTimeout(this.noteTimers[ch]);
    this.noteTimers[ch] = window.setTimeout(() => { this.deckNote[ch] = ""; }, 3500);
  }

  flashNote(text: string): void {
    this.browseNote = text;
    clearTimeout(this.noteTimers.browse);
    this.noteTimers.browse = window.setTimeout(() => { if (this.browseNote === text) this.browseNote = ""; }, 5000);
  }

  /** The next or previous tab among those the layout shows. */
  cycleTab(back: boolean): void {
    if (this.one || this.role === "listen") return; // no tabs on screen
    const tabs: Tab[] = this.layout === "booth" ? ["DECK", "BROWSE"] : ["DECK", "MIX", "BROWSE"];
    const i = tabs.indexOf(this.tab);
    this.tab = tabs[(i + (back ? tabs.length - 1 : 1)) % tabs.length];
  }
}

function loadWave(): { beats: number; style: "3band" | "rgb" | "mono" } {
  try {
    const v = JSON.parse(localStorage.getItem("amp.wave") ?? "null");
    if (v && [4, 8, 16, 32].includes(v.beats) && ["3band", "rgb", "mono"].includes(v.style)) return v;
  } catch { /* none yet */ }
  return { beats: 8, style: "3band" };
}
