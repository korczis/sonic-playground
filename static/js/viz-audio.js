// The sound the visualiser follows (static/js/visualizer.js reads it): where it comes from and what
// is heard in it, once per frame, for every picture on the page.
//
// Where the sound comes from. The player is a YouTube iframe on another origin, so the page
// cannot read its audio; the browser hands it over only when the reader agrees:
//   tab    the reader shares this tab with its audio (getDisplayMedia); the picture follows the
//          music exactly. Chrome and Edge on a computer. Only when the reader picks it by name:
//          never the default, never from a link or a remembered state (ADR 0009).
//   system the reader shares the whole screen with the computer's sound (getDisplayMedia with
//          systemAudio), where the browser offers it (Chromium on Windows and ChromeOS, on macOS
//          from 14.2): the picture follows everything the computer plays.
//   device an audio input the reader picks (getUserMedia with its exact deviceId): a loopback
//          device such as BlackHole carries what the computer plays, with no tab to share and no
//          microphone on. A loopback chosen once starts again by itself on a later visit while the
//          browser already allows it (resume); nothing else ever starts without a click.
//   mic    the microphone (getUserMedia); the picture follows the sound in the room. Phones too.
//   clock  no audio: the picture follows the player's state and time only (moving at 120 bpm
//          while it plays, resting while it is paused), and says so.
//
// Whatever the source, only its analysis exists: nothing is recorded, stored or sent anywhere, the
// sound is never played back, and a shared screen's picture is stopped as it arrives (ADR 0009).
//
// What is heard: 48 log-spaced bands in dB with automatic gain, the waveform, the level and three
// ranges, onsets of the kick, snare and hi-hat ranges (the rise of each range's level over an
// adaptive threshold) as decaying envelopes, the overall novelty and the spectral centroid, a
// tempo from the kicks' intervals with the position in the beat, and the loudness of the last
// seconds (SonicVizAnalysis in types/sonic.d.ts). Every mode is a function of these features and
// of its parameters.
//
// Beyond the bands and the onsets, the musical dimensions a picture can follow, each clamped to
// a documented range (types/sonic.d.ts) and smoothed so it does not flicker:
//   stereo     balance and width from the two channels (a mono source reads as 0 and 0), and
//              each channel's own waveform (an X-Y oscilloscope draws the one against the other);
//   pitch      a 12-class chroma from a longer window, its dominant class, and the triad (key or
//              chord colour) the last second matches, which changes only after holding 0.8 s;
//   timbre     spectral flatness, the 85% rolloff and the brightness (the share above 1.5 kHz);
//   loudness   an approximate K-weighted loudness (ITU BS.1770 filters, EBU's 0.4 s window) and
//              the dynamics, the loudest moment of the last 3 s over its mean;
//   rhythm     the position in a 4/4 bar (3/4 is not told apart) whose first beat is the beat the
//              kicks accent most, and an envelope on that downbeat;
//   structure  the contrast of the last 3 s with the 6 s before them, which counts a new section
//              and raises a decaying `change` when the music moves on, at most every 6 s.
// The clock hears no sound: it has no pitch (the chroma stays flat at 0), no stereo, flatness,
// dynamics or novelty; its loudness and timbre are read from its own bands and its bar runs at
// 120 bpm with the downbeat on every fourth beat.
// The snapshot's `cost` is the mean milliseconds a frame's analysis takes, `frames` the frames it
// analysed and `windows` the windows it read between them, both counted since the page opened (the
// e2e test reads them).
(function () {
  'use strict';
  var html = document.documentElement;
  var BANDS = 48;
  var reduced = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  /** @type {(() => void)[]} */
  var listeners = [];
  function changed() { listeners.forEach(function (fn) { fn(); }); }

  /** @type {SonicVizAnalysis} */
  var A = {
    bands: new Float32Array(BANDS), wave: new Float32Array(256),
    waveL: new Float32Array(256), waveR: new Float32Array(256),
    level: 0, bass: 0, mid: 0, high: 0, kick: 0, snare: 0, hat: 0, beat: false,
    flux: 0, centroid: 0, bpm: 0, phase: 0, energy: 0, t: 0, dt: 1 / 60, source: 'clock',
    balance: 0, width: 0, chroma: new Float32Array(12), pitch: 0, key: 0, minor: 0, keyStrength: 0,
    flatness: 0, rolloff: 0, brightness: 0, loudness: 0, dynamics: 0, bar: 0, downbeat: 0,
    novelty: 0, section: 0, change: 0,
  };
  var audio = {
    ctx: /** @type {AudioContext | null} */ (null), analyser: /** @type {AnalyserNode | null} */ (null),
    stream: /** @type {MediaStream | null} */ (null), freq: new Float32Array(0), time: new Float32Array(0),
    kind: /** @type {SonicAudioSource} */ ('clock'), edges: /** @type {number[]} */ ([]),
    device: /** @type {{id: string, label: string} | null} */ (null),
    src: /** @type {MediaStreamAudioSourceNode | null} */ (null), request: 0,
    // Each bin's power (linear), read once a frame by the bands, the kick and the timbre.
    power: new Float32Array(0),
    // The pitch: a longer window, its bins from 80 Hz to 5 kHz (ca..cz) and their width in Hz.
    pitch: /** @type {AnalyserNode | null} */ (null),
    span: /** @type {AnalyserNode | null} */ (null),
    long: new Float32Array(0), cfreq: new Float32Array(0), ca: 1, cz: 2, chz: 1,
    // The two channels, K-weighted: balance, width and loudness.
    left: /** @type {AnalyserNode | null} */ (null),
    right: /** @type {AnalyserNode | null} */ (null),
    l: new Float32Array(0), r: new Float32Array(0), bright: 1,
  };
  // Band i spans 40 * 400^(i/48) to 40 * 400^((i+1)/48) Hz: log-spaced from 40 Hz to 16 kHz.
  function bandOf(hz) { return Math.round(Math.log(hz / 40) / Math.log(400) * BANDS); }
  // The ranges every mode reads: the bass up to 180 Hz, the mids to 3.6 kHz, the highs above.
  var BASS_END = bandOf(180);
  var MID_END = bandOf(3600);
  // The clock's brightness reads its bands above 1.5 kHz.
  var BRIGHT = bandOf(1500);
  // The picture spans RANGE dB below the loudest band of the last seconds. TILT dB per octave
  // around 1 kHz evens out music's falling spectrum, as an analyser's slope does, so the treble
  // moves as visibly as the bass.
  var RANGE = 40;
  var TILT = 3;
  var tilt = new Float32Array(BANDS);
  for (var ti = 0; ti < BANDS; ti++) tilt[ti] = TILT * Math.log2(40 * Math.pow(400, (ti + 0.5) / BANDS) / 1000);
  // The loudness maps -54 to 0 LUFS onto 0..1: a quiet room to beyond the loudest master (a
  // brickwalled track measured -3 LUFS here and saturated a top at -6, 2026-11-24). The picture's
  // exposure reads it against the song's own recent peak (static/js/viz-map.js).
  var LOUD_FLOOR = -54;
  var LOUD_TOP = 0;
  // The structure: one feature row every 0.25 s (8 broad band groups, so a change of chord moves
  // little; the loudness, the flatness, the brightness), 36 rows (9 s): the last 12 rows (3 s)
  // against the 24 (6 s) before them.
  var GROUPS = 8;
  var ROW = GROUPS + 3;
  var ROWS = 36;
  var RECENT = 12;
  /** @param {number} x */
  function unit(x) { return Math.max(0, Math.min(1, x)); }
  // An onset detector per range. Its level is the mean power of every FFT bin in the range, in dB:
  // one figure over all the range's bins, so a quiet room's noise averages out where a narrow band
  // of one or two bins would jump by several dB from frame to frame. An onset is a rise of that
  // level over the last 25-40 ms (one frame at 30 fps, two at 60, since the 43 ms FFT window
  // spreads an attack over every frame it overlaps) above an adaptive threshold, the rises'
  // running mean plus `k` standard deviations plus `min` dB, with the level `lift` dB above its
  // own average of the last second, at most one onset per `gap` seconds; its envelope decays with
  // `tau`. In dB a kick over a sustained bass line is a rise like any other. The earlier analysis
  // read 8-bit levels clipped at -20 dB, whose loudest bands were pinned at the top and never
  // rose: on a mastered mix it found none of 25 kicks and no tempo (measured 2026-11-22).
  function detector(fromHz, toHz, gap, tau) {
    return { from: fromHz, to: toHz, lo: bandOf(fromHz), hi: bandOf(toHz), a: 1, z: 2, gap: gap, tau: tau,
      bins: false, k: 1.5, min: 1.2, lift: 0, level: -200, prev: -200, lag: -200, slow: -200,
      mean: 0, vari: 1, last: -10, split: 0, topPrev: -200, topLag: -200,
      // The last five levels and their times, a ring (the rise from the lowest of the last 80 ms).
      lowT: new Float64Array(5), lowL: new Float64Array(5), lowAt: 0, lowN: 0,
      // When the last frame was analysed (s).
      prevT: -1 };
  }
  var dsp = {
    db: new Float32Array(BANDS), prevDb: new Float32Array(BANDS), primed: false, ceil: -30,
    prev: new Float32Array(BANDS),
    // The kick's lift and threshold are measured: a kick of a mastered mix rises 9-12 dB within
    // 33 ms and stands 7-12 dB above the last second of its range; a room's noise stands less than
    // 6 dB above it 99 times in 100 (2026-11-22). The kick reads its
    // bins' power: its range has only a handful, and their mean power is the steadiest figure; the
    // snare and the hats read their bands equally, so a loud bin (a kick's tail, the bass line)
    // does not decide their level.
    kick: Object.assign(detector(40, 150, 0.22, 0.16), { bins: true, k: 2.5, lift: 6 }),
    // A kick's own sound reaches the snare's lower bands: its fundamental's leakage and its
    // attack lit 200-1100 Hz 10-34 dB above the floor, and the range's mean rose 5-7 dB on every
    // isolated kick, where a snare rose 14-16 (r2, 2026-11-25). A snare must also rise over its
    // bands above 1 kHz (`split`), which isolated kicks raised by 0.8 dB at most and isolated
    // snares by 11-19 (a quiet snare on a kick in a mix by 4-6). Asked only within 30 ms after a
    // kick, it let a kick through whose own onset came a frame after its spill; ignoring the
    // snare near a kick would drop every snare on two and four.
    snare: Object.assign(detector(200, 5000, 0.14, 0.12), { lift: 2, split: bandOf(1000) }),
    hat: detector(6500, 16000, 0.08, 0.06),
    period: 0.5, lastKick: -10, lastAny: -10, beatPhase: 0, offKicks: 0, weak: 0, steady: 0, median: 0, tempoConf: 0, tempoAt: -10,
    nov: [new Float32Array(400), new Float32Array(400), new Float32Array(400)], novX: new Float32Array(400),
    acf: [new Float32Array(400), new Float32Array(400), new Float32Array(400)], novBin: -1, novFill: 0,
    novLast: [0, 0, 0], novCount: 0, heardAt: -1, rises: [0, 0, 0],
    onsets: /** @type {{name: string, t: number}[]} */ ([]),
    clock: { playing: false, base: 0, at: 0, beat: -1, half: -1 },
    // The pitch: the raw chroma of this frame, its slow mean (about a second), the loudest peak of
    // the last frame, the triad held (0-23) and the one that would replace it, held for how long.
    raw: new Float32Array(12), slow: new Float32Array(12), keyChroma: new Float32Array(12), ctop: -110, key: 0, cand: -1, candT: 0,
    // The loudness: the mean square (EBU's 0.4 s), in LUFS, and each frame's for the dynamics.
    ms: 1e-7, lufs: -70, dynDb: 0,
    // 512 frames: 3 s at up to 170 fps (256 held only 2.1 s of it on a 120 Hz display).
    hist: { ms: new Float32Array(512), t: new Float32Array(512).fill(-100), i: 0 },
    // The bar: the beat of the last kick on the grid (0-3), when it was, which beat is the
    // downbeat, each beat's accent (dB above the kicks' mean) and the accent being measured.
    beatN: 0, beatAt: -10, down: 0, acc: [0, 0, 0, 0], accMean: -200, downLast: -10,
    accent: { slot: 0, peak: -200, until: 0 },
    cost: 0, frames: 0, windows: 0,
    // The analysis's mean step over about half a second (s).
    step: 1 / 60,
    // The structure: the rows, the row being summed, the novelty's usual level, the last section.
    st: { ring: new Float32Array(ROW * ROWS), sum: new Float32Array(ROW), n: 0, at: -10, i: 0,
      filled: 0, sectionAt: -10 },
    // The structure's spectrum between slow frames (between).
    gap: { on: false, bands: new Float32Array(BANDS), brightness: 0, ceil: -30,
      db: new Float32Array(BANDS), power: new Float64Array(1024), re: new Float64Array(2048),
      im: new Float64Array(2048) },
    phRow: new Float64Array(6),
    ph: { n: 0, since: -10, mean: new Float64Array(6), m2: new Float64Array(6), up: new Float64Array(6),
      upMin: new Float64Array(6), down: new Float64Array(6), downMax: new Float64Array(6) },
  };

  function playing() { return html.getAttribute('data-player-state') === 'playing'; }

  // The player saves its time every few seconds; between saves the clock runs on its own.
  function syncClock() {
    var now = performance.now() / 1000;
    var on = playing();
    var t = 0;
    try { t = window.SonicPlayer ? window.SonicPlayer.state().time || 0 : 0; } catch (e) { t = 0; }
    var c = dsp.clock;
    if (on !== c.playing || Math.abs(t - clockTime()) > 6) {
      dsp.clock = { playing: on, base: on ? t : clockTime(), at: now, beat: c.beat, half: c.half };
    }
  }
  function clockTime() {
    var c = dsp.clock;
    return c.playing ? c.base + (performance.now() / 1000 - c.at) : c.base;
  }

  /** Stop listening and return to the clock. */
  function stopAudio() {
    // A request still on its way loses to this one (see the request token in listen).
    audio.request += 1;
    if (audio.stream) audio.stream.getTracks().forEach(function (tr) { tr.stop(); });
    // The graph is let go and the audio thread rests until the next source.
    if (audio.src) audio.src.disconnect();
    audio.src = null;
    if (audio.ctx && audio.ctx.state === 'running') audio.ctx.suspend();
    audio.stream = null;
    audio.analyser = audio.pitch = audio.span = audio.left = audio.right = null;
    audio.kind = 'clock';
    audio.device = null;
    dsp.steady = 0;
    dsp.median = 0;
    dsp.novBin = -1;
    dsp.novFill = 0;
    dsp.heardAt = -1;
    dsp.primed = false;
    A.bpm = 0;
    changed();
  }

  /** The FFT bins [first, end) of every band, flat. */
  function bandEdges(bins, nyquist) {
    var out = [];
    for (var i = 0; i < BANDS; i++) {
      var a = Math.max(1, Math.floor(40 * Math.pow(400, i / BANDS) / nyquist * bins));
      var z = Math.max(a + 1, Math.ceil(40 * Math.pow(400, (i + 1) / BANDS) / nyquist * bins));
      out.push(Math.min(a, bins - 1), Math.min(z, bins));
    }
    return out;
  }

  /**
   * Listen to a source; a 'device' names its input. Every source is the sound as it is: no echo
   * cancellation, noise suppression or automatic gain, which would flatten the very dynamics the
   * picture follows.
   * @param {'tab' | 'system' | 'device' | 'mic'} kind @param {string} [id] the input of 'device'
   */
  function listen(kind, id) {
    var md = navigator.mediaDevices;
    if (!md) return Promise.reject(new Error('unsupported'));
    if (kind === 'device' && !id) return Promise.reject(new Error('no-device'));
    var raw = { echoCancellation: false, noiseSuppression: false, autoGainControl: false };
    // This tab, offered first; or the whole screen, offered first, with the computer's sound.
    var screen = kind === 'tab'
      ? { video: true, audio: raw, preferCurrentTab: true, selfBrowserSurface: 'include' }
      : { video: { displaySurface: 'monitor' }, audio: raw, systemAudio: 'include', selfBrowserSurface: 'exclude' };
    var ask = kind === 'tab' || kind === 'system'
      ? (md.getDisplayMedia ? md.getDisplayMedia(/** @type {any} */ (screen))
        : Promise.reject(new Error('unsupported')))
      : md.getUserMedia({ audio: kind === 'device' ? Object.assign({ deviceId: { exact: id } }, raw) : raw });
    // The last request wins, not the last to be granted: a pick, a "don't listen" or a remembered
    // device's start made while an earlier request waits (a picker open, a slow device) makes
    // that earlier one stop its stream when it arrives (a review, 2026-11-23).
    var mine = ++audio.request;
    return ask.then(function (stream) {
      if (mine !== audio.request) {
        stream.getTracks().forEach(function (tr) { tr.stop(); });
        return;
      }
      if (!stream.getAudioTracks().length) {
        stream.getTracks().forEach(function (tr) { tr.stop(); });
        throw new Error('no-audio');
      }
      // Only the sound is wanted; the shared picture is dropped at once.
      stream.getVideoTracks().forEach(function (tr) { tr.stop(); });
      if (audio.stream) audio.stream.getTracks().forEach(function (tr) { tr.stop(); });
      var AC = window.AudioContext || /** @type {any} */ (window).webkitAudioContext;
      var ctx = audio.ctx = audio.ctx || new AC();
      if (ctx.state === 'suspended') ctx.resume();
      var an = ctx.createAnalyser();
      an.fftSize = 2048;
      // No smoothing in the analyser: the onsets read the raw spectrum; the picture smooths each
      // band itself, quickly up and slowly down (fromAudio).
      an.smoothingTimeConstant = 0;
      if (audio.src) audio.src.disconnect();
      var src = audio.src = ctx.createMediaStreamSource(stream);
      src.connect(an);
      audio.analyser = an;
      audio.freq = new Float32Array(an.frequencyBinCount);
      audio.power = new Float32Array(an.frequencyBinCount);
      audio.time = new Float32Array(an.fftSize);
      audio.edges = bandEdges(an.frequencyBinCount, ctx.sampleRate / 2);
      audio.bright = Math.round(1500 / (ctx.sampleRate / an.fftSize));
      // The pitch reads a window four times longer (170 ms at 48 kHz, 6 Hz a bin), so the
      // semitones of the low notes are told apart; only its bins up to 5 kHz are copied.
      var pa = ctx.createAnalyser();
      pa.fftSize = 8192;
      pa.smoothingTimeConstant = 0;
      src.connect(pa);
      audio.pitch = pa;
      // The last 680 ms as they are (the most an analyser keeps), for the structure's windows
      // between slow frames.
      var span = ctx.createAnalyser();
      span.fftSize = 32768;
      src.connect(span);
      audio.span = span;
      audio.long = new Float32Array(span.fftSize);
      audio.chz = ctx.sampleRate / pa.fftSize;
      audio.ca = Math.round(80 / audio.chz);
      audio.cz = Math.round(5000 / audio.chz);
      audio.cfreq = new Float32Array(audio.cz + 1);
      // The two channels through the K-weighting of ITU BS.1770 (a high-pass at 38 Hz, a 4 dB
      // shelf above 1.5 kHz), after an up-mix that puts a mono source on both, so a microphone
      // reads as centred and narrow rather than hard left.
      var up = ctx.createGain();
      up.channelCount = 2;
      up.channelCountMode = 'explicit';
      up.channelInterpretation = 'speakers';
      var hp = ctx.createBiquadFilter();
      hp.type = 'highpass'; hp.frequency.value = 38; hp.Q.value = 0.5;
      var shelf = ctx.createBiquadFilter();
      shelf.type = 'highshelf'; shelf.frequency.value = 1500; shelf.gain.value = 4;
      var split = ctx.createChannelSplitter(2);
      src.connect(up).connect(hp).connect(shelf).connect(split);
      audio.left = ctx.createAnalyser();
      audio.right = ctx.createAnalyser();
      split.connect(audio.left, 0);
      split.connect(audio.right, 1);
      audio.l = new Float32Array(audio.left.fftSize);
      audio.r = new Float32Array(audio.right.fftSize);
      dsp.st.filled = dsp.st.n = 0;
      dsp.ph.n = 0;
      dsp.ph.since = performance.now() / 1000;
      dsp.st.sum.fill(0);
      [dsp.kick, dsp.snare, dsp.hat].forEach(function (d) {
        var bins = an.frequencyBinCount;
        var hz = ctx.sampleRate / 2 / bins;
        d.a = Math.min(bins - 1, Math.max(1, Math.round(d.from / hz)));
        d.z = Math.max(d.a + 1, Math.min(bins, Math.round(d.to / hz)));
      });
      audio.stream = stream;
      audio.kind = kind;
      // The input heard, named for the status: the track's own label (the device's, where the
      // browser gives one); a shared screen's track is named by the browser, not by a device.
      var track = stream.getAudioTracks()[0];
      audio.device = kind === 'device' || kind === 'mic' ? { id: id || '', label: track.label || '' } : null;
      dsp.primed = false;
      dsp.ceil = -30;
      stream.getAudioTracks()[0].addEventListener('ended', stopAudio);
      changed();
    });
  }
  /** True where a screen's or a tab's audio can be shared: Chromium on a computer. */
  function canShare() {
    var md = navigator.mediaDevices;
    var phone = /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent);
    // Only Chromium shares a tab's audio; Firefox and Safari would ask for a silent screen.
    var brands = /** @type {any} */ (navigator).userAgentData ? /** @type {any} */ (navigator).userAgentData.brands || [] : [];
    var chromium = brands.some(function (b) { return /Chromium/.test(b.brand); });
    return !!(md && md.getDisplayMedia && !phone && chromium);
  }
  /**
   * The source "Follow the music" asks for (the owner, 2026-11-30, ADR 0009): a loopback input the
   * browser already lists (the line-in: what the computer plays), else the microphone. A tab or
   * the screen is shared only when the reader picks it by name, never chosen for them.
   * @param {SonicAudioDevice[]} list the inputs, as devices() gives them
   * @returns {{kind: 'device' | 'mic', id: string}}
   */
  function bestSource(list) {
    var line = list.filter(function (d) { return d.loopback; })[0];
    return line ? { kind: 'device', id: line.id } : { kind: 'mic', id: '' };
  }

  // A loopback device is a virtual input that carries what the computer plays: BlackHole,
  // Loopback and Soundflower on a Mac, VB-Cable ("CABLE Output") and Stereo Mix on Windows, the
  // PulseAudio and PipeWire monitors on Linux ("Monitor of ...", "....monitor").
  var LOOPBACK = /blackhole|loopback|soundflower|vb-?cable|cable output|stereo mix|monitor of|\.monitor\b|pipewire|pulse(audio)?.*monitor/i;
  /** @param {string} label */
  function isLoopback(label) { return LOOPBACK.test(label || ''); }
  /**
   * Every audio input, loopback devices first. Reading the list never asks: until the reader has
   * allowed an input the browser hides its ids and labels, and the list is empty. The aliases
   * 'default' and 'communications' are left out: they name another entry, and may change.
   * @returns {Promise<{id: string, label: string, loopback: boolean}[]>}
   */
  function devices() {
    var md = navigator.mediaDevices;
    if (!md || !md.enumerateDevices) return Promise.resolve([]);
    return md.enumerateDevices().then(function (list) {
      var out = list.filter(function (d) {
        return d.kind === 'audioinput' && d.deviceId && d.label && d.deviceId !== 'default' && d.deviceId !== 'communications';
      }).map(function (d) { return { id: d.deviceId, label: d.label, loopback: isLoopback(d.label) }; });
      return out.filter(function (d) { return d.loopback; }).concat(out.filter(function (d) { return !d.loopback; }));
    }, function () { return []; });
  }
  /** Resolves once the page may start sound: at once after the reader's first click or key. */
  function activated() {
    var ua = /** @type {any} */ (navigator).userActivation;
    if (!ua || ua.hasBeenActive) return Promise.resolve();
    return new Promise(function (done) {
      function go() {
        document.removeEventListener('pointerdown', go, true);
        document.removeEventListener('keydown', go, true);
        done(undefined);
      }
      document.addEventListener('pointerdown', go, true);
      document.addEventListener('keydown', go, true);
    });
  }
  /**
   * Start a remembered loopback device again without asking: only while the browser already
   * allows the inputs (so no prompt can appear), the device is still there and still a loopback,
   * and nothing else is heard; the sound starts with the reader's first click or key on the page
   * (a browser starts audio only then). A plain microphone never starts by itself.
   * @param {string} id @returns {Promise<boolean>} true when it listens
   */
  function resume(id) {
    var perms = navigator.permissions;
    if (!id || !navigator.mediaDevices || !perms || !perms.query) return Promise.resolve(false);
    // Any request the reader makes meanwhile (a pick, "don't listen") wins over this one.
    var at = audio.request;
    return perms.query(/** @type {any} */ ({ name: 'microphone' })).then(function (st) {
      if (st.state !== 'granted') return false;
      return devices().then(function (list) {
        if (!list.some(function (d) { return d.id === id && d.loopback; })) return false;
        return activated().then(function () {
          if (audio.analyser || audio.request !== at) return false;
          return listen('device', id).then(function () { return true; });
        });
      });
    }).catch(function () { return false; });
  }

  // The remote source: a projector's output window (static/js/viz-projector.js) hears nothing of
  // its own; the window that holds the sound sends its analysis every frame, and this one draws
  // from the latest. A beat between two of its frames is kept until it is read. Without a word for
  // REMOTE_STALE seconds it falls back to the clock (a closed or frozen sender).
  var REMOTE_STALE = 2;
  var remote = { on: false, msg: /** @type {Record<string, any> | null} */ (null), at: -1, beat: false };
  /** @param {boolean} on */
  function setRemote(on) {
    if (remote.on === on) return;
    // A window drawing from another hears nothing of its own: a stale sender means the clock.
    if (on) stopAudio();
    remote.on = on;
    remote.msg = null;
    remote.at = -1;
    changed();
  }
  /** @param {Record<string, any>} msg a sender's SonicVizAnalysis, structured-cloned */
  function receive(msg) {
    if (!remote.on || !msg) return;
    remote.msg = msg;
    remote.at = performance.now();
    remote.beat = remote.beat || !!msg.beat;
  }
  function fromRemote() {
    var msg = /** @type {Record<string, any>} */ (remote.msg);
    Object.keys(msg).forEach(function (k) {
      if (k === 't' || k === 'dt' || k === 'source' || k === 'beat' || !(k in A)) return;
      var own = /** @type {any} */ (A)[k];
      if (own instanceof Float32Array) own.set(msg[k].length === own.length ? msg[k] : own);
      else if (typeof own === typeof msg[k]) /** @type {any} */ (A)[k] = msg[k];
    });
    // The sender's beat is a beat heard: each reader is told of it once (analyse()).
    if (remote.beat) kicksHeard += 1;
    remote.beat = false;
  }

  var analysedAt = -1;
  // A sound is analysed at the display's frame rate whatever rate the picture draws at: the
  // analysis ran in the picture's frames, so reduced motion (24 fps) read a 175 bpm beat as 100
  // instead of 88, and every onset and rise the detectors compare frame to frame changed with it
  // (r2 pass 2, 2026-11-25). Its own frames run while a stream is heard and a picture read the
  // analysis within the last half second.
  var pump = 0, askedAt = -1;
  function pumpFrame() {
    pump = 0;
    if (!audio.analyser || performance.now() - askedAt > 500) return;
    frame();
    pump = requestAnimationFrame(pumpFrame);
  }
  // The kick beats heard so far: each reader is told of a beat once, on the first frame it draws
  // after the beat, so a picture at 24 or 30 fps misses none and two pictures share every one (a
  // flag shared by every reader was used up by the first).
  var kicksHeard = 0;
  /** A reader of its own: the hero, the background and the full screen each keep one.
   *  @returns {{at: number, beats: number}} */
  function reader() { return { at: -1, beats: kicksHeard }; }
  var anyone = reader();
  /** The analysis as one reader sees it. A.dt is that reader's step, the time since it last read
   *  (the analysis's own frames and the other readers' do not shorten it), capped at 0.3 s so a
   *  picture's easing keeps real time down to 4 fps: capped at 0.1 s, the palette's 3 s turn to a
   *  new key ran at 40% there, and 9 of 15 WebGL modes failed the harmony check at 4 fps (3 at
   *  0.3; 2026-11-25). One step shared by every reader halved it for two sketches drawn in one
   *  frame. A.beat is true on the reader's first frame since a kick beat.
   *  @param {{at: number, beats: number}} [who] @returns {SonicVizAnalysis} */
  function analyse(who) {
    var r = who || anyone;
    var now = performance.now();
    askedAt = now;
    if (!pump && audio.analyser) pump = requestAnimationFrame(pumpFrame);
    frame();
    A.dt = r.at < 0 ? 1 / 60 : Math.min(0.3, Math.max(0, now - r.at) / 1000);
    r.at = now;
    A.beat = kicksHeard > r.beats;
    r.beats = kicksHeard;
    return A;
  }
  // The analysis steps by the time that really passed, so its averages (the key's 8 s and its
  // 2 s hold, the section's, the decays) keep real time at any frame rate: a step capped at 0.1 s
  // ran them at 40% of real time at 4 fps (CI's software GPU drawing fold), where a C to F#
  // change no longer turned the key within 8 s. Only a gap of over a second (a hidden tab, a
  // picture off screen, a stalled machine) restarts the detectors, rather than compare against a
  // stale spectrum, and counts as one ordinary frame; restarted after every 250 ms, a 4 fps
  // picture never compared two spectra and heard no onset at all. The page's clock is the audio's
  // real time: the audio clock itself advances in blocks, and some frames would read a step of 0
  // (the novelty's heardAt). dsp.step, the mean step, tells the onsets how coarse the frames are.
  var GAP_S = 1;
  /** One step of the analysis, shared by every reader within a frame. */
  function frame() {
    var now = performance.now();
    // The sketches of one frame share it. Two sketches drawing at 30 fps out of step (the hero and
    // the background) would otherwise read the spectrum twice within a few milliseconds, and the
    // rise of an onset would be split between two near-identical frames.
    if (analysedAt >= 0 && now - analysedAt < 12) return;
    // A remote sender's analysis (the projector's): taken as it comes, the readers' steps and
    // beats counted by analyse() as for the page's own.
    if (remote.on && remote.msg && (now - remote.at) / 1000 < REMOTE_STALE) {
      analysedAt = now;
      A.t = now / 1000;
      A.source = 'remote';
      fromRemote();
      return;
    }
    var gap = analysedAt < 0 ? Infinity : (now - analysedAt) / 1000;
    if (analysedAt >= 0 && gap > GAP_S) dsp.primed = false;
    var dt = gap > GAP_S ? 1 / 60 : gap;
    dsp.step += (dt - dsp.step) * (1 - Math.exp(-dt / 0.5));
    analysedAt = now;
    var t = now / 1000;
    A.t = t;
    A.source = audio.analyser ? audio.kind : 'clock';
    if (audio.analyser) fromAudio(dt, t); else fromClock(dt);
    features(dt, t, !audio.analyser);
    // What the analysis costs: the mean milliseconds of a frame's analysis, over about 20 frames.
    dsp.cost += (performance.now() - now - dsp.cost) * 0.05;
    dsp.frames++;
  }

  /** @param {number} dt @param {number} t */
  function fromAudio(dt, t) {
    var an = /** @type {AnalyserNode} */ (audio.analyser);
    an.getFloatFrequencyData(audio.freq);
    an.getFloatTimeDomainData(audio.time);
    var e = audio.edges;
    var top = -200;
    var pw = audio.power;
    // Each bin's power, once (a silent bin is -Infinity in dB, 0 here), with what the timbre reads:
    // the total, the mean in dB (the geometric mean of the powers) and the share above 1.5 kHz.
    var from = e[0], to = e[2 * BANDS - 1], sumP = 0, sumDb = 0, hiP = 0;
    for (var q = from; q < to; q++) {
      var qd = audio.freq[q];
      var qp = qd > -200 ? Math.pow(10, qd / 10) : 0;
      pw[q] = qp;
      sumP += qp;
      sumDb += Math.max(qd, -160);
      if (q >= audio.bright) hiP += qp;
    }
    timbre(dt, from, to, sumP, sumDb, hiP);
    // Each band's level is the mean power of its bins in dB, tilted.
    for (var i = 0; i < BANDS; i++) {
      var p = 0;
      for (var k = e[2 * i]; k < e[2 * i + 1]; k++) p += pw[k];
      var db = 10 * Math.log10(p / (e[2 * i + 1] - e[2 * i]) + 1e-20) + tilt[i];
      dsp.db[i] = db;
      if (db > top) top = db;
    }
    // Automatic gain in dB: the ceiling follows the loudest band up at once and falls 3 dB a
    // second, so a quiet room (the microphone) moves the picture as much as a loud tab; it never
    // falls below -60 dB, so silence stays dark rather than amplified into noise.
    dsp.ceil = Math.max(top, dsp.ceil - 3 * dt, -60);
    var floor = dsp.ceil - RANGE;
    // The bars jump up and fall back over about a tenth of a second.
    var fall = 1 - Math.exp(-dt / 0.12);
    for (var j = 0; j < BANDS; j++) {
      var target = Math.min(1, Math.max(0, (dsp.db[j] - floor) / RANGE));
      var b = A.bands[j];
      A.bands[j] = target > b ? b + (target - b) * 0.8 : b + (target - b) * fall;
    }
    // The novelty: the mean rise of the bands within the picture since the last frame, per 1/60 s
    // (so it reads the same at 30 and at 60 fps); 4 dB over every band is full novelty.
    if (dsp.primed) {
      var rise = 0;
      for (var x = 0; x < BANDS; x++) rise += Math.max(0, Math.max(dsp.db[x], floor) - Math.max(dsp.prevDb[x], floor));
      var keepF = Math.pow(0.6, dt * 60);
      A.flux = A.flux * keepF + Math.min(1, rise / BANDS / 4 / (dt * 60)) * (1 - keepF);
      // The beat's novelty leans on the bass, where the kick carries it: a riff on dotted eighths
      // in the mids made a 124 bpm techno track read as 166 (2026-11-24).
      // Each band's rise is taken over the loudest of its neighbours a frame ago (SuperFlux, Böck and
      // Widmer 2013): a sustained bass line's partials, beating with each other, wobble a band by a
      // few dB from frame to frame and read as a pulse of their own; a played note rises over
      // its neighbours too.
      var rises = dsp.rises;
      rises[0] = rises[1] = rises[2] = 0;
      for (var y2 = 0; y2 < BANDS; y2++) {
        var before = Math.max(dsp.prevDb[y2], y2 > 0 ? dsp.prevDb[y2 - 1] : -200, y2 < BANDS - 1 ? dsp.prevDb[y2 + 1] : -200, floor);
        rises[y2 < BASS_END ? 0 : y2 < MID_END ? 1 : 2] += Math.max(0, Math.max(dsp.db[y2], floor) - before);
      }
      // Only a frame that brought new sound counts, timed by the audio's own clock: the audio thread
      // delivers in blocks, so some frames see none, and their zero novelty fell into a rhythm with
      // the frame rate (a room's noise read 140-160 bpm, 2026-11-24).
      var heardAt = /** @type {AudioContext} */ (audio.ctx).currentTime;
      if (heardAt !== dsp.heardAt) {
        var span = dsp.heardAt > 0 ? Math.max(1 / 240, heardAt - dsp.heardAt) : dt;
        dsp.heardAt = heardAt;
        rises[0] /= BASS_END * span * 60;
        rises[1] /= (MID_END - BASS_END) * span * 60;
        rises[2] /= (BANDS - MID_END) * span * 60;
        novelty(heardAt, rises);
      }
    }
    dsp.prevDb.set(dsp.db);
    detect('kick', t, dt);
    accent(t);
    detect('snare', t, dt);
    detect('hat', t, dt);
    dsp.primed = true;
    chroma(dt);
    stereo(dt, t);
    var step = audio.time.length / A.wave.length;
    var rms = 0;
    for (var w = 0; w < A.wave.length; w++) {
      var s = audio.time[Math.floor(w * step)];
      A.wave[w] = s;
      rms += s * s;
    }
    // The waveform is gained like the bands, so a quiet source still draws a shape.
    var wg = Math.min(6, 0.5 / Math.max(0.02, Math.sqrt(rms / A.wave.length)));
    for (var y = 0; y < A.wave.length; y++) A.wave[y] = Math.max(-1, Math.min(1, A.wave[y] * wg));
  }

  /** @param {'kick' | 'snare' | 'hat'} name @param {number} t @param {number} dt */
  function detect(name, t, dt) {
    var d = dsp[name];
    var level = 0, lvl = 0;
    // Nothing below the picture's floor rises. Digital silence reads -160 to -200 dB: a kick's
    // faint spill into a few of the snare's bands, out of -160 while the rest stayed silent, rose
    // the range's mean by the full 24 dB, so every isolated kick also counted as a snare (r2,
    // 2026-11-25). The snare's and the hats' bands are each floored before their mean, as the
    // novelty's are, so a range rises only as far as its bands rise into the picture.
    // The lift over the last second reads the range's level unfloored, as before: a quiet snare
    // just after the music fell 18 dB, while the ceiling still fell after it, rose too little
    // over its floored second to count.
    var floor = dsp.ceil - RANGE, raw = 0;
    if (d.bins) {
      for (var k = d.a; k < d.z; k++) level += audio.power[k];
      level = raw = 10 * Math.log10(level / (d.z - d.a) + 1e-20);
    } else {
      for (var c = d.lo; c < d.hi; c++) {
        level += Math.max(dsp.db[c], floor);
        raw += Math.max(dsp.db[c], -160);
      }
      level /= d.hi - d.lo;
      raw /= d.hi - d.lo;
    }
    for (var b = d.lo; b < d.hi; b++) lvl += A.bands[b];
    lvl /= d.hi - d.lo;
    if (!dsp.primed) { d.prev = d.lag = level; d.slow = raw; }
    d.level = raw;
    var ref = dt >= 0.025 ? d.prev : d.lag;
    // Whether this frame's rise reaches back past an onset heard on the frame before: below
    // 25 ms its rise is taken over two frames, so it reads that onset's attack a second time.
    var reread = dt < 0.025 && d.last === d.prevT;
    d.prevT = t;
    // Below 50 fps the onset is also judged on the rise from the lowest level of the last 80 ms
    // (its running statistics stay on the rise above): there a kick's attack fell across two
    // frames, its rise came in two halves each under the threshold, and a sixth of the kicks were
    // lost at 44 fps, a quarter at 30 (58 played at 175 bpm: 59, 48 and 44 found at 60, 44 and 30
    // fps; 55 and 53 now at 44 and 30). The flash limit counts the kicks it hears, so where it
    // missed them it let the picture flash 3-4 times a second (starlane, CI at 44 fps). At 60 fps
    // the rule is not needed, and it found a loud room's noise a kick 7 times in 8 s, not 2.
    var low = ref;
    if (!dsp.primed) d.lowN = 0;
    if (dsp.step > 0.02) {
      for (var q = 0; q < d.lowN; q++) if (t - d.lowT[q] <= 0.08) low = Math.min(low, d.lowL[q]);
    }
    d.lowT[d.lowAt] = t; d.lowL[d.lowAt] = level;
    d.lowAt = (d.lowAt + 1) % 5;
    d.lowN = Math.min(5, d.lowN + 1);
    d.lag = d.prev;
    d.prev = level;
    // The snare's bands above 1 kHz on their own, read the same way (the snare's `split`).
    var topRise = 24;
    if (d.split) {
      var top = 0;
      for (var u = d.split; u < d.hi; u++) top += Math.max(dsp.db[u], floor);
      top /= d.hi - d.split;
      if (!dsp.primed) d.topPrev = d.topLag = top;
      topRise = top - Math.max(dt >= 0.025 ? d.topPrev : d.topLag, floor);
      d.topLag = d.topPrev;
      d.topPrev = top;
    }
    // Both ends of the rise are floored at this frame's floor: a level floored when it was read
    // rose with the ceiling, and a click's jump of the ceiling put a kick into a silent bass. The
    // kick's own level, a mean power its silent bins add nothing to, is not floored: floored, its
    // quiet kicks after a loud passage came late while the ceiling fell after them.
    var fl = d.bins ? -Infinity : floor;
    var at = Math.max(level, fl);
    // A rise counts up to 24 dB: sound after silence is one onset, not a burst that would raise
    // the threshold for seconds.
    var f = Math.min(24, Math.max(0, at - Math.max(ref, fl)));
    var sd = Math.sqrt(d.vari);
    var a = 1 - Math.exp(-dt / 0.8);
    var lifted = raw > d.slow + d.lift;
    var ownSound = !d.split || topRise > d.min + 2;
    var rose = Math.max(f, Math.min(24, Math.max(0, at - Math.max(low, fl))));
    if (rose > d.mean + d.k * sd + d.min && lifted && ownSound && lvl > 0.05 && t - d.last > d.gap) {
      onset(name, t);
    }
    d.slow += (Math.max(raw, d.slow - 24) - d.slow) * a;
    // The running mean and variance forget over about a second, whatever the frame rate; an
    // outlier counts as three standard deviations, so one burst does not raise the threshold for
    // the onsets after it.
    // An onset's attack counts once. Read again on the next frame, it counted for as long as the
    // two frames lasted: 33 ms at 60 fps, up to 50 ms at 44-58 (frames of 17 and 33 ms, or of
    // 23), where the kicks of a 175 bpm beat raised the threshold past their own 24 dB rise and
    // went unheard (CI at 52 fps: 5 of 11 found, run 47087938637; test/viz_kicks.cjs: 8 of 264
    // lost at 52, 82 at an even 44, none now).
    if (!reread) {
      var diff = Math.min(f, d.mean + 3 * sd + d.min) - d.mean;
      d.mean += a * diff;
      d.vari = (1 - a) * (d.vari + a * diff * diff);
    }
  }

  // The timbre of this frame's bins from 40 Hz to 16 kHz: the flatness is their geometric mean
  // over their arithmetic mean, over 0.56, the ratio a white noise's spectrum has (each bin of a
  // noise scatters, so even white noise reads 0.56, not 1); the rolloff is the frequency below
  // which 85% of the power lies, on the bands' log axis (0 at 40 Hz, 1 at 16 kHz); the
  // brightness the share of the power above 1.5 kHz. Silence leaves them falling to 0.
  /**
   * @param {number} dt @param {number} from @param {number} to the bins read
   * @param {number} sumP their power @param {number} sumDb their dB
   * @param {number} hiP their power above 1.5 kHz
   */
  function timbre(dt, from, to, sumP, sumDb, hiP) {
    var n = to - from;
    var heard = sumP / n > 1e-12;
    var flat = 0, roll = 0;
    if (heard) {
      flat = unit(Math.pow(10, (sumDb / n - 10 * Math.log10(sumP / n)) / 10) / 0.56);
      var k = from, acc = 0;
      while (k < to - 1 && acc + audio.power[k] < sumP * 0.85) acc += audio.power[k++];
      roll = unit(Math.log(k * audio.ctx.sampleRate / 2 / audio.power.length / 40) / Math.log(400));
    }
    var g = 1 - Math.exp(-dt / 0.1);
    A.flatness += (flat - A.flatness) * g;
    A.rolloff += (roll - A.rolloff) * g;
    A.brightness += ((heard ? hiP / sumP : 0) - A.brightness) * g;
  }

  // The chroma: every spectral peak from 80 Hz to 5 kHz within 50 dB of the loudest, at its
  // interpolated frequency, adds its magnitude to its pitch class, weighted down the further it
  // lies from the semitone (a quarter tone counts nothing). Normalised to its strongest class,
  // smoothed over 0.15 s; its mean over about a second picks the triad.
  /** @param {number} dt */
  function chroma(dt) {
    var f = audio.cfreq, raw = dsp.raw;
    /** @type {AnalyserNode} */ (audio.pitch).getFloatFrequencyData(f);
    raw.fill(0);
    var floor = Math.max(dsp.ctop - 50, -120), top = -200, most = 0;
    for (var k = audio.ca; k < audio.cz; k++) {
      var b = f[k];
      if (b > top) top = b;
      if (b <= floor || b <= f[k - 1] || b < f[k + 1]) continue;
      var off = 0.5 * (f[k - 1] - f[k + 1]) / (f[k - 1] - 2 * b + f[k + 1]);
      if (!(Math.abs(off) < 1)) off = 0;
      var midi = 12 * Math.log2((k + off) * audio.chz / 440) + 69;
      var near = Math.round(midi);
      var w = Math.cos(Math.PI * (midi - near));
      raw[near % 12] += Math.pow(10, b / 20) * w * w;
    }
    dsp.ctop = top;
    for (var c = 0; c < 12; c++) most = Math.max(most, raw[c]);
    var g = 1 - Math.exp(-dt / 0.15), s = 1 - Math.exp(-dt / 1), lead = 0, norm = 0;
    for (var i = 0; i < 12; i++) {
      var v = most > 0 ? raw[i] / most : 0;
      A.chroma[i] += (v - A.chroma[i]) * g;
      dsp.slow[i] += (v - dsp.slow[i]) * s;
      norm += dsp.slow[i] * dsp.slow[i];
      if (A.chroma[i] > A.chroma[lead]) lead = i;
    }
    if (A.chroma[lead] > 0.2) A.pitch = lead;
    key(dt, Math.sqrt(norm));
  }

  // The key: Krumhansl and Schmuckler's key profiles (the probe-tone ratings of each pitch class
  // in a major and a minor key) correlated with the chroma averaged over about 8 s, the best of the
  // 24 keys held until another beats it by 0.05 for 2 s. Measured on freely licensed recordings
  // (2026-11-24), the best triad of the last second it replaces matched the key 0-45% of the time
  // and changed 9-26 times a minute; these profiles, on the same chroma, named the key of 7 of 8
  // excerpts, changing 1-6 times a minute.
  var KS_MAJOR = [6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88];
  var KS_MINOR = [6.33, 2.68, 3.52, 5.38, 2.60, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17];
  /** Pearson's r of the chroma with a profile rotated to a root. */
  function keyFit(c, prof, root) {
    var mc = 0, mp = 0, i;
    for (i = 0; i < 12; i++) { mc += c[i]; mp += prof[i]; }
    mc /= 12; mp /= 12;
    var sxy = 0, sxx = 0, syy = 0;
    for (i = 0; i < 12; i++) {
      var x = c[(i + root) % 12] - mc, y = prof[i] - mp;
      sxy += x * y; sxx += x * x; syy += y * y;
    }
    return sxx > 1e-9 ? sxy / Math.sqrt(sxx * syy) : 0;
  }
  /** What the key is chosen from, for a test to read its margin: the fit of the key chroma to each
   *  of the 24 keys (0-11 major, 12-23 minor, by root). */
  function keyFits() {
    var out = [];
    for (var k = 0; k < 24; k++) out.push(keyFit(dsp.keyChroma, k < 12 ? KS_MAJOR : KS_MINOR, k % 12));
    return out;
  }
  /** @param {number} dt @param {number} norm the slow chroma's length (0 in silence) */
  function key(dt, norm) {
    var lc = dsp.keyChroma, a = 1 - Math.exp(-dt / 4);
    if (norm < 0.05) { A.keyStrength *= 1 - dt; return; }
    for (var i = 0; i < 12; i++) lc[i] += (dsp.slow[i] / norm - lc[i]) * a;
    var best = 0, bestR = -2, held = 0;
    for (var k = 0; k < 24; k++) {
      var r = keyFit(lc, k < 12 ? KS_MAJOR : KS_MINOR, k % 12);
      if (r > bestR) { bestR = r; best = k; }
      if (k === dsp.key) held = r;
    }
    if (best === dsp.key || bestR < held + 0.05) { dsp.cand = -1; }
    else if (best === dsp.cand) dsp.candT += dt;
    else { dsp.cand = best; dsp.candT = 0; }
    if (dsp.cand >= 0 && dsp.candT >= 2) { dsp.key = dsp.cand; dsp.cand = -1; held = bestR; }
    A.key = dsp.key % 12;
    A.minor = dsp.key >= 12 ? 1 : 0;
    A.keyStrength = unit(held);
  }


  // The two K-weighted channels: the balance is the right's level against the left's (-1 hard
  // left, 1 hard right), the width the share of the side (L - R) in the power (0 mono, 0.5 one
  // side only or two unrelated channels, 1 out of phase), both over 0.2 s. The loudness is their
  // summed mean square over 0.4 s in LUFS (BS.1770; a mono source counts on both speakers); the
  // dynamics the loudest frame of the last 3 s over their mean, 20 dB being 1.
  /** @param {number} dt @param {number} t */
  function stereo(dt, t) {
    var l = audio.l, r = audio.r;
    /** @type {AnalyserNode} */ (audio.left).getFloatTimeDomainData(l);
    /** @type {AnalyserNode} */ (audio.right).getFloatTimeDomainData(r);
    var sl = 0, sr = 0, x = 0;
    for (var i = 0; i < l.length; i++) { sl += l[i] * l[i]; sr += r[i] * r[i]; x += l[i] * r[i]; }
    var both = sl + sr, ms = both / l.length, heard = ms > 1e-8;
    var bal = heard ? (Math.sqrt(sr) - Math.sqrt(sl)) / (Math.sqrt(sr) + Math.sqrt(sl)) : 0;
    var wid = heard ? unit((both - 2 * x) / (2 * both)) : 0;
    var g = 1 - Math.exp(-dt / 0.2);
    A.balance += (bal - A.balance) * g;
    A.width += (wid - A.width) * g;
    ms = Math.max(1e-7, ms);
    dsp.ms += (ms - dsp.ms) * (1 - Math.exp(-dt / 0.4));
    dsp.lufs = -0.691 + 10 * Math.log10(dsp.ms);
    A.loudness = unit((dsp.lufs - LOUD_FLOOR) / (LOUD_TOP - LOUD_FLOOR));
    var h = dsp.hist, peak = 0, sum = 0, n = 0;
    h.ms[h.i] = ms;
    h.t[h.i] = t;
    h.i = (h.i + 1) % h.ms.length;
    for (var j = 0; j < h.ms.length; j++) {
      if (t - h.t[j] > 3) continue;
      peak = Math.max(peak, h.ms[j]);
      sum += h.ms[j];
      n++;
    }
    dsp.dynDb = 10 * Math.log10(peak * n / sum);
    A.dynamics = unit(dsp.dynDb / 20);
    // Each channel's waveform, 256 points over the analysers' window, every point the mean of its
    // stretch (a box filter: point samples of 2048 alias every voice above 3 kHz into the figure),
    // gained together like the mono waveform, so the balance between them stays.
    var step = l.length / A.waveL.length, rms = 0;
    for (var w = 0; w < A.waveL.length; w++) {
      var lo = Math.floor(w * step), hi = Math.floor((w + 1) * step), ml = 0, mr = 0;
      for (var q = lo; q < hi; q++) { ml += l[q]; mr += r[q]; }
      A.waveL[w] = ml / (hi - lo);
      A.waveR[w] = mr / (hi - lo);
      rms += A.waveL[w] * A.waveL[w] + A.waveR[w] * A.waveR[w];
    }
    var wg = Math.min(6, 0.5 / Math.max(0.02, Math.sqrt(rms / (2 * A.waveL.length))));
    for (var y = 0; y < A.waveL.length; y++) {
      A.waveL[y] = Math.max(-1, Math.min(1, A.waveL[y] * wg));
      A.waveR[y] = Math.max(-1, Math.min(1, A.waveR[y] * wg));
    }
  }

  // The accent of a kick on the grid: its range's loudest level within 80 ms of the onset, in dB
  // above the kicks' running mean, averaged per beat of the bar; the beat accented most is the
  // downbeat, and another beat takes its place only when it is accented 1.5 dB more.
  /** @param {number} t */
  function accent(t) {
    var ac = dsp.accent;
    if (!ac.until) return;
    ac.peak = Math.max(ac.peak, dsp.kick.level);
    if (t < ac.until) return;
    ac.until = 0;
    if (dsp.accMean < -150) dsp.accMean = ac.peak;
    var acc = dsp.acc;
    acc[ac.slot] += (ac.peak - dsp.accMean - acc[ac.slot]) * 0.35;
    dsp.accMean += (ac.peak - dsp.accMean) * 0.25;
    var best = 0;
    for (var s = 1; s < 4; s++) if (acc[s] > acc[best]) best = s;
    if (acc[best] > acc[dsp.down] + 1.5) dsp.down = best;
  }

  // The kick's place in the bar: a kick within a quarter beat of the grid (whole beats after the
  // last one on it) moves the count on; one off the grid is passed over; after 2 s without one
  // the count starts again from this kick.
  /** @param {number} t */
  function count(t) {
    var beats = (t - dsp.beatAt) / dsp.period;
    var n = Math.round(beats);
    if (t - dsp.beatAt > 2) { dsp.beatN = 0; dsp.acc = [0, 0, 0, 0]; dsp.down = 0; }
    else if (n < 1 || Math.abs(beats - n) > 0.25) return;
    else dsp.beatN = (dsp.beatN + n) % 4;
    dsp.beatAt = t;
    dsp.accent = { slot: dsp.beatN, peak: dsp.kick.level, until: t + 0.08 };
    if (dsp.beatN === dsp.down && A.bpm) { A.downbeat = reduced ? 0.35 : 1; dsp.downLast = t; }
  }

  // The bands and the brightness the structure reads. Frames further apart than the spectrum's
  // window (43 ms at 48 kHz) leave sound unheard between them, and which beats a row hears is
  // chance: an uneven 8-18 fps counted sections in a steady groove. There the spectrum is the mean
  // of windows spread over all the sound since the last frame (up to 680 ms); at a faster
  // rate it is the frame's own.
  /** @param {number} dt */
  function between(dt) {
    var g = dsp.gap, rate = /** @type {AudioContext} */ (audio.ctx).sampleRate;
    var n = audio.time.length, half = n / 2, k, i;
    if (dsp.step <= n / rate) { g.on = false; return A; }
    if (!g.on) {
      g.bands.set(A.bands); g.brightness = A.brightness; g.ceil = dsp.ceil; g.on = true;
    }
    var x = audio.long, pw = g.power;
    /** @type {AnalyserNode} */ (audio.span).getFloatTimeDomainData(x);
    // Windows exactly half a window (21 ms) apart, newest first, back over the gap; the oldest
    // overlaps the last frame's newest by at least half. Half a window apart, the Blackman
    // windows weigh every sample at least 0.68 of its peak. A quarter apart, a 16 fps frame read
    // 6 windows and CI's analysis took 2.34 ms a frame (run 47352817291), over the 2 ms bar; now
    // it reads 3. Past 16 windows (a frame slower than 3 a second) the 16 spread over the whole
    // gap instead, so the cost of a slow device's frame stays bounded.
    var gap = Math.max(0, Math.min(x.length - n, Math.floor(dt * rate) || 0));
    var steps = Math.floor(gap / (n / 2));
    var reads = 1 + Math.min(15, steps);
    var hop = steps > 15 ? Math.floor(gap / 15) : n / 2;
    dsp.windows += reads;
    pw.fill(0);
    for (var r = 0; r < reads; r++) {
      var from = x.length - n - r * hop;
      for (i = 0; i < n; i++) { g.re[i] = x[from + i] * WINDOW[i]; g.im[i] = 0; }
      fft(g.re, g.im);
      for (k = 0; k < half; k++) pw[k] += (g.re[k] * g.re[k] + g.im[k] * g.im[k]) / n / n / reads;
    }
    var e = audio.edges, top = -200, sumP = 0, hiP = 0;
    for (k = e[0]; k < e[2 * BANDS - 1]; k++) {
      sumP += pw[k];
      if (k >= audio.bright) hiP += pw[k];
    }
    for (i = 0; i < BANDS; i++) {
      var p = 0;
      for (k = e[2 * i]; k < e[2 * i + 1]; k++) p += pw[k];
      g.db[i] = 10 * Math.log10(p / (e[2 * i + 1] - e[2 * i]) + 1e-20) + tilt[i];
      top = Math.max(top, g.db[i]);
    }
    // The same gain, rise and fall as the picture's bands (fromAudio).
    g.ceil = Math.max(top, g.ceil - 3 * dt, -60);
    var fall = 1 - Math.exp(-dt / 0.12);
    for (i = 0; i < BANDS; i++) {
      var target = unit((g.db[i] - g.ceil + RANGE) / RANGE);
      g.bands[i] += (target - g.bands[i]) * (target > g.bands[i] ? 0.8 : fall);
    }
    var bright = sumP / (e[2 * BANDS - 1] - e[0]) > 1e-12 ? hiP / sumP : 0;
    g.brightness += (bright - g.brightness) * (1 - Math.exp(-dt / 0.1));
    return g;
  }
  // The analyser's own window (Blackman) and size, for the windows between frames.
  var WINDOW = Float64Array.from({ length: 2048 }, function (_, i) {
    return 0.42 - 0.5 * Math.cos(2 * Math.PI * i / 2048) + 0.08 * Math.cos(4 * Math.PI * i / 2048);
  });
  var COS = Float64Array.from({ length: 1024 }, function (_, i) {
    return Math.cos(2 * Math.PI * i / 2048);
  });
  var SIN = Float64Array.from({ length: 1024 }, function (_, i) {
    return -Math.sin(2 * Math.PI * i / 2048);
  });
  /** The discrete Fourier transform in place, 2048 points.
   *  @param {Float64Array} re @param {Float64Array} im */
  function fft(re, im) {
    var n = re.length, i, j, b, v;
    for (i = 1, j = 0; i < n; i++) {
      for (b = n >> 1; j & b; b >>= 1) j ^= b;
      j ^= b;
      if (i < j) { v = re[i]; re[i] = re[j]; re[j] = v; v = im[i]; im[i] = im[j]; im[j] = v; }
    }
    for (var len = 2; len <= n; len <<= 1) {
      var half = len >> 1, turn = n / len;
      for (var k = 0; k < half; k++) {
        var wr = COS[k * turn], wi = SIN[k * turn];
        for (i = k; i < n; i += len) {
          var m = i + half, tr = re[m] * wr - im[m] * wi, ti = re[m] * wi + im[m] * wr;
          re[m] = re[i] - tr; im[m] = im[i] - ti; re[i] += tr; im[i] += ti;
        }
      }
    }
  }

  // The structure: a row of features every 0.25 s. The novelty (for the pictures) is the mean
  // difference of the last 3 s from the 6 s before them, once 9 s are heard (0.25 being 1). A new
  // section is a change of the music's level found by a two-sided Page-Hinkley test, the test of
  // algoglyph's page-hinkley plate (kernels/stochastic/page-hinkley.ts,
  // https://korczis.github.io/algoglyph/), on six features (the loudness, the brightness and the
  // band groups in pairs), each as a z-score against its own mean and spread (at least 0.03)
  // since the last section: up += z - 1, down += z + 1, a section where either has moved 10 from
  // its extreme; then everything starts again, with 3 s to learn and at least 6 s between
  // sections. Against librosa's boundaries on freely licensed recordings (pass 3, 2026-11-24)
  // the test scored F1 0.49-0.53 offline where the 3 s / 6 s contrast scored 0.34; live, a
  // tighter spread floor and threshold keep music without sections near two a minute.
  /** @param {number} dt @param {number} t */
  function structure(dt, t) {
    var st = dsp.st, sum = st.sum;
    var per = BANDS / GROUPS;
    var heard = between(dt);
    for (var b = 0; b < BANDS; b++) sum[Math.floor(b / per)] += heard.bands[b] / per;
    sum[GROUPS] += A.loudness;
    sum[GROUPS + 1] += A.flatness;
    sum[GROUPS + 2] += heard.brightness;
    st.n++;
    if (t - st.at < 0.25) return;
    // Rows keep their 0.25 s cadence by the clock: restarted from each frame, a picture drawing
    // every 233-267 ms (4 fps on a 60 Hz display) skipped the rows of its shorter frames, so the
    // ring held more than 9 s and the Page-Hinkley test counted rows slower than the clock.
    st.at = t - st.at > 0.5 ? t : st.at + 0.25;
    for (var d = 0; d < ROW; d++) { st.ring[st.i * ROW + d] = sum[d] / st.n; sum[d] = 0; }
    st.n = 0;
    st.i = (st.i + 1) % ROWS;
    st.filled = Math.min(ROWS, st.filled + 1);
    var row0 = ((st.i - 1 + ROWS) % ROWS) * ROW, f = dsp.phRow;
    f[0] = st.ring[row0 + GROUPS];
    f[1] = st.ring[row0 + GROUPS + 2];
    for (var gp = 0; gp < 4; gp++) f[2 + gp] = (st.ring[row0 + gp * 2] + st.ring[row0 + gp * 2 + 1]) / 2;
    pageHinkley(t, f);
    if (st.filled < ROWS) return;
    var nov = 0;
    for (var c = 0; c < ROW; c++) {
      var recent = 0, past = 0;
      for (var row = 0; row < ROWS; row++) {
        var v = st.ring[((st.i - 1 - row + ROWS) % ROWS) * ROW + c];
        if (row < RECENT) recent += v; else past += v;
      }
      nov += Math.abs(recent / RECENT - past / (ROWS - RECENT));
    }
    nov /= ROW;
    A.novelty = unit(nov / 0.25);
  }
  /** @param {number} t @param {Float64Array} f the row's six features */
  function pageHinkley(t, f) {
    var ph = dsp.ph, alarm = false, k;
    var learning = t - ph.since < 3;
    for (k = 0; k < 6; k++) {
      if (!learning && ph.n > 1) {
        var z = (f[k] - ph.mean[k]) / Math.max(0.03, Math.sqrt(ph.m2[k] / (ph.n - 1)));
        ph.up[k] += z - 1;
        ph.upMin[k] = Math.min(ph.upMin[k], ph.up[k]);
        ph.down[k] += z + 1;
        ph.downMax[k] = Math.max(ph.downMax[k], ph.down[k]);
        if (ph.up[k] - ph.upMin[k] > 10 || ph.downMax[k] - ph.down[k] > 10) alarm = true;
      }
    }
    // Welford's running mean and spread, each feature's own since the last section.
    ph.n += 1;
    for (k = 0; k < 6; k++) {
      var d = f[k] - ph.mean[k];
      ph.mean[k] += d / ph.n;
      ph.m2[k] += d * (f[k] - ph.mean[k]);
    }
    if (!alarm) return;
    if (t - dsp.st.sectionAt >= 6) {
      A.section += 1;
      A.change = reduced ? 0.35 : 1;
      dsp.st.sectionAt = t;
    }
    ph.n = 0;
    ph.since = t;
    for (k = 0; k < 6; k++) { ph.mean[k] = ph.m2[k] = ph.up[k] = ph.upMin[k] = ph.down[k] = ph.downMax[k] = 0; }
  }

  // No sound to read: a calm, honest motion driven by the player's time at 120 bpm while it
  // plays (a kick on every beat, a snare on two and four, hats on the eighths), settling to a slow
  // drift when it is paused or stopped. The onsets are scheduled, not detected.
  /** @param {number} dt */
  function fromClock(dt) {
    syncClock();
    var c = dsp.clock;
    var on = c.playing;
    var t = clockTime();
    var drift = performance.now() / 1000;
    var beat = Math.floor(t * 2);
    var half = Math.floor(t * 4);
    if (on && beat !== c.beat) {
      c.beat = beat;
      onset('kick', A.t);
      if (beat % 2) onset('snare', A.t);
      if (beat % 4 === 0) { A.downbeat = reduced ? 0.35 : 1; dsp.downLast = A.t; }
    }
    if (on && half !== c.half) { c.half = half; onset('hat', A.t); }
    var gain = on ? 0.6 : 0.3;
    // The clock's bars ease by 0.3 a sixtieth of a second, at any frame rate (0.3 a frame eased
    // them over 0.7 s at 4 fps instead of 47 ms).
    var keepB = Math.pow(0.7, dt * 60);
    for (var i = 0; i < BANDS; i++) {
      var f = i / BANDS;
      var shape = (1 - f) * 0.75 + 0.25;
      var wobble = 0.5 + 0.5 * Math.sin(drift * (0.6 + f * 2.3) + i * 0.7)
        * Math.cos(drift * 0.37 + i * 1.3);
      var hit = i < BASS_END ? A.kick * 0.5 : i < MID_END ? A.snare * 0.25 : A.hat * 0.3;
      var v = gain * shape * (0.35 + 0.65 * wobble) + (on ? hit : 0);
      A.bands[i] = A.bands[i] * keepB + Math.min(1, v) * (1 - keepB);
    }
    for (var j = 0; j < A.wave.length; j++) {
      var x = j / A.wave.length;
      A.wave[j] = gain * (Math.sin(x * 12 + drift * 3) * 0.6 + Math.sin(x * 31 - drift * 5) * 0.25)
        * (0.6 + A.kick * 0.8);
      // The two channels: a slowly turning 3:2 Lissajous figure.
      A.waveL[j] = gain * Math.sin(x * Math.PI * 6 + drift) * (0.7 + A.kick * 0.5);
      A.waveR[j] = gain * Math.sin(x * Math.PI * 4 + drift * 1.3) * (0.7 + A.kick * 0.5);
    }
    A.phase = on ? (t * 2) % 1 : 0;
    A.bar = on ? (t * 2) % 4 / 4 : 0;
    A.balance = A.width = A.flatness = A.dynamics = A.novelty = A.keyStrength = 0;
    A.chroma.fill(0);
    // The timbre and the loudness of the clock's own bands: the share above 1.5 kHz, the band
    // below which 85% of their sum lies, their mean.
    var sum = 0, hi = 0, acc = 0, roll = 0;
    for (var b = 0; b < BANDS; b++) { sum += A.bands[b]; if (b >= BRIGHT) hi += A.bands[b]; }
    while (roll < BANDS - 1 && acc + A.bands[roll] < sum * 0.85) acc += A.bands[roll++];
    A.brightness = sum > 0 ? hi / sum : 0;
    A.rolloff = roll / BANDS;
    A.loudness = sum / BANDS;
  }

  /** @param {'kick' | 'snare' | 'hat'} name @param {number} t */
  function onset(name, t) {
    dsp[name].last = t;
    A[name] = reduced ? 0.35 : 1;
    dsp.onsets.push({ name: name, t: t });
    dsp.lastAny = t;
    // A kick or a snare pulls the beat's phase towards a beat (phase 0) by a share of the error,
    // a kick most; a hat not at all. The pull is proportional (a sawtooth), not the sine of the
    // Kuramoto coupling: the sine does not pull at half a beat, so off-beat hats held the phase
    // on the off-beat (pass 3: techno's phase sat 0.43 of a beat off, 2026-11-24).
    // Only an onset near a beat pulls (a syncopated kick half a beat off is the groove, not an
    // error); were the phase ever to sit half a beat off, four kicks in a row away from the beat
    // set it back on the last of them.
    if (A.bpm && audio.analyser && name !== 'hat') {
      var err = dsp.beatPhase > 0.5 ? dsp.beatPhase - 1 : dsp.beatPhase;
      if (Math.abs(err) < 0.3) {
        dsp.beatPhase = ((dsp.beatPhase - (name === 'kick' ? 0.3 : 0.1) * err) % 1 + 1) % 1;
        if (name === 'kick') dsp.offKicks = 0;
      } else if (name === 'kick' && ++dsp.offKicks >= 4) {
        dsp.beatPhase = 0;
        dsp.offKicks = 0;
      }
    }
    if (dsp.onsets.length > 64) dsp.onsets.shift();
    if (name === 'kick') {
      if (!reduced) kicksHeard += 1;
      if (audio.analyser) tempo(t);
    }
  }

  // The tempo: the autocorrelation of the novelty (the bands' rise, frame by frame) over the last
  // 8 s, at 20 ms a step, for 75-180 bpm. Each lag scores its correlations at its multiples and
  // half those of its double and its half (metrical), weighed by a log-normal preference around
  // 120 bpm (a tempo and its double both correlate; the nearer one to 120 wins). It is said only
  // while the correlation is clear (TEMPO_CONF) and once two estimates in a row, half a second
  // apart, agree within 4%.
  // The kicks alone found it on four-on-the-floor only: real hip-hop, rock and jazz have
  // syncopated or missing kicks, and a piano without a beat read 110 bpm (measured on freely
  // licensed recordings, 2026-11-24).
  var NOV_STEP = 0.02;
  var NOV_N = 400;
  // Each range (bass, mids, highs) keeps its own novelty and autocorrelation; the best range's
  // best lag is the tempo, said only where the ranges' mean hears it too. One bass-weighted
  // novelty let a dotted-eighth bass line put techno at 2/3 of its tempo while the highs held the
  // beat; the mean alone missed swing jazz; the best range alone found beats in Vivaldi (pass 2
  // on recordings, 2026-11-24).
  var TEMPO_CONF = 0.3;
  var TEMPO_KEEP = 0.18;
  var TEMPO_SHARED = 0.16;
  // A first lock asks the ranges for a little more than a lock held does: replayed over pass 1's
  // novelty, Vivaldi's false lock fell from .14 to .08 of its frames and a piano's from .15 to .10,
  // while jazz locked .46 of its frames instead of .54, 3 s later (r2, 2026-11-25).
  var TEMPO_SHARED_FIRST = 0.2;
  // A tempo held is kept only while it stays the best reading in the currency the tempo is chosen
  // in (its metrical score times the prior), within this share of the best lag's: kept on its
  // plain comb, a riff's 166 bpm in techno's mids, once locked, held through 17-32 s while the
  // beat's 124 had come back. Replayed over the novelty pass 2 logged on eight recordings, techno
  // read right .92 of its locked time (.78), and no other excerpt changed by more than .001; any
  // share from .85 to .95 gives the same within .007 (r2 pass 2, 2026-11-25).
  var TEMPO_CURRENCY = 0.9;
  var RANGES = 3;
  /** @param {number} t @param {number[]} v each range's novelty */
  function novelty(t, v) {
    var bin = Math.floor(t / NOV_STEP), q;
    if (dsp.novBin < 0 || bin - dsp.novBin > NOV_N) {
      for (q = 0; q < RANGES; q++) { dsp.nov[q].fill(0); dsp.novLast[q] = v[q]; }
      dsp.novBin = bin - 1;
      dsp.novCount = 0;
    }
    // Frames sharing a step are averaged, never maximised: at 60 fps every fifth 20 ms step holds
    // two frames, and their maximum put a 100 ms rhythm into a room's noise (2026-11-24).
    if (bin === dsp.novBin) {
      dsp.novCount += 1;
      for (q = 0; q < RANGES; q++) dsp.nov[q][bin % NOV_N] += (v[q] - dsp.nov[q][bin % NOV_N]) / dsp.novCount;
      for (q = 0; q < RANGES; q++) dsp.novLast[q] = v[q];
      return;
    }
    // Steps a slow frame skipped are drawn between it and the last, so 30 fps reads like 60.
    var gap = bin - dsp.novBin;
    for (q = 0; q < RANGES; q++) {
      for (var b = dsp.novBin + 1; b <= bin; b++) {
        dsp.nov[q][b % NOV_N] = dsp.novLast[q] + (v[q] - dsp.novLast[q]) * (b - dsp.novBin) / gap;
      }
      dsp.novLast[q] = v[q];
    }
    dsp.novCount = 1;
    dsp.novFill = Math.min(NOV_N, dsp.novFill + gap);
    dsp.novBin = bin;
    // From 2 s of history on, twice a second.
    if (t - dsp.tempoAt >= 0.5 && dsp.novFill >= 100) { dsp.tempoAt = t; estimate(); }
  }
  // A beat repeats at every multiple of its period: a lag scores its correlations at one to four
  // periods (a tempo 4/3 off the beat, which eighth notes favour, misses the multiples; so does a
  // chance peak in noise), as their weighted mean.
  /** @param {Float32Array} r @param {number} L */
  function comb(r, L) {
    var sum = 0, w = 0;
    for (var k = 1; k <= 4; k++) {
      if (k * L >= dsp.novFill) break;
      sum += r[k * L] / k;
      w += 1 / k;
    }
    return w ? sum / w : 0;
  }
  /** The ranges' scores of a lag, averaged: a beat is shared by them, a riff in one range or a
   *  chance periodicity is not. */
  function combAll(L) {
    var sum = 0;
    for (var q = 0; q < RANGES; q++) sum += comb(dsp.acf[q], L);
    return sum / RANGES;
  }
  /** One range's autocorrelation of its smoothed, centred novelty, into dsp.acf[q]. */
  function correlate(q, lo, hi) {
    var x = dsp.novX, n = dsp.novFill, ring = dsp.nov[q], mean = 0, i;
    // Smoothed over +-40 ms first: a beat's period is rarely a whole number of steps, and sharp
    // onsets would miss each other at its multiples (124 bpm read as 166, 2026-11-24).
    for (i = 0; i < n; i++) {
      var acc0 = 0, w0 = 0;
      for (var k = -2; k <= 2; k++) {
        if (i + k < 0 || i + k >= n) continue;
        var wk = 3 - Math.abs(k);
        acc0 += ring[(dsp.novBin - n + 1 + i + k + NOV_N * 2) % NOV_N] * wk;
        w0 += wk;
      }
      x[i] = acc0 / w0;
      mean += x[i];
    }
    mean /= n;
    var r0 = 0;
    for (i = 0; i < n; i++) { x[i] -= mean; r0 += x[i] * x[i]; }
    var r = dsp.acf[q];
    // Every lag a comb reads: four multiples of the double of the slowest lag (8 hi). Computed
    // only to 4 hi, the double's comb averaged zeros in for every tempo under 150 bpm (0.72 of
    // itself at 75 bpm), which leaned the metrical rule to the faster relative (a review, r2).
    for (var L = Math.floor(lo / 2); L <= hi * 8 && L < n; L++) {
      var acc = 0;
      for (i = 0; i + L < n; i++) acc += x[i] * x[i + L];
      r[L] = r0 > 1e-9 ? acc / r0 * n / (n - L) : 0;
    }
  }
  // A beat sits in a metrical hierarchy: its bar (two beats and more) and its eighths repeat with
  // it, while a riff's period (a dotted eighth's 3/4 of the beat) has fewer such neighbours. A
  // riff sharing the kicks' range still builds its own (3/4, 3/2, 3 beats) and reads 2/3 of the
  // tempo (a 110 Hz saw riff at 124 bpm read 83, 2026-11-25).
  // A lag scores its own comb plus half its double's and half its half's; an odd lag's half lies
  // between two steps, so the better of them counts (dnb's 174 bpm is 17.2 steps: the half read
  // one step short lost it, 2026-11-25).
  /** @param {Float32Array} r @param {number} L */
  function metrical(r, L) {
    var half = Math.max(comb(r, L >> 1), comb(r, (L + 1) >> 1));
    return comb(r, L) + 0.5 * comb(r, 2 * L) + 0.5 * half;
  }
  /** A log-normal preference for a lag's tempo, around 120 bpm and 0.9 octave wide.
   *  @param {number} L */
  function prior(L) {
    return Math.exp(-0.5 * Math.pow(Math.log2(60 / (L * NOV_STEP) / 120) / 0.9, 2));
  }
  function estimate() {
    var lo = Math.round(60 / 180 / NOV_STEP), hi = Math.round(60 / 75 / NOV_STEP), q, L;
    for (q = 0; q < RANGES; q++) correlate(q, lo, hi);
    // Every lag of every range, scored by its metrical support and a log-normal preference around
    // 120 bpm, 0.9 octave wide; the best range's best lag wins. Choosing the plain comb's best lag
    // first and then among its relatives (3/4, 4/3, 2/3, 3/2) by the highs held techno at 166 for
    // 124 in 59% of its locked frames and dnb at 116 for 174; replayed over the novelty logged on
    // eight recordings, this rule (with the first-lock gate below) read techno right .71 of the
    // time (.44), dnb .89 (.18), jazz .87 (.76), rock .97 and hip-hop 1.00 as before, and locked
    // jazz in 15 s instead of 26 (r2, 2026-11-25).
    var best = -1, bestQ = 0, bestScore = -Infinity;
    for (q = 0; q < RANGES; q++) {
      for (L = lo; L <= hi; L++) {
        var score = metrical(dsp.acf[q], L) * prior(L);
        if (score > bestScore) { bestScore = score; best = L; bestQ = q; }
      }
    }
    var r = dsp.acf[bestQ];
    // The peak between steps (a parabola through the best lag and its neighbours).
    var a = comb(r, best - 1), b0 = comb(r, best), c = comb(r, best + 1);
    // ... and the ranges together must hear it too: music without a beat lets one range find a
    // chance periodicity (Vivaldi read 86 bpm half the time), not all three.
    var shared = combAll(best);
    var den = a - 2 * b0 + c;
    var lag = best + (den < 0 ? Math.max(-0.5, Math.min(0.5, 0.5 * (a - c) / den)) : 0);
    dsp.tempoConf = Math.max(0, b0);
    var period = lag * NOV_STEP;
    // A tempo held keeps going through a break or a fill while some range still finds it and it
    // scores, in some range, at least TEMPO_CURRENCY of the best lag's score: a tempo held at a
    // wrong relative gives way once the beat's own lag outscores it again.
    if (A.bpm && Math.abs(period - dsp.period) > dsp.period * 0.04) {
      var held = Math.round(dsp.period / NOV_STEP);
      var keep = combAll(held), heldScore = 0;
      if (held >= lo && held <= hi) {
        for (q = 0; q < RANGES; q++) heldScore = Math.max(heldScore, metrical(dsp.acf[q], held));
        heldScore *= prior(held);
      }
      if (keep >= TEMPO_KEEP && heldScore >= TEMPO_CURRENCY * bestScore && supported(dsp.period)) {
        dsp.tempoConf = keep;
        return;
      }
    }
    var heard = A.bpm ? shared >= TEMPO_SHARED : shared >= TEMPO_SHARED_FIRST;
    if (dsp.tempoConf < (A.bpm ? TEMPO_KEEP : TEMPO_CONF) || !heard || !supported(period)) {
      // A tempo held gives way after three weak estimates in a row (1.5 s), not one: a slow device
      // (a CI runner at 30 fps) lost a syncopated groove's tempo on a single dip.
      if (A.bpm && ++dsp.weak < 3) return;
      A.bpm = 0; dsp.steady = 0; dsp.weak = 0;
      return;
    }
    dsp.weak = 0;
    // Two estimates in a row that agree within 4% say it.
    dsp.steady = dsp.median && Math.abs(period - dsp.median) < dsp.median * 0.04 ? dsp.steady + 1 : 0;
    dsp.median = period;
    dsp.period = dsp.steady ? dsp.period * 0.7 + period * 0.3 : period;
    var was = A.bpm;
    A.bpm = dsp.steady >= 1 ? Math.round(60 / dsp.period) : 0;
    // A new lock starts its phase from the last kick (a beat), not from wherever it drifted.
    if (!was && A.bpm && A.t - dsp.lastKick < dsp.period * 2) dsp.beatPhase = ((A.t - dsp.lastKick) / dsp.period) % 1;
  }
  // A tempo needs something to hear: at least one onset for every three beats over the last
  // seconds. A room's noise has a faint periodicity of its own (about 260 ms, from the audio path)
  // but hardly an onset (0.3-0.5 a second against 0.8 needed at 140 bpm).
  /** @param {number} period */
  function supported(period) {
    var ons = dsp.onsets, now = A.t, heard = 0;
    for (var o = ons.length - 1; o >= 0 && now - ons[o].t < 8; o--) heard++;
    // The list keeps the last 64: where it is full, the rate is over the time it spans.
    var spanS = heard >= ons.length && ons.length >= 64 ? Math.max(1, now - ons[0].t) : 8;
    return heard / spanS >= 0.35 / period;
  }
  // A kick anchors the beat's phase and the bar (count).
  function tempo(t) {
    count(t);
    dsp.lastKick = t;
  }

  /** @param {number} dt @param {number} t @param {boolean} clock */
  function features(dt, t, clock) {
    var b = A.bands;
    var sum = 0, bass = 0, mid = 0, high = 0, moment = 0, flux = 0;
    for (var i = 0; i < BANDS; i++) {
      var v = b[i];
      sum += v;
      moment += v * i;
      flux += Math.max(0, v - dsp.prev[i]);
      if (i < BASS_END) bass += v; else if (i < MID_END) mid += v; else high += v;
    }
    A.level = sum / BANDS;
    A.bass = bass / BASS_END;
    A.mid = mid / (MID_END - BASS_END);
    A.high = high / (BANDS - MID_END);
    // The centroid and the clock's novelty ease by a share a sixtieth of a second, as the other
    // features do by the clock: a share a frame eased them 15 times slower at 4 fps.
    var keepC = Math.pow(0.8, dt * 60), keepF = Math.pow(0.6, dt * 60);
    A.centroid = A.centroid * keepC + (sum > 0.01 ? moment / sum / (BANDS - 1) : 0) * (1 - keepC);
    // The sound's novelty is measured in dB by fromAudio; the clock's from its own bands.
    if (clock) A.flux = A.flux * keepF + Math.min(1, flux / (BANDS * 0.08)) * (1 - keepF);
    A.energy += (A.level - A.energy) * (1 - Math.exp(-dt / 4));
    ['kick', 'snare', 'hat'].forEach(function (name) {
      if (dsp[name].last !== t) A[name] *= Math.exp(-dt / dsp[name].tau);
    });
    if (dsp.downLast !== t) A.downbeat *= Math.exp(-dt / dsp.kick.tau);
    A.change *= Math.exp(-dt / 1.5);
    dsp.prev.set(b);
    if (!clock) {
      // The phase is an oscillator running at the tempo that the onsets pull into step, after the
      // phase locking of algoglyph's Kuramoto plate (dθ/dt = ω + K·sin(ψ − θ),
      // https://korczis.github.io/algoglyph/ , kernels/signal/kuramoto.ts): it never jumps, so a
      // syncopated kick (a hip-hop kick on the and of two) nudges it instead of restarting the
      // beat half-way, as resetting it on every kick did.
      // It keeps running through a short dropout of the tempo (a break, a fill) rather than
      // restarting, which threw the beat to a random phase 4-7 times a song.
      if (A.bpm || (dsp.period > 0 && t - dsp.lastAny < 4)) {
        dsp.beatPhase = (dsp.beatPhase + dt / dsp.period) % 1;
        A.phase = dsp.beatPhase;
      } else {
        dsp.beatPhase = (t * 2) % 1;
        A.phase = dsp.beatPhase;
      }
      // The bar: the beats since the downbeat, counted from the last kick on the grid; without a
      // tempo it runs at 120 bpm, as the beat does.
      var beats = dsp.beatN - dsp.down + 4 + (t - dsp.beatAt) / dsp.period;
      A.bar = A.bpm ? (beats % 4) / 4 : (t * 0.5) % 1;
      structure(dt, t);
    }
  }

  window.SonicAudio = {
    /** The analysis of this frame (shared by every caller within it), as one reader sees it. */
    analyse: analyse,
    /** A new reader for analyse(): its own step and its own beats. */
    reader: reader,
    /** The live features, as last analysed (the same object analyse() returns). */
    features: A,
    /** Draw from another window's analysis (a projector's output): on or off. */
    remote: setRemote,
    /** True while the remote source is on (whether or not its sender is heard now). */
    isRemote: function () { return remote.on; },
    /** One frame of the sender's analysis (static/js/viz-projector.js). */
    receive: receive,
    /** 'tab', 'system', 'device', 'mic' or 'clock'. */
    source: function () { return audio.kind; },
    /** The input heard (a device or the microphone): its id and label; null otherwise. */
    device: function () { return audio.device ? { id: audio.device.id, label: audio.device.label } : null; },
    devices: devices,
    isLoopback: isLoopback,
    resume: resume,
    canShare: canShare,
    /** True while a stream is analysed. */
    listening: function () { return !!audio.analyser; },
    listen: listen,
    stop: stopAudio,
    bestSource: bestSource,
    /** @param {() => void} fn called whenever the source changes */
    onChange: function (fn) { listeners.push(fn); },
    /** A copy of the features a test or a page reads: plain numbers and arrays. */
    snapshot: function () {
      return { level: A.level, bass: A.bass, mid: A.mid, high: A.high, kick: A.kick, snare: A.snare,
        hat: A.hat, flux: A.flux, centroid: A.centroid, bpm: A.bpm, source: A.source,
        bands: Array.from(A.bands), onsets: dsp.onsets.slice(), tempoConf: dsp.tempoConf,
        balance: A.balance, width: A.width, chroma: Array.from(A.chroma), pitch: A.pitch,
        key: A.key, minor: A.minor, keyStrength: A.keyStrength, flatness: A.flatness,
        rolloff: A.rolloff, brightness: A.brightness, loudness: A.loudness, lufs: dsp.lufs, dynamics: A.dynamics,
        dynamicsDb: dsp.dynDb, bar: A.bar, downbeat: A.downbeat, phase: A.phase, novelty: A.novelty,
        section: A.section, change: A.change, cost: dsp.cost,
        frames: dsp.frames, windows: dsp.windows, keyFits: keyFits() };
    },
  };
})();
