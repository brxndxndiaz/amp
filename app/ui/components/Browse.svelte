<script lang="ts">
  /**
   * BROWSE: your tracks (and, in a room, the tracks your partner played), with
   * search, sorting, and LOAD per deck. Tracks come from a folder, files, Dropbox
   * or Google Drive. A phone loads onto the selected deck; wider screens show both.
   */
  import { useAmp } from "../../core/amp.svelte";
  import { CHANNELS } from "../../state/ui.svelte";
  import { canPickFolders, canRememberFolders, fromInput, pickFolder } from "../../library/folders";
  import { chooseFromDropbox, dropboxAvailable, preloadDropbox } from "../../sources/dropbox";
  import { chooseFromDrive, driveAvailable, preloadDrive } from "../../sources/gdrive";
  import { bpmText, current, durationOf, isCrate, keyColor, label, rowBpm, rowKey, type Track } from "../../library/track";
  import { clock } from "../../ui/draw";
  import { DRIVE_ICON, DROPBOX_ICON, FILES_ICON, FOLDER_ICON, NOTE_ICON, PERSON_ICON, SEARCH_ICON } from "../icons";
  import type { SortKey } from "../../library/library.svelte";
  import { TRACK_COLORS } from "../../library/query";
  import type { Played } from "../../library/collection.svelte";
  import type { Ch } from "../../mix/mixer";

  const amp = useAmp();
  const { ui, library, controls, collection } = amp;
  const COLUMNS: { by: SortKey; label: string; cls: string }[] = [
    { by: "title", label: "TITLE", cls: "" }, { by: "artist", label: "ARTIST", cls: "col" }, { by: "album", label: "ALBUM", cls: "col" },
    { by: "bpm", label: "BPM", cls: "num" }, { by: "key", label: "KEY", cls: "num" }, { by: "time", label: "TIME", cls: "num" }, { by: "rating", label: "RATING", cls: "num" },
  ];
  const BUSY = /^(sending|reading|downloading|waiting|removing|too big|couldn't|this file|not kept)/;
  const SESSION_NOTE = "LOAD sends one of your tracks to the room (20 MB at most) so your partner and the listeners hear it. tracks your partner played are listed too.";

  let fileInput: HTMLInputElement | undefined = $state();
  let folderInput: HTMLInputElement | undefined = $state();
  let search: HTMLInputElement | undefined = $state();
  let listEl: HTMLElement | undefined = $state();
  /** The row whose menu (stars, colour, playlists) is open. */
  let menuFor = $state("");
  /** Naming a new playlist (with this track in it, if any), or renaming the open one. */
  let naming = $state<{ with?: string; rename?: string } | null>(null);
  let nameText = $state("");

  interface Row {
    t: Track; title: string; artist: string; album: string; status: string; where: string; whereWide: string; checkGrid: boolean;
    bpm: string; key: string; keyColor: string | null; dur: string; pending: boolean;
    slots: { ch: Ch; kind: "on" | "empty" | "load"; disabled: boolean }[]; removable: boolean; crate: boolean;
    rating: number; color: string; uid: string;
  }

  function row(t: Track, targets: Ch[]): Row {
    const { title, artist } = label(t);
    const where = t.crate ? `played by ${t.crate.by ? "DJ " + t.crate.by.toUpperCase() : "a DJ"}` : artist || t.path || t.source;
    const on = CHANNELS.filter((ch) => amp.bay.holds(ch, t));
    const busy = BUSY.test(t.status);
    const dur = durationOf(t), key = rowKey(t);
    return {
      t, title, artist, album: t.album ?? "", status: t.status, where,
      // Wide screens: artist and album get their own columns; the line under the title says where the file is.
      whereWide: t.crate ? where : t.path || t.source,
      checkGrid: current(t.analysis) && !!t.analysis?.grid?.unsure,
      bpm: bpmText(rowBpm(t)), key, keyColor: keyColor(key), dur: dur ? clock(dur) : "",
      pending: amp.analysis.queued(t),
      // Every row has the same slots in the same places: one per deck, then remove. A slot that has nothing to do stays empty.
      slots: targets.map((ch) => ({ ch, kind: on.includes(ch) ? "on" : busy ? "empty" : "load", disabled: amp.decks[ch].playing })),
      removable: !on.length && !t.status.startsWith("sending") && (!!t.crate || !isCrate(t)),
      crate: !!t.crate, rating: t.rating ?? 0, color: t.color ?? "", uid: t.id,
    };
  }

  const list = $derived.by(() => {
    void library.v; void ui.v;
    // Phone: LOAD goes to the selected deck. Wider screens show both decks. In a room, only decks this phone plays.
    const targets = (ui.layout === "phone" ? [ui.cur] : [...CHANNELS]).filter((ch) => amp.mine(ch));
    void collection.v;
    const view = library.view;
    // History: each day's tracks in the order they played; a track no longer in your library still reads as it was.
    if (view === "history") {
      const q = library.query.trim();
      const days = collection.history.map((h) => ({ day: h.day, rows: h.played.map((p) => ({ p, r: libraryRow(p, targets) })).filter((x) => !q || (x.r ? library.matches(x.r.t) : `${x.p.title} ${x.p.artist}`.toLowerCase().includes(q.toLowerCase()))) }));
      return { yours: [] as Row[], room: [] as Row[], folders: [] as typeof library.reopen, days, list: null };
    }
    const pl = view.startsWith("pl:") ? collection.find(view.slice(3)) : undefined;
    if (view !== "all" && !pl) queueMicrotask(() => { library.view = "all"; });
    const yours = pl ? library.inList(pl.keys) : library.sortedYours();
    if (pl && library.sort.by) yours.sort((a, b) => library.compareFor(a, b));
    const room = amp.session && !pl ? library.sortedRoom() : [];
    return { yours: yours.map((t) => row(t, targets)), room: room.map((t) => row(t, targets)), folders: pl ? [] : [...library.reopen], days: [] as { day: string; rows: { p: Played; r: Row | null }[] }[], list: pl ?? null };
  });

  function libraryRow(p: Played, targets: Ch[]): Row | null {
    const t = library.byKey(p.key);
    return t ? { ...row(t, targets), uid: `${p.at}` } : null;
  }

  function newList(): void {
    const n = naming;
    if (!n) return;
    if (n.rename) collection.rename(n.rename, nameText);
    else {
      const p = collection.newPlaylist(nameText, n.with ? [n.with] : []);
      if (p && !n.with) library.view = `pl:${p.id}`;
    }
    naming = null; nameText = "";
  }

  // Whenever the library is on screen, Dropbox's and Google's pickers get ready.
  $effect(() => {
    if (!ui.libraryShown) return;
    if (dropboxAvailable()) void preloadDropbox().catch(() => {});
    if (driveAvailable()) void preloadDrive().catch(() => {});
  });

  /** The arrow keys: move the picked track. */
  export function movePick(step: number): void {
    const rows = [...list.yours, ...list.room];
    if (!rows.length) return;
    const i = rows.findIndex((r) => r.t.id === ui.picked);
    ui.picked = rows[Math.max(0, Math.min(rows.length - 1, i < 0 ? 0 : i + step))].t.id;
    queueMicrotask(() => listEl?.querySelector(".item.picked")?.scrollIntoView({ block: "nearest" }));
  }

  export function focusSearch(): void {
    queueMicrotask(() => search?.focus());
  }

  function remove(t: Track): void {
    if (t.crate) void amp.crate.remove(t);
    else library.removeYours(t);
  }

  // LOAD and remove act on pointerdown; a keyboard press is a click with no pointer.
  function act(e: PointerEvent | MouseEvent, f: () => void): void {
    if ((e.currentTarget as HTMLButtonElement).disabled) return;
    if (e.type === "pointerdown") { e.preventDefault(); f(); }
    else if ((e as MouseEvent).detail === 0) f();
  }

  function picked(e: Event, source: "file" | "folder"): void {
    const input = e.target as HTMLInputElement;
    // A rekordbox collection (.xml) among them: its cues and grids, for the tracks it lists.
    for (const f of Array.from(input.files ?? [])) if (/\.xml$/i.test(f.name)) void library.importRekordbox(f);
    if (input.files?.length) library.addFound(fromInput(input.files), source);
    input.value = "";
  }

  // A folder: Chrome and Edge on a computer remember it for next time; elsewhere the folder input lists it for this visit.
  function addFolder(): void {
    if (canRememberFolders()) void pickFolder().then((h) => { if (h) void library.addFolder(h); });
    else folderInput?.click();
  }
</script>

{#snippet trackRow(r: Row)}
  <div class="item" class:picked={r.t.id === ui.picked} data-id={r.t.id} style:--tc={r.color || null}>
    {#if r.t.cover}<div class="cover" class:tinted={!!r.color} style:background-image="url('{r.t.cover}')"></div>{:else}<div class="cover" class:tinted={!!r.color}>{@html NOTE_ICON}</div>{/if}
    <div class="meta">
      <div class="name">{r.title}</div>
      <div class="sub small muted narrow">{#if r.status}<span class="status">{r.status}</span>{:else}{r.where}{#if r.checkGrid} <span class="status">· check grid</span>{/if}{/if}<span class="inline mono">{" · "}{r.bpm || "–"} · {#if r.key}<span style:color={r.keyColor ?? "inherit"}>{r.key}</span>{:else}–{/if} · {r.dur || "–"}{#if r.rating} · <span class="stars">{"★".repeat(r.rating)}</span>{/if}</span></div>
      <div class="sub small muted wide">{#if r.status}<span class="status">{r.status}</span>{:else}{r.whereWide}{#if r.checkGrid} <span class="status">· check grid</span>{/if}{/if}</div>
    </div>
    <span class="col">{#if r.artist}{r.artist}{:else}<span class="none">–</span>{/if}</span>
    <span class="col">{#if r.album}{r.album}{:else}<span class="none">–</span>{/if}</span>
    {#snippet none()}{#if r.pending}<span class="none pending" title="being analysed">···</span>{:else}<span class="none">–</span>{/if}{/snippet}
    <span class="num mono">{#if r.bpm}{r.bpm}{:else}{@render none()}{/if}</span>
    <span class="num mono key">{#if r.key}<span class="keychip" style:--k={r.keyColor ?? "var(--fg)"}>{r.key}</span>{:else}{@render none()}{/if}</span>
    <span class="num mono">{#if r.dur}{r.dur}{:else}{@render none()}{/if}</span>
    <span class="num stars rate" data-rating={r.rating}>{#if !r.crate && r.t.key}{#each [1, 2, 3, 4, 5] as n (n)}<button type="button" class="star" class:on={n <= r.rating} aria-label="{n} star{n > 1 ? 's' : ''}" data-star={n} onclick={() => library.setRating(r.t, n)}>{n <= r.rating ? "★" : "☆"}</button>{/each}{/if}</span>
    <div class="acts">
      {#if list.list && !library.sort.by && !library.query.trim()}
        <button type="button" class="mini mv" aria-label="move up" data-up={r.t.id} onclick={() => collection.move(list.list!.id, r.t.key!, -1)}>▲</button>
        <button type="button" class="mini mv" aria-label="move down" data-down={r.t.id} onclick={() => collection.move(list.list!.id, r.t.key!, 1)}>▼</button>
      {/if}
      {#each r.slots as s (s.ch)}
        {#if s.kind === "on"}<span class="slot ondeck {s.ch}">ON {s.ch.toUpperCase()}</span>
        {:else if s.kind === "empty"}<span class="slot"></span>
        {:else}<button type="button" class="slot load {s.ch}" data-load={r.t.id} data-to={s.ch} disabled={s.disabled} onpointerdown={(e) => act(e, () => void controls.load(r.t, s.ch))} onclick={(e) => act(e, () => void controls.load(r.t, s.ch))}>LOAD {s.ch.toUpperCase()}</button>{/if}
      {/each}
      {#if !r.crate && r.t.key}<button type="button" class="mini more" class:on={menuFor === r.uid} data-more={r.t.id} aria-label="rating, colour and playlists" aria-expanded={menuFor === r.uid} onclick={() => { menuFor = menuFor === r.uid ? "" : r.uid; naming = null; }}>⋯</button>{:else}<span class="more"></span>{/if}
      {#if list.list && r.t.key}<button type="button" class="mini rm" data-takeout={r.t.id} aria-label="take out of this playlist" onclick={() => collection.takeOut(list.list!.id, r.t.key!)}>✕</button>
      {:else if r.removable && library.view !== "history"}<button type="button" class="mini rm" data-remove={r.t.id} aria-label={r.crate ? "remove from the room" : "remove from amp"} onpointerdown={(e) => act(e, () => remove(r.t))} onclick={(e) => act(e, () => remove(r.t))}>✕</button>{:else}<span class="rm"></span>{/if}
    </div>
  </div>
  {#if menuFor === r.uid && r.t.key}
    {@const key = r.t.key}
    <div class="trackmenu" role="group" aria-label="{r.title}: rating, colour and playlists">
      <div class="tmrow"><span class="mono tiny muted">RATING</span>
        {#each [1, 2, 3, 4, 5] as n (n)}<button type="button" class="star big" class:on={n <= r.rating} data-mstar={n} aria-label="{n} star{n > 1 ? 's' : ''}" onclick={() => library.setRating(r.t, n)}>{n <= r.rating ? "★" : "☆"}</button>{/each}
      </div>
      <div class="tmrow"><span class="mono tiny muted">COLOUR</span>
        {#each TRACK_COLORS as c (c.hex)}<button type="button" class="swatch" class:on={r.color === c.hex} style:background={c.hex} data-tcolor={c.name} aria-label={c.name} onclick={() => library.setColor(r.t, r.color === c.hex ? "" : c.hex)}></button>{/each}
      </div>
      <div class="tmrow wrap"><span class="mono tiny muted">PLAYLISTS</span>
        {#each collection.playlists as p (p.id)}<button type="button" class="chip mono" class:on={p.keys.includes(key)} aria-pressed={p.keys.includes(key)} data-inlist={p.name} onclick={() => collection.toggle(p.id, key)}>{p.keys.includes(key) ? "✓ " : "+ "}{p.name}</button>{/each}
        {#if naming?.with === key}
          <input class="mono" data-listname maxlength="40" placeholder="playlist name" bind:value={nameText} onkeydown={(e) => { if (e.key === "Enter") newList(); if (e.key === "Escape") naming = null; }}>
          <button type="button" class="chip mono" data-listmake onclick={newList}>MAKE</button>
        {:else}
          <button type="button" class="chip mono" data-newwith onclick={() => { naming = { with: key }; nameText = ""; }}>+ new playlist</button>
        {/if}
      </div>
    </div>
  {/if}
{/snippet}

<section id="browseView" class="browseview">
  <div class="browsebar">
    <label class="searchbox">{@html SEARCH_ICON}<input type="search" id="search" placeholder="search · bpm:120-128 key:~8A rating:>3" title="words, or fields: bpm:124, bpm:>120, key:8A, key:~8A (keys that mix), time:<4:00, rating:>=4, color:red, artist:…, -word" autocomplete="off" autocapitalize="off" spellcheck="false" enterkeyhint="search" aria-label="search tracks" bind:this={search} bind:value={library.query}></label>
    <div class="views" role="tablist" aria-label="what to list">
      <button type="button" class="chip mono" role="tab" class:on={library.view === "all"} aria-selected={library.view === "all"} data-view="all" onclick={() => { library.view = "all"; menuFor = ""; }}>ALL</button>
      <button type="button" class="chip mono" role="tab" class:on={library.view === "history"} aria-selected={library.view === "history"} data-view="history" onclick={() => { library.view = "history"; menuFor = ""; }}>HISTORY</button>
      {#each collection.playlists as p (p.id)}
        <button type="button" class="chip mono" role="tab" class:on={library.view === `pl:${p.id}`} aria-selected={library.view === `pl:${p.id}`} data-view="pl" data-list={p.name} onclick={() => { library.view = `pl:${p.id}`; menuFor = ""; }}>{p.name} <span class="muted">{p.keys.length}</span></button>
      {/each}
      {#if naming && !naming.with}
        <input class="mono" data-listname maxlength="40" placeholder="playlist name" bind:value={nameText} onkeydown={(e) => { if (e.key === "Enter") newList(); if (e.key === "Escape") naming = null; }}>
        <button type="button" class="chip mono" data-listmake onclick={newList}>{naming.rename ? "RENAME" : "MAKE"}</button>
      {:else}
        <button type="button" class="chip mono" data-newlist onclick={() => { naming = {}; nameText = ""; }}>+ PLAYLIST</button>
        {#if list.list}
          <button type="button" class="chip mono" data-renamelist onclick={() => { naming = { rename: list.list!.id }; nameText = list.list!.name; }}>RENAME</button>
          <button type="button" class="chip mono" data-droplist title="the tracks stay in your library" onclick={() => { collection.remove(list.list!.id); library.view = "all"; }}>DELETE</button>
        {/if}
      {/if}
    </div>
    <div class="adds">
      <!-- These open a system window (file picker, Dropbox, Google). Phones only allow that after a finished tap, so they act on click. -->
      <button type="button" class="add" id="addFolder" hidden={!canPickFolders()} onclick={addFolder}>{@html FOLDER_ICON}<span>folder</span></button>
      <button type="button" class="add" id="addFile" title="single tracks, or a rekordbox collection (.xml) for its cues and grids" onclick={() => fileInput?.click()}>{@html FILES_ICON}<span>tracks</span></button>
      <button type="button" class="add" id="addDropbox" hidden={!dropboxAvailable()} onclick={() => chooseFromDropbox((f) => library.addPicked(f, "Dropbox"))}>{@html DROPBOX_ICON}<span>Dropbox</span></button>
      <button type="button" class="add" id="addDrive" hidden={!driveAvailable()} onclick={() => chooseFromDrive((f) => library.addPicked(f, "Google Drive"))}>{@html DRIVE_ICON}<span>Drive</span></button>
      <button type="button" class="add" class:on={amp.account.signedIn} id="accountBtn" onclick={() => { ui.sheet = "account"; }}>{@html PERSON_ICON}<span>{amp.account.signedIn ? amp.account.firstName : "account"}</span></button>
    </div>
  </div>
  <p class="muted small" id="browseNote">{ui.browseNote || (amp.session ? SESSION_NOTE : "")}</p>
  <div class="cols mono tiny muted" role="group" aria-label="sort tracks"><span></span>
    {#each COLUMNS as c (c.by)}
      {@const on = library.sort.by === c.by}
      <button type="button" class="sorth {c.cls}" class:on data-sort={c.by} data-dir={on ? (library.sort.dir > 0 ? "▲" : "▼") : ""} aria-pressed={on} onclick={() => library.sortOn(c.by)}>{c.label}</button>
    {/each}<span></span>
  </div>
  <div id="list" class="list" bind:this={listEl}>
    {#each list.folders as f (f.name)}
      <div class="item folder"><div class="meta"><div class="name">{@html FOLDER_ICON} {f.name}</div><div class="mono small muted">your folder from last time</div></div><button type="button" class="load fg" data-reopen={f.name} onclick={() => void library.reopenFolder(f.name)}>OPEN</button><button type="button" class="mini" data-forget={f.name} aria-label="forget this folder" onclick={() => library.forgetFolder(f.name)}>✕</button></div>
    {/each}
    {#each list.days as d (d.day)}
      <div class="listhead mono tiny muted" data-day={d.day}>{new Date(d.day + "T12:00").toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "short", year: "numeric" }).toUpperCase()} · {d.rows.length} PLAYED <button type="button" class="linkbtn mono tiny" data-forgetday={d.day} onclick={() => collection.forgetDay(d.day)}>FORGET</button></div>
      {#each d.rows as x (x.p.at)}
        {#if x.r}{@render trackRow(x.r)}{:else}
          <div class="item gone" data-played={x.p.title}><div class="cover">{@html NOTE_ICON}</div><div class="meta"><div class="name">{x.p.title}</div><div class="sub small muted">{x.p.artist || "–"} · not in your library now</div></div><span class="col">{x.p.artist}</span><span class="col"></span><span class="num mono">{x.p.bpm || "–"}</span><span class="num mono">{x.p.code || "–"}</span><span class="num mono"></span><span class="num"></span><div class="acts"></div></div>
        {/if}
      {/each}
    {/each}
    {#if library.view === "history" && !list.days.length}<p class="muted small empty">tracks you play out loud for 30 seconds are listed here, by day.</p>{/if}
    {#if list.list && !list.yours.length}<p class="muted small empty">{library.query.trim() ? "nothing in this playlist matches." : "empty: add tracks with ⋯ on a track in ALL."}</p>{/if}
    {#if list.yours.length}
      {#if amp.session && !list.list}<div class="listhead mono tiny muted">YOUR TRACKS · {list.yours.length}</div>{/if}
      {#each list.yours as r (r.t.id)}{@render trackRow(r)}{/each}
    {/if}
    {#if list.room.length}
      <div class="listhead mono tiny muted">PLAYED IN THE ROOM · {list.room.length}</div>
      {#each list.room as r (r.t.id)}{@render trackRow(r)}{/each}
    {/if}
    {#if library.view === "all" && !list.yours.length && !list.room.length && !list.folders.length}
      {#if library.query.trim()}
        <p class="muted small empty">nothing matches “{library.query.trim().toLowerCase()}”.</p>
      {:else}
        <div class="emptylib"><p>your tracks go here. amp reads them where they are and finds each one's BPM, key and beat grid before you load it.</p>
          <p class="small">coming from rekordbox? in rekordbox, File → Export Collection in xml format, then add that file with <b>tracks</b>: your hot cues, memory cue and grids come along. Serato's hot cues come with the files by themselves.</p>
          <div class="emptyacts"><button type="button" class="btn fg" data-pick onclick={() => (canPickFolders() ? addFolder() : fileInput?.click())}>{canPickFolders() ? "add a folder of tracks" : "add tracks"}</button>{#if !amp.account.signedIn}<button type="button" class="btn ghost" data-pick onclick={() => { ui.sheet = "account"; }}>sign in to bring your library</button>{/if}</div></div>
      {/if}
    {/if}
  </div>
  <input type="file" id="file" accept="audio/*,.xml" multiple hidden bind:this={fileInput} onchange={(e) => picked(e, "file")}>
  <input type="file" id="folderInput" multiple webkitdirectory hidden bind:this={folderInput} onchange={(e) => picked(e, "folder")}>
</section>
