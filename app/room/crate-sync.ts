/**
 * The room's crate in your library. A track of yours goes into the crate when you
 * LOAD it in a room: the deck plays it at once from your device, the file goes up
 * behind it, and the other phones pick it up as soon as it's there. Tracks your
 * partner played appear in your list.
 */
import { listCrate, newTrackId, removeTrack, uploadAnalysis, uploadAudio, TRACK_MAX, type CrateTrack } from "./crate";
import { durationOf, isCrate, type Track } from "../library/track";
import type { Library } from "../library/library.svelte";
import type { RoomKeys } from "./keys";
import type { RoomSession } from "./session";

export interface CrateHost {
  library: Library;
  keys(): RoomKeys | null;
  session(): RoomSession | null;
  onDeck(t: Track): boolean;
}

export class CrateSync {
  constructor(private host: CrateHost) {}

  /** The room's copy of one of your tracks, sent up the first time it's loaded. */
  roomCopy(t: Track): Track | null {
    if (t.twin) return t.twin;
    const keys = this.host.keys(), s = this.host.session();
    if (!keys || s?.role !== "dj" || !t.read) return null;
    if ((t.size ?? 0) > TRACK_MAX) { this.host.library.flash(t, "too big for a room: 20 MB per track"); return null; }
    const id = newTrackId();
    const c: Track = { id: "c:" + id, name: t.name, source: "in the room", buffer: null, analysis: t.analysis, status: "", mine: true };
    this.host.library.tracks.push(c);
    t.twin = c;
    void this.sendUp(t, c, id, keys, s);
    return c;
  }

  private async sendUp(t: Track, c: Track, id: string, keys: RoomKeys, s: RoomSession): Promise<void> {
    const lib = this.host.library;
    try {
      const blob = await t.read!();
      t.status = "sending to the room…";
      lib.changed();
      // The first part goes first (the other phones start on it), then the analysis, then the rest.
      await uploadAudio(keys, id, blob, {
        name: t.name, by: s.home, dur: Math.round(durationOf(t)),
        bpm: t.analysis?.grid ? Math.round(t.analysis.grid.bpm * 100) / 100 : 0, key: t.analysis?.key.code ?? "",
      }, (sent, parts) => {
        if (sent === 1 && t.analysis) void uploadAnalysis(keys, id, t.analysis).catch(() => {});
        t.status = sent < parts ? `sending to the room… ${Math.round((sent / parts) * 100)}%` : "";
        lib.changed();
      });
      t.status = "";
      s.bumpCrate();
      void this.refresh();
      lib.changed();
      if (!c.analysis) {
        // Loaded before its analysis finished: send that when it's done.
        for (let i = 0; i < 180 && !t.analysis; i++) await new Promise((r) => setTimeout(r, 1000));
        if (t.analysis) { c.analysis = t.analysis; await uploadAnalysis(keys, id, t.analysis); }
      }
    } catch (e) {
      if (t.twin === c) t.twin = undefined;
      lib.flash(t, `couldn't send it to the room (${(e as Error).message}): your partner and listeners can't hear it`);
    }
  }

  /** The room's crate, merged into the library: new tracks appear, removed ones go (unless on a deck). */
  async refresh(): Promise<void> {
    const keys = this.host.keys(), lib = this.host.library;
    if (!keys || this.host.session()?.role !== "dj") return;
    let tracks: CrateTrack[];
    try { tracks = await listCrate(keys.id); } catch { return; }
    const ids = new Set(tracks.filter((c) => c.kind !== "sample").map((c) => "c:" + c.id));
    for (const c of tracks) {
      if (c.kind === "sample") continue; // the sampler's, not a track
      const t = lib.find("c:" + c.id);
      if (t) { t.crate = c; continue; }
      lib.tracks.push({ id: "c:" + c.id, name: c.name, source: "in the room", buffer: null, analysis: null, status: "", crate: c });
    }
    for (const t of [...lib.tracks]) {
      if (isCrate(t) && t.crate && !ids.has(t.id) && !this.host.onDeck(t)) {
        lib.drop(t);
        for (const x of lib.tracks) if (x.twin === t) x.twin = undefined;
      }
    }
    lib.changed();
  }

  /** Take a track out of the room's crate (not one that's on a deck). */
  async remove(t: Track): Promise<void> {
    const keys = this.host.keys(), lib = this.host.library;
    if (!keys || !isCrate(t) || this.host.onDeck(t)) return;
    t.status = "removing…";
    lib.changed();
    try {
      await removeTrack(keys, t.id.slice(2));
      lib.drop(t);
      this.host.session()?.bumpCrate();
    } catch (e) {
      t.status = (e as Error).message;
    }
    lib.changed();
  }

  /** Tests: send one of your tracks to the room and wait until it's in the crate. */
  async sendForTest(name: string): Promise<string | null> {
    const t = this.host.library.tracks.find((x) => x.read && x.name === name);
    const c = t ? this.roomCopy(t) : null;
    const keys = this.host.keys();
    if (!c || !keys) return null;
    for (let i = 0; i < 600; i++) {
      if ((await listCrate(keys.id)).some((x) => "c:" + x.id === c.id)) return c.id;
      await new Promise((r) => setTimeout(r, 200));
    }
    return null;
  }
}
