import type { AnalysisResult } from "./types";

/** Mono at 44.1 kHz, which is what Essentia's rhythm tools expect. */
export async function toAnalysisPcm(buf: AudioBuffer): Promise<Float32Array> {
  const len = Math.ceil(buf.duration * 44100);
  const off = new OfflineAudioContext(1, len, 44100);
  const src = off.createBufferSource();
  src.buffer = buf;
  src.connect(off.destination);
  src.start();
  const out = await off.startRendering();
  return out.getChannelData(0).slice();
}

/**
 * One analysis worker, reused (it carries Essentia's 2.5 MB of WebAssembly), one
 * track at a time. It's replaced every 25 tracks to give back Essentia's memory.
 */
let worker: Worker | null = null;
let used = 0;
/** Waiting jobs: a track on a deck goes ahead of the library's background analysis. */
const waiting: { urgent: boolean; start: () => void }[] = [];
let running = false;
function next(): void {
  if (running) return;
  const i = waiting.findIndex((w) => w.urgent);
  const job = waiting.splice(i >= 0 ? i : 0, 1)[0];
  if (!job) return;
  running = true;
  job.start();
}

export type Wave = AnalysisResult["bands"];

export function analyse(pcm: Float32Array, onStage: (stage: string) => void, opts: { urgent?: boolean; onWave?: (w: Wave) => void } = {}): Promise<AnalysisResult> {
  const job = new Promise<AnalysisResult>((resolveJob, rejectJob) => waiting.push({ urgent: !!opts.urgent, start: () => new Promise<AnalysisResult>((resolve, reject) => {
    if (!worker || used >= 25) { worker?.terminate(); worker = new Worker(new URL("/analysis.js", location.href)); used = 0; }
    used++;
    const w = worker;
    // A worker that crashes (out of memory) or stops answering must not hold up every track after it:
    // after a generous time it's thrown away and the next track gets a fresh one.
    const seconds = pcm.length / 44100;
    const limit = window.setTimeout(() => fail("analysis took too long"), 60_000 + seconds * 400);
    const fail = (why: string) => {
      clearTimeout(limit);
      w.terminate();
      if (worker === w) worker = null;
      reject(new Error(why));
    };
    w.onmessage = (e) => {
      if (e.data.wave) opts.onWave?.(e.data.wave as Wave);
      if (e.data.stage) onStage(e.data.stage);
      if (e.data.error) fail(String(e.data.error));
      if (e.data.result) { clearTimeout(limit); resolve(e.data.result as AnalysisResult); }
    };
    w.onerror = (e) => { e.preventDefault(); fail(e.message || "analysis failed"); };
    w.onmessageerror = () => fail("analysis failed");
    w.postMessage({ pcm }, [pcm.buffer]);
  }).then(resolveJob, rejectJob).finally(() => { running = false; next(); }) }));
  next();
  return job;
}
