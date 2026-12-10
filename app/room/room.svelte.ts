/**
 * Being in a room: joining it as a DJ or a listener, its links, the chat and
 * reactions, and what a listener hears now and has heard (the tracklist).
 */
import { RoomSession, type ChatLine, type SessionHost } from "./session";
import type { RoomKeys } from "./keys";
import type { Ch } from "../mix/mixer";

export interface Played { name: string; at: number }

export class Room {
  session = $state.raw<RoomSession | null>(null);
  keys: RoomKeys | null = null;
  /** The chat, newest last (at most 200 lines). */
  chat = $state<ChatLine[]>([]);
  /** Lines received so far (the chat itself keeps the last 200). */
  received = $state(0);
  /** Listeners: the tracks heard so far. */
  played = $state<Played[]>([]);
  /** Couldn't reach the room. */
  failed = $state(false);
  private reactListeners = new Set<(emoji: string, self: boolean) => void>();

  get role(): "dj" | "listen" | null {
    return this.session?.role ?? null;
  }

  /** Does this phone play this deck? Alone: both. In a room: the session decides. */
  controls(ch: Ch): boolean {
    return !this.session || this.session.controls(ch);
  }

  /** Join the room in `keys`: as a DJ with the key, as a listener without. */
  async join(keys: RoomKeys, host: Omit<SessionHost, "chat" | "react">): Promise<RoomSession | null> {
    this.keys = keys;
    const s = new RoomSession(keys, {
      ...host,
      chat: (line) => this.addChat(line),
      react: (e, self) => { for (const f of this.reactListeners) f(e, self); },
    });
    this.session = s;
    try {
      await s.start();
      return s;
    } catch (e) {
      console.error(e);
      this.failed = true;
      return null;
    }
  }

  private addChat(line: ChatLine): void {
    this.chat.push(line);
    if (this.chat.length > 200) this.chat.shift();
    this.received++;
  }

  onReaction(f: (emoji: string, self: boolean) => void): () => void {
    this.reactListeners.add(f);
    return () => this.reactListeners.delete(f);
  }

  links(): { dj: string; listen: string } {
    const base = `${location.origin}/r/${this.keys?.id ?? ""}`;
    return { dj: this.keys?.secret ? `${base}#k=${this.keys.secret}` : "", listen: base };
  }

  /** Copy a link; returns what to tell the DJ. */
  async copy(which: "dj" | "listen"): Promise<string> {
    try {
      await navigator.clipboard.writeText(this.links()[which]);
      return which === "dj" ? "DJ link copied. send it to the other DJ only: it lets them play." : "listen link copied.";
    } catch {
      return "couldn't copy: press and hold the link text instead.";
    }
  }

  /** Share a link through the phone's share sheet, or copy it where there is none. */
  async share(which: "dj" | "listen"): Promise<string> {
    const url = this.links()[which];
    if (!navigator.share) return this.copy(which);
    try { await navigator.share({ title: which === "dj" ? "amp · play back to back with me" : "amp · listen live", url }); } catch { /* closed */ }
    return "";
  }

  leave(): void {
    this.session?.leave();
    this.session = null;
  }

  /** Listeners: a track came on air for the first time. */
  heard(names: string[]): void {
    for (const n of names) if (!this.played.some((h) => h.name === n)) this.played.push({ name: n, at: Date.now() });
  }
}

/** Your name in the chat: one you picked, else your account's first name, else a guest number kept on this device. */
export function chatName(accountName: string | undefined, s: RoomSession | null): string {
  try {
    const n = localStorage.getItem("amp.name");
    if (n) return n;
    if (accountName) return accountName.split(" ")[0];
    if (s?.role === "dj") return `DJ ${s.home.toUpperCase()}`;
    let g = localStorage.getItem("amp.guest");
    if (!g) { g = `guest ${Math.floor(1000 + Math.random() * 9000)}`; localStorage.setItem("amp.guest", g); }
    return g;
  } catch {
    return accountName?.split(" ")[0] || "guest";
  }
}

export function saveChatName(name: string): void {
  try { localStorage.setItem("amp.name", name); } catch { /* storage off */ }
}
