import { defineTapeDB, WORKSPACE_ROLE_LEVELS } from "@tapedb/tapedb/worker";

import schema from "./tapedb.schema";
import { migrations } from "./tapedb/migrations.gen";

/** Every amp room lives in this one workspace; a room is a presence room in it. */
import { AMP_WORKSPACE_ID as AMP_WORKSPACE } from "./app/sync/workspace";

const COOKIE = "amp_id";
const ROOM = /^room:[a-z0-9-]{1,40}$/;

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
    // Presence in amp rooms only; broadcast topics stay shut for now.
    authorize: ({ kind, target }) => kind === "presence" && ROOM.test(target),
  },
});

export const WorkspaceRoom = tapedb.WorkspaceRoom;

interface AmpEnv {
  ASSETS: { fetch(request: Request): Promise<Response> };
}

export default {
  async fetch(request: Request, env: AmpEnv & Record<string, unknown>, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(request.url);

    // The shared clock: the server's time, nothing stored.
    if (url.pathname === "/time") {
      return new Response(JSON.stringify({ t: Date.now() }), {
        headers: { "content-type": "application/json", "cache-control": "no-store" },
      });
    }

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
