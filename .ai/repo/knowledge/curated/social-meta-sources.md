---
schema: knowledge/v1
id: social-meta-sources
kind: knowledge
class: lesson
title: "Where each social and search tag of a page comes from, and the platform facts behind what is left out"
description: "When changing the head of templates/base.html, adding a page class, or wondering why a share preview lacks a tag."
status: verified
epistemics: observed
date: 2026-11-29
tags:
  - seo
  - social
  - open-graph
  - json-ld
provenance:
  origin: authored
---

# Where each social and search tag of a page comes from

## What was observed (2026-11-29)

- **`music:duration`** (og music.song) is the length of the review's **video**, read from front
  matter `extra.video_duration` (m:ss or h:mm:ss) and converted to seconds in
  `templates/base.html`. It is not the length of the recording. It appears only where the front
  matter has the length: 19 of 1331 reviews on 2026-11-29. `scripts/check-built.py` requires it
  exactly there (the `duration` fact of `track_facts`).
- The Slack labels of a track (`twitter:label2/data2`) give the release year
  (`extra.release_year`), or the video's length when the year is unknown.
- A term's description lists up to three of its artists: each credit is split at ", " and
  " feat. ", the names are deduplicated, and the list is shortened until the whole description fits
  160 characters. A page's own description gets the site's line (`seo.site_tail`) only when the
  whole still fits.
- A review's JSON-LD (`scripts/catalog.py` `jsonld()`, `data/derived/jsonld.json`) has these
  fields:
  - `MusicRecording.duration` is that same video length, in ISO 8601.
  - `Article.image` is the page's own social card, `og/<path slugified>.jpg`, plus
    `?v=<[social] version>` once `data/media.toml` has one.
  - There is no `dateModified`. A date taken from git history differs in a tree without that
    history: the commit gate's export (case 65) and a shallow clone each saw every file changed
    today, so `catalog.py --check` called the derived file stale on a sound tree (found when
    the social branches were integrated, 2026-11-30). datePublished is not a modification date,
    so nothing is written rather than a guess. Bring it back only from a field the content
    itself records (an `updated` date in the front matter).
  - `author` and `publisher` are the Person `<default-language author page>#person`, and
    `isPartOf` is the WebSite `<root>/#website`, the same @ids `templates/base.html` gives.
- A description is cut at a sentence only where one really ends: at a full stop before a
  capital, after a word of three or more characters (or a lowercase one of two) that starts
  with no digit, contains no other full stop and is not in `seo.abbreviations`. "Kumharas Vol.
  2", "Dreadzone vs. Mafia", "15. místa", "Doug E. Fresh" and "R.E.A.L." do not end a
  sentence.
  The rule cannot recognise a title that itself contains a full stop before a capital, such as
  the album "Out Here. In There.".
- **Left out, with the documentation read on 2026-11-29:**
  - `og:video`: Facebook's sharing guide lists only `video/mp4` and
    `application/x-shockwave-flash`, so a YouTube embed (`text/html`) is not among them.
  - `twitter:player`: it needs `twitter:card=player`, which replaces the large card, and a raw
    stream to play, which YouTube does not offer.
  - `music:musician`, `music:album`: ogp.me types them as references to profile and album
    objects, and the site has no artist or album pages.
  - `music:release_date`: it belongs to music.album.
  - `article:published_time`: the concept pages, the only class shared as an article, have no
    date in the data.
- The home page's `<title>` leads with the pitch and ends with the site's name, because
  `static/js/player.js` takes the last " · " segment of `document.title` as the Media Session
  album. `og:title` keeps the site's name first.

## How to apply

Add a tag only from data the build has, declare it in `META_CLASSES` (`scripts/check-built.py`)
for the classes that carry it, and say here where it comes from.
