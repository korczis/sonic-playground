---
schema: knowledge/v1
id: visualizer-music-grammar
kind: knowledge
class: lesson
title: "How the visualiser hears music and maps it to pictures: the measured defects, the browser's limits, and the grammar every mode follows"
description: "Before changing static/js/viz-audio.js, static/js/viz-map.js or a mode in viz-2d.js / viz-gl.js, or when the pictures seem not to follow the music."
status: verified
epistemics: observed
date: 2026-11-23
tags:
  - visualiser
  - audio
  - testing
provenance:
  origin: authored
---

# How the visualiser hears music and maps it to pictures

Ordered by the owner on 2026-11-22/23 ([[owner-answers-2026-11-23]]).

## The defect, measured

The analysis read `getByteFrequencyData` with `maxDecibels -20` and smoothing 0.6, then scaled
every band to the loudest. Mastered music clips at -20 dB, so the bass bands sat pinned at the
top (0.90 +- 0.00), the spectral flux was near zero, and the onset detectors had nothing to rise
above. On a synthesized mastered mix at 124 bpm (bass line, pad, hiss, kick, snare, hats,
compressor) it found 1 of 25 kicks and no tempo. The fix (2026-11-22): a float spectrum in dB,
bands as mean bin power with a 3 dB/octave tilt, automatic gain in dB, onsets on the rise of a
range's level over 25-40 ms with robust statistics and a lift over the last second, and a tempo
only from kicks that agree and fill the beat grid. Result: 12/12 kicks, 6/6 snares, 124 bpm; a
room without music gives no tempo. The e2e checks with these signals live in test/e2e/smoke.cjs.

## The browser's limits (measured, not assumed)

- A cross-origin iframe's audio (the YouTube player) is never readable by the page without the
  reader's consent: tab capture, a screen share with system audio, or an input device.
- Tab capture works in a real Chrome window. Stopping its video track keeps the audio.
  `--mute-audio` silences the capture.
- Headless Chrome has no audio output, so captured tab audio is silent there. Tests hand
  synthesized WebAudio streams over as the microphone instead.
- Headless Chrome on a Mac reads every shown WebGL frame back ("GPU stall due to ReadPixels").
  The smoke runs with `--use-angle=metal` there ([[console-clean-by-construction]]).
- A remembered device can start only after the reader's first interaction (autoplay), and its
  label is empty until the microphone permission was granted once.

## The grammar (static/js/viz-map.js)

From research of 2026-11-23:

- **Relative levels.** Every scalar is read against its own last ~4 s, as MilkDrop and
  Butterchurn do: 1 is normal, below 0.7 quiet, above 1.3 loud. `react` scales only the swing.
- **Envelopes.** Each feature follows with its own attack and release, frame-rate independent.
- **Colour.** The hue is the key on the circle of fifths (keys a fifth apart are neighbours),
  smoothed over seconds and turned by the hue control. Saturation is the tonal clarity, lower for
  minor keys and noise. Lightness follows the timbre's brightness. The accent is the leading note.
- **Time.** Shapes are phase-locked to the beat and the bar. Big events are latched for a
  quarter beat.
- **Form.** A new section draws a new variant, crossfaded.
- **Safety.** Brightness rides the slow loudness only. Impulses move, scale and colour, and their
  brightness share falls to 0.3 after two flashes within a second (WCAG 2.3.1). Reduced motion
  caps motion and turns impulses into colour. No synchronous GPU readback is used for any of it.

Sources: Geiss, MilkDrop preset authoring guide; Butterchurn's audioLevels.js; W3C, Understanding
SC 2.3.1; Spence (2011) and Evans & Treisman (2010) on cross-modal correspondences; Klemenc et
al., Visualization of Harmony in Music with Colour; Itoh et al. (2017); EBU R 128 / Tech 3341;
Richan & Rouat (2020) on timbre visualisation; Quilez, Domain Warping; Bridson et al. (2007),
Curl-noise; MDN, prefers-reduced-motion.

## Measured on real recordings (three analysis passes, 2026-11-24)

Ordered by the owner as three analysis-and-reaction passes ([[owner-answers-2026-11-24]]). The
material was eight freely licensed recordings from Wikimedia Commons (techno, hip-hop, rock,
swing jazz, drum and bass, solo piano, Beethoven, Vivaldi), against librosa references.

- **Tempo.**
  - The kick intervals were replaced by per-range novelty autocorrelation (bass, mids, highs;
    SuperFlux rises, smoothed, averaged per 20 ms step, fed only by frames with new sound on the
    audio clock). Each lag is scored by a comb over 1-4 periods with a 120 bpm prior. The best
    range's lag is weighed against its metrical relatives by the highs, and accepted only with the
    ranges' shared support and an onset rate.
  - Hip-hop went from 0% to 99% right and jazz from 27% to 55-65%. Beethoven and a room's noise
    get none.
  - Known limit: a techno track with a dotted-eighth riff wavers between related tempos (166, 125,
    83).
- **Beat phase.**
  - It is an oscillator after algoglyph's Kuramoto plate (`kernels/signal/kuramoto.ts`), but
    with proportional, near-beat-only pulls: the sine coupling held a techno track's phase on the
    off-beat.
  - It is anchored on the last kick at a lock and runs through dropouts.
- **Key.** Krumhansl-Schmuckler profiles over about 8 s, with a 0.05 / 2 s hold: 1-9 changes a
  minute instead of 9-26, and rock 85% right. A lone major triad is ambiguous between keys (F#
  read A# minor); a cadence is not. The palette's hue follows the key's root.
  - Measured (I0014, 2026-12-10, 20 runs at 60 and 30 fps): a lone C triad with its harmonics
    fits E minor 0.008-0.017 better than C major, so the key reads C there only because it
    starts at C. A plain I-IV-V-I leaves C major 0.005-0.009 ahead of G major: the IV's F, the
    only note that tells C from G, fades from the 8 s window. I-IV-V7-I puts C major 0.157-0.161
    ahead. The seventh restores the B-F tritone, which only C major holds. `snapshot().keyFits`
    gives the 24 fits a test reads its margin from.
- **Sections.** A two-sided Page-Hinkley test, algoglyph's page-hinkley plate
  (`kernels/stochastic/page-hinkley.ts`), on six z-scored features. Offline F1 0.49-0.53 against
  0.34 for the old 3 s / 6 s contrast. Live, a spread floor of 0.03, lambda 10, 3 s to learn and
  6 s between sections keep it at 1-4 a minute.
  - The spectrum's window is 43 ms. Frames further apart leave sound unheard between them, and an
    uneven 8-18 fps counted sections in a steady groove. The structure then reads every window
    since the last frame, up to 680 ms (`between`, `test/viz_sections.cjs`, 2026-12-04), exactly
    half a window apart, at most 16 (a quarter apart read twice the windows, 2.34 ms a frame at 16
    fps on CI; spacing them to fill the gap left kicks between windows read 6 times weaker). The
    smoke judges the windows a frame reads (the frames plus one per 1024 samples they span) and the
    time in the machine's own unit (one window of the analysis's work), never milliseconds: CI's
    runners run at two speeds, 0.6-1.3 and 1.8-2.2 ms a frame for the same work (I0010). At 4 fps
    some false sections remain (5 of 36 groove runs in node, 31 before). In node, on 8 Wikimedia
    Commons recordings, a threshold raised with the frame step found 124, 90 and 36 of 201 sections
    at 16, 12 and 8 fps where main found 177, 176 and 170: do not raise the threshold.
- **Picture.**
  - The relative levels warm up with the sound (a quiet opening read 2-3x its normal).
  - The exposure reads loudness against the song's recent peak, held at -10 LUFS for the first
    30 s.
  - Sections turn the palette by up to 30 degrees.
  - A 10-minute session showed no leak: heap 7.3-7.9 MB, GL textures constant, 60 fps.

These lessons were offered back to algoglyph as its curated note
`music-analysis-from-sonic-playground` (branch `chore/knowledge-music-analysis` in
~/dev/algoglyph), with three plates they suggest: tempo-autocorrelation, key-profiles and
superflux-onsets.

## Round 2: tempo at metrical multiples, onsets by kind (2026-11-25)

Measured on the same eight recordings (the page, 75 s, 1-3 runs a recording, against one run of
95d6f38c on a machine at load 74), on pass 1's replayed novelty (r2 pass 1), and on synthetic hits
in the page.

- **Tempo.**
  - The candidate search and the relatives pick were replaced by one metrical rule: every lag of
    every range scores comb(L) + 0.5 comb(2L) + 0.5 comb(L/2), times the 120 bpm / 0.9 octave
    prior, and the best wins. An odd lag's half lies between two steps: the better of the two
    counts. Read one step short, drum and bass's 174 bpm (17.2 steps) fell from .92 to .55.
  - Octave-correct share of the locked frames on the page, before → after (two runs): techno
    .32 → .82 (166 still in 14-22% of its locked frames), dnb .14 → .84 (87 or 115 in 14%), rock
    1.00 → .98, hip-hop .99 → 1.00, jazz .77 → .79. Jazz locked in 12-27 s (26.6 before). Drum
    and bass locks only .18 of its frames: its true lag's comb, .07-.11, rarely passes the gates.
  - A first lock needs the ranges' shared support at 0.2, not 0.16. Replayed, Vivaldi's false
    lock fell from .14 to .08 of its frames and jazz's lock from .54 to .46. On the page Vivaldi
    locked .03 of its frames against .17, a piano .13 against .21, Beethoven .01 against 0.
  - The autocorrelation is computed to 8 x 40 steps, every lag the double's comb reads. Left at
    4 x 40, the comb averaged zeros in for every tempo under 150 bpm, 0.72 of itself at 75 bpm,
    and leaned the rule to the faster relative (a review). Replayed with the first-lock gate:
    techno .68 → .71, dnb .93 → .89, jazz .88 → .87, rock .97 and hip-hop 1.00 unchanged. A comb
    that stops at the last computed lag instead read dnb .75.
  - Known limit: a dotted-eighth riff low enough to share the kicks' range (a 110 Hz saw) builds
    its own hierarchy (3/4, 3/2 and 3 beats), and the rule reads 2/3 of the tempo there (83 for
    124). Adding half the bass range's score fixes it, and loses dnb (.93 → .60 replayed); the
    ranges' mean loses techno and dnb. A riff in the mids, as on the techno recording, reads right.
- **Onsets.**
  - Pass 1's misses (kicks 42%, snares 57%) were the sampler's, not the detector's. It read the
    envelope at 1 only, and ran before the analysis in 37% of frames, so it saw one decayed frame
    (0.92). Over 0.5, kicks were 100% found, snares 98%, clicks 97%.
  - The real defect was the kind. Every isolated kick also counted as a snare. Its spill into a
    few of the snare's bands, out of digital silence at -160 dB, rose the range's mean by the
    capped 24 dB.
  - Each band is now floored at the picture's floor before the range's mean. The lift over the
    last second still reads the unfloored level: floored, a quiet snare just after the mix fell
    18 dB was lost while the ceiling caught up.
  - Floored, a kick's fundamental and attack still lit the snare's 200-1100 Hz bands by 10-34 dB,
    a 5-7 dB rise of the mean. A snare must therefore also rise over its bands above 1 kHz.
    Isolated kicks rose there by 0.8 dB at most, isolated snares by 11-19, and a quiet snare on a
    kick in the mastered mix by 4-6. Asked only within 30 ms of a kick, it let through a kick
    whose own onset came a frame after its spill. A plain 30 ms veto would drop every snare on two
    and four.
  - A floor 20 dB lower brought the kick-as-snare back (3 of 5 kicks).
  - The kick's level, a mean power that silent bins add nothing to, stays unfloored: floored, the
    quiet half's kicks came late while the ceiling fell, and half of them missed their window.
  - Isolated kicks counted as snares: 5 of 5 in silence and 4 of 4 over a noise floor before,
    0 after. Every hit is still found, and the mastered mix keeps all its hits with 0 stray.
- **Latency.** The two-frame rise costs nothing. A kick fires on the first frame its attack
  reaches; a snare or a click fires one frame later, because its first frame lies under the
  picture's floor. About 45-60 ms is the stream and the 43 ms window.
- **Key.** A minor bias on near ties (.01-.03) changed no excerpt's key accuracy by more than .02.
  Techno's Bb for Bbm is no tie: replayed, Bbm leads by a median .12, so the hold (0.05 for 2 s),
  not the profiles, keeps the Bb that won first (inferred, not yet measured).
- **Snares and hats drawn.**
  - The map had one impulse, on a beat or a kick. It now has two more:
    - `m.snap`, a latched snare impulse: about half a kick, decaying over 0.1 s, skipped within
      60 ms of a punch, and counted as a flash;
    - `m.shimmer`, a hat glint decaying over 0.07 s. It is not counted as a flash, so modes draw
      it as scattered light scaled by the flash gain.
  - A snare now moves all 25 modes on its own (20 before). The kick stays strongest: 25-58 ms
    from sound to frame. ripple's snare ring still takes 125 ms.
- **The flash governor counts events, and beat-locked brightness got past it.** starlane's
  streaks grew with the beat's pulse and the speed, unmetered: 3-4 flashes a second at 175 bpm,
  react 2. Everything that brightens on a beat is now multiplied by the flash gain: 0-2 a second.
- **A picture can't fix what the analysis gets wrong.** Bisected with hybrid file sets (one old
  file into a newer build), fold's and moire's drift against steady techno came from the analysis
  of 6487bee3:
  - the tempo flicked between metrical relatives (125, 166, 66, 79);
  - a new section was announced in a steady drop.
  Every mode's pace follows both. Easing the map's rate over 2 s recovered fold (+.33 to
  +.52-.66); moire waits on the tempo.
- **One 40 s run is not a measurement.** Its r(motion, loudness) varies by about +-.3 from run to
  run (veil .36-.73, choir .31-.72 across the same revisions). Repeat runs before calling a
  regression.
- **A kaleidoscope shows one wedge.** What is drawn outside the wedge it mirrors is never seen.
  prism's orbs landed there by chance, so its brightness fell when it was loud (0.84x). Folded
  into the wedge and lit by the loudness, it is now 1.85-2.04x.
- **Smoke windows.**
  - A window set against musicMic's scheduled times needs about 100 ms for the pipeline.
  - An event test must keep hats out of both of its windows.
  - A window locked to the detection lets any mode driven by the spectrum pass.

## Round 2, pass 2: the tempo's currency, partials, and the analysis's own clock (2026-11-25)

Measured on pass 2's replica (its logged novelty and chroma of the eight recordings, three runs
each, which agrees with the page estimate for estimate), on an offline replica of the chroma
from the recordings themselves, and on the page.

- **A lock is kept in the currency it was won in.** The keep rule held a tempo while the ranges'
  mean comb at its lag stayed at 0.8 of the best lag's plain comb. On techno, the mids riff's
  166 bpm won 17-22 s, and the keep then held it to 32 s while the highs' 124 had the best
  metrical score again. A held tempo now stays only while its own best metrical score times the
  prior is at least 0.9 of the best lag's (TEMPO_CURRENCY).
  - Replayed: techno octave-correct .78 → .92 of its locked time (locked .97 → .86: it lets go
    of 166 and waits for 124 to pass the gates). No other excerpt moved by more than .001, and
    the false locks of Vivaldi, a piano and Beethoven are unchanged. Any share from .85 to .95
    gives the same within .007; below .8 it holds 166 again.
  - On the page (tower, 75 s, two runs against pass 2's three): techno .78 → .91 octave-correct,
    166 in .21 → 0 of its frames, locked .97 → .86; hip-hop 1.00, jazz .85 → .82. One dnb run
    read 87 for 3.6 s (.75) and one rock run 149 for 3.6 s (.94), which the replica of the old
    novelty does not show: watch them in the next pass. False locks: Vivaldi .08 → .11, a piano
    .13 → .11, Beethoven .01 → 0.
  - A relative hysteresis (switch only when the challenger beats the lock by a margin) does not
    help: a margin of .1 gives .83, a margin of 1 or more .40.
  - The rule reads both ways. A riff that resets every bar (3+3+3+3+3+1 sixteenths) never takes
    the tempo; a riff on every dotted eighth with nothing else reads 83 (2/3), and its 83 keeps
    the metrical support of 4 beats (72 steps = 3 beats of 124 = 4 of its notes), so once the
    beat is back the new rule held 83 longer than the old one. A section without the riff's
    harmonics in the highs is what lets go.
- **The partials of a lower peak are not worth discounting on these recordings.** Discounting a
  peak within 30 cents of the 3rd or 5th partial of a stronger lower peak (offline replica:
  chroma r .96-.997 against the page's, key agreement .95-1.00) raised techno's key match only
  .58 → .62 and cost rock .85 → .09 and hip-hop .50 → .21. The 5th alone: techno .61, hip-hop
  .30; only from a fundamental under 150 Hz: techno .59, everything else within .01. No variant
  met the bar (techno better, no excerpt down more than .02 or up more than 1 change a minute),
  so the chroma is unchanged.
  - The discount does move the mode: over the whole excerpt it widened Bbm's lead over Bb from
    .06 to .17. Techno's problem is its first 33 s, which read Bb major on any chroma.
  - The reference is librosa's chroma, which counts partials too. Where a key is made by a
    partial (hip-hop's A# of F# major, rock's fifths), removing partials moves away from the
    reference without being known to be wrong. Judge a partial model on recordings with a key
    known from a score, not against another chroma.
- **The analysis runs on its own clock.** It ran in the pictures' frames:
  - Reduced motion draws at 24 fps (20 in practice), and the analysis with it: at 175 bpm with
    a kick on every beat it found 3 of 12 kicks in 4 s and read 100 bpm, against 88 in motion.
    It now has its own animation frames while a stream is heard and a picture read it within
    half a second, and reads 88 under reduced motion as in motion.
  - Each step was capped at 0.1 s, and the detectors restarted after a gap of 250 ms. Below 10
    fps the averages ran slower than real time (40% at 4 fps), and the key could not turn from C
    to F# within 8 s: fold's harmony check failed the deploy of c185ee71 on CI's software GPU.
    A step is now the real time passed, and only a gap of over a second restarts the detectors
    and counts as one ordinary frame. The page's clock is used, not the audio clock, which
    advances in blocks: some frames would read a step of 0.
  - A.dt stays the picture's step (since the last frame that picture read; each picture is a
    reader of its own since the integration below), and a beat found in a frame no picture drew
    is kept for the next one that does. Its cap rose from 0.1 to 0.3 s:
    the pictures ease to the key's hue over 3 s on A.dt, and with every frame capped at 0.1 s
    that ran at 40% at 4 fps. The whole WebGL music block at a capped 4 fps then failed the
    harmony check in 9 of 15 modes, 3 with the cap at 0.3 (ember, whirlpool, silk). A key turns
    in the analysis within 8 s at 4 fps now; the smoke checks it with every animation frame of
    the page held to 4 a second (the `capFrames` hold SMOKE_FPS uses).
  - At a capped 15 fps the mastered mix, the hip-hop tempo and the beat-phase checks fail on
    c185ee71 as after this change: a frame-sampled analyser misses about half the hits there,
    and hip-hop never locks. Frame-sampled onsets need about 30 fps; a lower rate would need
    the onsets from an AudioWorklet.
- **175 bpm with a kick on every beat reads 88.** Not a defect of the frame rate: the metrical
  rule scores a lag with half its double and half its half. For 175 (17.1 steps) the half is a
  sub-beat with little support, for 88 (34.3 steps) the half is the beat itself, and the prior
  puts 88 nearer 120 (.46 octave against .54). The rule meets this only where both octaves lie in
  75-176 bpm, that is for tempi of 150-176; drum and bass at 174 reads right because its kicks are
  not on every beat.

## CI frame rates: everything by the clock (2026-11-28)

Three Pages runs on main (45510132696, 45530126652, 45641413542) failed on visualiser checks
only, each on another one, while the local verify passed: CI draws with SwiftShader at 4-44 fps,
a Mac's Chrome at 60. Every failure was a time constant counted in frames or a check that judged
in frames. Reproduced with `SMOKE_FPS=<n>` (test/e2e/smoke.cjs holds requestAnimationFrame to n
a second), `SMOKE_ONLY=<regex>` (one labelled part of the smoke: `viz gl-music`, `viz flashes`,
`player viz-reset`, `viz`, `site`) and `SMOKE_ANGLE`; c185ee71 failed both CI checks locally.

- **The analysis stepped at most 0.1 s and restarted its detectors after 250 ms.** At 4 fps its
  averages ran at 40% of real time: after a C to F# change the key had not turned at 8.5 s, and
  fold, the heaviest mode, failed its harmony check on CI. The step is now the real time passed
  (a gap of over 1 s restarts the detectors), the pictures' step capped at 0.3 s. Probed: the key
  turns 6 s after the change at 4 fps as at 60, in every WebGL mode 5.5-6.5 s.
- **The WebGL clocks stopped at 0.1 s a frame, and the feedback modes' frame factor `uFr` at 3
  sixtieths.** At 4 fps (15 sixtieths) a trail held the last key's colour five times as long:
  ember and silk then missed the key change. Both follow the clock now (0.3 s). At a capped 4
  fps the harmony check passes in 15 of 15 modes (13 of 15 on c185ee71, the key turning late,
  and 11-13 with the analysis's step fixed alone).
- **starlane faded its trails by 0.38 a frame.** A streak's length follows the frame's time, so
  at 44 fps the field held more light and each surge swung harder. It fades by 0.38 a sixtieth.
- **The harmony check judged 8 s after the chord.** The key turns after 5.5-6.5 s at any rate
  and the palette eases over 3 s, while the section that starts with the new key turns the
  palette by up to 30 degrees either way: hyperloop, ember and silk read 0.04-0.09 round the
  wheel in some runs, 0.2-0.45 in others. It now judges after 10 s.
- **The flash check counted a transition over three frames,** 50 ms at 60 fps and 68 ms at 44,
  where it took in more of each punch's decay: 14 flash pairs in 30 s against 4 over 50 ms. A
  transition is now a swing within 50 ms (at least one frame).
- **The analysis lost kicks below 60 fps, and with them the flash limit.** A kick's attack fell
  across two frames and rose in two halves, each under the threshold: of 58 kicks at 175 bpm it
  found 59, 48 and 44 at 60, 44 and 30 fps (an echo at 60). The flash governor counts the kicks
  it hears; between missed ones its gain came back to 0.9 and the next punches flashed at full
  light, 3-4 times a second at 44 fps (that governor counted events; the integration below
  replaced it by a meter of the picture). Below 50 fps (the analysis's mean step over 20 ms) an
  onset is now also judged on the rise from the lowest level of the last 80 ms: 58, 53 and 54 found at
  60, 44 and 30 fps, the gain held at 0.31-0.36 as at 60 fps. At 60 fps the rule found a loud
  room's noise a kick 7 times in 8 s instead of 2, so it stays off there. Cutting the third flash
  on its own frame instead (no 50 ms ease) did not help: 2-4 at worst either way.
- **Known limits.** At 15 fps the frame-sampled analysis finds 12 of 58 kicks: onsets below 30
  fps need an AudioWorklet. At a capped 4 fps tidal and reef fail "moves with the music" before
  and after these changes (the picture drawn at a quarter of its resolution there); CI's runner
  draws them faster and passes.

## Round 2 pass 2 integrated with the clock (2026-11-29)

Round 2 pass 2 (36b26be3, left uncommitted on 2026-11-25) was rescued and merged onto ce0cfd84's
real-time step ([[owner-answers-2026-11-29-r2p2]]). Both had fixed the 0.1 s step cap, each its own way;
the merge keeps one mechanism each, after an independent review of the rescued work.

- **One design per mechanism.**
  - The analysis step is ce0cfd84's: the real time passed, a gap over a second restarts the
    detectors, and `dsp.step` (the mean step) turns the 80 ms low-history onset rule on below
    50 fps. Its history is a ring of five levels, not an array allocated every frame.
  - The analysis frames are pass 2's: its own animation frames while a stream is heard, so a
    picture drawn below the page's rate (reduced motion draws at 24 fps) is analysed at the page's.
  - The pictures' step and beat are per reader (`SonicAudio.reader()`, one per sketch): A.dt is
    the time since that reader last read, capped at 0.3 s, and A.beat is true on that reader's
    first frame after a kick. Pass 2's single shared step halved the second sketch's step in a
    frame, and its shared beat flag was used up by the first reader.
  - The WebGL clocks and `uFr` are ce0cfd84's (0.3 s, uncapped `uFr`), also on chrome's and
    choir's new snare turns.
  - Flash safety is pass 2's meter of the picture, not the count of events (below).
  - The smoke's frame-rate tools are ce0cfd84's `SMOKE_FPS` hold (`capFrames`) and `part()`
    labels; pass 2's own 4 fps hold is that hold now, and its new parts are labelled
    `viz analysis`, `viz flashes` and `viz scale`.
- **The flash meter (static/js/viz-map.js).** Each picture's frame is read back as a grid of 64
  cells along its longer side (WebGL: blitted, mipmapped to a box filter and read through a
  pixel-pack buffer and a fence two frames later; p5: drawn at 4 px a cell into an atlas and read
  every second frame), each cell's relative luminance a signal and each 10-degree field's mean
  another. A transition is a swing of 0.1 whose darker state is below 0.8; the concurrent reading
  counts a quarter of a field swinging the same way within 50 ms (time, not frames), the field
  reading the field's mean. The governor reads WCAG's own count (six transitions of 0.1 in a second
  are three flashes, the limit) and acts graded and early, as the count of events before it did: the
  impulses' share of brightness is full below half the limit and eases to 0.2 at it (50 ms down, 0.6
  s back), and above react 1 it falls as react rises, so react raises an impulse's drive, not its
  light. At the limit a backstop cuts the music's whole fast swing within 0.1 s (back over 2 s once
  four or fewer remain), and what still flashes after that cut (a transition counted after it, or
  six within a second wholly after it) is dimmed by an output gain down to 0.35. The depth scales
  the relative levels, the beat shapes, the impulses, the onset envelopes, the waveform and the
  spectrum the modes see, and the react and speed controls they read; the exposure moves at most 0.6
  a second while governed and until it has caught up after. A frame smaller than the grid is refused
  (the tests had fed 32x24 bytes to a 64x48 grid, two thirds NaN, so the field reading never
  counted). A mode change meters the new picture afresh and lets the governor go.
  - Pass 2 cut the whole swing at five transitions of 0.08, a margin. At 124 bpm (a kick on
    every beat, a snare on two and four, react 1) that held 9 of 15 WebGL modes: tidal moved 0.023
    a cell against 0.070 on main, prism 0.083 against 0.200, hyperloop sat at depth 0 and gain
    0.52, and flux, pocket, starlane, ripple and swarm read 0.15-0.6 of their light, so main's look
    checks failed. Cut only at the limit, the meter's lag let the impulses past it at 175 bpm,
    react 3 and density 2 (tidal and starlane 6 flashes a second, choir 5). Dimmed on the count
    alone (the second of transitions that made the cut), every governed picture darkened, and
    prism was darker loud than quiet: the gain now waits for a flash after the cut.
- **The snares drawn as motion.** Pass 2 found snares that moved nothing (a change 0.70-1.18x
  the change before them) and gave tower, pocket, veil, hyperloop, chrome, tidal, fold and reef a
  snare motion of its own (a lean, a hop, a gust, a kink, a bell, a roll, a refold, a surge), each
  thrown to the other side on each snare: the side is latched at the snare's onset (`uSide` in
  WebGL), not read from the beat count, which turned it mid-envelope where a snare fell off the
  grid. kaleido's snare step is a quarter sector and choir's and ember's snare half what they were:
  the snare moved them as much as the kick or more (kaleido 1.57x the change before a snare
  against the kick's 1.03x on techno, ember's fire 2.03x the kick's on rock, choir 1.24x against
  1.25x).
- **Throws eased in, not jumped.** A one-frame jump on each beat put 65-69% of mercury's and 66% of
  reef's motion above 8 Hz. The kick's throw now eases in over 50 ms from its onset (`uHit`), the
  beat's pulse over the first tenth of its phase; pass 2 gated both on the phase, which threw a
  kick just before the wrap at once and took it back at the wrap.
- **More counts by the clock** (from a read-only analysis of the low-rate failures, its numbers
  from an offline Node harness and contended runs; folded in here, then measured in the page):
  - tidal's history takes a row every sixtieth of a second, the rows of a long frame eased from
    the last spectrum (a row a frame held 16 s of it at 4 fps); reef's reaction steps by the
    clock, at most 64 a frame;
  - the flux, the centroid and the clock source's bars ease by a share a sixtieth of a second,
    the section rows keep a 0.25 s cadence (`st.at += 0.25`), and the loudness ring the dynamics
    read holds 512 frames (256 held 2.1 s of its 3 s on a 120 Hz display);
  - the smoke's checks sample by time: the glow waits for three drawn frames, the bass jump
    counts only kicks with a frame in both windows, the clock's bar and the stereo phases allow
    for the frames a low rate gives.
  - An onset reader of its own (a second AnalyserNode replaying the skipped steps, 36 of 36 kicks
    at 4 fps offline) is the next step, not taken here: below 30 fps the onset checks stay notes.
- **One gate for the frame rate (test/e2e/smoke.cjs `judgeAtRate`).** Every visualiser check whose
  verdict depends on the rate goes through it: judged at its minimum rate (30 by default, 55 for
  the GL scale's step up, 18 for pictures drawn under reduced motion), a note below it, never a
  pass. test/test_smoke_rates.py refuses a comparison of a measured rate anywhere else; before the
  helper it named 11 such gates, each in its own words.
- **The WebGL scale steps back up.** A frame was calm below 0.7 of the budget, 15.75 ms, under a
  60 Hz frame, so the scale only ever stepped down (seven modes at 0.38-0.47 while running at 60
  fps). Calm is now below 1.11 of the frame rate's frame or 0.7 of the budget (18.5 ms at 60 fps,
  about 54 fps), a step up that cannot hold waits twice as long,
  and a phone keeps 0.58 unless frames are truly slow. A slower renderer (CI's) never steps up, so
  the smoke judges that half at 55 fps or more.
