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
  import type { Ch } from "../../mix/mixer";

  const amp = useAmp();
  const { ui, library, controls } = amp;
  const COLUMNS: { by: SortKey; label: string; cls: string }[] = [
    { by: "title", label: "TITLE", cls: "" }, { by: "artist", label: "ARTIST", cls: "col" }, { by: "album", label: "ALBUM", cls: "col" },
    { by: "bpm", label: "BPM", cls: "num" }, { by: "key", label: "KEY", cls: "num" }, { by: "time", label: "TIME", cls: "num" },
  ];
  const BUSY = /^(sending|reading|downloading|waiting|removing|too big|couldn't|this file|not kept)/;
  const SESSION_NOTE = "LOAD sends one of your tracks to the room (20 MB at most) so your partner and the listeners hear it. tracks your partner played are listed too.";

  let fileInput: HTMLInputElement | undefined = $state();
  let folderInput: HTMLInputElement | undefined = $state();
  let search: HTMLInputElement | undefined = $state();
  let listEl: HTMLElement | undefined = $state();

  interface Row {
    t: Track; title: string; artist: string; album: string; status: string; where: string; whereWide: string; checkGrid: boolean;
    bpm: string; key: string; keyColor: string | null; dur: string; pending: boolean;
    slots: { ch: Ch; kind: "on" | "empty" | "load"; disabled: boolean }[]; removable: boolean; crate: boolean;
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
      crate: !!t.crate,
    };
  }

  const list = $derived.by(() => {
    void library.v; void ui.v;
    // Phone: LOAD goes to the selected deck. Wider screens show both decks. In a room, only decks this phone plays.
    const targets = (ui.layout === "phone" ? [ui.cur] : [...CHANNELS]).filter((ch) => amp.mine(ch));
    const yours = library.sortedYours();
    const room = amp.session ? library.sortedRoom() : [];
    return { yours: yours.map((t) => row(t, targets)), room: room.map((t) => row(t, targets)), folders: [...library.reopen] };
  });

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
  <div class="item" class:picked={r.t.id === ui.picked} data-id={r.t.id}>
    {#if r.t.cover}<div class="cover" style:background-image="url('{r.t.cover}')"></div>{:else}<div class="cover">{@html NOTE_ICON}</div>{/if}
    <div class="meta">
      <div class="name">{r.title}</div>
      <div class="sub small muted narrow">{#if r.status}<span class="status">{r.status}</span>{:else}{r.where}{#if r.checkGrid} <span class="status">· check grid</span>{/if}{/if}<span class="inline mono">{" · "}{r.bpm || "–"} · {#if r.key}<span style:color={r.keyColor ?? "inherit"}>{r.key}</span>{:else}–{/if} · {r.dur || "–"}</span></div>
      <div class="sub small muted wide">{#if r.status}<span class="status">{r.status}</span>{:else}{r.whereWide}{#if r.checkGrid} <span class="status">· check grid</span>{/if}{/if}</div>
    </div>
    <span class="col">{#if r.artist}{r.artist}{:else}<span class="none">–</span>{/if}</span>
    <span class="col">{#if r.album}{r.album}{:else}<span class="none">–</span>{/if}</span>
    {#snippet none()}{#if r.pending}<span class="none pending" title="being analysed">···</span>{:else}<span class="none">–</span>{/if}{/snippet}
    <span class="num mono">{#if r.bpm}{r.bpm}{:else}{@render none()}{/if}</span>
    <span class="num mono key">{#if r.key}<span class="keychip" style:--k={r.keyColor ?? "var(--fg)"}>{r.key}</span>{:else}{@render none()}{/if}</span>
    <span class="num mono">{#if r.dur}{r.dur}{:else}{@render none()}{/if}</span>
    <div class="acts">
      {#each r.slots as s (s.ch)}
        {#if s.kind === "on"}<span class="slot ondeck {s.ch}">ON {s.ch.toUpperCase()}</span>
        {:else if s.kind === "empty"}<span class="slot"></span>
        {:else}<button type="button" class="slot load {s.ch}" data-load={r.t.id} data-to={s.ch} disabled={s.disabled} onpointerdown={(e) => act(e, () => void controls.load(r.t, s.ch))} onclick={(e) => act(e, () => void controls.load(r.t, s.ch))}>LOAD {s.ch.toUpperCase()}</button>{/if}
      {/each}
      {#if r.removable}<button type="button" class="mini rm" data-remove={r.t.id} aria-label={r.crate ? "remove from the room" : "remove from amp"} onpointerdown={(e) => act(e, () => remove(r.t))} onclick={(e) => act(e, () => remove(r.t))}>✕</button>{:else}<span class="rm"></span>{/if}
    </div>
  </div>
{/snippet}

<section id="browseView" class="browseview">
  <div class="browsebar">
    <label class="searchbox">{@html SEARCH_ICON}<input type="search" id="search" placeholder="search title, artist, album, folder" autocomplete="off" autocapitalize="off" spellcheck="false" enterkeyhint="search" aria-label="search tracks" bind:this={search} bind:value={library.query}></label>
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
    {#if list.yours.length}
      {#if amp.session}<div class="listhead mono tiny muted">YOUR TRACKS · {list.yours.length}</div>{/if}
      {#each list.yours as r (r.t.id)}{@render trackRow(r)}{/each}
    {/if}
    {#if list.room.length}
      <div class="listhead mono tiny muted">PLAYED IN THE ROOM · {list.room.length}</div>
      {#each list.room as r (r.t.id)}{@render trackRow(r)}{/each}
    {/if}
    {#if !list.yours.length && !list.room.length && !list.folders.length}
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
