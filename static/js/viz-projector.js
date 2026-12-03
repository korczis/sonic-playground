// The projector: the visualiser on a club's projector, with nothing else on it (the owner,
// 2026-11-29: "uplne fullscreen - bez ovladacich prvku, ramecku, cehokoliv"). Two ways, chosen by
// the screens the computer has (.ai/repo/knowledge/curated/owner-answers-2026-11-29.md):
//
//   output  A second screen (a projector) is attached: "Project" opens an output window on it
//           (?viz.output=1), placed with the Window Management API where the browser has it, and
//           filling that screen at its first click or key (a browser enters fullscreen only on a
//           gesture in that window). The output window shows the picture alone: no shell, no
//           player, no controls, no cursor; it draws from this window's analysis, sent every frame
//           over a BroadcastChannel (SonicAudio's remote source), and follows this window's mode
//           and live controls. This window keeps the controls and the playing video: YouTube's
//           terms require a visible player (player-and-background-playback).
//   bare    One screen: the picture fills it, bare, from an audio input (a mixer's line-in, a
//           loopback or the microphone: the remembered device, else the default input), and the
//           player is paused, because a playing video is never hidden. Escape (leaving
//           fullscreen) ends it; so does the player starting to play.
//
// Both keep the screen awake (Screen Wake Lock) while they show. The flash governor of
// static/js/viz-map.js binds the output as every picture (the owner kept WCAG 2.3.1).
//
// What plays: SonicProjector.playing() names the track that plays (its artist and title), for a
// picture that sets it in type (marquee, static/js/viz-data.js): the player's current track here,
// the controller's in an output window (its state message carries it, sent again when it changes).
(function () {
  'use strict';
  var Sonic = window.Sonic;
  var SA = window.SonicAudio;
  var V = window.SonicVisualizer;
  var html = document.documentElement;
  var CHANNEL = 'sonic-viz-projector';
  if (!V || !SA) return; // untested: every page loads the visualiser and its audio first
  var here = new URL(location.href).searchParams;
  var output = here.get('viz.output') === '1';
  var channel = 'BroadcastChannel' in window ? new BroadcastChannel(CHANNEL) : null;
  // One projection, one session: the controller names it in the output's URL (viz.session) and on
  // every message, so another tab or an old output window never takes the picture over (Codex's
  // review, 2026-11-29).
  var session = output ? here.get('viz.session') || '' : '';

  // ---- What plays. -----------------------------------------------------------------------------

  /** @type {{artist: string, title: string} | null} the controller's track (an output window) */
  var heard = null;
  /** The track that plays (the player's current one; in an output window the controller's), or
   *  null when nothing is queued. @returns {{artist: string, title: string} | null} */
  function playing() {
    if (output) return heard;
    var P = window.SonicPlayer;
    var s = P && P.state ? P.state() : null;
    var t = s && s.queue[s.index];
    return t ? { artist: t.artist || '', title: t.track || '' } : null;
  }

  // ---- The screen stays awake while the picture is projected. ------------------------------

  /** @type {any} */
  var lock = null;
  var wantLock = false;
  function wake(on) {
    wantLock = on;
    var nav = /** @type {any} */ (navigator);
    if (!on) {
      if (lock) lock.release().catch(function () {});
      lock = null;
      return;
    }
    if (lock || !nav.wakeLock || document.hidden) return;
    nav.wakeLock.request('screen').then(function (l) {
      lock = l;
      html.setAttribute('data-viz-awake', '');
      l.addEventListener('release', function () { lock = null; html.removeAttribute('data-viz-awake'); });
      if (!wantLock) wake(false);
    }).catch(function () { /* refused (battery saver, a policy): the screen may sleep */ });
  }
  // A hidden page loses its lock; it is asked again when the page shows.
  document.addEventListener('visibilitychange', function () { if (wantLock && !document.hidden) wake(true); });

  function fill() {
    if (document.fullscreenElement || !html.requestFullscreen) return Promise.resolve();
    return html.requestFullscreen({ navigationUI: 'hide' }).catch(function () {});
  }

  // ---- The output window. --------------------------------------------------------------------

  if (output) {
    html.setAttribute('data-viz-output', '');
    SA.remote(true);
    // The first click or key fills the screen; after that only Escape (the browser's) leaves it.
    // A capture the controller shares is asked for here too, on the same gesture (a browser shares
    // a screen only on a gesture in the window that asks; static/js/viz-video.js).
    var gesture = function () { fill(); if (window.SonicVizVideo) window.SonicVizVideo.gesture(); };
    window.addEventListener('pointerdown', gesture);
    window.addEventListener('keydown', gesture);
    document.addEventListener('fullscreenchange', function () {
      html.toggleAttribute('data-viz-filled', !!document.fullscreenElement);
    });
    wake(true);
    if (!V.mode()) V.open();
    V.cycle(true);
    window.SonicProjector = { project: function () {}, bare: function () { return false; },
      projecting: function () { return false; }, stop: function () {}, playing: playing };
    if (channel) {
      channel.onmessage = function (e) {
        var d = e.data || {};
        if (!session || d.session !== session) return;
        if (d.type === 'frame') SA.receive(d.a);
        else if (d.type === 'state') apply(d);
        else if (d.type === 'track') heard = d.track || null;
      };
      channel.postMessage({ type: 'hello', session: session });
    }
    return;
  }

  // The last cue the output played (its number in the controller's show).
  var cueSeen = 0;
  /**
   * The controller's state, followed by the output: its overlays, a new cue's transition (played
   * here as there, so both screens change together), else its mode and live controls; and the
   * video, which the output opens itself (static/js/viz-video.js follow).
   * @param {{mode: string, params: Record<string, number>, cycle: boolean, overlays?: string[], cue?: VizCue | null, track?: {artist: string, title: string} | null, video?: SonicVizVideoState}} d
   */
  function apply(d) {
    heard = d.track || null;
    if (d.overlays && d.overlays.join() !== V.overlays().join()) V.overlays(d.overlays);
    if (d.cue && d.cue.n !== cueSeen) {
      cueSeen = d.cue.n;
      // The cue's mode and parameters from the set's own data: the controller's state still names
      // the mode it is leaving.
      var set = V.registry().sets.filter(function (x) { return x.id === d.cue.set; })[0];
      var cue = set && set.cues[d.cue.index];
      if (cue) V.transition(d.cue.kind, cue.mode, cue.params || {}, d.cue.ms);
    }
    // The video follows at once (static/js/viz-video.js follow), a transition or not.
    if (d.video && window.SonicVizVideo) window.SonicVizVideo.follow(d.video);
    // While a transition plays its own mode change comes at its middle: the state sent meanwhile
    // waits for the next.
    if (V.transitioning()) return;
    if (d.mode && d.mode !== V.mode()) V.set(d.mode);
    var now = V.params() || {};
    Object.keys(d.params || {}).forEach(function (k) {
      if (now[k] !== d.params[k]) V.param(k, d.params[k]);
    });
    V.cycle(!!d.cycle);
  }

  // ---- The controller: the window that holds the sound and the controls. ----------------------

  /** @type {Window | null} */
  var out = null;
  var raf = 0;
  function state() {
    var open = !!V.mode();
    var s = V.state();
    // While this window shows the picture it changes the mode and the output follows; closed, the
    // output walks the modes by itself.
    var video = window.SonicVizVideo ? window.SonicVizVideo.state() : undefined;
    return { type: 'state', session: session, mode: s.mode, params: s.params, cycle: open ? false : s.cycle,
      overlays: s.overlays, cue: s.cue, track: playing(), video: video };
  }
  // The track is looked at twice a second while the output shows, and sent when it changed (the
  // player tells nobody; its state() is a copy, too large to take every frame). Only the track:
  // the whole state set a cycling output back to the controller's mode on every new track (a
  // review, 2026-12-01).
  var trackAt = 0, trackKey = '';
  function send() {
    raf = requestAnimationFrame(send);
    if (!out || out.closed) { stopSending(); return; }
    if (!channel) return; // untested: every browser the smoke runs has BroadcastChannel
    channel.postMessage({ type: 'frame', session: session, a: SA.analyse() });
    var now = performance.now();
    if (now - trackAt < 500) return;
    trackAt = now;
    var key = JSON.stringify(playing());
    if (key !== trackKey) { trackKey = key; channel.postMessage({ type: 'track', session: session, track: playing() }); }
  }
  function stopSending() {
    cancelAnimationFrame(raf);
    raf = 0;
    out = null;
    html.removeAttribute('data-viz-projecting');
    V.notify();
  }
  if (channel) {
    channel.onmessage = function (e) {
      var d = e.data || {};
      if (d.type === 'hello' && channel && out && d.session === session) channel.postMessage(state());
    };
  }
  V.onState(function () { if (out && channel) channel.postMessage(state()); });
  if (window.SonicVizVideo) window.SonicVizVideo.onChange(function () { if (out && channel) channel.postMessage(state()); });

  /** The URL of the output: the site's root with the picture's keys. */
  function outputUrl() {
    var s = V.state();
    var u = new URL((Sonic.base || '') + '/', location.href);
    u.searchParams.set('viz.output', '1');
    u.searchParams.set('viz.session', session);
    u.searchParams.set('viz', s.mode);
    Object.keys(s.params).forEach(function (k) { u.searchParams.set('viz.' + k, String(s.params[k])); });
    if (s.overlays.length) u.searchParams.set('viz.overlay', s.overlays.join(','));
    return u.href;
  }

  /** @param {any} screenInfo the screen to place the window on, or null */
  function openOutput(screenInfo) {
    var features = 'popup';
    if (screenInfo) {
      features += ',left=' + screenInfo.availLeft + ',top=' + screenInfo.availTop
        + ',width=' + screenInfo.availWidth + ',height=' + screenInfo.availHeight;
    }
    var w = window.open(outputUrl(), 'sonic-projector', features);
    if (!w) { V.say(Sonic.t('viz.project_blocked'), true); return; }
    out = w;
    html.setAttribute('data-viz-projecting', '');
    if (!raf) raf = requestAnimationFrame(send);
    V.say(Sonic.t('viz.project_on'), true);
    V.notify();
  }

  /** The second screen: the largest one that is not this window's. */
  function project() {
    if (out && !out.closed) { out.focus(); return; }
    // A new projection, a new session: an older output window no longer follows this one.
    session = Math.random().toString(36).slice(2, 10);
    var w = /** @type {any} */ (window);
    if (window.screen && /** @type {any} */ (window.screen).isExtended) {
      if (typeof w.getScreenDetails === 'function') {
        w.getScreenDetails().then(function (/** @type {any} */ details) {
          var others = details.screens.filter(function (/** @type {any} */ s) { return s !== details.currentScreen; });
          others.sort(function (/** @type {any} */ a, /** @type {any} */ b) { return b.width * b.height - a.width * a.height; });
          openOutput(others[0] || null);
        }, function () { openOutput(null); });
      } else openOutput(null); // untested: a second screen in a browser without the Window Management API
      return;
    }
    bare(true);
  }

  // ---- Bare, on one screen. ----------------------------------------------------------------

  var isBare = false;
  // Whether bare has filled the screen: only leaving a fullscreen it was in ends it (a refused
  // request, or a late event of an earlier exit, leaves it bare on the page).
  var bareFilled = false;
  // An exit from fullscreen this module asked for and the browser has not finished: a fullscreen
  // still showing then is not one bare fills (a bare started at once must not end on its event).
  var exiting = false;
  // A fullscreen bare asked for that the browser has not yet shown, and whether bare ended
  // meanwhile: a player started before the grant leaves that fullscreen once it shows, else the
  // page stayed fullscreen with bare off (CI run 46949836676). The grant resolves fill() a frame
  // before its fullscreenchange; the exit waits for the event, the end of the browser's entry.
  var asking = false;
  var leaveOnGrant = false;
  function leave() {
    exiting = true;
    document.exitFullscreen().catch(function () { exiting = false; });
  }
  /** @param {boolean} on */
  function bare(on) {
    if (on === isBare) return;
    isBare = on;
    bareFilled = on && !!document.fullscreenElement && !exiting;
    html.toggleAttribute('data-viz-bare', on);
    wake(on);
    if (!on) {
      if (document.fullscreenElement) leave();
      else if (asking) leaveOnGrant = true;
      V.notify();
      return;
    }
    leaveOnGrant = false;
    if (!V.mode()) V.open();
    // A playing video is never hidden: it pauses first.
    if (html.getAttribute('data-player-state') === 'playing' && window.SonicPlayer) window.SonicPlayer.toggle();
    // The sound of the room or the mixer: the remembered input, else the default one.
    if (SA.source() === 'clock') {
      var remembered = V.state().device;
      (remembered ? SA.listen('device', remembered) : SA.listen('mic')).catch(function () {
        V.say(Sonic.t('viz.denied'), true);
      });
    }
    if (!document.fullscreenElement) {
      asking = true;
      // A refused request (or no Fullscreen API) shows nothing: no grant is awaited any more.
      fill().then(function () { if (!document.fullscreenElement) asking = leaveOnGrant = false; });
    }
    V.notify();
  }
  document.addEventListener('fullscreenchange', function () {
    // An exit is finished whoever asked for it: a flag left set would keep a later bare from
    // ending on Escape.
    if (!document.fullscreenElement) exiting = false;
    else if (asking) {
      asking = false;
      if (leaveOnGrant) { leaveOnGrant = false; leave(); return; }
    }
    if (!isBare) return;
    if (document.fullscreenElement) bareFilled = true;
    else if (bareFilled) bare(false);
  });
  // The player starts (a media key, the lock screen): the video shows again.
  new MutationObserver(function () {
    if (isBare && html.getAttribute('data-player-state') === 'playing') bare(false);
  }).observe(html, { attributes: true, attributeFilter: ['data-player-state'] });
  // The picture closes: so does bare.
  V.onState(function () { if (isBare && !V.mode()) bare(false); });

  // The cluster's button, and the key table's action "project" (P; Shift+P stays the player's
  // previous track, data/visualizer.json "keys").
  document.addEventListener('click', function (e) {
    var t = /** @type {HTMLElement} */ (e.target);
    if (t.closest && t.closest('[data-viz-project]')) { e.preventDefault(); project(); }
  });
  V.action('project', project);

  window.SonicProjector = {
    project: project,
    bare: function (on) { bare(!!on); return isBare; },
    projecting: function () { return !!out && !out.closed; },
    stop: function () { if (out && !out.closed) out.close(); stopSending(); },
    playing: playing,
  };
})();
