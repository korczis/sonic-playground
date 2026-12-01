---
schema: knowledge/v1
id: owner-answers-2026-11-30
kind: knowledge
class: fact
title: "The owner's orders of 2026-11-30: the visualiser modes over WCAG 2.3.1 withheld at once; the Product Evolution pack, YouTube's minimum player size, the first slice"
description: "Before changing data/visualizer.json safety, re-enabling a withheld visualiser mode, raising react's cap or adding a mode; before changing the landing page or the player's size, or starting a Product Evolution unit (Listen, Explore, Learn, Visualize)."
status: verified
epistemics: observed
date: 2026-11-30
tags:
  - decisions
  - visualizer
  - accessibility
  - product
  - player
provenance:
  origin: authored
---

# The owner's orders of 2026-11-30

Two question dialogs of the same day, in two sessions, each recorded verbatim below.

## Withhold the visualiser modes over WCAG 2.3.1 at once, fix them after

Given in Claude Code session `cfef4139-22f2-4467-b830-50f71bcc95c9` on 2026-11-30, about 19:40
CET, through a question dialog.

The measurement before it: the round 2 pass 2 integration (branch fix/visualizer-r2p3) measured
main e6532cc9 (then in production) with `SMOKE_FLASH_ALL=1`, uncapped, every mode at 60 fps, at
WCAG 2.3.1's swing of 0.1 luminance. At the default setting with music (124 bpm, react 1,
density 1) seven modes exceeded three flashes in a second (concurrent / field): hyperloop 8/2.5,
flux 6.5/2.5, choir 5.5/2, ripple 4.5/3, tower 2/4, pocket 1/3.5, chrome 3.5/1.5. At 175 bpm,
react 3, density 2, thirteen modes exceeded it.

- Question: "Vizualizér na produkci při výchozím nastavení s hudbou překračuje limit WCAG pro
  fotosenzitivitu (nejvýš 3 záblesky za sekundu) v 7 módech: hyperloop 8, flux 6,5, choir 5,5,
  ripple 4,5, tower 4, pocket 3,5 a chrome 3,5. Opravu všech módů už agent hledá až u zdroje
  záblesků, ale bude to trvat. Co mám dělat do té doby?"
- Options offered: "Hned zablokovat, pak opravit (Recommended)", "Hotfix: governor z r2p3",
  "Počkat na plnou opravu".
- Answer: "Hned zablokovat, pak opravit (Recommended)": a hotfix on main as the first push. The
  seven modes are withheld from the menu and the random picks, and react is capped at 1, until the
  fix proves each mode at or below three flashes a second at every setting.

What followed: branch fix/viz-flash-safety. data/visualizer.json `safety` (withheld modes, each
mapped to a safe p5 mode, and `react_max`), applied by static/js/visualizer.js and the settings
template; test_visualizer.py and the smoke part 'viz safety' prove a reader gets neither. A
withheld mode returns only through fix/visualizer-r2p3, measured at every setting.

A second measurement under the same order (main c09ca903, the safety on, the worst setting a reader
could still set: 175 bpm, react 1, density 2) found prism 5, fold 3.5 and swarm 3.5 (field) over
the limit, every offered mode at or below 3 at density 1. Following the answer above ("Hned
zablokovat, pak opravit"), branch fix/viz-flash-safety-2 withholds prism and fold and caps density
at 1; swarm is a background mode, which the cap keeps safe where withholding cannot.

## The Product Evolution pack, YouTube's minimum player size, the first slice

Given in Claude Code session `843f6752-c3de-4083-aaaa-b1d71eb26060`.

### The Product Evolution prompt pack

The owner pasted "Sonic Playground × Gramec: Product Evolution Prompt Pack" (a master prompt,
units 01-12 and an orchestrator): evolve the site around four perspectives (Listen, Explore,
Learn, Visualize) over one catalogue, player, state model, router and design system; learn
Gramec's product discipline without cloning it; provider honesty through a typed capability
model; discovery before implementation; completion only with evidence. Closing line: "nezačínej
Rustem, WASM ani integrací tří projektů. Začni tím, že návštěvník přijde na Sonic Playground a
během několika sekund se zamiluje do nějaké skladby." The owner's global rules override the pack
where they differ (ECharts/D3, never Cytoscape; Flowbite Pro; every changed line tested).
Unit 01's audit (evidence-marked) informed the questions below.

### The question dialog (questions and answers verbatim)

1. Q: "YouTube's Required Minimum Functionality requires embedded players to be at least
   200×200 px. The evolution audit measured Sonic Playground's default video panel at 224×126 px
   on desktop and phone (only the 'large' size, 356×200, complies). How should the default player
   size change?"
   A: "Comply by default (Recommended)": the default video panel becomes ≥200 px tall (356×200 at
   16:9) on desktop; on a phone the same minimum, laid out so it never covers content; the 'small'
   size is removed or never goes below 200×200.
2. Q: "The audit recommends the first Product Evolution slice 'First listen': fix the bar's
   play/pause icon (done, in wave 1), one track with its still, title, one-sentence description
   and its own Play button in the first screen on desktop and phone (chosen by a declared rule in
   scripts/catalog.py), and a tap before the player loads still plays. Start it now in parallel
   with the wave-1 deploy?"
   A: "Start now (Recommended)".
