// The visualiser's technical pages (templates/visualizer-tech.html, visualizer-directory.html):
// live meters of the analysis, and a YouTube link played by the site's player with the reader's
// explicit choice of what to analyse (SonicVisualizer.listen, ADR 0009). Mounted on every page by
// the router; a page without either root mounts nothing.
(function () {
  'use strict';
  var Sonic = window.Sonic;
  if (!Sonic || typeof Sonic.module !== 'function') return;
  Sonic.module('visualizer-tech', function mount() {
    var root = document.querySelector('#visualizer-tech, #visualizer-directory');
    if (!root) return null;
    var form = /** @type {HTMLFormElement | null} */ (root.querySelector('[data-youtube-form]'));
    var status = root.querySelector('[data-youtube-status]');
    var statusKey = 'viztech.permission';
    function say(key) {
      statusKey = key;
      var message = root.querySelector('[data-tech-message="' + key + '"]');
      if (message) status.textContent = message.textContent;
    }
    function localizeStatus() { say(statusKey); }
    document.addEventListener('sonic:locale', localizeStatus);
    var timer = window.setInterval(function () {
      if (!window.SonicVisualizer || !window.SonicVisualizer.analysis) return;
      var a = window.SonicVisualizer.analysis();
      ['bass', 'mid', 'high', 'flux'].forEach(function (key) {
        var meter = /** @type {HTMLMeterElement | null} */ (
          root.querySelector('[data-tech-meter="' + key + '"]'));
        var output = /** @type {HTMLOutputElement | null} */ (
          root.querySelector('[data-tech-value="' + key + '"]'));
        var value = Number(a[key]) || 0;
        if (meter) meter.value = Math.max(0, Math.min(2, value));
        if (output) output.value = value.toFixed(2);
      });
    }, 160);
    function videoId(raw) {
      var u;
      try { u = new URL(raw); } catch (e) { return null; }
      var host = u.hostname.toLowerCase().replace(/^www\./, '');
      if (host === 'youtu.be') return u.pathname.split('/').filter(Boolean)[0] || null;
      var hosts = ['youtube.com', 'music.youtube.com', 'm.youtube.com', 'youtube-nocookie.com'];
      if (hosts.indexOf(host) < 0) return null;
      if (u.pathname === '/watch') return u.searchParams.get('v');
      var parts = u.pathname.split('/').filter(Boolean);
      return ['embed', 'shorts', 'live', 'v'].indexOf(parts[0]) >= 0 ? parts[1] || null : null;
    }
    function submit(event) {
      event.preventDefault();
      var input = /** @type {HTMLInputElement} */ (form.querySelector('[name="youtube"]'));
      var select = /** @type {HTMLSelectElement} */ (form.querySelector('[name="source"]'));
      var source = /** @type {'tab' | 'system' | 'mic'} */ (select.value);
      var id = videoId(input.value.trim());
      if (!id || !/^[A-Za-z0-9_-]{11}$/.test(id)) {
        say('viztech.invalid_url');
        input.focus();
        return;
      }
      if (!window.SonicPlayer || !window.SonicVisualizer) {
        say('viztech.player_not_ready');
        return;
      }
      window.SonicPlayer.playNow({ youtube: id, track: Sonic.t('viztech.youtube_track') });
      window.SonicVisualizer.open(root.getAttribute('data-mode'));
      window.SonicVisualizer.listen(source).then(function () {
        say('viztech.capture_connected');
      }).catch(function (error) {
        var silent = error && error.message === 'no-audio';
        say(silent ? 'viztech.capture_no_audio' : 'viztech.capture_failed');
      });
    }
    if (form) form.addEventListener('submit', submit);
    return function unmount() {
      window.clearInterval(timer);
      if (form) form.removeEventListener('submit', submit);
      document.removeEventListener('sonic:locale', localizeStatus);
    };
  });
})();
