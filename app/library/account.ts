/**
 * Your amp account (worker: account.ts): sign in with Google and your library
 * (details, tags, covers, cue points, where each track came from) and each
 * track's analysis follow you to every device. The audio stays where it is: on
 * the device it was added on, or in your Google Drive.
 */
import type { AnalysisResult } from "../analysis/types";
import type { SavedTrack } from "./store";
import type { CollectionDoc } from "./collection.svelte";

export interface Account { signedIn: boolean; name?: string; picture?: string }

/** What the account keeps: your tracks, and which ones you removed (so they go everywhere). */
export interface LibraryDoc { rev: number; tracks: (SavedTrack & { updated?: number })[]; removed?: Record<string, number>; collection?: CollectionDoc }

const send = (path: string, method: string, body?: string) =>
  fetch(path, { method, headers: { "x-amp": "1", ...(body ? { "content-type": "application/json" } : {}) }, body, credentials: "same-origin" });

export async function whoAmI(): Promise<Account> {
  try {
    const r = await fetch("/account", { credentials: "same-origin", cache: "no-store" });
    return r.ok ? ((await r.json()) as Account) : { signedIn: false };
  } catch {
    return { signedIn: false };
  }
}

export async function signIn(credential: string | { accessToken: string }): Promise<Account> {
  const r = await send("/account/signin", "POST", JSON.stringify(typeof credential === "string" ? { credential } : credential));
  if (!r.ok) throw new Error("Google sign-in didn't go through");
  return (await r.json()) as Account;
}

export async function signOut(): Promise<void> {
  await send("/account/signout", "POST");
}

export async function deleteAccount(): Promise<void> {
  const r = await send("/account", "DELETE");
  if (!r.ok) throw new Error("couldn't delete the account");
}

export async function pullLibrary(): Promise<LibraryDoc | null> {
  try {
    const r = await fetch("/account/library", { credentials: "same-origin", cache: "no-store" });
    return r.ok ? ((await r.json()) as LibraryDoc) : null;
  } catch {
    return null;
  }
}

export async function pushLibrary(doc: LibraryDoc): Promise<boolean> {
  try {
    return (await send("/account/library", "PUT", JSON.stringify(doc))).ok;
  } catch {
    return false;
  }
}

/** The account's name for a track's analysis: a hash of its file key. */
async function analysisName(fileKey: string): Promise<string> {
  const h = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(fileKey)));
  return btoa(String.fromCharCode(...h.slice(0, 24))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export async function pushAnalysis(fileKey: string, a: AnalysisResult): Promise<void> {
  const { debug: _drop, ...keep } = a;
  // Typed arrays go as plain arrays.
  const body = JSON.stringify(keep, (_k, v) => (ArrayBuffer.isView(v) ? { __f32: Array.from(v as Float32Array) } : v));
  try { await send(`/account/analysis/${await analysisName(fileKey)}`, "PUT", body); } catch { /* next time */ }
}

export async function pullAnalysis(fileKey: string): Promise<AnalysisResult | null> {
  try {
    const r = await fetch(`/account/analysis/${await analysisName(fileKey)}`, { credentials: "same-origin" });
    if (!r.ok) return null;
    return JSON.parse(await r.text(), (_k, v) => (v && typeof v === "object" && Array.isArray(v.__f32) ? Float32Array.from(v.__f32) : v)) as AnalysisResult;
  } catch {
    return null;
  }
}

// ---------- Sign in with Google ----------
const CLIENT_ID = "42001868288-sjls339pv6i6skv47k3mbonqh57cqpch.apps.googleusercontent.com";
type TokenClient = { requestAccessToken(o?: object): void };
type Gsi = { accounts: { oauth2: { initTokenClient(o: object): TokenClient } } };

function gsi(): Promise<Gsi | null> {
  const w = window as unknown as { google?: Gsi };
  if (w.google?.accounts?.oauth2) return Promise.resolve(w.google);
  return new Promise((resolve) => {
    let s = document.querySelector<HTMLScriptElement>('script[src^="https://accounts.google.com/gsi/client"]');
    if (!s) {
      s = document.createElement("script");
      s.src = "https://accounts.google.com/gsi/client";
      s.async = true;
      document.head.appendChild(s);
    }
    const done = () => resolve(w.google?.accounts?.oauth2 ? w.google : null);
    s.addEventListener("load", done, { once: true });
    s.addEventListener("error", () => resolve(null), { once: true });
    setTimeout(done, 8000);
  });
}

let client: TokenClient | null = null;
let waiting: ((token: string | null) => void) | null = null;

/** Load Google's sign-in ahead, so a tap can open its window at once. */
export async function prepareGoogle(): Promise<boolean> {
  if (client) return true;
  const g = await gsi();
  if (!g) return false;
  client = g.accounts.oauth2.initTokenClient({
    client_id: CLIENT_ID,
    scope: "openid profile",
    callback: (r: { access_token?: string; error?: string }) => { waiting?.(r.access_token ?? null); waiting = null; },
    error_callback: () => { waiting?.(null); waiting = null; },
  });
  return true;
}

/** Inside the tap: Google's sign-in window. Resolves with a token, or null if closed. */
export function googleSignIn(): Promise<string | null> {
  if (!client) return Promise.resolve(null);
  return new Promise((resolve) => {
    waiting = resolve;
    client!.requestAccessToken({ prompt: "" });
  });
}
