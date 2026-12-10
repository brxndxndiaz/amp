<script lang="ts">
  /** The controller sheet: connected controllers, LEARN for ones amp doesn't know, and where the sound comes out. */
  import { useAmp } from "../../core/amp.svelte";
  import { LEARN_ROWS } from "../../midi/midi";
  import { press } from "../actions";
  import Sheet from "./Sheet.svelte";
  import SoundOut from "./SoundOut.svelte";

  const amp = useAmp();
  const { ui } = amp;
  const KNOWN_LIST = "Pioneer DJ DDJ-400, DDJ-FLX4 and DDJ-200, Numark Party Mix and DJ2GO2 Touch, and Hercules DJControl Inpulse 200 and 300";
  /** Which controller's LEARN list is open. */
  let open = $state<string | null>(null);

  const view = $derived.by(() => {
    void ui.v;
    const m = amp.midi;
    if (!m) return null;
    const devs = m.devices;
    const room = amp.session ? " in this room it plays your deck and the shared mixer, like the screen: your partner's deck doesn't answer it." : "";
    const note =
      m.status === "denied" ? "the browser blocked MIDI for amp. allow MIDI devices in this site's settings, then tap connect again."
      : m.status === "on" && devs.length === 0 ? "connected, but no controller is plugged in. plug one in over USB and it shows up here."
      : m.status === "on" ? `amp knows the ${KNOWN_LIST}. anything else you can teach with LEARN.${room} sound and your headphone cue come out of this ${ui.layout === "phone" ? "phone" : "device"}'s audio, not the controller's headphone socket.`
      : `plug a DJ controller in over USB, then connect. amp knows the ${KNOWN_LIST}; anything else you can teach.${room}`;
    const learning = m.learning;
    return {
      note, on: m.status === "on",
      devices: devs.map((d) => {
        const mapped = m.mapped(d.name);
        return {
          name: d.name, title: d.known?.name ?? d.name, taught: !!d.taught,
          state: d.known ? `amp knows this one${d.taught ? ", plus what you taught it" : ""}.` : d.taught ? `taught on this device: ${mapped.size} controls.` : "amp doesn't know this one yet: teach it with LEARN.",
          rows: LEARN_ROWS.map((r) => {
            const busy = learning?.device === d.name && learning.row.key === r.key;
            return {
              row: r, busy, canFinish: busy && !!learning?.first,
              hint: busy ? (r.jog ? `turn it once round, clockwise · ${Math.abs(learning!.ticks)} ticks` : "move it now…") : mapped.has(r.key) ? "SET" : "—",
            };
          }),
        };
      }),
    };
  });

  // The sheet shows only for DJs with Web MIDI.
  $effect(() => { if (ui.sheet === "midi" && (!amp.midi || amp.listening)) ui.sheet = null; });
</script>

<Sheet name="midi" id="midiSheet" label="controller" title="controller" closeId="midiClose" card="midicard" onclose={() => amp.midi?.cancelLearn()}>
  <p class="muted small" id="midiNote">{view?.note ?? ""}</p>
  <div id="midiDevices" class="mididevices">
    {#each view?.devices ?? [] as d (d.name)}
      <div class="mididev" data-dev={d.name}>
        <div class="row"><div class="linktext"><span class="mono small">{d.title}</span><span class="muted small">{d.state}</span></div>
          <button type="button" class="mini wide" data-learnopen use:press={() => { amp.midi?.cancelLearn(); open = open === d.name ? null : d.name; }}>{open === d.name ? "CLOSE" : "LEARN"}</button></div>
        {#if open === d.name}
          <div class="learnlist">
            {#each d.rows as r (r.row.key)}
              <div class="learnrow" class:busy={r.busy}><span class="mono small">{r.row.label}</span><span class="mono tiny muted hint">{r.hint}</span>
                {#if r.busy}
                  {#if r.row.jog}<button type="button" class="mini wide" data-jogdone disabled={!r.canFinish} use:press={() => amp.midi?.finishJog()}>DONE</button>{/if}
                  <button type="button" class="mini wide" data-learncancel use:press={() => amp.midi?.cancelLearn()}>CANCEL</button>
                {:else}
                  <button type="button" class="mini wide" data-learn={r.row.key} use:press={() => amp.midi?.startLearn(d.name, r.row)}>LEARN</button>
                {/if}
              </div>
            {/each}
          </div>
          {#if d.taught}<button type="button" class="btn ghost" data-forget use:press={() => amp.midi?.forget(d.name)}>forget what I taught it</button>{/if}
        {/if}
      </div>
    {/each}
  </div>
  <!-- Asking for MIDI shows the browser's permission prompt, so this acts on click. -->
  <button type="button" class="btn fg" id="midiConnect" hidden={view?.on} onclick={() => void amp.midi?.connect()}>connect a controller</button>
  <SoundOut />
</Sheet>
