# Third-party notices

## Achievements reference data

`src/data/achievements-zh.json` is generated from
[YuehaiTeam/amos-data](https://github.com/YuehaiTeam/amos-data) by
`scripts/gen-achievements-amos.mjs`. amos-data is the generated data library
used by [CoCoGoat](https://github.com/YuehaiTeam/cocogoat).

- License: BSD-3-Clause
- Copyright: YuehaiTeam and amos-data contributors
- Source commit: recorded in the generated file (`sourceCommit`)

The data contains Genshin Impact achievement names, descriptions, groups and
rewards used for local display; it is not game client code.

The achievement IDs are kept compatible with GOOD snapshots and with the
upstream amos-data catalog. Only the generated JSON is bundled; no CoCoGoat or
amos-data source code is included.

## Artifact main stat values

`src/data/artifact-main-stats.json` is derived from
[frzyc/genshin-optimizer](https://github.com/frzyc/genshin-optimizer)
(`libs/gi/stats/Data/Artifacts/artifact_main.json`).

- License: MIT
- Copyright: 2020-present, frzyc and genshin-optimizer contributors

Only the numeric main-stat table is bundled; no optimizer code.

## GOOD import

The GOOD v3 format is an open data format used by Genshin Optimizer and the
scanner ecosystem. The import code does not embed GGScanner/yas code; it only
reads the JSON those tools produce.
