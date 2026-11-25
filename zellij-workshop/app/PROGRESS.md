# Zellij Workshop — Progress

No-build vanilla-JS web app for designing n-fold zellij systems (generalized from Castera's traditional 4-fold method). Open `index.html` via any static server; no build step. Files: `index.html`, `src/geometry.js` (lines/arrangement/faces, river ladder), `src/tiles.js` (tile model), `src/render.js` (canvas), `src/app.js` (state + interaction). `ZW.state` / `ZW.ui` exposed for tests.

## Done (all browser-verified, zero console errors)
- 3 modes: **build** (starburst centres), **pick** (faces → tile library), **compose** (stamp/move tiles)
- Edge-to-edge mating ghost, WYSIWYG stamp · v3e03219
- Save/load project JSON, SVG export, localStorage autosave · ve77e8cb
- Move/delete placed tiles; drag starburst by centre or by a line crossing; crossing→crossing snap · v4c23fdf
- Re-click armed tile to disarm · v5210406
- **v8129038 batch**: compose extras (+Starburst/+Line buttons, R/F rotates a selected line); draw tile by clicking vertices/crossings (click first point or Enter closes, Esc cancels); clearer selection halo; group select (shift-click, marquee) + copy/paste Ctrl+C/V + group rotate/reflect/drag; vertex-grab drag = translate-only snap of the grabbed vertex (middle-drag = full snap); compose snap to skeleton lines; build-mode snap targets = all pairwise crossings of other starbursts' lines (mixed A×B crossings snap exactly)

## Done (continued)
- **River tool** (compose mode, `Draw river` button): guided pen; legs snap to the 2n directions and are **exactly one spacing a long** (the default distance — no more ladder choice; `riverConstrain` still shows a closed-form label like `45° · L 2.4142 = 2 + √2` when the ladder knows one); click first point closes the loop → starbursts auto-placed at vertices, their coincident line pairs form the exact 1-unit band and extend inward (new faces appear automatically); river rendered as a 1-unit-wide translucent stroke; click band selects, Del or the panel button removes (centres stay); persists in autosave + project files. Verified: exact ladder labels for n=3–6, close → centres, reload round-trip, delete. · closing a river disarms the pen and selects the new river (status panel shows RIVER SELECTED) — re-click Draw river for another
- **Spacing by construction** (build mode, `Set a from 2 centres` button): click two starburst centres and a becomes their distance — construct the distance first by dragging a starburst by a crossing until it snaps onto another's (half a rhombus), then measure. Live dashed preview with the `a = …` readout; Esc cancels.

## In progress
- Nothing active. Next candidates under "Next / open ideas".

## Key decisions / conventions
- ζ = π/n; default spacing `1+cot(π/2n)` (n=4 → 2+√2); starburst = n pairs of parallel lines 1 unit apart
- Presets = Pair (half a rhombus) + the rhombus family with acute angle k·ζ for every k·ζ ≤ 90° (k = 1…⌊n/2⌋; when k·ζ = 90° the rhombus happens to be a square — no separate square preset); the ζ rhombus is the default arrangement
- River legs = spacing a exactly: a leg along direction k ⇒ the endpoint starbursts' family-k lines coincide (band exact at any length)
- Tiles stored relative to outer-loop centroid; instance = `{tileId, x, y, rot (in ζ units), reflect}`; world y-up, screen flipped
- Snap priority: vertices (12px) → perpendicular line projection → edge-guide; vertex-grab drag = point snap only
- River math fact: a leg exactly along direction k ⇒ the endpoint starbursts' family-k lines always coincide (band exact at any length) — so fixed-length legs at spacing a are always exact
- IDs `inst-N` / `extra-N` / `river-N`; `bumpCounters()` after load prevents collisions
- Tests: `python3 -m http.server 8931` in `output/app`; playwright-cli (config at `~/.playwright/cli.config.json` — wiped between sessions — sets executablePath `/usr/bin/chromium`; mirror at `/mnt/agents/.playwright/`); run-code file must be `async (page) => {…}` and `return` the payload; page state is flaky right after navigation — use ONE in-page polling evaluate (`for…await` on `window.ZW && ZW.geo…`) rather than waitForFunction + separate evaluates; restart browser to clear stale JS cache
- Versions via website_version_manager (type `html`, project_dir `/mnt/agents/output/app`); zip at `output/zellij-workshop.zip` (exclude `app/.git`)

## Next / open ideas
- Compare general-n ladder lengths with Castera's Bridges archive PDFs (user has "arabesques")
- River polish: edit existing river, SVG export of rivers, length readout panel
