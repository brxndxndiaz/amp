/**
 * What amp keeps on this device between visits, in IndexedDB:
 * - analyses (BPM, beat grid, key, waveform), keyed by file name + size + date,
 *   so a folder of tracks is analysed once, like rekordbox's collection;
 * - folders opened with the folder picker (where the browser lets a site
 *   remember one), so the next visit can open them again with one tap.
 * Nothing here leaves the device. Every call fails soft: no storage, no memory.
 */
import type { AnalysisResult } from "../analysis/types";

const DB = "amp";
const ANALYSES = "analyses";
const FOLDERS = "folders";
const LIBRARY = "library";
const SESSION = "session";

let opening: Promise<IDBDatabase | null> | null = null;
function db(): Promise<IDBDatabase | null> {
  opening ??= new Promise((resolve) => {
    try {
      const req = indexedDB.open(DB, 2);
      req.onupgradeneeded = () => {
        const names = req.result.objectStoreNames;
        for (const n of [ANALYSES, FOLDERS, LIBRARY, SESSION]) if (!names.contains(n)) req.result.createObjectStore(n);
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
      req.onblocked = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
  return opening;
}

function run<T>(store: string, mode: IDBTransactionMode, f: (s: IDBObjectStore) => IDBRequest<T>): Promise<T | null> {
  return db().then((d) => new Promise<T | null>((resolve) => {
    if (!d) return resolve(null);
    try {
      const req = f(d.transaction(store, mode).objectStore(store));
      req.onsuccess = () => resolve(req.result ?? null);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  }));
}

/** The cache key for a file: the same file found again gets the same key. */
export function fileKey(name: string, size: number, modified: number): string {
  return `${name}|${size}|${modified}`;
}

export function getAnalysis(key: string): Promise<AnalysisResult | null> {
  return run<AnalysisResult>(ANALYSES, "readonly", (s) => s.get(key));
}

export function putAnalysis(key: string, a: AnalysisResult): Promise<unknown> {
  const { debug: _drop, ...keep } = a;
  return run(ANALYSES, "readwrite", (s) => s.put(keep, key));
}

export interface SavedFolder { name: string; handle: FileSystemDirectoryHandle }

export function saveFolder(handle: FileSystemDirectoryHandle): Promise<unknown> {
  return run(FOLDERS, "readwrite", (s) => s.put({ name: handle.name, handle }, handle.name));
}

export function forgetFolder(name: string): Promise<unknown> {
  return run(FOLDERS, "readwrite", (s) => s.delete(name));
}

export function savedFolders(): Promise<SavedFolder[]> {
  return run<SavedFolder[]>(FOLDERS, "readonly", (s) => s.getAll() as IDBRequest<SavedFolder[]>).then((x) => x ?? []);
}

// ---------- your library and where you left off ----------
/** One of your tracks as kept on this device (the audio itself is in app/library/keep.ts). */
export interface SavedTrack {
  id: string;
  key: string;
  name: string;
  source: string;
  path?: string;
  size?: number;
  title?: string;
  artist?: string;
  album?: string;
  cover?: string;
  tagBpm?: number;
  tagKey?: string;
  tagDur?: number;
  /** Where it came from, to find it again: "file", "folder:<name>", "drive:<id>", "dropbox:<link>". */
  ref?: string;
  /** Its audio is kept on this device. */
  kept?: boolean;
  /** Cue and hot cues, as a CDJ keeps them for a track. */
  cue?: number;
  hot?: (number | null)[];
  hotMeta?: (import("../deck/engine").HotMeta | null)[];
  marks?: import("../analysis/marks").Marks;
  /** Your rating (0–5 stars) and colour (app/library/query.ts TRACK_COLORS). */
  rating?: number;
  color?: string;
  /** TAGS_VERSION the file's tags were read with. */
  tagsV?: number;
  added: number;
}

export function saveTrack(t: SavedTrack): Promise<unknown> {
  return run(LIBRARY, "readwrite", (s) => s.put(t, t.id));
}

export function dropTrack(id: string): Promise<unknown> {
  return run(LIBRARY, "readwrite", (s) => s.delete(id));
}

export function savedTracks(): Promise<SavedTrack[]> {
  return run<SavedTrack[]>(LIBRARY, "readonly", (s) => s.getAll() as IDBRequest<SavedTrack[]>).then((x) => x ?? []);
}

export function saveSession(state: unknown): Promise<unknown> {
  return run(SESSION, "readwrite", (s) => s.put(state, "solo"));
}

export function savedSession<T>(): Promise<T | null> {
  return run<T>(SESSION, "readonly", (s) => s.get("solo") as IDBRequest<T>);
}

/** Anything else amp keeps between visits on this device (playlists, history), by name. */
export function saveKept(name: string, value: unknown): Promise<unknown> {
  return run(SESSION, "readwrite", (s) => s.put(value, name));
}

export function savedKept<T>(name: string): Promise<T | null> {
  return run<T>(SESSION, "readonly", (s) => s.get(name) as IDBRequest<T>);
}
