---
id: project.social-preview
version: 2
kind: rule
title: Every page in every language has a complete social preview and a card of its own kind
description: Each page carries a derived title and description, canonical URL, the full Open Graph and X card tags, and a 1200x630 card rendered at build time by scripts/og.cjs from that page's own data in that page's language; every track page in every supported language has its own track card, never the generic one; og/manifest.json records what each card shows and scripts/check-built.py, the smoke test and test/e2e/live.cjs refuse a card that is not the page's own.
statement: Give every page a derived <title>, meta description, canonical link, og:title/description/url/type/site_name/locale/image(+type, width, height, alt) and twitter:card/title/description/image, with og:image pointing at its own card rendered by scripts/og.cjs; every page's card is of its page's kind and language (a track page in every supported language gets the track card of that very track, with its still, artist, track and localised chips; a term, concept, yearbook or section page its own design from its own data), never a generic card; keep scripts/check-built.py, the smoke test's card check and test/e2e/live.cjs green.
status: active
class: blocking
depends_on: [project.deploy-gate@1]
tags: [seo, social, open-graph, deploy, i18n]
x-majordomus:
  tests: [scripts/check-built.py, test/e2e/smoke.cjs, scripts/og.cjs, test/test_og_cards.py, test/e2e/live.cjs, test/cases/71_all_cards.sh]
---

# Rationale

The owner wants every link shared on Facebook, X or anywhere to look good, consistently and always,
in every language the site speaks, and every value derived (orders of 2026-11-29,
`.ai/repo/knowledge/curated/owner-answers-2026-11-29-social-cards.md`). Version 1 rendered a
track's card only for its English path: all 1331 Czech track pages got the generic card, its
title over the six newest stills of other songs, and so did every term, concept and yearbook
page in both languages. A card a reader shares has to show what the page is.

# Required behaviour

- `templates/base.html` derives the title and description of every page class (track, page,
  taxonomy, term, 404) from its data and the interface strings (`seo.*`), and points `og:image`
  and `twitter:image` at `og/<page path slugified>.<ext>?v=<version>` ("home" for the root; the
  version of `[social]`, raised when every card changes, so a network that cached a card by its
  URL fetches the new one), in the format,
  quality and size budget of `data/media.toml` `[social]` (JPEG, `card_kb`), carried to the
  renderer and the template by `static/data/images.json`.
- `scripts/og.cjs` renders one card per sitemap page (and the 404) in the build, in CI before the
  deploy; `scripts/verify.sh` runs it whenever a browser is available. It classifies each page
  from the built site and the catalogue, in the page's language:
  - a track page in any language (`tracks[].path`, `tracks[].i18n.<lang>.path`): its still,
    artist, track, facts and its genres and feelings under their `term.<facet>.<term>` labels;
  - a facet list, a term page (with its page of a listing), a concept, a yearbook, the yearbook
    list, the archive, insights, welcome, author, the homes and the 404: a design of that kind,
    from its own data (a term's family, count and neighbours; a concept's category and
    definition; a yearbook's ranks), showing only the stills of the tracks the page lists;
  - a page of no known kind fails the run: its class gets a card, never the generic one.
  The host line carries the language prefix, counts are written in the language's digits, and a
  credit is cut into its artists. Every still is fetched once per run through one cache, with a
  timeout and one retry; a still that fails or is YouTube's 120x90 placeholder falls back to the
  record art and is recorded, and more than `still_failures_max` fail the run; a card that will
  not render is retried once and never stops the others. `og/manifest.json`, written after the
  cards are rendered, records every card's kind, language, path, track, still (and whether it
  loaded), the tracks it shows, the size its titles were fitted to, its bytes and their sha256;
  `--plan` writes `og/plan.json` instead and renders nothing.
- `scripts/check-built.py` refuses a page with any of the tags missing or empty, an `og:image`
  that is not an absolute URL of the site or not a file of the build, `og:image` and
  `twitter:image` that differ, a missing `og/manifest.json`, a page without its manifest entry,
  a card of another path or language, a kind outside the designed ones, a track page (any
  language) whose card is not the track card of that track or shows no still or another video's
  though the track has a video (unless its still failed and is recorded), a term, concept or
  yearbook card showing a track the page's `<main>` does not list or not in its order, a card
  file under `card_min_kb` or other than the bytes whose digest the manifest records, an
  `og:image` without `?v=<version>`, and more failed stills than `still_failures_max`.
- The smoke test fetches the home card and a track's card in each of its languages, checks their
  bytes are that format, are the bytes the manifest's digest names, carry `?v=<version>`, and that
  the manifest names them as the home card and that track's card in that language, and that the
  longest title's card shrank its title to fit, before the deploy and in production; `scripts/check-built.py` refuses a
  card of another extension or over `card_kb`.
- `test/e2e/live.cjs <slug>` checks each language's card against production's manifest (the
  add-song skill's "Done = live"); `test/e2e/live.cjs --all-cards` checks every page of the live
  sitemap against it (with the designed kinds written in the script, never taken from the
  manifest) and a sample of the images by HEAD, each the size the manifest records;
  `test/cases/71_all_cards.sh` proves it passes a sound build and fails a generic card, a widened
  kind list and a card of other bytes.

# Failure behaviour

The gate stops the deploy; the Verify production job fails when a card is not served or is not
the page's own.

# Verification

```sh
bash scripts/verify.sh
node test/e2e/live.cjs --all-cards
```
