/**
 * The DJ's look in the lounge (app/lounge/avatar.ts): picked by the DJ in the room sheet, kept on their device,
 * and sent with their presence so every listener sees the same DJ. Only these choices are taken from the room.
 */
export interface Look { skin?: number; top?: "hoodie" | "tee"; hoodie?: number; head?: "beanie" | "cap" | "hair"; beanie?: number; cans?: number }

export const LOOK_OPTIONS: { key: keyof Look; label: string; swatches?: number[]; choices?: [string, string][] }[] = [
  { key: "skin", label: "SKIN", swatches: [0xf1c9a5, 0xd9a47c, 0xa8714f, 0x8a5636, 0x5e3a24, 0x3b2418] },
  { key: "top", label: "TOP", choices: [["hoodie", "hoodie"], ["tee", "tee"]] },
  { key: "hoodie", label: "COLOUR", swatches: [0xcfc2aa, 0x1c1c20, 0x6b7a5a, 0x8e2f2a, 0x2f4a7a, 0xd98a3a, 0xe9e6df, 0x6a4c8c] },
  { key: "head", label: "ON THE HEAD", choices: [["beanie", "beanie"], ["cap", "cap"], ["hair", "hair"]] },
  { key: "beanie", label: "HAT", swatches: [0x2e2a36, 0x1c1c20, 0x8e2f2a, 0xd98a3a, 0x2f4a7a, 0xe9e6df] },
  { key: "cans", label: "HEADPHONES", swatches: [0x16161a, 0xe9e6df, 0xff7a3d, 0x4d7cff] },
];

/** Only the choices above, whatever arrives. */
export function cleanLook(v: unknown): Look {
  const out: Record<string, unknown> = {};
  if (!v || typeof v !== "object") return out as Look;
  for (const o of LOOK_OPTIONS) {
    const x = (v as Record<string, unknown>)[o.key];
    if (o.swatches ? o.swatches.includes(x as number) : o.choices!.some(([c]) => c === x)) out[o.key] = x;
  }
  return out as Look;
}

const KEY = "amp.look";
export function savedLook(): Look {
  try { return cleanLook(JSON.parse(localStorage.getItem(KEY) ?? "{}")); } catch { return {}; }
}
export function keepLook(l: Look): void {
  try { localStorage.setItem(KEY, JSON.stringify(l)); } catch { /* storage off: this visit only */ }
}
export const hex = (n: number) => "#" + n.toString(16).padStart(6, "0");
