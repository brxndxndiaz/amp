/**
 * Pick tracks from Dropbox with the Dropbox Chooser. Only the app key is
 * needed, and it is public by design (it sits in every visitor's page). The
 * app secret is never used by amp and must not be put in this code.
 *
 * The Chooser only opens on domains listed in the Dropbox App Console
 * (Chooser / Saver domains), so the button shows only there.
 */
export const DROPBOX_APP_KEY = "bxlq54r2gksy0vh";
const ALLOWED_HOSTS = ["amp.brndndiaz.dev", "localhost"];
const AUDIO = [".mp3", ".m4a", ".aac", ".wav", ".aif", ".aiff", ".flac", ".ogg"];
export const MAX_BYTES = 20 * 1024 * 1024;

interface ChooserFile { name: string; link: string; bytes: number }
interface DropboxGlobal {
  choose(options: {
    success: (files: ChooserFile[]) => void;
    cancel?: () => void;
    linkType: "direct" | "preview";
    multiselect: boolean;
    extensions: string[];
    sizeLimit?: number;
  }): void;
}

export function dropboxAvailable(): boolean {
  return ALLOWED_HOSTS.includes(location.hostname);
}

let loading: Promise<DropboxGlobal> | null = null;

/** Load Dropbox's script ahead of time: the Chooser window must open straight from the tap. */
export function preloadDropbox(): Promise<DropboxGlobal> {
  const w = window as unknown as { Dropbox?: DropboxGlobal };
  if (w.Dropbox) return Promise.resolve(w.Dropbox);
  if (!loading) {
    loading = new Promise((resolve, reject) => {
      const s = document.createElement("script");
      s.src = "https://www.dropbox.com/static/api/2/dropins.js";
      s.id = "dropboxjs";
      s.dataset.appKey = DROPBOX_APP_KEY;
      s.onload = () => (w.Dropbox ? resolve(w.Dropbox) : reject(new Error("Dropbox didn't load")));
      s.onerror = () => { loading = null; reject(new Error("Dropbox didn't load")); };
      document.head.appendChild(s);
    });
  }
  return loading;
}

/**
 * Opens the Chooser and hands each picked file to `onFile` as it downloads.
 * Direct links are temporary, so each file is fetched right away; Dropbox
 * serves them with CORS, so the phone reads them without any server of ours.
 */
export function chooseFromDropbox(onPicked: (name: string, data: Promise<ArrayBuffer>) => void): void {
  const w = window as unknown as { Dropbox?: DropboxGlobal };
  if (!w.Dropbox) return;
  w.Dropbox.choose({
    linkType: "direct",
    multiselect: true,
    extensions: AUDIO,
    sizeLimit: MAX_BYTES,
    success: (files) => {
      for (const f of files) {
        onPicked(f.name, fetch(f.link).then((r) => {
          if (!r.ok) throw new Error(`Dropbox answered ${r.status}`);
          return r.arrayBuffer();
        }));
      }
    },
  });
}
