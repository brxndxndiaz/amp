<script lang="ts">
  /** Keyboard shortcuts, two hands for two decks (app/input/keymap.ts). */
  import { keyFor, type DeckKey } from "../../input/keymap";
  import type { Ch } from "../../mix/mixer";
  import Sheet from "./Sheet.svelte";

  const both = (f: (ch: Ch) => string[]): [string[], string[]] => [f("a"), f("b")];
  const one = (k: DeckKey) => both((ch) => [keyFor(ch, k)]);
  const ROWS: [string, [string[], string[]]][] = [
    ["play / pause", one("play")],
    ["cue (hold to preview)", one("cue")],
    ["sync", one("sync")],
    ["glide to this track's tempo", both((ch) => ["⇧" + keyFor(ch, "sync")])],
    ["master tempo (key lock)", one("mt")],
    ["hot cues 1–4", both((ch) => (["h0", "h1", "h2", "h3"] as DeckKey[]).map((k) => keyFor(ch, k)))],
    ["nudge back · ahead (hold)", both((ch) => [keyFor(ch, "back"), keyFor(ch, "fwd")])],
    ["tempo − · + (⇧ ×10)", both((ch) => [keyFor(ch, "down"), keyFor(ch, "up")])],
    ["4-beat loop", one("loop")],
    ["headphones cue", one("pfl")],
  ];
</script>

<Sheet name="keys" id="keysSheet" label="keyboard shortcuts" title="keyboard" closeId="keysClose" card="keyscard">
  <table class="keys mono small">
    <thead><tr><th></th><th class="a">DECK A</th><th class="b">DECK B</th></tr></thead>
    <tbody>
      {#each ROWS as [what, keys] (what)}
        <tr><td>{what}</td>{#each keys as ks, i (i)}<td>{#each ks as k, j (j)}{j ? " " : ""}<kbd>{k}</kbd>{/each}</td>{/each}</tr>
      {/each}
      <tr><td>crossfader ← · → · centre</td><td colspan="2"><kbd>G</kbd> <kbd>H</kbd> · <kbd>⇧G</kbd> <kbd>⇧H</kbd> all the way · <kbd>B</kbd> centre</td></tr>
      <tr><td>tracks: move · load on A · B</td><td colspan="2"><kbd>↑</kbd> <kbd>↓</kbd> · <kbd>⇧←</kbd> <kbd>⇧→</kbd> (<kbd>↵</kbd> from the search box: the selected deck)</td></tr>
      <tr><td>in a room: say something in the chat</td><td colspan="2"><kbd>↵</kbd></td></tr>
      <tr><td>play / pause the selected deck</td><td colspan="2"><kbd>space</kbd></td></tr>
      <tr><td>search · leave it</td><td colspan="2"><kbd>/</kbd> · <kbd>esc</kbd></td></tr>
      <tr><td>next screen</td><td colspan="2"><kbd>tab</kbd></td></tr>
      <tr><td>this sheet</td><td colspan="2"><kbd>?</kbd></td></tr>
    </tbody>
  </table>
  <p class="muted small">⇧ with a hot cue key clears it. keys follow where they sit, so they work the same on any keyboard layout.</p>
</Sheet>
