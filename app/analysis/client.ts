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

/** Runs the analysis worker once; the worker file loads only now (it carries Essentia's 2.5 MB). */
export function analyse(pcm: Float32Array, onStage: (stage: string) => void): Promise<AnalysisResult> {
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL("./analysis.js", location.href));
    worker.onmessage = (e) => {
      if (e.data.stage) onStage(e.data.stage);
      if (e.data.result) {
        resolve(e.data.result as AnalysisResult);
        worker.terminate();
      }
    };
    worker.onerror = (e) => {
      reject(new Error(e.message || "analysis failed"));
      worker.terminate();
    };
    worker.postMessage({ pcm }, [pcm.buffer]);
  });
}
