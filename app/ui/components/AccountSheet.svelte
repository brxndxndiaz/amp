<script lang="ts">
  /** Your account: signed in, what it keeps, signing out and deleting it. */
  import { useAmp } from "../../core/amp.svelte";
  import { isCrate } from "../../library/track";
  import GoogleSignIn from "./GoogleSignIn.svelte";
  import Sheet from "./Sheet.svelte";

  const amp = useAmp();
  const { ui, account, library } = amp;
  let sure = $state(false);
  let error = $state("");

  const count = $derived.by(() => { void library.v; return library.tracks.filter((t) => t.key && !isCrate(t)).length; });

  async function signedIn(token: string): Promise<void> {
    try { await account.signInWith({ accessToken: token }); } catch (e) { ui.flashNote((e as Error).message); }
  }

  async function remove(): Promise<void> {
    if (!sure) { sure = true; return; }
    try { await account.deleteAccount(); sure = false; } catch (e) { error = (e as Error).message; }
  }
</script>

<Sheet name="account" id="accountSheet" label="account" title="account" closeId="accountClose" onclose={() => { sure = false; error = ""; }}>
  <div id="accountBody">
    {#if account.signedIn}
      <p>signed in as <b>{account.account.name || "you"}</b>.</p>
      <p class="muted small">your library ({count} track{count === 1 ? "" : "s"}), covers, cue points and analyses are in your account, on every device you sign in on. audio stays where it is: tracks from Google Drive play on any device once you tap Drive there; tracks from a device play on that device, or on another once you add the same file there.</p>
      <button type="button" class="btn ghost" id="signOut" onclick={() => void account.signOut()}>sign out</button>
      <button type="button" class="btn ghost danger" id="deleteAccount" onclick={remove}>{error || (sure ? "tap again: this deletes your account's library for good (tracks on this device stay)" : "delete my account and its library")}</button>
    {:else}
      <p>sign in to keep your library on every device: tracks, covers, cue points and analyses.</p>
      <div id="gsiSheet">{#if ui.sheet === "account"}<GoogleSignIn onsigned={signedIn} />{/if}</div>
      <p class="muted small">amp only keeps your Google account id, name and picture, and your library's details. see <a href="/privacy" target="_blank" rel="noopener">privacy</a>.</p>
    {/if}
  </div>
</Sheet>
