---
schema: knowledge/v1
id: visualizer-controls-and-show
kind: knowledge
class: lesson
title: "The visualiser's hidden controls, key table, overlays and show model: where each concept lives and the choices behind them"
description: "Before adding a key, a parameter, an overlay, a set, a transition or a blend source to the visualiser, or changing its HUD or projector following."
status: verified
epistemics: observed
date: 2026-11-29
tags:
  - visualiser
  - keyboard
  - data-contracts
provenance:
  origin: authored
---

# The visualiser's hidden controls, key table, overlays and show model

The owner's order of 2026-11-29 (owner-answers-2026-11-29.md, last sections): hidden navigation
and parametrisation of every screen, documented, data-driven, prepared for chaining, blending
and dramaturgy; then audience overlays toggled by secret keys. The reference is generated:
docs/visualizer.md and the site page /visualizer/ (scripts/viz-docs.py, templates/
visualizer-docs.html). This note keeps what the reference does not say: why it is built so.

## One place per concept

- Keys: data/visualizer.json "keys", a dict keyed by action id so another branch appends an
  entry without touching the others; the overlays' keys are derived from "overlays". The only
  dispatch is visualizer.js's keydown handler; a component outside it registers its action with
  SonicVisualizer.action(name, fn) (the projector's P). A key literal anywhere else is a defect.
- Digits are physical keys ('#Digit1', KeyboardEvent.code): on the owner's Czech layout the
  number row types ě š č ř without Shift, so e.key never reads '1'. Letters stay e.key, so they
  follow the label on the keycap (QWERTZ swaps Y and Z).
- Bindings match Shift exactly: plain 'p' is the projector, Shift+P stays the player's previous
  track; Ctrl, Alt and Meta are never taken (the browser's and the OS's).
- Parameters: a mode's own parameter is an object among its "params" and joins the vocabulary
  under its name at load (visualizer.js, viz-docs.py registry()), so the sliders, URL keys,
  saved values and defaults need no second path. A WebGL mode reads it as u<Name> (viz-gl.js
  bindings(); the uniform objects are made before the mode builds, because material() copies
  ctx.U's objects by reference).
- Words: every name and description is an interface key derived from the data
  (scripts/i18n.py DYNAMIC); keys composed in browser code go through a composed(prefix, id) helper,
  because the i18n scanner reads only literal t('...') calls.

## Choices that are easy to undo by accident

- The HUD's visibility is remembered twice: `hud` for the operator's window and `hudOut` for a
  projector's output window. They share the origin's localStorage, and one flag put the
  operator's HUD on the projector.
- The output window plays a cue's transition itself, from the set's own data (viz-projector.js
  apply), and ignores the controller's mode while a transition runs: the controller's state
  message at a cue's start still names the mode it is leaving.
- Overlays only darken what is under them (a translucent black plate), draw no stroke under two
  CSS pixels (a projector loses hairlines) and scale every beat-locked brightness by the flash
  governor's gain (WCAG 2.3.1). A set never plays under reduced motion.
- A crossfade composites two pictures in the browser (stacked layers, opacity): a picture's
  incoming layer waits until it has drawn a frame, or 1.5 s, so an engine still loading never
  fades in black. The GPU compositor (renderTo + a composite pass) is the documented next step;
  feature/viz-video joins as a blend source kind (SonicVisualizer.blendSource).

## Tera 2 (Zola 0.23), confirmed while building the docs page

- `is starting_with(pat="…")` takes a named argument; a bare string is a parse error.
- There is no `concat` filter; accumulate a string with `{% set_global x = x ~ k %}`.
- `{% if p is string %}` / `is not string` tell a mode's parameter name from its object.
