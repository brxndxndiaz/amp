<script lang="ts">
  /** The room's chat, reactions and tracklist. What the room allows decides what's on screen (CSS, by data-social). */
  import { useAmp } from "../../core/amp.svelte";
  import { REACTIONS } from "../../room/session";
  import { chatName, saveChatName } from "../../room/room.svelte";
  import { press } from "../actions";

  const amp = useAmp();
  const { ui, room } = amp;
  let input: HTMLInputElement | undefined = $state();
  let log: HTMLElement | undefined = $state();
  let text = $state("");
  let naming = $state(false);
  let cool = $state(0);

  const name = $derived.by(() => { void ui.v; void amp.account.account; return chatName(amp.account.account.name, amp.session); });

  // Newest line in view.
  $effect(() => { void room.received; queueMicrotask(() => { if (log) log.scrollTop = log.scrollHeight; }); });

  function submit(e: SubmitEvent): void {
    e.preventDefault();
    const v = text.trim();
    const s = amp.session;
    if (!v || !s) return;
    if (naming) {
      // Renaming: what's typed is the new name.
      saveChatName(v.slice(0, 24));
      s.setName(v.slice(0, 24));
      naming = false;
      text = "";
      amp.changed();
      return;
    }
    s.say(v);
    text = "";
  }

  function react(emoji: string): void {
    const s = amp.session;
    if (!s || s.reactWait() > 0) return;
    s.react(emoji);
    // Out of reactions for a moment: the buttons rest until the next one is ready, and show it.
    const wait = s.reactWait();
    if (wait > 0) { cool = wait; setTimeout(() => { cool = 0; }, wait); }
  }

  function askName(): void {
    naming = true;
    text = "";
    input?.focus();
  }

  const find = (n: string) => window.open(`https://open.spotify.com/search/${encodeURIComponent(n.replace(/\s*\(.*?\)\s*/g, " "))}`, "_blank", "noopener");
  const time = (at: number) => new Date(at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
</script>

<section class="social" id="social">
  <div class="reactbar" class:cooling={cool > 0} style:--cool="{cool}ms" role="group" aria-label="react">
    {#each REACTIONS as e (e)}<button type="button" class="react" data-react={e} aria-label="react {e}" use:press={() => react(e)}>{e}</button>{/each}
  </div>
  <div class="chatlog" id="chatLog" aria-live="polite" bind:this={log}>
    {#each room.chat as line (line.key)}
      <p class="chatline" class:dj={line.dj} class:self={line.self}><span class="who mono">{line.dj && !/^DJ\b/.test(line.name) ? `${line.name} · DJ` : line.name}</span> {line.text}</p>
    {:else}
      <p class="muted small chatempty">say hi. everyone in the room sees it, live; nothing is kept.</p>
    {/each}
  </div>
  <!-- A tap anywhere on the chat box puts the caret in it, whatever the browser thinks of the page around it. -->
  <form class="chatform" id="chatForm" autocomplete="off" onsubmit={submit} onpointerup={(e) => { if (!(e.target as HTMLElement).closest(".chatsend") && document.activeElement !== input) input?.focus(); }}>
    <input id="chatInput" maxlength="240" placeholder={naming ? "your name in the chat, then SEND" : "say something"} aria-label="chat message" enterkeyhint="send" bind:this={input} bind:value={text}>
    <button type="submit" class="btn ghost chatsend">SEND</button>
  </form>
  <div class="mono tiny muted chatname">you're <button type="button" class="linkbtn" id="chatNameBtn" onclick={askName}>{name} · change</button></div>
  <details class="tracklist" id="trackHistory"><summary class="mono tiny muted">PLAYED SO FAR</summary>
    <ol id="historyList">
      {#each room.played as p (p.name)}<li><span class="mono tiny muted">{time(p.at)}</span> <span>{p.name}</span> <button type="button" class="linkbtn" data-find={p.name} onclick={() => find(p.name)}>find it</button></li>{/each}
    </ol>
  </details>
</section>
