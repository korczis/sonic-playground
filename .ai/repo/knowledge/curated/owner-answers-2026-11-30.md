---
schema: knowledge/v1
id: owner-answers-2026-11-30
kind: knowledge
class: fact
title: "The owner's orders of 2026-11-30: the Product Evolution prompt pack, YouTube's minimum player size, the first slice"
description: "Before changing the landing page, the player's size, or starting a Product Evolution unit (Listen, Explore, Learn, Visualize)."
status: verified
epistemics: observed
date: 2026-11-30
tags:
  - decisions
  - product
  - player
provenance:
  origin: authored
---

# The owner's orders of 2026-11-30

Given in Claude Code session `843f6752-c3de-4083-aaaa-b1d71eb26060`.

## The Product Evolution prompt pack

The owner pasted "Sonic Playground × Gramec: Product Evolution Prompt Pack" (a master prompt,
units 01-12 and an orchestrator): evolve the site around four perspectives (Listen, Explore,
Learn, Visualize) over one catalogue, player, state model, router and design system; learn
Gramec's product discipline without cloning it; provider honesty through a typed capability
model; discovery before implementation; completion only with evidence. Closing line: "nezačínej
Rustem, WASM ani integrací tří projektů. Začni tím, že návštěvník přijde na Sonic Playground a
během několika sekund se zamiluje do nějaké skladby." The owner's global rules override the pack
where they differ (ECharts/D3, never Cytoscape; Flowbite Pro; every changed line tested).
Unit 01's audit (evidence-marked) informed the questions below.

## The question dialog (questions and answers verbatim)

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
