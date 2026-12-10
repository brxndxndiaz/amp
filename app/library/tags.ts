/**
 * What a file says about itself: title, artist, album, BPM, key and cover art,
 * as written by rekordbox, Serato, Mixed In Key, Traktor, iTunes or the store it
 * came from. Read from the first bytes of the file, before any audio is decoded:
 * ID3v2 (MP3, AIFF, WAV with an id3 chunk), FLAC (Vorbis comments and PICTURE)
 * and MP4/M4A (iTunes atoms).
 */
export interface Tags {
  title?: string;
  artist?: string;
  album?: string;
  bpm?: number;
  /** Camelot code, like 8A. */
  key?: string;
  /** Cover art as the file holds it. */
  cover?: Blob;
  /** Length in seconds, from the file's header (MP3), before decoding. */
  duration?: number;
  /** Hot cues another DJ app wrote into the file (Serato), by pad: 0 = A. Seconds. */
  hotCues?: { pad: number; at: number; name?: string; color?: string }[];
}

/** Bump when tag reading learns something new, so tracks read before are read again. */
export const TAGS_VERSION = 2;

/** How many bytes from the start usually hold the tags (cover art included). */
export const TAG_BYTES = 512 * 1024;

const latin1 = new TextDecoder("latin1");
const utf8 = new TextDecoder("utf-8");
const utf16 = new TextDecoder("utf-16le");
const utf16be = new TextDecoder("utf-16be");

/** Read tags from the start of a file. `more` asks for a longer start when the tag is bigger. */
export async function readTags(read: (bytes: number) => Promise<ArrayBuffer>, size = 0): Promise<Tags> {
  try {
    let buf = new Uint8Array(await read(TAG_BYTES));
    const s4 = (o: number) => String.fromCharCode(buf[o], buf[o + 1], buf[o + 2], buf[o + 3]);
    if (s4(0).startsWith("ID3")) {
      const tagSize = syncsafe(buf, 6) + 10;
      if (tagSize + 4096 > buf.length && tagSize <= 8 * 1024 * 1024) buf = new Uint8Array(await read(tagSize + 4096));
      const t = id3(buf);
      t.duration = mp3Duration(buf, tagSize, size);
      return t;
    }
    if ((buf[0] === 0xff && (buf[1] & 0xe0) === 0xe0)) return { duration: mp3Duration(buf, 0, size) };
    if (s4(0) === "fLaC") return flac(buf, read);
    if (s4(4) === "ftyp") return mp4(buf, read);
    if (s4(0) === "FORM" || s4(0) === "RIFF") return chunks(buf, read);
  } catch { /* no tags we can read */ }
  return {};
}

// ---------- keys ----------
const CAMELOT_MAJOR: Record<string, string> = { B: "1B", "F#": "2B", Gb: "2B", Db: "3B", "C#": "3B", Ab: "4B", "G#": "4B", Eb: "5B", "D#": "5B", Bb: "6B", "A#": "6B", F: "7B", C: "8B", G: "9B", D: "10B", A: "11B", E: "12B" };
const CAMELOT_MINOR: Record<string, string> = { "G#": "1A", Ab: "1A", "D#": "2A", Eb: "2A", "A#": "3A", Bb: "3A", F: "4A", C: "5A", G: "6A", D: "7A", A: "8A", E: "9A", B: "10A", "F#": "11A", Gb: "11A", "C#": "12A", Db: "12A" };
/** "8A", "Am", "A minor", "Amin", "10m" (Open Key) → Camelot. */
export function camelot(raw: string): string | undefined {
  const k = raw.trim();
  let m = /^(1[0-2]|[1-9])\s*([AB])$/i.exec(k);
  if (m) return `${m[1]}${m[2].toUpperCase()}`;
  m = /^(1[0-2]|[1-9])\s*([dm])$/i.exec(k); // Open Key: 1m = 8A, 1d = 8B
  if (m) { const n = ((Number(m[1]) + 6) % 12) + 1; return `${n}${m[2].toLowerCase() === "m" ? "A" : "B"}`; }
  m = /^([A-G])\s*([#b♯♭]?)\s*(m|min|minor)?\b/i.exec(k);
  if (m) {
    const note = m[1].toUpperCase() + (m[2] === "♯" ? "#" : m[2] === "♭" ? "b" : m[2]);
    return (m[3] ? CAMELOT_MINOR : CAMELOT_MAJOR)[note];
  }
  return undefined;
}

const bpmOf = (v: string | undefined) => {
  const n = Number(String(v ?? "").replace(",", ".").trim());
  return n >= 40 && n <= 250 ? Math.round(n * 100) / 100 : undefined;
};

// ---------- ID3v2 ----------
function syncsafe(b: Uint8Array, o: number): number {
  return ((b[o] & 0x7f) << 21) | ((b[o + 1] & 0x7f) << 14) | ((b[o + 2] & 0x7f) << 7) | (b[o + 3] & 0x7f);
}

function text(enc: number, b: Uint8Array): string {
  const s = enc === 1 ? (b[0] === 0xfe ? utf16be.decode(b.subarray(2)) : utf16.decode(b[0] === 0xff ? b.subarray(2) : b))
    : enc === 2 ? utf16be.decode(b) : enc === 3 ? utf8.decode(b) : latin1.decode(b);
  return s.replace(/\u0000+$/g, "").split("\u0000")[0].trim();
}

function id3(b: Uint8Array): Tags {
  const v = b[3];
  const end = Math.min(b.length, syncsafe(b, 6) + 10);
  let o = 10;
  if (b[5] & 0x40) o += v === 4 ? syncsafe(b, 10) : ((b[10] << 24) | (b[11] << 16) | (b[12] << 8) | b[13]) + 4; // extended header
  const t: Tags = {};
  const idLen = v === 2 ? 3 : 4, headLen = v === 2 ? 6 : 10;
  while (o + headLen < end) {
    const id = latin1.decode(b.subarray(o, o + idLen));
    if (!/^[A-Z0-9]{3,4}$/.test(id)) break;
    const size = v === 2 ? (b[o + 3] << 16) | (b[o + 4] << 8) | b[o + 5]
      : v === 4 ? syncsafe(b, o + 4) : ((b[o + 4] << 24) | (b[o + 5] << 16) | (b[o + 6] << 8) | b[o + 7]) >>> 0;
    const body = b.subarray(o + headLen, Math.min(end, o + headLen + size));
    o += headLen + size;
    if (!size) continue;
    const enc = body[0];
    switch (id) {
      case "TIT2": case "TT2": t.title = text(enc, body.subarray(1)); break;
      case "TPE1": case "TP1": t.artist = text(enc, body.subarray(1)); break;
      case "TALB": case "TAL": t.album = text(enc, body.subarray(1)); break;
      case "TBPM": case "TBP": t.bpm = bpmOf(text(enc, body.subarray(1))); break;
      case "TKEY": case "TKE": t.key = camelot(text(enc, body.subarray(1))); break;
      case "APIC": case "PIC": if (!t.cover) t.cover = picture(body, v === 2); break;
      case "GEOB": { const c = seratoGeob(body); if (c) t.hotCues = c; break; }
    }
  }
  return t;
}

function picture(b: Uint8Array, v22: boolean): Blob | undefined {
  const enc = b[0];
  let o = 1, mime = "image/jpeg";
  if (v22) { mime = latin1.decode(b.subarray(1, 4)).toUpperCase() === "PNG" ? "image/png" : "image/jpeg"; o = 4; }
  else { const z = b.indexOf(0, o); mime = latin1.decode(b.subarray(o, z)) || mime; o = z + 1; }
  o += 1; // picture type
  // description, ending in one or two zero bytes
  if (enc === 1 || enc === 2) { while (o + 1 < b.length && !(b[o] === 0 && b[o + 1] === 0)) o += 2; o += 2; }
  else { while (o < b.length && b[o] !== 0) o++; o++; }
  if (o >= b.length) return undefined;
  if (!mime.includes("/")) mime = `image/${mime.toLowerCase()}`;
  return new Blob([b.slice(o)], { type: mime });
}

// ---------- FLAC ----------
async function flac(b: Uint8Array, read: (n: number) => Promise<ArrayBuffer>): Promise<Tags> {
  const t: Tags = {};
  let o = 4;
  for (;;) {
    if (o + 4 > b.length) break;
    const last = b[o] & 0x80, type = b[o] & 0x7f, len = (b[o + 1] << 16) | (b[o + 2] << 8) | b[o + 3];
    if (o + 4 + len > b.length && len < 8 * 1024 * 1024) b = new Uint8Array(await read(o + 4 + len));
    const body = b.subarray(o + 4, o + 4 + len);
    const dv = new DataView(body.buffer, body.byteOffset, body.byteLength);
    if (type === 4) {
      let p = 4 + dv.getUint32(0, true);
      const n = dv.getUint32(p, true); p += 4;
      for (let i = 0; i < n && p + 4 <= body.length; i++) {
        const l = dv.getUint32(p, true); p += 4;
        const [k, ...rest] = utf8.decode(body.subarray(p, p + l)).split("="); p += l;
        const val = rest.join("=").trim();
        switch (k.toUpperCase()) {
          case "TITLE": t.title ??= val; break;
          case "ARTIST": t.artist ??= val; break;
          case "ALBUM": t.album ??= val; break;
          case "BPM": case "TEMPO": t.bpm ??= bpmOf(val); break;
          case "INITIALKEY": case "KEY": t.key ??= camelot(val); break;
          case "SERATO_MARKERS_V2": t.hotCues ??= seratoWrapped(val); break;
        }
      }
    } else if (type === 6 && !t.cover) {
      let p = 4;
      const ml = dv.getUint32(p); p += 4;
      const mime = latin1.decode(body.subarray(p, p + ml)); p += ml;
      const dl = dv.getUint32(p); p += 4 + dl + 16;
      const size = dv.getUint32(p); p += 4;
      t.cover = new Blob([body.slice(p, p + size)], { type: mime || "image/jpeg" });
    }
    o += 4 + len;
    if (last) break;
  }
  return t;
}

// ---------- MP4 / M4A ----------
async function mp4(b: Uint8Array, read: (n: number) => Promise<ArrayBuffer>): Promise<Tags> {
  const t: Tags = {};
  const dv = () => new DataView(b.buffer, b.byteOffset, b.byteLength);
  const name = (o: number) => latin1.decode(b.subarray(o + 4, o + 8));
  // The moov box can sit after the audio: fetch enough to reach it.
  let o = 0;
  while (o + 8 <= b.length) {
    const size = dv().getUint32(o);
    if (name(o) === "moov") {
      if (o + size > b.length && o + size <= 16 * 1024 * 1024) b = new Uint8Array(await read(o + size));
      walk(o + 8, Math.min(b.length, o + size));
      break;
    }
    if (size < 8) break;
    o += size;
  }
  return t;
  function walk(start: number, end: number): void {
    let p = start;
    while (p + 8 <= end) {
      const size = dv().getUint32(p), n = name(p);
      if (size < 8) return;
      if (n === "udta" || n === "ilst") walk(p + 8, p + size);
      else if (n === "meta") walk(p + 12, p + size);
      else if (["©nam", "©ART", "©alb", "tmpo", "covr", "----"].includes(n) || n === "©nam") item(n, p + 8, p + size);
      p += size;
    }
  }
  function item(n: string, start: number, end: number): void {
    let p = start;
    let free = ""; // a ---- item's own name, like "markersv2"
    while (p + 12 <= end) {
      const size = dv().getUint32(p);
      if (size < 12) return;
      if (name(p) === "name") free = latin1.decode(b.subarray(p + 12, p + size));
      if (n === "----" && name(p) === "data" && free === "markersv2") t.hotCues ??= seratoWrapped(utf8.decode(b.subarray(p + 16, p + size)));
      if (size >= 16 && name(p) === "data") {
        const kind = dv().getUint32(p + 8) & 0xffffff;
        const body = b.subarray(p + 16, p + size);
        if (n === "©nam") t.title = utf8.decode(body);
        else if (n === "©ART") t.artist = utf8.decode(body);
        else if (n === "©alb") t.album = utf8.decode(body);
        else if (n === "tmpo" && body.length >= 2) t.bpm = bpmOf(String((body[0] << 8) | body[1]));
        else if (n === "covr" && !t.cover) t.cover = new Blob([body.slice()], { type: kind === 14 ? "image/png" : "image/jpeg" });
      }
      p += size;
    }
  }
}

// ---------- AIFF / WAV with an ID3 chunk ----------
async function chunks(b: Uint8Array, read: (n: number) => Promise<ArrayBuffer>): Promise<Tags> {
  const le = latin1.decode(b.subarray(0, 4)) === "RIFF";
  let o = 12;
  while (o + 8 <= b.length) {
    const id = latin1.decode(b.subarray(o, o + 4)).toLowerCase();
    const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
    const size = dv.getUint32(o + 4, le);
    if (id === "id3 ") {
      if (o + 8 + size > b.length && size < 8 * 1024 * 1024) b = new Uint8Array(await read(o + 8 + size));
      return id3(b.subarray(o + 8, o + 8 + size));
    }
    // The audio chunk is big: jump past it by reading further on.
    const next = o + 8 + size + (size & 1);
    if (next > b.length) {
      if (next > 600 * 1024 * 1024) break;
      const more = new Uint8Array(await read(next + TAG_BYTES));
      if (more.length <= b.length) break;
      b = more;
    }
    o = next;
  }
  return {};
}

/** A small square thumbnail (JPEG data URL) for the list, or undefined. */
export async function thumbnail(cover: Blob, px = 96): Promise<string | undefined> {
  try {
    const img = await createImageBitmap(cover);
    const c = document.createElement("canvas");
    c.width = c.height = px;
    const g = c.getContext("2d")!;
    const s = Math.min(img.width, img.height);
    g.drawImage(img, (img.width - s) / 2, (img.height - s) / 2, s, s, 0, 0, px, px);
    img.close();
    return c.toDataURL("image/jpeg", 0.8);
  } catch {
    return undefined;
  }
}

// ---------- MP3 length from its first frame ----------
const BITRATES = [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320]; // MPEG-1 layer III
const RATES = [44100, 48000, 32000];
function mp3Duration(b: Uint8Array, start: number, size: number): number | undefined {
  for (let o = start; o < Math.min(b.length - 4, start + 64 * 1024); o++) {
    if (b[o] !== 0xff || (b[o + 1] & 0xe0) !== 0xe0) continue;
    const version = (b[o + 1] >> 3) & 3, layer = (b[o + 1] >> 1) & 3;
    if (version !== 3 || layer !== 1) continue; // MPEG-1 layer III only
    const bi = b[o + 2] >> 4, ri = (b[o + 2] >> 2) & 3;
    if (bi === 0 || bi === 15 || ri === 3) continue;
    const rate = RATES[ri];
    const mono = (b[o + 3] >> 6) === 3;
    // A VBR file says its frame count in a Xing / Info header inside the first frame.
    const x = o + 4 + (mono ? 17 : 32);
    const tag = String.fromCharCode(b[x], b[x + 1], b[x + 2], b[x + 3]);
    if ((tag === "Xing" || tag === "Info") && b[x + 7] & 1) {
      const frames = ((b[x + 8] << 24) | (b[x + 9] << 16) | (b[x + 10] << 8) | b[x + 11]) >>> 0;
      if (frames) return (frames * 1152) / rate;
    }
    return size > o ? ((size - o) * 8) / (BITRATES[bi] * 1000) : undefined;
  }
  return undefined;
}

// ---------- Serato's hot cues ----------
// Serato DJ writes its cues into the file: an ID3 GEOB frame "Serato Markers2" (MP3,
// AIFF, WAV), or the same bytes in base64 in a Vorbis comment (FLAC) or an MP4
// freeform atom. Inside: 0x01 0x01, then base64 of 0x01 0x01 and named entries
// (name\0, uint32 length, data). A CUE entry: 0, pad, uint32 milliseconds, 0, RGB, 0 0, name\0.

function b64(text: string): Uint8Array {
  let s = text.replace(/[^A-Za-z0-9+/]/g, "");
  if (s.length % 4 === 1) s = s.slice(0, -1); // Serato sometimes leaves one stray character
  s += "=".repeat((4 - (s.length % 4)) % 4);
  const bin = atob(s);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

/** The GEOB frame's body: encoding, mime\0, file name\0, description\0, data. */
function seratoGeob(body: Uint8Array): Tags["hotCues"] | undefined {
  let o = 1;
  const z = () => { const e = body.indexOf(0, o); const v = latin1.decode(body.subarray(o, e < 0 ? body.length : e)); o = e < 0 ? body.length : e + 1; return v; };
  z(); z();
  if (z() !== "Serato Markers2") return undefined;
  return seratoPayload(body.subarray(o));
}

/** FLAC / MP4: base64 of "application/octet-stream\0\0Serato Markers2\0" and the payload. */
function seratoWrapped(text: string): Tags["hotCues"] | undefined {
  try {
    const raw = b64(text);
    const mark = "Serato Markers2\0";
    const at = latin1.decode(raw).indexOf(mark);
    return seratoPayload(at >= 0 ? raw.subarray(at + mark.length) : raw);
  } catch {
    return undefined;
  }
}

function seratoPayload(p: Uint8Array): Tags["hotCues"] | undefined {
  try {
    if (p[0] !== 1 || p[1] !== 1) return undefined;
    const end = p.indexOf(0, 2);
    const d = b64(latin1.decode(p.subarray(2, end < 0 ? p.length : end)));
    if (d[0] !== 1 || d[1] !== 1) return undefined;
    const dv = new DataView(d.buffer, d.byteOffset, d.byteLength);
    const cues: NonNullable<Tags["hotCues"]> = [];
    let o = 2;
    while (o < d.length) {
      const e = d.indexOf(0, o);
      if (e <= o) break;
      const name = latin1.decode(d.subarray(o, e));
      o = e + 1;
      if (o + 4 > d.length) break;
      const len = dv.getUint32(o);
      o += 4;
      if (name === "CUE" && len >= 13) {
        const pad = d[o + 1], ms = dv.getUint32(o + 2);
        const ne = d.indexOf(0, o + 12);
        const label = ne > o + 12 ? utf8.decode(d.subarray(o + 12, ne)) : undefined;
        // the cue's colour as Serato stores it: three bytes after the position's padding
        const color = "#" + [d[o + 7], d[o + 8], d[o + 9]].map((v) => v.toString(16).padStart(2, "0")).join("");
        cues.push({ pad, at: ms / 1000, name: label, ...(color !== "#000000" ? { color } : {}) });
      }
      o += len;
    }
    return cues.length ? cues : undefined;
  } catch {
    return undefined;
  }
}
