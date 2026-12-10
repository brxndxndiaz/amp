<script lang="ts">
  /** A sheet over the screen: tapping outside its card or ✕ closes it. */
  import type { Snippet } from "svelte";
  import { useAmp } from "../../core/amp.svelte";
  import type { Sheet } from "../../state/ui.svelte";

  let { name, id, label, title, closeId, card = "", onclose, children }: {
    name: Exclude<Sheet, null>;
    id: string;
    label: string;
    title: string;
    closeId: string;
    card?: string;
    onclose?: () => void;
    children: Snippet;
  } = $props();
  const { ui } = useAmp();

  function close(): void {
    onclose?.();
    ui.sheet = null;
  }
</script>

<div class="sheet" {id} hidden={ui.sheet !== name} role="dialog" aria-label={label} onclick={(e) => { if (e.target === e.currentTarget) close(); }} onkeydown={() => {}} tabindex="-1">
  <div class="sheetcard {card}">
    <div class="row"><span class="logo">{title}</span><button type="button" class="mini" id={closeId} aria-label="close" onclick={close}>✕</button></div>
    {@render children()}
  </div>
</div>
