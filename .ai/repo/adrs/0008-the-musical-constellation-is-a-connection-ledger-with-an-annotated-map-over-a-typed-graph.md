---
schema: adr/v1
id: adr-0008
kind: adr
title: The Musical Constellation is a connection ledger with an annotated map, over one typed graph
status: accepted
date: 2026-11-30
tags:
  - explore
  - graph
  - data
  - accessibility
provenance:
  origin: authored
  derived_from:
    - file:scripts/catalog.py
    - file:data/graph.schema.json
    - file:templates/page.html
    - file:static/js/constellation.js
    - file:static/js/charts.js
---

# 8. The Musical Constellation is a connection ledger with an annotated map, over one typed graph

## Context

Unit 04 of the owner's product-evolution pack. The owner's order of 2026-11-30: "tohle vymazli a
vymysli co nejlepe, vice pruchodove se porad s ostatnimi ais, jak to co nejlepe proesit, pboejti,
vymslet, realizovat" (push it to the maximum; consult the other AIs over several passes on how
best to solve, conceive, design and build it). The owner had already approved one direction,
relayed by the orchestrating session the same day: one "Connections" card on every review instead
of "Listen next, and why" and "Neighbourhood", showing incoming and outgoing curated connections,
each with its reason and a provenance badge; the review's graph a typed 1-hop view, 2 hops later
behind "Expand".

Measured on main `c09ca903` (1,331 reviews, each with a Czech translation):

- Authors wrote 2,737 directed `extra.connections`, each with a reason in English and Czech.
  `scripts/catalog.py` dropped them from the catalogue (`CATALOG_EXTRA`), and only 651 of the 2,583
  curated pairs were also derived "related" pairs: 75 % never reached the only graph the site drew.
- 2,429 connections are one-way, and a connection rendered only on the page that wrote it: 872
  reviews received links nobody could see (one receives 25).
- 28 curated pairs share no facet term: no similarity rule could ever find them.
- The review graph loaded ECharts (212 kB gzip) and the whole `catalog.json` (828 kB gzip) to draw
  about 21 nodes of the derived 2-hop neighbourhood, in a non-deterministic force layout whose
  wheel zoomed instead of scrolling, with no URL state, no maximise and no reduced motion. Its
  caption ("shared genres, feelings and moods") misdescribed the rule, which also weighs concepts
  and instruments.
- A connection to a draft passed validation and the page dropped it silently; so did the same
  target twice in one review.

## The consultation

Pass 1: a brief with the measured problem, the binding constraints and five candidate concepts
(A Connections card with list and graph tabs and a drawer inspector; B a listening path through
the neighbourhood; C why-first, the reasons as the interface; D a constellation that follows
the music; E a mobile list twin) went to two independent advisors, as Majordomus planned
(`majordomus reasoning`, materiality high, two advisors selected):

| Advisor | Answer in one line | What it changed |
| --- | --- | --- |
| Codex (`codex exec`, read-only) | A why-first "connection ledger" is the experience; the map is a secondary, deterministic view of the same 1-hop ledger, and selecting a mark highlights its ledger row | Recording nodes only in v1; provenance fields per edge type instead of a generic `at/rule/params/by`; no duplication of the reasons between HTML and JSON; no client graph tiers in slice 1 |
| Gemini (through the Antigravity CLI `agy`; the `gemini` CLI now refuses as an unsupported client) | "The Annotated Trailhead": the server-rendered card grouped by direction and provenance, mutual links first with both sentences, group Play buttons, a Map whose ECharts loads only when opened, an inspector docked inside the card | `related` is directed (B is in A's four, not the reverse); one `rules` map instead of a rule on every edge; the page's language only; the inspector never a drawer, since a drawer or overlay covers the docked YouTube video (`videoSeen`); own tab wiring, since `router.js` forbids `initFlowbite()` inside `#main-content`; the draft gate also on `track_link`; Czech reasons kept by `load_translations` |

Both rejected B as specified (authors wrote pairwise links, not sequences: stitching them into a
path fabricates editorial intent) and D (a "strongest" neighbour is a ranking nobody authored, and
re-centring on what plays breaks the page the reader is on). Both rejected the compare panel and
2-hop expansion for slice 1.

Pass 2: the synthesised design went to the same two advisors for a final critique. What they
changed, all adopted:

| Finding | From | Change |
| --- | --- | --- |
| The inspector promised the neighbour's whole ledger, which a 1-hop island does not hold | Codex | The inspector shows the neighbour's relations to this review only |
| Canvas marks are not keyboard-operable | both | "Show on map" on every row; the inspector is a live region |
| A row mixing a connection and a mention breaks filter parity | Gemini | One relation type per row; the map draws one link per row |
| "Similar by facets" duplicated "More like this" | both | "More like this" moves into the card as its derived group |
| Hiding rows by class makes "Play these" play hidden tracks | Gemini | Rows carry the `hidden` attribute, which `listOf` honours |
| Cloned rows duplicate ids and `data-track` | Gemini | The inspector is built from the island and the row's text |
| A fixed frame inside `#main-content` stays under the navbar; Escape collides with the queue | Gemini | The frame moves under `<body>` at `z-[35]`, below the player; Escape yields to a handler that took it |
| Incoming-"related"-only neighbours leaked into the island with no row | Gemini | Islands hold only the neighbours their rows name |
| Bare stems collide with later node types; positional reasons are brittle; the mention locator was no position | Gemini, Codex | Nodes carry `type`, later ids are `<type>:<slug>`; reasons match by target; `track_link[n]` |
| `--changed-pages` misses the former target of a removed connection | Gemini | Neighbours in the graph now and at the merge base |
| Weak criteria: Play checked only by state, no draft `track_link` case, no budget | both | Criteria 2-7 rewritten; an island budget |
| Cut maximise (Gemini); drop the redundant provenance filter (Gemini) | Gemini | Not adopted: the owner's rules require a maximisable visual and both filters |

## Decision

### The interaction: a connection ledger with an annotated map

One Flowbite Pro card, "Connections", on every review with at least one neighbour, after the
references, replacing "Listen next, and why" and the "Neighbourhood" chart card. "More like
this" moves into the card as its derived group, unchanged in content (its cards, its Play
button, its anchor), so the same four tracks are never listed twice. The owner confirmed this on
2026-12-01, relayed by the orchestrating session: "More like this" stays the last group inside
the Connections card, which fits the owner's "one card" answer.

1. **The ledger** (the primary view, server-rendered, complete without JavaScript). Groups, each
   a Pro list group with a heading and a count, shown only when not empty:
   - **Both ways**: reviews that link here and are linked from here, each row with both authored
     reasons, attributed ("Here:" / "On its page:");
   - **This review points to**: outgoing curated connections, in authored order;
   - **Linked from**: incoming curated connections, ordered by the linking review's id;
   - **Mentioned in the text**: `track_link`s in prose that no connection already covers, in
     both directions;
   - **More like this** (derived): this review's four most alike (directed: the other review
     need not list this one), with the shared terms and the percentage of weighted terms shared,
     under the rule's text rendered from the contract's weights and limit.

   A row is one neighbour in one group and holds one relation type, so a neighbour that is both
   curated and mentioned, or curated and among the most alike, has a row in each group. Each row:
   the still, artist and track linking to the review, a direction badge, a provenance badge
   (Curated = explicit, Computed = derived), the reason or the shared terms, the track's own
   actions, "Show on map", and a `<details>` "How we know": the file and position that state it,
   or the rule. Each group has "Play these" (`data-play-all`), which plays the group's visible
   rows in the order shown (a filtered row carries the `hidden` attribute, which the player's
   `listOf` honours).

2. **The map** (secondary, on demand): a "Show map" disclosure button (`aria-expanded`) above the
   ledger, revealed by JavaScript; the ledger stays visible under the map. ECharts loads only when
   the map is first shown, never on scroll. The layout is deterministic: the
   review at the centre, its neighbours on rings by relation (curated inside, mentions, similar
   outside), ordered by id inside each ring; curated edges solid with arrows in their authored
   direction, mentions dotted, similar dashed. No physics. Selecting a mark (click, tap) selects
   that neighbour and emphasises its links. Canvas marks are not focusable: the keyboard path is
   each ledger row's "Show on map" button, which selects the same neighbour, and the inspector
   is a polite live region, so the selection is announced. **Selecting never plays**; play is
   only through the actions the inspector carries, which are the player's own attributes.

3. **The inspector** is a panel inside the card beside the map (below it on a phone), never a
   drawer or overlay. Its scope is the selected neighbour's relations **to this review** only (a
   1-hop island holds nothing more): for each of its rows, the relation, the direction, the
   reason read from the ledger row, the provenance, Play and Queue for that track, and "Open
   review". It is built from the island and the row's text, never by cloning rows (no duplicate
   ids or `data-track`).

4. **Filters**: relation types (curated, mentioned, similar) and provenance (explicit, derived),
   as Pro checkboxes; a row shows when its type and its class are both on. In v1 provenance is
   implied by type (explicit = curated or mentioned, derived = similar); the owner asked for both
   filters, and the provenance one gains a third class with inferred identities. They filter the
   ledger and the map together: the map draws one link per visible row (a "both ways" row is one
   link with an arrow at each end), so links drawn equal rows shown under every filter. An empty
   result says so. Without JavaScript there are no filters and the ledger shows everything.

5. **The frame**: "Maximise" moves the map and inspector to a full-viewport dialog under
   `<body>` at the visualiser's layer (`z-[35]`, as `#visualizer-full`): above the navbar and the
   sidebar, below the player's panel and bar, so the docked video stays uncovered. Focus moves to
   the restore button; Escape (unless another handler took it) or the button restores the card
   and returns focus to "Maximise"; leaving the page restores it too. Maximised, the map may be
   dragged and zoomed; inline it never captures the wheel.

6. **State in the URL**, `replaceState` only (Back keeps meaning the previous page): `c.v`
   (`list` or `map`), `c.e` (relation types shown), `c.p` (provenance shown), `c.s` (the selected
   neighbour), `c.max` (`1` when maximised). `router.js` `own()` ignores `c` and `c.*` as it
   ignores the player's and the visualiser's keys, so an in-page link never reloads the page.
   A value it does not know is ignored (the default applies); a selection its filters hide is
   cleared.

7. **Reduced motion**: with `prefers-reduced-motion: reduce` the map is drawn without animation.

### The data: sonic-graph/v1

`scripts/catalog.py` derives `data/derived/graph.json` (schema `sonic-graph/v1`, contract
`data/graph.schema.json`, validated when written, committed and refused when stale by
`--check`). It is build-only, read by the templates through `load_data` as
`data/derived/jsonld.json` is; the browser never fetches it.

- **Nodes**: recordings only, `{id, type: "recording", ref}` with `id = <stem>` (the review file
  name without `.md`, `[a-z0-9_-]` by contract and by the schema) and `ref` the review's source.
  Concept, term, family and yearbook nodes come with the surfaces that need them, with ids
  `<type>:<slug>`, which a stem (no colon) can never collide with.
- **Edges**: `connection` (explicit, directed as authored), `mention` (explicit, a prose
  `track_link` to a review that no connection of the same review names), `related` (derived,
  directed: the target is among the source's `related_limit` most alike). Id
  `<type>~<from>~<to>`: stems hold no `~`, and the gates below make the triple unique.
- **Provenance on every edge**, per class: explicit `{class, at}` with `at` a locator of the
  statement, not an identity (`content/a.md#extra.connections[2]`, `content/a.md#track_link[0]`); derived `{class, rule}` naming an entry of the top-level
  `rules` map, which holds the rule's parameters read from `x-sonic` (facet weights, limit). The
  explanation shown to a reader is rendered from `rules`, never typed.
- **Attributes**: `position` (1-based, authored order) and `reciprocal` on connections; `score`,
  `rank` and `shared` (the shared `facet:term` keys) on related.
- **Mentions**: a prose `track_link` from A to B is a `mention` edge unless A's own connections
  name B (then it is that connection); repeated links to one target are one edge.
- **Reasons**: `reasons[lang][edge id]`, the authored sentence in each language (Czech from the
  translation's `extra.connections`, matched by target, never by position).
- **Islands**: `islands[id]`, a projection for the review page, not a second contract for the
  relations: the ledger's rows in order, the edges they rest on, the neighbours they name
  (artist, track, playability), and the count per group. The page prints it once as
  `<script type="application/json">` for the map and renders the ledger from the same island.
  Reasons are not repeated in it: the inspector reads them from the ledger. Budget: 24 kB raw on
  the largest page (measured: p50 4.5 kB, max 16.3 kB raw, 2.3 kB gzip, on the most linked-to
  review), asserted by the unit test.

New gates, each proven by a negative test: a connection or a `track_link` to a draft review is
refused (it used to vanish); the same connection target twice in one review is refused; a
`track_link` to the review itself is refused.

### Delivery and size

The review page no longer fetches `catalog.json` for its graph. Nothing for the graph loads until
the reader opens the map; then only ECharts (212 kB gzip, already vendored and cached across
pages). The island is a few kilobytes of the page's HTML.

## Acceptance criteria

1. `python3 scripts/catalog.py --check` fails when `data/derived/graph.json` is stale or does not
   validate (a negative test with an edge without provenance); edge counts equal counts
   recomputed from the content in the unit test; two derivations are byte-identical.
2. Every review's island holds every curated connection that names it and every one it names,
   its mentions and its most alike, with the reason in each language (unit test over the real
   corpus); the built pages render exactly the island's rows (a browser check of a page with
   incoming, mutual, mention and similar rows in English and Czech, and one with JavaScript off).
3. A connection to a draft, a `track_link` to a draft, a duplicate connection target and a
   `track_link` to the review itself are each refused, each proven by a negative test.
4. The map is built from the island; on a review page no request for `catalog.json` is made at
   all, and ECharts is fetched only after the map is opened.
5. Map and ledger agree under every filter: links drawn per group equal visible rows per group,
   including a zero-match state that says so.
6. Selecting a mark or "Show on map" leaves `SonicPlayer.state()` (queue, index, playing) and
   `data-player-state` unchanged; the inspector's Play puts exactly that track first in the queue.
7. `c.v`, `c.e`, `c.p` and `c.s` round-trip through a reload, `c.max=1` opens maximised; an
   unknown value is ignored; an in-page anchor with `c.*` in the URL does not reload; Escape
   restores the maximised map and returns focus to "Maximise"; the playing video stays
   uncovered while maximised, on desktop and at 390 px.
8. With reduced motion, the map's option has `animation: false`.
9. Captions about the derived relation are rendered from the contract's weights and limit.
10. `scripts/verify.sh --changed-pages` adds the graph neighbours of a changed review, in the
    graph as it is and as it was at the merge base (a removed connection changes its former
    target's page too), proven by the skill case.
11. axe WCAG 2.2 AA, target size, console clean, Czech and English parity, and the coverage gate
    on every changed line.

## Alternatives rejected

- **A listening path** generated from the neighbourhood: authors wrote pairwise links; a sequence
  would claim an intent nobody wrote. A path the reader builds by selecting could come later.
- **A constellation that follows the music**, re-centring on the playing track and auto-queueing
  the "strongest" neighbour: connections have no weight, and the review the reader is on must not
  change under them.
- **A drawer or bottom-sheet inspector**: it covers the docked YouTube video.
- **The full typed contract at once** (concept, term, family, yearbook nodes; tagged, see_also,
  in_family, member_of edges): duplicates the catalogue before any surface needs it.
- **A client topology file and per-language reason files** for 2-hop expansion: no slice-1 surface
  reads them; they return with "Expand" and the constellation page.
- **A force layout or a physics toggle**: non-deterministic, and nothing to gain at 1 hop (at most
  37 nodes).

## Consequences

- `project.catalogue-derived` names `catalog.json` as what templates read; `graph.json` is a
  second declared projection, like `jsonld.json`. The rule's wording should name its projections
  (an open item for the owner).
- The ECharts option of the map lives in `static/js/charts.js` (the one chart layer, which
  `scripts/vendor.mjs --check` reads); `static/js/constellation.js` owns the card's behaviour.
- Open for later slices: "Expand" to 2 hops and a `/constellation/` page (a client topology
  projection then), concept and term constellations, yearbook membership with the resolver's
  `by`, inferred identities (artist, person, release) behind an owner decision, the maximise frame
  for every chart, and a `viz-ergonomics` rule.
