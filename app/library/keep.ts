/**
 * Your tracks' audio, kept on this device in the browser's own private storage
 * (the origin private file system: Chrome, Edge, Firefox, Safari), so a refresh
 * or the next visit finds them again. Nothing here leaves the device. When the
 * browser runs out of room for amp, tracks just aren't kept.
 */
let dir: Promise<FileSystemDirectoryHandle | null> | null = null;

function tracksDir(): Promise<FileSystemDirectoryHandle | null> {
  dir ??= (async () => {
    try {
      const root = await navigator.storage.getDirectory();
      // Ask the browser not to clear amp's storage when space runs low (it may say no).
      void navigator.storage.persist?.().catch(() => false);
      return await root.getDirectoryHandle("tracks", { create: true });
    } catch {
      return null;
    }
  })();
  return dir;
}

const fileName = (id: string) => id.replace(/[^a-zA-Z0-9_-]/g, "_");

/** Keep a track's bytes. False when the browser has no room or no storage. */
export async function keep(id: string, data: Blob): Promise<boolean> {
  const d = await tracksDir();
  if (!d) return false;
  try {
    const h = await d.getFileHandle(fileName(id), { create: true });
    const w = await (h as unknown as { createWritable(): Promise<FileSystemWritableFileStream> }).createWritable();
    await w.write(data);
    await w.close();
    return true;
  } catch {
    try { await d.removeEntry(fileName(id)); } catch { /* nothing written */ }
    return false;
  }
}

/** A kept track's bytes, or null. */
export async function kept(id: string): Promise<File | null> {
  const d = await tracksDir();
  if (!d) return null;
  try {
    return await (await d.getFileHandle(fileName(id))).getFile();
  } catch {
    return null;
  }
}

export async function forget(id: string): Promise<void> {
  const d = await tracksDir();
  try { await d?.removeEntry(fileName(id)); } catch { /* not kept */ }
}
