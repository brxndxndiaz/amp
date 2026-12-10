<script lang="ts">
  /**
   * SOUND OUT: plugging in a controller can make it the computer's speaker. No
   * headphones on it? Play amp through the laptop instead (app/audio/output.ts).
   */
  import { currentSinkId, currentSinkLabel, hasOutputPicker, listOutputs, onSinkChange, pickWithBrowser, sinkSupported, useSink, type Output } from "../../audio/output";
  import { press } from "../actions";

  let name = $state(currentSinkLabel());
  let outputs = $state<Output[]>([]);
  let chosen = $state(currentSinkId());

  $effect(() => onSinkChange((label) => { name = label; chosen = currentSinkId(); }));

  // Asking for outputs may show the browser's permission prompt: on click.
  async function choose(): Promise<void> {
    if (hasOutputPicker()) { await pickWithBrowser(); return; }
    outputs = await listOutputs();
    chosen = currentSinkId();
  }
</script>

<div class="soundout" id="soundOut" hidden={!sinkSupported()}>
  <div class="row"><span class="mono small">SOUND OUT</span><span class="muted small" id="sinkName">{name}</span></div>
  <p class="muted small" id="sinkNote">plugging in a controller can make it the computer's speaker. no headphones on it? play amp through the laptop instead.</p>
  <div id="sinkList" class="sinklist">
    {#each outputs as o (o.id)}
      <button type="button" class="mini wide sink" class:on={o.id === chosen} data-sink={o.id} use:press={async () => { if (await useSink(o.id, o.id ? o.label : "")) chosen = o.id; }}>{o.label}</button>
    {/each}
  </div>
  <button type="button" class="btn ghost" id="sinkPick" onclick={choose}>choose where amp plays</button>
</div>
