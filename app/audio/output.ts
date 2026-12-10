/**
 * The audio context and where its sound comes out.
 *
 * Audio may only start inside a tap, so the context is made by `unlock()` from a
 * click handler. iOS mutes Web Audio on the silent switch unless a media element
 * plays, and suspends it on a locked screen; both are handled here.
 *
 * Where the sound comes out: a USB controller usually becomes the computer's
 * speaker when it's plugged in, so the mix goes to its master socket. amp can play
 * through any output instead (the laptop's own speakers, say). Chrome and Edge name
 * the outputs only once the microphone was allowed: amp asks for it, closes it at
 * once and never records; Firefox has its own picker.
 */
const SINK_KEY = "amp.sink";
type SinkCtx = AudioContext & { setSinkId?: (id: string) => Promise<void>; sinkId?: string };
type PickerDevices = MediaDevices & { selectAudioOutput?: () => Promise<MediaDeviceInfo> };

export interface Output { id: string; label: string }

export const DEFAULT_OUTPUT_LABEL = "this computer's sound setting";

let ctx: AudioContext | null = null;
const sinkListeners = new Set<(label: string) => void>();

/** The audio context, once a tap has made it. */
export function audioContext(): AudioContext {
  if (!ctx) throw new Error("audio is not unlocked yet");
  return ctx;
}

export const audioUnlocked = () => !!ctx;

/** Inside the tap itself: create and resume the audio context, and keep iOS from muting it. */
export function unlock(): AudioContext {
  if (ctx) return ctx;
  const c = new AudioContext({ latencyHint: "interactive" });
  ctx = c;
  void c.resume();
  const sink = savedSink();
  if (sink?.id) void useSink(sink.id, sink.label).then((ok) => { if (!ok) store(null); });
  keepAudioAwake();
  // A locked screen or a hidden tab suspends audio (iOS can leave it "interrupted"): pick it up again on return.
  const wake = () => { if (!document.hidden && c.state !== "running" && c.state !== "closed") void c.resume(); };
  document.addEventListener("visibilitychange", wake);
  addEventListener("pageshow", wake);
  addEventListener("pointerdown", wake, true);
  addEventListener("click", wake, true);
  return c;
}

export const sinkSupported = () => typeof AudioContext !== "undefined" && "setSinkId" in AudioContext.prototype;
/** Firefox: the browser's own output picker. */
export const hasOutputPicker = () => !!(navigator.mediaDevices as PickerDevices | undefined)?.selectAudioOutput;

export function savedSink(): Output | null {
  try { return JSON.parse(localStorage.getItem(SINK_KEY) || "null"); } catch { return null; }
}

function store(o: Output | null): void {
  try { if (o) localStorage.setItem(SINK_KEY, JSON.stringify(o)); else localStorage.removeItem(SINK_KEY); } catch { /* private window */ }
}

/** The label of where amp plays now. */
export function currentSinkLabel(): string {
  return savedSink()?.label || DEFAULT_OUTPUT_LABEL;
}

export function currentSinkId(): string {
  return (ctx as SinkCtx | null)?.sinkId ?? "";
}

export function onSinkChange(f: (label: string) => void): () => void {
  sinkListeners.add(f);
  return () => sinkListeners.delete(f);
}

/** Play through output `id` ("" is the computer's own setting). */
export async function useSink(id: string, label: string): Promise<boolean> {
  const c = ctx as SinkCtx | null;
  if (!c?.setSinkId) return false;
  try {
    await c.setSinkId(id);
    store({ id, label });
    for (const f of sinkListeners) f(label || DEFAULT_OUTPUT_LABEL);
    return true;
  } catch {
    return false;
  }
}

/** Firefox: its own picker chooses and amp switches. */
export async function pickWithBrowser(): Promise<void> {
  const md = navigator.mediaDevices as PickerDevices;
  try { const d = await md.selectAudioOutput!(); await useSink(d.deviceId, d.label); } catch { /* closed the picker */ }
}

/** Chrome and Edge: the outputs, named (asks for the microphone once to read the names). */
export async function listOutputs(): Promise<Output[]> {
  const md = navigator.mediaDevices;
  let outs = (await md.enumerateDevices()).filter((d) => d.kind === "audiooutput");
  if (!outs.some((d) => d.label)) {
    try { (await md.getUserMedia({ audio: true })).getTracks().forEach((t) => t.stop()); } catch { /* declined: default only */ }
    outs = (await md.enumerateDevices()).filter((d) => d.kind === "audiooutput");
  }
  return [
    { id: "", label: DEFAULT_OUTPUT_LABEL },
    ...outs.filter((d) => d.deviceId && d.deviceId !== "default").map((d) => ({ id: d.deviceId, label: d.label || "an output" })),
  ];
}

/** iOS mutes Web Audio on the silent switch unless a media element is playing. */
function keepAudioAwake(): void {
  try {
    const rate = 8000, n = rate / 2;
    const bytes = new Uint8Array(44 + n);
    const v = new DataView(bytes.buffer);
    const s = (o: number, t: string) => [...t].forEach((ch, i) => v.setUint8(o + i, ch.charCodeAt(0)));
    s(0, "RIFF"); v.setUint32(4, 36 + n, true); s(8, "WAVE"); s(12, "fmt ");
    v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
    v.setUint32(24, rate, true); v.setUint32(28, rate, true); v.setUint16(32, 1, true); v.setUint16(34, 8, true);
    s(36, "data"); v.setUint32(40, n, true); bytes.fill(128, 44);
    const el = new Audio(URL.createObjectURL(new Blob([bytes], { type: "audio/wav" })));
    el.loop = true;
    el.setAttribute("playsinline", "");
    void el.play().catch(() => {});
  } catch {
    /* not needed on this phone */
  }
}
