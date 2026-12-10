/**
 * One animation loop for the whole screen: canvases (waveforms, jogs, knobs,
 * meters) and running clocks draw here, every frame, without going through
 * Svelte's updates. A view subscribes while it's mounted.
 */
const drawers = new Set<() => void>();
let running = false;

function loop(): void {
  for (const f of drawers) {
    try { f(); } catch (e) { console.error(e); }
  }
  requestAnimationFrame(loop);
}

/** Call `f` every frame; returns a function that stops it. */
export function onFrame(f: () => void): () => void {
  drawers.add(f);
  if (!running) { running = true; requestAnimationFrame(loop); }
  return () => drawers.delete(f);
}

/** The device pixel ratio canvases draw at (at most 3). */
export const dpr = () => Math.min(3, window.devicePixelRatio || 1);

/** Is the element on screen (laid out with a size)? */
export const shown = (el: HTMLElement | undefined | null) => !!el && el.offsetWidth > 0;
