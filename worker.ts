import { account, type AccountEnv } from "./account";
import { defineTapeDB, WORKSPACE_ROLE_LEVELS } from "@tapedb/tapedb/worker";

import schema from "./tapedb.schema";
import { migrations } from "./tapedb/migrations.gen";

/** Every amp room lives in this one workspace; a room is a presence room in it. */
import { AMP_WORKSPACE_ID as AMP_WORKSPACE } from "./app/sync/workspace";

const COOKIE = "amp_id";
/** Presence room per amp room; the id is 16 bytes of the room key's hash, base64url (app/room/keys.ts). */
const ROOM = /^room:[A-Za-z0-9_-]{22}$/;
/** The room's mic (app/room/mic.ts): anyone in the room listens; packets are signed with the room key, so only a DJ is heard. */
const MIC = /^mic:[A-Za-z0-9_-]{22}$/;

function readCookie(headers: Headers): string | null {
  const raw = headers.get("cookie") ?? "";
  for (const part of raw.split(";")) {
    const [key, ...rest] = part.trim().split("=");
    if (key === COOKIE) {
      const value = rest.join("=");
      return /^[0-9a-f-]{36}$/.test(value) ? value : null;
    }
  }
  return null;
}

const tapedb = defineTapeDB({
  schema,
  migrations,
  devClaims: true,
  // Anyone who opens amp gets an anonymous id (a cookie) and joins the one
  // workspace as a member: enough to join a room's presence, not to write.
  identity: {
    async getSubject(headers) {
      const sub = readCookie(headers);
      return sub ? { sub } : null;
    },
    async getRole(workspaceId) {
      return workspaceId === AMP_WORKSPACE ? WORKSPACE_ROLE_LEVELS.MEMBER : null;
    },
  },
  realtime: {
    // Live only: nothing a room sends is kept for replay.
    replaySeconds: 0,
    maxPresenceRooms: 1,
    // Presence in amp rooms, and each room's mic topic; nothing else.
    authorize: ({ kind, target }) => (kind === "presence" && ROOM.test(target)) || (kind === "topic" && MIC.test(target)),
  },
});

export const WorkspaceRoom = tapedb.WorkspaceRoom;

interface AmpEnv extends AccountEnv {
  ASSETS: { fetch(request: Request): Promise<Response> };
  CRATE: R2Bucket;
}

// ---------- the crate: tracks a room's DJs added, in R2 ----------
// Anyone with the room id (the listen link) may read; only a request signed
// with the room's private key (the DJ link) may add or remove. Nothing about a
// room is stored but its files.
const CRATE_PATH = /^\/crate\/([A-Za-z0-9_-]{22})(?:\/([a-z0-9]{12,32})(?:\/(audio|analysis|p[0-9]{1,3}))?)?$/;
/** A track goes up in parts of at most this size, so the other phones can start on the first while the rest follows. */
const PART_MAX = 1024 * 1024;
const TRACK_MAX = 20 * 1024 * 1024;
const ROOM_MAX = 100 * 1024 * 1024;
const ANALYSIS_MAX = 2 * 1024 * 1024;

function b64uDecode(text: string): Uint8Array<ArrayBuffer> {
  const s = atob(text.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((text.length + 3) % 4));
  const u = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) u[i] = s.charCodeAt(i);
  return u;
}

function b64uEncode(bytes: Uint8Array): string {
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

/** The request carries the room's public key and a signature over method, path, time, length and metadata. */
async function verifyCrate(request: Request, room: string, path: string): Promise<boolean> {
  try {
    const pub = request.headers.get("x-amp-pub") ?? "";
    const sig = request.headers.get("x-amp-sig") ?? "";
    const ts = Number(request.headers.get("x-amp-ts"));
    if (!pub || !sig || !Number.isFinite(ts) || Math.abs(Date.now() - ts) > 5 * 60_000) return false;
    const raw = b64uDecode(pub);
    if (raw.length !== 65) return false;
    const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", raw));
    if (b64uEncode(hash.slice(0, 16)) !== room) return false;
    const key = await crypto.subtle.importKey("raw", raw, { name: "ECDSA", namedCurve: "P-256" }, false, ["verify"]);
    const message = `${request.method}\n${path}\n${ts}\n${request.headers.get("content-length") ?? "0"}\n${request.headers.get("x-amp-meta") ?? ""}`;
    return await crypto.subtle.verify({ name: "ECDSA", hash: "SHA-256" }, key, b64uDecode(sig), new TextEncoder().encode(message));
  } catch {
    return false;
  }
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", "cache-control": "no-store" } });

async function crate(request: Request, env: AmpEnv, url: URL): Promise<Response> {
  const m = CRATE_PATH.exec(url.pathname);
  if (!m) return json({ error: "not_found" }, 404);
  const [, room, id, part] = m;
  const prefix = `${room}/`;

  if (request.method === "GET" && !id) {
    const tracks: unknown[] = [];
    let cursor: string | undefined;
    do {
      const page = await env.CRATE.list({ prefix, cursor, include: ["customMetadata"] });
      for (const o of page.objects) {
        // A track is listed by its first part (or, sent whole by an older version, its audio).
        const tail = o.key.endsWith("/p0") ? "/p0" : o.key.endsWith("/audio") ? "/audio" : "";
        if (!tail) continue;
        const meta = o.customMetadata ?? {};
        tracks.push({ id: o.key.slice(prefix.length, -tail.length), size: Number(meta.size) || o.size, parts: Number(meta.parts) || 0, at: o.uploaded.getTime(), name: meta.name ?? "track", by: meta.by ?? "", dur: Number(meta.dur) || 0, bpm: Number(meta.bpm) || 0, key: meta.key ?? "", ...(meta.kind === "sample" ? { kind: "sample" } : {}) });
      }
      cursor = page.truncated ? page.cursor : undefined;
    } while (cursor);
    return json({ tracks });
  }

  if (request.method === "GET" && id && part) {
    const object = await env.CRATE.get(`${prefix}${id}/${part}`);
    if (!object) return json({ error: "not_found" }, 404);
    return new Response(object.body, {
      headers: {
        "content-type": object.httpMetadata?.contentType ?? (part === "analysis" ? "application/json" : "application/octet-stream"),
        "content-length": String(object.size),
        ...(part === "p0" ? { "x-amp-parts": object.customMetadata?.parts ?? "1", "x-amp-size": object.customMetadata?.size ?? String(object.size) } : {}),
        // A track id is never reused, so its bytes never change.
        "cache-control": "private, max-age=86400, immutable",
      },
    });
  }

  if (request.method === "PUT" && id && part) {
    if (!(await verifyCrate(request, room, url.pathname))) return json({ error: "not_a_dj" }, 403);
    const size = Number(request.headers.get("content-length"));
    if (!Number.isFinite(size) || size <= 0) return json({ error: "length_required" }, 411);
    if (part === "analysis") {
      if (size > ANALYSIS_MAX) return json({ error: "too_large" }, 413);
      await env.CRATE.put(`${prefix}${id}/analysis`, request.body, { httpMetadata: { contentType: "application/json" } });
      return json({ ok: true }, 201);
    }
    const text = (v: unknown, n: number) => String(v ?? "").slice(0, n);
    if (/^p[0-9]+$/.test(part)) {
      const n = Number(part.slice(1));
      if (size > PART_MAX) return json({ error: "part_too_large", max: PART_MAX }, 413);
      if (n > 0) {
        // Later parts: only within what the first part declared.
        const first = await env.CRATE.head(`${prefix}${id}/p0`);
        const parts = Number(first?.customMetadata?.parts);
        if (!first || !(n < parts)) return json({ error: "unknown_part" }, 409);
        await env.CRATE.put(`${prefix}${id}/${part}`, request.body);
        return json({ ok: true }, 201);
      }
      let meta: Record<string, unknown> = {};
      try { meta = JSON.parse(decodeURIComponent(request.headers.get("x-amp-meta") ?? "{}")); } catch { meta = {}; }
      const total = Number(meta.size);
      if (!Number.isFinite(total) || total < size || total > TRACK_MAX) return json({ error: "track_too_large", max: TRACK_MAX }, 413);
      // The sender says how many parts; each is at most PART_MAX.
      const parts = Math.floor(Number(meta.parts));
      if (!(parts >= Math.ceil(total / PART_MAX) && parts <= 1024)) return json({ error: "bad_parts" }, 400);
      let used = 0;
      let cursor: string | undefined;
      do {
        const page = await env.CRATE.list({ prefix, cursor, include: ["customMetadata"] });
        for (const o of page.objects) {
          if (o.key.startsWith(`${prefix}${id}/`)) continue;
          if (o.key.endsWith("/p0")) used += Number(o.customMetadata?.size) || o.size;
          else if (o.key.endsWith("/audio")) used += o.size;
        }
        cursor = page.truncated ? page.cursor : undefined;
      } while (cursor);
      if (used + total > ROOM_MAX) return json({ error: "crate_full", max: ROOM_MAX, used }, 413);
      const type = request.headers.get("content-type") ?? "";
      await env.CRATE.put(`${prefix}${id}/p0`, request.body, {
        httpMetadata: { contentType: /^audio\/[a-z0-9.+-]+$/i.test(type) ? type : "application/octet-stream" },
        // A sampler sound is marked so the room lists it with the sampler, not the tracks.
        customMetadata: { name: text(meta.name, 120) || "track", by: text(meta.by, 1), dur: text(meta.dur, 12), bpm: text(meta.bpm, 12), key: text(meta.key, 4), size: String(total), parts: String(parts), ...(meta.kind === "sample" ? { kind: "sample" } : {}) },
      });
      return json({ ok: true }, 201);
    }
    if (part !== "audio") return json({ error: "not_found" }, 404);
    if (size > TRACK_MAX) return json({ error: "track_too_large", max: TRACK_MAX }, 413);
    let used = 0;
    let cursor: string | undefined;
    do {
      const page = await env.CRATE.list({ prefix, cursor });
      for (const o of page.objects) if (o.key.endsWith("/audio") && o.key !== `${prefix}${id}/audio`) used += o.size;
      cursor = page.truncated ? page.cursor : undefined;
    } while (cursor);
    if (used + size > ROOM_MAX) return json({ error: "crate_full", max: ROOM_MAX, used }, 413);
    let meta: Record<string, unknown> = {};
    try { meta = JSON.parse(decodeURIComponent(request.headers.get("x-amp-meta") ?? "{}")); } catch { meta = {}; }
    const type = request.headers.get("content-type") ?? "";
    await env.CRATE.put(`${prefix}${id}/audio`, request.body, {
      httpMetadata: { contentType: /^audio\/[a-z0-9.+-]+$/i.test(type) ? type : "application/octet-stream" },
      customMetadata: { name: text(meta.name, 120) || "track", by: text(meta.by, 1), dur: text(meta.dur, 12), bpm: text(meta.bpm, 12), key: text(meta.key, 4) },
    });
    return json({ ok: true }, 201);
  }

  if (request.method === "DELETE" && id && !part) {
    if (!(await verifyCrate(request, room, url.pathname))) return json({ error: "not_a_dj" }, 403);
    const keys: string[] = [];
    let cursor: string | undefined;
    do {
      const page = await env.CRATE.list({ prefix: `${prefix}${id}/`, cursor });
      for (const o of page.objects) keys.push(o.key);
      cursor = page.truncated ? page.cursor : undefined;
    } while (cursor);
    for (let i = 0; i < keys.length; i += 1000) await env.CRATE.delete(keys.slice(i, i + 1000));
    return json({ ok: true });
  }

  return json({ error: "method_not_allowed" }, 405);
}

export default {
  async fetch(request: Request, env: AmpEnv & Record<string, unknown>, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(request.url);

    // The shared clock: the server's time, nothing stored.
    // the front door: the landing page; the app itself is /app and every room is /r/<id>
    if (url.pathname === "/") return env.ASSETS.fetch(new Request(new URL("/home", url), request));
    if (url.pathname === "/time") {
      return new Response(JSON.stringify({ t: Date.now() }), {
        headers: { "content-type": "application/json", "cache-control": "no-store" },
      });
    }

    if (url.pathname.startsWith("/crate/")) return crate(request, env, url);
    if (url.pathname === "/account" || url.pathname.startsWith("/account/")) return account(request, env, url);

    // The claim route: hand out an anonymous id first if this browser has none.
    if (url.pathname === "/_tapedb/claim" && request.method === "POST") {
      let sub = readCookie(request.headers);
      let fresh = false;
      const headers = new Headers(request.headers);
      if (!sub) {
        sub = crypto.randomUUID();
        fresh = true;
        headers.set("cookie", `${headers.get("cookie") ? headers.get("cookie") + "; " : ""}${COOKIE}=${sub}`);
      }
      const answer = await tapedb.worker.fetch(new Request(request, { headers }), env as never, ctx);
      if (!fresh) return answer;
      const response = new Response(answer.body, answer);
      const secure = url.protocol === "https:" ? "; Secure" : "";
      response.headers.append("set-cookie", `${COOKIE}=${sub}; Path=/; HttpOnly; SameSite=Lax; Max-Age=31536000${secure}`);
      return response;
    }

    if (url.pathname.startsWith("/_tapedb/") || url.pathname.startsWith("/engine/") || url.pathname === "/status" || url.pathname === "/health") {
      return tapedb.worker.fetch(request, env as never, ctx);
    }

    // Everything else is the app.
    return env.ASSETS.fetch(request);
  },
};
