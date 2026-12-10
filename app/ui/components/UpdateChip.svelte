<script lang="ts">
  /**
   * A newer amp. A page left open keeps running the old code. Every few minutes
   * (and on coming back to the tab) amp asks whether app.js changed, and if so
   * offers a reload: a chip, never on its own, because a DJ may be mid-mix.
   */
  import { onMount } from "svelte";

  let newer = $state(false);

  onMount(() => {
    let first = "";
    const check = async () => {
      try {
        const r = await fetch("/app.js", { method: "HEAD", cache: "no-store" });
        const tag = r.headers.get("etag") ?? r.headers.get("last-modified") ?? "";
        if (!tag) return;
        if (!first) { first = tag; return; }
        if (tag !== first) newer = true;
      } catch { /* offline */ }
    };
    void check();
    const timer = setInterval(check, 5 * 60_000);
    const onShow = () => { if (!document.hidden) void check(); };
    document.addEventListener("visibilitychange", onShow);
    return () => { clearInterval(timer); document.removeEventListener("visibilitychange", onShow); };
  });
</script>

<button type="button" class="roomchip mono updatechip" id="updateChip" hidden={!newer} title="a newer amp is out: reload to get it" onclick={() => location.reload()}>NEW VERSION · RELOAD</button>
