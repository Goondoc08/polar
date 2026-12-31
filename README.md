# Polar

A phone-first French trainer that replaces tap-the-word drills with typed production: you write French, a model grades it, and missed items come back on a spaced schedule. It is themed as a private detective's dossier in ink black, paper cream and absinthe green.

Polar is a React PWA. All progress lives in the browser's IndexedDB on the device. Nothing is sent anywhere except the lesson and grading calls to the Anthropic API, made directly from the browser with your own key, and, once you set it up, backups to your own backup server.

The build spec is `French trainer build spec.md`. Choices made where the spec was silent are in `DECISIONS.md`.

## Run it

Requires Node 20 or newer.

```powershell
npm install
```

```powershell
npm run dev
```

Open the address Vite prints. On the welcome screen choose either:

- **Demo mode**: runs on built-in fixture exercises and a simple local grader. No key, no network. Good for looking around; the grading is crude.
- **Your API key**: paste an Anthropic API key. It is stored only in this browser's IndexedDB. Model names for the two slots (generation and grading) are editable in Settings; the defaults are `claude-opus-5-5` for generation and `claude-haiku-5-5` for grading.

Other commands:

```powershell
npm test
```

```powershell
npm run build
```

```powershell
npm run preview
```

`npm test` runs entirely on fixtures and a scripted fake client. The app builds and the tests pass with no API key present.

## Install on an Android phone

Android only installs a PWA from a secure origin, which means HTTPS or `localhost`. Two ways:

### Option A: over USB, nothing hosted

1. On the computer: `npm run build`, then `npm run preview` (serves the built app on port 4173).
2. On the phone: enable Developer options and USB debugging, and plug it in.
3. In desktop Chrome open `chrome://inspect/#devices`, choose **Port forwarding**, and forward port `4173` to `localhost:4173`.
4. In Chrome on the phone open `http://localhost:4173`, then menu, **Add to Home screen**, **Install**.

The installed app keeps working after you unplug: the app shell is cached by the service worker and your data is on the phone. To update it, repeat steps 1 to 4 and reload.

### Option B: any static HTTPS host

`npm run build` produces a self-contained `dist/` folder with relative paths, so it can be served from any folder on any static host (GitHub Pages, a NAS behind HTTPS, and so on). Open the URL in Chrome on the phone and install from the menu.

Polar itself is published at https://polar.halfedge.dev (see Releases). If you host it publicly, the app itself contains no secrets (the key is typed in on the device), but anyone with the URL can use the app with their own key.

### After installing

- For play buttons and dictation the phone needs a French text-to-speech voice: Android Settings, Text-to-speech output, install French. Without one, Polar hides the play buttons and leaves dictation out of sessions.
- Set up automatic backup (below), or use **Settings, Export** now and then. Clearing site data for the origin wipes everything, and for browser-installed PWAs that share an origin it wipes all of them.

## Releases

Every push to `main` tests, builds and publishes the site, then records it as a [GitHub release](https://github.com/Goondoc08/polar/releases) such as "Polar 1.0.5, December 31, 2026", with the commit subjects since the last release as its change list. The bottom of **Settings** shows the same number, so a phone can be compared with GitHub.

The first two parts of the number come from `version` in `package.json`: raise them when something worth naming changes. The last part is the run number of `.github/workflows/deploy.yml`, so don't rename that file. A copy built anywhere else says "local build".

## Automatic backup

Polar can back itself up to the backup-receiver on the NAS. The phone needs Tailscale on.

1. On the NAS: `docker exec -it backup-receiver node dist/cli/token.js add polar`. It shows a token.
2. In Polar: **Settings, Backup**, paste the token, tap **Connect**. If Chrome asks to use the local network, allow it.

From then on a changed database is sent about two minutes after you stop, when you leave the app, and at least daily while you use it. **Settings, Backup** shows when it last worked. If the server can't be reached, Polar keeps trying by itself.

To move to a new phone: on the welcome screen tap **Restore a backup**, connect with the token, tap **Restore from backup**, then type your API key again. A backup never holds the API key or the backup token. A phone that has never backed up does not replace a backup that is already on the server unless you tap **Back up now**.

Restoring has been tested with an automated test against a stand-in server, not yet with the real one. Try it once in a spare browser profile.

## What is in it

- **Core loop**: placement run, six-exercise sessions (due reviews plus new items from one skill-map stop), model grading with a corrected version, error tags and a one-line explanation, FSRS scheduling, session summary.
- **Skill map**: 75 stops (40 grammar, 20 vocabulary, 15 situations, A1 to B1) drawn as Métro lines, with a list view.
- **Detective**: 20 ranks, six derived traits, 40 items of gear in five slots drawn as stacked SVG layers, a six-item shop that restocks each cycle, parcels, closed cases, and a cycle streak.
- **Listening and reading**: dictation (graded on the device) and short passages with a comprehension question. Every session carries all three kinds when a French voice is available.
- **Conversation**: a five-turn role-play for any unlocked case, followed by a debrief that lists errors by tag. Those errors feed Stats and the next lessons.
- **Data**: export of all seven tables to one JSON file with a schema version, never with the API key; **Export for review** also strips anything that looks like a key, so the file can be shared. Import replaces everything after a confirmation and leaves this device's API key alone.

Seed content is plain JSON you can edit: `src/seed/skill-map.json` and `src/seed/items.json`. Gear art is one SVG per item in `src/assets/gear/`, and the figure is `src/assets/silhouette/body.svg`; redrawing a file needs no code change. Reward numbers and tuning values are all in `src/domain/constants.ts`. The model prompts are in `src/api/prompts/`.

## What is unfinished

All four phases in the spec are built and tagged (`phase-1` to `phase-4`). What has **not** been done:

- **Automated tests never call the real Anthropic API.** They use fixtures, a fake client, and a stand-in for the network. The app itself has been used on a phone with a real key.
- **The fixes of the 2026-12-30 review have not been tried on a real phone**: the layout above the on-screen keyboard, late French voices, and the backup connection. They were checked in desktop Chromium at 360 by 330 and 360 by 640.
- **Backup and restore have not been tried against the real server.** See Automatic backup above.
- **Install on Android is untested here.** Opening offline was checked in desktop Chromium with the service worker, and works.
- **Gear art is functional, not finished.** The 40 item drawings are simple generated shapes. Coats read well; hats, weapons and tools are basic.
- **Skill map teaching notes** were written by a model and have been reviewed twice by others; `docs/review-2026-12-30.md` lists the last corrections and the advice on models and prompts that has not been acted on.

## Known issues

- Exports made before the key was taken out still contain it. Delete them, or treat them as private.
- An interview (conversation) cannot be resumed: leaving before the debrief is saved discards it. The partner's lines are never stored, only your turns and their corrections.
- An interview pays normal rewards even if every reply is one word.
- Demo mode's grader is a text comparison. It marks reasonable alternative answers wrong, and its reading and conversation feedback is canned.
- Dictation is graded by comparing text on the device. It forgives punctuation, capitals and hyphens, accepts digits and either of two correct spellings, and treats accent slips and one or two wrong letters in longer words as "almost". It cannot tell a mishearing from a typo.
- Changing cycle length or anchor date in Settings renumbers past cycles; the streak is recomputed and already-paid cycle rewards stay paid.
- Streak ward only protects while equipped, because equip history is not stored.
- The app ships as one JavaScript bundle of about 1.2 MB (about 310 KB gzipped). Fine once cached; the first load on a slow connection is slow.
- If a session is abandoned, the answers given in it stay, and any still waiting are graded later.
- An answer the model refuses every time stays queued. It is asked again when the app is next opened or on **Grade now**.
- The Android back button during an interview is caught by a history guard that has only been tested in desktop Chromium.
