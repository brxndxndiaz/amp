/**
 * The computer keyboard (map in app/input/keymap.ts). Everything goes through
 * Controls, so a key does exactly what the screen and a controller do, with the
 * same room rules.
 */
import { deckKey } from "./keymap";
import type { Amp } from "../core/amp.svelte";
import type { Ch } from "../mix/mixer";

export interface KeyboardNav {
  /** Move the picked track in the list. */
  movePick(step: number): void;
  /** Put the search box's caret in. */
  focusSearch(): void;
  /** In a room: open the line to say something. */
  openChat(): void;
}

/** Listen for keys; returns a function that stops listening. */
export function wireKeyboard(amp: Amp, nav: KeyboardNav): () => void {
  const { ui, controls } = amp;
  const held = new Set<string>();
  const loadPicked = (ch: Ch) => {
    const t = amp.library.find(ui.picked);
    if (t) void controls.load(t, ch);
  };
  const xf = (v: number) => controls.set("xfader", undefined, Math.max(-1, Math.min(1, v)));
  const blocking = () => ui.sheet === "keys" || ui.sheet === "account" || ui.sheet === "room";

  const down = (e: KeyboardEvent) => {
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    const target = e.target as HTMLElement;
    const typing = target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement;
    if (typing && target.id !== "search") {
      if (e.key === "Escape") target.blur();
      return; // the chat box: keys are just typing
    }
    if (typing) {
      // In the search box: arrows and enter still pick and load; esc leaves it.
      if (e.key === "Escape") { target.blur(); e.preventDefault(); }
      else if (e.key === "ArrowDown" || e.key === "ArrowUp") { nav.movePick(e.key === "ArrowDown" ? 1 : -1); e.preventDefault(); }
      else if (e.key === "Enter" && ui.picked) { loadPicked(ui.cur); e.preventDefault(); }
      return;
    }
    // Space and Enter would press whichever button was clicked last: amp handles them itself.
    if (e.code === "Space") {
      e.preventDefault();
      if (!e.repeat && ui.sheet !== "keys") controls.play(ui.cur);
      return;
    }
    if (e.key === "?") { ui.sheet = ui.sheet === "keys" ? null : "keys"; e.preventDefault(); return; }
    if (e.key === "Escape") { if (blocking()) ui.sheet = null; return; }
    if (blocking()) return;

    // Screens and the track list.
    if (e.key === "Tab") { ui.cycleTab(e.shiftKey); e.preventDefault(); return; }
    if (e.key === "/") { if (!ui.libraryShown) ui.tab = "BROWSE"; nav.focusSearch(); e.preventDefault(); return; }
    if (ui.tab === "BROWSE" || ui.layout === "booth") {
      if (e.key === "ArrowDown" || e.key === "ArrowUp") { if (!ui.libraryShown) ui.tab = "BROWSE"; nav.movePick(e.key === "ArrowDown" ? 1 : -1); e.preventDefault(); return; }
      if (e.shiftKey && (e.key === "ArrowLeft" || e.key === "ArrowRight")) { loadPicked(e.key === "ArrowLeft" ? "a" : "b"); e.preventDefault(); return; }
    }
    if (e.key === "Enter") { e.preventDefault(); nav.openChat(); return; }

    // The mixer.
    if (e.code === "KeyG") { xf(e.shiftKey ? -1 : amp.mixer.xfader - 0.1); e.preventDefault(); return; }
    if (e.code === "KeyH") { xf(e.shiftKey ? 1 : amp.mixer.xfader + 0.1); e.preventDefault(); return; }
    if (e.code === "KeyB") { xf(0); e.preventDefault(); return; }

    // The decks.
    const k = deckKey(e.code);
    if (!k) return;
    const { ch, what } = k;
    e.preventDefault();
    if (what === "back" || what === "fwd") { held.add(e.code); controls.nudge(ch, what === "fwd" ? 1 : -1, e.shiftKey); return; }
    if (e.repeat && what !== "down" && what !== "up") return; // a held key doesn't keep toggling
    if (ui.cur !== ch && !amp.listening) ui.cur = ch;
    if (what === "sync" && e.shiftKey) controls.glide(ch);
    else if (what === "play" || what === "cue" || what === "sync" || what === "pfl") controls.press(ch, what, true);
    else if (what === "loop") controls.loop(ch, 4);
    else if (what === "mt") controls.toggleMasterTempo(ch);
    else if (what === "down" || what === "up") {
      const step = (e.shiftKey ? 1 : 0.1) * (what === "up" ? 1 : -1);
      controls.setPitch(ch, Math.round((amp.decks[ch].pitch + step) * 100) / 100);
    } else {
      const i = Number(what.slice(1));
      if (e.shiftKey) controls.clearHot(ch, i);
      else controls.hot(ch, i);
    }
    amp.changed();
  };

  const up = (e: KeyboardEvent) => {
    const k = deckKey(e.code);
    if (!k) return;
    if (k.what === "cue") controls.cueUp(k.ch);
    if ((k.what === "back" || k.what === "fwd") && held.delete(e.code)) amp.decks[k.ch].setBend(0);
  };

  // A key let go while the window was away still lets go.
  const blur = () => { for (const d of amp.deckList) { d.setBend(0); d.cueUp(); } held.clear(); };

  document.addEventListener("keydown", down);
  document.addEventListener("keyup", up);
  window.addEventListener("blur", blur);
  return () => {
    document.removeEventListener("keydown", down);
    document.removeEventListener("keyup", up);
    window.removeEventListener("blur", blur);
  };
}
