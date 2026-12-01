---
schema: adr/v1
id: adr-0009
kind: adr
title: The visualiser analyses a tab's audio only when the reader picks it, never by default, and keeps nothing of it
status: accepted
date: 2026-11-30
tags:
  - visualizer
  - youtube
  - providers
  - privacy
related:
  - file:static/js/viz-audio.js
  - file:static/js/visualizer.js
  - file:templates/partials/visualizer.html
  - file:data/i18n/en.toml
  - file:data/i18n/cs.toml
  - test:test/e2e/smoke.cjs
provenance:
  origin: authored
  derived_from:
    - session:843f6752-c3de-4083-aaaa-b1d71eb26060
    - file:.ai/repo/knowledge/curated/owner-answers-2026-11-30-providers.md
    - file:.ai/repo/knowledge/curated/owner-answers-2026-11-23.md
    - file:.ai/repo/knowledge/curated/visualizer-music-grammar.md
---

# 9. The visualiser analyses a tab's audio only when the reader picks it, never by default, and keeps nothing of it

## Context

The visualiser follows the music it hears. The music plays in a cross-origin YouTube iframe whose
audio no page can read, so the browser has to hand a signal over with the reader's consent
(`static/js/viz-audio.js`): this tab's audio or the whole screen's (`getDisplayMedia`), an input
device such as a loopback (`getUserMedia` with its id), or the microphone. On 2026-11-23 the owner
asked for no microphone, and the tab became the default of "Follow the music" on a Chromium
computer (knowledge `owner-answers-2026-11-23`); on 2026-11-29 the projector's single-screen
output was given a line-in instead.

YouTube's API Services Developer Policies, III.I.7, say a client "must not ... separate, isolate,
or modify the audio or video components" of YouTube content. Google does not say whether a
browser's tab capture, which hands the page the tab's mixed output after the reader agrees in the
browser's own dialog, falls under it. The provider discovery of 2026-11-30 asked for the reading
to be written down.

## Decision

Tab capture stays, as an opt-in that meets four requirements (the owner, 2026-11-30, knowledge
`owner-answers-2026-11-30-providers`, Q3: "dodrz pozadvky"). The reading behind it: the page never
takes audio from the YouTube player or from any YouTube API. The browser hands it the tab's mixed
output, on the reader's own choice; the page computes features from it (levels, onsets, tempo,
key) and keeps no sound. The player stays visible and untouched. The owner accepts the residual
risk that Google reads III.I.7 otherwise.

1. **Only on an explicit gesture.** `getDisplayMedia` is called only from a click on the "Analyse
   this tab's audio" or "Analyse the whole computer's audio" chips in the visualiser's settings
   (`static/js/visualizer.js`, `wire`). No link (`?viz=...`, any `viz.*` key), no remembered
   preference and no resumed state asks for it: `SonicAudio.resume` starts only a remembered
   loopback device, and picking the tab clears the remembered device.
2. **Said as analysis.** The chip reads "Analyse this tab's audio" and the status "Analysing this
   tab's audio: the picture follows the music. Nothing is recorded or kept." (Czech: "Analyzovat
   zvuk této karty", "Analyzuje zvuk této karty ... Nic se nenahrává ani neukládá."). The whole
   screen's source is said the same way.
3. **Nothing recorded, stored or redistributed.** The shared picture is stopped as it arrives; the
   sound goes only into analysers and is never played back, recorded (no `MediaRecorder`), stored
   or sent. Only the analysis features leave `viz-audio.js`, never the sound: the pictures, and any
   other window of the same reader that draws them (a projector output), receive features only.
4. **The line-in or the microphone by default.** Wherever a source is chosen for the reader
   ("Follow the music"), it is a loopback input the browser already lists (the line-in: what the
   computer plays), else the microphone (`SonicAudio.bestSource`); never the tab or the screen.

Each requirement is proven in a real browser by the smoke part `viz tab capture`
(`test/e2e/smoke.cjs`, run alone with `SMOKE_ONLY='^viz tab capture$'`).

## Alternatives rejected

- **No tab capture at all** (the microphone and loopback devices only): a reader without a
  loopback device would have only the room's sound, against the owner's order of 2026-11-23.
- **The tab as the default** (the state from 2026-11-23 to 2026-11-30): a capture the reader did
  not name, and a label that said "listening" rather than analysis.
- **Taking the audio from the player or a stream URL**: it separates YouTube's audio, which
  III.I.7 forbids, and breaks the terms that keep the player visible.

## Consequences

- "Follow the music" on a Chromium computer now asks for the microphone, or takes a listed
  loopback, instead of opening the tab-sharing dialog. A reader who wants the tab's exact signal
  picks it by name in the settings.
- A change that starts a capture without a click on its own chip, makes the tab or the screen a
  default, keeps or sends any audio, or relabels the source as anything but analysis is refused
  by the smoke part above and is a new decision for the owner.
- The owner's answer of 2026-11-23 ("the tab, the default on a Chromium computer") is superseded
  on this point.
