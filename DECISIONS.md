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
- **Session mix.** Every normal session holds production, dictation and reading: the reviews are taken oldest first, then the new cards supply the kinds still missing (production, then dictation, then reading) and the rest are production; when the new slots cannot cover the missing kinds, the reviews are chosen to cover them instead (oldest of each kind first); when the reviews already cover everything, the old variety rule (`SESSION_MIX`) applies.
- **The seed is re-synced on every launch** (titles, notes, prerequisites, order), keeping each node's manual status, so later hand edits to `skill-map.json` reach an existing install.
- **No file that leaves the device holds the API key** (changed 2026-12-30; exports used to include it). The field is dropped, and the key is also cut out of any text it was pasted into. Export for review goes further and removes anything that looks like a key. Import never takes a key from a file; the one on the device stays.
- **Rank titles.** The six named titles sit at ranks 1, 3, 5, 9, 14 and 20; the fourteen in between are my fill-ins (`RANK_TITLES` in constants).
- **Dictation is graded locally by string comparison** (phase 3), not by the model: exact match is Correct, accent-only or two-letter slips are Minor (narrowed in the review of 2026-12-30, below).
- **Welcome screen before placement.** First launch asks for a name and a key (or demo mode), then offers placement or "start from the beginning".
- **Mastery rewards need card evidence alone** (four reviewed cards scoring over the line with placement credit ignored).
- **Only offline and busy errors queue an answer.** A rejected key or a malformed reply is shown at once and the answer stays in the field.
- **A hand-marked or placement-mastered prerequisite always counts as met.**

## Phase 2: detective and rewards

- **One SVG per item serves as both the silhouette layer and the icon.** Every file is drawn on the shared 200x400 canvas; the icon is the same file cropped to the art. Half the files to redraw, and the icon always matches what gets worn.
- **Gear art uses `currentColor`, `--sil-bg` for cut-out detail and `--sil-accent` for curios.** Keeps to two tones; curios are the only layer in green, since they are rare rewards worn on the chest and would vanish against a coat otherwise.
- **Rarity is a frame style** (single line, double line, stepped corners, stepped corners with diamonds), always with the rarity written out beside it.
- **Parcels are a third currency in `rewards`.** A granted parcel is a +1 row, opening one is a -1 row plus an inventory row, so "unopened parcels" is a sum like the franc balance and no eighth table is needed.
- **A parcel with nothing new to give pays 25 francs instead.** The spec does not cover owning everything at your rank.
- **Shop stock depends only on the cycle number** (a seeded shuffle of the catalog, at least two commons and at most one legendary), so it never changes mid-cycle, rank-ups included; nothing is stored. Owned items stay listed as "Owned".
- **Which exercises count for which trait:** dictation is Ear, reading is Insight, situation exercises and situation nodes are Charm, vocabulary nodes are Lexicon, grammar nodes are Logic.
- **Grit-linked gear pays on review answers** (cards you have seen before). Grit has no exercise type of its own, and coming back to reviews is what consistency looks like.
- **Traits scale 0-100% onto 1-20.** Charm, Ear and Insight read "Untrained" until they have at least one graded answer. Grit is half streak (out of 5 cycles) and half sessions over the last five cycles against the target.
- **Cases close on evidence-based mastery only**, the same test as the mastery reward, so placement cannot close a case.
- **Cycle rewards are keyed by the cycle's start date.** A new cycle that overlaps days already paid does not pay again, so changing length or anchor in Settings cannot pay the same days twice; the streak is recomputed under the new settings.
- **Streak ward works only while equipped**, counts the three recharge cycles in total rather than in a row, and cannot forgive a cycle that ended before you owned it. Equip history is not stored, so "equipped now" stands in for "equipped then".
- **Clean sweep** pays when a lesson that included at least one review ends with no reviews due.
- **Perk bonuses are totalled exactly over the session and paid rounded down at settle**, so +10% means +10%: six correct 10 XP answers with a +10% item pay +6 XP, and small franc bonuses can pay nothing.
- **Icons crop to the art's own bounding box, measured in the browser; a file can set `data-icon-viewbox` to choose its own crop.**
- **Métro map layout:** lines stacked down the page, each a serpentine of three stations per row, told apart by number, name and track style (solid, double, dashed, dot-dash) rather than colour. A list view is one tap away.
- **Stats counts Minor as not correct** in the accuracy share, and bars for error counts are cream, not green (green is kept for progress and rewards).

## Phase 3: listening and reading

- **Session mix.** New cards: three or more get one dictation, one reading and the rest production (situation nodes produce `situation`; other nodes `translate`, with the last of four or more production cards a `situation`, as before); exactly two get one production card plus whichever of dictation or reading the whole deck has fewer cards of (a tie goes to dictation), so they alternate across sessions; one new card is production. Reviews of any shape arrive through the normal due queue. All the numbers are in `SESSION_MIX`.
- **Cards are interleaved by kind** (production, reading, listening) and a session never opens on a dictation card unless nothing else is on offer.
- **Dictation is graded on the device by text comparison** (`gradeDictation`): case, all punctuation, hyphens and œ/æ are ignored, so only what can be heard counts; equal is Correct; missing accents or apostrophes, or within two edits, is Minor (tagged spelling and accents); anything else is Wrong with no error tag, and the explanation names the first differing word. No API call, so it works offline and never queues.
- **Reading answers may be in English or French and are graded for comprehension only**, by the model, never for spelling or grammar. The demo-mode grader compares content words with the English reference, so a French answer to a reading question only passes there by luck; the real grader accepts both.
- **Reading passages are read aloud only on request** (a play button on the passage). Only French text gets the French voice: the English expected answer is never spoken, and a dictation card's sentence is not spoken again in feedback.
- **Devices without a French voice get no new dictation** (`hasFrenchVoice()`, not just `speechSynthesis`; session start waits up to 800 ms for Android's late voice list via `whenVoicesReady`, and `useFrenchVoice` follows `voiceschanged`), so production takes its slot, except in the two-card case where reading takes it. A dictation card already in the deck that comes due there shows its sentence as text with a note to type it from memory.
- **Dictation plays once automatically when the card appears** (it follows the tap on Start or Next, which browsers accept), and speech stops when the card changes or the session closes. A second, smaller Slow button speaks at 0.7 speed (`DICTATION_SLOW_RATE`).
- **The prompt box has one fixed height for every kind** (`clamp(180px, 31dvh, 300px)`), so the answer stage and the action button sit in the same place on every card and the feedback pane keeps room for the verdict and corrected answer at 360x640. Long text scrolls inside the box; a reading passage scrolls in its own box and opens whole in a bottom sheet from the Open passage button.
- **The answer field is labelled "Your answer" on a reading card** (language English, placeholder "Answer in English or French") and "Your French" elsewhere; the accent row stays on every kind.
- **Summary lists each exercise** with its kind, the sentence for a graded dictation (an unanswered one shows "Listen and type what you hear."), the question for reading, the corrected French for production, a play button on every French sentence, and its verdict.
- **Ear and Insight need no new code to move**: they are the accuracy on the last 100 dictation and reading answers (Correct only), untrained until the first graded one, and their gear pays through the per-session perk settlement like any other trait.

## Phase 4: conversation

- **One attempt row per learner turn**, not per error: `source` 'conversation', shape 'situation', no card. The verdict is the worst severity of that turn's errors (any wrong is Wrong, else any error is Almost, else Correct); `errorTags` is the union of the turn's tags, `corrected` the last whole-turn correction (at least 60% of the turn's length; else the turn itself) and `explanation` the turn's explanations joined by a newline, in the order of its tags. A turn can therefore carry several tags, and the debrief lists it under each.
- **A conversation is a session for rewards and the cycle.** `finishConversation` writes a finished 'conversation' session, its attempts, the normal answer rewards and the session-complete francs in one transaction, then runs `settleSession`, so Charm gear, cycle target and perfect-cycle rewards and rank-ups apply as for a lesson.
- **It does not move node strength or close cases.** Strength and mastery are computed from cards only and a conversation has none; `settleSession` now pays node-mastered and case-closed rewards for lessons only (placement already paid none), and clean sweep was already lesson-only. Mastery stays evidence from cards.
- **Its errors do count** for the tag log (Stats, the top error tags sent to generation), Stats accuracy and counts, and the Charm trait (shape 'situation').
- **Not resumable.** The transcript lives in the screen's state until the debrief is written; leaving (after a confirm) or closing the app discards it, and nothing is saved before the debrief succeeds. A failed debrief keeps the transcript on screen with Retry.
- **The partner's lines are not stored**, only the learner's turns and their corrections. The debrief is rebuilt at read time from the session and its attempts.
- **The model's two-sentence summary is an optional `note` on the session row** (unindexed, so no Dexie version bump and no eighth table); export/import accepts it and rejects a non-text note.
- **Debrief errors carry `turn`** (1-based learner turn) and the whole corrected turn, one entry per error. If the model gets a turn number wrong, the error is matched to the learner turn with the same text; one that matches nothing is dropped. An `original` that matches exactly one learner turn wins over `turn`.
- **Who can start one:** any case (situation node) that is not locked, open or closed, from the node sheet ("Interview (role-play)") or the Dossier (an "Open cases" list, plus an Interview action on each closed case). Locked cases show the action disabled in the Dossier and no action in the sheet. No new tab.
- **Five learner turns** (`CONVERSATION_TURNS`); `learnerTurnsLeft` is 5 on the opening call and 0 on the closing one, so the partner closes without a question after the fifth turn. The partner's role (waiter, landlord...) is chosen by the model from the case; the demo client plays one generic five-turn scene, and its debrief flags only short turns and common words missing their accents.
- **Summary for a conversation** shows the debrief instead of the exercise list and "Back to the dossier" / "Another interview" instead of Done / Another session; the score is correct turns over turns.
- **A turn in `Other`:** an error the model gave no tag for is listed under an "Other" heading rather than dropped.
- **Both the partner's replies and the debrief use the generation model slot:** the partner's French must be right, and the debrief is one accuracy-critical call.
- **The interview is set in present-day France;** only the app's look is 1940s. The partner speaks modern everyday French for a traveller (euros, cards and phones exist).
- **Reward moments show once:** rank-up, case-closed and parcel moments appear only within two minutes of the session finishing (`SUMMARY_MOMENT_WINDOW_MS`), and never hide the summary: the parcel moment's button is Continue, and the summary itself links to the parcel.
- **Known soft spot:** an interview pays normal rewards even for very short turns.

## Review of 2026-12-30: backup

- **Automatic backup goes to backup-receiver** as app `polar`, following the halfedge-app-stack rules. The client in `src/db/backup.ts` is ported from NAM Fit's, because the original Dexie client's repo was not at hand.
- **The settings table is backed up without the API key**, rather than left out: the cycle length and anchor date in it decide the streak.
- **The quiet spell is two minutes, not 30 seconds, and unchanged data is not re-sent.** The server keeps the newest 30 files; one file per answer would push a good one out within a week.
- **Restore goes through the same checks as an import** and runs in one transaction, so a damaged backup changes nothing.
- **Polar asks the browser to keep its storage** (`navigator.storage.persist`) at launch, and Settings says so when the browser has not agreed.

## Review of 2026-12-30: fixes

- **A review is dated when it was answered**, rewards when it was graded. The schedule is about memory; the reward is about now.
- **A card with an answer waiting to be graded is not due.** It has been practised, only its schedule is late.
- **Discarding a session keeps answers waiting to be graded.** The button said answers are kept, and they were not.
- **Queued answers are retried while the app is open** after 30 s, 2 min, then every 5 min, and only when the service was unreachable or busy.
- **A slow or failing service queues the answer (`busy`)**; the learner is asked to act only when they can fix it.
- **Dictation: a changed or missing short word is wrong.** "Six" for "dix" is another number, not a typing slip.
- **The key field never clears a saved key.** Removing it has its own button.
- **An import repairs a broken setting or card schedule** instead of refusing the file: refusing a backup over one row would cost everything else.
- **Default models and prompts were left alone** at Nicholas's request; the advice is in `docs/review-2026-12-30.md`.

## Releases (2026-12-31)

- **A release for every published build**, Nicholas's rule for all the apps. Numbering starts at 1.0, because the app is in daily use.
- **The build number is the publish workflow's run number**, so nothing has to be committed to raise it. Numbers can be skipped (a failed run uses one up) but never go down.
- **The release is made after the site is live**, so a failed publish never leaves a release behind.
- **A running publish is no longer cancelled by a newer one**; the newer one waits. Cancelling between publish and release would leave a published build unrecorded.
