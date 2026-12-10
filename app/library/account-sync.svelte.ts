/**
 * Your account: the library on every device. Track details, covers, cue points
 * and analyses go up a moment after they change; on start, tracks from other
 * devices appear, newer cue points win and removals carry over. Audio stays where
 * it is.
 */
import { deleteAccount, pullLibrary, pushAnalysis, pushLibrary, signIn, signOut, whoAmI, type Account, type LibraryDoc } from "./account";
import { getAnalysis, saveTrack } from "./store";
import { isCrate } from "./track";
import type { Library } from "./library.svelte";
import type { Collection } from "./collection.svelte";
import type { Track } from "./track";

export class AccountSync {
  account = $state<Account>({ signedIn: false });
  private pushTimer = 0;

  constructor(private library: Library, private collection: Collection, private onDeck: (t: Track) => boolean, private after: () => void) {}

  get signedIn(): boolean {
    return this.account.signedIn;
  }

  /** First name, for the chip and the chat. */
  get firstName(): string {
    return (this.account.name?.split(" ")[0] || "signed in").slice(0, 12);
  }

  schedulePush(): void {
    if (!this.account.signedIn) return;
    clearTimeout(this.pushTimer);
    this.pushTimer = window.setTimeout(() => void this.pushNow(), 2500);
  }

  private doc(): LibraryDoc {
    const tracks = this.library.tracks.filter((t) => t.key && !isCrate(t)).map((t) => ({
      id: t.id, key: t.key!, name: t.name, source: t.source, path: t.path, size: t.size, title: t.title, artist: t.artist, album: t.album,
      cover: t.cover, tagBpm: t.tagBpm, tagKey: t.tagKey, tagDur: t.tagDur, ref: t.ref, cue: t.cue, hot: t.hot, hotMeta: t.hotMeta, marks: t.marks, rating: t.rating, color: t.color, added: t.added ?? 0, updated: t.updated ?? 0,
    }));
    return { rev: Date.now(), tracks, removed: this.library.removed, collection: $state.snapshot(this.collection.doc()) };
  }

  private async pushNow(): Promise<void> {
    if (!this.account.signedIn) return;
    if (!(await pushLibrary(this.doc()))) setTimeout(() => this.schedulePush(), 15000);
  }

  async refresh(): Promise<void> {
    this.account = await whoAmI();
  }

  /** Bring in your account's library: tracks from other devices appear, newer cue points win, removals carry over. */
  async sync(): Promise<void> {
    await this.refresh();
    if (!this.account.signedIn) return;
    const doc = await pullLibrary();
    if (!doc) return;
    const lib = this.library, removed = lib.removed;
    for (const [k, at] of Object.entries(doc.removed ?? {})) removed[k] = Math.max(removed[k] ?? 0, at);
    for (const r of doc.tracks) {
      if (removed[r.key] && removed[r.key] >= (r.updated ?? 0)) continue;
      const here = lib.tracks.find((t) => t.key === r.key);
      if (here) {
        if ((r.updated ?? 0) > (here.updated ?? 0)) {
          here.cue = r.cue; here.hot = r.hot; here.hotMeta = r.hotMeta; here.rating = r.rating; here.color = r.color; here.marks = r.marks;
          here.title ??= r.title; here.artist ??= r.artist; here.cover ??= r.cover;
          here.updated = r.updated;
          void saveTrack({ ...r, kept: here.kept });
        }
        continue;
      }
      const t = lib.addFromAccount(r);
      const a = await getAnalysis(r.key);
      if (a) t.analysis = a;
    }
    if (doc.collection) this.collection.take(doc.collection);
    // Removed on another device: gone here too (unless it's on a deck).
    for (const t of [...lib.tracks]) {
      if (t.key && removed[t.key] && removed[t.key] >= (t.updated ?? 0) && !this.onDeck(t) && !isCrate(t)) lib.drop(t);
    }
    lib.changed();
    this.after();
    void lib.fillKeeping();
    void this.pushNow();
  }

  /** Signed in with Google: the account, its library, and analyses done before signing in. */
  async signInWith(credential: string | { accessToken: string }): Promise<void> {
    try {
      this.account = await signIn(credential);
      await this.sync();
      for (const t of this.library.tracks) if (t.key && t.analysis && !isCrate(t)) await pushAnalysis(t.key, t.analysis);
    } catch (e) {
      this.account = { signedIn: false };
      throw e;
    }
  }

  async signOut(): Promise<void> {
    await signOut();
    this.account = { signedIn: false };
  }

  async deleteAccount(): Promise<void> {
    await deleteAccount();
    this.account = { signedIn: false };
  }
}
