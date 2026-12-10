/**
 * The computer keyboard's map. Two hands, two decks, as on Mixxx's keyboard map:
 * the left hand plays A, the right hand plays B, mirrored. Keys are read by
 * position (e.code), so they sit in the same place on AZERTY or QWERTZ.
 */
import type { Ch } from "../mix/mixer";

export type DeckKey = "mt" | "cue" | "play" | "sync" | "back" | "fwd" | "down" | "up" | "loop" | "pfl" | "h0" | "h1" | "h2" | "h3";

export const DECK_KEYS: Record<Ch, Record<DeckKey, string>> = {
  a: { mt: "KeyT", cue: "KeyD", play: "KeyF", sync: "KeyS", back: "KeyE", fwd: "KeyR", down: "KeyQ", up: "KeyW", loop: "KeyV", pfl: "KeyC", h0: "Digit1", h1: "Digit2", h2: "Digit3", h3: "Digit4" },
  b: { mt: "KeyY", cue: "KeyK", play: "KeyJ", sync: "KeyL", back: "KeyU", fwd: "KeyI", down: "KeyO", up: "KeyP", loop: "KeyM", pfl: "Comma", h0: "Digit7", h1: "Digit8", h2: "Digit9", h3: "Digit0" },
};

/** What's printed on the key. */
export const cap = (code: string) => (code === "Comma" ? "," : code.replace(/^(Key|Digit)/, ""));

export const keyFor = (ch: Ch, k: DeckKey) => cap(DECK_KEYS[ch][k]);

/** Which deck key a key press is, if any. */
export function deckKey(code: string): { ch: Ch; what: DeckKey } | null {
  for (const ch of ["a", "b"] as Ch[]) {
    const k = DECK_KEYS[ch];
    const what = (Object.keys(k) as DeckKey[]).find((n) => k[n] === code);
    if (what) return { ch, what };
  }
  return null;
}
