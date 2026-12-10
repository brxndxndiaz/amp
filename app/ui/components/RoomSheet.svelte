<script lang="ts">
  import { LOOK_OPTIONS, hex, type Look } from "../../lounge/look";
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
  // How this DJ looks in the lounge (the avatar's defaults where nothing was picked).
  const DEFAULT_LOOK: Look = { skin: 0xa8714f, top: "hoodie", hoodie: 0xcfc2aa, head: "beanie", beanie: 0x2e2a36, cans: 0x16161a };
  const myLook = $derived.by(() => { void amp.ui.v; return { ...DEFAULT_LOOK, ...(amp.session?.look ?? {}) } as Required<Look>; });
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
  {#if view?.dj}
    <div class="lookpick" role="group" aria-label="how you look in the lounge">
      <span class="mono tiny muted">YOU IN THE LOUNGE · what listeners see at the booth</span>
      {#each LOOK_OPTIONS as o (o.key)}
        {#if !(o.key === "beanie" && myLook.head === "hair")}
          <div class="lookrow"><span class="mono tiny muted">{o.label}</span>
            {#if o.swatches}
              {#each o.swatches as c (c)}<button type="button" class="swatch" class:on={myLook[o.key] === c} style:background={hex(c)} data-look={o.key} data-value={c} aria-label="{o.label.toLowerCase()} {hex(c)}" aria-pressed={myLook[o.key] === c} onclick={() => amp.session?.setLook({ [o.key]: c })}></button>{/each}
            {:else}
              {#each o.choices! as [v, text] (v)}<button type="button" class="chip mono" class:on={myLook[o.key] === v} data-look={o.key} data-value={v} aria-pressed={myLook[o.key] === v} onclick={() => amp.session?.setLook({ [o.key]: v } as Look)}>{text}</button>{/each}
            {/if}
          </div>
        {/if}
      {/each}
    </div>
  {/if}
  <div class="modepick" id="modeRow" role="group" aria-label="what listeners can do" hidden={!view?.dj}>
    <span class="mono tiny muted">LISTENERS CAN</span>
    <div class="seg">{#each MODES as [m, text] (m)}<button type="button" class="segb" class:on={view?.mode === m} aria-pressed={view?.mode === m} data-mode={m} onclick={() => void amp.session?.setMode(m)}>{text}</button>{/each}</div>
  </div>
  <button type="button" class="btn ghost" id="leave" onclick={leave}>leave the room</button>
</Sheet>
