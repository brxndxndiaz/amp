/**
 * amp: two decks and a mixer, like a two-deck setup.
 * - Alone (/): one phone plays both decks; the A | B switch picks which deck the
 *   controls drive.
 * - In a room (/r/<id>): two DJs back to back, one deck each, one shared mixer,
 *   and listeners who hear the room 1.5 s behind (app/room/session.ts). The DJ
 *   link carries the room key in its fragment; the listen link doesn't.
 *
 * Touch rules (claude/amp.md): every control is a <button> or a canvas with
 * pointer handlers, actions fire on pointerdown, held controls capture the
 * pointer and treat pointercancel as a release, nothing is selectable.
 */
import { analyse, toAnalysisPcm } from "./analysis/client";
import { ANALYSIS_VERSION, type AnalysisResult, type FittedGrid } from "./analysis/types";
import { alignToTransients, kickPhase } from "./analysis/grid";
import { Deck, SECONDS_PER_TURN, type Grid, type Loop } from "./deck/engine";
import { Jog } from "./deck/jog";
import { Midi, LEARN_ROWS, type MidiHost } from "./midi/midi";
import type { Bind, Target } from "./midi/controllers";
import { Mixer, type Ch, type ChannelState } from "./mix/mixer";
import { downloadAnalysis, listCrate, newTrackId, removeTrack, streamAudio, uploadAnalysis, uploadAudio, PART, TRACK_MAX, type CrateTrack } from "./room/crate";
import { canPickFolders, canRememberFolders, folderAllowed, fromInput, naturally, pickFolder, scanFolder, type FoundFile } from "./library/folders";
import { dropTrack, fileKey, forgetFolder, getAnalysis, putAnalysis, saveFolder, savedFolders, saveSession, savedSession, savedTracks, saveTrack, type SavedTrack } from "./library/store";
import { forget as forgetKept, keep, kept } from "./library/keep";
import { TAGS_VERSION, readTags, thumbnail } from "./library/tags";
import { parseRekordbox, rbKey, type RbTrack } from "./library/rekordbox";
import { REACTIONS, type ChatLine, type SocialMode } from "./room/session";
import { deleteAccount, googleSignIn, prepareGoogle, pullAnalysis, pullLibrary, pushAnalysis, pushLibrary, signIn, signOut, whoAmI, type Account, type LibraryDoc } from "./library/account";
import type { PickedFile } from "./sources/dropbox";
import { ROOM_ID, fromSecret, newRoom, type RoomKeys } from "./room/keys";
import { LISTEN_DELAY, RoomSession, type TrackRef } from "./room/session";
import { serverNow } from "./sync/clock";
import { lampSvg, setLamp } from "./ui/lamp";
import { chooseFromDropbox, dropboxAvailable, preloadDropbox } from "./sources/dropbox";
import { chooseFromDrive, driveAvailable, preloadDrive, driveFetch } from "./sources/gdrive";
import { PALETTES, clock, drawJog, drawKnob, drawMeter, drawOverview, drawZoom, overviewImage } from "./ui/draw";

interface Track {
  /** "c:<id>" in the room's crate, or a random id for one of your tracks on this device. */
  id: string;
  name: string;
  source: string;
  /** Decoded audio: only kept while the track is on a deck. */
  buffer: AudioBuffer | null;
  analysis: AnalysisResult | null;
  status: string;
  /** In the crate: who added it (deck letter) and its size. */
  crate?: CrateTrack;
  /** Your tracks: reads the file (from a folder, a file, or a Dropbox / Google Drive download). */
  read?: () => Promise<Blob>;
  size?: number;
  /** Folder it was found in, for the list and search. */
  path?: string;
  /** The waveform alone, while the rest of the analysis is still running. */
  wave?: AnalysisResult;
  /** Analysis cache key on this device (app/library/store.ts). */
  key?: string;
  /** Analysis tried (so a file that can't be read isn't tried forever). */
  tried?: boolean;
  /** In a room: the crate copy of this track, once it was sent. */
  twin?: Track;
  /** A crate track that is the room copy of one of this phone's own tracks. */
  mine?: boolean;
  /** From the file's own tags. */
  title?: string;
  artist?: string;
  album?: string;
  cover?: string;
  tagBpm?: number;
  tagKey?: string;
  /** Length from the file's header, before it's decoded. */
  tagDur?: number;
  tagged?: boolean;
  /** TAGS_VERSION the tags were read with. */
  tagsV?: number;
  /** Where it came from: "file", "folder", "drive:<id>", "dropbox:<link>". */
  ref?: string;
  /** Its audio is kept on this device (app/library/keep.ts). */
  kept?: boolean;
  /** Dropbox / Google Drive: fetch the file or a byte range of it. */
  fetch?: (range?: [number, number]) => Promise<ArrayBuffer>;
  /** Cue and hot cues it had last time, as a CDJ remembers them. */
  cue?: number;
  hot?: (number | null)[];
  added?: number;
  keepFailed?: boolean;
  /** When its details last changed here (the account keeps the newest). */
  updated?: number;
}

const $ = <T extends HTMLElement = HTMLElement>(sel: string) => document.querySelector(sel) as T;
const $$ = <T extends HTMLElement = HTMLElement>(sel: string) => Array.from(document.querySelectorAll(sel)) as T[];
const app = $("#app");
const library: Track[] = [];
let ctx: AudioContext;
let decks: Record<Ch, Deck>;
let mixer: Mixer;
const loaded: Record<Ch, Track | null> = { a: null, b: null };
const overviews: Record<Ch, ReturnType<typeof overviewImage> | null> = { a: null, b: null };
let cur: Ch = "a";
let tab: "DECK" | "MIX" | "BROWSE" = "DECK";
/** Each deck's jog, shared by the wheel on screen and a controller's (app/deck/jog.ts). */
let jogs: Record<Ch, Jog>;
/** DJ controllers over MIDI (app/midi). */
let midi: Midi | null = null;
/** When a controller last moved the shared mixer: counts as a finger on it. */
let midiMixerAt = -1e9;
/** Inner part of the wheel that counts as the platter top in VINYL mode. */
const TOP = 0.6;
const other = (ch: Ch): Ch => (ch === "a" ? "b" : "a");
const deck = () => decks[cur];

// ---------- where we are: home, a room as DJ, or a room as listener ----------
let session: RoomSession | null = null;
let roomKeys: RoomKeys | null = null;
/** The lamp and the name, for the start screens. */
const BRAND = `<h1 class="brandmark">${lampSvg("lampbig", "amp")}<span>amp</span></h1>`;
const roomPath = /^\/r\/([A-Za-z0-9_-]{22})\/?$/.exec(location.pathname);

if (roomPath && ROOM_ID.test(roomPath[1])) {
  const id = roomPath[1];
  const secret = new URLSearchParams(location.hash.slice(1)).get("k");
  app.innerHTML = `
<main class="start">
  ${BRAND}
  <p class="muted">${secret ? "you've got a DJ link: you'll play a deck in this room, back to back with the other DJ." : "you're invited to listen. you'll hear the room 1.5 s behind the DJs, in step with every other listener."}</p>
  <button type="button" class="btn ${secret ? "a" : "fg"}" id="go">${secret ? "step into the booth" : "listen"}</button>
  <p class="mono tiny muted" id="startNote"></p>
</main>`;
  // Audio may only start inside a finished tap (click), so these act on click (touch rules, exception).
  $("#go").addEventListener("click", async () => {
    unlockAudio();
    const keys = secret ? await fromSecret(id, secret) : { id, pub: "", verify: null as unknown as CryptoKey, sign: null, secret: null };
    if (!keys) { $("#startNote").textContent = "this DJ link isn't right: ask for it again."; return; }
    roomKeys = keys;
    void start();
  }, { once: true });
} else {
  if (location.pathname !== "/app") history.replaceState(null, "", "/app");
  app.innerHTML = `
<main class="start">
  ${BRAND}
  <p class="muted">two decks and a mixer on your phone, like a pair of CDJs. play alone, or open a room and go back to back with another DJ while people listen.</p>
  <button type="button" class="btn a" id="openRoom">open a room</button>
  <button type="button" class="btn ghost" id="alone">practice alone</button>
  <div class="homeaccount" id="homeAccount"></div>
</main>`;
  $("#alone").addEventListener("click", () => { unlockAudio(); rememberMode("alone"); void start(); }, { once: true });
  // Practising alone and the page reloads: straight back to the decks (audio starts at the first tap).
  if (lastMode() === "alone") setTimeout(() => { unlockAudio(); void start(); }, 0); // after this module has set up
  else void homeAccount();
  $("#openRoom").addEventListener("click", async () => {
    unlockAudio();
    rememberMode("");
    roomKeys = await newRoom();
    history.replaceState(null, "", `/r/${roomKeys.id}#k=${roomKeys.secret}`);
    await start(true);
    await joinRoom(true);
  }, { once: true });
}

// ---------- where the sound comes out ----------
// A USB controller usually becomes the computer's speaker when it's plugged in, so the mix
// goes to its master socket. amp can play through any output instead (the laptop's own
// speakers, say). Chrome and Edge name the outputs only once the microphone was allowed:
// amp asks for it, closes it at once and never records; Firefox has its own picker.
const SINK_KEY = "amp.sink";
type SinkCtx = AudioContext & { setSinkId?: (id: string) => Promise<void>; sinkId?: string };
const sinkSupported = () => typeof AudioContext !== "undefined" && "setSinkId" in AudioContext.prototype;
function savedSink(): { id: string; label: string } | null {
  try { return JSON.parse(localStorage.getItem(SINK_KEY) || "null"); } catch { return null; }
}
async function useSink(id: string, label: string): Promise<boolean> {
  const c = ctx as SinkCtx;
  if (!c?.setSinkId) return false;
  try {
    await c.setSinkId(id);
    try { localStorage.setItem(SINK_KEY, JSON.stringify({ id, label })); } catch { /* private window */ }
    $("#sinkName").textContent = label || "this computer's sound setting";
    return true;
  } catch {
    return false;
  }
}
async function pickSink(): Promise<void> {
  if (!ctx) unlockAudio();
  const md = navigator.mediaDevices as MediaDevices & { selectAudioOutput?: () => Promise<MediaDeviceInfo> };
  const list = $("#sinkList");
  if (md.selectAudioOutput) {
    try { const d = await md.selectAudioOutput(); await useSink(d.deviceId, d.label); } catch { /* closed the picker */ }
    return;
  }
  let outs = (await md.enumerateDevices()).filter((d) => d.kind === "audiooutput");
  if (!outs.some((d) => d.label)) {
    try { (await md.getUserMedia({ audio: true })).getTracks().forEach((t) => t.stop()); } catch { /* declined: default only */ }
    outs = (await md.enumerateDevices()).filter((d) => d.kind === "audiooutput");
  }
  const cur = (ctx as SinkCtx).sinkId ?? "";
  list.innerHTML = [{ deviceId: "", label: "this computer's sound setting" }, ...outs.filter((d) => d.deviceId && d.deviceId !== "default")]
    .map((d) => `<button type="button" class="mini wide sink${d.deviceId === cur ? " on" : ""}" data-sink="${escapeHtml(d.deviceId)}">${escapeHtml(d.label || "an output")}</button>`).join("");
  list.querySelectorAll<HTMLElement>("[data-sink]").forEach((b) => press(b, async () => {
    if (await useSink(b.dataset.sink!, b.dataset.sink ? b.textContent ?? "" : "")) {
      list.querySelectorAll(".sink").forEach((x) => x.classList.toggle("on", x === b));
    }
  }));
}

/** Inside the tap itself: create and resume the audio context, and keep iOS from muting it. */
function unlockAudio(): void {
  if (ctx) return;
  ctx = new AudioContext({ latencyHint: "interactive" });
  void ctx.resume();
  const sink = savedSink();
  if (sink?.id) void useSink(sink.id, sink.label).then((ok) => { if (!ok) try { localStorage.removeItem(SINK_KEY); } catch { /* */ } });
  keepAudioAwake();
  // A locked screen or a hidden tab suspends audio (iOS can leave it "interrupted"): pick it up again on return.
  const wake = () => { if (!document.hidden && ctx.state !== "running" && ctx.state !== "closed") void ctx.resume(); };
  document.addEventListener("visibilitychange", wake);
  addEventListener("pageshow", wake);
  addEventListener("pointerdown", wake, true);
  addEventListener("click", wake, true);
}

function rememberMode(m: "alone" | ""): void { try { if (m) localStorage.setItem("amp.mode", m); else localStorage.removeItem("amp.mode"); } catch { /* storage off */ } }
function lastMode(): string { try { return localStorage.getItem("amp.mode") ?? ""; } catch { return ""; } }

async function start(deferRoom = false): Promise<void> {
  unlockAudio();
  decks = { a: new Deck(ctx), b: new Deck(ctx) };
  // MASTER TEMPO on unless you turned it off: SYNC and the tempo fader keep the key.
  const mtOn = (() => { try { return localStorage.getItem("amp.mt") !== "off"; } catch { return true; } })();
  for (const d of [decks.a, decks.b]) void d.setMasterTempo(mtOn);
  mixer = new Mixer(ctx, { a: decks.a.out, b: decks.b.out });
  mixer.output.connect(ctx.destination); // the headphone mix (claude/amp.md, "Headphones")
  decks.a.onChange = decks.b.onChange = refresh;
  jogs = { a: new Jog(() => decks.a), b: new Jog(() => decks.b) };
  setInterval(() => void fillAnalyses(), 3000);
  document.addEventListener("visibilitychange", () => { if (!document.hidden) void fillAnalyses(); });
  buildScreen();
  if (Midi.supported()) { midi = new Midi(midiHost); midiChrome(); void midi.autoConnect(); }
  if (!roomKeys || roomKeys.secret) {
    // Your library as you left it; alone, the decks and mixer too (listeners have no library).
    void restoreLibrary().then(() => (roomKeys ? undefined : restoreSolo())).then(() => restoreFolders()).then(() => syncAccount());
    window.addEventListener("pagehide", () => saveSolo());
    document.addEventListener("visibilitychange", () => { if (document.hidden) saveSolo(); });
  }
  (window as unknown as { __amp: unknown }).__amp = { decks, mixer, library, ctx, sync, phaseMs, loaded, serverNow, get cur() { return cur; }, get session() { return session; }, get midi() { return midi; }, jogs, send: async (name: string) => {
    // Tests: send one of your tracks to the room and wait until it's in the crate.
    const t = library.find((x) => x.read && x.name === name);
    const c = t ? roomCopy(t) : null;
    if (!c || !roomKeys) return null;
    for (let i = 0; i < 600; i++) {
      if ((await listCrate(roomKeys.id)).some((x) => "c:" + x.id === c.id)) return c.id;
      await new Promise((r) => setTimeout(r, 200));
    }
    return null;
  } };
  requestAnimationFrame(frame);
  if (roomKeys && !deferRoom) await joinRoom(false);
}

/** Join the room in roomKeys: as a DJ with the key, as a listener without. */
async function joinRoom(justOpened: boolean): Promise<void> {
  if (!roomKeys) return;
  const s = new RoomSession(roomKeys, {
    decks,
    mixer,
    trackOn: (ch) => (loaded[ch] ? { id: loaded[ch]!.id, name: loaded[ch]!.name } : null),
    loadRemote,
    touchingMixer: () => mixerFingers > 0 || performance.now() - midiMixerAt < 300,
    changed: () => { refresh(); roomChrome(); },
    crateChanged: () => void refreshCrate(),
    chat: (line) => addChat(line),
    react: (e, self) => floatReaction(e, self),
  });
  session = s;
  $("main.deck").dataset.role = s.role;
  applyLayout();
  roomChrome();
  try {
    await s.start();
  } catch (e) {
    console.error(e);
    $("#roomChip").textContent = "can't reach the room";
    return;
  }
  if (s.role === "dj") selectDeck(s.home);
  applyLayout();
  void refreshCrate();
  s.setName(chatName());
  if (s.role === "listen") setInterval(nowPlayingChrome, 400);
  if (justOpened) openSheet();
}

/** iOS mutes Web Audio on the silent switch unless a media element is playing. */
function keepAudioAwake(): void {
  try {
    const rate = 8000, n = rate / 2;
    const bytes = new Uint8Array(44 + n);
    const v = new DataView(bytes.buffer);
    const s = (o: number, t: string) => [...t].forEach((ch, i) => v.setUint8(o + i, ch.charCodeAt(0)));
    s(0, "RIFF"); v.setUint32(4, 36 + n, true); s(8, "WAVE"); s(12, "fmt ");
    v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
    v.setUint32(24, rate, true); v.setUint32(28, rate, true); v.setUint16(32, 1, true); v.setUint16(34, 8, true);
    s(36, "data"); v.setUint32(40, n, true); bytes.fill(128, 44);
    const el = new Audio(URL.createObjectURL(new Blob([bytes], { type: "audio/wav" })));
    el.loop = true;
    el.setAttribute("playsinline", "");
    void el.play().catch(() => {});
  } catch {
    /* not needed on this phone */
  }
}

// ---------- screen ----------
/**
 * Three layouts, picked from the screen size (claude/amp.md, "Responsive"):
 * - phone: portrait phone. One deck at a time (A | B switch), DECK / MIX / BROWSE tabs.
 * - landscape: short landscape (phone on its side). Both decks side by side under
 *   both waveforms; the mixer is a tab because it can't fit beside them.
 * - booth: tablet or desktop. Deck A, mixer, deck B, like a real booth; BROWSE is a tab.
 * Every deck control exists once per deck; CSS shows what the layout needs.
 */
type Layout = "phone" | "landscape" | "booth";
let layout: Layout = "phone";
function pickLayout(): Layout {
  const w = innerWidth, h = innerHeight;
  if (w >= 760 && h >= 560) return "booth";
  if (w > h && w >= 600) return "landscape";
  return "phone";
}

// Logos are inline SVG (no <img>: touch rules). Dropbox glyph and Google Drive logo, used to name those sources.
const DROPBOX_ICON = `<svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true"><path fill="#0061FF" d="M6 1.807L0 5.629l6 3.822 6.001-3.822L6 1.807zM18 1.807l-6 3.822 6 3.822 6-3.822-6-3.822zM0 13.274l6 3.822 6.001-3.822L6 9.452l-6 3.822zM18 9.452l-6 3.822 6 3.822 6-3.822-6-3.822zM6 18.371l6.001 3.822 6-3.822-6-3.822L6 18.371z"/></svg>`;
const DRIVE_ICON = `<svg width="22" height="20" viewBox="0 0 87.3 78" aria-hidden="true"><path d="m6.6 66.85 3.85 6.65c.8 1.4 1.95 2.5 3.3 3.3l13.75-23.8h-27.5c0 1.55.4 3.1 1.2 4.5z" fill="#0066da"/><path d="m43.65 25-13.75-23.8c-1.35.8-2.5 1.9-3.3 3.3l-25.4 44a9.06 9.06 0 0 0 -1.2 4.5h27.5z" fill="#00ac47"/><path d="m73.55 76.8c1.35-.8 2.5-1.9 3.3-3.3l1.6-2.75 7.65-13.25c.8-1.4 1.2-2.95 1.2-4.5h-27.502l5.852 11.5z" fill="#ea4335"/><path d="m43.65 25 13.75-23.8c-1.35-.8-2.9-1.2-4.5-1.2h-18.5c-1.6 0-3.15.45-4.5 1.2z" fill="#00832d"/><path d="m59.8 53h-32.3l-13.75 23.8c1.35.8 2.9 1.2 4.5 1.2h50.8c1.6 0 3.15-.45 4.5-1.2z" fill="#2684fc"/><path d="m73.4 26.5-12.7-22c-.8-1.4-1.95-2.5-3.3-3.3l-13.75 23.8 16.15 28h27.45c0-1.55-.4-3.1-1.2-4.5z" fill="#ffba00"/></svg>`;
const CONTROLLER_ICON = `<svg width="20" height="14" viewBox="0 0 20 14" aria-hidden="true"><rect x="1" y="1" width="18" height="12" rx="3" fill="none" stroke="currentColor" stroke-width="1.6"/><circle cx="6" cy="7" r="2.6" fill="currentColor"/><circle cx="14" cy="7" r="2.6" fill="currentColor"/></svg>`;
const PERSON_ICON = `<svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="8" r="4" fill="none" stroke="currentColor" stroke-width="2"/><path d="M4 21c1.5-4 4.5-6 8-6s6.5 2 8 6" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>`;
const SEARCH_ICON = `<svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true"><circle cx="10.5" cy="10.5" r="6.5" fill="none" stroke="currentColor" stroke-width="2.2"/><path d="M15.5 15.5 21 21" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/></svg>`;
const NOTE_ICON = `<svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true"><path fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round" d="M9 18V5l12-2v13"/><circle cx="6" cy="18" r="3" fill="currentColor"/><circle cx="18" cy="16" r="3" fill="currentColor"/></svg>`;
const FOLDER_ICON = `<svg width="22" height="20" viewBox="0 0 24 22" aria-hidden="true"><path fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round" d="M2 4.5A1.5 1.5 0 0 1 3.5 3H9l2.2 2.6H20.5A1.5 1.5 0 0 1 22 7.1V18.5A1.5 1.5 0 0 1 20.5 20h-17A1.5 1.5 0 0 1 2 18.5Z"/></svg>`;
const FILES_ICON = `<svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true"><path fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round" d="M9 18V5l12-2v13"/><circle cx="6" cy="18" r="3" fill="currentColor"/><circle cx="18" cy="16" r="3" fill="currentColor"/></svg>`;
const PHONES_ICON = `<svg width="12" height="12" viewBox="0 0 24 24" aria-hidden="true"><path fill="none" stroke="currentColor" stroke-width="2.4" d="M4 15v-3a8 8 0 0 1 16 0v3"/><rect x="2.5" y="14" width="5" height="8" rx="1.5" fill="currentColor"/><rect x="16.5" y="14" width="5" height="8" rx="1.5" fill="currentColor"/></svg>`;

function head(ch: Ch): string {
  return `<div class="part head" data-ch="${ch}">
    <div class="headtop"><span class="mono small deckname">DECK ${ch.toUpperCase()}<span class="who" data-who></span></span><span class="lamp mono small" data-lamp>○ OFF AIR</span></div>
    <div class="trackrow">
      <div class="trackinfo"><div class="title muted" data-title>no track loaded</div><div class="mono small muted" data-times>--:--  --:--</div></div>
      <div class="bpmbox"><div class="bpm" data-bpm>---.-</div><div class="mono small muted"><span class="fg" data-key>--</span>  <span data-pitch>0.0%</span>  <button type="button" class="rangebtn" data-range title="tempo range">±8</button> <button type="button" class="mtbtn" data-mt aria-pressed="false" title="master tempo: change tempo without changing the key">MT</button> <button type="button" class="mtbtn gridbtn" data-gridedit aria-pressed="false" title="fix the beat grid">GRID</button></div></div>
    </div>
    <canvas class="overview" data-overview aria-label="deck ${ch.toUpperCase()} whole track; tap to move while paused"></canvas>
    <div class="gridbar" data-gridbar hidden>
      <button type="button" class="gb" data-g="left" title="move the grid earlier (hold)">◀ GRID</button>
      <button type="button" class="gb" data-g="right" title="move the grid later (hold)">GRID ▶</button>
      <button type="button" class="gb fg" data-g="auto" title="line the grid up with the kicks and transients of the whole track">AUTO</button>
      <button type="button" class="gb fg" data-g="one" title="the beat at the playhead is the 1 of a bar">SET 1 HERE</button>
      <button type="button" class="gb" data-g="slower" title="BPM −0.01 (hold)">BPM −</button>
      <button type="button" class="gb" data-g="faster" title="BPM +0.01 (hold)">BPM +</button>
      <button type="button" class="gb" data-g="half">÷2</button>
      <button type="button" class="gb" data-g="double">×2</button>
      <button type="button" class="gb" data-g="reset" title="back to amp's analysis">RESET</button>
      <span class="mono tiny muted gridhint">pause on a kick that starts a bar, then SET 1 HERE. the grid stays put around the playhead.</span>
    </div>
  </div>`;
}

function body(ch: Ch): string {
  return `<div class="part body" data-ch="${ch}">
    <div class="hotcues">${"ABCD".split("").map((l, i) => `<button type="button" class="hot" data-hot="${i}">${l}</button>`).join("")}</div>
    <div class="controls">
      <div class="left">
        <button type="button" class="round cue" data-cue>CUE</button>
        <button type="button" class="round play" data-play aria-label="play or pause deck ${ch.toUpperCase()}"><svg width="26" height="22" viewBox="0 0 26 22" aria-hidden="true"><path d="M2 2 L12 11 L2 20 Z"/><rect x="16" y="2" width="3" height="18"/><rect x="21" y="2" width="3" height="18"/></svg></button>
      </div>
      <canvas class="jog" data-jog aria-label="deck ${ch.toUpperCase()} jog wheel: top to scratch, ring to nudge"></canvas>
      <div class="right">
        <button type="button" class="mini vinyl" data-vinyl aria-label="jog mode: vinyl">VINYL</button>
        <button type="button" class="mini sync" data-sync>SYNC</button>
        <button type="button" class="mini glide" data-glide title="tempo transition: both decks move together from the tempo they share now to this track's own tempo, over 4 bars, staying in step">GLIDE</button>
        <div class="fader" data-tempo aria-label="deck ${ch.toUpperCase()} tempo"><span class="track"></span><span class="zero"></span><span class="knob"></span></div>
        <span class="mono tiny muted">TEMPO</span>
      </div>
    </div>
    <div class="loops"><span class="mono small muted">LOOP</span>${[1, 2, 4, 8].map((b) => `<button type="button" class="loopbtn" data-loop="${b}">${b}</button>`).join("")}</div>
  </div>`;
}

function strip(ch: Ch): string {
  const knob = (k: keyof ChannelState, label: string) =>
    `<div class="knobwrap"><canvas class="knob" data-ch="${ch}" data-knob="${k}" aria-label="${label} ${ch.toUpperCase()}"></canvas><span class="mono tiny muted">${label}</span></div>`;
  return `<div class="strip ${ch}">
    <span class="mono small deckname">DECK ${ch.toUpperCase()}</span>
    <div class="knobs">${knob("hi", "HI")}${knob("mid", "MID")}${knob("low", "LOW")}${knob("filter", "FILTER")}</div>
    <button type="button" class="pfl" data-pfl="${ch}" aria-label="cue deck ${ch.toUpperCase()} in the headphones">${PHONES_ICON}CUE</button>
    <div class="chan"><canvas class="meter" data-meter="${ch}"></canvas><div class="vfader" data-chfader="${ch}" aria-label="channel ${ch.toUpperCase()}"><span class="track"></span><span class="knob2"></span></div></div>
    <span class="mono tiny onair" data-onair="${ch}">ON AIR</span>
  </div>`;
}

/** Element inside one deck's panels. */
const inDeck = <T extends HTMLElement = HTMLElement>(ch: Ch, sel: string) => document.querySelector(`.part[data-ch="${ch}"] ${sel}`) as T;
const allInDeck = <T extends HTMLElement = HTMLElement>(ch: Ch, sel: string) => Array.from(document.querySelectorAll(`.part[data-ch="${ch}"] ${sel}`)) as T[];
const shown = (el: HTMLElement) => el.offsetWidth > 0;

function buildScreen(): void {
  app.innerHTML = `
<main class="deck" data-tab="DECK" data-cur="a" data-role="solo">
  <div class="top">
    <div class="brand"><span class="logo"><span data-lampmark>${lampSvg("lampmark", "amp: the lamp shows which deck is on air")}</span><span>amp</span></span><button type="button" class="roomchip mono" id="roomChip" hidden></button></div>
    <button type="button" class="roomchip mono" id="midiChip" hidden>CONTROLLER</button>
    <button type="button" class="roomchip mono updatechip" id="updateChip" hidden title="a newer amp is out: reload to get it">NEW VERSION · RELOAD</button>
    <button type="button" class="roomchip mono" id="chatChip" hidden>CHAT</button>
    <button type="button" class="roomchip mono" id="keysChip" aria-label="keyboard shortcuts" title="keyboard shortcuts (?)">KEYS</button>
    <button type="button" class="acctchip" id="accountChip" aria-label="your account: sign in or out"><span class="avatar" data-avatar hidden></span><span class="mono" data-acctname>SIGN IN</span></button>
    <div class="deckswitch" role="group" aria-label="which deck the controls drive">
      <button type="button" class="ds a on" data-deck="a">A</button><button type="button" class="ds b" data-deck="b">B</button>
    </div>
    <nav class="tabs">
      <button type="button" class="tab on" data-tab="DECK">DECK</button>
      <button type="button" class="tab" data-tab="MIX">MIX</button>
      <button type="button" class="tab" data-tab="BROWSE">BROWSE</button>
    </nav>
    <span class="lamp mono small" id="lamp">○ OFF AIR</span>
  </div>
  ${head("a")}${head("b")}
  <section class="listenview" id="listenView">
    <div class="livebig mono"><span class="dot"></span><span id="listenStatus">connecting…</span></div>
    <div class="nowplaying">
      <span class="mono tiny muted">NOW PLAYING</span>
      <div class="nptitle" id="npTitle">waiting for the first track</div>
      <div class="npartist muted" id="npArtist"></div>
      <div class="mono small muted" id="npNext"></div>
    </div>
    <p class="muted small" id="listenNote">you hear the room ${LISTEN_DELAY / 1000} s behind the DJs, in step with everyone else listening.</p>
  </section>
  <section class="social" id="social">
    <div class="reactbar" role="group" aria-label="react">${REACTIONS.map((e) => `<button type="button" class="react" data-react="${e}" aria-label="react ${e}">${e}</button>`).join("")}</div>
    <div class="chatlog" id="chatLog" aria-live="polite"><p class="muted small chatempty">say hi. everyone in the room sees it, live; nothing is kept.</p></div>
    <form class="chatform" id="chatForm" autocomplete="off"><input id="chatInput" maxlength="240" placeholder="say something" aria-label="chat message" enterkeyhint="send"><button type="submit" class="btn ghost chatsend">SEND</button></form>
    <div class="mono tiny muted chatname">you're <button type="button" class="linkbtn" id="chatNameBtn"></button></div>
    <details class="tracklist" id="trackHistory"><summary class="mono tiny muted">PLAYED SO FAR</summary><ol id="historyList"></ol></details>
  </section>
  </section>
  <section class="waves"><div class="floaters" id="floaters" aria-hidden="true"></div>
    <div class="chatoverlay" id="chatOverlay" aria-live="polite"></div>
    <form class="djsay" id="djSay" hidden autocomplete="off"><input id="djSayInput" maxlength="240" placeholder="say something to the room · ↵ send · esc close" aria-label="chat message"></form>
    <canvas id="zoom" class="zoom" aria-label="both decks, zoomed to 8 beats"></canvas>
    <div class="phase"><span class="mono small muted">PHASE</span><canvas id="phase" class="phasebar"></canvas><span id="phaseText" class="mono small muted">—</span></div>
  </section>
  ${body("a")}${body("b")}
  <section id="mixView" class="mixview">
    <div class="strips">${strip("a")}${strip("b")}</div>
    <div class="xwrap">
      <div class="phones" role="group" aria-label="headphones">
        <span class="mono tiny muted plabel">${PHONES_ICON}PHONES</span>
        <div class="knobwrap"><canvas class="knob" data-phones="mix" aria-label="headphones: cue to master"></canvas><span class="mono tiny muted">CUE · MST</span></div>
        <div class="knobwrap"><canvas class="knob" data-phones="level" aria-label="headphones level"></canvas><span class="mono tiny muted">LEVEL</span></div>
        <div class="knobwrap"><button type="button" class="mini split" data-split aria-label="mono split: cue left, master right">SPLIT</button><span class="mono tiny muted">MONO</span></div>
      </div>
      <div class="row"><span class="mono small a">A</span><span class="mono tiny muted">CROSSFADER</span><span class="mono small b">B</span></div>
      <div class="xfader" id="xfader" aria-label="crossfader"><span class="track"></span><span class="zero"></span><span class="knob3"></span></div></div>
  </section>
  <section id="browseView" class="browseview">
    <div class="browsebar">
      <label class="searchbox">${SEARCH_ICON}<input type="search" id="search" placeholder="search title, artist, album, folder" autocomplete="off" autocapitalize="off" spellcheck="false" enterkeyhint="search" aria-label="search tracks"></label>
      <div class="adds">
        <button type="button" class="add" id="addFolder">${FOLDER_ICON}<span>folder</span></button>
        <button type="button" class="add" id="addFile" title="single tracks, or a rekordbox collection (.xml) for its cues and grids">${FILES_ICON}<span>tracks</span></button>
        <button type="button" class="add" id="addDropbox" hidden>${DROPBOX_ICON}<span>Dropbox</span></button>
        <button type="button" class="add" id="addDrive" hidden>${DRIVE_ICON}<span>Drive</span></button>
        <button type="button" class="add" id="accountBtn">${PERSON_ICON}<span>account</span></button>
      </div>
    </div>
    <p class="muted small" id="browseNote"></p>
    <div class="cols mono tiny muted" role="group" aria-label="sort tracks"><span></span><button type="button" class="sorth" data-sort="title">TITLE</button><button type="button" class="sorth col" data-sort="artist">ARTIST</button><button type="button" class="sorth col" data-sort="album">ALBUM</button><button type="button" class="sorth num" data-sort="bpm">BPM</button><button type="button" class="sorth num" data-sort="key">KEY</button><button type="button" class="sorth num" data-sort="time">TIME</button><span></span></div>
    <div id="list" class="list"></div>
    <input type="file" id="file" accept="audio/*,.xml" multiple hidden>
    <input type="file" id="folderInput" multiple webkitdirectory hidden>
  </section>
  <div class="sheet" id="sheet" hidden role="dialog" aria-label="room">
    <div class="sheetcard">
      <div class="row"><span class="logo">room</span><button type="button" class="mini" id="sheetClose" aria-label="close">✕</button></div>
      <p class="muted small" id="sheetWho"></p>
      <div class="linkrow" id="djLinkRow">
        <div class="linktext"><span class="mono tiny muted">DJ LINK · for the other DJ only</span><span class="mono small" id="djLink"></span></div>
        <button type="button" class="mini wide" data-copy="dj">COPY</button><button type="button" class="mini wide" data-share="dj">SHARE</button>
      </div>
      <div class="linkrow">
        <div class="linktext"><span class="mono tiny muted">LISTEN LINK · for everyone else</span><span class="mono small" id="listenLink"></span></div>
        <button type="button" class="mini wide" data-copy="listen">COPY</button><button type="button" class="mini wide" data-share="listen">SHARE</button>
      </div>
      <p class="mono tiny muted" id="copied"></p>
      <div class="modepick" id="modeRow" role="group" aria-label="what listeners can do">
        <span class="mono tiny muted">LISTENERS CAN</span>
        <div class="seg"><button type="button" class="segb" data-mode="all">chat and react</button><button type="button" class="segb" data-mode="react">react only</button><button type="button" class="segb" data-mode="off">just listen</button></div>
      </div>
      <button type="button" class="btn ghost" id="leave">leave the room</button>
    </div>
  </div>
  <div class="sheet" id="accountSheet" hidden role="dialog" aria-label="account">
    <div class="sheetcard">
      <div class="row"><span class="logo">account</span><button type="button" class="mini" id="accountClose" aria-label="close">✕</button></div>
      <div id="accountBody"></div>
    </div>
  </div>
  <div class="sheet" id="keysSheet" hidden role="dialog" aria-label="keyboard shortcuts">
    <div class="sheetcard keyscard">
      <div class="row"><span class="logo">keyboard</span><button type="button" class="mini" id="keysClose" aria-label="close">✕</button></div>
      ${KEYS_SHEET}
    </div>
  </div>
  <div class="sheet" id="midiSheet" hidden role="dialog" aria-label="controller">
    <div class="sheetcard midicard">
      <div class="row"><span class="logo">controller</span><button type="button" class="mini" id="midiClose" aria-label="close">✕</button></div>
      <p class="muted small" id="midiNote"></p>
      <div id="midiDevices" class="mididevices"></div>
      <button type="button" class="btn fg" id="midiConnect" hidden>connect a controller</button>
      <div class="soundout" id="soundOut" hidden>
        <div class="row"><span class="mono small">SOUND OUT</span><span class="muted small" id="sinkName">this computer's sound setting</span></div>
        <p class="muted small" id="sinkNote">plugging in a controller can make it the computer's speaker. no headphones on it? play amp through the laptop instead.</p>
        <div id="sinkList" class="sinklist"></div>
        <button type="button" class="btn ghost" id="sinkPick">choose where amp plays</button>
      </div>
    </div>
  </div>
</main>`;

  // the tab buttons only: <main> carries data-tab too, and a press handler on it would swallow every click in the app
  $$("button[data-tab]").forEach((b) => press(b, () => { tab = b.dataset.tab as typeof tab; showTab(); }));
  wireZoom();
  wireKeys();
  wireSocial();
  watchForUpdates();
  $$("[data-deck]").forEach((b) => press(b, () => selectDeck(b.dataset.deck as Ch)));
  for (const ch of ["a", "b"] as Ch[]) {
    const d = () => decks[ch];
    // Touching a deck makes it the one SYNC, the phase meter and LOAD refer to.
    $$(`.part[data-ch="${ch}"]`).forEach((p) => p.addEventListener("pointerdown", () => { if (cur !== ch) selectDeck(ch); }, true));
    // In a room only the decks this phone plays answer (the partner's deck is theirs).
    const own = (fn: () => void) => () => { if (mine(ch)) fn(); };
    hold(inDeck(ch, "[data-cue]"), own(() => d().cueDown()), () => d().cueUp());
    press(inDeck(ch, "[data-play]"), own(() => d().playPause()));
    press(inDeck(ch, "[data-sync]"), own(() => sync(ch)));
    press(inDeck(ch, "[data-glide]"), own(() => startGlide(ch)));
    press(inDeck(ch, "[data-vinyl]"), own(() => toggleVinyl(ch)));
    $$<HTMLElement>(`.head[data-ch="${ch}"] [data-mt]`).forEach((b) => press(b, own(() => toggleMasterTempo(ch))));
    $$<HTMLElement>(`.head[data-ch="${ch}"] [data-gridedit]`).forEach((b) => press(b, () => { gridOpen[ch] = !gridOpen[ch]; refresh(); }));
    $$<HTMLElement>(`.head[data-ch="${ch}"] [data-g]`).forEach((b) => {
      const what = b.dataset.g as GridEdit;
      // Nudges and BPM steps repeat while held.
      let timer = 0;
      const stop = () => { clearInterval(timer); timer = 0; };
      b.addEventListener("pointerdown", (e) => {
        e.preventDefault();
        editGrid(ch, what, e.shiftKey);
        if (["left", "right", "slower", "faster"].includes(what)) { stop(); timer = window.setInterval(() => editGrid(ch, what, e.shiftKey), 70); }
      });
      b.addEventListener("pointerup", stop); b.addEventListener("pointerleave", stop); b.addEventListener("pointercancel", stop);
    });
    // Tempo range ±8 → ±16 → WIDE ±50 → ±8 (it won't narrow past where the fader is).
    $$<HTMLElement>(`.head[data-ch="${ch}"] [data-range]`).forEach((b) => press(b, own(() => {
      const d = decks[ch], ranges = [8, 16, 50];
      let next = ranges[(ranges.indexOf(d.tempoRange) + 1) % ranges.length];
      while (Math.abs(d.pitch) > next) next = ranges[ranges.indexOf(next) + 1] ?? 50;
      d.tempoRange = next;
      refresh();
    })));
    allInDeck(ch, "[data-hot]").forEach((b) => press(b, own(() => d().hotCue(Number(b.dataset.hot)))));
    allInDeck(ch, "[data-loop]").forEach((b) => press(b, own(() => d().toggleLoop(Number(b.dataset.loop)))));
    wireJog(inDeck<HTMLCanvasElement>(ch, "[data-jog]"), ch);
    drag(inDeck(ch, "[data-tempo]"), (_x, fy) => {
      if (!mine(ch)) return;
      let pct = (fy * 2 - 1) * decks[ch].tempoRange; // minus at the top, plus at the bottom, like a CDJ
      if (Math.abs(pct) < 0.15) pct = 0;
      d().setPitch(Math.round(pct * 10) / 10);
    });
    wireOverview(inDeck<HTMLCanvasElement>(ch, "[data-overview]"), ch);
  }
  // These open a system window (file picker, Dropbox, Google). Phones only allow that
  // after a finished tap, so they act on click, not on pointerdown.
  $("#addFile").addEventListener("click", () => $<HTMLInputElement>("#file").click());
  // A folder: Chrome and Edge on a computer remember it for next time; elsewhere the folder input lists it for this visit.
  $<HTMLButtonElement>("#addFolder").hidden = !canPickFolders();
  $("#addFolder").addEventListener("click", () => {
    if (canRememberFolders()) void pickFolder().then((h) => { if (h) { void saveFolder(h); void openFolder(h); } });
    else $<HTMLInputElement>("#folderInput").click();
  });
  for (const id of ["#file", "#folderInput"]) {
    $<HTMLInputElement>(id).addEventListener("change", (e) => {
      const input = e.target as HTMLInputElement;
      // A rekordbox collection (.xml) among them: its cues and grids, for the tracks it lists.
      for (const f of Array.from(input.files ?? [])) if (/\.xml$/i.test(f.name)) void importRekordbox(f);
      if (input.files?.length) addFound(fromInput(input.files), id === "#file" ? "file" : "folder");
      input.value = "";
    });
  }
  if (dropboxAvailable()) {
    const btn = $<HTMLButtonElement>("#addDropbox");
    btn.hidden = false;
    btn.addEventListener("click", () => chooseFromDropbox((f) => addPicked(f, "Dropbox")));
  }
  if (driveAvailable()) {
    const btn = $<HTMLButtonElement>("#addDrive");
    btn.hidden = false;
    btn.addEventListener("click", () => chooseFromDrive((f) => addPicked(f, "Google Drive")));
  }
  $<HTMLInputElement>("#search").addEventListener("input", () => renderList());
  $$<HTMLElement>(".sorth").forEach((h) => h.addEventListener("click", () => sortOn(h.dataset.sort as SortKey)));
  // The list: one handler for every row (a folder can list hundreds).
  const list = $("#list");
  list.addEventListener("pointerdown", (e) => {
    const b = (e.target as HTMLElement).closest<HTMLButtonElement>("[data-load],[data-remove]");
    if (!b || b.disabled) return;
    e.preventDefault();
    listAction(b);
  });
  list.addEventListener("click", (e) => {
    const b = (e.target as HTMLElement).closest<HTMLButtonElement>("[data-load],[data-remove],[data-reopen],[data-forget],[data-pick]");
    if (!b || b.disabled) return;
    if (b.dataset.reopen !== undefined || b.dataset.forget !== undefined || b.dataset.pick !== undefined) listAction(b); // pickers need the click // permission prompt: needs the click
    else if (e.detail === 0) listAction(b); // keyboard
  });
  // Mixer: knobs turn with an up/down drag; faders and crossfader follow the finger.
  $$<HTMLCanvasElement>("[data-knob]").forEach((k) => {
    const ch = k.dataset.ch as Ch, key = k.dataset.knob as keyof ChannelState;
    wireDial(k, () => mixer.state[ch][key], (v) => { if (!mixerOpen()) return; mixer.set(ch, key, v); session?.mixerTouched(); }, true);
  });
  wireDial($<HTMLCanvasElement>('[data-phones="mix"]'), () => mixer.phones.mix, (v) => mixer.setPhones("mix", v), true);
  wireDial($<HTMLCanvasElement>('[data-phones="level"]'), () => mixer.phones.level, (v) => mixer.setPhones("level", v), false);
  $$("[data-pfl]").forEach((b) => press(b, () => { mixer.toggleCue(b.dataset.pfl as Ch); refresh(); }));
  press($("[data-split]"), () => { mixer.toggleSplit(); refresh(); });
  $$("[data-chfader]").forEach((f) => drag(f, (_x, fy) => { if (!mixerOpen()) return; mixer.set(f.dataset.chfader as Ch, "fader", 1 - fy); session?.mixerTouched(); refresh(); }));
  drag($("#xfader"), (fx) => {
    if (!mixerOpen()) return;
    let v = fx * 2 - 1;
    if (Math.abs(v) < 0.04) v = 0;
    mixer.setX(v);
    session?.mixerTouched();
    refresh();
  });
  // While a finger is on a shared mixer control, this phone's touch is the newest: updates from the partner wait.
  const fingers = new Set<number>();
  const mixView = $("#mixView");
  mixView.addEventListener("pointerdown", (e) => {
    if ((e.target as HTMLElement).closest("[data-knob],[data-chfader],#xfader")) { fingers.add(e.pointerId); mixerFingers = fingers.size; }
  }, true);
  const lift = (e: PointerEvent) => { fingers.delete(e.pointerId); mixerFingers = fingers.size; };
  addEventListener("pointerup", lift, true);
  addEventListener("pointercancel", lift, true);
  // Room: the chip opens the sheet with the links; copy and share open system UI, so they act on click.
  $("#roomChip").addEventListener("click", openSheet);
  $("#sheetClose").addEventListener("click", () => { $("#sheet").hidden = true; });
  $("#sheet").addEventListener("click", (e) => { if (e.target === $("#sheet")) $("#sheet").hidden = true; });
  $$("[data-copy]").forEach((b) => b.addEventListener("click", () => void copyLink(b.dataset.copy as "dj" | "listen")));
  $$("[data-share]").forEach((b) => b.addEventListener("click", () => void shareLink(b.dataset.share as "dj" | "listen")));
  $("#leave").addEventListener("click", leaveRoom);
  // Controller: asking for MIDI shows the browser's permission prompt, so these act on click.
  $("#midiChip").addEventListener("click", () => { $("#midiSheet").hidden = false; midiChrome(); });
  $("#midiClose").addEventListener("click", closeMidiSheet);
  $("#midiSheet").addEventListener("click", (e) => { if (e.target === $("#midiSheet")) closeMidiSheet(); });
  $("#midiConnect").addEventListener("click", () => void midi?.connect());
  $("#sinkPick").addEventListener("click", () => void pickSink());
  const openAccount = () => { $("#accountSheet").hidden = false; void accountChrome(); };
  $("#accountBtn").addEventListener("click", openAccount);
  $("#accountChip").addEventListener("click", openAccount);
  $("#accountClose").addEventListener("click", () => { $("#accountSheet").hidden = true; });
  $("#accountSheet").addEventListener("click", (e) => { if (e.target === $("#accountSheet")) $("#accountSheet").hidden = true; });
  // The lamp and name go home (alone): to open a room or come back later.
  document.querySelector(".brand .logo")?.addEventListener("click", () => { if (!session) { saveSolo(); rememberMode(""); location.href = "/app"; } });
  midiChrome();
  addEventListener("resize", applyLayout);
  addEventListener("orientationchange", applyLayout);
  applyLayout();
  selectDeck("a");
}

/** Decks, mixer and library all on one screen (no DECK / BROWSE switching). */
let one = false;
const libraryShown = () => tab === "BROWSE" || one;

function applyLayout(): void {
  const next = pickLayout();
  const main = $("main.deck");
  if (!main) return;
  layout = next;
  main.dataset.layout = layout;
  // A laptop or bigger: one screen, as in rekordbox's performance view: both decks, the mixer between them, the library below.
  // (Listeners have no decks to play: their page is its own, narrower layout.)
  one = layout === "booth" && innerWidth >= 1180 && innerHeight >= 780 && main.dataset.role !== "listen";
  main.dataset.one = one ? "1" : "";
  if (layout === "booth" && tab === "MIX") tab = "DECK"; // the mixer is always out in the booth
  midiChrome();
  showTab();
}

function selectDeck(ch: Ch): void {
  cur = ch;
  $("main.deck").dataset.cur = ch;
  $$("[data-deck]").forEach((b) => b.classList.toggle("on", b.dataset.deck === ch));
  if (libraryShown()) renderList();
  refresh();
}

function showTab(): void {
  $("main.deck").dataset.tab = tab;
  $$(".tab").forEach((t) => t.classList.toggle("on", t.dataset.tab === tab));
  $("#browseNote").textContent = session
    ? "LOAD sends one of your tracks to the room (20 MB at most) so your partner and the listeners hear it. tracks your partner played are listed too."
    : "";
  if (libraryShown()) {
    renderList();
    if (dropboxAvailable()) void preloadDropbox().catch(() => {});
    if (driveAvailable()) void preloadDrive().catch(() => {});
  }
  refresh();
}

// ---------- pointer helpers ----------
/** The zoomed waveform's lanes, top to bottom: phone has the deck you drive on top, wider screens A over B, like rekordbox. */
function zoomLanes(): [Ch, number][] {
  return layout === "phone" ? [[cur, 0.56], [other(cur), 0.44]] : [["a", 0.5], ["b", 0.5]];
}

/**
 * The zoomed waveform is touchable, as in rekordbox and on a CDJ's screen: a
 * finger on a lane grabs that deck's track. Paused, the track follows the
 * finger (frame search). Playing, dragging nudges it ahead or back, through the
 * deck's own jog, so it acts exactly like the wheel. Tapping a lane selects that deck.
 */
function wireZoom(): void {
  const c = $<HTMLCanvasElement>("#zoom");
  let ch: Ch | null = null, lastX = 0, lastT = 0;
  c.addEventListener("pointerdown", (e) => {
    const r = c.getBoundingClientRect();
    let y = (e.clientY - r.top) / r.height, pick: Ch | null = null;
    for (const [lc, w] of zoomLanes()) { if (y < w) { pick = lc; break; } y -= w; }
    if (!pick || !mine(pick)) return;
    if (cur !== pick) selectDeck(pick);
    if (!jogs[pick].down(true)) return;
    e.preventDefault();
    capture(c, e);
    ch = pick; lastX = e.clientX; lastT = performance.now();
  });
  c.addEventListener("pointermove", (e) => {
    if (!ch) return;
    const d = decks[ch], lead = decks[zoomLanes()[0][0]];
    const now = performance.now(), dt = Math.max(0.004, (now - lastT) / 1000);
    const beat = lead.grid ? 60 / lead.grid.bpm : 0.5;
    // Seconds of this deck's track across the whole width, as drawZoom lays it out.
    const span = ((8 * beat) / Math.max(0.5, lead.tempoRate)) * d.tempoRate;
    const seconds = (-(e.clientX - lastX) / c.getBoundingClientRect().width) * span;
    lastX = e.clientX; lastT = now;
    jogs[ch].move(seconds / SECONDS_PER_TURN, dt);
  });
  const release = () => { if (ch) { jogs[ch].up(); ch = null; } };
  c.addEventListener("pointerup", release);
  c.addEventListener("pointercancel", release);
  c.addEventListener("lostpointercapture", release);
}

function capture(el: HTMLElement, e: PointerEvent): void {
  try { el.setPointerCapture(e.pointerId); } catch { /* pointer already gone */ }
}

/** A button that acts the moment the finger lands. */
function press(el: HTMLElement, fn: () => void): void {
  el.addEventListener("pointerdown", (e) => {
    if ((el as HTMLButtonElement).disabled) return;
    e.preventDefault();
    fn();
  });
  el.addEventListener("click", (e) => { if (e.detail === 0) fn(); }); // keyboard
}

/** A button that matters while held: down, then up or cancel. */
function hold(el: HTMLElement, down: () => void, up: () => void): void {
  let active = false;
  el.addEventListener("pointerdown", (e) => {
    e.preventDefault();
    capture(el, e);
    active = true;
    el.classList.add("held");
    down();
  });
  const release = () => {
    if (!active) return;
    active = false;
    el.classList.remove("held");
    up();
  };
  el.addEventListener("pointerup", release);
  el.addEventListener("pointercancel", release);
  el.addEventListener("lostpointercapture", release);
}

/** A control that follows the finger: fx/fy are 0..1 across its travel. */
function drag(el: HTMLElement, fn: (fx: number, fy: number) => void): void {
  const at = (e: PointerEvent) => {
    const r = el.getBoundingClientRect();
    const fx = Math.max(0, Math.min(1, (e.clientX - r.left - 12) / (r.width - 24)));
    const fy = Math.max(0, Math.min(1, (e.clientY - r.top - 12) / (r.height - 24)));
    fn(fx, fy);
  };
  el.addEventListener("pointerdown", (e) => { e.preventDefault(); capture(el, e); at(e); });
  el.addEventListener("pointermove", (e) => { if (el.hasPointerCapture(e.pointerId)) at(e); });
}

/** Knob: drag up to turn right, down to turn left; centre knobs snap to the middle. */
function wireDial(c: HTMLCanvasElement, get: () => number, set: (v: number) => void, snapToMiddle: boolean): void {
  let startY = 0, startV = 0;
  c.addEventListener("pointerdown", (e) => {
    e.preventDefault();
    capture(c, e);
    startY = e.clientY;
    startV = get();
  });
  c.addEventListener("pointermove", (e) => {
    if (!c.hasPointerCapture(e.pointerId)) return;
    let v = startV + (startY - e.clientY) / 120;
    if (snapToMiddle && Math.abs(v) < 0.05) v = 0;
    set(v);
    refresh();
  });
}

// ---------- jog: as on a CDJ (app/deck/jog.ts) ----------
function wireJog(c: HTMLCanvasElement, ch: Ch): void {
  let lastAngle = 0, lastT = 0, active = false;
  const angleOf = (e: PointerEvent) => {
    const r = c.getBoundingClientRect();
    return Math.atan2(e.clientX - (r.left + r.width / 2), -(e.clientY - (r.top + r.height / 2)));
  };
  c.addEventListener("pointerdown", (e) => {
    if (!mine(ch)) return;
    const r = c.getBoundingClientRect();
    const radius = Math.min(r.width, r.height) / 2;
    const onTop = Math.hypot(e.clientX - (r.left + r.width / 2), e.clientY - (r.top + r.height / 2)) < radius * TOP;
    if (!jogs[ch].down(onTop)) return;
    e.preventDefault();
    capture(c, e);
    active = true;
    lastAngle = angleOf(e);
    lastT = performance.now();
  });
  c.addEventListener("pointermove", (e) => {
    if (!active) return;
    const a = angleOf(e), now = performance.now();
    let da = a - lastAngle;
    if (da > Math.PI) da -= 2 * Math.PI;
    if (da < -Math.PI) da += 2 * Math.PI;
    const dt = Math.max(0.004, (now - lastT) / 1000);
    lastAngle = a; lastT = now;
    jogs[ch].move(da / (2 * Math.PI), dt);
  });
  const release = () => {
    if (!active) return;
    active = false;
    jogs[ch].up();
  };
  c.addEventListener("pointerup", release);
  c.addEventListener("pointercancel", release);
  c.addEventListener("lostpointercapture", release);
}

function toggleVinyl(ch: Ch): void {
  jogs[ch].mode = jogs[ch].mode === "cdj" ? "vinyl" : "cdj";
  refresh();
}

function wireOverview(c: HTMLCanvasElement, ch: Ch): void {
  const d = () => decks[ch];
  const go = (e: PointerEvent) => {
    const r = c.getBoundingClientRect();
    d().seek(((e.clientX - r.left) / r.width) * d().duration);
  };
  c.addEventListener("pointerdown", (e) => {
    if (d().playing || !mine(ch)) return;
    e.preventDefault();
    capture(c, e);
    go(e);
  });
  c.addEventListener("pointermove", (e) => { if (c.hasPointerCapture(e.pointerId)) go(e); });
}

// ---------- tempo transition (GLIDE) ----------
// How DJs move between tracks of different tempos: the incoming track is first played at the
// outgoing one's tempo (SYNC), then both are moved together, a little at a time, to the incoming
// track's own tempo (a 123 into a 127 passes through 125 on the way). GLIDE does that move: over
// 4 bars, both decks follow one tempo curve, so they stay in step the whole way; a deck that
// isn't playing or isn't yours stays where it is.
const GLIDE_BARS = 4;
let glide: { ch: Ch; from: number; to: number; t0: number; dur: number; follow: boolean; ratio: number } | null = null;

function startGlide(ch: Ch): void {
  const me = decks[ch], them = decks[other(ch)];
  if (!me.grid || !me.buf) { flashDeck(ch, "load a track with a beat grid first"); return; }
  if (glide?.ch === ch) { glide = null; flashDeck(ch, "glide stopped"); refresh(); return; }
  const from = tempoOf(me), to = me.grid.bpm;
  if (Math.abs(from - to) < 0.05) { flashDeck(ch, "already at its own tempo"); return; }
  const follow = them.playing && !!them.grid && mine(other(ch)) && Math.abs(tempoOf(them) * beatRatio(me, them) - from) < 0.2;
  const avg = (from + to) / 2;
  glide = { ch, from, to, t0: performance.now(), dur: (GLIDE_BARS * 4 * 60) / avg * 1000, follow, ratio: follow ? beatRatio(me, them) : 1 };
  flashDeck(ch, `gliding ${from.toFixed(1)} → ${to.toFixed(1)} BPM over ${GLIDE_BARS} bars${follow ? ", deck " + other(ch).toUpperCase() + " with it" : ""}`);
  refresh();
}

function stepGlide(): void {
  const g = glide!;
  const me = decks[g.ch], them = decks[other(g.ch)];
  if (!me.grid) { glide = null; return; }
  const x = Math.min(1, (performance.now() - g.t0) / g.dur);
  const s = x * x * (3 - 2 * x);
  const bpm = g.from + (g.to - g.from) * s;
  const pitchFor = (d: Deck, target: number) => {
    const pct = (target / d.grid!.bpm - 1) * 100;
    while (Math.abs(pct) > d.tempoRange && d.tempoRange < 50) d.tempoRange = d.tempoRange === 8 ? 16 : 50;
    return Math.round(pct * 1000) / 1000;
  };
  if (mine(g.ch)) me.setPitch(pitchFor(me, bpm));
  if (g.follow && them.playing && them.grid && mine(other(g.ch))) them.setPitch(pitchFor(them, bpm / g.ratio));
  if (x >= 1) { glide = null; refresh(); }
}

// ---------- sync and phase ----------
/** Where a deck is within its beat, 0..1, and how long its beat lasts in real time. */
function beatPhase(d: Deck): { phase: number; beats: number; beatSec: number } | null {
  if (!d.buf || !d.grid) return null;
  const beat = 60 / d.grid.bpm;
  const x = (d.position() - d.grid.first) / beat;
  return { phase: x - Math.floor(x), beats: x, beatSec: beat / d.rate };
}

const tempoOf = (d: Deck) => (d.grid ? d.grid.bpm * (1 + d.pitch / 100) : 0);
/**
 * Half time and double time: a 162 track against an 81 or a 98 against a 196 are
 * in step when every beat of one lands on every other beat of the other. The
 * ratio (1, 2 or ½) of this deck's beats to the other's that's closest to how they play now.
 */
function beatRatio(me: Deck, them: Deck): number {
  const m = tempoOf(me), t = tempoOf(them);
  if (!m || !t) return 1;
  return [1, 2, 0.5].reduce((best, r) => (Math.abs(Math.log(m / (t * r))) < Math.abs(Math.log(m / (t * best))) ? r : best), 1);
}
/** The other deck's place in the bar, counted in this deck's beats (0..1). */
function theirPhase(b: { beats: number }, r: number): number {
  const x = b.beats * r;
  return x - Math.floor(x);
}

/** How far the other deck's beat is from this deck's, in ms (positive = other is late). */
function phaseMs(): number | null {
  const me = deck(), them = decks[other(cur)];
  if (!me.playing || !them.playing) return null;
  const a = beatPhase(me), b = beatPhase(them);
  if (!a || !b) return null;
  let d = a.phase - theirPhase(b, beatRatio(me, them));
  if (d > 0.5) d -= 1;
  if (d < -0.5) d += 1;
  return d * a.beatSec * 1000;
}

/** Match this deck's tempo to the other deck, then line its beat up with theirs. */
const hintAt: Partial<Record<Ch, number>> = {};

function sync(ch: Ch = cur): void {
  const me = decks[ch], them = decks[other(ch)];
  if (!me.grid || !them.grid || !them.buf) return;
  // Their tempo, or double or half of it (half time / double time): whichever the fader reaches with the least change.
  const theirs = tempoOf(them);
  // Past the fader's range, the range widens (±16, then WIDE ±50) as a DJ would switch it on a CDJ;
  // with MASTER TEMPO the key stays put however far it goes.
  const options = [1, 2, 0.5].map((r) => ({ r, pct: ((theirs * r) / me.grid!.bpm - 1) * 100 })).filter((o) => Math.abs(o.pct) <= 50);
  if (!options.length) { flashDeck(ch, `${Math.round(me.grid.bpm)} and ${Math.round(theirs)} BPM are too far apart to sync`); return; }
  const best = options.reduce((a, b) => (Math.abs(b.pct) < Math.abs(a.pct) ? b : a));
  while (Math.abs(best.pct) > me.tempoRange && me.tempoRange < 50) me.tempoRange = me.tempoRange === 8 ? 16 : 50;
  me.setPitch(Math.round(best.pct * 100) / 100);
  if (me.playing && them.playing) {
    const a = beatPhase(me)!, b = beatPhase(them)!;
    let d = theirPhase(b, best.r) - a.phase;
    if (d > 0.5) d -= 1;
    if (d < -0.5) d += 1;
    me.jump(me.position() + d * (60 / me.grid.bpm));
  }
}

// ---------- library ----------
// Your tracks: files, folders, Dropbox and Google Drive. They stay on this device
// and are read only to analyse or load them (a folder can hold hundreds); analyses
// are remembered on the device (app/library/store.ts). In a room the list also has
// the tracks your partner played; a track of yours goes into the room's crate when
// you LOAD it, so your partner and every listener can play it.

const fileName = (n: string) => n.replace(/\.[^.]+$/, "");

/** Add files found in a folder or picked one by one (a file already listed is skipped). */
function addFound(found: FoundFile[], source: string): void {
  const have = new Set(library.map((t) => t.key).filter(Boolean));
  for (const f of found) {
    const key = fileKey(f.name, f.size, f.modified);
    const known = library.find((t) => t.key === key && !t.read);
    if (known) {
      // Listed from your account (added on another device): now it's here too.
      known.read = () => f.read();
      known.status = "";
      known.path = f.path;
      continue;
    }
    if (have.has(key)) continue;
    have.add(key);
    const t: Track = { id: crypto.randomUUID(), name: fileName(f.name), source, path: f.path, size: f.size, key, read: () => f.read(), buffer: null, analysis: null, status: "", ref: source, added: Date.now() };
    library.push(t);
    remember(t);
  }
  renderList();
  void fillTags();
  void fillAnalyses();
  void fillKeeping();
}

/** Dropbox and Google Drive: listed at once, tags read from the first bytes, the files downloaded two at a time. */
function addPicked(f: PickedFile, source: string): void {
  const key = fileKey(f.name, f.size, 0);
  if (library.some((x) => x.key === key)) return;
  const t: Track = { id: crypto.randomUUID(), name: fileName(f.name), source, size: f.size, key, buffer: null, analysis: null, status: "", ref: f.ref, fetch: f.fetch, added: Date.now() };
  let bytes: Promise<Blob> | null = null;
  t.read = () => (bytes ??= downloads.run(() => f.fetch()).then((b) => new Blob([b])).catch((e) => { bytes = null; throw e; }));
  library.push(t);
  remember(t);
  renderList();
  void fillTags();
  void fillAnalyses();
  void fillKeeping();
}

/** At most `n` at a time. */
function limiter(n: number) {
  let active = 0;
  const waiting: (() => void)[] = [];
  return {
    async run<T>(job: () => Promise<T>): Promise<T> {
      if (active >= n) await new Promise<void>((r) => waiting.push(r));
      active++;
      try { return await job(); } finally { active--; waiting.shift()?.(); }
    },
  };
}
const downloads = limiter(2);

// ---------- what a file says about itself ----------
let tagging = false;
/** Cover, artist, title, BPM and key from each new track's own tags, a few at a time. */
async function fillTags(): Promise<void> {
  if (tagging) return;
  tagging = true;
  try {
    for (;;) {
      const batch = library.filter((t) => (!t.tagged || (t.tagsV ?? 1) < TAGS_VERSION) && (t.read || t.fetch) && !t.id.startsWith("c:")).slice(0, 4);
      if (!batch.length) break;
      await Promise.all(batch.map(async (t) => {
        t.tagged = true;
        const tags = await readTags((n) => t.fetch && !t.kept ? t.fetch([0, Math.min(n, t.size || n)]) : t.read!().then((b) => b.slice(0, n).arrayBuffer()), t.size ?? 0);
        if (tags.title) t.title = tags.title;
        if (tags.artist) t.artist = tags.artist;
        if (tags.album) t.album = tags.album;
        if (tags.bpm) t.tagBpm = tags.bpm;
        if (tags.key) t.tagKey = tags.key;
        if (tags.duration) t.tagDur = tags.duration;
        if (tags.cover && !t.cover) t.cover = await thumbnail(tags.cover);
        // Hot cues set in Serato come with the track, onto pads A–D (pads 1–4 there), unless
        // you've set your own here. Serato's 5–8 have no pad on amp.
        if (tags.hotCues && !(t.hot ?? []).some((h) => h !== null && h !== undefined)) {
          const hot: (number | null)[] = [null, null, null, null];
          for (const c of tags.hotCues) if (c.pad < 4) hot[c.pad] = c.at;
          if (hot.some((h) => h !== null)) {
            t.hot = hot;
            for (const ch of ["a", "b"] as Ch[]) if ((loaded[ch] === t || (t.twin && loaded[ch] === t.twin)) && !decks[ch].hotCues.some((h) => h !== null)) { decks[ch].hotCues = [...hot]; decks[ch].onChange(); }
          }
        }
        t.tagsV = TAGS_VERSION;
        remember(t);
        applyRekordbox(t);
      }));
      renderList();
    }
  } finally {
    tagging = false;
  }
}

// ---------- kept on this device ----------
/** The library entry for a track of yours, kept between visits (app/library/store.ts). */
function remember(t: Track): void {
  if (!t.key || t.id.startsWith("c:")) return;
  const rec: SavedTrack = {
    id: t.id, key: t.key, name: t.name, source: t.source, path: t.path, size: t.size, title: t.title, artist: t.artist, album: t.album,
    cover: t.cover, tagBpm: t.tagBpm, tagKey: t.tagKey, tagDur: t.tagDur, ref: t.ref, kept: t.kept, cue: t.cue, hot: t.hot, tagsV: t.tagsV, added: t.added ?? Date.now(),
  };
  void saveTrack(rec);
  t.updated = Date.now();
  schedulePush();
}

let keeping = false;
/** Copy each new track's audio into this browser's storage, one at a time, so a refresh finds it again. */
async function fillKeeping(): Promise<void> {
  if (keeping) return;
  keeping = true;
  try {
    for (;;) {
      const t = library.find((x) => x.read && !x.kept && !x.id.startsWith("c:") && !x.keepFailed);
      if (!t) break;
      try {
        const blob = await t.read!();
        if (await keep(t.id, blob)) {
          t.kept = true;
          t.read = async () => (await kept(t.id)) ?? blob;
          remember(t);
        } else t.keepFailed = true;
      } catch {
        t.keepFailed = true;
      }
    }
  } finally {
    keeping = false;
  }
}

/** Remove one of your tracks from amp (not from where it came from). */
function removeYours(t: Track): void {
  if (onDeck(t)) return;
  if (t.key) removed[t.key] = Date.now();
  schedulePush();
  library.splice(library.indexOf(t), 1);
  void dropTrack(t.id);
  void forgetKept(t.id);
  renderList();
}

// ---------- your account: the library on every device ----------
let account: Account = { signedIn: false };
/** Keys of tracks you removed, with when: so they go on every device. */
const removed: Record<string, number> = {};
let pushTimer = 0;

function schedulePush(): void {
  if (!account.signedIn) return;
  clearTimeout(pushTimer);
  pushTimer = window.setTimeout(() => void pushNow(), 2500);
}

function libraryDoc(): LibraryDoc {
  const tracks = library.filter((t) => t.key && !t.id.startsWith("c:")).map((t) => ({
    id: t.id, key: t.key!, name: t.name, source: t.source, path: t.path, size: t.size, title: t.title, artist: t.artist, album: t.album,
    cover: t.cover, tagBpm: t.tagBpm, tagKey: t.tagKey, tagDur: t.tagDur, ref: t.ref, cue: t.cue, hot: t.hot, added: t.added ?? 0, updated: t.updated ?? 0,
  }));
  return { rev: Date.now(), tracks, removed };
}

async function pushNow(): Promise<void> {
  if (!account.signedIn) return;
  if (!(await pushLibrary(libraryDoc()))) setTimeout(schedulePush, 15000);
}

/** Bring in your account's library: tracks from other devices appear, newer cue points win, removals carry over. */
async function syncAccount(): Promise<void> {
  account = await whoAmI();
  accountBadge();
  if (!account.signedIn || !decks) return; // the home screen: the decks pull it in when they open
  const doc = await pullLibrary();
  if (!doc) return;
  for (const [k, at] of Object.entries(doc.removed ?? {})) removed[k] = Math.max(removed[k] ?? 0, at);
  for (const r of doc.tracks) {
    if (removed[r.key] && removed[r.key] >= (r.updated ?? 0)) continue;
    const here = library.find((t) => t.key === r.key);
    if (here) {
      if ((r.updated ?? 0) > (here.updated ?? 0)) {
        here.cue = r.cue; here.hot = r.hot;
        here.title ??= r.title; here.artist ??= r.artist; here.cover ??= r.cover;
        here.updated = r.updated;
        void saveTrack({ ...r, kept: here.kept });
      }
      continue;
    }
    const t: Track = { ...r, kept: false, buffer: null, analysis: null, status: "", tagged: true };
    if (r.ref?.startsWith("drive:")) {
      const id = r.ref.slice(6);
      t.fetch = (range) => driveFetch(id, range);
      let bytes: Promise<Blob> | null = null;
      t.read = () => (bytes ??= downloads.run(() => driveFetch(id)).then((b: ArrayBuffer) => new Blob([b])).catch((e) => { bytes = null; throw e; }));
    } else {
      t.status = "on another device: add it here to play it";
    }
    library.push(t);
    const a = await getAnalysis(r.key);
    if (a) t.analysis = a;
  }
  // Removed on another device: gone here too (unless it's on a deck).
  for (let i = library.length - 1; i >= 0; i--) {
    const t = library[i];
    if (t.key && removed[t.key] && removed[t.key] >= (t.updated ?? 0) && !onDeck(t) && !t.id.startsWith("c:")) {
      library.splice(i, 1);
      void dropTrack(t.id);
      void forgetKept(t.id);
    }
  }
  renderList();
  void fillAnalyses();
  void fillKeeping();
  void pushNow();
}

/** amp's own sign-in button: Google's window opens inside the tap. */
const G_ICON = `<svg width="18" height="18" viewBox="0 0 48 48" aria-hidden="true"><path fill="#FFC107" d="M43.6 20.5H42V20H24v8h11.3C33.7 32.7 29.2 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.3-.1-2.4-.4-3.5z"/><path fill="#FF3D00" d="m6.3 14.7 6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z"/><path fill="#4CAF50" d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2c-2 1.5-4.5 2.4-7.2 2.4-5.2 0-9.6-3.3-11.3-8l-6.5 5C9.5 39.6 16.2 44 24 44z"/><path fill="#1976D2" d="M43.6 20.5H42V20H24v8h11.3c-.8 2.2-2.2 4.2-4.1 5.6l6.2 5.2C37 39.2 44 34 44 24c0-1.3-.1-2.4-.4-3.5z"/></svg>`;
function signInButton(el: HTMLElement): void {
  el.innerHTML = `<button type="button" class="btn ghost gbtn">${G_ICON}<span>sign in with Google</span></button>`;
  void prepareGoogle();
  el.querySelector("button")!.addEventListener("click", async (e) => {
    const b = e.currentTarget as HTMLButtonElement;
    const token = await googleSignIn();
    if (!token) return;
    b.disabled = true;
    b.querySelector("span")!.textContent = "signing in…";
    await afterSignIn({ accessToken: token });
  });
}

async function afterSignIn(credential: string | { accessToken: string }): Promise<void> {
  try {
    account = await signIn(credential);
    await syncAccount();
    // Analyses done before signing in go up too.
    for (const t of library) if (t.key && t.analysis && !t.id.startsWith("c:")) await pushAnalysis(t.key, t.analysis);
  } catch (e) {
    account = { signedIn: false };
    flashNote((e as Error).message);
  }
  accountBadge();
  void accountChrome();
  void homeAccount();
}

// ---------- the beat grid, by hand ----------
// When amp's analysis puts the grid or the "1" in the wrong place, fix it as in
// rekordbox: move it, say where the 1 is, or change the BPM. Every change keeps the
// beat nearest the playhead where it is, so you fix it by ear and by eye at one spot.
type GridEdit = "left" | "right" | "one" | "slower" | "faster" | "half" | "double" | "reset" | "auto";
const gridOpen: Record<Ch, boolean> = { a: false, b: false };
function editGrid(ch: Ch, what: GridEdit, fine = false): void {
  const d = decks[ch], t = loaded[ch];
  if (!d.grid || !t || listening() || !mine(ch)) return;
  const src = t.twin && !t.read ? t.twin : t; // a room copy: the edit goes on your own track
  const a = src.analysis ?? t.analysis;
  if (what === "reset") {
    const orig = (a?.grid as (FittedGrid & { original?: Grid }) | null)?.original;
    if (!orig) return;
    applyGrid(ch, { ...a!.grid!, ...orig, edited: false, original: undefined });
    return;
  }
  if (what === "auto") {
    // The whole track's transients decide tempo and phase; the 1 stays on the same bar line.
    if (!d.buf || d.partial) { flashDeck(ch, "the whole track is still loading"); return; }
    const buf = d.buf, sr = buf.sampleRate, mono = new Float32Array(buf.length);
    for (let c = 0; c < buf.numberOfChannels; c++) { const x = buf.getChannelData(c); for (let i = 0; i < x.length; i++) mono[i] += x[i] / buf.numberOfChannels; }
    const old = d.grid;
    const fit = alignToTransients(mono, sr, old.bpm, old.first);
    const kick = kickPhase(mono, sr, fit.bpm);
    if (kick.clarity >= 3) fit.first = kick.phase;
    const p2 = 60 / fit.bpm, pos2 = d.position();
    // keep the 1 where it was nearest the playhead
    const oldPer = 60 / old.bpm, k = Math.round((pos2 - old.first) / oldPer), bar = (((k - old.downbeat) % 4) + 4) % 4;
    const oneAt = old.first + (k - bar) * oldPer;
    const downbeatNew = ((Math.round((oneAt - fit.first) / p2) % 4) + 4) % 4;
    const base = a?.grid ?? (old as FittedGrid);
    applyGrid(ch, { ...base, bpm: fit.bpm, first: fit.first, downbeat: downbeatNew, edited: true, unsure: false, original: (base as FittedGrid & { original?: Grid }).original ?? { bpm: old.bpm, first: old.first, downbeat: old.downbeat } });
    flashDeck(ch, `grid on the transients · ${fit.bpm} BPM`);
    return;
  }
  const g = d.grid, period = 60 / g.bpm, pos = d.position();
  const k = Math.round((pos - g.first) / period); // the beat at the playhead
  let bpm = g.bpm, first = g.first, downbeat = g.downbeat;
  const pivot = (newBpm: number, newK: number) => {
    const p2 = 60 / newBpm, at = g.first + k * period; // keep the beat at the playhead where it is
    bpm = newBpm;
    first = at - newK * p2;
    first -= Math.floor(first / p2) * p2;
    // ...and the 1 of its bar where it was.
    const barPos = (((k - g.downbeat) % 4) + 4) % 4;
    const one = g.first + (k - barPos) * period;
    downbeat = ((Math.round((one - first) / p2) % 4) + 4) % 4;
  };
  switch (what) {
    case "left": first -= fine ? 0.001 : 0.004; break;
    case "right": first += fine ? 0.001 : 0.004; break;
    case "slower": pivot(Math.round((g.bpm - (fine ? 0.001 : 0.01)) * 1000) / 1000, k); break;
    case "faster": pivot(Math.round((g.bpm + (fine ? 0.001 : 0.01)) * 1000) / 1000, k); break;
    case "half": pivot(g.bpm / 2, Math.round(k / 2)); break;
    case "double": pivot(g.bpm * 2, k * 2); break;
    case "one": {
      // A beat exactly at the playhead, and it is the 1.
      first = pos - Math.floor(pos / period) * period;
      const idx = Math.round((pos - first) / period);
      downbeat = ((idx % 4) + 4) % 4;
      break;
    }
  }
  const p = 60 / bpm;
  if (first < 0) { first += p; downbeat = (downbeat + 3) % 4; }
  if (first >= p) { first -= p; downbeat = (downbeat + 1) % 4; }
  const base = a?.grid ?? (g as FittedGrid);
  applyGrid(ch, { ...base, bpm: Math.round(bpm * 1000) / 1000, first, downbeat, edited: true, unsure: false, original: (base as FittedGrid & { original?: Grid }).original ?? { bpm: g.bpm, first: g.first, downbeat: g.downbeat } });
}
function applyGrid(ch: Ch, grid: FittedGrid & { original?: Grid }): void {
  const d = decks[ch], t = loaded[ch]!;
  d.grid = grid;
  d.onChange();
  for (const x of [t, t.twin].filter(Boolean) as Track[]) {
    if (!x.analysis) continue;
    x.analysis = { ...x.analysis, grid };
    if (x.key && !x.id.startsWith("c:")) {
      void putAnalysis(x.key, x.analysis);
      if (account.signedIn) void pushAnalysis(x.key, x.analysis);
    }
  }
  overviews[ch] = null;
  renderList();
  refresh();
}

// ---------- rekordbox: cues and grids from its collection XML ----------
let rekordbox: Map<string, RbTrack> = (() => {
  try { return new Map(JSON.parse(localStorage.getItem("amp.rekordbox") ?? "[]") as [string, RbTrack][]); } catch { return new Map(); }
})();
async function importRekordbox(file: File): Promise<void> {
  try {
    const found = parseRekordbox(await file.text());
    rekordbox = new Map([...rekordbox, ...found]);
    try { localStorage.setItem("amp.rekordbox", JSON.stringify([...rekordbox])); } catch { /* too big to keep: this session only */ }
    let matched = 0;
    for (const t of library) if (applyRekordbox(t)) matched++;
    const n = new Set(found.values()).size;
    flashNote(`rekordbox: ${n} tracks with cues or grids. ${matched} of them are here now; the rest get theirs when you add them.`);
    renderList();
    refresh();
  } catch (e) {
    flashNote((e as Error).message);
  }
}
/**
 * Put rekordbox's cues and grid on a track: hot cues and CUE unless you've set
 * your own here, and the grid unless you fixed it here by hand. True if it matched.
 */
function applyRekordbox(t: Track): boolean {
  if (t.id.startsWith("c:") || !rekordbox.size) return false;
  const r = rekordbox.get(rbKey(t.name, t.size)) ?? rekordbox.get(rbKey(t.name));
  if (!r) return false;
  let changed = false;
  if (r.hot.some((h) => h !== null) && !(t.hot ?? []).some((h) => h !== null && h !== undefined)) { t.hot = [...r.hot]; changed = true; }
  if (r.cue !== undefined && !t.cue) { t.cue = r.cue; changed = true; }
  if (r.key && !t.tagKey) { t.tagKey = r.key; changed = true; }
  const g = t.analysis?.grid;
  if (r.bpm && r.first !== undefined && t.analysis && (!g?.edited || (g as FittedGrid & { from?: string }).from === "rekordbox") && !(g && g.bpm === r.bpm && Math.abs(g.first - r.first) < 1e-4)) {
    const period = 60 / r.bpm;
    const shift = Math.floor(r.first / period);
    const first = r.first - shift * period; // the earliest beat
    // The beat rekordbox named is now beat number `shift`; it sits at barBeat in its bar.
    const downbeat = (((shift - (r.barBeat ?? 0)) % 4) + 4) % 4;
    const grid = { ...(g ?? { fit: 1, confidence: 5 }), bpm: r.bpm, first, downbeat, unsure: false, edited: true, from: "rekordbox", original: g ? { bpm: g.bpm, first: g.first, downbeat: g.downbeat } : undefined } as unknown as FittedGrid;
    t.analysis = { ...t.analysis, grid };
    if (t.key) void putAnalysis(t.key, t.analysis);
    for (const ch of ["a", "b"] as Ch[]) if (loaded[ch] === t || (t.twin && loaded[ch] === t.twin)) { decks[ch].grid = grid; overviews[ch] = null; }
    changed = true;
  }
  if (changed) {
    for (const ch of ["a", "b"] as Ch[]) if ((loaded[ch] === t || (t.twin && loaded[ch] === t.twin)) && !decks[ch].hotCues.some((h) => h !== null) && t.hot) decks[ch].hotCues = [...t.hot];
    remember(t);
  }
  return true;
}

// ---------- a newer amp ----------
// A page left open keeps running the old code. Every few minutes (and on coming
// back to the tab) amp asks whether app.js changed, and if so offers a reload:
// a chip, never on its own, because a DJ may be mid-mix.
function watchForUpdates(): void {
  let first = "";
  const check = async () => {
    try {
      const r = await fetch("/app.js", { method: "HEAD", cache: "no-store" });
      const tag = r.headers.get("etag") ?? r.headers.get("last-modified") ?? "";
      if (!tag) return;
      if (!first) { first = tag; return; }
      if (tag !== first) document.querySelector<HTMLElement>("#updateChip")!.hidden = false;
    } catch { /* offline */ }
  };
  void check();
  setInterval(check, 5 * 60_000);
  document.addEventListener("visibilitychange", () => { if (!document.hidden) void check(); });
  $("#updateChip").addEventListener("click", () => location.reload());
}

// ---------- the room's chat, reactions, now playing and tracklist ----------
const chatLines: ChatLine[] = [];
let lastFloat = 0;
/** Your name in the chat: one you picked, else your account's first name, else a guest number kept on this device. */
function chatName(): string {
  try {
    const n = localStorage.getItem("amp.name");
    if (n) return n;
    if (account.signedIn && account.name) return account.name.split(" ")[0];
    if (session?.role === "dj") return `DJ ${session.home.toUpperCase()}`;
    let g = localStorage.getItem("amp.guest");
    if (!g) { g = `guest ${Math.floor(1000 + Math.random() * 9000)}`; localStorage.setItem("amp.guest", g); }
    return g;
  } catch {
    return account.name?.split(" ")[0] || "guest";
  }
}
let naming = false;
function addChat(line: ChatLine): void {
  chatLines.push(line);
  if (chatLines.length > 200) chatLines.shift();
  const log = document.querySelector("#chatLog");
  if (!log) return;
  log.querySelector(".chatempty")?.remove();
  const p = document.createElement("p");
  p.className = "chatline" + (line.dj ? " dj" : "") + (line.self ? " self" : "");
  p.innerHTML = `<span class="who mono">${escapeHtml(line.dj && !/^DJ\b/.test(line.name) ? `${line.name} · DJ` : line.name)}</span> ${escapeHtml(line.text)}`;
  log.appendChild(p);
  while (log.children.length > 200) log.firstElementChild!.remove();
  log.scrollTop = log.scrollHeight;
  // DJs: like a stream overlay, over the waveforms. Lines fade on their own; nothing to open or close.
  if (session?.role === "dj") {
    const ov = document.querySelector("#chatOverlay");
    if (ov) {
      const q = document.createElement("p");
      q.className = "ovline" + (line.dj ? " dj" : "") + (line.self ? " self" : "");
      q.innerHTML = `<span class="who mono">${escapeHtml(line.name)}</span> ${escapeHtml(line.text)}`;
      ov.appendChild(q);
      while (ov.children.length > 6) ov.firstElementChild!.remove();
      setTimeout(() => q.classList.add("gone"), 12_000);
      setTimeout(() => q.remove(), 13_000);
    }
  }
}
/** DJs reply from the keyboard: ↵ opens a line over the waveforms, ↵ sends, esc closes. */
function openDjSay(): void {
  if (session?.role !== "dj" || session.mode !== "all") return;
  const f = $("#djSay");
  f.hidden = false;
  $<HTMLInputElement>("#djSayInput").focus();
}
function closeDjSay(): void {
  const f = document.querySelector<HTMLElement>("#djSay");
  if (!f) return;
  f.hidden = true;
  $<HTMLInputElement>("#djSayInput").value = "";
  $<HTMLInputElement>("#djSayInput").blur();
}
/** A reaction floats up over the waveforms, for everyone. */
function floatReaction(e: string, self: boolean): void {
  const box = document.querySelector<HTMLElement>("#floaters");
  // However big the crowd: at most a few at a time, a beat apart, so the DJ sees the mood without the noise.
  if (!box || box.childElementCount >= 14 || (!self && performance.now() - lastFloat < 60)) return;
  lastFloat = performance.now();
  const el = document.createElement("span");
  el.className = "floater" + (self ? " self" : "");
  el.textContent = e;
  el.style.left = `${8 + Math.random() * 84}%`;
  el.style.setProperty("--drift", `${Math.round((Math.random() - 0.5) * 60)}px`);
  box.appendChild(el);
  setTimeout(() => el.remove(), 2600);
}
function chatChrome(): void {
  const chip = document.querySelector<HTMLElement>("#chatChip");
  if (!chip) return;
  const mode = session?.mode ?? "all";
  // What the room allows decides what's on screen.
  $("main.deck").dataset.social = session ? mode : "";
  $$<HTMLElement>("[data-mode]").forEach((b) => { const on = b.dataset.mode === mode; b.classList.toggle("on", on); b.setAttribute("aria-pressed", String(on)); });
  $("#modeRow").hidden = session?.role !== "dj";
  chip.hidden = session?.role !== "dj" || mode !== "all";
  chip.textContent = "↵ CHAT";
  const nb = document.querySelector("#chatNameBtn");
  if (nb) nb.textContent = `${chatName()} · change`;
}
function wireSocial(): void {
  const main = $("main.deck");
  // A tap anywhere on the chat box puts the caret in it, whatever the browser thinks of the page around it.
  $("#chatForm").addEventListener("pointerup", (e) => {
    const input = $<HTMLInputElement>("#chatInput");
    if ((e.target as HTMLElement).closest(".chatsend") || document.activeElement === input) return;
    input.focus();
  });
  $("#chatForm").addEventListener("submit", (e) => {
    e.preventDefault();
    const input = $<HTMLInputElement>("#chatInput");
    const text = input.value.trim();
    if (!text || !session) return;
    if (naming) {
      // Renaming: what's typed is the new name.
      try { localStorage.setItem("amp.name", text.slice(0, 24)); } catch { /* storage off */ }
      session.setName(text.slice(0, 24));
      naming = false;
      input.placeholder = "say something";
      input.value = "";
      chatChrome();
      return;
    }
    session.say(text);
    input.value = "";
  });
  $$<HTMLElement>("[data-react]").forEach((b) => press(b, () => {
    if (!session || session.reactWait() > 0) return;
    session.react(b.dataset.react!);
    // Out of reactions for a moment: the buttons rest until the next one is ready, and show it.
    const wait = session.reactWait();
    if (wait > 0) {
      const bar = $(".reactbar");
      bar.classList.add("cooling");
      bar.style.setProperty("--cool", `${wait}ms`);
      setTimeout(() => bar.classList.remove("cooling"), wait);
    }
  }));
  $("#chatNameBtn").addEventListener("click", askName);
  $("#historyList").addEventListener("click", (e) => {
    const b = (e.target as HTMLElement).closest<HTMLElement>("[data-find]");
    if (b) window.open(`https://open.spotify.com/search/${encodeURIComponent(b.dataset.find!.replace(/\s*\(.*?\)\s*/g, " "))}`, "_blank", "noopener");
  });
  $$<HTMLElement>("[data-mode]").forEach((b) => b.addEventListener("click", () => void session?.setMode(b.dataset.mode as SocialMode)));
  $("#chatChip").addEventListener("click", openDjSay);
  $("#djSay").addEventListener("submit", (e) => {
    e.preventDefault();
    const v = $<HTMLInputElement>("#djSayInput").value.trim();
    if (v) session?.say(v);
    closeDjSay();
  });
  $("#djSayInput").addEventListener("keydown", (e) => { if (e.key === "Escape") { e.preventDefault(); closeDjSay(); } });
  $("#djSayInput").addEventListener("blur", () => { if (!$<HTMLInputElement>("#djSayInput").value) $("#djSay").hidden = true; });
  chatChrome();
}
function askName(): void {
  naming = true;
  const input = $<HTMLInputElement>("#chatInput");
  input.value = "";
  input.placeholder = "your name in the chat, then SEND";
  input.focus();
}

/** What a listener hears now: the track on air (both while they cross), what's next, and what played. */
const played: { name: string; at: number }[] = [];
let lastOnAir = "";
function nowPlayingChrome(): void {
  if (session?.role !== "listen") return;
  const label = (n: string) => { const i = n.indexOf(" - "); return i > 0 ? { artist: n.slice(0, i), title: n.slice(i + 3) } : { artist: "", title: n }; };
  const playing = (["a", "b"] as Ch[]).filter((ch) => loaded[ch] && decks[ch].playing);
  const heard = playing.filter((ch) => mixer.onAir(ch));
  const on = heard.length ? heard : playing;
  const off = (["a", "b"] as Ch[]).find((ch) => loaded[ch] && !on.includes(ch));
  const names = on.map((ch) => loaded[ch]!.name);
  const key = names.join(" × ");
  const title = $("#npTitle"), artist = $("#npArtist"), next = $("#npNext");
  const set = (el: HTMLElement, v: string) => { if (el.textContent !== v) el.textContent = v; };
  const l = names.map(label);
  set(title, names.length ? l.map((x) => x.title).join("  ×  ") : "waiting for the first track");
  set(artist, l.map((x) => x.artist).filter(Boolean).join("  ×  "));
  set(next, off ? `UP NEXT · ${loaded[off]!.name}` : "");
  if (key && key !== lastOnAir) {
    for (const n of names) if (!played.some((h) => h.name === n)) {
      played.push({ name: n, at: Date.now() });
      const li = document.createElement("li");
      const time = new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
      li.innerHTML = `<span class="mono tiny muted">${time}</span> <span>${escapeHtml(n)}</span> <button type="button" class="linkbtn" data-find="${escapeHtml(n)}">find it</button>`;
      $("#historyList").appendChild(li);
    }
    lastOnAir = key;
    // The lock screen and Control Center show it too.
    if ("mediaSession" in navigator && names.length) {
      const l = label(names[names.length - 1]);
      try { navigator.mediaSession.metadata = new MediaMetadata({ title: l.title, artist: l.artist || "live on amp", album: "amp · live" }); } catch { /* not supported */ }
    }
  }
}

/** MASTER TEMPO for a deck; the choice is remembered for next time. */
function toggleMasterTempo(ch: Ch): void {
  const on = !decks[ch].masterTempo;
  void decks[ch].setMasterTempo(on).then(() => { decks[ch].onMotion(); refresh(); });
  try { localStorage.setItem("amp.mt", on ? "on" : "off"); } catch { /* private mode */ }
}

/** A short note in place of a deck's track title (why SYNC didn't, say). */
const deckNotes: Partial<Record<Ch, { text: string; until: number }>> = {};
function flashDeck(ch: Ch, text: string): void {
  deckNotes[ch] = { text, until: performance.now() + 3500 };
  refresh();
  setTimeout(refresh, 3600);
}

function flashNote(note: string): void {
  const el = document.querySelector("#browseNote");
  if (el) { el.textContent = note; setTimeout(() => { if (el.textContent === note) el.textContent = ""; }, 5000); }
}

function accountBadge(): void {
  const b = document.querySelector("#accountBtn span");
  const first = (account.name?.split(" ")[0] || "signed in").slice(0, 12);
  if (b) b.textContent = account.signedIn ? first : "account";
  document.querySelector("#accountBtn")?.classList.toggle("on", account.signedIn);
  // Top right: who's signed in, one tap from signing out (or in).
  const chip = document.querySelector<HTMLElement>("#accountChip");
  if (chip) {
    chip.classList.toggle("on", account.signedIn);
    chip.querySelector("[data-acctname]")!.textContent = account.signedIn ? first : "SIGN IN";
    const av = chip.querySelector<HTMLElement>("[data-avatar]")!;
    av.hidden = !account.signedIn;
    av.textContent = account.picture ? "" : first.slice(0, 1).toUpperCase();
    av.style.backgroundImage = account.picture ? `url("${account.picture.replace(/"/g, "")}")` : "";
  }
}

async function accountChrome(): Promise<void> {
  const body = document.querySelector<HTMLElement>("#accountBody");
  if (!body || $("#accountSheet").hidden) return;
  if (account.signedIn) {
    const n = library.filter((t) => t.key && !t.id.startsWith("c:")).length;
    body.innerHTML = `<p>signed in as <b>${escapeHtml(account.name || "you")}</b>.</p>
      <p class="muted small">your library (${n} track${n === 1 ? "" : "s"}), covers, cue points and analyses are in your account, on every device you sign in on. audio stays where it is: tracks from Google Drive play on any device once you tap Drive there; tracks from a device play on that device, or on another once you add the same file there.</p>
      <button type="button" class="btn ghost" id="signOut">sign out</button>
      <button type="button" class="btn ghost danger" id="deleteAccount">delete my account and its library</button>`;
    $("#signOut").addEventListener("click", async () => { await signOut(); account = { signedIn: false }; accountBadge(); void accountChrome(); });
    $("#deleteAccount").addEventListener("click", async (e) => {
      const b = e.currentTarget as HTMLButtonElement;
      if (b.dataset.sure !== "1") { b.dataset.sure = "1"; b.textContent = "tap again: this deletes your account's library for good (tracks on this device stay)"; return; }
      try { await deleteAccount(); account = { signedIn: false }; accountBadge(); void accountChrome(); } catch (err) { b.textContent = (err as Error).message; }
    });
  } else {
    body.innerHTML = `<p>sign in to keep your library on every device: tracks, covers, cue points and analyses.</p>
      <div id="gsiSheet"></div>
      <p class="muted small">amp only keeps your Google account id, name and picture, and your library's details. see <a href="/privacy" target="_blank" rel="noopener">privacy</a>.</p>`;
    signInButton($("#gsiSheet"));
  }
}

async function homeAccount(): Promise<void> {
  const el = document.querySelector<HTMLElement>("#homeAccount");
  if (!el) return;
  account = await whoAmI();
  if (account.signedIn) {
    el.innerHTML = `<p class="muted small homesigned">signed in as ${escapeHtml(account.name || "you")} · your library is on every device · <button type="button" class="linkbtn" id="homeSignOut">sign out</button></p>`;
    $("#homeSignOut").addEventListener("click", async () => { await signOut(); account = { signedIn: false }; accountBadge(); void homeAccount(); });
    return;
  }
  signInButton(el);
}

/** At start: your library as you left it, with the audio kept on this device. */
async function restoreLibrary(): Promise<void> {
  const saved = await savedTracks();
  for (const r of saved.sort((a, b) => a.added - b.added)) {
    if (library.some((t) => t.key === r.key)) continue;
    const t: Track = { ...r, buffer: null, analysis: null, status: "", tagged: true };
    if (r.kept) t.read = async () => { const f = await kept(r.id); if (!f) throw new Error("not on this device any more"); return f; };
    else if (r.ref?.startsWith("drive:")) {
      const id = r.ref.slice(6);
      t.fetch = (range) => driveFetch(id, range);
      let bytes: Promise<Blob> | null = null;
      t.read = () => (bytes ??= downloads.run(() => driveFetch(id)).then((b: ArrayBuffer) => new Blob([b])).catch((e) => { bytes = null; throw e; }));
    } else t.status = "not kept on this device: add it again";
    library.push(t);
    const a = await getAnalysis(r.key);
    if (a) t.analysis = a;
  }
  renderList();
  void fillAnalyses();
  void fillKeeping();
}

// ---------- folders ----------
/** Remembered folders this browser needs a tap to open again. */
const reopen: { name: string; handle: FileSystemDirectoryHandle }[] = [];

async function openFolder(h: FileSystemDirectoryHandle): Promise<void> {
  const i = reopen.findIndex((f) => f.name === h.name);
  if (i >= 0) reopen.splice(i, 1);
  $("#browseNote").textContent = `reading ${h.name}…`;
  try {
    addFound(await scanFolder(h, h.name), "folder");
  } catch { /* the folder went away */ }
  showTab();
}

/** At start: open remembered folders that still have permission, list the others with OPEN. */
async function restoreFolders(): Promise<void> {
  if (!canRememberFolders()) return;
  for (const f of await savedFolders()) {
    if (await folderAllowed(f.handle, false)) await openFolder(f.handle);
    else if (!reopen.some((x) => x.name === f.name)) reopen.push(f);
  }
  renderList();
}

// ---------- analysis and audio ----------
const onDeck = (t: Track) => (["a", "b"] as Ch[]).some((ch) => loaded[ch] === t || (t.twin && loaded[ch] === t.twin));
const durationOf = (t: Track) => t.buffer?.duration ?? t.crate?.dur ?? (t.analysis ? (t.analysis.bands.low.length * t.analysis.block) / t.analysis.sampleRate : t.tagDur ?? 0);

async function decode(t: Track): Promise<AudioBuffer> {
  const blob = await t.read!();
  return ctx.decodeAudioData(await blob.arrayBuffer());
}

let filling = false;
/** Tracks being analysed right now, whoever started it (the background queue, or loading onto a deck). */
const analysing = new Set<Track>();
/** Tries per track, so a crash is retried once and a file that can never be read isn't retried forever. */
const tries = new WeakMap<Track, number>();
/** Waiting for analysis: shown as such in the list. */
/** Made by this version of the analysis (an older one still shows, and is redone in the background). */
const current = (a: AnalysisResult | null | undefined) => !!a && a.v === ANALYSIS_VERSION;
const queued = (t: Track) => !!t.read && !current(t.analysis) && (tries.get(t) ?? 0) < 2 && !t.status.startsWith("this file");

/**
 * Analyse every track that has no analysis yet, one at a time, whatever screen is
 * showing; one seen before comes from the device's memory or the account. One
 * track going wrong never stops the rest, and the queue picks itself up again
 * (every few seconds, and when amp comes back to the front) if anything ever does.
 */
async function fillAnalyses(): Promise<void> {
  if (filling || !decks) return;
  filling = true;
  try {
    for (;;) {
      const t = library.find((x) => queued(x) && !analysing.has(x) && !/^(sending|reading|downloading|waiting|removing)/.test(x.status));
      if (!t) break;
      tries.set(t, (tries.get(t) ?? 0) + 1);
      try {
        const local = t.key ? await getAnalysis(t.key).catch(() => null) : null;
        const cached = current(local) ? local : t.key && account.signedIn ? await pullAnalysis(t.key).then((a) => (current(a) ? a : null)) : null;
        if (cached && t.key) void putAnalysis(t.key, cached).catch(() => {});
        if (cached) { t.analysis = cached; applyRekordbox(t); gridChanged(t); renderList(); continue; }
        let buf: AudioBuffer;
        try {
          buf = t.buffer ?? await decode(t);
        } catch {
          if ((tries.get(t) ?? 0) >= 2) { t.status = "this file can't be played"; renderList(); }
          continue;
        }
        if (onDeck(t)) t.buffer = buf;
        await analyseTrack(t, buf);
      } catch {
        // whatever it was, the next track goes on
      }
      renderList();
    }
  } finally {
    filling = false;
  }
}

/** A track's grid arrived: decks that hold it get it. */
function gridChanged(t: Track): void {
  for (const ch of ["a", "b"] as Ch[]) {
    if (loaded[ch] === t || (t.twin && loaded[ch] === t.twin)) {
      decks[ch].setGrid(t.analysis?.grid ?? null);
      overviews[ch] = null;
    }
  }
  if (t.twin && !t.twin.analysis) t.twin.analysis = t.analysis;
}

/** BPM, beat grid, key and waveform for a track, kept on the device for next time. */
async function analyseTrack(t: Track, buf: AudioBuffer): Promise<void> {
  if (current(t.analysis) || analysing.has(t)) return;
  analysing.add(t);
  t.status = "finding the BPM and beat grid…";
  renderList();
  try {
    const pcm = await toAnalysisPcm(buf);
    const handMade = t.analysis?.grid?.edited ? t.analysis.grid : null;
    const onDeckNow = onDeck(t) || (!!t.twin && onDeck(t.twin));
    t.analysis = await analyse(pcm, (stage) => {
      if (stage === "grid" && t.status.startsWith("finding")) { t.status = "finding the key…"; renderList(); }
    }, {
      urgent: onDeckNow,
      onWave: (bands) => {
        const wave: AnalysisResult = { grid: null, key: { name: "", code: "", strength: 0 }, bands, block: 128, sampleRate: 44100, ms: 0 };
        t.wave = wave;
        if (t.twin) t.twin.wave = wave;
        for (const ch of ["a", "b"] as Ch[]) if (loaded[ch] === t || (t.twin && loaded[ch] === t.twin)) overviews[ch] = null;
      },
    });
    t.wave = undefined;
    if (t.twin) t.twin.wave = undefined;
    if (handMade) t.analysis.grid = handMade; // your own grid wins over a new analysis
    else applyRekordbox(t); // or rekordbox's
    if (t.status.startsWith("finding")) t.status = "";
    if (t.key) void putAnalysis(t.key, t.analysis);
    if (t.key && account.signedIn && !t.id.startsWith("c:")) void pushAnalysis(t.key, t.analysis);
    gridChanged(t);
  } catch {
    // Retried once by the queue; after that the row says so.
    if (t.status.startsWith("finding")) t.status = (tries.get(t) ?? 0) >= 2 ? "couldn't find the BPM and key" : "";
  } finally {
    analysing.delete(t);
  }
  renderList();
  refresh();
}

// ---------- audio for a deck ----------
/**
 * A deck starts on the first 12 s of a track, which decode in a few tens of
 * milliseconds; 90 s follow, then the whole track, each swapped in where the deck
 * is (Deck.complete). Decoding a whole 7-minute MP3 takes seconds, more on a phone.
 * Formats that can't start from their first bytes (most M4A) decode whole.
 */
interface DeckAudio {
  first: AudioBuffer;
  full: Promise<AudioBuffer>;
  /** More of the track before all of it. */
  grow?: (f: (more: AudioBuffer) => void) => void;
  /** The track's real length, when only part of it is in. */
  duration?: number;
}

async function decodeFast(blob: Blob, duration: number): Promise<DeckAudio> {
  const whole = () => blob.arrayBuffer().then((b) => ctx.decodeAudioData(b));
  const upTo = async (seconds: number) => ctx.decodeAudioData(await blob.slice(0, Math.ceil((blob.size * seconds) / duration)).arrayBuffer());
  if (duration > 40 && blob.size > 256 * 1024) {
    try {
      const first = await upTo(12);
      if (first.duration > 5) {
        const growers: ((b: AudioBuffer) => void)[] = [];
        const full = (async () => {
          if (duration > 150) {
            try { const mid = await upTo(90); for (const g of growers) g(mid); } catch { /* straight to the whole track */ }
          }
          return whole();
        })();
        return { first, full, grow: (f) => growers.push(f), duration };
      }
    } catch { /* can't start from its first part: decode it whole */ }
  }
  const all = await whole();
  return { first: all, full: Promise.resolve(all) };
}

/**
 * A room track as the DJ sends it, part by part (app/room/crate.ts): the deck
 * starts as soon as the first part decodes, grows as more arrives (decoding again
 * at 4, 8, 16… parts), and gets the whole track at the end.
 */
async function streamDecode(t: Track, room: string, id: string): Promise<DeckAudio> {
  t.status = "downloading…";
  renderList();
  const it = streamAudio(room, id, () => { if (t.status !== "waiting for the DJ to send it…") { t.status = "waiting for the DJ to send it…"; renderList(); } });
  if (!t.analysis) void downloadAnalysis(room, id).then((a) => { if (a && !t.analysis) { t.analysis = a; gridChanged(t); renderList(); } });
  const chunks: Uint8Array[] = [];
  let have = 0, size = 0, parts = 1, part = -1;
  const decodeSoFar = async () => ctx.decodeAudioData(await new Blob(chunks as BlobPart[]).arrayBuffer());
  const next = async () => {
    const r = await it.next();
    if (r.done) return false;
    chunks.push(r.value.bytes);
    have += r.value.bytes.length;
    part = r.value.part;
    parts = r.value.parts;
    size = r.value.size || size;
    return true;
  };
  const allIn = () => part >= parts - 1;
  // The first part that decodes to a few seconds starts the deck.
  let first: AudioBuffer | null = null;
  while (!first) {
    if (!(await next())) throw new Error("track ended early");
    if (allIn()) break;
    try { const b = await decodeSoFar(); if (b.duration > 4) first = b; } catch { /* not enough yet */ }
  }
  t.status = "";
  renderList();
  if (!first) { const all = await decodeSoFar(); return { first: all, full: Promise.resolve(all) }; }
  const estimate = size && have ? (first.duration * size) / have : 0;
  const growers: ((b: AudioBuffer) => void)[] = [];
  const full = (async () => {
    let target = have + 4 * PART;
    while (!allIn()) {
      if (!(await next())) break;
      if (!allIn() && have >= target) {
        target = have * 2;
        try { const b = await decodeSoFar(); for (const g of growers) g(b); } catch { /* wait for more */ }
      }
    }
    return decodeSoFar();
  })();
  return { first, full, grow: (f) => growers.push(f), duration: Math.max(estimate, durationOf(t)) };
}

const decoding = new Map<Track, Promise<DeckAudio>>();

/** Audio for a deck: one of your tracks is read from this device, a room track is downloaded (waiting for it if it's still on its way). */
function audioFor(t: Track): Promise<DeckAudio> {
  if (t.buffer) return Promise.resolve({ first: t.buffer, full: Promise.resolve(t.buffer) });
  const running = decoding.get(t);
  if (running) return running;
  const job = (async (): Promise<DeckAudio> => {
    let blob: Blob;
    if (t.read) blob = await t.read();
    else if (t.id.startsWith("c:") && roomKeys) {
      const audio = await streamDecode(t, roomKeys.id, t.id.slice(2));
      void audio.full.then(async (buf) => {
        if (onDeck(t)) t.buffer = buf;
        if (!t.analysis && roomKeys) t.analysis = await downloadAnalysis(roomKeys.id, t.id.slice(2)); // sent after the first part
        if (t.analysis) gridChanged(t);
        else if (!t.status) void analyseTrack(t, buf);
      }).catch(() => {});
      return audio;
    } else {
      throw new Error("this track isn't on this phone");
    }
    const audio = await decodeFast(blob, durationOf(t));
    void audio.full.then(async (buf) => {
      if (onDeck(t)) t.buffer = buf;
      if (t.analysis) gridChanged(t);
      else if (!t.status) void analyseTrack(t, buf);
    }).catch(() => {});
    return audio;
  })();
  decoding.set(t, job);
  job.catch(() => { t.status = "couldn't get this track"; renderList(); setTimeout(() => { if (t.status === "couldn't get this track") { t.status = ""; renderList(); } }, 4000); })
    .finally(() => decoding.delete(t));
  return job;
}

/** A note on a track for a few seconds (it can't be loaded while the note shows). */
function flash(t: Track, note: string): void {
  t.status = note;
  renderList();
  setTimeout(() => { if (t.status === note) { t.status = ""; renderList(); } }, 5000);
}

/**
 * In a room: the room's copy of one of your tracks. The deck plays it at once
 * from your device; the file goes up to the crate behind it, and the other phones
 * pick it up as soon as it's there (downloadAudio waits for it).
 */
function roomCopy(t: Track): Track | null {
  if (t.twin) return t.twin;
  if (!roomKeys || session?.role !== "dj" || !t.read) return null;
  if ((t.size ?? 0) > TRACK_MAX) { flash(t, "too big for a room: 20 MB per track"); return null; }
  const id = newTrackId();
  const c: Track = { id: "c:" + id, name: t.name, source: "in the room", buffer: null, analysis: t.analysis, status: "", mine: true };
  library.push(c);
  t.twin = c;
  void sendUp(t, c, id);
  return c;
}

async function sendUp(t: Track, c: Track, id: string): Promise<void> {
  const keys = roomKeys!, s = session!;
  try {
    const blob = await t.read!();
    t.status = "sending to the room…";
    renderList();
    // The first part goes first (the other phones start on it), then the analysis, then the rest.
    await uploadAudio(keys, id, blob, {
      name: t.name, by: s.home, dur: Math.round(durationOf(t)),
      bpm: t.analysis?.grid ? Math.round(t.analysis.grid.bpm * 100) / 100 : 0, key: t.analysis?.key.code ?? "",
    }, (sent, parts) => {
      if (sent === 1 && t.analysis) void uploadAnalysis(keys, id, t.analysis).catch(() => {});
      t.status = sent < parts ? `sending to the room… ${Math.round((sent / parts) * 100)}%` : "";
      renderList();
    });
    t.status = "";
    s.bumpCrate();
    void refreshCrate();
    renderList();
    if (!c.analysis) {
      // Loaded before its analysis finished: send that when it's done.
      for (let i = 0; i < 180 && !t.analysis; i++) await new Promise((r) => setTimeout(r, 1000));
      if (t.analysis) { c.analysis = t.analysis; await uploadAnalysis(keys, id, t.analysis); }
    }
  } catch (e) {
    if (t.twin === c) t.twin = undefined;
    flash(t, `couldn't send it to the room (${(e as Error).message}): your partner and listeners can't hear it`);
  }
}

/** The room's crate, merged into the library: new tracks appear, removed ones go (unless on a deck). */
async function refreshCrate(): Promise<void> {
  if (!roomKeys || session?.role !== "dj") return;
  let tracks: CrateTrack[];
  try { tracks = await listCrate(roomKeys.id); } catch { return; }
  const ids = new Set(tracks.map((c) => "c:" + c.id));
  for (const c of tracks) {
    const t = library.find((x) => x.id === "c:" + c.id);
    if (t) { t.crate = c; continue; }
    library.push({ id: "c:" + c.id, name: c.name, source: "in the room", buffer: null, analysis: null, status: "", crate: c });
  }
  for (let i = library.length - 1; i >= 0; i--) {
    const t = library[i];
    if (t.id.startsWith("c:") && t.crate && !ids.has(t.id) && !onDeck(t)) {
      library.splice(i, 1);
      for (const x of library) if (x.twin === t) x.twin = undefined;
    }
  }
  renderList();
}

async function loadTrack(t: Track, ch: Ch): Promise<void> {
  if (decks[ch].playing || !mine(ch)) return; // never on a deck that's playing, never on the partner's
  let use = t;
  if (session) {
    if (t.read) { const c = roomCopy(t); if (!c) return; use = c; }
    else if (!t.id.startsWith("c:")) return;
  }
  const src = sourceOf(use);
  let audio: DeckAudio;
  try { audio = await audioFor(src); } catch { return; }
  if (decks[ch].playing || !mine(ch)) return; // it may have changed while the track was read
  setDeckTrack(ch, use, audio);
  if (layout === "phone") { tab = "DECK"; showTab(); }
  else refresh(); // wider screens stay in BROWSE: the waveforms above show it landed
}

/** The room's copy of one of your tracks plays from your own file. */
const sourceOf = (t: Track) => (t.mine ? library.find((x) => x.twin === t) ?? t : t);

/** Put a track on a deck; the track it replaces lets go of its audio unless the other deck has it. */
function setDeckTrack(ch: Ch, t: Track, audio: DeckAudio): void {
  const src = sourceOf(t);
  const old = loaded[ch];
  loaded[ch] = t;
  overviews[ch] = null;
  decks[ch].load(audio.first, (t.analysis ?? src.analysis)?.grid ?? null, Math.max(audio.first.duration, audio.duration ?? 0, durationOf(src)));
  // The cue and hot cues it had last time, as a CDJ remembers them for a track.
  if (src.cue !== undefined && !session) { decks[ch].cue = src.cue; decks[ch].seek(src.cue); }
  if (src.hot && !session) decks[ch].hotCues = [...src.hot];
  audio.grow?.((more) => { if (loaded[ch] === t) decks[ch].complete(more, false); });
  void audio.full.then((buf) => {
    if (loaded[ch] === t) decks[ch].complete(buf);
    if (onDeck(src)) src.buffer = buf;
    refresh();
  }).catch(() => {});
  if (old && old !== t && !onDeck(old)) {
    old.buffer = null;
    sourceOf(old).buffer = onDeck(sourceOf(old)) ? sourceOf(old).buffer : null;
  }
  renderList();
}

/** The partner's deck (or, for a listener, both): load what the room says is on it. */
async function loadRemote(ch: Ch, ref: TrackRef): Promise<boolean> {
  let t = library.find((x) => x.id === ref.id);
  if (!t && ref.id.startsWith("c:") && /^c:[a-z0-9]{12,32}$/.test(ref.id)) {
    t = { id: ref.id, name: String(ref.name).slice(0, 120), source: "in the room", buffer: null, analysis: null, status: "" };
    library.push(t);
  }
  if (!t) return false;
  try {
    setDeckTrack(ch, t, await audioFor(sourceOf(t)));
    return true;
  } catch {
    return false;
  }
}

async function deleteFromCrate(t: Track): Promise<void> {
  if (!roomKeys || !t.id.startsWith("c:") || onDeck(t)) return;
  t.status = "removing…";
  renderList();
  try {
    await removeTrack(roomKeys, t.id.slice(2));
    const i = library.indexOf(t);
    if (i >= 0) library.splice(i, 1);
    session?.bumpCrate();
  } catch (e) {
    t.status = (e as Error).message;
  }
  renderList();
}

function listAction(b: HTMLElement): void {
  const d = b.dataset;
  if (d.load) { const t = library.find((x) => x.id === d.load); if (t) void loadTrack(t, d.to as Ch); }
  else if (d.remove) {
    const t = library.find((x) => x.id === d.remove);
    if (t?.crate) void deleteFromCrate(t);
    else if (t) removeYours(t);
  }
  else if (d.pick) document.querySelector<HTMLElement>(d.pick)?.click();
  else if (d.reopen) {
    const f = reopen.find((x) => x.name === d.reopen);
    if (f) void folderAllowed(f.handle, true).then((ok) => { if (ok) void openFolder(f.handle); });
  } else if (d.forget) {
    const i = reopen.findIndex((x) => x.name === d.forget);
    if (i >= 0) { void forgetFolder(reopen[i].name); reopen.splice(i, 1); renderList(); }
  }
}

// ---------- sorting the list ----------
// BPM as the deck's beat grid has it; the key a DJ's own tools wrote in the file, else amp's.
const rowBpm = (t: Track) => (t.analysis?.grid ? t.analysis.grid.bpm : t.tagBpm ?? t.crate?.bpm ?? 0);
const rowKey = (t: Track) => t.tagKey ?? t.analysis?.key.code ?? t.crate?.key ?? "";
/** Camelot order: 1A 1B 2A 2B … 12B, so keys that mix sit together. */
const keyRank = (k: string) => { const m = /^(\d{1,2})([AB])$/i.exec(k); return m ? Number(m[1]) * 2 + (m[2].toUpperCase() === "B" ? 1 : 0) : 0; };
type SortKey = "title" | "artist" | "album" | "bpm" | "key" | "time" | "";
let sortBy: { by: SortKey; dir: 1 | -1 } = (() => {
  try { const v = JSON.parse(localStorage.getItem("amp.sort") ?? ""); if (v && "by" in v) return v; } catch { /* none yet */ }
  return { by: "", dir: 1 };
})();
/** A header click: sort by it, then the other way round, then back to folder order. */
function sortOn(by: SortKey): void {
  sortBy = sortBy.by !== by ? { by, dir: 1 } : sortBy.dir === 1 ? { by, dir: -1 } : { by: "", dir: 1 };
  try { localStorage.setItem("amp.sort", JSON.stringify(sortBy)); } catch { /* private mode */ }
  renderList();
}
function sortCompare(a: Track, b: Track, label: (t: Track) => { title: string; artist: string }): number {
  if (!sortBy.by) return 0;
  if (sortBy.by === "artist" || sortBy.by === "album") {
    // By artist: then album, then title. By album: then artist, then title. Blank ones last.
    const l = (t: Track) => label(t);
    const first = (t: Track) => (sortBy.by === "artist" ? l(t).artist : t.album ?? "").toLowerCase();
    const second = (t: Track) => (sortBy.by === "artist" ? t.album ?? "" : l(t).artist).toLowerCase();
    const x = first(a), y = first(b);
    if (!x && y) return 1;
    if (x && !y) return -1;
    return (naturally.compare(x, y) || naturally.compare(second(a), second(b)) || naturally.compare(l(a).title, l(b).title)) * sortBy.dir;
  }
  const v = (t: Track): string | number => sortBy.by === "title" ? label(t).title.toLowerCase() : sortBy.by === "bpm" ? rowBpm(t) : sortBy.by === "key" ? keyRank(rowKey(t)) : durationOf(t);
  const x = v(a), y = v(b);
  // Tracks without the value (not analysed yet) always go last.
  if (!x && y) return 1;
  if (x && !y) return -1;
  const c = typeof x === "string" ? naturally.compare(x, y as string) : (x as number) - (y as number);
  return c * sortBy.dir;
}

let lastList = "";
function renderList(): void {
  const list = document.querySelector("#list");
  if (!list || !decks) return;
  // Phone: LOAD goes to the selected deck. Wider screens show both decks, so both buttons.
  // In a room, only decks this phone plays.
  const targets = (layout === "phone" ? [cur] : (["a", "b"] as Ch[])).filter((ch) => mine(ch));
  const q = (document.querySelector<HTMLInputElement>("#search")?.value ?? "").trim().toLowerCase();
  const match = (t: Track) => !q || `${t.name} ${t.title ?? ""} ${t.artist ?? ""} ${t.album ?? ""} ${t.path ?? ""}`.toLowerCase().includes(q);
  const label = (t: Track) => {
    const dash = t.name.indexOf(" - ");
    return { title: t.title || (dash > 0 ? t.name.slice(dash + 3) : t.name), artist: t.artist || (dash > 0 ? t.name.slice(0, dash) : "") };
  };
  const byFolder = (a: Track, b: Track) => naturally.compare(a.path ?? "", b.path ?? "") || naturally.compare(a.artist || a.name, b.artist || b.name) || naturally.compare(a.name, b.name);
  const order = (a: Track, b: Track) => sortCompare(a, b, label) || byFolder(a, b);
  const yours = library.filter((t) => !t.id.startsWith("c:") && match(t)).sort(order);
  const room = session ? library.filter((t) => t.id.startsWith("c:") && !t.mine && match(t)).sort((a, b) => sortCompare(a, b, label)) : [];
  $$<HTMLElement>(".sorth").forEach((h) => {
    const on = sortBy.by === h.dataset.sort;
    h.classList.toggle("on", on);
    h.dataset.dir = on ? (sortBy.dir > 0 ? "▲" : "▼") : "";
    h.setAttribute("aria-pressed", String(on));
  });
  const row = (t: Track) => {
    const a = t.analysis;
    const { title, artist } = label(t);
    const bpm = rowBpm(t);
    const key = rowKey(t);
    const dur = durationOf(t);
    const where = t.crate ? `played by ${t.crate.by ? "DJ " + t.crate.by.toUpperCase() : "a DJ"}` : artist || t.path || t.source;
    const sub = t.status ? `<span class="status">${escapeHtml(t.status)}</span>` : escapeHtml(where) + (current(a) && a?.grid?.unsure ? ' <span class="status">· check grid</span>' : "");
    // Wide screens: artist and album get their own columns; the line under the title says where the file is.
    const subWide = t.status ? sub : escapeHtml(t.crate ? where : t.path || t.source) + (current(a) && a?.grid?.unsure ? ' <span class="status">· check grid</span>' : "");
    const cell = (v: string | undefined) => `<span class="col">${v ? escapeHtml(v) : '<span class="none">–</span>'}</span>`;
    // Whole BPMs as whole numbers, others to one decimal; nothing yet is a quiet dash, not a placeholder in full white.
    const bpmText = bpm ? (Math.abs(bpm - Math.round(bpm)) < 0.05 ? String(Math.round(bpm)) : bpm.toFixed(1)) : "";
    const none = queued(t) ? `<span class="none pending" title="being analysed">···</span>` : `<span class="none">–</span>`;
    const nums = `${bpmText || "–"} · ${key ? `<span style="color:${keyColor(key) ?? "inherit"}">${escapeHtml(key)}</span>` : "–"} · ${dur ? clock(dur) : "–"}`;
    const on = (["a", "b"] as Ch[]).filter((ch) => loaded[ch] === t || (t.twin && loaded[ch] === t.twin));
    const busy = /^(sending|reading|downloading|waiting|removing|too big|couldn't|this file|not kept)/.test(t.status);
    // Every row has the same slots in the same places: one per deck, then remove. A slot that has nothing to do stays empty.
    const actions = targets.map((ch) => on.includes(ch)
      ? `<span class="slot ondeck ${ch}">ON ${ch.toUpperCase()}</span>`
      : busy ? `<span class="slot"></span>`
      : `<button type="button" class="slot load ${ch}" data-load="${t.id}" data-to="${ch}" ${decks[ch].playing ? "disabled" : ""}>LOAD ${ch.toUpperCase()}</button>`).join("");
    const remove = !on.length && !t.status.startsWith("sending") && (t.crate || !t.id.startsWith("c:"))
      ? `<button type="button" class="mini rm" data-remove="${t.id}" aria-label="${t.crate ? "remove from the room" : "remove from amp"}">✕</button>` : `<span class="rm"></span>`;
    const cover = t.cover ? `<div class="cover" style="background-image:url('${t.cover}')"></div>` : `<div class="cover">${NOTE_ICON}</div>`;
    return `<div class="item" data-id="${t.id}">${cover}<div class="meta"><div class="name">${escapeHtml(title)}</div><div class="sub small muted narrow">${sub}<span class="inline mono"> · ${nums}</span></div><div class="sub small muted wide">${subWide}</div></div>${cell(artist)}${cell(t.album)}`
      + `<span class="num mono">${bpmText || none}</span><span class="num mono key">${key ? `<span class="keychip" style="--k:${keyColor(key) ?? "var(--fg)"}">${escapeHtml(key)}</span>` : none}</span><span class="num mono">${dur ? clock(dur) : none}</span>`
      + `<div class="acts">${actions}${remove}</div></div>`;
  };
  const folders = reopen.map((f) => `<div class="item folder"><div class="meta"><div class="name">${FOLDER_ICON} ${escapeHtml(f.name)}</div><div class="mono small muted">your folder from last time</div></div><button type="button" class="load fg" data-reopen="${escapeHtml(f.name)}">OPEN</button><button type="button" class="mini" data-forget="${escapeHtml(f.name)}" aria-label="forget this folder">✕</button></div>`).join("");
  const head = (s: string) => `<div class="listhead mono tiny muted">${s}</div>`;
  let html = folders;
  if (yours.length) html += (session ? head(`YOUR TRACKS · ${yours.length}`) : "") + yours.map(row).join("");
  if (room.length) html += head(`PLAYED IN THE ROOM · ${room.length}`) + room.map(row).join("");
  if (!yours.length && !room.length && !reopen.length) {
    html += q ? `<p class="muted small empty">nothing matches “${escapeHtml(q)}”.</p>`
      : `<div class="emptylib"><p>your tracks go here. amp reads them where they are and finds each one's BPM, key and beat grid before you load it.</p>
        <p class="small">coming from rekordbox? in rekordbox, File → Export Collection in xml format, then add that file with <b>tracks</b>: your hot cues, memory cue and grids come along. Serato's hot cues come with the files by themselves.</p>
        <div class="emptyacts"><button type="button" class="btn fg" data-pick="${canPickFolders() ? "#addFolder" : "#addFile"}">${canPickFolders() ? "add a folder of tracks" : "add tracks"}</button>${account.signedIn ? "" : `<button type="button" class="btn ghost" data-pick="#accountChip">sign in to bring your library</button>`}</div></div>`;
  }
  if (html === lastList) return;
  lastList = html;
  list.innerHTML = html;
  markPicked();
}

// ---------- room chrome ----------
let mixerFingers = 0;
/** Does this phone play this deck? Alone: both. In a room: the session decides. */
function mine(ch: Ch): boolean {
  return !session || session.controls(ch);
}
/** Listeners can't touch the mixer. */
function mixerOpen(): boolean {
  return !session || session.role === "dj";
}

function links(): { dj: string; listen: string } {
  const base = `${location.origin}/r/${roomKeys?.id ?? ""}`;
  return { dj: roomKeys?.secret ? `${base}#k=${roomKeys.secret}` : "", listen: base };
}

function openSheet(): void {
  if (!session) return;
  roomChrome();
  $("#copied").textContent = "";
  $("#sheet").hidden = false;
}

async function copyLink(which: "dj" | "listen"): Promise<void> {
  const url = links()[which];
  try {
    await navigator.clipboard.writeText(url);
    $("#copied").textContent = which === "dj" ? "DJ link copied. send it to the other DJ only: it lets them play." : "listen link copied.";
  } catch {
    $("#copied").textContent = "couldn't copy: press and hold the link text instead.";
  }
}

async function shareLink(which: "dj" | "listen"): Promise<void> {
  const url = links()[which];
  if (navigator.share) {
    try { await navigator.share({ title: which === "dj" ? "amp · play back to back with me" : "amp · listen live", url }); } catch { /* closed */ }
  } else {
    await copyLink(which);
  }
}

function leaveRoom(): void {
  session?.leave();
  session = null;
  void ctx?.close();
  location.assign("/app");
}

function roomChrome(): void {
  const chip = document.querySelector<HTMLButtonElement>("#roomChip");
  if (!chip) return;
  const main = $("main.deck");
  if (!session) { chip.hidden = true; main.dataset.role = "solo"; return; }
  const s = session;
  main.dataset.role = s.role;
  chip.hidden = false;
  const partner = s.partner();
  // A listener counts themself; a DJ counts the people listening.
  const heads = s.listeners + (s.role === "listen" ? 1 : 0);
  const crowd = `${heads} listening`;
  const state = s.status === "live" ? "" : s.status === "connecting" ? "connecting…" : s.status === "offline" ? "offline" : "reconnecting…";
  if (state) chip.textContent = state;
  else if (s.role === "listen") chip.textContent = `● LIVE · ${crowd}`;
  else if (s.boothFull) chip.textContent = `booth full · watching`;
  else chip.textContent = partner ? `● B2B · ${crowd}` : `waiting for ${other(s.home).toUpperCase()} · ${crowd}`;
  chip.classList.toggle("live", !state && (s.role === "listen" || !!partner));
  for (const ch of ["a", "b"] as Ch[]) {
    const remote = !s.controls(ch);
    $$(`.part[data-ch="${ch}"]`).forEach((p) => p.classList.toggle("remote", remote));
    const who = inDeck(ch, "[data-who]");
    who.textContent = s.role === "listen" ? "" : s.controls(ch) ? (ch === s.home ? " · YOU" : " · YOU (DJ " + ch.toUpperCase() + " AWAY)") : " · PARTNER";
  }
  const lines: string[] = [];
  if (s.role === "dj") {
    lines.push(s.boothFull ? "both decks are taken: you hear the room as it plays. when a DJ leaves, their deck is yours." : `you play deck ${s.home.toUpperCase()}. ${partner ? `DJ ${partner.home.toUpperCase()} is here.` : `DJ ${other(s.home).toUpperCase()} isn't here yet: send them the DJ link. until then you play both decks.`}`);
  } else {
    lines.push("you're listening.");
  }
  lines.push(`${heads} ${heads === 1 ? "person" : "people"} listening.`);
  $("#sheetWho").textContent = lines.join(" ");
  $("#djLinkRow").hidden = s.role !== "dj";
  const l = links();
  $("#djLink").textContent = l.dj.replace(/^https?:\/\//, "").replace(/#k=.*/, "#k=…");
  $("#listenLink").textContent = l.listen.replace(/^https?:\/\//, "");
  if (s.role === "listen") {
    const djs = s.peers.length;
    $("#listenStatus").textContent = state || (djs ? `LIVE · ${djs === 2 ? "back to back" : "1 DJ"} · ${crowd}` : "waiting for the DJs");
  }
  chatChrome();
  midiChrome();
}

function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
}

/**
 * Keys in the Camelot wheel's colours, as Mixed In Key and rekordbox show them:
 * each number has its own hue going round the wheel, so keys that mix (same
 * number, or one step either way) have neighbouring colours. Minor (A) a shade
 * deeper than major (B). Null for anything that isn't a Camelot code.
 */
function keyColor(code: string): string | null {
  const m = /^(\d{1,2})([AB])$/i.exec(code.trim());
  if (!m) return null;
  const n = Number(m[1]);
  if (n < 1 || n > 12) return null;
  const hue = (160 - (n - 1) * 30 + 360) % 360;
  return m[2].toUpperCase() === "A" ? `hsl(${hue} 70% 62%)` : `hsl(${hue} 85% 74%)`;
}

// ---------- the computer keyboard ----------
/**
 * Two hands, two decks, as on Mixxx's keyboard map: the left hand plays A, the
 * right hand plays B, mirrored. Everything goes through midiHost, so a key does
 * exactly what the screen and a controller do, with the same room rules.
 * Keys are read by position (e.code), so they sit in the same place on AZERTY or QWERTZ.
 */
const DECK_KEYS: Record<Ch, Record<string, string>> = {
  a: { mt: "KeyT", cue: "KeyD", play: "KeyF", sync: "KeyS", back: "KeyE", fwd: "KeyR", down: "KeyQ", up: "KeyW", loop: "KeyV", pfl: "KeyC", h0: "Digit1", h1: "Digit2", h2: "Digit3", h3: "Digit4" },
  b: { mt: "KeyY", cue: "KeyK", play: "KeyJ", sync: "KeyL", back: "KeyU", fwd: "KeyI", down: "KeyO", up: "KeyP", loop: "KeyM", pfl: "Comma", h0: "Digit7", h1: "Digit8", h2: "Digit9", h3: "Digit0" },
};
const cap = (code: string) => code === "Comma" ? "," : code.replace(/^(Key|Digit)/, "");
const KEYS_SHEET = (() => {
  const row = (what: string, a: string, b: string) => `<tr><td>${what}</td><td><kbd>${a}</kbd></td><td><kbd>${b}</kbd></td></tr>`;
  const k = (ch: Ch, n: string) => cap(DECK_KEYS[ch][n]);
  const hot = (ch: Ch) => [0, 1, 2, 3].map((i) => k(ch, "h" + i)).join("</kbd> <kbd>");
  const one = (what: string, keys: string) => `<tr><td>${what}</td><td colspan="2">${keys}</td></tr>`;
  return `<table class="keys mono small"><thead><tr><th></th><th class="a">DECK A</th><th class="b">DECK B</th></tr></thead><tbody>
    ${row("play / pause", k("a", "play"), k("b", "play"))}${row("cue (hold to preview)", k("a", "cue"), k("b", "cue"))}${row("sync", k("a", "sync"), k("b", "sync"))}${row("glide to this track's tempo", "⇧" + k("a", "sync"), "⇧" + k("b", "sync"))}${row("master tempo (key lock)", k("a", "mt"), k("b", "mt"))}
    ${row("hot cues 1–4", hot("a"), hot("b"))}${row("nudge back · ahead (hold)", k("a", "back") + "</kbd> <kbd>" + k("a", "fwd"), k("b", "back") + "</kbd> <kbd>" + k("b", "fwd"))}
    ${row("tempo − · + (⇧ ×10)", k("a", "down") + "</kbd> <kbd>" + k("a", "up"), k("b", "down") + "</kbd> <kbd>" + k("b", "up"))}
    ${row("4-beat loop", k("a", "loop"), k("b", "loop"))}${row("headphones cue", k("a", "pfl"), k("b", "pfl"))}
    ${one("crossfader ← · → · centre", "<kbd>G</kbd> <kbd>H</kbd> · <kbd>⇧G</kbd> <kbd>⇧H</kbd> all the way · <kbd>B</kbd> centre")}
    ${one("tracks: move · load on A · B", "<kbd>↑</kbd> <kbd>↓</kbd> · <kbd>⇧←</kbd> <kbd>⇧→</kbd> (<kbd>↵</kbd> from the search box: the selected deck)")}${one("in a room: say something in the chat", "<kbd>↵</kbd>")}
    ${one("play / pause the selected deck", "<kbd>space</kbd>")}${one("search · leave it", "<kbd>/</kbd> · <kbd>esc</kbd>")}${one("next screen", "<kbd>tab</kbd>")}${one("this sheet", "<kbd>?</kbd>")}
  </tbody></table><p class="muted small">⇧ with a hot cue key clears it. keys follow where they sit, so they work the same on any keyboard layout.</p>`;
})();

/** The track picked with the arrow keys in BROWSE. */
let picked = "";
function markPicked(): void {
  $$("#list .item[data-id]").forEach((r) => r.classList.toggle("picked", r.dataset.id === picked));
}
function movePick(step: number): void {
  const rows = $$("#list .item[data-id]");
  if (!rows.length) return;
  const i = rows.findIndex((r) => r.dataset.id === picked);
  const next = rows[Math.max(0, Math.min(rows.length - 1, i < 0 ? 0 : i + step))];
  picked = next.dataset.id!;
  markPicked();
  next.scrollIntoView({ block: "nearest" });
}
function loadPicked(ch: Ch): void {
  const t = library.find((x) => x.id === picked);
  if (!t || listening() || !mine(ch) || decks[ch].playing) { if (t && decks[ch].playing) flash(t, `deck ${ch.toUpperCase()} is playing`); return; }
  void loadTrack(t, ch);
}

function wireKeys(): void {
  const held = new Set<string>();
  const nudge = (ch: Ch, dir: number, big: boolean) => {
    const d = decks[ch];
    if (!d.buf || listening() || !mine(ch)) return;
    if (d.playing) d.setBend(dir * (big ? 0.08 : 0.03)); // held: a little faster or slower, like pushing the platter
    else d.frameSearch(dir * (big ? 30 : 3));
  };
  const sheet = (open: boolean) => { $("#keysSheet").hidden = !open; };
  // Each control shows its key (on computers with a mouse), so nobody has to look them up.
  for (const ch of ["a", "b"] as Ch[]) {
    const k = DECK_KEYS[ch];
    const put = (sel: string, code: string) => { const el = document.querySelector<HTMLElement>(`.body[data-ch="${ch}"] ${sel}`); if (el) el.dataset.kbd = cap(code); };
    put("[data-cue]", k.cue); put("[data-play]", k.play); put("[data-sync]", k.sync); put('[data-loop="4"]', k.loop);
    [0, 1, 2, 3].forEach((i) => put(`[data-hot="${i}"]`, k["h" + i]));
    const pfl = document.querySelector<HTMLElement>(`[data-pfl="${ch}"]`); if (pfl) pfl.dataset.kbd = cap(k.pfl);
  }
  $("#keysChip").addEventListener("click", () => sheet(true));
  $("#keysClose").addEventListener("click", () => sheet(false));
  $("#keysSheet").addEventListener("click", (e) => { if (e.target === $("#keysSheet")) sheet(false); });

  document.addEventListener("keydown", (e) => {
    if (e.metaKey || e.ctrlKey || e.altKey || !decks) return;
    const typing = e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement;
    if (typing && (e.target as HTMLElement).id !== "search") {
      if (e.key === "Escape") { (e.target as HTMLElement).blur(); $("main.deck").dataset.chat = ""; }
      return; // the chat box: keys are just typing
    }
    if (typing) {
      // In the search box: arrows and enter still pick and load; esc leaves it.
      if (e.key === "Escape") { (e.target as HTMLElement).blur(); e.preventDefault(); }
      else if (e.key === "ArrowDown" || e.key === "ArrowUp") { movePick(e.key === "ArrowDown" ? 1 : -1); e.preventDefault(); }
      else if (e.key === "Enter" && picked) { loadPicked(cur); e.preventDefault(); }
      return;
    }
    // Space and Enter would press whichever button was clicked last: amp handles them itself.
    if (e.code === "Space") {
      e.preventDefault();
      if (!e.repeat && $("#keysSheet").hidden) { midiHost.press(cur, "play", true); refresh(); }
      return;
    }
    if (e.key === "?") { sheet($("#keysSheet").hidden); e.preventDefault(); return; }
    if (e.key === "Escape") { sheet(false); $("#accountSheet").hidden = true; $("#sheet").hidden = true; $("main.deck").dataset.chat = ""; return; }
    if (!$("#keysSheet").hidden || !$("#accountSheet").hidden || !$("#sheet").hidden) return;
    if (!$("main.deck") || $("main.deck").offsetParent === null) return;

    // Screens and the track list.
    if (e.key === "Tab") {
      const tabs = $$<HTMLElement>(".tabs .tab").filter((t) => t.offsetParent !== null);
      const i = tabs.findIndex((t) => t.dataset.tab === tab);
      const next = tabs[(i + (e.shiftKey ? tabs.length - 1 : 1)) % tabs.length];
      if (next) { tab = next.dataset.tab as typeof tab; showTab(); }
      e.preventDefault(); return;
    }
    if (e.key === "/") { if (!libraryShown()) { tab = "BROWSE"; showTab(); } $<HTMLInputElement>("#search").focus(); e.preventDefault(); return; }
    if (tab === "BROWSE" || layout === "booth") {
      if (e.key === "ArrowDown" || e.key === "ArrowUp") { if (!libraryShown()) { tab = "BROWSE"; showTab(); } movePick(e.key === "ArrowDown" ? 1 : -1); e.preventDefault(); return; }
      if (e.shiftKey && (e.key === "ArrowLeft" || e.key === "ArrowRight")) { loadPicked(e.key === "ArrowLeft" ? "a" : "b"); e.preventDefault(); return; }
    }
    if (e.key === "Enter") { e.preventDefault(); if (session?.role === "dj") openDjSay(); return; }

    // The mixer.
    const xf = (v: number) => midiHost.set("xfader", undefined, Math.max(-1, Math.min(1, v)));
    if (e.code === "KeyG") { xf(e.shiftKey ? -1 : mixer.xfader - 0.1); e.preventDefault(); return; }
    if (e.code === "KeyH") { xf(e.shiftKey ? 1 : mixer.xfader + 0.1); e.preventDefault(); return; }
    if (e.code === "KeyB") { xf(0); e.preventDefault(); return; }

    // The decks.
    for (const ch of ["a", "b"] as Ch[]) {
      const k = DECK_KEYS[ch];
      const what = Object.keys(k).find((n) => k[n] === e.code);
      if (!what) continue;
      e.preventDefault();
      if (what === "back" || what === "fwd") { held.add(e.code); nudge(ch, what === "fwd" ? 1 : -1, e.shiftKey); return; }
      if (e.repeat && what !== "down" && what !== "up") return; // a held key doesn't keep toggling
      if (cur !== ch && !listening()) selectDeck(ch);
      if (what === "sync" && e.shiftKey) { if (mine(ch)) startGlide(ch); }
      else if (what === "play" || what === "cue" || what === "sync") midiHost.press(ch, what, true);
      else if (what === "pfl") midiHost.press(ch, "pfl", true);
      else if (what === "loop") midiHost.loop(ch, 4);
      else if (what === "mt") { if (!listening() && mine(ch)) toggleMasterTempo(ch); }
      else if (what === "down" || what === "up") {
        const step = (e.shiftKey ? 1 : 0.1) * (what === "up" ? 1 : -1);
        if (!listening() && mine(ch)) decks[ch].setPitch(Math.round((decks[ch].pitch + step) * 100) / 100);
      } else if (what.startsWith("h")) {
        const i = Number(what.slice(1));
        if (e.shiftKey) { if (mine(ch) && !listening()) decks[ch].clearHotCue(i); }
        else midiHost.hot(ch, i);
      }
      refresh();
      return;
    }
  });
  document.addEventListener("keyup", (e) => {
    if (!decks) return;
    for (const ch of ["a", "b"] as Ch[]) {
      const k = DECK_KEYS[ch];
      if (e.code === k.cue) midiHost.press(ch, "cue", false);
      if ((e.code === k.back || e.code === k.fwd) && held.delete(e.code)) decks[ch].setBend(0);
    }
  });
  // A key let go while the window was away still lets go.
  window.addEventListener("blur", () => { for (const ch of ["a", "b"] as Ch[]) { decks[ch].setBend(0); decks[ch].cueUp(); } held.clear(); });
}

// ---------- DJ controllers (app/midi) ----------
// A controller plays exactly what the screen plays, with the same room rules.
const listening = () => session?.role === "listen";
const midiHost: MidiHost = {
  press(ch, b, down) {
    if (listening()) return;
    if (b === "pfl") { if (down) { mixer.toggleCue(ch); refresh(); } return; }
    const d = decks[ch];
    if (b === "cue" && !down) { d.cueUp(); return; } // a release always lands
    if (!mine(ch)) return;
    if (b === "play") d.playPause();
    else if (b === "cue") d.cueDown();
    else if (b === "sync") sync(ch);
    else if (b === "vinyl") toggleVinyl(ch);
  },
  hot(ch, i) { if (!listening() && mine(ch)) decks[ch].hotCue(i); },
  loop(ch, beats) { if (!listening() && mine(ch)) decks[ch].toggleLoop(beats); },
  jog: (ch) => jogs[ch],
  value(t, ch) {
    if (t === "tempo") return (decks[ch!].pitch / decks[ch!].tempoRange) * 8;
    if (t === "xfader") return mixer.xfader;
    if (t === "phonesMix") return mixer.phones.mix;
    if (t === "phonesLevel") return mixer.phones.level;
    return mixer.state[ch!][t];
  },
  set(t: Target, ch, v) {
    if (listening()) return;
    if (t === "tempo") { if (mine(ch!)) decks[ch!].setPitch((v / 8) * decks[ch!].tempoRange); return; }
    if (t === "phonesMix" || t === "phonesLevel") { mixer.setPhones(t === "phonesMix" ? "mix" : "level", v); return; }
    if (!mixerOpen()) return;
    if (t === "xfader") mixer.setX(v);
    else mixer.set(ch!, t, v);
    midiMixerAt = performance.now();
    session?.mixerTouched();
    refresh();
  },
  plays: (ch) => !listening() && mine(ch),
  hint: (ch, text) => {
    const now = performance.now();
    if (now - (hintAt[ch] ?? 0) < 1500) return;
    hintAt[ch] = now;
    flashDeck(ch, text);
  },
  live: (ch) => (ch ? decks[ch].playing : decks.a.playing || decks.b.playing),
  lit(b: Bind, padMode) {
    if (b.k === "padmode" || b.k === "touch" || b.k === "wheel" || b.k === "abs") return false;
    const d = decks[b.ch];
    switch (b.k) {
      case "button":
        if (b.b === "play") return d.playing;
        if (b.b === "cue") return !!d.buf && (d.busy || (!d.playing && Math.abs(d.position() - d.cue) < 0.02));
        if (b.b === "pfl") return mixer.cue[b.ch];
        if (b.b === "vinyl") return jogs[b.ch].mode === "vinyl";
        return false;
      case "hot": return d.hotCues[b.i] !== null;
      case "loop": return d.loop?.beats === b.beats;
      case "pad": return padMode === "hot" ? d.hotCues[b.i] !== null : d.loop?.beats === [1, 2, 4, 8][b.i];
    }
  },
  changed: () => { midiChrome(); refresh(); },
};

/** Which controller's LEARN list is open in the sheet. */
let midiOpen: string | null = null;

function closeMidiSheet(): void {
  midi?.cancelLearn();
  $("#midiSheet").hidden = true;
}

const KNOWN_LIST = "Pioneer DJ DDJ-400, DDJ-FLX4 and DDJ-200, Numark Party Mix and DJ2GO2 Touch, and Hercules DJControl Inpulse 200 and 300";

function midiChrome(): void {
  const chip = document.querySelector<HTMLButtonElement>("#midiChip");
  if (!chip) return;
  // Web MIDI isn't on iPhone or in Safari: there, nothing to offer. Listeners have no controls.
  if (!midi || listening()) { chip.hidden = true; $("#midiSheet").hidden = true; return; }
  chip.hidden = false;
  const m = midi;
  const devs = m.devices;
  const label = m.status === "on"
    ? devs.length === 0 ? "NO CONTROLLER" : devs.length === 1 ? `● ${shortName(devs[0])}` : `● ${devs.length} CONTROLLERS`
    : m.status === "asking" ? "CONTROLLER…" : m.status === "denied" ? "MIDI BLOCKED" : "CONTROLLER";
  // A portrait phone has no room for words up there: the controller glyph, lit when one is connected.
  if (layout === "phone") chip.innerHTML = CONTROLLER_ICON;
  else chip.textContent = label;
  chip.setAttribute("aria-label", `controller: ${label.replace("● ", "").toLowerCase()}`);
  chip.classList.toggle("icon", layout === "phone");
  chip.classList.toggle("live", m.status === "on" && devs.length > 0);
  if ($("#midiSheet").hidden) return;

  const room = session ? " in this room it plays your deck and the shared mixer, like the screen: your partner's deck doesn't answer it." : "";
  $("#midiNote").textContent =
    m.status === "denied" ? "the browser blocked MIDI for amp. allow MIDI devices in this site's settings, then tap connect again."
    : m.status === "on" && devs.length === 0 ? "connected, but no controller is plugged in. plug one in over USB and it shows up here."
    : m.status === "on" ? `amp knows the ${KNOWN_LIST}. anything else you can teach with LEARN.${room} sound and your headphone cue come out of this ${layout === "phone" ? "phone" : "device"}'s audio, not the controller's headphone socket.`
    : `plug a DJ controller in over USB, then connect. amp knows the ${KNOWN_LIST}; anything else you can teach.${room}`;
  $("#midiConnect").hidden = m.status === "on";
  $("#soundOut").hidden = !sinkSupported();

  const learning = m.learning;
  $("#midiDevices").innerHTML = devs.map((d) => {
    const open = midiOpen === d.name;
    const mapped = m.mapped(d.name);
    const state = d.known ? `amp knows this one${d.taught ? ", plus what you taught it" : ""}.` : d.taught ? `taught on this device: ${mapped.size} controls.` : "amp doesn't know this one yet: teach it with LEARN.";
    const rows = open ? LEARN_ROWS.map((r) => {
      const busy = learning?.device === d.name && learning.row.key === r.key;
      const hint = busy ? (r.jog ? `turn it once round, clockwise · ${Math.abs(learning!.ticks)} ticks` : "move it now…") : mapped.has(r.key) ? "SET" : "—";
      const btns = busy
        ? (r.jog ? `<button type="button" class="mini wide" data-jogdone ${learning!.first ? "" : "disabled"}>DONE</button>` : "") + `<button type="button" class="mini wide" data-learncancel>CANCEL</button>`
        : `<button type="button" class="mini wide" data-learn="${r.key}">LEARN</button>`;
      return `<div class="learnrow${busy ? " busy" : ""}"><span class="mono small">${r.label}</span><span class="mono tiny muted hint">${escapeHtml(hint)}</span>${btns}</div>`;
    }).join("") : "";
    return `<div class="mididev" data-dev="${escapeHtml(d.name)}">
      <div class="row"><div class="linktext"><span class="mono small">${escapeHtml(d.known?.name ?? d.name)}</span><span class="muted small">${state}</span></div>
      <button type="button" class="mini wide" data-learnopen>${open ? "CLOSE" : "LEARN"}</button></div>
      ${open ? `<div class="learnlist">${rows}</div>${d.taught ? `<button type="button" class="btn ghost" data-forget>forget what I taught it</button>` : ""}` : ""}
    </div>`;
  }).join("");
  $$<HTMLElement>("#midiDevices .mididev").forEach((el) => {
    const name = devs.find((d) => d.name === el.dataset.dev)?.name;
    if (!name) return;
    el.querySelectorAll<HTMLElement>("[data-learnopen]").forEach((b) => press(b, () => { m.cancelLearn(); midiOpen = midiOpen === name ? null : name; midiChrome(); }));
    el.querySelectorAll<HTMLElement>("[data-learn]").forEach((b) => press(b, () => m.startLearn(name, LEARN_ROWS.find((r) => r.key === b.dataset.learn)!)));
    el.querySelectorAll<HTMLElement>("[data-learncancel]").forEach((b) => press(b, () => m.cancelLearn()));
    el.querySelectorAll<HTMLElement>("[data-jogdone]").forEach((b) => press(b, () => m.finishJog()));
    el.querySelectorAll<HTMLElement>("[data-forget]").forEach((b) => press(b, () => m.forget(name)));
  });
}

function shortName(d: { name: string; known: { name: string } | null }): string {
  return (d.known?.name ?? d.name).replace(/^(Pioneer DJ|Numark|Hercules DJControl)\s+/i, "").slice(0, 18).toUpperCase();
}

// ---------- text and states on change; canvases every frame ----------
// ---------- where you left off (alone) ----------
interface SoloState {
  decks: Partial<Record<Ch, { id: string; pos: number; pitch: number; cue: number; hot: (number | null)[]; loop: Loop | null }>>;
  mix: { a: ChannelState; b: ChannelState; x: number; phones: { mix: number; level: number } };
  cur: Ch;
}
let restoring = false;
let saveTimer = 0;

/** Save the decks, the mixer and each loaded track's cues (debounced by refresh, at once when the page goes away). */
function saveSolo(): void {
  clearTimeout(saveTimer);
  saveTimer = 0;
  if (session || restoring || !decks) return;
  const state: SoloState = {
    decks: {},
    mix: { a: { ...mixer.state.a }, b: { ...mixer.state.b }, x: mixer.xfader, phones: { mix: mixer.phones.mix, level: mixer.phones.level } },
    cur,
  };
  for (const ch of ["a", "b"] as Ch[]) {
    const t = loaded[ch], d = decks[ch];
    if (!t || !d.buf) continue;
    const src = sourceOf(t);
    state.decks[ch] = { id: src.id, pos: d.position(), pitch: d.pitch, cue: d.cue, hot: [...d.hotCues], loop: d.loop ? { ...d.loop } : null };
    if (src.cue !== d.cue || JSON.stringify(src.hot) !== JSON.stringify(d.hotCues)) { src.cue = d.cue; src.hot = [...d.hotCues]; remember(src); }
  }
  void saveSession(state);
}

/** Alone: put back what was on the decks (paused, where they were) and the mixer as it was. */
async function restoreSolo(): Promise<void> {
  const s = await savedSession<SoloState>();
  if (!s || session) return;
  restoring = true;
  try {
    for (const ch of ["a", "b"] as Ch[]) for (const k of ["hi", "mid", "low", "filter", "fader"] as (keyof ChannelState)[]) mixer.set(ch, k, s.mix[ch][k]);
    mixer.setX(s.mix.x);
    mixer.setPhones("mix", s.mix.phones.mix);
    mixer.setPhones("level", s.mix.phones.level);
    if (s.cur === "a" || s.cur === "b") cur = s.cur;
    await Promise.all((["a", "b"] as Ch[]).map(async (ch) => {
      const d = s.decks[ch];
      const t = d && library.find((x) => x.id === d.id);
      if (!d || !t || !t.read || loaded[ch]) return;
      try {
        setDeckTrack(ch, t, await audioFor(t));
        decks[ch].follow({ pos: d.pos, speed: 0, playing: false, pitch: d.pitch, cue: d.cue, hot: d.hot, loop: d.loop });
      } catch { /* that track isn't here any more */ }
    }));
  } finally {
    restoring = false;
  }
  applyLayout();
  refresh();
}

function refresh(): void {
  if (!session && !restoring && decks && !saveTimer) saveTimer = window.setTimeout(saveSolo, 1500);
  if (!decks || !document.querySelector("main.deck")) return;
  for (const ch of ["a", "b"] as Ch[]) {
    const d = decks[ch], t = loaded[ch], a = t?.analysis;
    const title = inDeck(ch, "[data-title]");
    const note = deckNotes[ch] && deckNotes[ch]!.until > performance.now() ? deckNotes[ch]!.text : "";
    title.textContent = note || (t ? t.name : "no track loaded");
    title.classList.toggle("muted", !t && !note);
    title.classList.toggle("note", !!note);
    inDeck(ch, "[data-bpm]").textContent = d.grid ? (d.grid.bpm * (1 + d.pitch / 100)).toFixed(1) : "---.-";
    const deckKey = t?.tagKey ?? a?.key.code ?? "";
    const keyEl = inDeck(ch, "[data-key]");
    keyEl.textContent = deckKey || "--";
    keyEl.style.color = keyColor(deckKey) ?? "";
    $$<HTMLElement>(`.head[data-ch="${ch}"] [data-mt]`).forEach((b) => { b.classList.toggle("on", d.masterTempo); b.setAttribute("aria-pressed", String(d.masterTempo)); });
    $$<HTMLElement>(`.head[data-ch="${ch}"] [data-gridedit]`).forEach((b) => { b.classList.toggle("on", gridOpen[ch]); b.setAttribute("aria-pressed", String(gridOpen[ch])); });
    $$<HTMLElement>(`.head[data-ch="${ch}"] [data-gridbar]`).forEach((bar) => { bar.hidden = !gridOpen[ch]; bar.classList.toggle("off", !d.grid || !mine(ch)); });
    $$<HTMLElement>(`.head[data-ch="${ch}"] [data-range]`).forEach((b) => { b.textContent = d.tempoRange === 50 ? "WIDE" : `±${d.tempoRange}`; b.classList.toggle("wide", d.tempoRange > 8); });
    inDeck(ch, "[data-pitch]").textContent = `${d.pitch > 0 ? "+" : ""}${d.pitch.toFixed(1)}%`;
    inDeck(ch, "[data-play]").classList.toggle("on", d.playing);
    allInDeck(ch, "[data-hot]").forEach((b) => b.classList.toggle("set", d.hotCues[Number(b.dataset.hot)] !== null));
    allInDeck(ch, "[data-loop]").forEach((b) => b.classList.toggle("on", d.loop?.beats === Number(b.dataset.loop)));
    const fader = inDeck(ch, "[data-tempo]"), knob = fader.querySelector<HTMLElement>(".knob")!;
    knob.style.top = `${12 + ((d.pitch / d.tempoRange + 1) / 2) * (fader.clientHeight - 24) - 11}px`;
    const vinyl = inDeck(ch, "[data-vinyl]");
    vinyl.classList.toggle("on", jogs[ch].mode === "vinyl");
    vinyl.setAttribute("aria-pressed", String(jogs[ch].mode === "vinyl"));
    const air = mixer.onAir(ch) && d.playing;
    const lamp = inDeck(ch, "[data-lamp]");
    lamp.textContent = air ? "● ON AIR" : "○ OFF AIR";
    lamp.classList.toggle("on", air);
  }
  // The logo is the room's ON AIR lamp: each half lit while its deck is heard.
  setLamp(document, { a: mixer.onAir("a") && decks.a.playing, b: mixer.onAir("b") && decks.b.playing });
  const lamp = $("#lamp");
  const air = mixer.onAir(cur) && deck().playing;
  lamp.textContent = air ? "● ON AIR" : "○ OFF AIR";
  lamp.classList.toggle("on", air);
  $$("[data-deck]").forEach((b) => b.classList.toggle("playing", decks[b.dataset.deck as Ch].playing));
  // Mixer
  $$("[data-chfader]").forEach((f) => {
    const k = f.querySelector<HTMLElement>(".knob2")!;
    k.style.top = `${12 + (1 - mixer.state[f.dataset.chfader as Ch].fader) * (f.clientHeight - 24) - 11}px`;
  });
  const x = $("#xfader"), xk = x.querySelector<HTMLElement>(".knob3")!;
  xk.style.left = `${12 + ((mixer.xfader + 1) / 2) * (x.clientWidth - 24) - 13}px`;
  $$("[data-onair]").forEach((s) => s.classList.toggle("on", mixer.onAir(s.dataset.onair as Ch)));
  $$("[data-pfl]").forEach((b) => { const on = mixer.cue[b.dataset.pfl as Ch]; b.classList.toggle("on", on); b.setAttribute("aria-pressed", String(on)); });
  const split = $("[data-split]");
  split.classList.toggle("on", mixer.phones.split);
  split.setAttribute("aria-pressed", String(mixer.phones.split));
  if (libraryShown()) renderList();
}

let lastSize = "";
function frame(): void {
  session?.frame();
  if (glide) stepGlide();
  midi?.updateLeds();
  if (decks) {
    // After a rotation or resize, fader knobs need placing again.
    const size = `${innerWidth}x${innerHeight}:${layout}:${tab}`;
    if (size !== lastSize) { lastSize = size; refresh(); }
    const dpr = Math.min(3, window.devicePixelRatio || 1);
    for (const ch of ["a", "b"] as Ch[]) {
      const d = decks[ch];
      const ov = inDeck<HTMLCanvasElement>(ch, "[data-overview]");
      if (!shown(ov)) continue;
      const a = loaded[ch]?.analysis ?? loaded[ch]?.wave ?? null;
      const w = Math.round(ov.clientWidth * dpr);
      if (a && d.duration && (!overviews[ch] || Math.abs(overviews[ch]!.dim.width - w) > w * 0.2)) {
        overviews[ch] = overviewImage(a, d.duration, w, Math.round(ov.clientHeight * dpr), PALETTES[ch]);
      }
      drawOverview(ov, d, overviews[ch], PALETTES[ch].accent);
      const pos = d.position();
      inDeck(ch, "[data-times]").textContent = d.buf ? `${clock(pos)}  -${clock(Math.max(0, d.duration - pos))}` : "--:--  --:--";
      const jog = inDeck<HTMLCanvasElement>(ch, "[data-jog]");
      if (shown(jog)) drawJog(jog, d, jogs[ch].touch, PALETTES[ch].accent, jogs[ch].mode, TOP);
    }
    const zoom = $<HTMLCanvasElement>("#zoom");
    if (shown(zoom)) {
      const lane = (ch: Ch, weight: number) => ({
        deck: decks[ch], analysis: loaded[ch]?.analysis ?? loaded[ch]?.wave ?? null, palette: PALETTES[ch],
        label: `${ch.toUpperCase()}${layout === "phone" && ch !== cur && decks[ch].grid ? " · " + (decks[ch].grid!.bpm * (1 + decks[ch].pitch / 100)).toFixed(1) : ""}`,
        status: (loaded[ch]?.status ?? "").toUpperCase(), weight,
      });
      // Phone: the deck you drive on top. Wider: A over B, like rekordbox.
      drawZoom(zoom, zoomLanes().map(([ch, w]) => lane(ch, w)));
      drawPhase();
    }
    const mix = $("#mixView");
    if (shown(mix)) {
      $$<HTMLCanvasElement>("[data-knob]").forEach((k) => drawKnob(k, mixer.state[k.dataset.ch as Ch][k.dataset.knob as keyof ChannelState], PALETTES[k.dataset.ch as Ch].accent));
      drawKnob($<HTMLCanvasElement>('[data-phones="mix"]'), mixer.phones.mix, "#EDEDEA");
      drawKnob($<HTMLCanvasElement>('[data-phones="level"]'), mixer.phones.level, "#EDEDEA", true);
      $$<HTMLCanvasElement>("[data-meter]").forEach((m) => drawMeter(m, mixer.level(m.dataset.meter as Ch), PALETTES[m.dataset.meter as Ch].accent));
    }
  }
  requestAnimationFrame(frame);
}

/** The phase meter: the selected deck's mark in the middle, the other deck's mark offset by how far its beat is off. */
function drawPhase(): void {
  const c = $<HTMLCanvasElement>("#phase");
  const dpr = Math.min(3, window.devicePixelRatio || 1);
  const w = Math.round(c.clientWidth * dpr), h = Math.round(c.clientHeight * dpr);
  if (c.width !== w || c.height !== h) { c.width = w; c.height = h; }
  const g = c.getContext("2d")!;
  g.fillStyle = "#15151A";
  g.fillRect(0, 0, w, h);
  g.fillStyle = "#3A3A44";
  g.fillRect(w / 2 - dpr / 2, 0, dpr, h);
  const ms = phaseMs();
  const txt = $("#phaseText");
  const o = other(cur);
  if (ms === null) { txt.textContent = "—"; txt.style.color = ""; return; }
  // Full width = half a beat either way; markers 4 px wide.
  const beatMs = beatPhase(deck())!.beatSec * 1000;
  const x = w / 2 + (ms / (beatMs / 2)) * (w / 2);
  g.fillStyle = PALETTES[cur].accent;
  g.fillRect(w / 2 - 2 * dpr, 2 * dpr, 4 * dpr, h - 4 * dpr);
  g.fillStyle = PALETTES[o].accent;
  g.fillRect(x - 2 * dpr, 2 * dpr, 4 * dpr, h - 4 * dpr);
  txt.textContent = `${o.toUpperCase()} ${ms >= 0 ? "+" : ""}${Math.round(ms)} ms`;
  txt.style.color = Math.abs(ms) < 10 ? "#EDEDEA" : PALETTES[o].accent;
}
