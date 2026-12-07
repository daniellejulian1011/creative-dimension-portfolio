# EVERYDAY — asset inventory and licences

Every image in the game comes from the artwork the developer (Berry Vibes Studio) supplied for this
project: 11 reference images and `character_sprite_pack.zip`. No artwork was downloaded, generated
by a third-party service or invented. Every runtime image is **WebP**; the build (`tools/build.mjs`)
and the packager (`tools/package-itch.mjs`) refuse to ship PNG, SVG, JPEG or GIF.

The machine-readable manifest is written by `npm run assets` to `build-work/assets/manifest.json`
and ships as `dist/assets/manifest.json`. It lists each of the 83 runtime files with its size,
SHA-256, source file, author and licence (3.1 MiB in total).

## Sources (`assets-src/`)

| Source | What it is | Origin | Author | Licence |
|---|---|---|---|---|
| `reference/loc_street_day.webp` | Juniper Way street painting | Supplied reference image | Supplied by the developer | Proprietary, supplied for this project |
| `reference/loc_living_night.webp` | Living room painting | Supplied reference image | Supplied by the developer | Proprietary, supplied for this project |
| `reference/loc_kitchen_night.webp` | Kitchen painting | Supplied reference image | Supplied by the developer | Proprietary, supplied for this project |
| `reference/loc_bedroom_morning.webp` | Bedroom painting | Supplied reference image | Supplied by the developer | Proprietary, supplied for this project |
| `reference/cast_fullbody.webp` | Full-body line-up of the 12 residents | Supplied reference image | Supplied by the developer | Proprietary, supplied for this project |
| `reference/cast_portraits.webp` | Portrait sheet of the 12 residents | Supplied reference image | Supplied by the developer | Proprietary, supplied for this project |
| `reference/title_reference.webp` | Title screen artwork with menu | Supplied reference image | Supplied by the developer | Proprietary, supplied for this project |
| `reference/evidence_kit.webp`, `props_household.webp`, `exterior_kit.webp`, `furniture_kit.webp` | Object and prop sheets | Supplied reference images | Supplied by the developer | Proprietary, supplied for this project |
| `sprite-pack-original/` | The supplied sprite pack (README and manifest) | `character_sprite_pack.zip` | Supplied by the developer | Proprietary, supplied for this project |

## Derived runtime files

| Runtime path | Count | Derived from | Processing |
|---|---|---|---|
| `assets/loc/*.webp` | 4 | The four location paintings | Re-encoded. Other times of day and weather are colour grades and particle layers drawn at runtime, not new paintings. |
| `assets/char/C01–C12.webp` | 12 | `cast_fullbody.webp` | Cut out of the line-up (`tools/asset-processing/authoring/01–02`), edges refined, upscaled 2× with Lanczos-3, lossless WebP. Eye and mouth landmarks for blinking and lip sync come from `03_rig_landmarks.py`. |
| `assets/portrait/C01–C12.webp` | 12 | `cast_portraits.webp` | Cropped per resident. |
| `assets/obj/*.webp` | 53 | Evidence, prop and exterior sheets | Cut out per object (`05_extract_props.py`). `sketch_june.webp` is June's sketch, drawn from the street painting by `06_june_sketch.py`. |
| `assets/ui/title.webp` | 1 | `title_reference.webp` | Baked menu text removed (`04_title_cleanup.py`). The menu buttons are real, accessible HTML. |
| `assets/ui/select_plate.webp` | 1 | Title artwork | Menu button plate. |

## Sound

There are no audio files. Music, ambience and sound effects are synthesised live with the Web Audio
API (`src/audio/audio.ts`): original motifs and filtered noise, written for this game.

## Fonts

The game uses the reader's installed serif and sans-serif system fonts. No font files are bundled.

## Third-party code

| Package | Use | Licence | Ships in the game? |
|---|---|---|---|
| esbuild 0.25.10 | Bundles the TypeScript | MIT | No (build tool) |
| sharp 0.34.4 (libvips) | Image processing in `npm run assets` | Apache-2.0 (libvips LGPL-3.0, dynamically linked) | No (build tool) |
| TypeScript 5.9.3, @types/node 22 | Type checking | Apache-2.0 / MIT | No |
| xUnit 2.4.2, Microsoft.NET.Test.Sdk 17.6.0 | C# tests | Apache-2.0 / MIT | No |
| Playwright (not a dependency; used if installed) | End-to-end tests | Apache-2.0 | No |

The shipped game (`dist/`) contains only code written for this project and the images listed above.
