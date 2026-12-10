/**
 * Playlists and history, as rekordbox keeps them.
 *
 * - Playlists: named lists of your tracks in your order. A track is named by its
 *   file key (the same file on every device), so a playlist made on the laptop
 *   lists the same tracks on the phone.
 * - History: every track that played out loud for 30 seconds, one list per day
 *   of playing. It names the track as it was (title, artist, BPM, key), so the
 *   list still reads right after a track is removed.
 *
 * Kept on this device, and with your account when you're signed in.
 */
import { saveKept, savedKept } from "./store";

export interface Playlist { id: string; name: string; keys: string[]; updated: number }
export interface Played { key?: string; title: string; artist: string; bpm: number; code: string; at: number }
/** One day of playing (local date, "2026-12-10"). */
export interface HistoryDay { day: string; played: Played[] }

/** What the account keeps of these. */
export interface CollectionDoc { playlists: Playlist[]; goneLists: Record<string, number>; history: HistoryDay[] }

const MAX_LISTS = 200, MAX_TRACKS = 2000, MAX_DAYS = 90, MAX_A_DAY = 300;
/** How long a track plays out loud before history lists it. */
export const PLAYED_AFTER = 30;

const today = (at = Date.now()) => {
  const d = new Date(at);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};

export class Collection {
  playlists = $state<Playlist[]>([]);
  history = $state<HistoryDay[]>([]);
  /** Playlists deleted (by id, when), so a deletion carries to the other devices. */
  goneLists: Record<string, number> = {};
  v = $state(0);

  constructor(private saved: () => void = () => {}) {}

  async restore(): Promise<void> {
    const d = await savedKept<CollectionDoc>("collection");
    if (d) this.take(d, true);
  }

  // ---------- playlists ----------

  newPlaylist(name: string, keys: string[] = []): Playlist | null {
    if (this.playlists.length >= MAX_LISTS) return null;
    const p: Playlist = { id: crypto.randomUUID().slice(0, 12), name: cleanName(name) || `playlist ${this.playlists.length + 1}`, keys: [...new Set(keys)].slice(0, MAX_TRACKS), updated: Date.now() };
    this.playlists = [...this.playlists, p];
    this.keep();
    return p;
  }

  find(id: string): Playlist | undefined {
    return this.playlists.find((p) => p.id === id);
  }

  rename(id: string, name: string): void {
    this.change(id, (p) => { p.name = cleanName(name) || p.name; });
  }

  remove(id: string): void {
    if (!this.find(id)) return;
    this.playlists = this.playlists.filter((p) => p.id !== id);
    this.goneLists[id] = Date.now();
    this.keep();
  }

  has(id: string, key: string): boolean {
    return !!this.find(id)?.keys.includes(key);
  }

  /** Add a track (at the end), or take it out if it's there. */
  toggle(id: string, key: string): void {
    this.change(id, (p) => { p.keys = p.keys.includes(key) ? p.keys.filter((k) => k !== key) : [...p.keys, key].slice(0, MAX_TRACKS); });
  }

  takeOut(id: string, key: string): void {
    this.change(id, (p) => { p.keys = p.keys.filter((k) => k !== key); });
  }

  /** Move a track up (-1) or down (+1) in the playlist. */
  move(id: string, key: string, dir: -1 | 1): void {
    this.change(id, (p) => {
      const i = p.keys.indexOf(key), j = i + dir;
      if (i < 0 || j < 0 || j >= p.keys.length) return;
      const keys = [...p.keys];
      [keys[i], keys[j]] = [keys[j], keys[i]];
      p.keys = keys;
    });
  }

  private change(id: string, f: (p: Playlist) => void): void {
    const p = this.find(id);
    if (!p) return;
    f(p);
    p.updated = Date.now();
    this.playlists = [...this.playlists];
    this.keep();
  }

  // ---------- history ----------

  /** A track played out loud long enough: on today's list (once per load). */
  played(p: Omit<Played, "at">, at = Date.now()): void {
    const day = today(at);
    let d = this.history.find((h) => h.day === day);
    if (!d) { d = { day, played: [] }; this.history = [d, ...this.history].slice(0, MAX_DAYS); }
    if (d.played.length >= MAX_A_DAY) return;
    d.played = [...d.played, { ...p, at }];
    this.history = [...this.history];
    this.keep();
  }

  forgetDay(day: string): void {
    this.history = this.history.filter((h) => h.day !== day);
    this.keep();
  }

  // ---------- kept, and the account ----------

  doc(): CollectionDoc {
    return { playlists: this.playlists, goneLists: this.goneLists, history: this.history };
  }

  /** Bring in another copy (this device's, or the account's): newest playlist wins, deletions carry, history adds up. */
  take(d: Partial<CollectionDoc>, mine = false): void {
    for (const [id, at] of Object.entries(d.goneLists ?? {})) if (typeof at === "number") this.goneLists[id] = Math.max(this.goneLists[id] ?? 0, at);
    const lists = new Map(this.playlists.map((p) => [p.id, p]));
    for (const p of (Array.isArray(d.playlists) ? d.playlists : []).map(cleanList).filter((x): x is Playlist => !!x)) {
      const here = lists.get(p.id);
      if (!here || p.updated > here.updated) lists.set(p.id, p);
    }
    this.playlists = [...lists.values()].filter((p) => !(this.goneLists[p.id] >= p.updated)).slice(0, MAX_LISTS);
    const days = new Map(this.history.map((h) => [h.day, h]));
    for (const h of Array.isArray(d.history) ? d.history : []) {
      if (!h || typeof h.day !== "string" || !Array.isArray(h.played)) continue;
      const here = days.get(h.day);
      const seen = new Set(here?.played.map((p) => p.at));
      const add = h.played.filter((p) => p && typeof p.at === "number" && typeof p.title === "string" && !seen.has(p.at));
      days.set(h.day, { day: h.day, played: [...(here?.played ?? []), ...add].sort((a, b) => a.at - b.at).slice(0, MAX_A_DAY) });
    }
    this.history = [...days.values()].sort((a, b) => b.day.localeCompare(a.day)).slice(0, MAX_DAYS);
    if (mine) { this.v++; return; }
    this.keep();
  }

  private keep(): void {
    void saveKept("collection", $state.snapshot(this.doc()));
    this.v++;
    this.saved();
  }
}

const cleanName = (n: string) => n.replace(/\s+/g, " ").trim().slice(0, 40);

function cleanList(p: unknown): Playlist | null {
  if (!p || typeof p !== "object") return null;
  const { id, name, keys, updated } = p as Partial<Playlist>;
  if (typeof id !== "string" || typeof name !== "string" || !Array.isArray(keys)) return null;
  return { id: id.slice(0, 40), name: cleanName(name), keys: keys.filter((k): k is string => typeof k === "string").slice(0, MAX_TRACKS), updated: typeof updated === "number" ? updated : 0 };
}
