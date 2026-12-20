# The player as mayor: audit, architecture, first slice

Status (2026-12-19): slice 1 and the Mayor's Office are built; see "Built" at the end.

## 1. What the game already has

The mayor relationship half exists. It is scattered across screens.

| Already there | Where | Use it for |
| --- | --- | --- |
| Taste groups petition, protest, remember what the mayor did | `sim/design/People.ts` (shown in Design Studio) | Residents' complaints |
| Residents ask for bike lanes; approve, decline or ignore | `sim/mobility/BikeRequests.ts` (Inspector) | Small requests |
| City problems put to scientists, with council grants; decisions auto-resolve after 5 days | `sim/research/Briefs.ts`, `Research.ts` | "Research solves real problems" and delegation |
| Text or idea cards → a buildable design with its own look, size and price | `design/Concept.ts` `compileConcept`, `Trials.ts` `protoSpec` | The developers' architectural concepts |
| Building previews in a given look | `render/Thumbnails.ts` | Design renders in a proposal |
| Lot validation, land, slope, roads, overlap | `CityCommands.ts`, `Spawner.checkLot` | Only propose what fits |
| Construction progress, building rises from the ground, tower crane over 14 m | `CitySim.ts`, `BuildingRenderer.ts` | The project on site |
| Jobs, tax, traffic, utility load from any building | `CitySim.ts`, `Economy.ts` | Consequences, for free |
| District style guidelines, policies, high-rise ban | `CityStyle.ts`, `Policies.ts` | The mayor's standing direction |
| Notices, monthly newspaper | `Notifications.ts`, `news/News.ts` | Announcements and public reaction |

What is missing: companies with names and memory, proposals, a project that lasts long enough to watch, and one desk where matters arrive.

## 2. Architecture

New folder `src/sim/mayor/`, plain data plus small rules:

- `Companies.ts`: static table (name, representative, voice, building kinds, size limit, taste), plus saved relationship score.
- `Proposals.ts`: finds a site, makes designs, prices them, and moves one record through `open → approved → building → done` (or `rejected`, `withdrawn`). A project is a later state of its proposal, not a second system.
- `Desk.ts` (slice 2): a read-only list of everything awaiting the mayor. Adapters over proposals, petitions, bike requests and research decisions. Each system keeps its own logic.

Rules:

- Decisions are `shared(...)` commands, so co-op works.
- Generation runs in the daily tick with a seeded random source, so co-op stays in step.
- Saved as an optional `mayor` field, so old saves load.
- UI is one `ui/MayorDesk.ts`, styled per `docs/ui-direction.md`.

## 3. First slice: one developer, three designs, one building

1. **Trigger.** Commercial or office demand is high, and an empty, road-served, powered and watered lot is zoned for it. One open proposal at a time, with a cooldown. No site, no proposal.
2. **Approach.** A named executive asks for a meeting (toast and a Mayor's Office badge). The lot is outlined on the map and held, so normal growth cannot take it.
3. **Proposal sheet.** Three rendered designs (different height, material, windows, roof), and for each: floors, jobs, monthly tax, utility load, build time, city contribution. One design follows the district guideline if there is one. The high-rise ban applies.
4. **Decide.**
   - *Approve* a design: pay the contribution, work starts.
   - *Change*: ask once for lower, or in the district's style. Designs and price change.
   - *Negotiate*: push the contribution down. They accept, counter or walk, based on demand and relationship.
   - *Postpone*: the lot is held 30 days, then they may leave.
   - *Reject*: the lot is released and the relationship drops.
5. **Build.** The real building rises over 3–8 game months (about 1–3 real minutes at top speed, 7–19 at normal), with a crane and a fenced site. Notices at 50% and completion.
6. **Aftermath.** It is kept in its chosen design (never auto-renovated), adds jobs, tax and traffic, and the company remembers how you dealt with it.

Money: the developer pays to build. The city pays only an infrastructure contribution and earns tax afterwards. This matches how zoned buildings already cost the city nothing.

Touches: `City.ts`, `CitySim.ts` (daily hook), `Spawner.checkLot` (held lot), `Serializer.ts`, `UI.ts`, `BuildingRenderer.ts` (fence).

Done when: a test runs propose → approve → build → complete with a save/load in the middle, a second covers reject and held lots, and the whole flow is played once in the browser.

Not in this slice: workers and vehicles on site, complications, underground parking (no such mechanic exists).

## 4. After the slice

2. The desk: petitions, bike requests and research decisions in one place. Construction delays and overruns.
3. More companies (residential, industrial), size and prestige tiers unlocked by population and relationship.
4. Departments that propose from real conditions: roads from traffic, utilities from shortfalls, research pitched by a firm or department from the existing briefs.
5. Mayor's priorities (density, affordability, industry, style) that steer who approaches. Competing interests on one proposal.

The build tools stay throughout: the mayor can still zone and place directly.

## Built

- **Office** (`ui/MayorDesk.ts`): desk (agenda, city map, construction, powers, priorities), report, contacts. Opens when a city is founded or loaded from the menu; rail button and `M`.
- **Agenda** (`sim/mayor/Agenda.ts`): developer meetings, City Works shortages, petitions, bike requests, research decisions, zoning and budget, each answered by the system that owns it.
- **Organisations**: Northbank (shops, offices), Hearth Homes (housing), City Works, plus the existing resident groups and research centres.

Still open: more developers and departments, construction delays and overruns, council grants and newly unlocked decisions as the city grows.
