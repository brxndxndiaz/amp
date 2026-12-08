/**
 * One clock for every phone in a room: the Worker's. Each phone measures how
 * far its own clock is from the server's with a few round trips to /time and
 * keeps the sample with the shortest trip, which is the one least bent by
 * network delay. Nothing is stored anywhere.
 */

interface Sample {
  rtt: number;
  offset: number;
}

const samples: Sample[] = [];
let offset = 0;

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

async function measure(count: number): Promise<void> {
  for (let i = 0; i < count; i++) {
    try {
      samples.push(await ping());
    } catch {
      // A lost ping is simply not a sample.
    }
    if (samples.length > 16) samples.shift();
  }
  const best = samples.reduce<Sample | null>((a, b) => (!a || b.rtt < a.rtt ? b : a), null);
  if (best) offset = best.offset;
}

/** Eight pings now, then four more every minute. */
export async function startClock(): Promise<void> {
  await measure(8);
  setInterval(() => void measure(4), 60_000);
}
