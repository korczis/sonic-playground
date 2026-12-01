---
schema: adr/v1
id: adr-0010
kind: adr
title: YouTube's public search and watch pages are read as metadata by the tooling, an owner-accepted risk within stated bounds
status: accepted
date: 2026-11-30
tags:
  - youtube
  - providers
  - tooling
  - policy
related:
  - file:scripts/youtube.py
  - file:scripts/track.py
  - file:.github/workflows/content-health.yml
  - file:.ai/repo/skills/add-song/SKILL.md
provenance:
  origin: authored
  derived_from:
    - session:843f6752-c3de-4083-aaaa-b1d71eb26060
    - file:.ai/repo/knowledge/curated/owner-answers-2026-11-30-providers.md
---

# 10. YouTube's public search and watch pages are read as metadata by the tooling, an owner-accepted risk within stated bounds

## Context

A review lists a song's versions (remixes, live takes, edits) as front matter
(`[[extra.versions]]`, knowledge `owner-answers-2026-11-28`). `scripts/youtube.py`, through
`scripts/track.py versions`, finds and re-checks them: it fetches YouTube's search page
(`/results`) and watch page (`/watch`), parses the JSON the pages embed, and keeps ids, titles,
channels, lengths, dates and the description. Its requests carry a desktop browser's
User-Agent string and YouTube's consent cookie (`CONSENT=YES+1; SOCS=CAI`), without which the
consent page answers instead.

YouTube's Terms of Service forbid accessing the service by automated means, except for public
search engines under robots.txt, with YouTube's prior written permission, or as the law allows.
The provider discovery of 2026-11-30 (units 07 and 10) found no ADR that covered this, and put it
to the owner. The YouTube Data API was offered as the recommended alternative (an API key, a
quota, and API data refreshed or deleted within 30 days).

## Decision

- **Kept, and allowed** (the owner, 2026-11-30, knowledge `owner-answers-2026-11-30-providers`,
  Q2: "povoleno"). In this repository the page reading is an owner-accepted risk, not a
  violation, within these bounds:
  - **Tooling only.** It runs in the repository's scripts: by hand while a review is written
    (skill `add-song`, `track.py versions`), and in the weekly, report-only re-check of the listed
    versions (`content-health.yml`, `track.py versions --verify --all`). Never in the deployed
    site, never in a reader's browser, never in the deploy gate.
  - **A low rate.** At least `INTERVAL` (1 s) between two requests, a back-off on 429 and 5xx,
    and every page cached outside the repository (`~/.cache/sonic-playground/youtube.json`), so a
    page is fetched again only for a re-check.
  - **Metadata only.** Two kinds of page and no other URL. The player response's stream
    addresses (`streamingData`), ads, captions and storyboards are deleted before anything is
    returned or cached.
  - **No media.** Nothing downloads, plays, records or analyses YouTube audio or video.
- **The browser User-Agent string and the consent cookie stay.** They are what makes the page
  answer as it does to a reader; they are not used to hide from a block. Should YouTube refuse
  the tool (a challenge, a block, a notice), it stops and the owner decides again; nothing is
  added that rotates identities, solves challenges or defeats rate limits.
- **What is published** is what a review would cite anyway: a version's YouTube id, title, credit,
  length and date, in its front matter, with the watch page as evidence.

## Alternatives rejected

- **The YouTube Data API**, recommended in the question and declined in the follow-up: a key to
  keep out of the repository, a daily quota, and the policy that API data be refreshed or deleted
  within 30 days, against a review's front matter that keeps a version's facts for good.
- **Hand search only**: the tool's remix query found versions a hand search missed (the Force
  Techno Remix of MAINVIBE's Lauter, skill `add-song`).

## Consequences

- No rule, review or audit refuses `scripts/youtube.py` for its automated access. A change that
  leaves the bounds above (another YouTube URL, the site or a browser fetching pages, a higher
  rate, any media) is a new decision for the owner.
- The owner's question described the tool as "jen při vývoji" (development time only). The weekly
  re-check in CI is counted here as tooling; if the owner reads "development time" more narrowly,
  the `versions` job of `content-health.yml` is the one to drop.
- `scripts/youtube.py` names this ADR beside its request headers.
