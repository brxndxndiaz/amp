/**
 * Touch rules, as Svelte actions: every control acts the moment the finger lands
 * (pointerdown), held controls capture the pointer and treat pointercancel as a
 * release, and a keyboard press (a click with no pointer) works too.
 *
 *   <button use:press={() => …}>        acts on pointerdown
 *   <button use:hold={{ down, up }}>    matters while held
 *   <div use:drag={(fx, fy) => …}>      follows the finger, 0..1 across its travel
 *   <canvas use:dial={{ get, set }}>    a knob: drag up to turn right
 */
import type { Action } from "svelte/action";

export function capture(el: HTMLElement, e: PointerEvent): void {
  try { el.setPointerCapture(e.pointerId); } catch { /* pointer already gone */ }
}

/** A button that acts the moment the finger lands. */
export const press: Action<HTMLElement, () => void> = (el, fn) => {
  let f = fn;
  const down = (e: PointerEvent) => {
    if ((el as HTMLElement & { disabled?: boolean }).disabled) return;
    e.preventDefault();
    f();
  };
  const click = (e: MouseEvent) => { if (e.detail === 0) f(); }; // keyboard
  el.addEventListener("pointerdown", down);
  el.addEventListener("click", click);
  return {
    update(next) { f = next; },
    destroy() { el.removeEventListener("pointerdown", down); el.removeEventListener("click", click); },
  };
};

/** A button that matters while held: down, then up or cancel. */
export const hold: Action<HTMLElement, { down: () => void; up: () => void }> = (el, handlers) => {
  let h = handlers, active = false;
  const down = (e: PointerEvent) => {
    e.preventDefault();
    capture(el, e);
    active = true;
    el.classList.add("held");
    h.down();
  };
  const release = () => {
    if (!active) return;
    active = false;
    el.classList.remove("held");
    h.up();
  };
  el.addEventListener("pointerdown", down);
  for (const ev of ["pointerup", "pointercancel", "lostpointercapture"]) el.addEventListener(ev, release);
  return {
    update(next) { h = next; },
    destroy() {
      el.removeEventListener("pointerdown", down);
      for (const ev of ["pointerup", "pointercancel", "lostpointercapture"]) el.removeEventListener(ev, release);
    },
  };
};

/** A control that follows the finger: fx/fy are 0..1 across its travel (12 px in from each end). */
export const drag: Action<HTMLElement, (fx: number, fy: number) => void> = (el, fn) => {
  let f = fn;
  const at = (e: PointerEvent) => {
    const r = el.getBoundingClientRect();
    const fx = Math.max(0, Math.min(1, (e.clientX - r.left - 12) / (r.width - 24)));
    const fy = Math.max(0, Math.min(1, (e.clientY - r.top - 12) / (r.height - 24)));
    f(fx, fy);
  };
  const down = (e: PointerEvent) => { e.preventDefault(); capture(el, e); at(e); };
  const move = (e: PointerEvent) => { if (el.hasPointerCapture(e.pointerId)) at(e); };
  el.addEventListener("pointerdown", down);
  el.addEventListener("pointermove", move);
  return {
    update(next) { f = next; },
    destroy() { el.removeEventListener("pointerdown", down); el.removeEventListener("pointermove", move); },
  };
};

export interface DialOptions {
  get: () => number;
  set: (v: number) => void;
  /** Centre knobs snap to the middle. */
  snap?: boolean;
}

/** Knob: drag up to turn right, down to turn left. */
export const dial: Action<HTMLElement, DialOptions> = (el, options) => {
  let o = options, startY = 0, startV = 0;
  const down = (e: PointerEvent) => {
    e.preventDefault();
    capture(el, e);
    startY = e.clientY;
    startV = o.get();
  };
  const move = (e: PointerEvent) => {
    if (!el.hasPointerCapture(e.pointerId)) return;
    let v = startV + (startY - e.clientY) / 120;
    if (o.snap && Math.abs(v) < 0.05) v = 0;
    o.set(v);
  };
  el.addEventListener("pointerdown", down);
  el.addEventListener("pointermove", move);
  return {
    update(next) { o = next; },
    destroy() { el.removeEventListener("pointerdown", down); el.removeEventListener("pointermove", move); },
  };
};
