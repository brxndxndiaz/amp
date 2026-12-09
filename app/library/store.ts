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

let opening: Promise<IDBDatabase | null> | null = null;
function db(): Promise<IDBDatabase | null> {
  opening ??= new Promise((resolve) => {
    try {
      const req = indexedDB.open(DB, 1);
      req.onupgradeneeded = () => {
        req.result.createObjectStore(ANALYSES);
        req.result.createObjectStore(FOLDERS);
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
