/**
 * Room keys. A room is an ECDSA P-256 key pair made on the phone that opens it.
 *
 * - The room id is the first 16 bytes of SHA-256(public key), base64url (22
 *   characters), so anyone holding the public key can check it belongs to the
 *   room, and nothing about a room has to be stored on the server.
 * - The DJ link carries the private key in the URL fragment (#k=…), which a
 *   browser never sends to a server. The listen link has no fragment.
 * - Every deck and mixer update a DJ publishes is signed. Listeners and the
 *   partner drop anything whose signature doesn't check, so a listener can't
 *   take over the room by posting their own presence. Crate uploads are signed
 *   the same way and checked by the Worker (worker.ts, `verifyCrate`).
 */

export const b64u = {
  encode(bytes: ArrayBuffer | Uint8Array): string {
    const u = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
    let s = "";
    for (let i = 0; i < u.length; i++) s += String.fromCharCode(u[i]);
    return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  },
  decode(text: string): Uint8Array<ArrayBuffer> {
    const s = atob(text.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((text.length + 3) % 4));
    const u = new Uint8Array(s.length);
    for (let i = 0; i < s.length; i++) u[i] = s.charCodeAt(i);
    return u;
  },
};

const ALG = { name: "ECDSA", namedCurve: "P-256" } as const;
const SIGN = { name: "ECDSA", hash: "SHA-256" } as const;

export const ROOM_ID = /^[A-Za-z0-9_-]{22}$/;

export async function roomIdFor(pubRaw: Uint8Array<ArrayBuffer>): Promise<string> {
  const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", pubRaw));
  return b64u.encode(hash.slice(0, 16));
}

export interface RoomKeys {
  id: string;
  /** Raw public key, base64url (65 bytes). */
  pub: string;
  verify: CryptoKey;
  /** Only DJs have it. */
  sign: CryptoKey | null;
  /** The private key as it travels in the DJ link: JWK d.x.y, base64url. */
  secret: string | null;
}

export async function newRoom(): Promise<RoomKeys> {
  const pair = (await crypto.subtle.generateKey(ALG, true, ["sign", "verify"])) as CryptoKeyPair;
  const raw = new Uint8Array(await crypto.subtle.exportKey("raw", pair.publicKey));
  const jwk = await crypto.subtle.exportKey("jwk", pair.privateKey);
  return { id: await roomIdFor(raw), pub: b64u.encode(raw), verify: pair.publicKey, sign: pair.privateKey, secret: `${jwk.d}.${jwk.x}.${jwk.y}` };
}

/**
 * From the DJ link's secret, d.x.y: WebCrypto can't derive the public point
 * from d alone, so the link carries x and y too. The result must hash to the
 * room id, so a link edited by hand can't join as a DJ of another room.
 */
export async function fromSecret(id: string, secret: string): Promise<RoomKeys | null> {
  try {
    const [d, x, y] = secret.split(".");
    if (!d || !x || !y) return null;
    const sign = await crypto.subtle.importKey("jwk", { kty: "EC", crv: "P-256", d, x, y, ext: true }, ALG, true, ["sign"]);
    const raw = new Uint8Array(65);
    raw[0] = 4;
    raw.set(b64u.decode(x), 1);
    raw.set(b64u.decode(y), 33);
    if ((await roomIdFor(raw)) !== id) return null;
    const verify = await crypto.subtle.importKey("raw", raw, ALG, true, ["verify"]);
    return { id, pub: b64u.encode(raw), verify, sign, secret };
  } catch {
    return null;
  }
}

/** A listener learns the public key from a DJ's presence and checks it against the room id. */
export async function verifierFor(id: string, pub: string): Promise<CryptoKey | null> {
  try {
    const raw = b64u.decode(pub);
    if (raw.length !== 65 || (await roomIdFor(raw)) !== id) return null;
    return await crypto.subtle.importKey("raw", raw, ALG, true, ["verify"]);
  } catch {
    return null;
  }
}

/** A signed message: the JSON text and its signature, both as published. */
export interface Signed {
  d: string;
  s: string;
}

const enc = new TextEncoder();

export async function sign(key: CryptoKey, value: unknown): Promise<Signed> {
  const d = JSON.stringify(value);
  const s = b64u.encode(await crypto.subtle.sign(SIGN, key, enc.encode(d)));
  return { d, s };
}

export async function signText(key: CryptoKey, text: string): Promise<string> {
  return b64u.encode(await crypto.subtle.sign(SIGN, key, enc.encode(text)));
}

const checked = new Map<string, unknown>();

/** The value if the signature checks, else null. Results are remembered, so a peer list re-sent unchanged costs nothing. */
export async function open<T>(key: CryptoKey, msg: Signed | undefined | null): Promise<T | null> {
  if (!msg || typeof msg.d !== "string" || typeof msg.s !== "string" || msg.d.length > 4000) return null;
  const memo = msg.s + msg.d;
  if (checked.has(memo)) return checked.get(memo) as T;
  let ok = false;
  try {
    ok = await crypto.subtle.verify(SIGN, key, b64u.decode(msg.s), enc.encode(msg.d));
  } catch {
    ok = false;
  }
  const value = ok ? (JSON.parse(msg.d) as T) : null;
  if (checked.size > 500) checked.clear();
  checked.set(memo, value);
  return value;
}
