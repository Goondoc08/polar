# French trainer build spec

Dec 15, 2026 · @Nicholas

## Purpose and scope

Polar (French slang for a crime novel or noir film) is a phone-first personal app that replaces Duolingo for French, built around the one thing Duolingo trains poorly: producing French from scratch. The learner reads and listens at roughly Duolingo Section 4 level and rarely speaks or writes freely. The goal is travel competence first, conversation second.

The app has no hand-authored curriculum. A seeded skill map gives structure, and exercises are generated and graded live by the Anthropic API against that map and the learner's own error history.

**In scope for the first usable version**

- Seeded skill map with a placement run
- Production exercises: English or a situation in, French out, typed or dictated
- AI grading with error tags and a short explanation
- Spaced review of missed items
- XP, rank and franc earning, in the noir visual style
- JSON export and import of all data

**Later phases**

- Detective dossier, francs and gear, closed cases, cycle streak
- Listening and reading exercises
- Role-play conversation

**Out of scope**

- Accounts, sync, leaderboards, social features
- Custom speech recognition (the phone keyboard's French dictation covers spoken input)
- Other languages

## Stack and constraints

The app follows the existing personal-app stack: a local-first React PWA with Dexie.js over IndexedDB, installable on Android.

- **Phone-first.** Design for a narrow portrait screen and one-thumb use. Desktop only needs to work, not shine.
- **Online for lessons.** Generation and grading call the Anthropic API. A session's exercises are cached on fetch so a dropped connection does not lose the session; ungraded answers queue and grade on reconnect.
- **API key on device.** The user enters the key in Settings and it is stored locally. Use the same direct-from-browser approach as the mixtape builder.
- **Two model slots in Settings.** One for generation and one for grading, so a cheaper, faster model can handle grading. Default both to a current Claude model and keep them editable.
- **French input.** Answer fields set `lang="fr"` so the keyboard offers French dictation and autocorrect. Add a tap row for accented characters (é è ê à ç ù œ).
- **Audio.** French text-to-speech through the browser's speech synthesis, with a play button on every French sentence. Wrap it behind one function so a paid voice service can replace it later.
- **Structured output.** Every API call returns JSON matching a fixed schema. Validate it, retry once on failure, then show a plain error.

## Skill map and placement

The skill map is a seed JSON file of nodes covering roughly CEFR A1 to B1. Code generates the first draft and the learner reviews it before it ships in the build.

| Node type | What it holds | Rough count |
| --- | --- | --- |
| Grammar | One teachable point, such as passé composé with être, or the pronouns y and en | 40 |
| Vocabulary | A theme band, such as food, directions, health, time | 20 |
| Situation | A travel task, such as ordering a meal, checking in, asking directions, the pharmacy | 15 |

Each node has an id, title, type, CEFR band, prerequisite node ids, a one-paragraph teaching note, and for situations a can-do statement ("I can order a meal and ask for the check").

**Node status**

- **Locked:** prerequisites not met.
- **Available:** ready to start.
- **Practicing:** has attempts, strength below the mastery line.
- **Mastered:** strength at or above the mastery line.

Strength is a 0 to 100 value derived from review history, not stored separately. It falls as reviews for that node come due and go unanswered, so a neglected node visibly fades on the map and can drop back to Practicing.

**Placement run**

First launch runs about 20 production items that climb the map band by band. It stops after three misses in a row within a band. Every node below the stopping point is marked Mastered with a short review interval, so anything marked wrongly surfaces quickly. The learner can also toggle any node by hand.

## Lesson loop

A session is six production exercises and should take about five minutes. The exercise count is a setting.

1. **Pick.** About four due reviews and two new items from one Available or Practicing node. If fewer reviews are due, fill with new items.
2. **Generate.** One API call returns the new exercises as JSON. The prompt carries the node's teaching note, the learner's mastered bands, and the five most frequent recent error tags, so new items lean on weak spots.
3. **Answer.** The learner sees an English sentence or a short situation prompt and types or dictates French.
4. **Grade.** One API call per answer returns a verdict, a natural corrected version, error tags, and a one-sentence explanation in English. Feedback appears immediately with audio of the corrected version.
5. **Schedule.** Each exercise is a review card. Use the FSRS algorithm (the `ts-fsrs` package or equivalent) and map the verdict to its rating.
6. **Reward.** Award XP and show a session summary: score, XP, any level-up, and the top error tag of the session.

**Exercise shapes**

- **Translate:** an English sentence with one target French rendering, other correct phrasings accepted.
- **Situation:** a prompt such as "You're at a bakery. Ask for two croissants and whether they take cards." Any correct, natural French passes.

**Verdicts**

| Verdict | Meaning | Review rating |
| --- | --- | --- |
| Correct | Natural and accurate | Good |
| Minor | Meaning intact; accent, spelling or small agreement slip | Hard |
| Wrong | Meaning lost or a structural error | Again |

**Error tags (fixed list)**

gender and agreement · verb conjugation · tense choice · word order · prepositions · articles and partitives · pronouns · negation · vocabulary · spelling and accents · register (tu/vous)

The grader must pick only from this list so the error log can be counted and charted.

## Progression and rewards

The learner plays a private detective in 1940s Paris. Five reward systems run together: XP per answer, a detective who rises in rank, francs spent on gear, closed cases tied to travel situations, and a streak counted in shift cycles instead of days. There is one character and no class choice.

**XP and francs**

| Event | XP | Francs |
| --- | --- | --- |
| Correct answer | 10 | 1 |
| Minor verdict | 6 | 0 |
| Wrong verdict (credit for the attempt) | 2 | 0 |
| Session completed | 0 | 20 |
| Node reaches Mastered for the first time | 100 | 50 |
| Cycle target met | 150 | 75 |
| Perfect cycle, a session on all six days | 150 | 100, plus a parcel |
| Rank-up | 0 | 100, plus a parcel |
| Case closed | 0 | A parcel |

Keep these values in one constants file so they are easy to tune.

**Rank**

Ranks run 1 to 20. XP needed for the next rank is 125 times the current rank, which puts rank 20 at 23,750 total XP. Each rank-up gets a full-screen moment and a new title, climbing from Touriste through Flâneur, Indic, Limier and Inspecteur to Commissaire.

**Traits**

Six traits on the detective's dossier, each 1 to 20 and each derived from live data rather than stored.

| Trait | Reflects | Derived from |
| --- | --- | --- |
| Lexicon | Vocabulary | Average strength of vocabulary nodes |
| Ear | Listening | Listening exercise accuracy (phase 3; shows as untrained until then) |
| Grit | Consistency | Current cycle streak and sessions in the last five cycles |
| Logic | Grammar | Average strength of grammar nodes |
| Insight | Reading | Reading exercise accuracy (phase 3) |
| Charm | Production | Share of Correct verdicts on situation exercises over the last 100 |

The dossier doubles as a diagnosis: the lowest trait is the weakest skill.

**Gear**

The game within the game is outfitting the detective. Gear starts as period detective kit and grows more inventive with rarity, in the spirit of pulp adventure: tonics, clockwork and improbable gadgets. Nothing is supernatural.

| Slot | Holds | Ordinary example | Exotic example |
| --- | --- | --- | --- |
| Hat | Headwear | Felt fedora | Aviator's cap wired with a listening horn |
| Coat | Outerwear | Belted trench coat | Coat lined with pages of a stolen dictionary |
| Weapon | Carried arms | Sword cane | Tesla-coil revolver |
| Tool | Detective instruments | Magnifying glass | Wire recorder hidden in a cigarette case |
| Curio | Ingenious gadgets, rare and legendary only | Radium pocket watch | Pocket cipher machine |

The seed catalog holds about 40 items in four rarities (common, uncommon, rare, legendary). Each has a rank requirement, a price and one perk.

| Perk kind | Effect | Typical slot |
| --- | --- | --- |
| Trait-linked | 10 to 25% more XP or francs on exercises tied to one trait | Hat, coat, weapon, tool |
| Streak ward | Forgives one missed cycle, then recharges after three met cycles | Curio |
| Clean sweep | Bonus XP for clearing every due review in a session | Weapon |
| Lucky | Better odds of rare items from parcels | Curio |

Perks only change rewards. No item gives hints, skips exercises or softens grading.

Items arrive two ways. The shop, a back-room dealer, shows six items and restocks each cycle. Parcels open with a reveal and hold one random item at or below the detective's rank.

Trait-linked gear gives a reason to practice a weak area: carry the Logic item and grammar work pays more.

**Cases**

Each situation node is a case. When it reaches Mastered the case closes, its can-do statement ("I can order a meal and ask for the check") is stamped into the dossier, and a parcel arrives. The closed-case list is the plain-language answer to "what can I actually do in France."

**Cycle streak**

The learner sets a cycle length (default six days), an anchor date for day one, and a session target per cycle (default four). The streak counts consecutive cycles that met the target. Home shows progress in the current cycle as pips. Nothing breaks for skipping a single day.

## Visual direction

The look is French noir with art deco detailing, built entirely from vector shapes so no illustration files are needed.

- **Palette.** Two tones, ink black and paper cream, plus absinthe green as the single accent, used sparingly for rewards and progress.
- **Detective.** A flat silhouette drawn as stacked SVG layers on a shared canvas: body, coat, hat, weapon, tool, curio. Equipping an item swaps that layer, so the figure visibly changes.
- **Item icons.** Silhouettes in the same style, with rarity shown by the frame, not by color fills.
- **Map.** A Métro-style map. Each line is a strand (grammar, vocabulary themes, situations), each station is a node, and a station fills in as its strength rises.
- **Type.** One art deco display face for titles and ranks, one plain sans for everything read during a session.
- **Layer files.** Each silhouette layer and icon is its own SVG file in an assets folder, so any of them can be redrawn by hand later without code changes.

The setting takes its mood from the period. It does not copy characters, logos or designs from any existing game or film.

## Screens

Seven screens, with a bottom tab bar for Home, Map, Dossier and Stats.

| Screen | Purpose | Key elements |
| --- | --- | --- |
| Home | Start a session in one tap | Detective silhouette with rank, XP bar and francs, cycle pips, reviews due count, Start button |
| Session | Do the exercises | Prompt, French input with accent row, submit, feedback panel with corrected version, audio and error tags, progress bar |
| Session summary | Close the loop | Score, XP and francs earned, rank-up, parcel or closed-case moments, top error tag |
| Map | See progress and choose what to learn | Métro-style map of lines and stations, filled by strength; tap a station for its teaching note and a Practice button |
| Dossier | The reward surface | Rank, title, silhouette with five gear slots, inventory, dealer's shop, six traits, closed cases |
| Stats | Find weak spots | Error tag counts over the last 30 days, accuracy trend, a button to start a session targeting the top error tag |
| Settings | Configure | API key, model slots, session length, cycle length, anchor date and target, voice, export and import |

Every screen that loads data needs loading, empty and error states. The Session screen must never shift layout when feedback appears.

## Data model

Seven Dexie tables hold everything; the skill map itself ships as a seed file and is loaded into `nodes` on first run.

| Table | One row is | Key fields |
| --- | --- | --- |
| `nodes` | A skill map node | id, type, title, cefr, line, prereqIds, teachingNote, canDo, manualStatus |
| `cards` | One exercise kept for review | id, nodeId, shape, prompt, reference, FSRS state, due |
| `attempts` | One graded answer | id, cardId, nodeId, sessionId, answer, verdict, corrected, errorTags, explanation, createdAt |
| `sessions` | One completed session | id, startedAt, finishedAt, score, xpEarned, francsEarned |
| `rewards` | One XP or franc change; purchases are negative francs | id, sessionId, currency, reason, amount, createdAt |
| `inventory` | One owned item | id, itemId, source (shop or parcel), acquiredAt, equippedSlot |
| `settings` | Single-row config | apiKey, models, sessionLength, cycleLength, cycleAnchor, cycleTarget, voice, detectiveName |

The item catalog ships as a second seed file beside the skill map: id, name, slot, rarity, rank requirement, price, perk, SVG layer file.

Node strength, node status, rank, franc balance, traits, the cycle streak and the closed-case list are all computed from these tables at read time. Storing them separately invites drift.

Export writes every table to one JSON file with a schema version. Import replaces all data after a confirmation.

## Build phases

Four phases, built in order in one unattended run, each ending in something usable on the phone. Phase 1 is the only one that has to exist before Duolingo can be dropped to the free tier.

| Phase | Delivers | Done when |
| --- | --- | --- |
| 1. Core loop | Seed map, placement run, production sessions, grading, review scheduling, XP, rank and franc earning, noir palette and type, Home, Session, Summary, a basic Map, Settings, export and import | A full session runs on the phone from Home to Summary; a missed item returns in a later session; data survives an export and import round trip |
| 2. Detective and rewards | Dossier, traits, titles, layered silhouette, item catalog, dealer's shop, parcels, gear slots and perks, closed cases, cycle streak, Stats screen, Métro-style Map | Closing a case stamps the dossier and delivers a parcel; buying and equipping an item changes the silhouette and the rewards of the next session; cycle pips advance |
| 3. Listening and reading | Dictation exercises (hear French, type it) and short generated passages with questions; Ear and Insight go live | Sessions mix all three exercise kinds; both traits move with results |
| 4. Conversation | Role-play chat for each case, with a debrief listing errors by tag | A five-turn exchange completes and its errors land in the error log |

**Instructions for Code**

- Build all four phases in order without stopping for review. Nobody is available to answer questions during the run.
- Finish each phase with passing tests and a tagged commit (`phase-1` to `phase-4`) before starting the next, so any phase can be checked out and run by itself.
- Where this spec is silent, choose the simplest option that fits and record it in `DECISIONS.md` with one line of reasoning.
- If a phase cannot be completed, stop there, leave the earlier phases working, and write what blocked it in `DECISIONS.md`.
- Write the seed skill map and the item catalog as plain JSON files first. They will be reviewed and edited after the build, so no code may depend on specific node or item ids.
- Keep the generation and grading prompts in their own files so they can be tuned without touching components.
- Put the API behind an interface with a fixture mode. Every test runs on fixtures, and the app must build and pass tests with no API key present.
- Check every screen at a 360-pixel-wide viewport.
- End with a `README.md` covering how to run it, how to install it on an Android phone, what is unfinished, and known issues.

**Model tiers for the build**

Use subagents on tiered models to hold cost down: the most capable model plans and reviews, and cheaper models do the bulk of the writing.

| Role | Model tier | Does |
| --- | --- | --- |
| Lead | Most capable | Breaks each phase into tasks with clear acceptance checks, assigns them, and integrates the results |
| Worker | Mid tier | Implements one task at a time: components, data layer, tests, prompts |
| Bulk worker | Smallest tier | Mechanical output: seed JSON entries, SVG icons and silhouette layers, fixtures, boilerplate |
| Reviewer | Most capable | Reviews each phase's diff against this spec before its tagged commit, in a fresh context that did not write the code |

- Workers get a narrow brief and only the files they need, not the whole spec.
- The reviewer checks behavior against the "Done when" column, runs the tests, and sends failures back to a worker. Two failed rounds on the same task escalate it to the lead to fix directly.
- The seed skill map is the exception to bulk work: its French teaching notes and can-do statements are written by a mid-tier worker and checked by the reviewer for accuracy.

The app's own runtime is tiered separately through the two model slots in Settings: a cheaper model grades, a stronger one generates.
