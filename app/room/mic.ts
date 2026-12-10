/**
 * The booth mic, as on a DJM: OFF, ON, or TALK OVER (the music dips while you
 * speak). A DJ's mic goes to everyone in the room over a TapeDB broadcast topic
 * ("mic:<room>"): 16 kHz mono, μ-law (8 bits a sample, 16 kB/s, decoded in any
 * browser), in packets of 200 ms, each signed with the room key so only a DJ can
 * talk. Listeners play it 1.5 s after it was said, with the music they hear;
 * the other DJ plays it as soon as it arrives. TALK OVER packets say when there
 * is voice in them, and every phone dips its music at that moment.
 *
 * The DJ's own phone doesn't play its own mic (no feedback through a phone's
 * speaker); its music dips with TALK OVER as everyone else's does.
 */
import { b64u, signText } from "./keys";
import { serverNow } from "../sync/clock";

export type MicMode = "off" | "on" | "talk";
export const MIC_RATE = 16000;
const PACKET = MIC_RATE / 5; // 200 ms
/** The music in TALK OVER, as a DJM's default: -18 dB. */
export const TALK_DUCK = Math.pow(10, -18 / 20);
/** Voice above this level (RMS, full scale 1) counts as talking. */
const VOICE = 0.02;
/** The other DJ: a little buffer against the network's jitter. */
const DJ_DELAY = 250;

export interface MicPacket { n: number; at: number; d: string; v: number; t: boolean }
export interface MicTopic {
  send(message: unknown): boolean | "queued";
  subscribe(listener: (message: unknown, from: { clientId?: string }) => void, options?: { onError?: (e: unknown) => void }): () => void;
}
export interface MicHost {
  ctx: AudioContext;
  /** Where the mic is heard (after the music's dip). */
  micIn: AudioNode;
  /** The music's dip. */
  duck: GainNode;
}

// ---------- μ-law (G.711) on 16-bit samples ----------

export function muEncode(x: number): number {
  let s = Math.round(Math.max(-1, Math.min(1, x)) * 32767);
  const sign = s < 0 ? 0x80 : 0;
  if (s < 0) s = -s;
  s = Math.min(s, 32635) + 0x84;
  let exp = 7;
  for (let mask = 0x4000; (s & mask) === 0 && exp > 0; exp--, mask >>= 1);
  const man = (s >> (exp + 3)) & 0x0f;
  return ~(sign | (exp << 4) | man) & 0xff;
}

export function muDecode(u: number): number {
  u = ~u & 0xff;
  const exp = (u >> 4) & 7, man = u & 0x0f;
  const v = (((man << 3) + 0x84) << exp) - 0x84;
  return (u & 0x80 ? -v : v) / 32768;
}

// ---------- capture: a worklet that low-passes, resamples to 16 kHz, and hands over 200 ms at a time ----------

const WORKLET = `
class AmpMic extends AudioWorkletProcessor {
  constructor() { super(); this.ratio = sampleRate / ${MIC_RATE}; this.t = 0; this.prev = 0; this.buf = new Float32Array(${PACKET}); this.n = 0; this.first = 0; this.lp = 0; this.lp2 = 0; }
  process(inputs) {
    const x = inputs[0] && inputs[0][0];
    if (!x) return true;
    // two one-pole low-passes near 6 kHz, so resampling doesn't fold the highs down
    const a = 1 - Math.exp(-2 * Math.PI * 6000 / sampleRate);
    for (let i = 0; i < x.length; i++) {
      this.lp += a * (x[i] - this.lp); this.lp2 += a * (this.lp - this.lp2);
      const y = this.lp2;
      while (this.t <= 1) {
        if (this.n === 0) this.first = currentTime + (i - 1 + this.t) / sampleRate;
        this.buf[this.n++] = this.prev + (y - this.prev) * this.t;
        if (this.n === ${PACKET}) { this.port.postMessage({ pcm: this.buf, at: this.first }, [this.buf.buffer]); this.buf = new Float32Array(${PACKET}); this.n = 0; }
        this.t += this.ratio;
      }
      this.t -= 1;
      this.prev = y;
    }
    return true;
  }
}
registerProcessor("amp-mic", AmpMic);
`;

let loaded: WeakMap<BaseAudioContext, Promise<void>> = new WeakMap();
function loadWorklet(ctx: AudioContext): Promise<void> {
  let p = loaded.get(ctx);
  if (!p) { p = ctx.audioWorklet.addModule(URL.createObjectURL(new Blob([WORKLET], { type: "text/javascript" }))); loaded.set(ctx, p); }
  return p;
}

export class Mic {
  mode: MicMode = "off";
  /** Your voice's level now (0..1), for the meter. */
  level = 0;
  /** Who is talking in the room now (client ids), and when they were last heard. */
  readonly talking = new Map<string, number>();
  error = "";
  private stream: MediaStream | null = null;
  private source: MediaStreamAudioSourceNode | null = null;
  private node: AudioWorkletNode | null = null;
  private n = 0;
  private stop: (() => void) | null = null;

  constructor(
    private host: MicHost,
    private topic: MicTopic,
    /** The room's signing key: DJs only. */
    private signKey: CryptoKey | null,
    /** The room's public key, once known. */
    private verifyKey: () => CryptoKey | null,
    private listener: boolean,
    private changed: () => void,
  ) {
    this.stop = topic.subscribe((m, from) => void this.receive(m, from.clientId ?? "?"), { onError: () => {} });
  }

  /** OFF, ON or TALK OVER. Asks for the microphone the first time. */
  async setMode(mode: MicMode): Promise<void> {
    if (!this.signKey) return;
    this.error = "";
    if (mode !== "off" && !this.stream) {
      try {
        this.stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 } });
        await loadWorklet(this.host.ctx);
        this.source = this.host.ctx.createMediaStreamSource(this.stream);
        this.node = new AudioWorkletNode(this.host.ctx, "amp-mic", { numberOfInputs: 1, numberOfOutputs: 0, channelCount: 1, channelCountMode: "explicit" });
        this.node.port.onmessage = (e: MessageEvent<{ pcm: Float32Array; at: number }>) => void this.packet(e.data.pcm, e.data.at);
        this.source.connect(this.node);
      } catch (e) {
        this.release();
        this.mode = "off";
        this.error = (e as Error)?.name === "NotAllowedError" ? "the browser wasn't allowed the microphone" : "no microphone";
        this.changed();
        return;
      }
    }
    this.mode = mode;
    if (mode === "off") { this.release(); this.level = 0; this.duck(false, this.host.ctx.currentTime, this.host.ctx.currentTime); }
    this.changed();
  }

  private release(): void {
    this.source?.disconnect();
    this.node?.port.close();
    this.stream?.getTracks().forEach((t) => t.stop());
    this.stream = null; this.source = null; this.node = null;
  }

  /** 200 ms of your voice: send it, and dip your own music if you're talking over it. */
  private async packet(pcm: Float32Array, ctxAt: number): Promise<void> {
    if (this.mode === "off" || !this.signKey) return;
    let s = 0;
    const bytes = new Uint8Array(pcm.length);
    for (let i = 0; i < pcm.length; i++) { s += pcm[i] * pcm[i]; bytes[i] = muEncode(pcm[i]); }
    const v = Math.sqrt(s / pcm.length);
    this.level = Math.min(1, v * 4);
    const talk = this.mode === "talk" && v > VOICE;
    const at = Math.round(serverNow() - (this.host.ctx.currentTime - ctxAt) * 1000);
    const body = { n: this.n++, at, d: b64u.encode(bytes.buffer as ArrayBuffer), v: Math.round(v * 1000) / 1000, t: talk };
    const text = JSON.stringify(body);
    this.topic.send({ m: text, s: await signText(this.signKey, text) });
    // Your own music dips now; everyone else's when they hear it.
    const now = this.host.ctx.currentTime;
    if (talk) this.duck(true, now, now + 0.2);
    this.changed();
  }

  private async receive(raw: unknown, from: string): Promise<void> {
    const msg = raw as { m?: unknown; s?: unknown };
    const key = this.verifyKey();
    if (!key || typeof msg?.m !== "string" || typeof msg.s !== "string" || msg.m.length > 12000) return;
    let ok = false;
    try { ok = await crypto.subtle.verify({ name: "ECDSA", hash: "SHA-256" }, key, b64u.decode(msg.s), new TextEncoder().encode(msg.m)); } catch { ok = false; }
    if (!ok) return;
    let p: MicPacket;
    try { p = JSON.parse(msg.m) as MicPacket; } catch { return; }
    if (typeof p.at !== "number" || typeof p.d !== "string") return;
    const bytes = b64u.decode(p.d);
    if (!bytes.length || bytes.length > MIC_RATE) return;
    const ctx = this.host.ctx;
    const when = ctx.currentTime + (p.at + (this.listener ? 1500 : DJ_DELAY) - serverNow()) / 1000;
    const dur = bytes.length / MIC_RATE;
    if (when + dur < ctx.currentTime) return; // too late: dropped rather than heard out of time
    const buf = ctx.createBuffer(1, bytes.length, MIC_RATE);
    const ch = buf.getChannelData(0);
    for (let i = 0; i < bytes.length; i++) ch[i] = muDecode(bytes[i]);
    const src = ctx.createBufferSource();
    src.buffer = buf;
    src.connect(this.host.micIn);
    const start = Math.max(when, ctx.currentTime);
    src.start(start, start - when);
    if (p.t) this.duck(true, start, when + dur);
    // "talking" for the screen: at the moment it's heard here.
    if (p.v > VOICE) setTimeout(() => { this.talking.set(from, Date.now()); this.changed(); setTimeout(() => this.changed(), 700); }, Math.max(0, (start - ctx.currentTime) * 1000));
  }

  /** The music dips from `from` and comes back up a moment after `until`. */
  private duck(down: boolean, from: number, until: number): void {
    const g = this.host.duck.gain;
    g.cancelScheduledValues(from);
    if (down) {
      g.setTargetAtTime(TALK_DUCK, from, 0.03);
      g.setTargetAtTime(1, until + 0.4, 0.2);
    } else g.setTargetAtTime(1, from, 0.1);
  }

  /** Someone was heard talking in the last 600 ms. */
  someoneTalking(): boolean {
    const now = Date.now();
    for (const at of this.talking.values()) if (now - at < 600) return true;
    return false;
  }

  close(): void {
    this.mode = "off";
    this.release();
    this.stop?.();
  }
}
