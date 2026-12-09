---
schema: knowledge/v1
id: owner-answers-2026-12-09
kind: knowledge
class: fact
title: "The owner's answers of 2026-12-09: the hero's 'deepest dive' card removed, the docked video a Flowbite card"
description: "Before changing the landing hero's cards, the docked video's frame, its caption or its place above the player bar."
status: verified
epistemics: observed
date: 2026-12-09
tags:
  - decisions
  - landing
  - player
provenance:
  origin: authored
---

# The owner's answers of 2026-12-09

Given in Claude Code session `89c8b139-6033-452e-910b-258348ba2f79` on 2026-12-09 at about
17:30Z. The owner wrote first, with screenshots of production:

- "Nejhlubší ponor / Louisahhh – Like A Vice / 2113 slov o jedné písničce visi kdesi v prostoru,
  je hardcoded jiz po roky" (the deepest dive card hangs somewhere in space; it has been
  hard-coded for years).
- "Toto je zas nalepenny na okraj, neni to komponenta konsistent se zbytkem pages" (this one, the
  docked YouTube video, is glued to the edge; it is not a component consistent with the rest of
  the pages).

The card was derived, not hard-coded: the longest review with a video, which had been Louisahhh's
(2113 words, 2024-11-15) since it was written, so it never changed. It was absolutely placed over
the tilted mosaic ([[owner-answers-2026-11-12]] had asked for "a floating card for the longest
review").

## Question dialog

- Question: "\"Nejhlubší ponor\" se počítá při každém buildu jako nejdelší recenze s videem;
  Louisahhh (2113 slov, 2024-11-15) prostě pořád vede, proto to vypadá napevno. Podle čeho má
  karta vybírat?" Options: the longest of the last 30 days (recommended), a daily rotation of
  the five longest, the longest overall.
- Answer (typed): "dej celej ponor do prdele" (remove the whole deepest-dive card).
- Question: "Video okno vpravo dole je holý YouTube iframe přilepený k okraji. Jakou má mít
  podobu?" Options: a Flowbite card (recommended), part of the player bar, a side column.
- Answer: "Flowbite karta (Recommended)".
- Then: "nejak to vymysli, msui to byt sleak, porad se s peers, necham to na vas, nechci
  micromanagement" (work it out, it has to be sleek, consult the peers, it is up to you, no
  micromanagement).

## What followed

- The hero has no card over its mosaic: the card, its derivation in `templates/index.html` and
  the strings `home.deepest*` are gone; test/e2e/smoke.cjs checks that the served hero lays no
  absolutely placed track over the mosaic.
- The docked video is a card like the queue panel beside it (`templates/partials/player.html`:
  `rounded-lg`, border, `shadow-xl`, white or gray-800, 0.375rem of padding), 1rem from the
  screen's edge and 0.5rem above the bar; from 640 px wide and 27rem tall a caption under the
  video shows an equaliser (still unless playing or under reduced motion), the title linked
  like the bar's, the artist and the video's size toggle (moved there from the bar). A phone, a
  short landscape screen and cinema show the video alone. Its size and the room the page keeps
  for it are in [[player-and-background-playback]].
- Peer consultation: Codex reviewed the diff and found that with the queue open at 640 to 653 px
  the card's padding would have pushed the video under 200 px; the card's minimum width now adds
  its chrome. Its advice to match the other cards' radius and shadow was taken. A caption on a
  phone was declined: the bar right under the video names the track, and the phone's height is
  the queue's.
