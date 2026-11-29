---
schema: knowledge/v1
id: demoscene-derived-visualizer-implementation
kind: knowledge
class: lesson
title: "Implementation handoff for music-driven demoscene-derived visualizers"
description: "Provider-neutral implementation instructions for adding original audio-reactive modes, YouTube capture, and per-mode technical guides to Sonic Playground."
status: verified
epistemics: observed
date: 2026-11-29
tags:
  - visualizer
  - implementation
  - audio
provenance:
  origin: authored
---

# Implementation handoff: music-driven visualizers

## Read first

- [`visualizer-music-grammar.md`](visualizer-music-grammar.md): measured audio feature contract, beat/key behavior, browser capture limits, frame-rate handling and flash safety.
- [`demoscene-winners-2017-2026.md`](demoscene-winners-2017-2026.md): 87 sourced podium entries and original adaptation ideas. Source-documented techniques are separate from the new proposals.
- `data/visualizer.json`: canonical mode registry, engines, fallbacks and user controls.
- `data/visualizer-tech.json`: technical page data, per-mode signal mapping, pseudocode and flow nodes.
- `static/js/visualizer.js`: `SonicVisualizer` public interface; `static/js/viz-audio.js`: `SonicAudio`.

## Rules for an AI implementation worker

1. Keep the source demo and the new mode distinct. Cite the source and label facts as confirmed, observed, inferred or unavailable. Never infer implementation from a production title. Never copy its assets or present a new mapping as reverse engineering.
2. Start from a measurable visual idea: identify the visual output, the SonicAudio features that affect it, their time constants, bounds, controls and reduced-motion behavior. Use band envelopes for continuous motion; use kick/snare/flux only for bounded short accents; use phrase or section changes for larger transitions.
3. Reuse `SonicAudio` and the visualizer's established `SonicVisualizer` API. Keep per-frame work deterministic and frame-time-based. Do not create a second audio analyzer or add synchronous GPU readbacks.
4. Integrate new mode code through the existing mode registry and the correct renderer/fallback. Add a dedicated page under `content/visualizations/<mode>.md` and `.cs.md`; add complete data to `data/visualizer-tech.json`: explanation, continuous mappings, transient mappings, structure mapping, renderer, controls, pseudocode and flow. Update the central technical template only when the shared page contract changes.
5. Document UI behavior, accessible names/status, keyboard use and reduced motion. Every interactive control should have a visible label and state announcement. Keep the page usable on a narrow screen.
6. Add a WASM kernel only after profiling shows a CPU-bound computation that benefits from it. WASM does not grant access to cross-origin iframe audio and does not replace the browser's consent flow.

## YouTube audio path

Accept watch, youtu.be, embed, shorts, live and music.youtube.com URL shapes and extract only the 11-character video ID. Queue it with `SonicPlayer.playNow({youtube: id, track: 'YouTube video'})`. Then request audio through `SonicVisualizer.listen('tab' | 'system' | 'mic' | 'device')` directly from a user action. The browser permission picker is mandatory. A cross-origin YouTube iframe cannot be sampled directly. If tab audio capture is unavailable, offer system audio or a chosen input device; do not silently switch to a microphone. Handle cancellation, unsupported capture and a stream without an audio track in the page status.

## Per-frame algorithm contract

```text
snapshot = SonicAudio.analyse(audioTime)
bands = smooth(snapshot.bass, snapshot.mid, snapshot.high, elapsedTime)
events = boundedImpulses(snapshot.kick, snapshot.snare, snapshot.flux)
structure = { beatPhase, key, keyStrength, section }
controls = modeMap(bands, events, structure, userParameters)
controls = flashGovernor(controls)
renderer.draw(controls, elapsedTime)
```

Brightness follows slow energy, not impulses. Respect the shared flash governor and `prefers-reduced-motion`. Keep updates stable at low frame rates: use real elapsed time, cap large integration steps, and avoid frame-count-based decay.

## Technical page contract

Every mode page contains a real embedded preview, full-screen launch, YouTube URL and explicit audio-source consent workflow, signal graph, flowchart, live feature meters, explanation, engine/fallback, interactive source/mode controls, user parameters, pseudocode and a list of all guide pages. The English and Czech routes must both work after client-side navigation because the router swaps main content without rerunning page scripts; register a `Sonic.module` and load it globally from the shared base template.

## Reusable prompt for Claude or another coding agent

> Read the two curated demoscene/visualizer notes and resolve the effective Majordomus context for every file you will edit. Inspect the existing mode, audio feature map and renderer before changing code. Treat each researched production as evidence, not a blueprint: cite what is confirmed, mark observation/inference/unknown, and implement a clearly original audio mapping. Use SonicAudio/SonicVisualizer, preserve capture consent, CORS limits, flash safety, frame-time behavior, reduced motion and renderer fallbacks. Update the mode registry and both language technical pages with graph, flowchart, explanation, interactive controls and mode-specific pseudocode. Profile before proposing WASM. Run the repository's required use-case impact/coverage and verification workflow, then record exact files, sources, evidence gaps and remaining work in a Majordomus handover.
