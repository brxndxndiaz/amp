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
export const MAX_BYTES = 20 * 1024 * 1024;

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
export function chooseFromDrive(onPicked: (name: string, data: Promise<ArrayBuffer>) => void): void {
  if (!tokenClient) return;
  const open = (accessToken: string) => {
    const g = w.google.picker;
    const view = new g.DocsView(g.ViewId.DOCS).setMimeTypes(AUDIO_TYPES.join(",")).setIncludeFolders(true);
    const picker = new g.PickerBuilder()
      .addView(view)
      .enableFeature(g.Feature.MULTISELECT_ENABLED)
      .setOAuthToken(accessToken)
      .setDeveloperKey(GOOGLE.apiKey)
      .setAppId(GOOGLE.appId)
      .setTitle("pick tracks for amp")
      .setCallback((data: G) => {
        if (data[g.Response.ACTION] !== g.Action.PICKED) return;
        for (const doc of data[g.Response.DOCUMENTS]) {
          const id = doc[g.Document.ID], name = doc[g.Document.NAME] as string;
          const bytes = Number(doc[g.Document.SIZE_BYTES] ?? 0);
          onPicked(name, bytes > MAX_BYTES
            ? Promise.reject(new Error("Google Drive: file over 20 MB"))
            : fetch(`https://www.googleapis.com/drive/v3/files/${encodeURIComponent(id)}?alt=media`, { headers: { Authorization: `Bearer ${accessToken}` } })
                .then((r) => { if (!r.ok) throw new Error(`Google Drive answered ${r.status}`); return r.arrayBuffer(); }));
        }
      })
      .build();
    picker.setVisible(true);
  };
  if (token && token.expires > Date.now()) {
    open(token.value);
  } else {
    pending = open;
    // Must run inside the tap: it opens Google's sign-in window.
    tokenClient.requestAccessToken({ prompt: token ? "" : "consent" });
  }
}
