<script lang="ts">
  /** amp's own sign-in button: Google's window opens inside the tap. */
  import { onMount } from "svelte";
  import { googleSignIn, prepareGoogle } from "../../library/account";
  import { G_ICON } from "../icons";

  let { onsigned }: { onsigned: (token: string) => Promise<void> } = $props();
  let busy = $state(false);

  onMount(() => void prepareGoogle());

  async function signIn(): Promise<void> {
    const token = await googleSignIn();
    if (!token) return;
    busy = true;
    try { await onsigned(token); } finally { busy = false; }
  }
</script>

<button type="button" class="btn ghost gbtn" disabled={busy} onclick={signIn}>{@html G_ICON}<span>{busy ? "signing in…" : "sign in with Google"}</span></button>
