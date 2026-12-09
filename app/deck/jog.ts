/**
 * One deck's jog wheel, as on a CDJ, for both the wheel on screen and a
 * controller's wheel (app/midi).
 *
 * JOG MODE: CDJ (the default) nudges the tempo with the whole wheel while
 * playing. VINYL: the top scratches (the record stops under the finger) and the
 * ring nudges. Paused, both modes frame-search.
 *
 * The screen gives a finger's angle with its own timing (down / move / up). A
 * controller gives ticks: a touch note for the top (if the wheel has one) and
 * turn messages. Ticks arrive in bursts, so their speed is read every 8 ms and
 * smoothed. A wheel without a touch sensor scratches while it turns (VINYL)
 * and lets go 70 ms after the last tick, as Mixxx does for those wheels.
 */
import { FRAMES_PER_SECOND, SECONDS_PER_TURN, type Deck } from "./engine";

type Action = "none" | "scratch" | "bend" | "search";
/**
 * Which part of a controller's wheel turned, as the controller itself says:
 * the top (amp's JOG MODE decides), the ring (always a nudge), the top in the
 * controller's own vinyl mode (always a scratch), or SHIFT + turn (a fast search).
 */
export type WheelPart = "top" | "ring" | "scratch" | "search";

/** SHIFT + jog: one turn moves this many seconds through the track. */
const SEARCH_SECONDS_PER_TURN = 16;

/** One turn a second bends the tempo by 10%. */
const BEND_PER_TURN_PER_SECOND = 0.1;

export class Jog {
  mode: "cdj" | "vinyl" = "cdj";
  /** Where it's touched, for drawing. */
  touch: "none" | "top" | "ring" = "none";
  private action: Action = "none";
  private frames = 0;
  private idle = 0;
  // Controller wheels: ticks are summed and read on a timer.
  private held = false;
  private acc = 0;
  private speed = 0;
  private timer = 0;
  private lastRead = 0;

  constructor(private readonly deck: () => Deck) {}

  private begin(onTop: boolean, vinyl = this.mode === "vinyl"): void {
    const d = this.deck();
    this.touch = onTop ? "top" : "ring";
    this.frames = 0;
    if (!d.playing) this.action = "search";                      // paused: frame search, both modes
    else if (vinyl && onTop) this.action = "scratch";            // VINYL top: the record stops under the finger
    else this.action = "bend";                                    // CDJ mode, or the ring: nudge
    if (this.action === "scratch") d.scratchStart();
  }

  private end(): void {
    const d = this.deck();
    if (this.action === "scratch") d.scratchEnd();
    if (this.action === "bend") d.setBend(0);
    this.action = "none";
    this.touch = "none";
    clearTimeout(this.idle);
    clearInterval(this.timer);
    this.timer = 0;
    this.acc = 0;
    this.speed = 0;
  }

  private search(turns: number): void {
    this.frames += turns * SECONDS_PER_TURN * FRAMES_PER_SECOND;
    const n = Math.trunc(this.frames);
    if (n) { this.frames -= n; this.deck().frameSearch(n); }
  }

  // ---------- the wheel on screen ----------

  /** A finger lands. False when there's nothing to move. */
  down(onTop: boolean): boolean {
    if (!this.deck().buf) return false;
    this.end();
    this.held = false;
    this.begin(onTop);
    return true;
  }

  /** The finger turned the wheel by `turns` over `dt` seconds. */
  move(turns: number, dt: number): void {
    if (this.action === "none") return;
    const d = this.deck();
    if (this.action === "scratch") d.scratchSpeed((turns * SECONDS_PER_TURN) / dt);
    else if (this.action === "bend") d.setBend((turns / dt) * BEND_PER_TURN_PER_SECOND);
    else this.search(turns);
    clearTimeout(this.idle);
    this.idle = window.setTimeout(() => {
      if (this.action === "scratch") d.scratchSpeed(0); // finger resting: the record stops
      if (this.action === "bend") d.setBend(0);
    }, 40);
  }

  up(): void {
    this.end();
  }

  // ---------- a controller's wheel ----------

  /** The top of the wheel is touched or let go. */
  touchTop(on: boolean, vinyl?: boolean): void {
    if (on) {
      if (!this.deck().buf) return;
      this.end();
      this.held = true;
      this.begin(true, vinyl);
    } else if (this.held) {
      this.held = false;
      this.end();
    }
  }

  /** The wheel turned by `turns`, by `part` of it. */
  ticks(turns: number, part: WheelPart): void {
    const d = this.deck();
    if (!d.buf || !turns) return;
    if (part === "search") {
      // SHIFT + jog: through the track fast, playing or not
      const to = Math.max(0, Math.min(d.duration, d.position() + turns * SEARCH_SECONDS_PER_TURN));
      if (d.playing) d.jump(to); else d.seek(to);
      return;
    }
    const onTop = part === "top" || part === "scratch";
    // The controller says its top is scratching (its own vinyl mode): a touch that began as a nudge becomes a scratch.
    if (part === "scratch" && this.action === "bend" && d.playing) { d.setBend(0); this.action = "none"; }
    if (this.action === "none") this.begin(onTop, part === "scratch" ? true : undefined);
    if (this.action === "search") this.search(turns);
    else {
      this.acc += turns;
      if (!this.timer) {
        this.lastRead = performance.now();
        this.timer = window.setInterval(() => this.read(), 8);
      }
    }
    if (!this.held) {
      // No finger on the top: stop once the wheel stops.
      clearTimeout(this.idle);
      this.idle = window.setTimeout(() => this.end(), 70);
    }
  }

  private read(): void {
    const now = performance.now();
    const dt = Math.max(0.004, (now - this.lastRead) / 1000);
    this.lastRead = now;
    const now_ = this.acc / dt; // turns per second since the last read
    this.acc = 0;
    this.speed += 0.4 * (now_ - this.speed);
    if (Math.abs(this.speed) < 0.002) this.speed = 0;
    const d = this.deck();
    if (this.action === "scratch") d.scratchSpeed(this.speed * SECONDS_PER_TURN);
    else if (this.action === "bend") d.setBend(this.speed * BEND_PER_TURN_PER_SECOND);
    if (this.speed === 0 && !this.held) { clearInterval(this.timer); this.timer = 0; }
  }
}
