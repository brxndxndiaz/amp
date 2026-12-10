<script lang="ts">
  /** The top bar: the live lamp and name, room, controller, chat, keys and account chips, the deck switch and tabs. */
  import { useAmp } from "../../core/amp.svelte";
  import { other, CHANNELS, type Tab } from "../../state/ui.svelte";
  import { lampSvg, setLamp } from "../lamp";
  import { press } from "../actions";
  import { CONTROLLER_ICON } from "../icons";
  import UpdateChip from "./UpdateChip.svelte";

  const amp = useAmp();
  const { ui, mixer } = amp;
  const TABS: Tab[] = ["DECK", "MIX", "BROWSE"];
  let lampEl: HTMLElement | undefined = $state();

  const view = $derived.by(() => {
    void ui.v;
    const air = (ch: "a" | "b") => mixer.onAir(ch) && amp.decks[ch].playing;
    return { airA: air("a"), airB: air("b"), cur: air(ui.cur), playing: { a: amp.decks.a.playing, b: amp.decks.b.playing } };
  });

  // The logo is the room's ON AIR lamp: each half lit while its deck is heard.
  $effect(() => { if (lampEl) setLamp(lampEl, { a: view.airA, b: view.airB }); });

  const room = $derived.by(() => {
    void ui.v;
    const s = amp.session;
    if (!s) return null;
    const heads = s.listeners + (s.role === "listen" ? 1 : 0);
    const crowd = `${heads} listening`;
    const state = s.status === "live" ? "" : s.status === "connecting" ? "connecting…" : s.status === "offline" ? "offline" : "reconnecting…";
    const partner = s.partner();
    const text = amp.room.failed ? "can't reach the room"
      : state ? state
      : s.role === "listen" ? `● LIVE · ${crowd}`
      : s.boothFull ? "booth full · watching"
      : partner ? `● B2B · ${crowd}` : `waiting for ${other(s.home).toUpperCase()} · ${crowd}`;
    return { text, live: !state && (s.role === "listen" || !!partner) };
  });

  const midi = $derived.by(() => {
    void ui.v;
    const m = amp.midi;
    if (!m || amp.listening) return null;
    const devs = m.devices;
    const label = m.status === "on"
      ? devs.length === 0 ? "NO CONTROLLER" : devs.length === 1 ? `● ${shortName(devs[0])}` : `● ${devs.length} CONTROLLERS`
      : m.status === "asking" ? "CONTROLLER…" : m.status === "denied" ? "MIDI BLOCKED" : "CONTROLLER";
    return { label, live: m.status === "on" && devs.length > 0 };
  });

  const chatChip = $derived.by(() => { void ui.v; return amp.session?.role === "dj" && amp.session.mode === "all"; });
  const acct = $derived(amp.account.account);

  function shortName(d: { name: string; known: { name: string } | null }): string {
    return (d.known?.name ?? d.name).replace(/^(Pioneer DJ|Numark|Hercules DJControl)\s+/i, "").slice(0, 18).toUpperCase();
  }
</script>

<div class="top">
  <div class="brand">
    <!-- The lamp and name go home (alone): to open a room or come back later. -->
    <span class="logo" role="button" tabindex="-1" onclick={() => amp.goHome()} onkeydown={() => {}}><span data-lampmark bind:this={lampEl}>{@html lampSvg("lampmark", "amp: the lamp shows which deck is on air")}</span><span>amp</span></span>
    <button type="button" class="roomchip mono" class:live={room?.live} id="roomChip" hidden={!room} onclick={() => { ui.sheet = "room"; }}>{room?.text ?? ""}</button>
  </div>
  <button type="button" class="roomchip mono" class:icon={ui.layout === "phone"} class:live={midi?.live} id="midiChip" hidden={!midi}
    aria-label={midi ? `controller: ${midi.label.replace("● ", "").toLowerCase()}` : undefined}
    onclick={() => { ui.sheet = "midi"; }}>
    <!-- A portrait phone has no room for words up there: the controller glyph, lit when one is connected. -->
    {#if ui.layout === "phone"}{@html CONTROLLER_ICON}{:else}{midi?.label ?? "CONTROLLER"}{/if}
  </button>
  <UpdateChip />
  <button type="button" class="roomchip mono" id="chatChip" hidden={!chatChip} onclick={() => amp.openChat()}>↵ CHAT</button>
  <button type="button" class="roomchip mono" id="keysChip" aria-label="keyboard shortcuts" title="keyboard shortcuts (?)" onclick={() => { ui.sheet = "keys"; }}>KEYS</button>
  <!-- Top right: who's signed in, one tap from signing out (or in). -->
  <button type="button" class="acctchip" class:on={acct.signedIn} id="accountChip" aria-label="your account: sign in or out" onclick={() => { ui.sheet = "account"; }}>
    <span class="avatar" data-avatar hidden={!acct.signedIn} style:background-image={acct.picture ? `url("${acct.picture.replace(/"/g, "")}")` : ""}>{acct.picture ? "" : amp.account.firstName.slice(0, 1).toUpperCase()}</span>
    <span class="mono" data-acctname>{acct.signedIn ? amp.account.firstName : "SIGN IN"}</span>
  </button>
  <div class="deckswitch" role="group" aria-label="which deck the controls drive">
    {#each CHANNELS as ch (ch)}
      <button type="button" class="ds {ch}" class:on={ui.cur === ch} class:playing={view.playing[ch]} data-deck={ch} use:press={() => { ui.cur = ch; }}>{ch.toUpperCase()}</button>
    {/each}
  </div>
  <nav class="tabs">
    {#each TABS as t (t)}
      <!-- the tab buttons only carry data-tab with <main>: a press handler is on each button, never on <main> -->
      <button type="button" class="tab" class:on={ui.tab === t} data-tab={t} use:press={() => { ui.tab = t; }}>{t}</button>
    {/each}
  </nav>
  <span class="lamp mono small" class:on={view.cur} id="lamp">{view.cur ? "● ON AIR" : "○ OFF AIR"}</span>
</div>
