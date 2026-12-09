/**
 * A room: two DJs back to back, any number of listeners, one presence room in
 * TapeDB. Nothing is written to the database; everything below lives in socket
 * memory and is gone when the last phone leaves.
 *
 * What each phone publishes (presence, at most 8 KiB per socket):
 * - a DJ: { r: "dj", home, since, pub, decks: { a?, b? }, mix?, crate }. `home`
 *   is the deck this DJ plays. Each deck and the mixer are a signed snapshot
 *   (keys.ts): where the deck is at server time `at`, how fast it moves, its
 *   pitch, cue, hot cues and loop, and the track. A DJ also re-publishes the
 *   newest snapshot it knows of the other deck, so a phone that reloads gets
 *   the room back from either DJ.
 * - a listener: { r: "listen" }, so the DJs can see how many are listening.
 *
 * Who plays which deck: a DJ plays their home deck; a deck whose DJ isn't in
 * the room is played by the DJ who is, so one DJ alone has both decks, and a
 * DJ who comes back takes their deck over from exactly where it is.
 *
 * Every phone plays both decks itself from the snapshots and the shared clock
 * (/time), so both DJs hear the same mix. Listeners apply every snapshot
 * 1.5 s after it happened, so they all hear the same moment, in step.
 */
import { createClient } from "@tapedb/tapedb";

import schema from "../../tapedb.schema";
import type { Deck, Loop } from "../deck/engine";
import type { Ch, ChannelState, Mixer } from "../mix/mixer";
import { serverNow, startClock } from "../sync/clock";
import { AMP_WORKSPACE_ID } from "../sync/workspace";
import { open, sign, verifierFor, type RoomKeys, type Signed } from "./keys";

export const LISTEN_DELAY = 1500;
const KEEPALIVE = 4000;
const PUBLISH_GAP = 70;

export interface TrackRef {
  /** "c:<id>": a track in the room's crate. */
  id: string;
  name: string;
}

export interface DeckSnap {
  deck: Ch;
  at: number;
  pos: number;
  speed: number;
  playing: boolean;
  pitch: number;
  /** MASTER TEMPO (key lock): every phone plays the deck the same way. Absent from older phones. */
  mt?: boolean;
  cue: number;
  hot: (number | null)[];
  loop: Loop | null;
  track: TrackRef | null;
}

export interface MixSnap {
  at: number;
  a: ChannelState;
  b: ChannelState;
  x: number;
}

interface DjPresence {
  r: "dj";
  home: Ch;
  since: number;
  pub: string;
  decks: Partial<Record<Ch, Signed>>;
  mix?: Signed;
  crate: number;
}
type Presence = DjPresence | { r: "listen" };

/** The parts of the TapeDB client a room uses. */
interface PresenceRoom {
  set(presence: unknown): void;
  subscribe(listener: (peers: unknown[]) => void, options: { includeSelf?: boolean; onError?: (e: unknown) => void }): () => void;
  leave(): void;
}
interface RoomClient {
  readonly clientId: string | undefined;
  $presence(room: string): PresenceRoom;
  $reconnect(): void;
  $close(): void;
}

export interface Peer {
  clientId: string;
  home: Ch;
  since: number;
}

export interface SessionHost {
  decks: Record<Ch, Deck>;
  mixer: Mixer;
  /** The track on a deck, as the room names it. */
  trackOn(ch: Ch): TrackRef | null;
  /** Make a track playable here: download it from the crate. Resolves when the deck can load it. */
  loadRemote(ch: Ch, ref: TrackRef): Promise<boolean>;
  /** A DJ is dragging a mixer control on this phone right now. */
  touchingMixer(): boolean;
  /** Something the screen shows changed. */
  changed(): void;
  /** The crate changed somewhere: list it again. */
  crateChanged(): void;
}

export type Status = "connecting" | "live" | "reconnecting" | "offline";

export class RoomSession {
  readonly role: "dj" | "listen";
  home: Ch = "a";
  status: Status = "connecting";
  peers: Peer[] = [];
  listeners = 0;
  /** A DJ link opened while both decks were taken. */
  boothFull = false;
  crateRev = 0;
  private remoteCrate = 0;

  private db!: RoomClient;
  private room!: PresenceRoom;
  private verify: CryptoKey | null;
  private since = Date.now();
  private started = false;
  private lastHeard = 0;
  private lastSent = 0;
  private timer = 0;
  private keepalive = 0;
  private ticker = 0;
  /** Newest snapshot known of each deck, from anyone. */
  private latest: Record<Ch, DeckSnap | null> = { a: null, b: null };
  private latestSigned: Record<Ch, Signed | null> = { a: null, b: null };
  /** Listeners: snapshots waiting for their moment. */
  private queue: Record<Ch, DeckSnap[]> = { a: [], b: [] };
  private applied: Record<Ch, DeckSnap | null> = { a: null, b: null };
  private mixLatest: MixSnap | null = null;
  private mixSigned: Signed | null = null;
  private mixQueue: MixSnap[] = [];
  private mixMine = 0;
  private controlling: Record<Ch, boolean> = { a: false, b: false };
  private dirty: Record<Ch, boolean> = { a: false, b: false };
  private mixDirty = false;
  private loading: Record<Ch, string | null> = { a: null, b: null };
  private unsub: (() => void) | null = null;
  private chain: Promise<void> = Promise.resolve();

  constructor(readonly keys: RoomKeys, private host: SessionHost) {
    this.role = keys.sign ? "dj" : "listen";
    this.verify = keys.sign ? keys.verify : null;
  }

  /** Who plays this deck on this phone. */
  controls(ch: Ch): boolean {
    return this.controlling[ch];
  }

  partner(): Peer | null {
    return this.peers.find((p) => p.home !== this.home) ?? null;
  }

  async start(): Promise<void> {
    await startClock(this.role === "dj" ? 20_000 : 60_000);
    const claim = async (): Promise<string> => {
      const response = await fetch("/_tapedb/claim", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ workspaceId: AMP_WORKSPACE_ID }),
      });
      if (!response.ok) throw Object.assign(new Error(`claim ${response.status}`), { status: response.status });
      return ((await response.json()) as { token: string }).token;
    };
    // The client is scoped to the claim's subject: this browser's anonymous id.
    const first = await claim();
    const sub = (JSON.parse(atob(first.split(".")[1].replace(/-/g, "+").replace(/_/g, "/"))) as { sub: string }).sub;
    let spare: string | null = first;
    this.db = createClient({
      schema,
      url: location.origin,
      workspace: AMP_WORKSPACE_ID,
      userId: sub,
      getToken: async () => {
        const token = spare ?? (await claim());
        spare = null;
        return token;
      },
    }) as unknown as RoomClient;
    this.room = this.db.$presence("room:" + this.keys.id);
    // Updates are handled one at a time, in order: checking signatures is async.
    this.unsub = this.room.subscribe((list) => { this.chain = this.chain.then(() => this.receive(list as { clientId: string; presence: unknown; isSelf?: boolean }[])).catch((e) => console.warn("amp room", e)); }, {
      includeSelf: true,
      onError: (e: unknown) => console.warn("amp presence", JSON.stringify(e)),
    });

    if (this.role === "listen") {
      this.room.set({ r: "listen" } satisfies Presence);
    } else {
      // Join quietly first and listen for who's here, then pick a deck.
      this.room.set({ r: "listen" } satisfies Presence);
      this.since = Math.round(serverNow());
      await this.waitForRoom();
      this.pickHome();
      this.started = true;
      this.evaluateControl();
      this.publishNow();
      this.keepalive = window.setInterval(() => this.publishNow(), KEEPALIVE);
      for (const ch of ["a", "b"] as Ch[]) {
        const d = this.host.decks[ch];
        const prevChange = d.onChange;
        d.onChange = () => { prevChange(); if (this.controlling[ch]) this.markDirty(ch); };
        d.onMotion = () => { if (this.controlling[ch]) this.markDirty(ch); };
      }
    }
    this.started = true;
    // Followers check where remote decks should be a few times a second.
    this.ticker = window.setInterval(() => this.tick(), 250);
    addEventListener("online", () => this.db.$reconnect());
  }

  /** The local mixer moved: publish it (last touch wins). */
  mixerTouched(): void {
    if (this.role !== "dj") return;
    this.mixMine = serverNow();
    this.mixDirty = true;
    this.schedule();
  }

  bumpCrate(): void {
    this.crateRev = Date.now();
    this.schedule();
  }

  leave(): void {
    clearInterval(this.keepalive);
    clearInterval(this.ticker);
    clearTimeout(this.timer);
    this.unsub?.();
    try { this.room?.leave(); } catch { /* socket gone */ }
    try { this.db?.$close(); } catch { /* already closed */ }
  }

  // ---------- publishing (DJs) ----------

  private markDirty(ch: Ch): void {
    if (this.loading[ch]) return;
    this.dirty[ch] = true;
    this.schedule();
  }

  private schedule(): void {
    if (!this.started || this.role !== "dj" || this.timer) return;
    const wait = Math.max(0, PUBLISH_GAP - (performance.now() - this.lastSent));
    this.timer = window.setTimeout(() => { this.timer = 0; this.publishNow(); }, wait);
  }

  private snapOf(ch: Ch): DeckSnap {
    const d = this.host.decks[ch];
    return {
      deck: ch,
      at: Math.round(serverNow()),
      pos: Math.round(d.motionPosition() * 10000) / 10000,
      speed: Math.round(d.motion * 100000) / 100000,
      playing: d.playing,
      pitch: d.pitch,
      mt: d.masterTempo,
      cue: d.cue,
      hot: [...d.hotCues],
      loop: d.loop ? { ...d.loop } : null,
      track: this.host.trackOn(ch),
    };
  }

  private async publishNow(): Promise<void> {
    if (this.role !== "dj" || !this.keys.sign) return;
    this.lastSent = performance.now();
    const key = this.keys.sign;
    for (const ch of ["a", "b"] as Ch[]) {
      // A deck this phone plays is authored here (on every change, and fresh on each keepalive).
      // While a deck taken over is still loading its track, keep passing on the last real snapshot.
      if (this.controlling[ch] && !this.loading[ch]) {
        const snap = this.snapOf(ch);
        this.latest[ch] = snap;
        this.latestSigned[ch] = await sign(key, snap);
      }
      this.dirty[ch] = false;
    }
    // The mixer goes out when it was touched here. A DJ alone in a new room publishes
    // it once with time 1, so any real touch from anyone is newer.
    if (this.mixDirty || !this.mixSigned) {
      const m = this.host.mixer;
      const snap: MixSnap = { at: this.mixMine || 1, a: { ...m.state.a }, b: { ...m.state.b }, x: m.xfader };
      if (!this.mixLatest || snap.at >= this.mixLatest.at) {
        this.mixLatest = snap;
        this.mixSigned = await sign(key, snap);
      }
      this.mixDirty = false;
    }
    const decks: Partial<Record<Ch, Signed>> = {};
    if (this.latestSigned.a) decks.a = this.latestSigned.a;
    if (this.latestSigned.b) decks.b = this.latestSigned.b;
    const presence: DjPresence = { r: "dj", home: this.home, since: this.since, pub: this.keys.pub, decks, crate: Math.max(this.crateRev, this.remoteCrate) };
    if (this.mixSigned) presence.mix = this.mixSigned;
    try {
      this.room.set(presence);
    } catch {
      /* the client queues while the socket is down */
    }
  }

  // ---------- receiving ----------

  private firstHeard: (() => void) | null = null;

  private waitForRoom(): Promise<void> {
    return new Promise((resolve) => {
      const done = () => { this.firstHeard = null; resolve(); };
      this.firstHeard = done;
      // A room nobody is in answers with just ourselves; give the socket time to connect.
      setTimeout(done, 3000);
    });
  }

  private async receive(list: { clientId: string; presence: unknown; isSelf?: boolean }[]): Promise<void> {
    this.lastHeard = performance.now();
    this.status = "live";
    const me = this.db.clientId;
    const djs: Peer[] = [];
    let listeners = 0;
    for (const peer of list) {
      const p = peer.presence as Presence | null;
      if (!p || typeof p !== "object") continue;
      if (p.r === "listen") {
        if (peer.clientId !== me && !peer.isSelf) listeners++;
        continue;
      }
      if (p.r !== "dj" || (p.home !== "a" && p.home !== "b")) continue;
      if (!this.verify) {
        // A listener learns the room's public key from a DJ, checked against the room id.
        this.verify = await verifierFor(this.keys.id, String(p.pub));
        if (!this.verify) continue;
      }
      if (p.pub !== this.keys.pub && this.keys.pub) {
        if (this.role === "dj") continue; // not this room's key
      }
      const self = peer.clientId === me || peer.isSelf === true;
      if (!self) {
        // A DJ entry counts only if it carries something signed with the room key.
        const proof = p.decks?.a ?? p.decks?.b ?? p.mix;
        if (!proof || !(await open(this.verify, proof))) continue;
        djs.push({ clientId: peer.clientId, home: p.home, since: Number(p.since) || 0 });
        if (typeof p.crate === "number" && p.crate > this.remoteCrate) {
          this.remoteCrate = p.crate;
          this.host.crateChanged();
        }
      }
      for (const ch of ["a", "b"] as Ch[]) {
        if (self) continue;
        const snap = await open<DeckSnap>(this.verify, p.decks?.[ch]);
        if (snap && snap.deck === ch) this.offer(ch, snap, p.decks![ch]!);
      }
      if (!self) {
        const mix = await open<MixSnap>(this.verify, p.mix);
        if (mix) this.offerMix(mix, p.mix!);
      }
    }
    this.peers = djs;
    this.listeners = listeners;
    if (this.firstHeard && list.some((x) => x.clientId === me || x.isSelf)) this.firstHeard();
    if (this.role === "dj" && this.started) {
      if (this.boothFull && djs.length < 2) { this.boothFull = false; this.pickHome(); }
      this.resolveHomeClash();
      this.evaluateControl();
    }
    this.host.changed();
  }

  /** A deck snapshot from someone else. */
  private offer(ch: Ch, snap: DeckSnap, signed: Signed): void {
    const known = this.latest[ch];
    if (known && snap.at <= known.at) return;
    if (this.role === "listen") {
      this.latest[ch] = snap;
      this.latestSigned[ch] = signed;
      this.queue[ch].push(snap);
      if (this.queue[ch].length > 200) this.queue[ch].splice(0, this.queue[ch].length - 200);
      return;
    }
    if (this.controlling[ch]) return; // this phone plays it: its own state is the truth
    this.latest[ch] = snap;
    this.latestSigned[ch] = signed;
    void this.apply(ch, snap, serverNow());
  }

  private offerMix(mix: MixSnap, signed: Signed): void {
    if (this.mixLatest && mix.at <= this.mixLatest.at) return;
    if (this.role === "listen") {
      this.mixLatest = mix;
      this.mixQueue.push(mix);
      if (this.mixQueue.length > 200) this.mixQueue.splice(0, this.mixQueue.length - 200);
      return;
    }
    if (this.host.touchingMixer()) return; // a finger on it here: this phone's touch is the newest
    this.mixLatest = mix;
    this.mixSigned = signed;
    if (mix.at > this.mixMine) this.applyMix(mix);
  }

  private applyMix(mix: MixSnap): void {
    const m = this.host.mixer;
    for (const ch of ["a", "b"] as Ch[]) {
      for (const k of ["hi", "mid", "low", "filter", "fader"] as const) {
        const v = mix[ch]?.[k];
        if (typeof v === "number" && v !== m.state[ch][k]) m.set(ch, k, v);
      }
    }
    if (typeof mix.x === "number" && mix.x !== m.xfader) m.setX(mix.x);
    this.host.changed();
  }

  /** Put a deck where the snapshot says it is at server time `now`. */
  private async apply(ch: Ch, snap: DeckSnap, now: number): Promise<void> {
    const d = this.host.decks[ch];
    const want = snap.track?.id ?? null;
    const have = this.host.trackOn(ch)?.id ?? null;
    if (want !== have) {
      if (!snap.track) return;
      if (this.loading[ch] === want) return; // already on its way; the newest snapshot is applied when it lands
      this.loading[ch] = want;
      const ok = await this.host.loadRemote(ch, snap.track);
      this.loading[ch] = null;
      if (!ok) return;
      // Time has passed while it loaded: follow the newest snapshot, at the time it is now.
      const newest = this.role === "listen" ? this.applied[ch] ?? snap : this.latest[ch] ?? snap;
      this.follow(ch, newest, this.role === "listen" ? serverNow() - LISTEN_DELAY : serverNow());
      return;
    }
    if (!d.buf) return;
    this.follow(ch, snap, now);
  }

  private follow(ch: Ch, snap: DeckSnap, now: number): void {
    const d = this.host.decks[ch];
    if (!d.buf || (this.host.trackOn(ch)?.id ?? null) !== (snap.track?.id ?? null)) return;
    let pos = snap.pos + ((now - snap.at) / 1000) * snap.speed;
    if (snap.loop && snap.speed > 0 && pos >= snap.loop.end) {
      const len = snap.loop.end - snap.loop.start;
      if (len > 0) pos = snap.loop.start + ((pos - snap.loop.start) % len);
    }
    pos = Math.max(0, Math.min(d.duration, pos));
    const atEnd = snap.speed > 0 && pos >= d.duration;
    if (typeof snap.mt === "boolean" && snap.mt !== d.masterTempo) void d.setMasterTempo(snap.mt);
    d.follow({ pos, speed: atEnd ? 0 : snap.speed, playing: atEnd ? false : snap.playing, pitch: snap.pitch, cue: snap.cue, hot: snap.hot ?? [], loop: snap.loop });
  }

  /** Followers: apply what is due and correct drift. */
  private tick(): void {
    if (performance.now() - this.lastHeard > 12_000 && this.status === "live") {
      this.status = navigator.onLine ? "reconnecting" : "offline";
      this.host.changed();
    }
    if (this.role === "listen") {
      const t = serverNow() - LISTEN_DELAY;
      for (const ch of ["a", "b"] as Ch[]) {
        const q = this.queue[ch];
        let due: DeckSnap | null = null;
        while (q.length && q[0].at <= t) due = q.shift()!;
        if (due) this.applied[ch] = due;
        if (this.applied[ch]) void this.apply(ch, this.applied[ch]!, t);
      }
      let mix: MixSnap | null = null;
      while (this.mixQueue.length && this.mixQueue[0].at <= t) mix = this.mixQueue.shift()!;
      if (mix) this.applyMix(mix);
      return;
    }
    for (const ch of ["a", "b"] as Ch[]) {
      if (!this.controlling[ch] && this.latest[ch]) void this.apply(ch, this.latest[ch]!, serverNow());
    }
  }

  /** Listeners apply on a tighter clock than the 250 ms ticker, so a change lands on time. */
  frame(): void {
    if (this.role !== "listen") return;
    const t = serverNow() - LISTEN_DELAY;
    for (const ch of ["a", "b"] as Ch[]) {
      const q = this.queue[ch];
      if (!q.length || q[0].at > t) continue;
      let due: DeckSnap | null = null;
      while (q.length && q[0].at <= t) due = q.shift()!;
      if (due) { this.applied[ch] = due; void this.apply(ch, due, t); }
    }
    if (this.mixQueue.length && this.mixQueue[0].at <= t) {
      let mix: MixSnap | null = null;
      while (this.mixQueue.length && this.mixQueue[0].at <= t) mix = this.mixQueue.shift()!;
      if (mix) this.applyMix(mix);
    }
  }

  // ---------- decks: who plays what ----------

  private pickHome(): void {
    const stored = sessionStorage.getItem("amp:home:" + this.keys.id) as Ch | null;
    const taken = new Set(this.peers.map((p) => p.home));
    if (stored && !taken.has(stored)) this.home = stored;
    else if (!taken.has("a")) this.home = "a";
    else if (!taken.has("b")) this.home = "b";
    else { this.boothFull = true; this.home = stored ?? "a"; }
    sessionStorage.setItem("amp:home:" + this.keys.id, this.home);
  }

  /** Two DJs joined at the same moment with the same deck: the one who came later moves over. */
  private resolveHomeClash(): void {
    if (this.boothFull) return;
    const clash = this.peers.find((p) => p.home === this.home);
    if (!clash) return;
    const mineFirst = this.since < clash.since || (this.since === clash.since && (this.db.clientId ?? "") < clash.clientId);
    if (mineFirst) return;
    const other: Ch = this.home === "a" ? "b" : "a";
    if (this.peers.some((p) => p.home === other)) { this.boothFull = true; return; }
    this.home = other;
    sessionStorage.setItem("amp:home:" + this.keys.id, this.home);
  }

  private evaluateControl(): void {
    for (const ch of ["a", "b"] as Ch[]) {
      const owner = this.peers.find((p) => p.home === ch);
      const mine = !this.boothFull && (this.home === ch || !owner);
      if (mine && !this.controlling[ch]) {
        // Taking a deck over: carry on from exactly where it is.
        const snap = this.latest[ch];
        this.controlling[ch] = true;
        if (snap) void this.apply(ch, snap, serverNow());
        this.markDirty(ch);
      } else if (!mine && this.controlling[ch]) {
        this.controlling[ch] = false;
      }
    }
  }
}
