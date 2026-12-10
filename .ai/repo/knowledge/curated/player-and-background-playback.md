---
schema: knowledge/v1
id: player-and-background-playback
kind: knowledge
class: fact
title: "The bottom-bar player keeps playing across pages; a locked phone stops any embedded YouTube video, so the queue opens in the YouTube app"
description: "When changing the player, the router, playlists or anything about playback on phones."
status: verified
epistemics: observed
date: 2026-11-30
tags:
  - player
  - youtube
  - mobile
provenance:
  origin: authored
---

# The bottom-bar player and background playback

## How it works

- `static/js/router.js` navigates without reloading: it fetches the next page, swaps
  `#main-content` and the sidebar's navigation, and remounts the page modules (`core.js`). The
  player (`templates/partials/player.html`, `static/js/player.js`) lives outside `#main-content`,
  so the YouTube frame is never destroyed: music keeps playing while the reader browses. The
  smoke test proves the frame is the same object after navigating and that back remounts the
  explorer.
- One control, one effect (owner finding 2026-11-12: "play" used to queue a whole page or a
  track's radio, 5 to dozens of tracks, and "+ Queue" appended duplicates). The queue holds each
  track once (by catalogue source). `data-play` plays that one track now and keeps what is queued
  after it; `data-play-next` inserts after the current track; `data-queue` is a toggle
  (`aria-pressed`) that adds to the end or takes the track out; only `data-play-radio` and
  `data-play-all`, labelled as replacing the queue, replace it, and a toast says so. The
  component `track_actions` (variants overlay, row, bar) is the only place these controls are
  written.
- The bar: previous (restarts past 3 s), next, repeat (off, all, one), the queue panel (now
  playing, up next with reorder and remove, played; shuffle, clear, Escape closes it), the video
  at its default size (always on a phone) or large (the toggle sits in the video card's caption
  since 2026-12-09), minimise to a corner pill, close. State flags
  on `<html>`: `data-player-state`, `-view-state`, `-video-state`, `-queue-state`
  (knowledge html-state-flags-never-collide).
- Destructive actions (clear, remove, close, Play all or Radio over a queue) offer Undo in the
  toast for six seconds; the toast is a live region that is always rendered. A playing track's
  card shows pause; Space or K, Shift+N, Shift+P and Q drive the player; a thin line on the
  bar's top edge shows progress where no seek bar fits. The saved position resumes only the
  track it was saved for; a track chosen while the IFrame API loads is the one that plays.
  These came from an independent review of the first redesign (2026-11-12).
- Autoplay is on by default (the owner's wish): when the queue runs out, a random track that has
  not played in this queue follows, marked "Autoplay" in the queue and announced; a switch in
  the queue panel turns it off and is remembered.
- Cards show play, the queue toggle and "⋯": the track menu (`static/js/track-menu.js`, one
  popover in `partials/player.html`, a bottom sheet on a phone) holds every action, labelled:
  play now, play next, add to / remove from queue, radio, open the review, copy the link.
- Better than a bare embed: removed or non-embeddable videos are skipped (`onError` → next),
  never requested at all when `data/videos.json` knows they are gone; the queue, position and
  time survive a reload (localStorage; nothing third-party loads until play is pressed again);
  lock-screen and hardware media keys work through the Media Session API while the page is
  active; the video stays visible while it plays (YouTube's API terms require a visible player).
- Never under 200x200 px (2026-11-30). YouTube's Required Minimum Functionality: "Embedded
  players must have a viewport that is at least 200px by 200px". The old default measured 224x126;
  the owner chose to comply by default ([[owner-answers-2026-11-30]]). `styles/app.css` sizes the
  box by `--player-video-w` / `--player-video-h`: 356x200 on desktop (16:9 at 200 px), 480x270
  large (capped by a short screen, never under the default), on a phone the screen's width less
  the gutters at 16:9 and at least 200 px tall; beside an open queue on a narrow screen the box
  keeps 200 px of height and YouTube letterboxes the picture; minimised it keeps its size. The
  page's end, the phone's queue and track menu are bounded by `--player-video-h`. The smoke part
  `first listen` measures the frame at 320 to 2560 px, portrait and landscape, playing, with the
  queue and the menu open, large and minimised, and hit-tests it each time.
- The video is a card (2026-12-09, [[owner-answers-2026-12-09]]): the box above sits in a card
  like the queue panel's (border, `rounded-lg`, `shadow-xl`, 0.375rem of padding), 1rem from the
  screen's edge and 0.5rem above the bar, with a caption under it from 640 px wide and 27rem
  tall (what plays, linked like the bar's title, and the size toggle). `--player-dock-w` and
  `--player-dock-h` are the card's size, and everything that keeps room for the video (the
  page's end, scroll padding, the phone's queue and menu) keeps it for the card. The panel's
  first child stays the video's own box, which every script and check measures; cinema drops
  the card and its caption. The smoke part `first listen` checks the card's frame, its inset
  from the edges, the navbar and the bar, its caption, and that the toast stays on screen.
- A tap is never lost (2026-11-30). On a throttled phone the landing is parsed for seconds with
  its Play already on screen, and the deferred scripts run only after that: a tap in that window
  did nothing (the Product Evolution audit: never played within 60 s on a slow profile). An
  inline listener in `templates/base.html` keeps every tap on a player control in order
  (`window.SonicEarlyTaps`, each marked `aria-busy`, shown dimmed; a repeated tap on the same
  control is one tap, so a double tap never pauses what it started) and `player.js` replays them
  once it listens. If the player never comes (its script failed), a tapped link (the video's
  still) still leads to YouTube once the page has loaded.
- Focus is never hidden by the player (WCAG 2.2 2.4.11, a review of 2026-12-01). While the bar
  shows, `scroll-padding-bottom` on the document and `#main-content` is the bar's height, plus
  `--player-video-h` with the video docked, so a focused element scrolls clear of both; the
  control that started playback is scrolled clear if the new video lies over it. The toast keeps
  off the open queue and track menu as it keeps off the video.

## The URL is the state (2026-11-22)

- The player writes `?play=<track>&t=<seconds>` (a catalogue track by its file name without
  `.md`, a loose video as `yt:<id>`): on every track change, every five seconds while it plays
  and at once after a seek. The visualiser adds `viz=<mode>`, `viz.<control>=<value>` for each
  live control away from its default and `viz.video=cinema`. Every component deletes only its
  own keys and keeps the others' (the explorer once kept only `viz`); the router pushes the
  link's own URL and the player writes its keys back after `sonic:navigated`.
- Only `replaceState`: a song change is not a history entry, so Back keeps meaning the previous
  page (a pushState per song would step through songs while the router ignores a same-path
  popstate).
- A shared link cues its track at its time, paused, ahead of the reader's own queue, with a
  toast; nothing is asked of YouTube until play is pressed. An unknown track leaves the URL.

## Cinema, and why the video is never blended with the picture

Cinema (the visualiser's C key or button) moves the video panel to fill the screen above the
bar and draws the picture around it; the video's edge glows in the picture's colour and pulses
on the kick. The owner asked (2026-11-22) to blend the video into the visualisation through
alpha. That would lay a picture over the player, which YouTube's API terms forbid and the rule
above ("the video stays visible") refuses, and the page cannot read a cross-origin frame's
pixels, so the picture could not follow the image anyway. Cinema shipped; an overlay waited for
the owner's explicit decision against the terms. On 2026-11-29 the owner decided (question
dialog, [[owner-answers-2026-11-29]]): an opt-in alpha overlay of the picture over the playing
player, off by default, switched on only by the reader and never by a shared link alone; by
default the playing video is still never covered. Blends with other video sources (local clips,
a camera, a capture the reader shares) are drawn in WebGL and cover nothing.

## What a browser cannot do, and the legitimate answer

An embedded YouTube player stops when a phone locks or the browser goes to the background.
Background playback is a YouTube Premium feature of the YouTube app; extracting the audio stream
to keep playing would break YouTube's terms. So the site does not try. Instead:

- the queue panel's "Open in the YouTube app" opens the queue from the current track as an ad-hoc
  YouTube playlist (`watch_videos?video_ids=…`, at most 50), which the YouTube app plays in the
  background for Premium members;
- every track page has a "Listen" card with search links (derived from artist and track) to
  YouTube Music, Spotify, Apple Music and Discogs, whose apps play in the background.

The visualiser's tab capture is not extraction: the browser hands the page the tab's mixed
output only after the reader picks "Analyse this tab's audio" in its settings, and the page keeps
features, never sound. The owner accepted that reading of YouTube's policies (III.I.7) on
2026-11-30, with four requirements the smoke test proves (ADR 0009, rule
`project.provider-policy`).

## How to apply

Keep anything that must survive navigation outside `#main-content`; anything inside it is a page
module with an unmount. Never add an inline `<iframe>` (rule `project.console-clean`); play
through `track_actions` / `play_all`, never a hand-written `data-play*` button that does two
things. A change to the queue model updates the player block of `test/e2e/smoke.cjs` (desktop and
phone), which asserts every operation and that nothing is ever duplicated. Those suites drive
a fake YouTube IFrame API (`FAKE_IFRAME_API`: it records calls and plays a video ending or
failing on demand); a real video that ended or failed on a CI machine moved the queue on its own
and failed the 0f909ff deploy. Only the track-page test uses the real player.
