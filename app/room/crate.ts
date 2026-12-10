/**
 * The room's crate, as stored by the Worker in R2 (worker.ts, `crate`). Like
 * browsing the other player's USB over Pro DJ Link: a track either DJ adds is
 * there for the other, and for every listener's phone to play.
 */
import type { AnalysisResult } from "../analysis/types";
import { b64u, signText, type RoomKeys } from "./keys";

export const TRACK_MAX = 20 * 1024 * 1024;
export const ROOM_MAX = 100 * 1024 * 1024;

export interface CrateTrack {
  id: string;
  name: string;
  size: number;
  at: number;
  by: string;
  dur: number;
  bpm: number;
  key: string;
  /** A sampler sound, not a track. */
  kind?: "sample";
}

export async function listCrate(room: string): Promise<CrateTrack[]> {
  const response = await fetch(`/crate/${room}`, { cache: "no-store" });
  if (!response.ok) throw new Error(`crate ${response.status}`);
  return ((await response.json()) as { tracks: CrateTrack[] }).tracks.sort((a, b) => a.at - b.at);
}

async function signed(keys: RoomKeys, method: string, path: string, length: number, meta: string): Promise<Record<string, string>> {
  if (!keys.sign) throw new Error("only a DJ can change the crate");
  const ts = Date.now();
  const sig = await signText(keys.sign, `${method}\n${path}\n${ts}\n${length}\n${meta}`);
  const headers: Record<string, string> = { "x-amp-pub": keys.pub, "x-amp-sig": sig, "x-amp-ts": String(ts) };
  if (meta) headers["x-amp-meta"] = meta;
  return headers;
}

function put(path: string, body: Blob, headers: Record<string, string>, onProgress?: (f: number) => void): Promise<void> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("PUT", path);
    for (const [k, v] of Object.entries(headers)) xhr.setRequestHeader(k, v);
    xhr.upload.onprogress = (e) => { if (e.lengthComputable) onProgress?.(e.loaded / e.total); };
    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) return resolve();
      let code = `upload failed (${xhr.status})`;
      try {
        const e = JSON.parse(xhr.responseText) as { error?: string };
        if (e.error === "crate_full") code = "the crate is full (100 MB per room)";
        else if (e.error === "track_too_large") code = "too big: 20 MB per track";
        else if (e.error === "not_a_dj") code = "only the room's DJs can add tracks";
      } catch { /* not JSON */ }
      reject(new Error(code));
    };
    xhr.onerror = () => reject(new Error("upload failed: no connection"));
    xhr.send(body);
  });
}

function packAnalysis(a: AnalysisResult): string {
  return JSON.stringify({
    grid: a.grid, key: a.key, block: a.block, sampleRate: a.sampleRate, ms: a.ms, lufs: a.lufs,
    bands: { low: b64u.encode(a.bands.low), mid: b64u.encode(a.bands.mid), high: b64u.encode(a.bands.high) },
  });
}

/** The track's analysis (small): sent first when it's ready, so the other phones don't redo it. */
export async function uploadAnalysis(keys: RoomKeys, id: string, analysis: AnalysisResult): Promise<void> {
  const path = `/crate/${keys.id}/${id}/analysis`;
  const body = new Blob([packAnalysis(analysis)], { type: "application/json" });
  await put(path, body, { ...(await signed(keys, "PUT", path, body.size, "")), "content-type": "application/json" });
}

/** Tracks go up in parts of this size: the other phones start on the first while the rest follows. */
export const PART = 512 * 1024;

/**
 * Send a track's audio in parts, in order. The first part carries the track's
 * details and size; `onPart` is told after each part.
 */
export async function uploadAudio(
  keys: RoomKeys,
  id: string,
  audio: Blob,
  meta: { name: string; by: string; dur: number; bpm: number; key: string; kind?: "sample" },
  onPart: (sent: number, parts: number) => void
): Promise<void> {
  if (audio.size > TRACK_MAX) throw new Error("too big: 20 MB per track");
  const parts = Math.max(1, Math.ceil(audio.size / PART));
  const type = /^audio\//.test(audio.type) ? audio.type : "application/octet-stream";
  for (let n = 0; n < parts; n++) {
    const path = `/crate/${keys.id}/${id}/p${n}`;
    const body = audio.slice(n * PART, Math.min(audio.size, (n + 1) * PART), type);
    const m = n === 0 ? encodeURIComponent(JSON.stringify({ ...meta, size: audio.size, parts })) : "";
    for (let attempt = 0; ; attempt++) {
      try {
        await put(path, body, { ...(await signed(keys, "PUT", path, body.size, m)), "content-type": type });
        break;
      } catch (e) {
        if (attempt >= 3 || /too big|full|DJ/.test((e as Error).message)) throw e;
        await new Promise((r) => setTimeout(r, 500 * (attempt + 1)));
      }
    }
    onPart(n + 1, parts);
  }
}

/**
 * A crate track's audio, part by part as the DJ sends it. A part that isn't
 * there yet is asked for again every 150 ms (the DJ is still sending), for up
 * to two minutes for the first and a minute for each next one.
 */
export async function* streamAudio(room: string, id: string, waiting?: () => void): AsyncGenerator<{ bytes: Uint8Array; part: number; parts: number; size: number }> {
  let parts = 1, size = 0;
  for (let n = 0; n < parts; n++) {
    const until = Date.now() + (n === 0 ? 120_000 : 60_000);
    for (;;) {
      const response = await fetch(`/crate/${room}/${id}/p${n}`);
      if (response.ok) {
        if (n === 0) { parts = Number(response.headers.get("x-amp-parts")) || 1; size = Number(response.headers.get("x-amp-size")) || 0; }
        yield { bytes: new Uint8Array(await response.arrayBuffer()), part: n, parts, size };
        break;
      }
      if (n === 0 && response.status === 404) {
        // Sent whole by an older amp?
        const whole = await fetch(`/crate/${room}/${id}/audio`);
        if (whole.ok) { const b = new Uint8Array(await whole.arrayBuffer()); yield { bytes: b, part: 0, parts: 1, size: b.length }; return; }
      }
      if (response.status !== 404 || Date.now() > until) throw new Error(`track ${response.status}`);
      waiting?.();
      await new Promise((r) => setTimeout(r, 150));
    }
  }
}

/** A whole file from the crate (a sampler sound: small, sent in one go or a few parts). */
export async function downloadWhole(room: string, id: string): Promise<Blob> {
  const parts: BlobPart[] = [];
  for await (const p of streamAudio(room, id)) parts.push(p.bytes as BlobPart);
  return new Blob(parts);
}

export async function removeTrack(keys: RoomKeys, id: string): Promise<void> {
  const path = `/crate/${keys.id}/${id}`;
  const response = await fetch(path, { method: "DELETE", headers: await signed(keys, "DELETE", path, 0, "") });
  if (!response.ok) throw new Error(`remove failed (${response.status})`);
}


export async function downloadAnalysis(room: string, id: string): Promise<AnalysisResult | null> {
  const response = await fetch(`/crate/${room}/${id}/analysis`);
  if (!response.ok) return null;
  const a = (await response.json()) as Omit<AnalysisResult, "bands"> & { bands: { low: string; mid: string; high: string } };
  return { ...a, bands: { low: b64u.decode(a.bands.low), mid: b64u.decode(a.bands.mid), high: b64u.decode(a.bands.high) } };
}

export function newTrackId(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(10));
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}
