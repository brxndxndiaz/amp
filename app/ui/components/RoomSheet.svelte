<script lang="ts">
  /** The room: who's here, the DJ and listen links, and what listeners can do. */
  import { useAmp } from "../../core/amp.svelte";
  import { other } from "../../state/ui.svelte";
  import type { SocialMode } from "../../room/session";
  import Sheet from "./Sheet.svelte";

  const amp = useAmp();
  const { ui, room } = amp;
  let copied = $state("");
  const MODES: [SocialMode, string][] = [["all", "chat and react"], ["react", "react only"], ["off", "just listen"]];

  $effect(() => { if (ui.sheet === "room") copied = ""; });

  const view = $derived.by(() => {
    void ui.v;
    const s = amp.session;
    if (!s) return null;
    const partner = s.partner();
    const heads = s.listeners + (s.role === "listen" ? 1 : 0);
    const who = s.role === "dj"
      ? s.boothFull ? "both decks are taken: you hear the room as it plays. when a DJ leaves, their deck is yours." : `you play deck ${s.home.toUpperCase()}. ${partner ? `DJ ${partner.home.toUpperCase()} is here.` : `DJ ${other(s.home).toUpperCase()} isn't here yet: send them the DJ link. until then you play both decks.`}`
      : "you're listening.";
    const l = room.links();
    return {
      who: `${who} ${heads} ${heads === 1 ? "person" : "people"} listening.`,
      dj: s.role === "dj", mode: s.mode,
      djLink: l.dj.replace(/^https?:\/\//, "").replace(/#k=.*/, "#k=…"),
      listenLink: l.listen.replace(/^https?:\/\//, ""),
    };
  });

  // Copy and share open system UI, so they act on click.
  async function copy(which: "dj" | "listen"): Promise<void> { copied = await room.copy(which); }
  async function share(which: "dj" | "listen"): Promise<void> { copied = await room.share(which); }
  function leave(): void {
    room.leave();
    void amp.ctx.close();
    location.assign("/app");
  }
</script>

<Sheet name="room" id="sheet" label="room" title="room" closeId="sheetClose">
  <p class="muted small" id="sheetWho">{view?.who ?? ""}</p>
  <div class="linkrow" id="djLinkRow" hidden={!view?.dj}>
    <div class="linktext"><span class="mono tiny muted">DJ LINK · for the other DJ only</span><span class="mono small" id="djLink">{view?.djLink ?? ""}</span></div>
    <button type="button" class="mini wide" data-copy="dj" onclick={() => copy("dj")}>COPY</button><button type="button" class="mini wide" data-share="dj" onclick={() => share("dj")}>SHARE</button>
  </div>
  <div class="linkrow">
    <div class="linktext"><span class="mono tiny muted">LISTEN LINK · for everyone else</span><span class="mono small" id="listenLink">{view?.listenLink ?? ""}</span></div>
    <button type="button" class="mini wide" data-copy="listen" onclick={() => copy("listen")}>COPY</button><button type="button" class="mini wide" data-share="listen" onclick={() => share("listen")}>SHARE</button>
  </div>
  <p class="mono tiny muted" id="copied">{copied}</p>
  <div class="modepick" id="modeRow" role="group" aria-label="what listeners can do" hidden={!view?.dj}>
    <span class="mono tiny muted">LISTENERS CAN</span>
    <div class="seg">{#each MODES as [m, text] (m)}<button type="button" class="segb" class:on={view?.mode === m} aria-pressed={view?.mode === m} data-mode={m} onclick={() => void amp.session?.setMode(m)}>{text}</button>{/each}</div>
  </div>
  <button type="button" class="btn ghost" id="leave" onclick={leave}>leave the room</button>
</Sheet>
