<script lang="ts">
  /**
   * The decks, the mixer and the library on one screen, laid out for its size
   * (phone, landscape or booth: app/state/ui.svelte.ts). Every deck control exists
   * once per deck; CSS shows what the layout needs.
   */
  import { onMount } from "svelte";
  import { provideAmp, type Amp } from "../core/amp.svelte";
  import { wireKeyboard } from "../input/keyboard";
  import { onFrame } from "./frame";
  import { CHANNELS } from "../state/ui.svelte";
  import type { RoomKeys } from "../room/keys";
  import TopBar from "./components/TopBar.svelte";
  import DeckHead from "./components/DeckHead.svelte";
  import DeckBody from "./components/DeckBody.svelte";
  import ListenView from "./components/ListenView.svelte";
  import Social from "./components/Social.svelte";
  import Waves from "./components/Waves.svelte";
  import MixView from "./components/MixView.svelte";
  import FxPanel from "./components/FxPanel.svelte";
  import Browse from "./components/Browse.svelte";
  import RoomSheet from "./components/RoomSheet.svelte";
  import AccountSheet from "./components/AccountSheet.svelte";
  import KeysSheet from "./components/KeysSheet.svelte";
  import MidiSheet from "./components/MidiSheet.svelte";

  let { amp, keys, justOpened }: { amp: Amp; keys: RoomKeys | null; justOpened: boolean } = $props();
  // svelte-ignore state_referenced_locally
  provideAmp(amp); // one amp for the life of the booth
  // svelte-ignore state_referenced_locally
  const ui = amp.ui;

  /** What the room allows listeners: decides what's on screen. */
  const social = $derived.by(() => { void ui.v; return amp.session ? amp.session.mode : ""; });

  let browse: ReturnType<typeof Browse> | undefined = $state();

  onMount(() => {
    (window as unknown as { __amp: unknown }).__amp = amp.testHooks();
    const onResize = () => ui.applyLayout();
    addEventListener("resize", onResize);
    addEventListener("orientationchange", onResize);
    ui.applyLayout();
    const stopKeys = wireKeyboard(amp, {
      movePick: (step) => browse?.movePick(step),
      focusSearch: () => browse?.focusSearch(),
      openChat: () => amp.openChat(),
    });
    const stopFrame = onFrame(() => amp.frame());
    amp.startMidi();
    void (async () => {
      if (keys) amp.room.keys = keys;
      const restoring = amp.restore();
      if (keys) {
        if (await amp.joinRoom(keys)) { if (justOpened) ui.sheet = "room"; }
      }
      await restoring;
    })();
    return () => {
      removeEventListener("resize", onResize);
      removeEventListener("orientationchange", onResize);
      stopKeys();
      stopFrame();
    };
  });
</script>

<main class="deck" data-tab={ui.tab} data-cur={ui.cur} data-role={ui.role} data-lounge={ui.loungeOn ? "1" : ""} data-layout={ui.layout} data-one={ui.one ? "1" : ""} data-social={social}>
  <TopBar />
  {#each CHANNELS as ch (ch)}<DeckHead {ch} />{/each}
  <ListenView />
  <Social />
  <Waves />
  {#each CHANNELS as ch (ch)}<DeckBody {ch} />{/each}
  <MixView />
  {#if ui.one}<FxPanel />{/if}
  <Browse bind:this={browse} />
  <RoomSheet />
  <AccountSheet />
  <KeysSheet />
  <MidiSheet />
</main>
