---
id: project.provider-policy
version: 1
kind: rule
title: Providers are used within the bounds the owner accepted; tab capture is an opt-in that keeps nothing
description: The Spotify web-player crawl (ADR 0007), the reading of YouTube's public pages (ADR 0010) and the visualiser's tab capture (ADR 0009) are owner-accepted risks, allowed within their stated bounds and refused beyond them.
statement: Keep the Spotify crawl to the owner's own logged-in tab, started by hand, reading only the rendered page; keep scripts/youtube.py to the repository's tooling, its two page kinds, at least INTERVAL apart, metadata only and never media; ask for a tab or screen capture only from a click on its own chip, never by default, from a link or from a resumed state, say it as analysis, and record, keep or send no sound; add nothing that evades a provider's detection, challenges or limits; leave these bounds only after a new owner decision.
status: active
class: blocking
depends_on: [project.spotify-history@1]
tags: [providers, policy, spotify, youtube, visualizer, privacy]
x-majordomus:
  tests: [test/e2e/smoke.cjs, test/test_youtube.py, test/test_spotify_history.py]
---

# Rationale

The provider discovery of 2026-11-30 found three uses that a provider's terms could read as
forbidden: crawling the Spotify web player, reading YouTube's pages by script, and analysing a
tab's audio while a YouTube video plays in it. The owner decided all three on 2026-11-30
(knowledge `owner-answers-2026-11-30-providers`): each stays, as an accepted risk with bounds.
An accepted risk is only as narrow as the bounds that are checked; a crawl that grows a
scheduler, a page reader that grows a media download, or a capture that starts from a link
would be a different decision taken silently.

# Required behaviour

- **The Spotify crawl** (ADR 0007): `scripts/spotify-web-crawl.js` runs in the owner's own
  logged-in web player, injected by hand (skill `import-spotify-history`), never on a schedule
  or in CI. It reads the rendered page, never the session's credentials, and calls no Spotify
  API with them. Public records stay within rule `project.spotify-history`.
- **YouTube's pages** (ADR 0010): `scripts/youtube.py` fetches only `/results` and `/watch`, at
  least `INTERVAL` apart with a back-off, from the repository's tooling (by hand, and the weekly
  report-only `content-health.yml` re-check); it deletes the stream addresses before returning
  or caching and never downloads, plays or analyses media. `test/test_youtube.py` proves the
  page kinds, the dropped streams and the rate.
- **Tab capture** (ADR 0009), proven by the smoke part `viz tab capture`:
  - `getDisplayMedia` is asked only from a click on the tab's or the whole screen's chip; a link
    with any `viz` keys, the reader's first click or key, and a reload never ask for it;
  - the chip and the status say the tab's audio is analysed, and that nothing is recorded;
  - no `MediaRecorder`, the shared picture stopped as it arrives, no request with a body and no
    socket while it is heard, nothing remembered;
  - "Follow the music" takes a listed loopback input, else the microphone, and never the tab.
- **No evasion.** Nothing is added that disguises these tools, rotates identities or accounts,
  solves challenges or defeats a provider's rate limits or bot detection. A provider's block or
  objection stops the tool until the owner decides again.

# Failure behaviour

The smoke part `viz tab capture` and `test/test_youtube.py` fail, so `scripts/verify.sh`, the
pre-commit hook and CI refuse the change. Evasion, a schedule for the crawl, and a new provider
surface are judged by the reviewer, who refuses them without the owner's decision on record.

# Verification

```sh
python3 -m unittest discover -s test -p 'test_youtube.py'
SMOKE_SWEEP=0 SMOKE_ONLY='^viz tab capture$' node test/e2e/smoke.cjs --artifact <built> --as <base_url>
```
