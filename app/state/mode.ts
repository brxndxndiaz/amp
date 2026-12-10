/** Practising alone is remembered, so a reload goes straight back to the decks. */
const KEY = "amp.mode";

export function rememberAlone(on: boolean): void {
  try { if (on) localStorage.setItem(KEY, "alone"); else localStorage.removeItem(KEY); } catch { /* storage off */ }
}

export function wasAlone(): boolean {
  try { return localStorage.getItem(KEY) === "alone"; } catch { return false; }
}
