import type { PickedFile } from "./dropbox";
/**
 * Pick tracks from Google Drive with the Google Picker. Sign-in asks only for
 * the drive.file scope: amp sees the files the DJ picks, nothing else in their
 * Drive. Picked files download from Google straight to the phone.
 *
 * All three values below are public by design (they sit in every visitor's
 * page). The API key is locked to amp's domain in Google Cloud. There is no
 * client secret: a browser app uses the token flow, which has none.
 */
export const GOOGLE = {
  clientId: "42001868288-sjls339pv6i6skv47k3mbonqh57cqpch.apps.googleusercontent.com", // OAuth client ID, type "Web application"
  apiKey: "AIzaSyCwW5IGoLQCHkRNjbp1f4027CDHyiqvu2s", // API key, restricted to the Google Picker API and amp's domain
  appId: "42001868288", // the Cloud project NUMBER (not the project ID)
};
const ALLOWED_HOSTS = ["amp.brndndiaz.dev", "localhost"];
const SCOPE = "https://www.googleapis.com/auth/drive.file";
const AUDIO_TYPES = ["audio/mpeg", "audio/mp3", "audio/mp4", "audio/x-m4a", "audio/aac", "audio/wav", "audio/x-wav", "audio/aiff", "audio/x-aiff", "audio/flac", "audio/x-flac", "audio/ogg"];
export const MAX_BYTES = 200 * 1024 * 1024;

/* eslint-disable @typescript-eslint/no-explicit-any */
type G = any;
const w = window as unknown as { gapi?: G; google?: G };

export function driveAvailable(): boolean {
  return Boolean(GOOGLE.clientId && GOOGLE.apiKey && GOOGLE.appId) && ALLOWED_HOSTS.includes(location.hostname);
}

function script(src: string): Promise<void> {
  return new Promise((resolve, reject) => {
    if (document.querySelector(`script[src="${src}"]`)) return resolve();
    const s = document.createElement("script");
    s.src = src;
    s.async = true;
    s.onload = () => resolve();
    s.onerror = () => reject(new Error("Google Drive didn't load"));
    document.head.appendChild(s);
  });
}

let ready: Promise<void> | null = null;
let tokenClient: G = null;
let token: { value: string; expires: number } | null = null;
let pending: ((t: string) => void) | null = null;

/** Load Google's scripts ahead of time, so the sign-in window opens straight from the tap. */
export function preloadDrive(): Promise<void> {
  if (!ready) {
    ready = Promise.all([script("https://apis.google.com/js/api.js"), script("https://accounts.google.com/gsi/client")])
      .then(() => new Promise<void>((resolve) => w.gapi.load("picker", { callback: () => resolve() })))
      .then(() => {
        tokenClient = w.google.accounts.oauth2.initTokenClient({
          client_id: GOOGLE.clientId,
          scope: SCOPE,
          callback: (r: G) => {
            if (r.error || !r.access_token) return;
            token = { value: r.access_token, expires: Date.now() + (Number(r.expires_in) - 60) * 1000 };
            pending?.(token.value);
            pending = null;
          },
        });
      })
      .catch((e) => { ready = null; throw e; });
  }
  return ready;
}

/**
 * Opens Google sign-in if needed, then the Picker. Each picked file is handed
 * to `onPicked` with its download already started.
 */
/** A Drive file (or a byte range of it) with the current sign-in; asks Google again when the sign-in ran out. */
export async function driveFetch(id: string, range?: [number, number]): Promise<ArrayBuffer> {
  const value = token && token.expires > Date.now() ? token.value : null;
  if (!value) throw new Error("Google Drive: sign in again");
  const r = await fetch(`https://www.googleapis.com/drive/v3/files/${encodeURIComponent(id)}?alt=media`, {
    headers: { Authorization: `Bearer ${value}`, ...(range ? { Range: `bytes=${range[0]}-${range[1] - 1}` } : {}) },
  });
  if (!r.ok) throw new Error(`Google Drive answered ${r.status}`);
  return r.arrayBuffer();
}

export function chooseFromDrive(onPicked: (f: PickedFile) => void): void {
  if (!tokenClient) return;
  const FOLDER = "application/vnd.google-apps.folder";
  /**
   * Google only lets amp read the files a person picks (the drive.file permission;
   * reading whole folders is a "restricted" permission that needs a paid security
   * audit). So picking a folder opens the Picker inside it, where Cmd/Ctrl+A takes
   * every track in one go.
   */
  const show = (accessToken: string, inside?: { id: string; name: string }) => {
    const g = w.google.picker;
    const view = new g.DocsView(g.ViewId.DOCS)
      .setMimeTypes(AUDIO_TYPES.join(","))
      .setIncludeFolders(true)
      .setSelectFolderEnabled(!inside)
      .setMode(g.DocsViewMode.LIST);
    if (inside) view.setParent(inside.id);
    const picker = new g.PickerBuilder()
      .addView(view)
      .enableFeature(g.Feature.MULTISELECT_ENABLED)
      .setOAuthToken(accessToken)
      .setDeveloperKey(GOOGLE.apiKey)
      .setAppId(GOOGLE.appId)
      .setTitle(inside ? `${inside.name}: ${mac ? "⌘A" : "Ctrl+A"} selects every track, then Select` : "pick tracks, or a folder of tracks")
      .setCallback((data: G) => {
        if (data[g.Response.ACTION] !== g.Action.PICKED) return;
        const docs = data[g.Response.DOCUMENTS] as G[];
        const folder = docs.find((d) => d[g.Document.MIME_TYPE] === FOLDER || d.type === "folder");
        for (const doc of docs) {
          if (doc === folder || doc[g.Document.MIME_TYPE] === FOLDER || doc.type === "folder") continue;
          const id = String(doc[g.Document.ID]), name = doc[g.Document.NAME] as string;
          const bytes = Number(doc[g.Document.SIZE_BYTES] ?? 0);
          if (bytes > MAX_BYTES) continue;
          onPicked({ name, size: bytes, ref: `drive:${id}`, fetch: (range) => driveFetch(id, range) });
        }
        if (folder) setTimeout(() => show(accessToken, { id: folder[g.Document.ID], name: String(folder[g.Document.NAME]) }), 0);
      })
      .build();
    picker.setVisible(true);
  };
  const mac = /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);
  const open = (accessToken: string) => show(accessToken);
  if (token && token.expires > Date.now()) {
    open(token.value);
  } else {
    pending = open;
    // Must run inside the tap: it opens Google's sign-in window.
    tokenClient.requestAccessToken({ prompt: token ? "" : "consent" });
  }
}
