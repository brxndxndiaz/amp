/**
 * Your tracks: files, folders, Dropbox and Google Drive. They stay on this device
 * and are read only to analyse or load them (a folder can hold hundreds); each
 * new track's tags are read, and its audio is kept in this browser's storage so a
 * refresh finds it again. In a room the list also has the tracks your partner
 * played (app/room/crate-sync.ts).
 */
import { canRememberFolders, folderAllowed, scanFolder, naturally, type FoundFile } from "./folders";
import { dropTrack, fileKey, forgetFolder, getAnalysis, putAnalysis, saveFolder, savedFolders, savedTracks, saveTrack, type SavedTrack } from "./store";
import { forget as forgetKept, keep, kept } from "./keep";
import { TAGS_VERSION, readTags, thumbnail } from "./tags";
import { parseRekordbox, rbKey, type RbTrack } from "./rekordbox";
import { driveFetch } from "../sources/gdrive";
import { parseQuery, TRACK_COLORS, type Fields } from "./query";
import type { PickedFile } from "../sources/dropbox";
import type { FittedGrid } from "../analysis/types";
import { HOT_CUES, HOT_COLORS, type HotMeta } from "../deck/engine";
import { durationOf, fileName, isCrate, keyRank, label, limiter, rowBpm, rowKey, type Track } from "./track";

/** What the library needs from the rest of amp. */
export interface LibraryHost {
  /** Is this track (or its room copy) on a deck? */
  onDeck(t: Track): boolean;
  /** Hot cues or a grid came with a track (from its tags or rekordbox): decks that hold it take them. */
  cuesFound(t: Track): void;
  gridFound(t: Track): void;
  /** A track's details changed (for your account). */
  saved(): void;
  /** New tracks to analyse. */
  added(): void;
  note(text: string): void;
}

export type SortKey = "title" | "artist" | "album" | "bpm" | "key" | "time" | "rating" | "";
export interface Sort { by: SortKey; dir: 1 | -1 }
export interface Folder { name: string; handle: FileSystemDirectoryHandle }

const downloads = limiter(2);

/** A Google Drive track: fetched by range for its tags, whole (two at a time) to play. */
function driveReader(t: Track, id: string): void {
  t.fetch = (range) => driveFetch(id, range);
  let bytes: Promise<Blob> | null = null;
  t.read = () => (bytes ??= downloads.run(() => driveFetch(id)).then((b: ArrayBuffer) => new Blob([b])).catch((e) => { bytes = null; throw e; }));
}

export class Library {
  readonly tracks: Track[] = [];
  /** Bumped whenever a track or the list changes: the list reads it again. */
  v = $state(0);
  query = $state("");
  sort = $state<Sort>(loadSort());
  /** What BROWSE lists: all your tracks, the history, or a playlist ("pl:<id>"). */
  view = $state<"all" | "history" | `pl:${string}`>("all");
  private parsed: { q: string; test: (f: Fields) => boolean } = { q: "", test: () => true };
  /** Remembered folders this browser needs a tap to open again. */
  readonly reopen: Folder[] = [];
  /** Keys of tracks you removed, with when: so they go on every device. */
  readonly removed: Record<string, number> = {};
  private rekordbox: Map<string, RbTrack> = loadRekordbox();
  private tagging = false;
  private keeping = false;

  constructor(private host: LibraryHost) {}

  changed(): void {
    this.v++;
  }

  find(id: string): Track | undefined {
    return this.tracks.find((t) => t.id === id);
  }

  /** Your own tracks (not the room's). */
  yours(): Track[] {
    return this.tracks.filter((t) => !isCrate(t));
  }

  // ---------- adding ----------

  /** Add files found in a folder or picked one by one (a file already listed is skipped). */
  addFound(found: FoundFile[], source: string): void {
    const have = new Set(this.tracks.map((t) => t.key).filter(Boolean));
    for (const f of found) {
      const key = fileKey(f.name, f.size, f.modified);
      const known = this.tracks.find((t) => t.key === key && !t.read);
      if (known) {
        // Listed from your account (added on another device): now it's here too.
        known.read = () => f.read();
        known.status = "";
        known.path = f.path;
        continue;
      }
      if (have.has(key)) continue;
      have.add(key);
      const t: Track = { id: crypto.randomUUID(), name: fileName(f.name), source, path: f.path, size: f.size, key, read: () => f.read(), buffer: null, analysis: null, status: "", ref: source, added: Date.now() };
      this.tracks.push(t);
      this.remember(t);
    }
    this.afterAdding();
  }

  /** Dropbox and Google Drive: listed at once, tags read from the first bytes, the files downloaded two at a time. */
  addPicked(f: PickedFile, source: string): void {
    const key = fileKey(f.name, f.size, 0);
    if (this.tracks.some((x) => x.key === key)) return;
    const t: Track = { id: crypto.randomUUID(), name: fileName(f.name), source, size: f.size, key, buffer: null, analysis: null, status: "", ref: f.ref, fetch: f.fetch, added: Date.now() };
    let bytes: Promise<Blob> | null = null;
    t.read = () => (bytes ??= downloads.run(() => f.fetch()).then((b) => new Blob([b])).catch((e) => { bytes = null; throw e; }));
    this.tracks.push(t);
    this.remember(t);
    this.afterAdding();
  }

  private afterAdding(): void {
    this.changed();
    void this.fillTags();
    this.host.added();
    void this.fillKeeping();
  }

  /** A track listed by your account: playable here if it's on Google Drive. */
  addFromAccount(r: SavedTrack & { updated?: number }): Track {
    const t: Track = { ...r, kept: false, buffer: null, analysis: null, status: "", tagged: true };
    if (r.ref?.startsWith("drive:")) driveReader(t, r.ref.slice(6));
    else t.status = "on another device: add it here to play it";
    this.tracks.push(t);
    return t;
  }

  /** At start: your library as you left it, with the audio kept on this device. */
  async restore(): Promise<void> {
    const saved = await savedTracks();
    for (const r of saved.sort((a, b) => a.added - b.added)) {
      if (this.tracks.some((t) => t.key === r.key)) continue;
      const t: Track = { ...r, buffer: null, analysis: null, status: "", tagged: true };
      if (r.kept) t.read = async () => { const f = await kept(r.id); if (!f) throw new Error("not on this device any more"); return f; };
      else if (r.ref?.startsWith("drive:")) driveReader(t, r.ref.slice(6));
      else t.status = "not kept on this device: add it again";
      this.tracks.push(t);
      const a = await getAnalysis(r.key);
      if (a) t.analysis = a;
    }
    this.changed();
    this.host.added();
    void this.fillKeeping();
  }

  // ---------- what a file says about itself ----------

  /** Cover, artist, title, BPM and key from each new track's own tags, a few at a time. */
  async fillTags(): Promise<void> {
    if (this.tagging) return;
    this.tagging = true;
    try {
      for (;;) {
        const batch = this.tracks.filter((t) => (!t.tagged || (t.tagsV ?? 1) < TAGS_VERSION) && (t.read || t.fetch) && !isCrate(t)).slice(0, 4);
        if (!batch.length) break;
        await Promise.all(batch.map((t) => this.tag(t)));
        this.changed();
      }
    } finally {
      this.tagging = false;
    }
  }

  private async tag(t: Track): Promise<void> {
    t.tagged = true;
    const tags = await readTags((n) => (t.fetch && !t.kept ? t.fetch([0, Math.min(n, t.size || n)]) : t.read!().then((b) => b.slice(0, n).arrayBuffer())), t.size ?? 0);
    if (tags.title) t.title = tags.title;
    if (tags.artist) t.artist = tags.artist;
    if (tags.album) t.album = tags.album;
    if (tags.bpm) t.tagBpm = tags.bpm;
    if (tags.key) t.tagKey = tags.key;
    if (tags.duration) t.tagDur = tags.duration;
    if (tags.cover && !t.cover) t.cover = await thumbnail(tags.cover);
    // Hot cues set in Serato come with the track onto amp's pads, unless you've set your own here.
    if (tags.hotCues && !hasHotCues(t)) {
      const hot: (number | null)[] = Array<number | null>(HOT_CUES).fill(null);
      const meta: (HotMeta | null)[] = Array<HotMeta | null>(HOT_CUES).fill(null);
      for (const c of tags.hotCues) if (c.pad < hot.length) { hot[c.pad] = c.at; meta[c.pad] = { color: c.color ?? HOT_COLORS[c.pad % 8], ...(c.name ? { label: c.name.slice(0, 24) } : {}) }; }
      if (hot.some((h) => h !== null)) { t.hot = hot; t.hotMeta = meta; this.host.cuesFound(t); }
    }
    t.tagsV = TAGS_VERSION;
    this.remember(t);
    this.applyRekordbox(t);
  }

  // ---------- kept on this device ----------

  /** The library entry for a track of yours, kept between visits (app/library/store.ts). */
  remember(t: Track): void {
    if (!t.key || isCrate(t)) return;
    const rec: SavedTrack = {
      id: t.id, key: t.key, name: t.name, source: t.source, path: t.path, size: t.size, title: t.title, artist: t.artist, album: t.album,
      cover: t.cover, tagBpm: t.tagBpm, tagKey: t.tagKey, tagDur: t.tagDur, ref: t.ref, kept: t.kept, cue: t.cue, hot: t.hot, hotMeta: t.hotMeta, marks: t.marks, rating: t.rating, color: t.color, tagsV: t.tagsV, added: t.added ?? Date.now(),
    };
    void saveTrack(rec);
    t.updated = Date.now();
    this.host.saved();
  }

  /** Copy each new track's audio into this browser's storage, one at a time, so a refresh finds it again. */
  async fillKeeping(): Promise<void> {
    if (this.keeping) return;
    this.keeping = true;
    try {
      for (;;) {
        const t = this.tracks.find((x) => x.read && !x.kept && !isCrate(x) && !x.keepFailed);
        if (!t) break;
        try {
          const blob = await t.read!();
          if (await keep(t.id, blob)) {
            t.kept = true;
            t.read = async () => (await kept(t.id)) ?? blob;
            this.remember(t);
          } else t.keepFailed = true;
        } catch {
          t.keepFailed = true;
        }
      }
    } finally {
      this.keeping = false;
    }
  }

  /** Remove one of your tracks from amp (not from where it came from). */
  removeYours(t: Track): void {
    if (this.host.onDeck(t)) return;
    if (t.key) this.removed[t.key] = Date.now();
    this.host.saved();
    this.drop(t);
    this.changed();
  }

  /** Take a track off the list and out of this device's storage. */
  drop(t: Track): void {
    const i = this.tracks.indexOf(t);
    if (i >= 0) this.tracks.splice(i, 1);
    if (!isCrate(t)) { void dropTrack(t.id); void forgetKept(t.id); }
  }

  // ---------- folders ----------

  async openFolder(h: FileSystemDirectoryHandle): Promise<void> {
    const i = this.reopen.findIndex((f) => f.name === h.name);
    if (i >= 0) this.reopen.splice(i, 1);
    this.host.note(`reading ${h.name}…`);
    try {
      this.addFound(await scanFolder(h, h.name), "folder");
    } catch { /* the folder went away */ }
    this.host.note("");
    this.changed();
  }

  /** A folder picked now: remembered for next time and read. */
  async addFolder(h: FileSystemDirectoryHandle): Promise<void> {
    void saveFolder(h);
    await this.openFolder(h);
  }

  /** At start: open remembered folders that still have permission, list the others with OPEN. */
  async restoreFolders(): Promise<void> {
    if (!canRememberFolders()) return;
    for (const f of await savedFolders()) {
      if (await folderAllowed(f.handle, false)) await this.openFolder(f.handle);
      else if (!this.reopen.some((x) => x.name === f.name)) this.reopen.push(f);
    }
    this.changed();
  }

  /** OPEN on a folder from last time (asks the browser's permission: call from a click). */
  async reopenFolder(name: string): Promise<void> {
    const f = this.reopen.find((x) => x.name === name);
    if (f && (await folderAllowed(f.handle, true))) await this.openFolder(f.handle);
  }

  forgetFolder(name: string): void {
    const i = this.reopen.findIndex((x) => x.name === name);
    if (i < 0) return;
    void forgetFolder(this.reopen[i].name);
    this.reopen.splice(i, 1);
    this.changed();
  }

  // ---------- rekordbox: cues and grids from its collection XML ----------

  async importRekordbox(file: File): Promise<void> {
    try {
      const found = parseRekordbox(await file.text());
      this.rekordbox = new Map([...this.rekordbox, ...found]);
      try { localStorage.setItem("amp.rekordbox", JSON.stringify([...this.rekordbox])); } catch { /* too big to keep: this session only */ }
      let matched = 0;
      for (const t of this.tracks) if (this.applyRekordbox(t)) matched++;
      const n = new Set(found.values()).size;
      this.host.note(`rekordbox: ${n} tracks with cues or grids. ${matched} of them are here now; the rest get theirs when you add them.`);
      this.changed();
    } catch (e) {
      this.host.note((e as Error).message);
    }
  }

  /**
   * Put rekordbox's cues and grid on a track: hot cues and CUE unless you've set
   * your own here, and the grid unless you fixed it here by hand. True if it matched.
   */
  applyRekordbox(t: Track): boolean {
    if (isCrate(t) || !this.rekordbox.size) return false;
    const r = this.rekordbox.get(rbKey(t.name, t.size)) ?? this.rekordbox.get(rbKey(t.name));
    if (!r) return false;
    let changed = false;
    if (r.hot.some((h) => h !== null) && !hasHotCues(t)) { t.hot = [...r.hot]; changed = true; }
    if (r.cue !== undefined && !t.cue) { t.cue = r.cue; changed = true; }
    if (r.key && !t.tagKey) { t.tagKey = r.key; changed = true; }
    const g = t.analysis?.grid;
    if (r.bpm && r.first !== undefined && t.analysis && (!g?.edited || (g as FittedGrid & { from?: string }).from === "rekordbox") && !(g && g.bpm === r.bpm && Math.abs(g.first - r.first) < 1e-4)) {
      const period = 60 / r.bpm;
      const shift = Math.floor(r.first / period);
      const first = r.first - shift * period; // the earliest beat
      // The beat rekordbox named is now beat number `shift`; it sits at barBeat in its bar.
      const downbeat = (((shift - (r.barBeat ?? 0)) % 4) + 4) % 4;
      const grid = { ...(g ?? { fit: 1, confidence: 5 }), bpm: r.bpm, first, downbeat, unsure: false, edited: true, from: "rekordbox", original: g ? { bpm: g.bpm, first: g.first, downbeat: g.downbeat } : undefined } as unknown as FittedGrid;
      t.analysis = { ...t.analysis, grid };
      if (t.key) void putAnalysis(t.key, t.analysis);
      this.host.gridFound(t);
      changed = true;
    }
    if (changed) {
      this.host.cuesFound(t);
      this.remember(t);
    }
    return true;
  }

  // ---------- the list ----------

  /** A header click: sort by it, then the other way round, then back to folder order. */
  sortOn(by: SortKey): void {
    const s = this.sort;
    this.sort = s.by !== by ? { by, dir: 1 } : s.dir === 1 ? { by, dir: -1 } : { by: "", dir: 1 };
    try { localStorage.setItem("amp.sort", JSON.stringify(this.sort)); } catch { /* private mode */ }
  }

  /** The search (app/library/query.ts): words, and fields such as bpm:120-128 key:~8A rating:>=4. */
  matches(t: Track): boolean {
    const q = this.query.trim();
    if (!q) return true;
    if (this.parsed.q !== q) this.parsed = { q, test: parseQuery(q) };
    const { title, artist } = label(t);
    return this.parsed.test({
      title, artist, album: t.album ?? "", path: t.path ?? "",
      text: `${t.name} ${title} ${artist} ${t.album ?? ""} ${t.path ?? ""}`.toLowerCase(),
      bpm: rowBpm(t), key: rowKey(t), time: durationOf(t), rating: t.rating ?? 0, color: t.color ?? "",
    });
  }

  /** Stars, 0–5 (the same again clears it, as rekordbox does). */
  setRating(t: Track, n: number): void {
    t.rating = t.rating === n ? 0 : Math.max(0, Math.min(5, Math.round(n)));
    this.remember(t);
    this.changed();
  }

  /** A colour from TRACK_COLORS, or "" for none. */
  setColor(t: Track, hex: string): void {
    t.color = TRACK_COLORS.some((c) => c.hex === hex) ? hex : undefined;
    this.remember(t);
    this.changed();
  }

  /** Your tracks in a playlist, in its order (tracks not on this device are left out). */
  inList(keys: string[]): Track[] {
    const byKey = new Map(this.tracks.filter((t) => t.key && !isCrate(t)).map((t) => [t.key!, t]));
    return keys.map((k) => byKey.get(k)).filter((t): t is Track => !!t && this.matches(t));
  }

  byKey(key: string | undefined): Track | undefined {
    return key ? this.tracks.find((t) => t.key === key && !isCrate(t)) : undefined;
  }

  /** Your tracks as the list shows them: by the chosen column, else by folder. */
  sortedYours(): Track[] {
    const byFolder = (a: Track, b: Track) => naturally.compare(a.path ?? "", b.path ?? "") || naturally.compare(a.artist || a.name, b.artist || b.name) || naturally.compare(a.name, b.name);
    return this.tracks.filter((t) => !isCrate(t) && this.matches(t)).sort((a, b) => this.compare(a, b) || byFolder(a, b));
  }

  /** The tracks your partner played in the room. */
  sortedRoom(): Track[] {
    return this.tracks.filter((t) => isCrate(t) && !t.mine && this.matches(t)).sort((a, b) => this.compare(a, b));
  }

  /** The chosen column's order, for a playlist sorted by a column. */
  compareFor(a: Track, b: Track): number { return this.compare(a, b); }

  private compare(a: Track, b: Track): number {
    const { by, dir } = this.sort;
    if (!by) return 0;
    if (by === "artist" || by === "album") {
      // By artist: then album, then title. By album: then artist, then title. Blank ones last.
      const first = (t: Track) => (by === "artist" ? label(t).artist : t.album ?? "").toLowerCase();
      const second = (t: Track) => (by === "artist" ? t.album ?? "" : label(t).artist).toLowerCase();
      const x = first(a), y = first(b);
      if (!x && y) return 1;
      if (x && !y) return -1;
      return (naturally.compare(x, y) || naturally.compare(second(a), second(b)) || naturally.compare(label(a).title, label(b).title)) * dir;
    }
    const v = (t: Track): string | number => by === "title" ? label(t).title.toLowerCase() : by === "bpm" ? rowBpm(t) : by === "key" ? keyRank(rowKey(t)) : by === "rating" ? t.rating ?? 0 : durationOf(t);
    const x = v(a), y = v(b);
    // Tracks without the value (not analysed yet) always go last.
    if (!x && y) return 1;
    if (x && !y) return -1;
    const c = typeof x === "string" ? naturally.compare(x, y as string) : (x as number) - (y as number);
    return c * dir;
  }

  /** A note on a track for a few seconds (it can't be loaded while the note shows). */
  flash(t: Track, note: string, ms = 5000): void {
    t.status = note;
    this.changed();
    setTimeout(() => { if (t.status === note) { t.status = ""; this.changed(); } }, ms);
  }
}

export const hasHotCues = (t: Track) => (t.hot ?? []).some((h) => h !== null && h !== undefined);

function loadSort(): Sort {
  try { const v = JSON.parse(localStorage.getItem("amp.sort") ?? ""); if (v && "by" in v) return v; } catch { /* none yet */ }
  return { by: "", dir: 1 };
}

function loadRekordbox(): Map<string, RbTrack> {
  try { return new Map(JSON.parse(localStorage.getItem("amp.rekordbox") ?? "[]") as [string, RbTrack][]); } catch { return new Map(); }
}
