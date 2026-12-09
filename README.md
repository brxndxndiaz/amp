# amp

Two decks and a mixer on your phone, like a pair of CDJs. Open source (AGPL-3.0-or-later).

- **Decks:** play, CUE (hold to preview), jog with JOG MODE (CDJ: the wheel nudges; VINYL: the top scratches, the ring nudges; paused: frame search), tempo ±8%, 1/2/4/8-beat loops, hot cues A–D, SYNC and a phase meter.
- **Mixer:** HI/MID/LOW with kill, a filter knob, channel faders, crossfader, meters, and headphone CUE per channel with a cue/master mix, level and mono split.
- **Tracks:** from the phone, Dropbox or Google Drive. BPM, beat grid and key are found on the phone with [Essentia](https://essentia.upf.edu) (essentia.js, AGPL-3.0).
- **Back to back:** open a room, send the DJ link to another DJ and the listen link to everyone else. Each DJ plays one deck on their own phone, both share one mixer, and listeners hear the room 1.5 s behind, in step. Live only: nothing is recorded.

## The mark

The ON AIR lamp, split between two DJs: deck A's orange half and deck B's blue half, back to back. In the app it's live: each half lights while its deck is on air (`app/ui/lamp.ts`).

## How a room works

- A room is an ECDSA P-256 key pair made on the phone that opens it. The room id is a hash of the public key; the DJ link carries the private key in the URL fragment (never sent to a server), the listen link doesn't.
- Deck and mixer state travel in [TapeDB](https://github.com/tapedb/tapedb) presence (socket memory, no database rows), signed with the room key, so a listener can't take over the room. Every phone plays both decks itself from that state and a shared clock (`/time`).
- Tracks a DJ adds go into the room's crate in R2 (`/crate/*` in `worker.ts`): readable with the room id, writable only with a request signed by the room key. 20 MB per track, 100 MB per room, deleted 30 days after upload.
- The code is in `app/room/` (keys, session, crate) and `worker.ts` (the crate routes).

## Run it

    npm install
    npm run build      # bundles app/ into public/app.js and public/analysis.js
    npx tapedb dev     # http://localhost:8787 (needs .dev.vars, see below)

`.dev.vars` (not committed):

    TAPEDB_CLAIM_SECRET=<random>
    TAPEDB_KEY_SECRET=<random>
    ENVIRONMENT=development

## Deploy

Cloudflare Workers Builds, connected to this repository:

- build command: `npm ci && npm run check && npm run build`
- deploy command: `npx wrangler deploy`

The Worker serves `public/`, the crate and the TapeDB routes, on `amp.brndndiaz.dev`. It needs the R2 bucket `amp-crate` (with a 30-day delete rule) and the secrets `TAPEDB_CLAIM_SECRET` and `TAPEDB_KEY_SECRET`.

## Keys in the code

`app/sources/dropbox.ts` and `app/sources/gdrive.ts` hold the Dropbox app key, the Google OAuth client ID, the Picker API key and the Cloud project number. All four are public by design (they reach every visitor's browser); the API key only works from amp's domain. No app secret or client secret is used anywhere.

## Licence

AGPL-3.0-or-later (see LICENSE).
