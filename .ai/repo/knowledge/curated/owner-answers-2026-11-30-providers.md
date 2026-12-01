---
schema: knowledge/v1
id: owner-answers-2026-11-30-providers
kind: knowledge
class: fact
title: "The owner's answers of 2026-11-30 on providers: the Spotify crawl and the YouTube page reading are accepted risks, tab capture is an opt-in that meets four requirements"
description: "Before changing scripts/spotify-web-crawl.js, scripts/youtube.py, the visualiser's audio sources (static/js/viz-audio.js, the 'Follow the music' default), or any rule, ADR or note that judges them against a provider's terms."
status: verified
epistemics: observed
date: 2026-11-30
tags:
  - decisions
  - providers
  - spotify
  - youtube
  - visualizer
provenance:
  origin: authored
---

# The owner's answers of 2026-11-30 on providers

Given in Claude Code session `843f6752-c3de-4083-aaaa-b1d71eb26060` on 2026-11-30, through
question dialogs, each followed by a message; recorded in this repository at about 21:00 UTC the
same evening. They answer the decisions that the read-only provider discovery (Product Evolution
pack, units 07, 08 and 10, section 10.4) left to the owner. The questions, the options picked and
the follow-ups are quoted as given (Czech). The effective decision under each one is how the
follow-up was read, and the repository now acts on it.

## Q1. The Spotify web-player crawl

- Question: "Spotify: scripts/spotify-web-crawl.js čte tvůj přihlášený web player (knihovna,
  playlisty, top listy) a veřejné data/spotify/ (6 598 záznamů) z toho publikuje metadata.
  Spotify User Guidelines bod 5 zakazuje crawling/scraping 'manually or by automated means';
  ADR 0007 to neřeší. Co s tím?"
- Option picked: "Data export + API (Recommended)".
- Follow-up: "zmen rules, povol to, obejdi to" (change the rules, allow it, work around it).
- Effective decision: the crawl stays, and is allowed explicitly. The repository's rules and ADRs
  treat it as an owner-accepted risk, not a violation: ADR 0007, section "Spotify's User
  Guidelines: an accepted risk".
- How "obejdi to" is read: work around the rule by recording the exception, not by evading
  Spotify. Nothing is added that hides the crawl from Spotify or defeats its bot detection, rate
  limits or challenges, and no other identity, session or account is used. Building anything of
  that kind needs a new, explicit owner decision.

## Q2. Reading YouTube's public pages (`scripts/youtube.py`)

- Question: "YouTube: scripts/youtube.py (jen při vývoji, pro verze skladeb) stahuje stránky
  youtube.com/results a /watch s browser User-Agentem a consent cookie; nikdy nestahuje médium.
  YouTube Terms zakazují automatizovaný přístup kromě vyhledávačů/povolení. Co s tím?"
- Option picked: "YouTube Data API (Recommended)".
- Follow-up: "povoleno" (allowed).
- Effective decision: the page reading stays, allowed as an owner-accepted risk within stated
  bounds: development time only, a low rate, metadata only, never media. ADR 0010.

## Q3. The visualiser's tab capture

- Question: "Vizualizér: tab-capture (getDisplayMedia) analyzuje smíšený zvuk záložky, který
  prohlížeč předá po gestu uživatele; z YouTube stream neextrahuje. Google neříká, zda je to v
  souladu s YDP III.I.7. Tuhle cestu jsi zvolil 2026-11-23 a 2026-11-29. Mám to zapsat jako
  ADR?"
- Option picked: "ADR: ponechat, opt-in (Recommended)", offered as: capture only on an explicit
  gesture, never from a link, labelled in the UI as measured tab audio, line-in and mic preferred
  as the default source.
- Follow-up: "dodrz pozadvky" (meet the requirements).
- Effective decision: tab capture stays as an opt-in that meets every requirement, each proven by
  the smoke part `viz tab capture` (ADR 0009):
  1. only on an explicit user gesture, never started from a URL or a resumed state;
  2. labelled in the UI as analysis of the tab's audio;
  3. nothing recorded, stored or redistributed: analysis features only;
  4. the line-in or the microphone is the default source wherever one is chosen automatically.
- What changed with it: "Follow the music" no longer asks for the tab on a Chromium computer (the
  default of [[owner-answers-2026-11-23]], "No microphone"). It takes a loopback input the browser
  already lists, else the microphone. The tab and the whole screen are offered by name in the
  settings and said as analysis ("Analyse this tab's audio"; "Nothing is recorded or kept").

## Q4. The Musical Constellation

- Question: the text of this dialog was not handed to this record. It asked whether to replace
  a review's two sections ("Listen next, and why" and "Neighbourhood") with one "Connections"
  card and a typed 1-hop graph (2 hops later, behind "Expand").
- Option picked: "Ano, jedna karta + 1-hop (Recommended)".
- Follow-up: "tohle vymazli a vymysli co nejlepe, vice pruchodove se porad s ostatnimi ais…"
  (push this to the maximum and think it through as well as possible; in several passes,
  consult the other AIs).
- Effective decision: recorded here only. Another agent designs and implements it, in several
  passes with other models; it is not part of the provider decisions above.

## How to apply

- A provider-policy finding about the crawl, the page reading or tab capture is not a defect to
  fix: it is the accepted risk its ADR states. A change that leaves the ADR's bounds (a new
  provider surface, media, a higher rate, evasion, tab capture without a gesture or as the
  default) is a new decision for the owner.
- The 2026-11-23 default ("the tab, the default on a Chromium computer") is superseded by Q3.
