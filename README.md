# amp

Two decks and a mixer on your phone, like a pair of CDJs. Open source (AGPL-3.0-or-later).

- **Decks:** play, CUE (hold to preview), jog (top scratches like vinyl, the ring nudges), tempo ±8%, 1/2/4/8-beat loops, hot cues A–D, SYNC and a phase meter.
- **Mixer:** HI/MID/LOW with kill, a filter knob, channel faders, crossfader, meters.
- **Tracks:** from the phone, Dropbox or Google Drive. BPM, beat grid and key are found on the phone with [Essentia](https://essentia.upf.edu) (essentia.js, AGPL-3.0).
- Live back-to-back sets on [TapeDB](https://github.com/tapedb/tapedb) are next: each DJ on their own phone, listeners in step, nothing recorded.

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

The Worker serves `public/` and the TapeDB routes, on `amp.brndndiaz.dev`.

## Keys in the code

`app/sources/dropbox.ts` and `app/sources/gdrive.ts` hold the Dropbox app key, the Google OAuth client ID, the Picker API key and the Cloud project number. All four are public by design (they reach every visitor's browser); the API key only works from amp's domain. No app secret or client secret is used anywhere.

## Licence

AGPL-3.0-or-later (see LICENSE).
