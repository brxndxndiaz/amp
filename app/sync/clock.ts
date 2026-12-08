/**
 * One clock for every phone in a room: the Worker's. Each phone measures how
 * far its own clock is from the server's with round trips to /time. A trip
 * that took longer was bent more by network delay, so only the fastest trips
 * count: the offset is the average of the samples within 3 ms of the fastest
 * one seen. Nothing is stored anywhere.
 *
 * How often: twelve trips at the start; then a few more every 20 s on a DJ's
 * phone (two DJs must agree to a few ms or the decks flam) and every minute on
 * a listener's (an error there shifts both decks alike, so nothing is heard).
 */

interface Sample {
  rtt: number;
  offset: number;
}

const samples: Sample[] = [];
let offset = 0;
let timer = 0;

export function serverNow(): number {
  return performance.timeOrigin + performance.now() + offset;
}

export function clockStatus(): { rtt: number; offset: number } {
  const best = samples.reduce<Sample | null>((a, b) => (!a || b.rtt < a.rtt ? b : a), null);
  return { rtt: best?.rtt ?? NaN, offset };
}

async function ping(): Promise<Sample> {
  const t0 = performance.now();
  const response = await fetch("/time", { cache: "no-store" });
  const { t } = (await response.json()) as { t: number };
  const t1 = performance.now();
  return { rtt: t1 - t0, offset: t - (performance.timeOrigin + (t0 + t1) / 2) };
}

function estimate(): void {
  if (!samples.length) return;
  const fastest = Math.min(...samples.map((s) => s.rtt));
  const good = samples.filter((s) => s.rtt <= fastest + 3);
  offset = good.reduce((sum, s) => sum + s.offset, 0) / good.length;
}

async function measure(count: number): Promise<void> {
  for (let i = 0; i < count; i++) {
    try {
      samples.push(await ping());
    } catch {
      // A lost ping is simply not a sample.
    }
    // Keep the last 40: a phone that moves to another network gets a fresh view within a few minutes.
    if (samples.length > 40) samples.shift();
  }
  estimate();
}

/** Twelve trips now, then `every` ms apart three more. */
export async function startClock(every = 60_000): Promise<void> {
  await measure(12);
  clearInterval(timer);
  timer = window.setInterval(() => void measure(3), every);
}
