<script lang="ts">
  /**
   * The first screen. At /r/<id>: a DJ link (with the room key in its fragment)
   * or a listen link. Anywhere else: home, to open a room or practise alone.
   * Audio may only start inside a finished tap (click), so these act on click.
   */
  import { onMount } from "svelte";
  import { ROOM_ID, fromSecret, newRoom, type RoomKeys } from "../room/keys";
  import { rememberAlone, wasAlone } from "../state/mode";
  import { lampSvg } from "./lamp";
  import HomeAccount from "./components/HomeAccount.svelte";

  let { onstart }: { onstart: (keys: RoomKeys | null, justOpened: boolean) => void } = $props();

  const roomPath = /^\/r\/([A-Za-z0-9_-]{22})\/?$/.exec(location.pathname);
  const roomId = roomPath && ROOM_ID.test(roomPath[1]) ? roomPath[1] : null;
  const secret = roomId ? new URLSearchParams(location.hash.slice(1)).get("k") : null;
  let note = $state("");

  async function enterRoom(): Promise<void> {
    const keys = secret ? await fromSecret(roomId!, secret) : { id: roomId!, pub: "", verify: null as unknown as CryptoKey, sign: null, secret: null };
    if (!keys) { note = "this DJ link isn't right: ask for it again."; return; }
    onstart(keys, false);
  }

  function alone(): void {
    rememberAlone(true);
    onstart(null, false);
  }

  async function openRoom(): Promise<void> {
    rememberAlone(false);
    const keys = await newRoom();
    history.replaceState(null, "", `/r/${keys.id}#k=${keys.secret}`);
    onstart(keys, true);
  }

  onMount(() => {
    if (roomId) return;
    if (location.pathname !== "/app") history.replaceState(null, "", "/app");
    // Practising alone and the page reloads: straight back to the decks (audio starts at the first tap).
    if (wasAlone()) onstart(null, false);
  });
</script>

<main class="start">
  <h1 class="brandmark">{@html lampSvg("lampbig", "amp")}<span>amp</span></h1>
  {#if roomId}
    <p class="muted">{secret ? "you've got a DJ link: you'll play a deck in this room, back to back with the other DJ." : "you're invited to listen. you'll hear the room 1.5 s behind the DJs, in step with every other listener."}</p>
    <button type="button" class="btn {secret ? 'a' : 'fg'}" id="go" onclick={enterRoom}>{secret ? "step into the booth" : "listen"}</button>
    <p class="mono tiny muted" id="startNote">{note}</p>
  {:else}
    <p class="muted">two decks and a mixer on your phone, like a pair of CDJs. play alone, or open a room and go back to back with another DJ while people listen.</p>
    <button type="button" class="btn a" id="openRoom" onclick={openRoom}>open a room</button>
    <button type="button" class="btn ghost" id="alone" onclick={alone}>practice alone</button>
    <div class="homeaccount" id="homeAccount">{#if !wasAlone()}<HomeAccount />{/if}</div>
  {/if}
</main>
