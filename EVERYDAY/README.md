# EVERYDAY

*The ordinary never stays ordinary.*

A first-person psychological survival-horror visual novel by **Berry Vibes Studio**, built for
the web and itch.io.

You moved to Juniper Way six months ago. Over one autumn, two of your neighbours are killed. The
killer is an ordinary person who lives on your street. You play 24 episodes in four seasons.
Nothing supernatural happens. What you notice, whom you trust, what you say out loud and whom you
warn decides which of 15 endings you reach.

* **4 seasons, 24 episodes** (`content/episodes/E01.evd` … `E24.evd`): about 1,750 lines of
  script and 43,000 words, with 162 choices and 27 examine scenes.
* **12 neighbours**, with 20 expressions and 20 poses, blinking and lip sync. Feet are anchored
  to the ground.
* **An evidence notebook.** Evidence comes in three classes (observation, testimony,
  corroborated fact), and established conclusions are built from it. There are 10 puzzles,
  including a final case-building deduction.
* **15 endings**: 5 good, 5 neutral and 5 bad. On every build the compiler proves that each one
  is reachable.
* **Saves** in IndexedDB (localStorage fallback). Each save is versioned, migrated forward,
  checksummed with a backup copy, and can be exported or imported.
* **Controls**: keyboard, mouse or touch, and gamepads through the standard Gamepad API (DualSense
  layout). Every action can be remapped.

## Play it

A built copy is committed at `release/everyday-1.0.0-web.zip`, with its SHA-256 beside it. Unzip
it and open `index.html` in a current browser (Chrome, Edge, Firefox or Safari), or upload the ZIP
to itch.io (see below). If you build it yourself, the same page is in `dist/`. It needs no server
and no network connection. All music and sound are synthesised in the browser.

### Controls

| Action | Keyboard | Controller (standard mapping; DualSense names) |
|---|---|---|
| Confirm / advance | Enter, Space, mouse click | Cross |
| Back / cancel | Escape, Backspace | Circle |
| Move focus | Arrow keys, WASD | D-pad, left stick |
| Pause menu | P | Options |
| Notebook | N, Tab | Triangle |
| Dialogue history | L | Square |
| Fast-forward (hold) | Ctrl | L2 |
| Auto-advance | O | R2 |
| Previous / next tab | Q / E | L1 / R1 |
| Quick save | F5 | Create |
| Puzzle hint | H | L3 |

Remap keys and buttons in **Settings → Controls**. Controller vibration is used only if the
browser exposes it for the connected pad (Chrome and Edge do for DualSense and Xbox pads), and
the player can turn it off.

**Not supported:** DualSense adaptive triggers, advanced haptics, light bar, touchpad gestures,
speaker and motion sensors. Browsers do not expose them to web games, and the game does not
claim to use them.

### Privacy

The game reads nothing from your device except its own saves and settings, which are stored in
this browser. It never touches files, history, contacts, camera, microphone, location or
system details. The optional first name you give is stored only in your save. **Replay
memory** (Settings) remembers, across playthroughs, which evidence you found before. It can be
turned off and cleared at any time.

## Build it yourself

Requirements: **Node.js 22.6 or newer** and the **.NET 8 SDK**. Playwright and Chromium are
needed only for the end-to-end tests.

### Windows (Command Prompt)

```bat
cd EVERYDAY
npm ci
```

```bat
npm run narrative
```

```bat
npm run assets
```

```bat
npm run typecheck
```

```bat
npm run build
```

```bat
npm test
```

```bat
npm run test:cs
```

```bat
npm run package
```

Then open the game:

```bat
start dist\index.html
```

`npm run narrative` compiles and validates the 24 scripts with the C# tool and simulates every
ending (a few minutes). `npm run assets` turns the art sources into the WebP runtime assets.
`npm run build` bundles the game into `dist/` and refuses to run if the compiled story is out of
date. `npm run package` writes `release\everyday-1.0.0-web.zip` and its SHA-256.

End-to-end tests (optional, headless Chromium):

```bat
npm install --no-save playwright
```

```bat
npx playwright install chromium
```

```bat
npm run test:e2e
```

### macOS / Linux

Run the same commands in a terminal, and open `dist/index.html` with `open` or `xdg-open`.

## Upload to itch.io

1. Run `npm run package`. It refuses a stale or partial story, an unbuilt `dist/`, and any PNG or
   SVG image.
2. On itch.io, create a project with **Kind of project: HTML**, then upload
   `release/everyday-1.0.0-web.zip` and tick **This file will be played in the browser**.
3. Set the viewport to **1920 × 1080** and enable **Fullscreen button** and **Automatically start
   on page load**. The game scales to fit any window.

## Project layout

| Path | What it is |
|---|---|
| `content/episodes/*.evd` | The 24 episode scripts ([format](docs/NARRATIVE_FORMAT.md)) |
| `content/data/*.json` | Characters, locations, evidence, puzzles, endings, variables, neighbourhood schedules |
| `content/compiled/` | Compiler output: `narrative.json` and the validation report (generated; do not edit) |
| `narrative-tools/` | C# (.NET 8) narrative compiler, validator and ending-reachability simulator, plus its xUnit tests |
| `src/` | TypeScript engine: script runner, state rules, stage and character rig, audio, input, saves, UI |
| `assets-src/` | Art sources (WebP) and the processing manifest |
| `tools/` | Asset pipeline, bundler and itch.io packager (Node, standard library plus esbuild and sharp) |
| `tests/` | TypeScript unit tests, the shared ending fixture and Playwright end-to-end tests |
| `docs/` | Narrative bible, script format, devlog and asset manifest |

## Documentation

* [Devlog and honest status](docs/DEVLOG.md): what is complete, tested, partial or missing.
* [Asset inventory](docs/ASSET_INVENTORY.md): every image, its source and its licence.
* [Narrative bible](docs/NARRATIVE_BIBLE.md): cast, timeline, the truth of the case.
* [Script format](docs/NARRATIVE_FORMAT.md).

© Berry Vibes Studio. All rights reserved.
