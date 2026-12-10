<script lang="ts">
  /**
   * Home, a room invite, or the decks. Audio may only start inside a tap, so the
   * decks (and everything that plays) are made when the start screen is tapped.
   */
  import Start from "./Start.svelte";
  import Booth from "./Booth.svelte";
  import { Amp } from "../core/amp.svelte";
  import { unlock } from "../audio/output";
  import type { RoomKeys } from "../room/keys";

  let amp = $state.raw<Amp | null>(null);
  let keys = $state.raw<RoomKeys | null>(null);
  let justOpened = $state(false);

  function begin(roomKeys: RoomKeys | null, opened: boolean): void {
    if (amp) return;
    keys = roomKeys;
    justOpened = opened;
    amp = new Amp(unlock());
  }
</script>

{#if amp}
  <Booth {amp} {keys} {justOpened} />
{:else}
  <Start onstart={begin} />
{/if}
