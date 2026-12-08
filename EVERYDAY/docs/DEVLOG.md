# EVERYDAY — devlog and honest status

This page separates what is **complete and tested**, **complete but only partly tested**,
**partial**, and **not implemented**. Test claims link to the command that proves them; numbers
are from the last run recorded at the bottom.

## Complete and tested

| Feature | Evidence |
|---|---|
| 24 episodes in 4 seasons with the specified titles, each with a beginning, development, at least 3 decision points and ≥ 70 lines of text | `npm run narrative` (the compiler warns on any episode below either bar; the shipped report has no warnings). C# test `Shipped_episodes_have_no_errors`. |
| Script validation: characters, expressions, poses, anchors, hotspots, props, sounds, evidence, puzzles, variables, node targets, cast continuity on every path, no dead residents outside flashbacks | C# tests in `narrative-tools/Tests/ParserValidatorTests.cs` (each rule has a failing-script test) |
| 15 endings (5 good, 5 neutral, 5 bad) with one shared selection rule in C# and TypeScript | `tests/fixtures/ending-cases.json`, checked by both `npm run test:cs` and `npm test` |
| Every ending reachable through real player choices | The compiler's simulator records a witness path per ending in `content/compiled/validation-report.md`; the build fails if any ending is unreachable |
| The same killer every playthrough, an ordinary person, nothing supernatural | Narrative bible; no script branch changes the culprit |
| Script runner (all instructions), state rules, evidence classes, conclusions and corroborations, case strength, allies | `npm test` (`state.test.ts`, `runner.test.ts`): 40 seeded random playthroughs of all 24 episodes all finish; first-option playthrough; leaving in E19 ends the story |
| Saves: IndexedDB with localStorage and memory fallbacks, 8 slots, versioned records, forward migration v1→v3, checksum corruption detection, automatic backup copy, export/import with verification | `save.test.ts` (round trip, edited save rejected, truncated/foreign/future saves rejected, v1 migration, backup fallback, import refuses damaged text) |
| Replay memory is optional, can be turned off and cleared | `save.test.ts` (profile test); Settings → Replay memory |
| Neighbourhood simulation: deterministic weekly routines, the dead are nowhere, departed residents are away, no two residents on one spot, ambient lines never repeat | `neighbourhood.test.ts` |
| Static, accessible homepage: no characters, no animation, no baked menu text; 8 real HTML buttons (New Game, Continue, Seasons, Episodes, Endings, Settings, Credits, Exit); keyboard reachable | e2e `title screen` checks |
| Exit on the browser build asks first, then shows a safe stopped state with a way back | e2e `exit` check |
| Settings persist across reloads | e2e `settings` check |
| Endings gallery (locked on a new profile; an ending unlocks after it is seen) | e2e `endings gallery` and `leaving in episode 19` checks |
| Ending sequence (tableau, title, epilogue, credits) | e2e `leaving in episode 19` check |
| WebP-only distribution | `tools/build.mjs` and `tools/package-itch.mjs` refuse PNG/SVG/JPEG/GIF |
| Narrative/build consistency | `hash.test.ts`: the JavaScript and C# source hashes agree; the build refuses a stale narrative |

## Complete, partly tested

| Feature | What was and was not tested |
|---|---|
| Playing through the real UI (dialogue, choices, examine, roam, puzzles, content notes, name prompt) | The e2e driver plays episode 1 through the UI. Later episodes were run headless (runner tests), not through the UI. |
| Autosave and Continue, manual save slots, pause menu, notebook | e2e checks (see the results below). |
| Puzzles (10, six types) | Exercised in the UI through hints and "Show me"; each puzzle's logic was not unit-tested type by type. |
| Gamepad input (standard mapping, DualSense layout, remapping, rumble where the browser exposes it) | The code paths run in the browser, but **no physical controller was available**. Real DualSense behaviour is untested. |
| Quality profiles (low/medium/high change canvas resolution, body strips and particle counts) | Code reviewed. **Not measured on real GPUs**: headless Chromium is not a performance reference. |
| Audio (synthesised music, ambience, effects, jump-scare volume) | Runs without errors in headless Chromium; not listened to on speakers during development. |

## Partial (by design or by the available art)

* **Character animation.** Each resident is one painted full-body cutout. The rig separates head and
  body at the neck, and adds breathing, weight shift with planted feet, head tilt and turn,
  procedural blinking and lip sync at measured landmarks, 20 expressions (colour and face overlays)
  and 20 poses. **There is no limb animation.** Waving, sitting, walking and crossed arms are
  conveyed through body motion only, because the supplied art has no separate arms or legs, and
  inventing limbs would not match it.
* **Locations.** There are four painted locations: street, living room, kitchen and bedroom. Times
  of day and weather are runtime grades and particles. Other places (the church, the Whitlocks'
  garage, Nadia's house, the creek path) are staged in those four paintings and named in the text.
  For example, Nadia's house uses the living-room art.
* **Detective Garrow and Ruth Ellery have no sprites.** They speak as voices (phone, doorstep), so no
  likeness was invented for them.
* **The reachability proof is sampled.** The simulator explores every choice in every episode, but
  between episodes it keeps a stratified sample of player states (600, up to 1,800 when needed) rather
  than all of them, so it proves each ending reachable without enumerating every playthrough.

## Not implemented

* DualSense adaptive triggers, advanced haptics, light bar, touchpad gestures, speaker and motion
  sensors. Browsers do not expose them to web pages. The game does not use them and does not claim to.
* Voice acting.
* Localisation (English only).
* A native desktop build. The game is a web build for itch.io and any modern browser.

## Privacy

The game reads only its own saves and settings in browser storage. It does not access files,
history, contacts, camera, microphone, location or system details. The `__everyday` debug handle on
`window` exposes only the game's own objects, for the end-to-end tests.

## Last recorded test run

Recorded on 8 December 2026 in a Linux container (Node 22.23.5, .NET SDK 8.0.134, headless
Chromium through Playwright). Each line is the real output of the command named.

| Command | Result |
|---|---|
| `npm run narrative` (C# compile, validate, simulate) | 24 episodes, **0 errors, 0 warnings**. **All 15 endings reachable**, each with a recorded witness path (between 205 and 10,968 sampled terminal states per ending). 5 min 54 s. |
| `npm run typecheck` | Passed (engine and tests, no errors) |
| `npm test` (TypeScript unit tests) | **56 of 56 passed**, 0 failed |
| `npm run test:cs` (xUnit) | **48 of 48 passed**, 0 failed |
| `npm run build` | `dist/`: 87 files, 3.80 MiB |
| `npm run test:e2e` (Playwright, headless Chromium, `file://`) | **11 of 11 checks passed**: title screen (8 buttons, static, no characters), keyboard reach, exit confirmation, settings persist, endings gallery 5/5/5 locked, episode 1 through the real UI, autosave and Continue, slot save and load, notebook tabs, the episode-19 ending unlocks in the gallery, no console errors |
| `npm run package` | `release/everyday-1.0.0-web.zip`: 87 files, 3.31 MiB zipped. SHA-256 `42737fbcd6b0a56ca6334e7e964e6a4751dcf0b047ec170eb3f8082b9631ea62` |
| ZIP check (separate script) | Archive CRCs valid; `index.html` at the root; 83 WebP, 1 JS, 1 CSS, 1 HTML, 1 JSON. The extracted copy, opened from disk in Chromium, shows the 8-button menu and starts episode 1 with no console errors. |

Not tested: a real itch.io upload, real GPUs, a physical DualSense or other controller, Firefox and
Safari, and listening on speakers.
