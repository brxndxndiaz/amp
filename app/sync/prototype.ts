import { createClient } from "@tapedb/tapedb";

import schema from "../../tapedb.schema";
import { AMP_WORKSPACE_ID } from "./workspace";
import { clockStatus, serverNow, startClock } from "./clock";
import { BASE_BPM, TRACKS } from "../tracks";
import { Mixer, STOPPED, beatAt, type DeckId, type DeckState } from "./mixer";

type Role = DeckId | "crowd";
interface Presence {
  role: Role;
  deck?: DeckState;
}

const CROWD_DELAY = 1500;
const app = document.getElementById("app")!;
const params = new URLSearchParams(location.search);
const clean = (s: string | null) => (s ?? "").toLowerCase().replace(/[^a-z0-9-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40);

const LOGO = `<svg class="fader" viewBox="0 0 320 28" aria-hidden="true"><rect x="0" y="12" width="152" height="4" rx="2" fill="#FF7A3D"/><rect x="168" y="12" width="152" height="4" rx="2" fill="#4D7CFF"/><rect x="146" y="0" width="28" height="28" rx="6" fill="#EDEDEA"/><rect x="158" y="6" width="4" height="16" rx="2" fill="#15151A"/></svg>`;

function home(): void {
  const room = clean(params.get("room")) || "sunday-set";
  app.innerHTML = `
    <main class="home">
      <h1 class="word">amp</h1>${LOGO}
      <p class="muted">two decks, two phones, one room. live only.</p>
      <label class="field"><span>room</span><input id="room" value="${room}" autocomplete="off" spellcheck="false"></label>
      <div class="roles">
        <button class="btn a" data-as="a">deck A</button>
        <button class="btn b" data-as="b">deck B</button>
        <button class="btn ghost" data-as="crowd">listen</button>
      </div>
    </main>`;
  app.querySelectorAll<HTMLButtonElement>("[data-as]").forEach((button) =>
    button.addEventListener("click", () => {
      const name = clean((document.getElementById("room") as HTMLInputElement).value) || "sunday-set";
      const as = button.dataset.as as Role;
      history.replaceState(null, "", `?room=${name}&as=${as}`);
      void join(name, as);
    })
  );
}

async function join(roomName: string, role: Role): Promise<void> {
  const mixer = new Mixer(role === "crowd" ? CROWD_DELAY : 0);
  await mixer.start(); // inside the tap, so phones allow sound
  app.innerHTML = `<main class="screen"><p class="muted center">syncing clock…</p></main>`;
  await startClock();

  const claim = async (): Promise<string> => {
    const response = await fetch("/_tapedb/claim", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ workspaceId: AMP_WORKSPACE_ID }),
    });
    if (!response.ok) throw Object.assign(new Error(`claim ${response.status}`), { status: response.status });
    return ((await response.json()) as { token: string }).token;
  };
  // The client is scoped to the claim's subject: this browser's anonymous id.
  const first = await claim();
  const sub = (JSON.parse(atob(first.split(".")[1].replace(/-/g, "+").replace(/_/g, "/"))) as { sub: string }).sub;
  let spare: string | null = first;
  const db = createClient({
    schema,
    url: location.origin,
    workspace: AMP_WORKSPACE_ID,
    userId: sub,
    getToken: async () => {
      const token = spare ?? (await claim());
      spare = null;
      return token;
    },
  });
  const room = db.$presence("room:" + roomName);

  // My own deck, if I'm a DJ: state changes are heard at once and published.
  let mine: DeckState = { ...STOPPED, at: serverNow(), seq: 1 };
  let lastSent = 0;
  let pending = 0;
  const publish = () => {
    const wait = 66 - (performance.now() - lastSent);
    if (wait > 0) {
      if (!pending) pending = window.setTimeout(() => ((pending = 0), publish()), wait);
      return;
    }
    lastSent = performance.now();
    room.set({ role, ...(role !== "crowd" ? { deck: mine } : {}) } satisfies Presence);
  };
  const change = (patch: Partial<DeckState>) => {
    const t = serverNow();
    mine = { ...mine, beat: beatAt(mine, t), ...patch, at: t, seq: mine.seq + 1 };
    if (role !== "crowd") mixer.apply(role, mine);
    publish();
    redraw();
  };
  if (role !== "crowd") mixer.apply(role, mine);
  publish();

  let peers: { clientId: string; presence: Presence }[] = [];
  const seen: Record<DeckId, string | null> = { a: null, b: null };
  room.subscribe(
    (list) => {
      peers = list.map((p) => ({ clientId: p.clientId, presence: (p.presence ?? { role: "crowd" }) as Presence }));
      for (const deck of ["a", "b"] as DeckId[]) {
        if (deck === role) continue;
        const dj = peers.find((p) => p.presence.role === deck && p.presence.deck);
        if (dj) {
          seen[deck] = dj.clientId;
          mixer.apply(deck, dj.presence.deck!);
        } else if (seen[deck]) {
          // The DJ left the booth: the deck stops where it is.
          seen[deck] = null;
          const t = serverNow();
          const last = mixer.current(deck);
          if (last?.playing) mixer.apply(deck, { ...last, beat: beatAt(last, t), playing: false, at: t, seq: last.seq + 1 });
        }
      }
      redraw();
    },
    { includeSelf: false, onError: (e: unknown) => console.error("presence", JSON.stringify(e)) }
  );

  (window as unknown as { __amp: unknown }).__amp = { mixer, serverNow, clockStatus, role, peers: () => peers };

  // ---- screen ----
  function crowdCount(): number {
    return peers.filter((p) => p.presence.role === "crowd").length + (role === "crowd" ? 1 : 0);
  }
  function deckLabel(d: DeckId): string {
    return d === role ? "YOU" : role === "crowd" ? "" : "PARTNER";
  }
  function strip(d: DeckId): string {
    return `<div class="strip" data-strip="${d}">${"<i></i>".repeat(16)}</div>`;
  }

  function deckCard(d: DeckId, control: boolean): string {
    const s = control ? mine : mixer.current(d);
    const bpm = s ? (BASE_BPM * s.rate).toFixed(1) : "—";
    const live = s?.playing ? TRACKS[s.track]?.name ?? "" : s ? "stopped" : "empty booth";
    const head = `<div class="row mono"><span class="${d}">DECK ${d.toUpperCase()}${deckLabel(d) ? " · " + deckLabel(d) : ""}</span><span class="muted">${bpm}</span></div>`;
    if (!control) return `<section class="card">${head}${strip(d)}<div class="track">${live}</div></section>`;
    return `<section class="card mine ${d}">${head}${strip(d)}
      <div class="tracks">${TRACKS.map((t, i) => `<button class="pill ${i === mine.track ? "on" : ""}" data-track="${i}">${t.name}</button>`).join("")}</div>
      <label class="slider"><span class="mono muted">PITCH</span><input type="range" id="pitch" min="-8" max="8" step="0.1" value="${((mine.rate - 1) * 100).toFixed(1)}"></label>
      <label class="slider"><span class="mono muted">VOLUME</span><input type="range" id="vol" min="0" max="1" step="0.01" value="${mine.vol}"></label>
      <div class="row gap">
        <button class="btn ${d} grow" id="play">${mine.playing ? "stop" : "play"}</button>
        <button class="btn ghost" id="sync">sync</button>
      </div>
    </section>`;
  }

  // Never rebuild the screen under a finger that is dragging a slider.
  function redraw(): void {
    if (document.activeElement instanceof HTMLInputElement && document.activeElement.type === "range") return;
    render();
  }

  function render(): void {
    const other: DeckId = role === "a" ? "b" : "a";
    const status = clockStatus();
    app.innerHTML = `<main class="screen">
      <header class="row"><span class="logo">amp</span><span class="live">● LIVE</span></header>
      <p class="muted">room · ${roomName} · ${crowdCount()} listening</p>
      ${role === "crowd" ? deckCard("a", false) + deckCard("b", false) + `<p class="muted mono small">you hear the room ${CROWD_DELAY / 1000} s behind the DJs, in step with everyone else.</p>` : deckCard(role, true) + deckCard(other, false)}
      <footer class="mono muted small">clock ±${Number.isFinite(status.rtt) ? (status.rtt / 2).toFixed(0) : "?"} ms</footer>
    </main>`;
    if (role === "crowd") return;
    app.querySelectorAll<HTMLButtonElement>("[data-track]").forEach((b) =>
      b.addEventListener("click", () => change({ track: Number(b.dataset.track), beat: 0 }))
    );
    app.querySelector("#play")!.addEventListener("click", () => change({ playing: !mine.playing }));
    app.querySelector<HTMLInputElement>("#pitch")!.addEventListener("input", (e) =>
      change({ rate: 1 + Number((e.target as HTMLInputElement).value) / 100 })
    );
    app.querySelector<HTMLInputElement>("#vol")!.addEventListener("input", (e) =>
      change({ vol: Number((e.target as HTMLInputElement).value) })
    );
    app.querySelector("#sync")!.addEventListener("click", () => {
      const partner = mixer.current(other);
      if (!partner?.playing) return;
      const t = serverNow();
      const mineBeat = beatAt(mine, t);
      let delta = (beatAt(partner, t) % 1) - (mineBeat % 1);
      if (delta > 0.5) delta -= 1;
      if (delta < -0.5) delta += 1;
      change({ rate: partner.rate, beat: mineBeat + delta });
    });
  }

  // Lights the current 16th of the bar on each deck, at this phone's listening time.
  function frame(): void {
    for (const d of ["a", "b"] as DeckId[]) {
      const el = app.querySelector(`[data-strip="${d}"]`);
      if (!el) continue;
      const s = d === role ? mine : mixer.current(d);
      const t = d === role ? serverNow() : mixer.now();
      const step = s?.playing ? Math.floor(((beatAt(s, t) * 4) % 16 + 16) % 16) : -1;
      el.querySelectorAll("i").forEach((cell, i) => cell.classList.toggle("on", i === step));
    }
    requestAnimationFrame(frame);
  }
  render();
  requestAnimationFrame(frame);
  // Redraw now and then so a deck card catches up with crowd-delayed changes.
  setInterval(redraw, 1000);
}

const as = params.get("as");
if (params.get("room") && (as === "a" || as === "b" || as === "crowd")) {
  app.innerHTML = `<main class="home"><h1 class="word">amp</h1>${LOGO}<p class="muted">room · ${clean(params.get("room"))}</p><button class="btn ${as === "crowd" ? "ghost" : as}" id="go">${as === "crowd" ? "tap to listen" : "tap to take deck " + as.toUpperCase()}</button></main>`;
  document.getElementById("go")!.addEventListener("click", () => void join(clean(params.get("room")), as));
} else {
  home();
}
