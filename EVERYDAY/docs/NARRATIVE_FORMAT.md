# EVERYDAY narrative script format (`.evd`)

The story is written as 24 plain-text scripts in `content/episodes/E01.evd` … `E24.evd`. The C#
tool in `narrative-tools/` compiles and validates them into `content/compiled/narrative.json`, which
the TypeScript engine runs. Never edit the compiled file by hand.

```bat
cd narrative-tools
dotnet run -c Release -- compile            :: full build: validate + simulate every ending
dotnet run -c Release -- compile --partial  :: while writing: skip the ending simulation
dotnet run -c Release -- check              :: validate + simulate, write nothing
```

## File layout

```
episode E07 "Condolences"
season 2
day "Thursday 24 September"
summary "One sentence for the episode menu."

node start
scene street morning overcast
...
end
```

* `episode`, `season`, `day` and `summary` come first. The season must match the number:
  episodes 1–6 are season 1, 7–12 season 2, and so on.
* A script is a list of **nodes**. Execution starts at `node start`. A node that runs off its last
  line continues into the next node in the file. The last node must end with a terminal instruction.
* `node id flashback` marks a node where characters who have died may appear (memories).
* Lines starting with `#` are comments.

## Text

| Line | Meaning |
|---|---|
| `C01 (worried) [look_away]: text` | A resident speaks, with an expression and a pose. They must be in the scene. |
| `narr: text` | Narration. |
| `think: text` | The player character's thought (italic, no speaker). |
| `voice GARROW: text` | An off-screen voice: `GARROW`, `RUTH`, `RADIO` or `TV`. |

**Expressions:** neutral, happy, gentle_smile, forced_smile, amused, confused, skeptical,
embarrassed, worried, irritated, angry, sad, crying, shocked, frightened, terrified, suspicious,
withdrawn, relieved, exhausted.

**Poses:** idle, relaxed, nervous, listening, speaking, look_away, look_player, turn_head, greet,
wave, walk, stop, sit, stand, arms_crossed, hold, startled, distress, enter, leave.

## Staging

| Instruction | Meaning |
|---|---|
| `scene <loc> <time> <weather>` | Change location (`home.living`, `home.kitchen`, `home.bedroom`, `street`), time (`morning`, `afternoon`, `evening`, `night`, as allowed for that location) and weather (`clear`, `overcast`, `rain`, `storm`, `fog`). Clears the cast. |
| `enter C05 <anchor> walk\|door\|appear\|fade [expr]` | A resident enters at a named anchor of the current location. |
| `exit C05 [style]`, `move C05 <anchor>`, `pose C05 <pose>`, `face`, `look` | Cast changes. |
| `prop <id> [off]` | Show or hide a prop (police_tape, for_sale_sign, moving_truck, police_car, groceries_porch, cordless_phone, flashlight_table). |
| `light on\|off\|flicker\|lamp\|lightning` | Lighting. |
| `camera shake\|zoom`, `phone ring\|off`, `card "title" "subtitle"`, `wait <seconds>` | Effects. |
| `music <id>\|off`, `ambience <id>`, `sfx <id>`, `jumpscare <id>` | Sound. Jump scares respect the player's settings. |
| `inspect <object or evidence id> "caption"` | Show a close-up of an object. |
| `nameprompt`, `checkpoint`, `hide_ui` | Ask the player's name (optional), autosave here, hide the interface. |

## State

| Instruction | Meaning |
|---|---|
| `set community += 1; flag.sawLamp = true` | Change variables. `+=`, `-=`, `=`. Integers are clamped to their declared range. |
| `evidence ev_id` | Give the player a piece of evidence (defined in `content/data/evidence.json`). |
| `memory key "text"` | A line the notebook keeps (and `mem.key` becomes true). |
| `kill C07`, `depart C10`, `return C10` | A resident dies, leaves the street, or comes back. A death before episode 23 is permanent. |

Variables are declared in `content/data/variables.json`. `rel.C01` … `rel.C12` (−3…3) hold the
player's relationship with each resident. `flag.*` and `mem.*` are free-form booleans.
`caseStrength` (established conclusions, 0–7), `allies` and `evidenceCount` are computed.

## Flow

```
if has(ev_knife_bag) && rel.C02 >= 2 -> theo_scene else theo_absent
goto next_node

choice "Prompt shown above the options."
- "“A spoken reply.”" -> node_a
- "An action, without quotes." [community >= 2] {community += 1; flag.x = true} -> node_b

examine "Prompt."
- window "Look out of the window" -> look_window
- door! "Leave" -> leave_node

puzzle p_case -> after_puzzle
roam evening -> after_roam
end        # episode finished; the next episode starts
ending     # the story is over: the ending is chosen from the player's state
```

* Option labels use typographic quotes for speech and must not contain a straight `"`.
* `[condition]` hides an option when false; `{effects}` run when it is picked.
* An `examine` block needs at least one leave spot (`!`). Spots must exist as hotspots of the
  location. Each spot's target usually returns to the examine with a `goto`.
* Expression functions: `has(ev)`, `concl(dc)`, `corroborated(co)`, `alive(Cxx)`, `puzzle(p)`,
  `visited(node)`, `episodeDone(Exx)`. Operators: `!`, `&&`, `||`, `==`, `!=`, `<`, `<=`, `>`, `>=`,
  parentheses.

## What the compiler checks

Errors stop the build:

* unknown characters, expressions, poses, locations, anchors, hotspots, props, sounds, evidence,
  puzzles, objects, variables, or node targets;
* a resident who speaks, moves or exits without being in the scene (checked along every path);
* unreachable nodes, unreachable instructions, nodes that fall off the end of the episode;
* a dead resident appearing outside a `flashback` node;
* any of the 15 endings that cannot be reached by **some** sequence of player choices. The
  simulator plays every episode against a sampled set of player states (by default 600 per
  episode, stratified by case strength, community and trust) and records a witness path for each ending.

Warnings (do not stop the build, but every shipped episode is clean): fewer than 70 lines of text
or fewer than 3 decision points in an episode.

## Endings

Endings are chosen by `EndingEvaluator.cs` and `src/narrative/endings.ts`, which must stay
identical. Both are tested against `tests/fixtures/ending-cases.json`. In priority order:

1. The player was killed → *Another Name*.
2. The player left in episode 19 → *Forwarding Address*.
3. The player publicly named an innocent person and did not retract → *Wrong Person*.
4. The player named Marisol: she died → *Unfinished*; Simon or June died → *Too Late*; a weak case
   (≤ 2 conclusions) → *Unbelieved* (little community) or *Open Case*; a strong case (≥ 6) with Theo's
   testimony and community ≥ 4 → *Afterward*; a strong case taken to Garrow → *On Record*;
   community ≥ 4 and four allies → *Together*; Simon and June both warned → *Still Standing*;
   otherwise *Daylight*.
5. Otherwise: left afterwards → *Somewhere Else*; community ≤ 1 → *For Sale*; else
   *Business as Usual*.
