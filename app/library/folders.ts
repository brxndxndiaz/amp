/**
 * Tracks from a folder on this device, like a USB stick in a CDJ.
 * - Where the browser has a folder picker it can remember (Chrome and Edge on a
 *   computer), amp keeps the folder and opens it again next visit with one tap.
 * - Everywhere else (Firefox, Safari, iPhone from iOS 18.4, Android) a folder
 *   input lists the folder's files for this visit.
 * Files are only listed here; each is read when it's analysed or loaded.
 */
export const AUDIO_EXT = /\.(mp3|m4a|aac|mp4|wav|wave|aif|aiff|flac|ogg|oga|opus|webm)$/i;

export interface FoundFile {
  name: string;
  /** Sub-folder inside the picked folder, "" at its top. */
  path: string;
  size: number;
  modified: number;
  read: () => Promise<File>;
}

type DirPicker = (o?: { id?: string; mode?: "read" }) => Promise<FileSystemDirectoryHandle>;
const picker = (): DirPicker | undefined => (window as unknown as { showDirectoryPicker?: DirPicker }).showDirectoryPicker;

/** Can this browser remember a folder between visits? */
export function canRememberFolders(): boolean {
  return typeof picker() === "function";
}

/** Can this browser pick a folder at all? */
export function canPickFolders(): boolean {
  return canRememberFolders() || "webkitdirectory" in HTMLInputElement.prototype;
}

/** Opens the system folder picker (Chrome/Edge). Resolves null when closed. */
export async function pickFolder(): Promise<FileSystemDirectoryHandle | null> {
  try {
    return await picker()!({ id: "amp-tracks", mode: "read" });
  } catch {
    return null;
  }
}

/** Read permission for a remembered folder; asking needs a tap. */
export async function folderAllowed(h: FileSystemDirectoryHandle, ask: boolean): Promise<boolean> {
  const p = h as unknown as { queryPermission(o: object): Promise<PermissionState>; requestPermission(o: object): Promise<PermissionState> };
  try {
    if ((await p.queryPermission({ mode: "read" })) === "granted") return true;
    return ask && (await p.requestPermission({ mode: "read" })) === "granted";
  } catch {
    return false;
  }
}

/** Every audio file in a folder and its sub-folders. */
export async function scanFolder(h: FileSystemDirectoryHandle, path = "", out: FoundFile[] = []): Promise<FoundFile[]> {
  const entries = (h as unknown as { values(): AsyncIterable<FileSystemHandle> }).values();
  for await (const e of entries) {
    if (e.name.startsWith(".")) continue;
    if (e.kind === "directory") await scanFolder(e as FileSystemDirectoryHandle, path ? `${path}/${e.name}` : e.name, out);
    else if (AUDIO_EXT.test(e.name)) {
      const fh = e as FileSystemFileHandle;
      try {
        const f = await fh.getFile();
        out.push({ name: f.name, path, size: f.size, modified: f.lastModified, read: () => fh.getFile() });
      } catch { /* unreadable: skip */ }
    }
  }
  return out;
}

/** Files from a file input (one or more files, or a whole folder with webkitdirectory). */
export function fromInput(files: FileList): FoundFile[] {
  const out: FoundFile[] = [];
  for (const f of Array.from(files)) {
    if (!AUDIO_EXT.test(f.name) && !f.type.startsWith("audio/")) continue;
    if (f.name.startsWith(".")) continue;
    const rel = (f as File & { webkitRelativePath?: string }).webkitRelativePath ?? "";
    const parts = rel.split("/").slice(0, -1);
    out.push({ name: f.name, path: parts.join("/"), size: f.size, modified: f.lastModified, read: () => Promise.resolve(f) });
  }
  return out;
}

/** Natural order: "track 2" before "track 10". */
export const naturally = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });
