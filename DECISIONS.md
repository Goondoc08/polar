# Decisions

Choices made where the spec was silent, each with one line of reasoning. Newest sections at the bottom.

## Setup

- **Project lives in the `Polar` folder beside the spec.** The spec file is `French trainer build spec.md`, not `SPEC.md`; it was left as is.
- **Vite + React 19 + TypeScript, Vitest with jsdom and fake-indexeddb.** Closest match to "local-first React PWA with Dexie"; tests need no browser.
- **`vite-plugin-pwa` generates the service worker and manifest.** Least hand-written PWA code; app shell is precached so the installed app opens offline.
- **Hash routing and `base: './'`.** The build works from any static host or subfolder without server rewrites.
- **Official `@anthropic-ai/sdk` with `dangerouslyAllowBrowser`, key stored in the `settings` table.** I could not find the mixtape builder to copy; this is the SDK's supported direct-from-browser route.
- **Display face is Limelight (bundled via `@fontsource`), body is the system sans stack.** One art deco face, no network font request, session text stays plain.

## Phase 1: core loop

- **Default models: `claude-opus-5-5` generates, `claude-haiku-5-5` grades, both at low effort.** The spec asks for a stronger generator and a cheaper grader; both ids are editable in Settings. A session costs roughly one generation call and six small grading calls.
- **No refusal fallback model.** A refused request shows a plain error instead of silently retrying on another model; French exercises should never trip it, and it keeps the two model slots meaning exactly what Settings says.
- **Demo mode (Settings and the welcome screen).** A fixture client with about 70 canned exercises and local grading, so the app can be tried, tested and demoed with no key. All tests run on it or on a scripted fake.
- **Strength formula.** Per card: FSRS retrievability x min(1, stability / 7 days), so a card needs at least two successful reviews for full weight. Per node: 100 x (coverage x mean card score + (1 - coverage) x manual credit), coverage = reviewed cards / 4. Mastery line is 80. A node needs about four well-known cards to be Mastered and fades as its reviews go overdue. All numbers are in `src/domain/constants.ts`.
- **Placement and hand-marked mastery are a decaying credit, not fake reviews.** `manualStatus` plus a new `manualAt` timestamp act like one review with a 4-day stability: the node drops under the mastery line after about two weeks untouched, and one wrong answer drops it at once. This is how "marked Mastered with a short review interval" is met without inventing review history.
- **Placement pays normal per-answer XP but no mastery rewards and no session bonus.** Otherwise a good placement would hand out thousands of XP on day one.
- **Placement outcome.** Bands below the stopping band are marked mastered in full; inside the stopping band only nodes whose own question was answered correctly. Finishing all 21 questions without three straight misses marks everything.
- **Placement items come from one generation call (7 per band) and become ordinary review cards.**
- **A prerequisite counts as met if it is Mastered now or was ever Mastered.** A faded prerequisite does not re-lock what it opened.
- **Extra fields beyond the spec's data model:** `nodes.order`, `nodes.manualAt`, `cards.passage`, `cards.createdAt`, `attempts.source`, `attempts.shape`, `sessions.kind/cardIds/nodeId/focusTag`, `rewards.refId`, `settings.demoMode/placementDone`. Each exists so something can be derived at read time or resumed; nothing derived is stored except per-session totals.
- **`rewards.refId` makes one-time rewards one-time.** First mastery, rank-ups and (later) cycle and case rewards are found by reason + refId, so settling a session twice can never pay twice.
- **Offline behaviour.** New exercises are written to `cards` as soon as they arrive and the open session is a `sessions` row with `finishedAt` null, so closing the app mid-session loses nothing. An answer that cannot be graded is saved as `pending`, earns nothing yet, and is graded on reconnect, on app start, or from the Summary's "Grade now". A session can finish with answers still queued; its totals update when they land.
- **If generation fails but reviews are due, the session runs on reviews only.** Better than blocking practice on a dropped connection.
- **Unanswered generated exercises are reused before generating more.** Saves API calls after an abandoned session.
- **Session mix.** New items = one third of the session (2 of 6), the rest due reviews, filled with new items when few are due. Node choice: the one you picked on the Map, else the weakest Practicing node, else the first Available node by band.
- **The seed is re-synced on every launch** (titles, notes, prerequisites, order), keeping each node's manual status, so later hand edits to `skill-map.json` reach an existing install.
- **Export includes the API key** because the spec says export writes every table and the key lives in `settings`. Treat export files as private.
- **Rank titles.** The six named titles sit at ranks 1, 3, 5, 9, 14 and 20; the fourteen in between are my fill-ins (`RANK_TITLES` in constants).
- **Dictation is graded locally by string comparison** (phase 3), not by the model: exact match is Correct, accent-only or two-letter slips are Minor.
- **Welcome screen before placement.** First launch asks for a name and a key (or demo mode), then offers placement or "start from the beginning".
- **Mastery rewards need card evidence alone** (four reviewed cards scoring over the line with placement credit ignored).
- **Only offline and busy errors queue an answer.** A rejected key or a malformed reply is shown at once and the answer stays in the field.
- **A hand-marked or placement-mastered prerequisite always counts as met.**
