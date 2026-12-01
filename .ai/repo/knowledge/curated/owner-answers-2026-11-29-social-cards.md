---
schema: knowledge/v1
id: owner-answers-2026-11-29-social-cards
kind: knowledge
class: fact
title: "The owner's orders of 2026-11-29: every page in every language gets a polished social card of its own, backfilled and enforced"
description: "Before changing scripts/og.cjs, the social meta of templates/base.html, a page class or its template, the card checks of scripts/check-built.py, the smoke test or test/e2e/live.cjs, or before calling a song done."
status: verified
epistemics: observed
date: 2026-11-29
tags:
  - decisions
  - seo
  - social
  - i18n
  - deploy
provenance:
  origin: authored
---

# The owner's orders of 2026-11-29: social cards

Given in Claude Code session `cfef4139-22f2-4467-b830-50f71bcc95c9` on 2026-11-29, as messages,
not through a question dialog. Quoted as given (Czech, unaccented).

## Every song, in every language, a card as good as the English one

- Order: "chtel abych aby vsechny songy mely ve vsech jazycich tak pekne nahledy (prerendered
  images for social sharing, og, previews, seo) podobne jako
  https://korczis.github.io/sonic-playground/mainvibe-lauter/ v obou jazycich, at to vypada pri
  sdilenich na platformach hezky, toto musi byt zpetne dotazeno, dogenerovano, pro kazdy jeden
  song, pro vsechny podporovane a od nyni enforced pres .ai/" (every song, in every supported
  language, gets a social preview as nice as the English card of mainvibe-lauter, in both
  languages, so that a share looks good on every platform; backfilled and generated for every
  single song, for every supported language, and enforced from now on through .ai/).
- Found: `scripts/og.cjs` looked a page's track up by its English path only, so every Czech
  track page (1331 of them) got the generic card: its title and the six newest stills of other
  songs.

## Every single page, not only songs

- Order (the same session, widening the first): "kazda jedna stranka musi mit super sexy, super
  detailni, super vyladene, vyuzivajich vsech features social/og tags / kazda jedna /
  optimalizovana, vymazlena, korczis quality" (every single page must have a super attractive,
  super detailed, finely tuned preview that uses every feature of the social/OG tags; every
  single one, optimised and polished, korczis quality).

## What follows

- Rule `project.social-preview` version 2: every page's card is of its own kind and in its own
  language; a track page in every language has the track card of that very track; a term,
  concept or yearbook card shows only the tracks its page lists; a page of no known kind fails
  the build instead of falling back to a generic card.
- `scripts/og.cjs` writes `og/manifest.json` (kind, language, path, track, still and the tracks
  each card shows); `scripts/check-built.py` refuses a card that is not its page's own; the
  smoke test checks the home card and a track's card in each language; `test/e2e/live.cjs`
  checks each language's card of a song against production's manifest, and `--all-cards` every
  page of the live sitemap.
- The cards are rendered in CI for every page on each deploy, so the fix backfills every song
  and every page at once.
- The add-song skill's "Done = live" includes the card check in both languages.
- The meta tags themselves (og:type per page class, music and article tags, og:video, the X
  player, the localised image alt, JSON-LD) are a parallel task on `templates/base.html`.
