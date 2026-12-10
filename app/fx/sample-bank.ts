/**
 * Filling the sampler's slots: from your files (kept on this device), and in a
 * room from the crate, so the other DJ and the listeners have the same sounds. A
 * DJ's own sound goes up to the crate as soon as it's loaded, or when the room
 * opens.
 */
import { downloadWhole, newTrackId, uploadAudio } from "../room/crate";
import { forgetSample, keepSample, keptSamples } from "./sample-store";
import { SLOTS, type Sampler } from "./sampler";
import type { RoomKeys } from "../room/keys";
import type { RoomSession } from "../room/session";

export interface SampleBankHost {
  keys(): RoomKeys | null;
  session(): RoomSession | null;
  /** A slot changed here: tell the room and redraw. */
  changed(): void;
  /** Only redraw (a slot filled from the room, or a status line). */
  redraw(): void;
}

export class SampleBank {
  /** What each slot is doing, for the screen ("" when nothing). */
  readonly status: string[] = Array(SLOTS).fill("");
  private fetching = new Map<number, string>();

  constructor(private ctx: BaseAudioContext, private sampler: Sampler, private host: SampleBankHost) {}

  /** A file chosen for a slot. Throws why it can't be a sample. */
  async load(i: number, file: Blob, name: string): Promise<void> {
    await this.sampler.load(i, file, name);
    this.host.changed();
    await keepSample(i, name, file).catch(() => {}); // kept for next time (not kept: still plays now)
    void this.share(i);
  }

  clear(i: number): void {
    this.sampler.clear(i);
    void forgetSample(i);
    this.host.changed();
  }

  /** At start (alone or as a DJ): the sounds kept on this device. */
  async restore(): Promise<void> {
    const kept = await keptSamples();
    for (let i = 0; i < SLOTS; i++) {
      const k = kept[i];
      if (!k || this.sampler.slots[i]) continue;
      try { await this.sampler.load(i, k.file, k.name); } catch { /* can't be read any more */ }
    }
    this.host.redraw();
  }

  /** A DJ in a room: each of your sounds goes to the crate (once), so the room has it. */
  async shareAll(): Promise<void> {
    for (let i = 0; i < SLOTS; i++) await this.share(i);
  }

  private async share(i: number): Promise<void> {
    const keys = this.host.keys(), s = this.host.session(), slot = this.sampler.slots[i];
    if (!keys?.sign || s?.role !== "dj" || !slot?.file || slot.ref) return;
    const id = newTrackId();
    this.status[i] = "sending…";
    this.host.changed();
    try {
      await uploadAudio(keys, id, slot.file, { name: slot.name, by: s.home, dur: Math.round(slot.buffer?.duration ?? 0), bpm: 0, key: "", kind: "sample" }, () => {});
      if (this.sampler.slots[i] === slot) slot.ref = "c:" + id;
      this.status[i] = "";
    } catch (e) {
      this.status[i] = (e as Error).message;
    }
    this.host.changed();
  }

  /** The room says a slot holds this sound: get it from the crate. */
  async fromRoom(i: number, ref: string, name: string): Promise<void> {
    const keys = this.host.keys();
    if (!keys || !/^c:[a-z0-9]{12,32}$/.test(ref) || this.fetching.get(i) === ref) return;
    this.fetching.set(i, ref);
    this.status[i] = "loading…";
    this.host.redraw();
    try {
      const blob = await downloadWhole(keys.id, ref.slice(2));
      if (this.fetching.get(i) !== ref) return; // replaced meanwhile
      const buffer = await this.ctx.decodeAudioData(await blob.arrayBuffer()).catch(() => null);
      this.sampler.put(i, { name, buffer, ref });
      this.status[i] = buffer ? "" : "can't play this sound";
    } catch {
      this.status[i] = "couldn't get this sound";
    } finally {
      if (this.fetching.get(i) === ref) this.fetching.delete(i);
    }
    this.host.redraw();
  }
}
