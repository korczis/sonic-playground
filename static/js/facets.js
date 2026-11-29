// The views of a facet's list page (templates/components.html facet_views; owner order
// 2026-11-29): grouped (the default, and what the page shows without this script), list, tiles,
// table and previews, with a text filter, a family filter where the facet has groups, a minimum
// count, sort and order. The build renders every view; this module shows the one chosen, hides
// what the filters leave out and puts every view's elements in the chosen order. State lives in
// the URL (?view=&sort=&order=&q=&family=&min=, each only when it is not the default), so every
// arrangement is a link; the module owns those keys only, and every other component's (the
// player's play and t, the visualiser's viz keys) is kept. A page module (static/js/core.js).
window.Sonic.module('facets', function mount() {
  'use strict';
  var root = /** @type {HTMLElement | null} */ (document.querySelector('[data-facet-views]'));
  var form = /** @type {HTMLFormElement | null} */ (root && root.querySelector('form[data-fv-toolbar]'));
  if (!root || !form) return null;
  var Sonic = window.Sonic;
  var cleanup = [];
  var KEYS = ['view', 'sort', 'order', 'q', 'family', 'min'];
  var VIEWS = ['grouped', 'list', 'tiles', 'table', 'previews'];
  // The views list, tiles and previews share one element per term (the cards list, laid out by
  // its data-layout); grouped and table have their own.
  var HOLDER = { grouped: 'grouped', list: 'cards', tiles: 'cards', previews: 'cards', table: 'table' };
  // Each sort's natural order: counts and dates high first, names and groups from the first.
  var NATURAL = { count: 'desc', name: 'asc', newest: 'desc', first: 'asc', artists: 'desc', family: 'asc' };
  var path = window.location.pathname;
  var query = /** @type {HTMLInputElement} */ (form.elements.namedItem('q'));
  var sortSel = /** @type {HTMLSelectElement} */ (form.elements.namedItem('sort'));
  var orderSel = /** @type {HTMLSelectElement} */ (form.elements.namedItem('order'));
  var familySel = /** @type {HTMLSelectElement | null} */ (form.elements.namedItem('family'));
  var minInput = /** @type {HTMLInputElement} */ (form.elements.namedItem('min'));
  var status = /** @type {HTMLElement | null} */ (root.querySelector('[data-fv-status]'));
  var empty = /** @type {HTMLElement | null} */ (root.querySelector('[data-fv-empty]'));
  var collator = new Intl.Collator(document.documentElement.lang || undefined, { sensitivity: 'base', numeric: true });

  // A text as the filter compares it: lower case, without diacritics ("Elektronická" is
  // "elektronicka"), so a reader may type either way in either language.
  function fold(text) {
    return String(text || '').toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '');
  }

  // The groups in the order the page lists them (the family filter's options).
  var rank = {};
  if (familySel) {
    Array.prototype.forEach.call(familySel.options, function (o, i) { if (o.value) rank[o.value] = i; });
  }

  /** @type {Record<string, HTMLElement>} */
  var holders = {};
  root.querySelectorAll('[data-fv-view]').forEach(function (el) {
    holders[/** @type {HTMLElement} */ (el).dataset.fvView] = /** @type {HTMLElement} */ (el);
  });

  // One record per term, from the first element that carries its numbers (its table row; a
  // glossary concept no review uses yet carries its own), with its element in every view.
  var terms = [];
  var byName = {};
  root.querySelectorAll('[data-fv-n]').forEach(function (node) {
    var d = /** @type {HTMLElement} */ (node).dataset;
    if (byName[d.fvTerm]) return;
    var t = {
      name: d.fvTerm, label: d.fvLabel || d.fvTerm, q: fold(d.fvQ), n: Number(d.fvN) || 0,
      newest: d.fvNewest || '', first: d.fvFirst || '', artists: Number(d.fvArtists) || 0,
      family: d.fvFamily || '', hit: true, at: {},
    };
    byName[t.name] = t;
    terms.push(t);
  });
  root.querySelectorAll('[data-fv-term]').forEach(function (node) {
    var el = /** @type {HTMLElement} */ (node);
    var t = byName[el.dataset.fvTerm];
    var holder = /** @type {HTMLElement | null} */ (el.closest('[data-fv-view]'));
    if (t && holder) t.at[holder.dataset.fvView] = el;
  });

  function byDate(a, b) { return a < b ? -1 : a > b ? 1 : 0; }
  var KEY = {
    count: function (a, b) { return a.n - b.n; },
    name: function (a, b) { return collator.compare(a.label, b.label); },
    newest: function (a, b) { return byDate(a.newest, b.newest); },
    first: function (a, b) { return byDate(a.first, b.first); },
    artists: function (a, b) { return a.artists - b.artists; },
    family: function (a, b) {
      var x = a.family in rank ? rank[a.family] : 1e6;
      var y = b.family in rank ? rank[b.family] : 1e6;
      return x - y;
    },
  };
  // The chosen key in the chosen direction; equal terms most used first, then by name.
  function compare(s) {
    var dir = s.order === 'asc' ? 1 : -1;
    var key = KEY[s.sort];
    return function (a, b) { return dir * key(a, b) || b.n - a.n || collator.compare(a.label, b.label); };
  }

  // The state the URL names; anything it does not know is the default.
  function read() {
    var p = new URLSearchParams(window.location.search);
    var min = parseInt(p.get('min') || '', 10);
    var s = {
      view: p.get('view') || '', sort: p.get('sort') || '', order: p.get('order') || '',
      q: p.get('q') || '', family: p.get('family') || '', min: min > 0 ? min : 0,
    };
    if (VIEWS.indexOf(s.view) < 0) s.view = 'grouped';
    if (!(s.sort in NATURAL) || (s.sort === 'family' && !familySel)) s.sort = 'count';
    if (s.order !== 'asc' && s.order !== 'desc') s.order = NATURAL[s.sort];
    if (!(s.family in rank)) s.family = '';
    return s;
  }

  // The state in the URL: only this module's keys change, only what differs from the default is
  // written, the hash stays.
  function write(s, push, hash) {
    var p = new URLSearchParams(window.location.search);
    KEYS.forEach(function (k) { p.delete(k); });
    if (s.view !== 'grouped') p.set('view', s.view);
    if (s.sort !== 'count') p.set('sort', s.sort);
    if (s.order !== NATURAL[s.sort]) p.set('order', s.order);
    if (s.q) p.set('q', s.q);
    if (s.family) p.set('family', s.family);
    if (s.min) p.set('min', String(s.min));
    var url = window.location.pathname + (p.toString() ? '?' + p : '') + (hash === undefined ? window.location.hash : hash);
    if (url === window.location.pathname + window.location.search + window.location.hash) return;
    if (push) window.history.pushState(null, '', url);
    else window.history.replaceState(window.history.state, '', url);
  }

  var current = read();

  // The previews' stills arrive only with the previews view: each term's <template> is cloned in
  // once, and its images still load lazily, as they come near the screen.
  function stills() {
    root.querySelectorAll('template[data-fv-stills]').forEach(function (node) {
      var tpl = /** @type {HTMLTemplateElement} */ (node);
      tpl.replaceWith(tpl.content.cloneNode(true));
    });
  }

  function show(s) {
    current = s;
    // The controls say the state (a URL or Back may have set it).
    if (document.activeElement !== query) query.value = s.q;
    sortSel.value = s.sort;
    orderSel.value = s.order;
    if (familySel) familySel.value = s.family;
    minInput.value = s.min ? String(s.min) : '';
    root.querySelectorAll('[data-fv-set-view]').forEach(function (b) {
      b.setAttribute('aria-pressed', String(/** @type {HTMLElement} */ (b).dataset.fvSetView === s.view));
    });
    root.querySelectorAll('th[data-fv-col]').forEach(function (node) {
      var th = /** @type {HTMLElement} */ (node);
      var dir = th.dataset.fvCol === s.sort ? (s.order === 'asc' ? 'ascending' : 'descending') : 'none';
      if (dir === 'none') th.removeAttribute('aria-sort'); else th.setAttribute('aria-sort', dir);
      th.querySelectorAll('[data-fv-dir]').forEach(function (icon) {
        /** @type {HTMLElement} */ (icon).hidden = /** @type {HTMLElement} */ (icon).dataset.fvDir !== dir;
      });
    });

    var words = fold(s.q).split(/\s+/).filter(Boolean);
    var holder = HOLDER[s.view];
    var shown = 0;
    var total = 0;
    terms.forEach(function (t) {
      t.hit = t.n >= s.min && (!s.family || t.family === s.family)
        && words.every(function (w) { return t.q.indexOf(w) >= 0; });
      if (t.at[holder]) {
        total += 1;
        if (t.hit) shown += 1;
      }
    });
    // Every view's elements in the chosen order, each within its own parent (a group's grid,
    // the cards list, the table's body), and hidden where the filters leave the term out.
    terms.slice().sort(compare(s)).forEach(function (t) {
      Object.keys(t.at).forEach(function (h) {
        var el = t.at[h];
        el.hidden = !t.hit;
        if (el.parentElement) el.parentElement.appendChild(el);
      });
    });
    root.querySelectorAll('[data-fv-group]').forEach(function (node) {
      var section = /** @type {HTMLElement} */ (node);
      section.hidden = !section.querySelector('[data-fv-term]:not([hidden])');
      var chip = /** @type {HTMLElement | null} */ (root.querySelector('[data-fv-chip="' + section.dataset.fvGroup + '"]'));
      if (chip) chip.hidden = section.hidden;
    });
    if (holders.cards && holder === 'cards') holders.cards.dataset.layout = s.view;
    if (s.view === 'previews') stills();
    Object.keys(holders).forEach(function (h) { holders[h].hidden = h !== holder || shown === 0; });
    if (empty) empty.hidden = shown !== 0;
    if (status) status.textContent = Sonic.t('facet.status', { shown: shown, n: total });
    root.dataset.fvState = s.view;
  }

  function change(patch, push) {
    var s = Object.assign({}, current, patch);
    show(s);
    write(s, push);
  }

  var timer = /** @type {ReturnType<typeof setTimeout> | undefined} */ (undefined);
  query.addEventListener('input', function () {
    clearTimeout(timer);
    timer = setTimeout(function () { change({ q: query.value.trim() }, false); }, 150);
  });
  form.addEventListener('change', function (event) {
    var target = event.target;
    if (target === query) return;
    if (target === sortSel) change({ sort: sortSel.value, order: NATURAL[sortSel.value] }, true);
    else if (target === orderSel) change({ order: orderSel.value }, true);
    else if (target === familySel) change({ family: familySel.value }, true);
    else if (target === minInput) change({ min: Math.max(0, parseInt(minInput.value, 10) || 0) }, true);
  });
  // The toolbar acts as the reader types; Enter in the filter or the minimum keeps what was
  // typed at once, as its own history entry. The form has no submit button, so it never submits
  // (the page is never left): two fields and no button block the browser's implicit submission.
  form.addEventListener('keydown', function (event) {
    if (event.key !== 'Enter' || (event.target !== query && event.target !== minInput)) return;
    event.preventDefault();
    clearTimeout(timer);
    change({ q: query.value.trim(), min: Math.max(0, parseInt(minInput.value, 10) || 0) }, true);
  });

  root.addEventListener('click', function (event) {
    var origin = /** @type {Element} */ (event.target);
    var viewButton = /** @type {HTMLElement | null} */ (origin.closest('[data-fv-set-view]'));
    if (viewButton) {
      change({ view: viewButton.dataset.fvSetView }, true);
      return;
    }
    var sortButton = /** @type {HTMLElement | null} */ (origin.closest('[data-fv-sort]'));
    if (sortButton) {
      var key = sortButton.dataset.fvSort;
      change(key === current.sort ? { order: current.order === 'asc' ? 'desc' : 'asc' }
        : { sort: key, order: NATURAL[key] }, true);
      return;
    }
    if (origin.closest('[data-fv-reset]')) {
      clearTimeout(timer);
      query.value = '';
      change({ q: '', family: '', min: 0, sort: 'count', order: NATURAL.count }, true);
      query.focus();
      return;
    }
    // A family named in another view opens its section: the grouped view, with the filters as
    // they are (the term that names the family is shown, so its section is too), then the
    // anchor as a link to it would. In the grouped view the router follows the anchor.
    var a = /** @type {HTMLAnchorElement | null} */ (origin.closest('a[href^="#family-"]'));
    if (!a || current.view === 'grouped' || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    var section = document.getElementById('family-' + a.hash.slice('#family-'.length));
    if (!section) return;
    event.preventDefault();
    change({ view: 'grouped' }, true);
    write(current, false, a.hash);
    section.scrollIntoView();
  });

  // Back and Forward within the page (the router leaves a change of query on the same page to
  // its page's modules): the state of the entry.
  function onPop() {
    if (window.location.pathname === path) show(read());
  }
  window.addEventListener('popstate', onPop);
  cleanup.push(function () { window.removeEventListener('popstate', onPop); });
  // The status line is the module's own text: re-rendered when the language's strings arrive.
  cleanup.push(Sonic.on('sonic:locale', function () { show(current); }));

  form.hidden = false;
  show(current);
  return function unmount() {
    clearTimeout(timer);
    cleanup.forEach(function (fn) { fn(); });
  };
});
