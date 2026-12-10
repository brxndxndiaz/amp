/**
 * Audio for a deck, quickly.
 *
 * A deck starts on the first 12 s of a track, which decode in a few tens of
 * milliseconds; 90 s follow, then the whole track, each swapped in where the deck
 * is (Deck.complete). Decoding a whole 7-minute MP3 takes seconds, more on a phone.
 * Formats that can't start from their first bytes (most M4A) decode whole.
 *
 * A room track streams as the DJ sends it, part by part (app/room/crate.ts): the
 * deck starts as soon as the first part decodes and grows as more arrives
 * (decoding again at 4, 8, 16… parts).
 */
import { PART, streamAudio } from "../room/crate";

export interface DeckAudio {
  first: AudioBuffer;
  full: Promise<AudioBuffer>;
  /** More of the track before all of it. */
  grow?: (f: (more: AudioBuffer) => void) => void;
  /** The track's real length, when only part of it is in. */
  duration?: number;
}

export const whole = (b: AudioBuffer): DeckAudio => ({ first: b, full: Promise.resolve(b) });

export async function decodeFast(ctx: AudioContext, blob: Blob, duration: number): Promise<DeckAudio> {
  const all = () => blob.arrayBuffer().then((b) => ctx.decodeAudioData(b));
  const upTo = async (seconds: number) => ctx.decodeAudioData(await blob.slice(0, Math.ceil((blob.size * seconds) / duration)).arrayBuffer());
  if (duration > 40 && blob.size > 256 * 1024) {
    try {
      const first = await upTo(12);
      if (first.duration > 5) {
        const growers: ((b: AudioBuffer) => void)[] = [];
        const full = (async () => {
          if (duration > 150) {
            try { const mid = await upTo(90); for (const g of growers) g(mid); } catch { /* straight to the whole track */ }
          }
          return all();
        })();
        return { first, full, grow: (f) => growers.push(f), duration };
      }
    } catch { /* can't start from its first part: decode it whole */ }
  }
  return whole(await all());
}

/** What streamDecode tells the track list. */
export interface StreamStatus {
  (status: "downloading…" | "waiting for the DJ to send it…" | ""): void;
}

export async function streamDecode(ctx: AudioContext, room: string, id: string, knownDuration: number, status: StreamStatus): Promise<DeckAudio> {
  status("downloading…");
  const it = streamAudio(room, id, () => status("waiting for the DJ to send it…"));
  const chunks: Uint8Array[] = [];
  let have = 0, size = 0, parts = 1, part = -1;
  const decodeSoFar = async () => ctx.decodeAudioData(await new Blob(chunks as BlobPart[]).arrayBuffer());
  const next = async () => {
    const r = await it.next();
    if (r.done) return false;
    chunks.push(r.value.bytes);
    have += r.value.bytes.length;
    part = r.value.part;
    parts = r.value.parts;
    size = r.value.size || size;
    return true;
  };
  const allIn = () => part >= parts - 1;
  // The first part that decodes to a few seconds starts the deck.
  let first: AudioBuffer | null = null;
  while (!first) {
    if (!(await next())) throw new Error("track ended early");
    if (allIn()) break;
    try { const b = await decodeSoFar(); if (b.duration > 4) first = b; } catch { /* not enough yet */ }
  }
  status("");
  if (!first) return whole(await decodeSoFar());
  const estimate = size && have ? (first.duration * size) / have : 0;
  const growers: ((b: AudioBuffer) => void)[] = [];
  const full = (async () => {
    let target = have + 4 * PART;
    while (!allIn()) {
      if (!(await next())) break;
      if (!allIn() && have >= target) {
        target = have * 2;
        try { const b = await decodeSoFar(); for (const g of growers) g(b); } catch { /* wait for more */ }
      }
    }
    return decodeSoFar();
  })();
  return { first, full, grow: (f) => growers.push(f), duration: Math.max(estimate, knownDuration) };
}
