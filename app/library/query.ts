/**
 * BROWSE's search, as rekordbox and Mixxx have it: plain words match the title,
 * artist, album and folder; a field narrows it down.
 *
 *   bpm:124  bpm:>120  bpm:120-128     key:8A  key:~8A (keys that mix with 8A)
 *   time:<4:00  rating:>=4  stars:5     color:red  artist:"daft punk"  -word (not)
 *
 * Fields: bpm, key, time (or len), rating (or stars), color (or colour), title,
 * artist, album, folder (or path). Anything else is searched as words.
 */

export interface Fields {
  title: string;
  artist: string;
  album: string;
  path: string;
  /** Everything a plain word is looked for in. */
  text: string;
  bpm: number;
  key: string;
  /** Seconds. */
  time: number;
  rating: number;
  color: string;
}

/** The track colours, as rekordbox names them. */
export const TRACK_COLORS: { name: string; hex: string }[] = [
  { name: "pink", hex: "#F06BA8" }, { name: "red", hex: "#E8483D" }, { name: "orange", hex: "#F2913D" }, { name: "yellow", hex: "#F2D544" },
  { name: "green", hex: "#4FD06B" }, { name: "aqua", hex: "#3DC7D9" }, { name: "blue", hex: "#4C7DF2" }, { name: "purple", hex: "#A26BF2" },
];

const ALIAS: Record<string, keyof Fields> = {
  bpm: "bpm", key: "key", time: "time", len: "time", length: "time", rating: "rating", stars: "rating",
  color: "color", colour: "color", title: "title", artist: "artist", album: "album", folder: "path", path: "path",
};

type Test = (f: Fields) => boolean;

/** "4:05" or "245" → seconds. */
function seconds(v: string): number {
  const m = /^(\d+):(\d{1,2})$/.exec(v);
  return m ? Number(m[1]) * 60 + Number(m[2]) : Number(v);
}

/** >N, >=N, <N, <=N, N-M, or N (for bpm: within half a beat per minute). */
function numeric(v: string, read: (s: string) => number, near: number): ((x: number) => boolean) | null {
  const op = /^(>=|<=|>|<|=)?(.+)$/.exec(v)!;
  const range = /^([^-]+)-([^-]+)$/.exec(op[2]);
  if (range && !op[1]) {
    const lo = read(range[1]), hi = read(range[2]);
    return Number.isFinite(lo) && Number.isFinite(hi) ? (x) => x > 0 && x >= Math.min(lo, hi) - 1e-9 && x <= Math.max(lo, hi) + 1e-9 : null;
  }
  const n = read(op[2]);
  if (!Number.isFinite(n)) return null;
  switch (op[1]) {
    case ">": return (x) => x > n;
    case ">=": return (x) => x >= n;
    case "<": return (x) => x > 0 && x < n;
    case "<=": return (x) => x > 0 && x <= n;
    default: return (x) => Math.abs(x - n) <= near;
  }
}

/** Camelot keys that mix with `code`: itself, its relative (other letter), one step either way (same letter). */
export function mixingKeys(code: string): string[] {
  const m = /^(\d{1,2})([AB])$/i.exec(code.trim());
  if (!m) return [];
  const n = Number(m[1]), l = m[2].toUpperCase(), o = l === "A" ? "B" : "A";
  if (n < 1 || n > 12) return [];
  const step = (d: number) => ((n - 1 + d + 12) % 12) + 1;
  return [`${n}${l}`, `${n}${o}`, `${step(-1)}${l}`, `${step(1)}${l}`];
}

function fieldTest(field: keyof Fields, v: string): Test | null {
  if (!v) return null;
  switch (field) {
    case "bpm": { const t = numeric(v, Number, 0.5); return t && ((f) => t(f.bpm)); }
    case "time": { const t = numeric(v, seconds, 0.5); return t && ((f) => t(f.time)); }
    case "rating": { const t = numeric(v, Number, 0); return t && ((f) => t(f.rating)); }
    case "key": {
      const mix = v.startsWith("~"), code = (mix ? v.slice(1) : v).toUpperCase();
      const want = mix ? mixingKeys(code) : [code];
      return (f) => want.includes(f.key.toUpperCase());
    }
    case "color": {
      const c = TRACK_COLORS.find((x) => x.name.startsWith(v.toLowerCase()));
      return v.toLowerCase() === "none" ? (f) => !f.color : c ? (f) => f.color === c.hex : null;
    }
    default: {
      const w = v.toLowerCase();
      return (f) => (f[field] as string).toLowerCase().includes(w);
    }
  }
}

/** The words of a search: spaces split them, except inside "quotes". */
function words(q: string): string[] {
  return [...q.matchAll(/(-?)(?:(\w+):)?(?:"([^"]*)"?|(\S+))/g)].map((m) => `${m[1]}${m[2] ? m[2] + ":" : ""}${m[3] ?? m[4] ?? ""}`).filter(Boolean);
}

/** A search as one test (every part must hold). */
export function parseQuery(q: string): Test {
  const tests: Test[] = [];
  for (const raw of words(q.trim())) {
    const not = raw.startsWith("-") && raw.length > 1;
    const w = not ? raw.slice(1) : raw;
    const m = /^(\w+):(.*)$/.exec(w);
    const field = m ? ALIAS[m[1].toLowerCase()] : undefined;
    let t: Test | null = field ? fieldTest(field, m![2]) : null;
    // A field with nothing after it yet (typing "bpm:") narrows nothing.
    if (field && !t) continue;
    if (!t) { const low = w.toLowerCase(); t = (f) => f.text.includes(low); }
    tests.push(not ? ((f) => !t!(f)) : t);
  }
  return (f) => tests.every((t) => t(f));
}
