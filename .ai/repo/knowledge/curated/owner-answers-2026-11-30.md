---
schema: knowledge/v1
id: owner-answers-2026-11-30
kind: knowledge
class: fact
title: "The owner's answer of 2026-11-30: withhold the visualiser modes over WCAG 2.3.1 at once, fix them after"
description: "Before changing data/visualizer.json safety, re-enabling a withheld visualiser mode, raising react's cap, or adding a mode: what may be offered and the proof a mode needs to return."
status: verified
epistemics: observed
date: 2026-11-30
tags:
  - decisions
  - visualizer
  - accessibility
provenance:
  origin: authored
---

# The owner's answer of 2026-11-30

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
