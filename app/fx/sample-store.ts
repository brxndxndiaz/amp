/**
 * The sampler's sounds, kept on this device between visits (in the same private
 * storage as your tracks' audio, app/library/keep.ts), with their names.
 */
import { forget, keep, kept } from "../library/keep";
import { SLOTS } from "./sampler";

const NAMES = "amp.samples";
const fileId = (i: number) => `sample-${i}`;

function names(): (string | null)[] {
  try { const v = JSON.parse(localStorage.getItem(NAMES) ?? "[]"); return Array.isArray(v) ? v : []; } catch { return []; }
}

function saveNames(n: (string | null)[]): void {
  try { localStorage.setItem(NAMES, JSON.stringify(n)); } catch { /* storage off */ }
}

export async function keepSample(i: number, name: string, file: Blob): Promise<void> {
  if (!(await keep(fileId(i), file))) return;
  const n = names();
  n[i] = name;
  saveNames(n);
}

export async function forgetSample(i: number): Promise<void> {
  await forget(fileId(i));
  const n = names();
  n[i] = null;
  saveNames(n);
}

/** The sounds kept here, slot by slot. */
export async function keptSamples(): Promise<({ name: string; file: Blob } | null)[]> {
  const n = names();
  const out: ({ name: string; file: Blob } | null)[] = [];
  for (let i = 0; i < SLOTS; i++) {
    const file = n[i] ? await kept(fileId(i)) : null;
    out.push(file && n[i] ? { name: n[i]!, file } : null);
  }
  return out;
}
