# amp

Two decks and a mixer on your phone, like a pair of CDJs. Open source (AGPL-3.0-or-later).

- **Decks:** play, CUE (hold to preview), jog with JOG MODE (CDJ: the wheel nudges; VINYL: the top scratches, the ring nudges; paused: frame search), tempo ±8/16/50%, MASTER TEMPO, SYNC, GLIDE (a tempo transition over 4 bars) and a phase meter. Tap the key for KEY SYNC (onto the other deck's key, its relative or a neighbour on the wheel, the smallest move) and the key in semitones or 10-cent steps.
- **Loops:** LOOP IN, LOOP OUT, RELOOP/EXIT, ½× and 2× on a playing loop, SLIP (loops and scratches play over the track, which carries on underneath), REV, CENSOR (backwards while held, then on from where the track would be; SHIFT + PLAY on a DDJ) and QUANTIZE (cues and loops on the beat), on screen and on a DDJ-400 or DDJ-FLX4's loop section.
- **Performance pads:** eight per deck, in the eight pad modes of a DDJ: HOT CUE (sixteen, A–P, in two pages of eight; each has its own colour and an optional name, and one set while a loop plays saves that loop and plays it again when pressed; EDIT on the pads changes a cue's colour and name; cues and colours from Serato tags come in too),INTRO/OUTRO (as Mixxx has them: INTRO START and END, OUTRO START and END, guessed from each track's energy in 8-bar phrases and drawn on the waveforms; a pad sets one where the deck is, on the beat, or jumps there; SHIFT clears; AUTO guesses them again; set ones are kept with the track and shared in a room),  BEAT LOOP (1/4 to 32 beats), BEAT JUMP, PAD FX 1 and 2 (an effect while a pad is held), SAMPLER, KEY SHIFT and KEYBOARD. SHIFT clears a hot cue, stops or ejects a sample, or changes the jump size.
- **Effects:** BEAT FX on either channel or the master (DELAY, ECHO, PING PONG, REVERB, FLANGER, PHASER, FILTER, TRANS, ROLL, RESO a resonant filter rising over the beats, AUTOPAN, GLITCH, PITCH in semitones, CRUSH, DIST and BRAKE, a turntable stopping), timed to the beat, with BEAT ◀ ▶, LEVEL/DEPTH, CUE (hear it in your headphones first) and ON, after the channel fader and crossfader so echoes and reverb ring out when you pull a fader. + beside the effect chains up to three of them in series (each with its own beats; one LEVEL and one ON for the chain, CUE hears the first) and saves chains by name on the device; Smart CFX on each channel's filter knob (FILTER, SPACE, DUB ECHO, NOISE, CRUSH); and an 8-slot sampler that plays into the master.
- **Mixer:** every track at the same loudness (its EBU R128 loudness, measured in the analysis, sets an automatic gain to -9 LUFS) and a limiter on the output; HI/MID/LOW with kill, a filter (and colour FX) knob, channel faders, crossfader with a curve (FADE, MID or CUT for scratching), meters, and headphone CUE per channel with a cue/master mix, level and mono split.
- **Waveforms:** both decks, zoomed to 4, 8, 16 or 32 beats (+ / −, or the mouse wheel; the same for both decks), in 3-BAND, RGB (lows red, mids green, highs blue) or MONO colours; kept on the device.
- **Tracks:** your own, like a USB stick in a CDJ: a whole folder (sub-folders included), single tracks, Dropbox or Google Drive. Tracks stay on the device and are read only to analyse or load them; analyses are remembered on the device (IndexedDB), and Chrome and Edge on a computer reopen your folder next visit. Search by words or by field: `bpm:124`, `bpm:120-128`, `bpm:>150`, `key:8A`, `key:~8A` (keys that mix with 8A), `time:<4:00`, `rating:>=4`, `color:red`, `artist:"…"`, `-word`. Rate tracks (0–5 stars) and give them a colour; make playlists (in your order, ▲ ▼ to move); HISTORY lists every track that played out loud for 30 seconds, by day. Playlists, history, stars and colours are kept on the device and follow your account. In a room, LOAD sends a track to the room so your partner and the listeners hear it. BPM, beat grid and key are found on the phone with [Essentia](https://essentia.upf.edu) (essentia.js, AGPL-3.0).
- **DJ controllers:** plug one in over USB (Chrome, Edge or Firefox on a computer or an Android phone; iPhone browsers have no Web MIDI). The Pioneer DJ DDJ-400, DDJ-FLX4 and DDJ-200, Numark Party Mix and DJ2GO2 Touch, and Hercules DJControl Inpulse 200 and 300 work straight away; anything else can be taught control by control with LEARN. See "Controllers" below.
- **Back to back:** open a room, send the DJ link to another DJ and the listen link to everyone else. Each DJ plays one deck on their own phone, both share one mixer, and listeners hear the room 1.5 s behind, in step. Live only: nothing is recorded.
- **The lounge:** listeners see the room in 3D (three.js, loaded only for listeners): the DJ at the controller moving with what the DJs actually do (play, the filter, the crossfader, BEAT FX, jumps on the pads) and with the music (beat, intensity, breakdowns, drops on amp's own beat grid), the laptop showing both decks' waveforms, a crowd of the room's other listeners doing what their reactions say, and calm or club lights (club flashes on drops, at most 3 a second). The DJ picks how they look (skin, hoodie or tee, beanie, cap or hair, colours) under YOU IN THE LOUNGE in the room sheet. Back to back, both DJs stand at the booth, each on their own deck's side in their own look: each presses their own play, rides their own filter and cues their own track; the crossfader and BEAT FX go to the DJ who moved them; the one not mixing dances, turns to the other now and then; and when a mix lands they high-five over the mixer. The crowd stand in groups and talk, laugh, sip, wander between groups, and turn to the booth when a build starts, so they're already going when the drop lands. Without WebGL, listeners get the waveforms instead.

## The mark

The ON AIR lamp, split between two DJs: deck A's orange half and deck B's blue half, back to back. In the app it's live: each half lights while its deck is on air (`app/ui/lamp.ts`).

## Controllers

- `app/midi/controllers.ts` holds the built-in mappings. Their MIDI numbers (notes, CCs, jog encodings, ticks per turn, which end of the tempo fader sends 0) come from [Mixxx](https://github.com/mixxxdj/mixxx)'s controller mappings (`res/controllers`, GPL-2.0-or-later), which owners of the gear test.
- `app/midi/midi.ts` connects through Web MIDI, applies the same rules as the screen (in a room only your deck and the shared mixer answer; listeners get no controller), lights the controller's LEDs, and keeps what LEARN teaches on the device, by port name.
- Faders and knobs use soft takeover: after the screen, SYNC or the other DJ moves a control, the hardware only takes it back when it reaches or crosses that value. While nothing is playing it just sets it.
- On a DDJ-400 or DDJ-FLX4 the pad mode buttons, every pad mode, the BEAT FX section (SELECT, BEAT ◀ ▶, CH SELECT, LEVEL/DEPTH, ON/OFF) and the sampler pads work as printed on the controller, with their LEDs.
- Both jogs, on screen and on the controller, go through `app/deck/jog.ts`, so CDJ and VINYL mode, scratching, nudging and frame search behave the same.
- Sound: amp plays one stereo mix, the headphone mix (`app/mix/mixer.ts`), on the device's audio output. A controller's own headphone socket needs a separate cue signal on outputs 3/4, which amp doesn't send, so headphones go in the phone or computer.

## How a room works

- A room is an ECDSA P-256 key pair made on the phone that opens it. The room id is a hash of the public key; the DJ link carries the private key in the URL fragment (never sent to a server), the listen link doesn't.
- Deck and mixer state travel in [TapeDB](https://github.com/tapedb/tapedb) presence (socket memory, no database rows), signed with the room key, so a listener can't take over the room. Every phone plays both decks itself from that state and a shared clock (`/time`).
- Tracks a DJ adds go into the room's crate in R2 (`/crate/*` in `worker.ts`): readable with the room id, writable only with a request signed by the room key. 20 MB per track, 100 MB per room, deleted 30 days after upload.
- **Mic:** a DJ in a room taps MIC for ON or TALK OVER (the music dips 18 dB while there's voice, as on a DJM). The mic goes to the room over a TapeDB broadcast topic as 16 kHz μ-law, each 200 ms packet signed with the room key so only a DJ is heard; listeners hear it 1.5 s later with their music, the other DJ right away; your own phone doesn't play it back.
- Effects are part of the shared mixer: BEAT FX and its chain, each channel's CFX, held PAD FX and sampler hits reach the other DJ and every listener. A sampler sound goes to the crate (marked as a sample, not listed with the tracks) when a DJ loads it.
- The code is in `app/room/` (keys, session, crate) and `worker.ts` (the crate routes).

## How the code is laid out

- `app/ui/`: the screen, as Svelte 5 components (`App.svelte`, `Booth.svelte`, `components/`), with touch rules as actions (`actions.ts`) and one animation loop for canvases (`frame.ts`).
- `app/core/`: `amp.svelte.ts` makes every part and wires them together; `controls.ts` is the one place an action is taken, from the screen, the keyboard or a controller, with the room's rules.
- `app/deck/` (the deck engine, jog, tempo and SYNC, GLIDE, grid editing, pads), `app/mix/` (the mixer and its insert points), `app/fx/` (effects, Smart CFX, the sampler and the rack that plugs them into the mixer), `app/library/`, `app/analysis/`, `app/room/`, `app/midi/`, `app/input/` (the computer keyboard), `app/audio/` (the audio context and output).
- Echoes are taps, not feedback loops: a loop in Web Audio adds a render quantum (about 3 ms) each time round, so repeats would drift off the beat. ROLL is an AudioWorklet, exact to the sample, starting on the beat grid.

## Run it

    npm install
    npm run check      # types, Svelte included (svelte-check)
    npm run build      # Vite bundles app/ into public/app.js and app.css; esbuild the analysis worker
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
