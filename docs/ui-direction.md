# Meridian UI: audit and proposed direction (for review, nothing implemented from this yet)

## 1. Audit of the running interface

Screens inspected in the live game: top bar, tool rail, build dock, City Information (Overview, Budget, Policies), Research (all tabs), Design Studio, toasts.

**What is worth keeping**
- Dark graphite base with one blue accent. Calm, readable over a bright map.
- The map-first layout: slim rail on the left, dock at the bottom, the world always visible.
- Building thumbnails in the dock. They are the best "real content" in the UI.
- Tabs and thin dividers in City Information. Plain and legible.

**What makes it look generic**
1. No typeface of its own. `styles.css` asks for Inter, then Segoe UI, but no font file is shipped (no `@font-face`). Every machine falls back to something different.
2. One container for everything. 229 `border-radius` rules, 44 shadows, 21 gradients. Policies, experiments, toasts, dock cards and settings are all the same rounded box.
3. Pill and chip overuse: "District" tags, field chips, badges, state pills.
4. Colour is spread by category rather than by meaning.
5. Same layout for every system: stacked cards in a column, whatever the data is. Budget, policies and research read as one template.
6. Prose where numbers belong. Budget is sliders and paragraphs, not a ledger.
7. Icons: one stroke set, used decoratively next to nearly every label.

**My own recent changes (this session) made some of this worse.** The coloured round icons, per-category rainbow rail, gradient card headers, pill effects and dial rings add exactly the habits listed above. The wording cuts and the research logic (status, next step, why locked, prerequisite lines) are sound. The styling layer on top should be reverted or redone under the direction below.

## 2. Proposed visual identity: "the planning sheet"

Idea: Meridian's interface should look like a planning office's working drawings and a municipal report, laid over the map. Flat, ruled, typographic. Colour used for data, not decoration.

Reference board (from my own knowledge of these products; I have not fetched or screenshotted them in this session, so please treat the "borrow" column as my reading, to verify):

| Reference | Borrow |
|---|---|
| Cities: Skylines (Info views, budget panel) | Plain ledger-style budget, map overlays as the main data view |
| Transport Fever 2 | Dense tables and line colours that carry meaning |
| Factorio (tech tree, production stats) | Tech tree as a real graph with clear states; numbers over prose |
| QGIS / ArcGIS Pro | Layer list with swatches, thin rules, small caps labels, units next to values |
| Bloomberg Terminal / financial statements | Right-aligned tabular numbers, signed deltas, hairline rules |
| Swiss/International style (Müller-Brockmann, Karl Gerstner) | Strict grid, one typeface family, hierarchy by size and weight only |
| Architectural drawing sheets | Title block, section numbers, scale bars, dimension lines, thin line weights |
| Edward Tufte (small multiples, sparklines) | Tiny inline charts instead of big chart cards |
| Linear / Figma UI | Restraint: few borders, selection shown by a single fill |

The three links you gave (Roblox devforum, Unity blog, Figma library) are general UI guidance; I have not read them yet and will before Phase 3.

## 3. Design system (proposed)

**Type.** One family, shipped with the game so it renders the same everywhere: *IBM Plex Sans* (text) and *IBM Plex Mono* only for aligned numbers, or Inter with tabular figures if you prefer a neutral face. Four sizes: 11 label, 13 body, 15 section, 20 screen title. Two weights: 400 and 600. Uppercase only for tiny section labels, tracked.

**Colour.** Five neutrals (paper-dark ground, surface, hairline, secondary text, text). One accent (the current blue) for selection and primary action. Three semantic colours used only for meaning: good, caution, bad. Map-data colours (R/C/I/O, power, water) live in a separate "data" palette and appear only where they denote that data. Field/category colours on cards: removed.

**Shape and space.** 4 px grid. Radius 2 px on controls, none on panels. Separation by hairline rules and spacing, not boxes. Shadow only on floating panels over the map. No gradients.

**Components (few, plain).** Section header with rule; key/value row with dot leader and right-aligned number; table with sticky header; list row with selected state; segmented control; primary / secondary / text buttons; inline sparkline; status mark (small square: solid = done, outlined = available, hatched = locked).

**Motion.** 120 ms ease for hover and selection only.

## 4. Layouts by purpose (not one template)

- **Research:** a real tree. Left-to-right columns by tier, small rectangular nodes joined by orthogonal lines, status by the square mark. Selecting a node opens a ruled "data sheet" on the right: gives, needs, cost, time, chance, one Start button. The running experiment is a single strip at the top (name, bar, days left).
- **Economy:** a ledger. Income and expense lines, right-aligned figures, monthly delta, a sparkline per line. Tax and funding as compact rows with a numeric stepper, no big sliders.
- **City overview:** a report sheet. Key indicators as a table with trends, plus a small locator map.
- **Districts:** map first. Select on the map, a side sheet lists the district's figures and policies as rows.
- **Policies:** a table (name, effect, cost, switch), not cards. Locked rows show the exact requirement in a column.
- **Construction dock:** large building images, name and cost beneath in two lines, category as a left index.
- **Design Studio:** large preview on the left filling the height, controls as grouped rows on the right.

## 5. Proposed process

1. You review this document and pick or adjust the direction (especially the typeface and how far to go).
2. I build the Research screen only, in the new style, and screenshot it at 1280 and 1920 wide. Optional: mock it in Figma first (the Figma connector needs sign-in).
3. You approve or redirect. Only then do I extract components and move to Economy, Policies, Districts, Construction.

## 6. Open points

- Revert this session's colour and shape layer now, or leave it until the Research redesign replaces it?
- Typeface choice (Plex vs Inter vs another licensed family).
- Figma mockups first, or straight to code?

## 7. What your three reference pages actually say (read in full)

Roblox "minimalistic" guide and Roblox "clean UI" tutorial: tiny palette with colour only where it has a job; flat (no gradients, glows, heavy shadows); one clearly dominant primary action, secondary actions visually quieter (e.g. Cancel without a fill); one sans-serif family; strokes subtle and used consistently; one flat single-colour icon set; collapsible sections and light dividers; avoid very rounded corners and saturated fills; dark base around #232323.

Unity UI/UX basics: keep the centre of the screen free, persistent info at the edges; rank information by importance and change frequency; show contextual info only when relevant; instant response to every input; consistent meaning for each button and icon; undo, cancel and confirm on destructive actions; grey out unavailable actions; never rely on colour alone.

**Effect on this proposal**
- Confirms: flat, one family, one accent, rules over boxes, quiet secondary buttons, collapsible detail.
- Corrects my recent work: the rainbow category colours, gradient headers, large rounded corners and saturated fills break two of these guides directly. They should be removed, not refined.
- Adds: status must not rely on colour alone (the square marks differ by fill/outline/hatch, which fits), and unavailable actions should stay visible with the reason, which the research screen already does.
