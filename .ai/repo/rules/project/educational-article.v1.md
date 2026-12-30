---
id: project.educational-article
version: 1
kind: rule
title: Every review is also an educational article, described in its front matter
description: A review teaches named concepts (defined once in data/concepts/), carries a timed listening guide, objectives, discussion questions, cited sources, credits and open identifiers in its front matter; everything that links, explains or projects them is derived, and the contract checks every reference.
statement: Describe each review's educational layer in its front matter per data/track.schema.json v2 (taxonomies.concept, extra.learning, extra.sources, extra.credits, extra.musicbrainz and the rest), define every concept in data/concepts/<slug>.toml with a definition in every locale, link concepts and other reviews in prose only through the concept_link and track_link components, and keep scripts/catalog.py (references, completeness) and the tests green.
status: active
class: blocking
depends_on: [project.content-contract@1, project.catalogue-derived@1, project.ui-localised@1]
tags: [content, education, derived, schema]
x-majordomus:
  tests: [scripts/catalog.py, test/test_catalog.py, test/test_track.py, test/e2e/smoke.cjs]
---

# Rationale

The owner (2026-11-12): every page must also be an academic, popular-science, educational and
interlinked article, and everything must be described in the front matter so it can be linked,
inferred, derived and projected later. A fact written once in the front matter feeds the page,
the concept pages, the structured data and any future surface; a fact written in prose feeds
nothing.

# Required behaviour

- `data/track.schema.json` (v2) describes the educational fields; `data/concept.schema.json` one
  concept. `scripts/catalog.py` refuses: a concept in `taxonomies.concept` or a
  `{{ <concept_link name="…" /> }}` that `data/concepts/` does not define; a linked concept that is not in
  the review's `taxonomies.concept`; a `{{ <track_link source="…" /> }}` or `extra.connections` entry that
  names no review; a concept without a definition in every locale of `data/i18n/`.
- `catalog.education` measures how many reviews have each part. `x-sonic.edu_required` is on
  (2026-11-12): every review has the parts in `x-sonic.edu_required_parts` (concept, learning,
  sources) or an `extra.edu_exempt` reason; credits and MusicBrainz identifiers are measured,
  since not every recording has a source for them.
- A review never reproduces lyrics: eight or more short lines in a row (fenced or not) are
  refused; describe the lyric and quote a few words at most.
- One artist has one `country` (origin) across all reviews.
- A written review is about its recording and says something specific (2026-11-12): its prose
  names the artist (the credit's first name) and the track (without a bracketed version), has
  at least `defaults.words_min` words of `data/review.toml` unless `extra.edu_exempt` says why
  not, and uses none of the phrases in `x-sonic.cliches` of `data/track.schema.json` (wording
  that would fit any track). Negative cases: `test/test_catalog.py` (`test_a_cliche_is_refused`,
  `test_the_review_names_its_artist_and_track`, `test_a_short_review_is_refused_unless_exempt`).
- A review is about the song, never about the site owner's listening (2026-11-22): no "it is
  here because it was among the owner's most played songs of 2022", "a place in the owner's
  yearbook", "majitel ji poslouchal" in the prose or any front-matter text of a review or its
  translation. `OWNER_LISTENING` in `scripts/catalog.py` refuses the owner named outright
  ("the owner", "majitel", "vlastník") next to a listening word (played, most played, songs,
  playlist, yearbook; poslouchat, ročenka, písně); a sourced fact about the artist's catalogue
  ("the duo's most played song") or a station's playlist stays. `catalog.py --check` (so the
  pre-commit hook), `track.py check` and `translate.py check` run it; 36 reviews and their
  translations carried such a sentence until then. Cases: `test/test_catalog.py`
  (`OwnerListening`, `test_the_owners_listening_is_refused_in_prose_and_front_matter`),
  `test/test_translation.py` (`test_the_owners_listening_is_refused_in_a_translation`).
- `scripts/track.py new` writes the required section "Concepts in Focus" (data/review.toml);
  `scripts/track.py enrich` fills the identifiers MusicBrainz knows.
- Structured data (`Article` + `LearningResource` + `MusicRecording`) is derived into
  `data/derived/jsonld.json`; concept pages, the glossary, the listening guide, references and
  connections are derived from the front matter by the templates.

- Every cited source is asked weekly. `scripts/probe-links.mjs` (content-health) probes every
  http(s) URL of the front matter, `extra.sources[].url` above all, as well as the body links;
  `extra.youtube` belongs to `probe-videos.py`. Until 2026-11-14 it read only the bodies: 8 of
  808 URLs. `test/probe-links.test.mjs` proves every cited source is enumerated, that a dead
  citation fails the probe, and that a host that hangs up is reported and hides no other link.
  Dead is what a removed page answers (404, 410, another 4xx, a 5xx, nothing); a refusal (401,
  403, a 429 that outlives its Retry-After) is about the client and is listed by host without
  failing. One host is asked one request at a time: the first CI run (43655799611) counted 104 of
  its 141 "dead" from Wikipedia's 429 to parallel requests.

- The smoke test proves the listening guide through a real timed guide button (the review is found
  in the content's front matter), not by calling the player: the direct call passed with the
  button's dispatch deleted. On 2026-11-14 only 3 of 321 guides carried a time.

# Failure behaviour

The catalogue check fails, so the pre-commit hook and the gate refuse the change.

# Verification

```sh
python3 scripts/catalog.py --check && python3 -m unittest discover -s test -p 'test_*.py'
```
