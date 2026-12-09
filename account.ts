/**
 * amp accounts: sign in with Google, and your library follows you.
 *
 * - Sign-in: the browser gets an ID token from Google (Sign in with Google);
 *   this Worker checks it against Google's keys and the app's client id, then
 *   sets a session cookie (HttpOnly, signed with ACCOUNT_SECRET, 30 days).
 *   Only Google's account id ("sub") is stored; name and picture are kept for
 *   showing who's signed in, and nothing else.
 * - Data, in the R2 bucket amp-accounts, under users/<sub>/: the library
 *   (track details, tags, small cover thumbnails, cue points, where each track
 *   came from) as one JSON document, and each track's analysis. No audio.
 * - DELETE /account erases all of it.
 * Writes need the header x-amp: 1 (a cross-site form can't send it).
 */
export interface AccountEnv {
  ACCOUNTS: R2Bucket;
  ACCOUNT_SECRET?: string;
  ENVIRONMENT?: string;
}

const GOOGLE_CLIENT_ID = "42001868288-sjls339pv6i6skv47k3mbonqh57cqpch.apps.googleusercontent.com";
const COOKIE = "amp_account";
const SESSION_DAYS = 30;
const LIBRARY_MAX = 8 * 1024 * 1024;
const ANALYSIS_MAX = 2 * 1024 * 1024;

const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", "cache-control": "no-store", ...headers } });

const b64u = (b: ArrayBuffer | Uint8Array) => btoa(String.fromCharCode(...new Uint8Array(b))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const fromB64u = (s: string) => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((s.length + 3) % 4)), (c) => c.charCodeAt(0));

// ---------- Google ID tokens ----------
let jwks: { keys: JsonWebKey[]; until: number } | null = null;
async function googleKeys(): Promise<JsonWebKey[]> {
  if (jwks && jwks.until > Date.now()) return jwks.keys;
  const r = await fetch("https://www.googleapis.com/oauth2/v3/certs");
  const body = (await r.json()) as { keys: JsonWebKey[] };
  const age = Number(/max-age=(\d+)/.exec(r.headers.get("cache-control") ?? "")?.[1] ?? 3600);
  jwks = { keys: body.keys, until: Date.now() + age * 1000 };
  return body.keys;
}

interface GoogleClaims { sub: string; aud: string; iss: string; exp: number; name?: string; picture?: string }

/** An access token from amp's own "sign in with Google" button (Google's token client): checked with Google. */
async function verifyAccessToken(token: string): Promise<GoogleClaims | null> {
  const info = await fetch(`https://oauth2.googleapis.com/tokeninfo?access_token=${encodeURIComponent(token)}`);
  if (!info.ok) return null;
  const t = (await info.json()) as { aud?: string; azp?: string; sub?: string; expires_in?: string; scope?: string };
  if ((t.aud ?? t.azp) !== GOOGLE_CLIENT_ID || !(Number(t.expires_in) > 0) || !/^[0-9]{5,40}$/.test(t.sub ?? "")) return null;
  if (!String(t.scope ?? "").split(" ").includes("openid")) return null;
  const u = await fetch("https://openidconnect.googleapis.com/v1/userinfo", { headers: { Authorization: `Bearer ${token}` } });
  const p = u.ok ? ((await u.json()) as { sub?: string; name?: string; picture?: string }) : {};
  if (p.sub && p.sub !== t.sub) return null;
  return { sub: t.sub!, aud: GOOGLE_CLIENT_ID, iss: "accounts.google.com", exp: 0, name: p.name, picture: p.picture };
}

async function verifyGoogle(token: string): Promise<GoogleClaims | null> {
  const [h, p, s] = token.split(".");
  if (!h || !p || !s) return null;
  const header = JSON.parse(new TextDecoder().decode(fromB64u(h))) as { kid?: string; alg?: string };
  if (header.alg !== "RS256") return null;
  const jwk = (await googleKeys()).find((k) => (k as { kid?: string }).kid === header.kid);
  if (!jwk) return null;
  const key = await crypto.subtle.importKey("jwk", jwk, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["verify"]);
  const ok = await crypto.subtle.verify("RSASSA-PKCS1-v1_5", key, fromB64u(s), new TextEncoder().encode(`${h}.${p}`));
  if (!ok) return null;
  const c = JSON.parse(new TextDecoder().decode(fromB64u(p))) as GoogleClaims;
  if (c.aud !== GOOGLE_CLIENT_ID) return null;
  if (c.iss !== "accounts.google.com" && c.iss !== "https://accounts.google.com") return null;
  if (!(c.exp * 1000 > Date.now()) || !/^[0-9]{5,40}$/.test(c.sub)) return null;
  return c;
}

// ---------- the session cookie ----------
async function hmac(secret: string, data: string): Promise<string> {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return b64u(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(data)));
}

async function sessionCookie(env: AccountEnv, sub: string, secure: boolean): Promise<string> {
  const exp = Date.now() + SESSION_DAYS * 86400_000;
  const value = `${sub}.${exp}.${await hmac(env.ACCOUNT_SECRET!, `${sub}.${exp}`)}`;
  return `${COOKIE}=${value}; Path=/account; HttpOnly; SameSite=Lax; Max-Age=${SESSION_DAYS * 86400}${secure ? "; Secure" : ""}`;
}

async function signedIn(request: Request, env: AccountEnv): Promise<string | null> {
  if (!env.ACCOUNT_SECRET) return null;
  const raw = (request.headers.get("cookie") ?? "").split(/;\s*/).find((c) => c.startsWith(`${COOKIE}=`))?.slice(COOKIE.length + 1);
  if (!raw) return null;
  const [sub, exp, sig] = raw.split(".");
  if (!sub || !exp || !sig || !(Number(exp) > Date.now())) return null;
  const want = await hmac(env.ACCOUNT_SECRET, `${sub}.${exp}`);
  if (want.length !== sig.length) return null;
  let diff = 0;
  for (let i = 0; i < want.length; i++) diff |= want.charCodeAt(i) ^ sig.charCodeAt(i);
  return diff === 0 ? sub : null;
}

async function readLimited(request: Request, max: number): Promise<string | null> {
  const len = Number(request.headers.get("content-length") ?? "0");
  if (len > max) return null;
  const text = await request.text();
  return text.length > max ? null : text;
}

const ANALYSIS_KEY = /^[A-Za-z0-9_-]{16,64}$/;

export async function account(request: Request, env: AccountEnv, url: URL): Promise<Response> {
  if (!env.ACCOUNT_SECRET) return json({ error: "accounts_off" }, 503);
  const secure = url.protocol === "https:";
  const path = url.pathname;
  const write = request.method !== "GET" && request.method !== "HEAD";
  if (write && request.headers.get("x-amp") !== "1") return json({ error: "bad_request" }, 400);

  if (path === "/account/signin" && request.method === "POST") {
    const body = (await request.json().catch(() => null)) as { credential?: string; accessToken?: string } | null;
    const credential = String(body?.credential ?? "");
    const accessToken = String(body?.accessToken ?? "");
    let claims: GoogleClaims | null = null;
    // Local development only: tests sign in as "dev:<digits>" (never in production, where ENVIRONMENT is "production").
    if (env.ENVIRONMENT === "development" && /^dev:[0-9]{5,20}$/.test(credential)) claims = { sub: credential.slice(4), aud: "", iss: "", exp: 0, name: "Test DJ" };
    else if (credential) claims = await verifyGoogle(credential).catch(() => null);
    else if (accessToken) claims = await verifyAccessToken(accessToken).catch(() => null);
    if (!claims) return json({ error: "not_signed_in" }, 401);
    const profile = { name: String(claims.name ?? "").slice(0, 80), picture: String(claims.picture ?? "").slice(0, 300) };
    await env.ACCOUNTS.put(`users/${claims.sub}/profile.json`, JSON.stringify(profile));
    return json({ signedIn: true, ...profile }, 200, { "set-cookie": await sessionCookie(env, claims.sub, secure) });
  }

  const sub = await signedIn(request, env);
  if (path === "/account" && request.method === "GET") {
    if (!sub) return json({ signedIn: false });
    const p = await env.ACCOUNTS.get(`users/${sub}/profile.json`);
    return json({ signedIn: true, ...(p ? JSON.parse(await p.text()) : {}) });
  }
  if (!sub) return json({ error: "not_signed_in" }, 401);

  if (path === "/account/signout" && request.method === "POST") {
    return json({ signedIn: false }, 200, { "set-cookie": `${COOKIE}=; Path=/account; HttpOnly; SameSite=Lax; Max-Age=0${secure ? "; Secure" : ""}` });
  }

  if (path === "/account/library") {
    const key = `users/${sub}/library.json`;
    if (request.method === "GET") {
      const o = await env.ACCOUNTS.get(key);
      return new Response(o ? o.body : '{"rev":0,"tracks":[]}', { headers: { "content-type": "application/json", "cache-control": "no-store" } });
    }
    if (request.method === "PUT") {
      const text = await readLimited(request, LIBRARY_MAX);
      if (text === null) return json({ error: "too_large", max: LIBRARY_MAX }, 413);
      let doc: { rev?: number; tracks?: unknown[] };
      try { doc = JSON.parse(text); } catch { return json({ error: "bad_json" }, 400); }
      if (!Array.isArray(doc.tracks)) return json({ error: "bad_library" }, 400);
      await env.ACCOUNTS.put(key, text, { httpMetadata: { contentType: "application/json" } });
      return json({ ok: true });
    }
  }

  const a = /^\/account\/analysis\/([^/]+)$/.exec(path);
  if (a && ANALYSIS_KEY.test(a[1])) {
    const key = `users/${sub}/analysis/${a[1]}`;
    if (request.method === "GET") {
      const o = await env.ACCOUNTS.get(key);
      return o ? new Response(o.body, { headers: { "content-type": "application/json", "cache-control": "private, max-age=31536000" } }) : json({ error: "not_found" }, 404);
    }
    if (request.method === "PUT") {
      const text = await readLimited(request, ANALYSIS_MAX);
      if (text === null) return json({ error: "too_large" }, 413);
      await env.ACCOUNTS.put(key, text, { httpMetadata: { contentType: "application/json" } });
      return json({ ok: true });
    }
  }

  if (path === "/account" && request.method === "DELETE") {
    let cursor: string | undefined;
    do {
      const page = await env.ACCOUNTS.list({ prefix: `users/${sub}/`, cursor });
      if (page.objects.length) await env.ACCOUNTS.delete(page.objects.map((o) => o.key));
      cursor = page.truncated ? page.cursor : undefined;
    } while (cursor);
    return json({ deleted: true }, 200, { "set-cookie": `${COOKIE}=; Path=/account; HttpOnly; SameSite=Lax; Max-Age=0${secure ? "; Secure" : ""}` });
  }

  return json({ error: "not_found" }, 404);
}
