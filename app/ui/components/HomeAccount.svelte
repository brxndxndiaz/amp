<script lang="ts">
  /** Home: who's signed in, or the sign-in button. */
  import { onMount } from "svelte";
  import { signIn, signOut, whoAmI, type Account } from "../../library/account";
  import GoogleSignIn from "./GoogleSignIn.svelte";

  let account = $state<Account | null>(null);
  let error = $state("");

  onMount(async () => { account = await whoAmI(); });

  async function signedIn(token: string): Promise<void> {
    try { account = await signIn({ accessToken: token }); } catch (e) { error = (e as Error).message; }
  }
</script>

{#if account?.signedIn}
  <p class="muted small homesigned">signed in as {account.name || "you"} · your library is on every device · <button type="button" class="linkbtn" id="homeSignOut" onclick={async () => { await signOut(); account = { signedIn: false }; }}>sign out</button></p>
{:else if account}
  <GoogleSignIn onsigned={signedIn} />
  {#if error}<p class="mono tiny muted">{error}</p>{/if}
{/if}
