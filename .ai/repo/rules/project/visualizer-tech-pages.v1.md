---
id: project.visualizer-tech-pages
version: 1
kind: rule
title: Every visualizer has a bilingual technical guide and consent-based music input
description: Every registered visualizer has a linked English and Czech guide with a live preview, explanatory signal graph, algorithm flowchart, explanation, interactive controls, mode-specific pseudocode, and YouTube audio input routed through the player and explicit browser capture consent.
statement: Keep the registry, `data/visualizer-tech.json`, both language pages, the directory landing and navigation in lockstep; use `SonicPlayer` plus the explicit `SonicVisualizer.listen` browser permission flow for YouTube audio, never direct cross-origin reads; preserve reduced motion and the shared flash governor; prove the contract with `test/test_visualizer_docs.py`, `test/e2e/smoke.cjs`, `scripts/i18n.py --check` and `scripts/check-built.py`.
status: active
class: blocking
depends_on: [project.ui-localised@1, project.navigation-integrity@1]
tags: [visualizer, audio, pages, accessibility, localization]
x-majordomus:
  tests: [test/test_visualizer_docs.py, test/e2e/smoke.cjs, scripts/i18n.py, scripts/check-built.py]
---

# Rationale

The owner asked that every existing visualization have a technical page, and that any YouTube
video can drive the shared visualizer. Without a registry-to-page contract, a new mode could ship
without implementation guidance or a Czech counterpart. A YouTube iframe is cross-origin, so a
page cannot read its audio directly; the user must explicitly grant browser capture.

# Required behaviour

- Each id in `data/visualizer.json` has exactly one `data/visualizer-tech.json` record and an
  English `.md` plus Czech `.cs.md` page under `content/visualizations/`.
- Each page renders a real preview, full-screen control, YouTube URL form, explicit audio-source
  choice, status feedback, signal graph, flowchart, engine/fallback, live feature readings,
  mode-specific pseudocode and links to the directory and peer guides.
- The directory landing is linked from the bilingual site navigation and links every guide. Each
  guide links back to the directory.
- YouTube watch, youtu.be, embed, shorts, live and music.youtube.com URLs resolve to an 11-character
  video id. Playback is sent to `SonicPlayer.playNow`; input is requested only from the submit action
  through `SonicVisualizer.listen`. CORS is never bypassed, no capture starts silently, and errors
  are announced.
- Browser capture code does not replace the shared analyser. Audio-driven brightness and transient
  motion obey the existing flash governor; reduced-motion and frame-time behavior remain in force.

# Failure behaviour

The visualizer documentation contract test fails if a registered mode lacks either page or a
complete data record. The browser smoke fails if the landing, a mode page, the YouTube URL action or
navigation does not work in English and Czech. The existing i18n and built-site checks fail on
missing labels or unreachable pages.

# Verification

```sh
python3 -m unittest discover -s test -p 'test_visualizer_docs.py'
python3 scripts/i18n.py --check
python3 scripts/check-built.py
SMOKE_ONLY='viz tech' node test/e2e/smoke.cjs --artifact public --as http://127.0.0.1:1111/
```
