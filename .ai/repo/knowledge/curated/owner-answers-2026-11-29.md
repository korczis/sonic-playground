---
schema: knowledge/v1
id: owner-answers-2026-11-29
kind: knowledge
class: fact
title: "The owner's orders of 2026-11-29: 25 club and demoscene visualisations for a projector, a bare projector output, views for every facet list, the welcome and author pages rebuilt"
description: "Before adding or tuning a visualiser mode, building the projector output, changing a facet list page (genre, sentiment, mood, concept, instrument), or the welcome and author pages."
status: verified
epistemics: observed
date: 2026-11-29
tags:
  - decisions
  - visualiser
  - ui
provenance:
  origin: authored
---

# The owner's orders of 2026-11-29

Given in Claude Code session `843f6752-c3de-4083-aaaa-b1d71eb26060` on 2026-11-29 (06:30-06:55
UTC), as messages and through one question dialog. Messages quoted as given (Czech, unaccented).

## The orders (messages)

- "Nastuduj si jake visualiace pouzivali nejvetsi nejlepsi rave parties live concerts electro
  music; chci dostat dalsich 25 visualizaci, maximalne vylazenych, aby se to dalo promitat v klubu
  na projektoru; proste jiz hluzbis demoscena like visualizace" (study which visuals the biggest
  and best rave parties, live concerts and electronic music shows used; I want 25 more
  visualisations, tuned to the maximum, so that they can be projected in a club; demoscene-like).
- "a aby se dala visualizace pustit uplne fullscreen - bez ovladacich prvku, ramecku, cehokoliv"
  (and the visualisation can run entirely fullscreen, without controls, frames, anything).
- "tohle by melo mit prepinac zobrazeni - to co ma ted, list, dlazdice, tabulka, nahledy,
  sorting, filtering, ordering, flowbite pro ui/ux extra mile -
  https://korczis.github.io/sonic-playground/cs/genre/" (this should have a view switch: what it
  has now, list, tiles, table, previews; sorting, filtering, ordering; Flowbite Pro UI/UX, the
  extra mile).
- "https://korczis.github.io/sonic-playground/cs/author/ https://korczis.github.io/sonic-playground/cs/welcome/
  ma rozbity layout (container), obsolete content a neni linked se zbytkem" (have a broken layout
  (the container), obsolete content, and are not linked with the rest).

## The question dialog (questions and answers verbatim)

1. Q: "Bare projector fullscreen vs YouTube: a project rule (player-and-background-playback, from
   YouTube's API terms) says a playing YouTube video must stay visible. A bare fullscreen with
   nothing on screen would hide it. How should projector mode work?"
   A: "Second screen + line-in (Recommended)": 'Project' opens a bare output window, fullscreen on
   the projector (Window Management API); the laptop keeps the controls and the visible video, and
   the analysis is streamed to the projector. On one screen, bare mode follows an audio input
   (mixer line-in, mic or loopback) and pauses YouTube.
2. Q: "Strobe and flashes: every mode keeps WCAG 2.3.1, at most 3 flashes a second. Clubs often
   strobe harder. What should projector mode allow?"
   A: "Keep WCAG always (Recommended)": the same flash governor everywhere; the punch reads through
   motion, scale and colour instead of light.
3. Q: "Views for the facet pages (e.g. /cs/genre/): current grouped view, list, tiles, table,
   previews, plus sorting, filtering and ordering, state in the URL. Which pages get them?"
   A: "All facet lists (Recommended)": one generic component for every taxonomy list; grouping by
   family where a facet has families.
4. Q: "Delivery order for both features: the facet-page views and the 25 club/demoscene modes with
   projector mode."
   A: "Views + projector first, then waves (Recommended)": the views and the bare projector mode
   with 5 modes first, then 4 waves of 5 modes, each tested at 60/44/15/4 fps and deployed;
   parallel agents.

## What follows

- The playing YouTube video is never hidden (rule of player-and-background-playback stands): the
  projector output is a second window holding only the picture; single-screen bare output takes
  an audio input and pauses the player.
- The flash governor of static/js/viz-map.js binds every new mode, in every output.
- Codex was consulted on the design (2026-11-29): new modes live in a few lazily loaded family
  files with an explicit registration contract, projector rules (black stays black, minimum line
  width in output pixels, dithered gradients, steady pacing, 1080p and 4K), broad scan bands
  instead of fine copper bars, and Playwright checks at 1920x1080 and 3840x2160.

## /orchestrate (07:15 UTC)

- Order: "/orchestrate pouzij nase nejlepsi agents and peers in parallel and ..." (use our best
  agents and peers in parallel), with the same orders as above.
- Q: "Orchestration plan for: 25 club/demoscene visualiser modes + bare projector output,
  facet-list views on /genre/ etc., /welcome/ and /author/ rebuilt. 7 implementation agents are
  already running and the projector is committed. The plan adds: a deep-research agent (best
  rave/festival/concert visuals and projector practice, fed to the family agents), Codex and the
  other sonic-playground sessions as peers, then independent reviewers (ui-reviewer, diff-only
  reviews, Codex) per branch, and wave deploys with deploy-verifier. How should I proceed?"
  A: "Proceed (Recommended)".

## /orchestrate again, with /evolve at the end (07:40 UTC)

- Order: "nakonci nezapomen na /evolve vse co mozne vcetne generickeho majordomus, zlepseni na
  zaklade problemu ktere jsme zde facing, tak aby to bylo reseno obecne do budoucna" (at the end,
  don't forget /evolve on everything possible, including generic Majordomus: improvements based
  on the problems we are facing here, so that they are solved generally for the future).
- What follows: the orchestration ends with an /evolve phase fed by the problems logged during
  this work, each fixed at its most general level (Majordomus, the fleet skills, this repository),
  proposed through each repository's own workflow.

## Hidden controls, data-driven parameters, a show model (10:40 UTC)

- Order: "pridej hidden navigaci / parametrizaci kazdeho screen, documented, but not visible in
  ui by default (pokud explicitne nezapnu nejakou klavesou hiden visual controlls), vse data
  driven, parametrized, documented, in code, in markdowns, data diven, ifnerded, dried,
  predchystane na flow chaining, blending, pokrocilejsi dramaturgii, workflow managemente, ale
  deploy asap" (add hidden navigation / parametrisation of every screen, documented, not visible
  in the UI by default unless explicitly switched on with a key; everything data-driven,
  parametrised, documented in code and in Markdown, inferred, DRY, prepared for chaining,
  blending, more advanced dramaturgy and workflow management; but deploy as soon as possible).
- Read as: every visualiser screen (each mode, the projector output). A hidden control layer
  toggled by a key shows and edits every parameter and the analysis; parameters, keys and URL
  keys are declared as data and documented in a Markdown page generated from that data; a show
  model (sets of cues: mode, parameters, length in bars or until a section, transition) is
  defined, with chaining working and blending/dramaturgy prepared by interfaces. Wave 1 deploys
  first with what is ready; this lands in the next wave.

## Blends with the original video (decided in a question dialog)

- Order: "blendy vcetne s puvodnimi videom, prechody, flow ... easy to use, friendly to hack;
  vse .ai/ + markdown + pages documented, derived, inferred, dynamic, extensible; + podpora
  overlays alpha blended scifi like panels pro bpm, ruzne analyzy, tajne zapinatelne/vypinatelne
  pres klavesove zkratky; nezapomen na /evolve, jak sebe tak genericky ~/dev/prismatic-majordomus".
- Q: "Blending the visualisation with the ORIGINAL VIDEO: the page cannot read the YouTube
  player's pixels (cross-origin), and YouTube's API terms forbid covering or obscuring its player
  (the repo's rule 'the playing video is never hidden'; you deferred this on 2026-11-22). Which way
  should video blending go?"
  A: "Both": own video sources blended in WebGL (local clips, a camera, a capture the reader
  shares), plus an opt-in alpha overlay of the picture over the playing YouTube player, off by
  default.
- What follows: this is the owner's explicit decision against YouTube's API terms for the opt-in
  overlay only. The default stays as before (the playing video is never covered); the overlay is
  off by default, switched on only by the reader (a key or a control, remembered), never turned
  on by a shared link alone, and labelled; player-and-background-playback records the exception.

## Push to main (16:45 UTC)

- Order: "/orchestrate dotahuj deploy, integruj na master, co tam neni jako by nebylo" (push the
  deploy through, integrate into master; what is not there is as if it did not exist).
- What follows: integration and deployment take priority over further polish; each finished,
  reviewed branch goes to main in the next wave as soon as the full gate passes.
