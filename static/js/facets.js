// The views of a facet's list page (templates/components.html facet_views; owner order
// 2026-11-29): grouped (the default, the only view in the page's HTML, and what the page shows
// without this script), list, tiles, table and previews, with a text filter, a family filter
// where the facet has groups, a minimum count, sort and order. The terms and their numbers come
// from static/data/facets.json (scripts/catalog.py), fetched once and cached; the other views are
// built from it the first time they are shown. This module shows the view chosen, hides what the
// filters leave out and puts every view's elements in the chosen order. State lives in the URL
// (?view=&sort=&order=&q=&family=&min=, each only when it is not the default), so every
// arrangement is a link; the module owns those keys only, and every other component's (the
// player's play and t, the visualiser's viz keys) is kept. A page module (static/js/core.js).
(function () {
  'use strict';
  var Sonic = window.Sonic;
  // The data of every facet, once per page life; a failed fetch is forgotten, so the next page
  // asks again (as Sonic.catalog() does).
  var loading = {};
  function facetData(url) {
    if (!loading[url]) {
      loading[url] = fetch(url).then(function (r) {
        if (!r.ok) throw new Error('facets: HTTP ' + r.status);
        return r.json();
      });
      loading[url].catch(function () { delete loading[url]; });
    }
    return loading[url];
  }

  /** An element with its classes, attributes (null ones left out) and children (text or nodes). */
  function h(tag, cls, attrs, kids) {
    var el = document.createElement(tag);
    if (cls) el.className = cls;
    Object.keys(attrs || {}).forEach(function (k) {
      if (attrs[k] !== null && attrs[k] !== undefined) el.setAttribute(k, String(attrs[k]));
    });
    (kids || []).forEach(function (k) { if (k !== null && k !== undefined) el.append(k); });
    return el;
  }
  /** An interface string as text static/js/i18n.js can apply again (a slow bundle, a language). */
  function str(key, vars) {
    return h('span', '', { 'data-i18n': key, 'data-i18n-vars': vars ? JSON.stringify(vars) : null }, [Sonic.t(key, vars)]);
  }
  /** An accessible name from an interface string, the same way. */
  function named(key, vars, el) {
    el.setAttribute('aria-label', Sonic.t(key, vars));
    el.setAttribute('data-i18n-aria-label', key);
    el.setAttribute('data-i18n-vars', JSON.stringify(vars));
    return el;
  }
  // A text as the filter compares it: lower case, without diacritics ("Elektronická" is
  // "elektronicka"), so a reader may type either way in either language.
  function fold(text) {
    return String(text || '').toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '');
  }
  function byText(a, b) { return a < b ? -1 : a > b ? 1 : 0; }

  // Pro classes of the built views (Tailwind reads them here: every class is written whole).
  var CLS = {
    item: 'flex flex-col overflow-hidden rounded-lg border border-gray-200 bg-white shadow-sm transition-shadow hover:shadow-md group-data-[layout=list]/fv:flex-row group-data-[layout=list]/fv:items-center group-data-[layout=list]/fv:rounded-none group-data-[layout=list]/fv:border-0 group-data-[layout=list]/fv:shadow-none group-data-[layout=list]/fv:hover:bg-gray-50 dark:border-gray-700 dark:bg-gray-800 dark:group-data-[layout=list]/fv:hover:bg-gray-700',
    mosaic: 'hidden aspect-video grid-cols-2 grid-rows-2 gap-px bg-gray-200 group-data-[layout=previews]/fv:grid dark:bg-gray-700',
    still: 'group/still relative block overflow-hidden bg-gray-100 focus:outline-none focus:ring-2 focus:ring-inset focus:ring-primary-500 dark:bg-gray-700',
    stillImg: 'h-full w-full object-cover transition duration-300 group-hover/still:scale-105',
    blank: 'block bg-gradient-to-br from-primary-600 via-primary-800 to-pink-800',
    body: 'flex min-w-0 flex-1 flex-col gap-3 p-4 group-data-[layout=list]/fv:py-2.5',
    grid: 'grid min-w-0 grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-2 group-data-[layout=list]/fv:grid-cols-[minmax(0,1fr)_auto_auto] sm:group-data-[layout=list]/fv:grid-cols-[minmax(0,1fr)_auto_auto_auto] sm:group-data-[layout=list]/fv:gap-x-4',
    label: 'col-start-1 row-start-1 min-w-0 truncate text-base font-semibold text-gray-900 hover:text-primary-700 hover:underline focus:outline-none focus:ring-2 focus:ring-primary-300 group-data-[layout=list]/fv:text-sm dark:text-white dark:hover:text-primary-400 dark:focus:ring-primary-800',
    family: 'inline-flex w-fit items-center rounded-md bg-gray-100 px-2 py-0.5 text-xs font-medium text-gray-800 hover:bg-gray-200 focus:outline-none focus:ring-2 focus:ring-gray-300 dark:bg-gray-700 dark:text-gray-300 dark:hover:bg-gray-600 dark:focus:ring-gray-600',
    familyCard: 'col-span-2 col-start-1 row-start-2 justify-self-start group-data-[layout=list]/fv:hidden sm:group-data-[layout=list]/fv:inline-flex sm:group-data-[layout=list]/fv:col-span-1 sm:group-data-[layout=list]/fv:col-start-2 sm:group-data-[layout=list]/fv:row-start-1 sm:group-data-[layout=list]/fv:justify-self-end',
    count: 'inline-flex shrink-0 items-center justify-center rounded-full bg-primary-100 px-2.5 py-0.5 text-xs font-semibold tabular-nums text-primary-800 hover:bg-primary-200 focus:outline-none focus:ring-2 focus:ring-primary-300 dark:bg-primary-900 dark:text-primary-300 dark:hover:bg-primary-800 dark:focus:ring-primary-800',
    countCard: 'col-start-2 row-start-1 justify-self-end sm:group-data-[layout=list]/fv:col-start-3',
    // The value of the sort key in a list row: always when the list is sorted by it, else from sm.
    keyOn: 'col-start-3 row-start-1 hidden shrink-0 items-center whitespace-nowrap text-xs tabular-nums text-gray-500 group-data-[layout=list]/fv:inline-flex sm:group-data-[layout=list]/fv:col-start-4 dark:text-gray-400',
    keyQuiet: 'col-start-3 row-start-1 hidden shrink-0 items-center whitespace-nowrap text-xs tabular-nums text-gray-500 sm:group-data-[layout=list]/fv:inline-flex sm:group-data-[layout=list]/fv:col-start-4 dark:text-gray-400',
    meta: 'space-y-3 group-data-[layout=list]/fv:hidden',
    bar: 'h-1.5 w-full rounded-full bg-gray-200 dark:bg-gray-700',
    barFill: 'h-1.5 rounded-full bg-primary-600 dark:bg-primary-500',
    small: 'mt-1.5 text-xs text-gray-500 dark:text-gray-400',
    dt: 'text-gray-500 dark:text-gray-400',
    dd: 'font-medium tabular-nums text-gray-900 dark:text-white',
    link: 'font-medium text-primary-700 hover:underline focus:outline-none focus:ring-2 focus:ring-primary-300 dark:text-primary-400 dark:focus:ring-primary-800',
    row: 'group/row border-t border-gray-200 hover:bg-gray-50 dark:border-gray-700 dark:hover:bg-gray-700',
    rowHead: 'sticky left-0 z-10 whitespace-nowrap bg-white px-4 py-3 font-medium text-gray-900 transition-shadow group-hover/row:bg-gray-50 group-data-[scrolled]/rg:shadow-[6px_0_8px_-6px_rgb(0_0_0/0.25)] dark:bg-gray-800 dark:text-white dark:group-hover/row:bg-gray-700',
    rowLink: 'hover:text-primary-700 hover:underline focus:outline-none focus:ring-2 focus:ring-primary-300 dark:hover:text-primary-400 dark:focus:ring-primary-800',
    cell: 'px-4 py-3',
    cellNo: 'whitespace-nowrap px-4 py-3 tabular-nums',
  };

  window.Sonic.module('facets', function mount() {
    var root = /** @type {HTMLElement | null} */ (document.querySelector('[data-facet-views]'));
    var form = /** @type {HTMLFormElement | null} */ (root && root.querySelector('form[data-fv-toolbar]'));
    if (!root || !form) return null;
    var page = /** @type {HTMLElement} */ (root);
    var toolbar = /** @type {HTMLFormElement} */ (form);
    var alive = true;
    var cleanup = [];
    // The view a link names holds its skeleton until the data is here (the page's head set the
    // flag on a load; a router navigation does it here, before the page is painted).
    var html = document.documentElement;
    var pending = /^(list|tiles|table|previews)$/.exec(new URLSearchParams(window.location.search).get('view') || '');
    if (pending) html.dataset.fvPendingState = pending[0];
    facetData(page.dataset.src || '').then(function (data) {
      if (alive) cleanup.push(start(page, toolbar, data));
    }).catch(function () {
      // The grouped view, as the build made it, says why it is the only one.
      delete html.dataset.fvPendingState;
      toolbar.hidden = true;
      /** @type {HTMLElement} */ (page.querySelector('[data-fv-failed]')).hidden = false;
    });
    return function unmount() {
      alive = false;
      delete html.dataset.fvPendingState;
      cleanup.forEach(function (fn) { fn(); });
    };
  });

  /** The views of one page, from the data; returns what unmounting undoes. */
  function start(root, form, data) {
    var kind = root.dataset.facetViews;
    var KEYS = ['view', 'sort', 'order', 'q', 'family', 'min'];
    var VIEWS = ['grouped', 'list', 'tiles', 'table', 'previews'];
    // The views list, tiles and previews share one element per term (the cards list, laid out by
    // its data-layout); grouped and table have their own.
    var HOLDER = { grouped: 'grouped', list: 'cards', tiles: 'cards', previews: 'cards', table: 'table' };
    // Each sort's natural order: counts and dates high first, names and groups from the first.
    var NATURAL = { count: 'desc', name: 'asc', newest: 'desc', first: 'asc', artists: 'desc', family: 'asc' };
    var path = window.location.pathname;
    var lang = document.documentElement.lang;
    var prefix = lang === data.default ? '' : lang + '/';
    var home = Sonic.base + '/' + prefix;
    var missing = (data.missing[lang] || {})[kind] || [];
    var groups = data.families[kind] || [];
    var groupKey = {};
    groups.forEach(function (g) { groupKey[g.id] = g.key; });
    var cleanup = [];
    var el = function (sel) { return /** @type {HTMLElement | null} */ (root.querySelector(sel)); };
    var query = /** @type {HTMLInputElement} */ (form.elements.namedItem('q'));
    var viewSel = /** @type {HTMLSelectElement} */ (form.elements.namedItem('view'));
    var sortSel = /** @type {HTMLSelectElement} */ (form.elements.namedItem('sort'));
    var orderSel = /** @type {HTMLSelectElement} */ (form.elements.namedItem('order'));
    var familySel = /** @type {HTMLSelectElement | null} */ (form.elements.namedItem('family'));
    var minInput = /** @type {HTMLInputElement} */ (form.elements.namedItem('min'));
    var filtersButton = /** @type {HTMLElement} */ (el('[data-fv-filters]'));
    var active = /** @type {HTMLElement} */ (el('[data-fv-active]'));
    var collator = new Intl.Collator(lang || undefined, { sensitivity: 'base', numeric: true });
    var percent = new Intl.NumberFormat(lang || undefined, { minimumFractionDigits: 1, maximumFractionDigits: 1 });

    // The groups in the order the page lists them.
    var rank = {};
    groups.forEach(function (g, i) { rank[g.id] = i; });

    /** @type {Record<string, HTMLElement>} */
    var holders = {};
    root.querySelectorAll('[data-fv-view]').forEach(function (node) {
      holders[/** @type {HTMLElement} */ (node).dataset.fvView] = /** @type {HTMLElement} */ (node);
    });
    var tbody = /** @type {HTMLElement} */ (holders.table.querySelector('tbody'));
    var region = /** @type {HTMLElement} */ (holders.table.querySelector('[data-fv-scroll]'));

    // One record per term, with its element in every view built so far.
    var terms = data.facets[kind].terms.map(function (d) {
      var labels = d.labels || {};
      return {
        d: d, name: d.term, label: labels[lang] || d.term, n: d.n, newest: d.newest || '', first: d.first || '',
        artists: d.artists || 0, family: d.family || '', hit: true, at: {},
        q: fold([d.term, d.slug].concat(Object.keys(labels).map(function (k) { return labels[k]; })).join(' ')),
      };
    });
    var byName = {};
    terms.forEach(function (t) { byName[t.name] = t; });
    root.querySelectorAll('[data-fv-view="grouped"] [data-fv-term]').forEach(function (node) {
      var t = byName[/** @type {HTMLElement} */ (node).dataset.fvTerm];
      if (t) t.at.grouped = node;
    });

    // --- Links: every name and number leads to its page. ------------------------------------
    function termHref(t) {
      return Sonic.base + '/' + (missing.indexOf(t.name) >= 0 ? '' : prefix) + kind + '/' + t.d.slug + '/';
    }
    function trackHref(i) {
      var tr = data.tracks[String(i)];
      return Sonic.base + '/' + ((tr.paths && tr.paths[lang]) || tr.path);
    }
    // The explorer at its filters (a term), or at its results (a term and an artist, the badge
    // above them); the router follows the anchor.
    function explorer(params) {
      return home + '?' + new URLSearchParams(params).toString() + (params.length > 1 ? '#explorer-results' : '#explorer-title');
    }
    function years(t) {
      var a = t.first.slice(0, 4);
      var b = t.newest.slice(0, 4);
      return a === b ? a : a + '–' + b;
    }
    function share(t) { return percent.format(t.d.share * 100); }
    function width(t) { return 'width: ' + (t.d.share * 100).toFixed(1) + '%'; }
    function termLink(t, cls) {
      return t.n ? h('a', cls, { href: termHref(t) }, [t.label]) : h('span', cls, {}, [t.label]);
    }
    function familyLink(t, cls) {
      return t.family ? h('a', CLS.family + ' ' + cls, { href: '#family-' + t.family }, [str(groupKey[t.family])]) : null;
    }
    function countLink(t, cls) {
      if (!t.n) return h('span', CLS.count + ' ' + cls, {}, ['0']);
      var vars = { n: t.n };
      return named('facet.explore', vars, h('a', CLS.count + ' ' + cls, { href: explorer([[kind, t.name]]), title: Sonic.t('facet.explore', vars) }, [String(t.n)]));
    }
    function newestLink(t) {
      var tr = data.tracks[String(t.d.latest)];
      var vars = { date: t.newest, track: tr.artist + ' – ' + tr.track };
      return named('facet.newest_link', vars, h('a', CLS.link, { href: trackHref(t.d.latest), title: vars.track }, [h('time', '', { datetime: t.newest }, [t.newest])]));
    }
    // The artist reviewed most under the term: the explorer filtered on the term and the artist
    // shows exactly the tracks counted beside the name.
    function topArtist(t, max) {
      var vars = { artist: t.d.top, total: t.d.top_n };
      return h('div', 'flex min-w-0 items-baseline gap-1 ' + max, {}, [
        named('facet.top_link', vars, h('a', CLS.link + ' min-w-6 truncate', { href: explorer([[kind, t.name], ['artist', t.d.top]]) }, [t.d.top])),
        h('span', 'shrink-0 tabular-nums text-gray-500 dark:text-gray-400', {}, ['· ' + t.d.top_n]),
      ]);
    }

    // --- The views built from the data, on first use. ---------------------------------------
    function card(t) {
      var meta = null;
      if (t.n) {
        meta = h('div', CLS.meta, {}, [
          h('div', '', {}, [h('div', CLS.bar, {}, [h('div', CLS.barFill, { style: width(t) })]),
            h('p', CLS.small, {}, [str('facet.share_text', { pct: share(t) }), ' · ', str('facet.artists_n', { n: t.artists })])]),
          h('dl', 'grid grid-cols-2 gap-x-3 gap-y-2 text-xs', {}, [
            h('div', '', {}, [h('dt', CLS.dt, {}, [str('facet.col.years')]), h('dd', CLS.dd, {}, [years(t)])]),
            h('div', '', {}, [h('dt', CLS.dt, {}, [str('facet.col.newest')]), h('dd', '', {}, [newestLink(t)])]),
            h('div', 'col-span-2 min-w-0', {}, [h('dt', CLS.dt, {}, [str('facet.col.top')]), h('dd', 'min-w-0', {}, [topArtist(t, '')])]),
          ]),
        ]);
      }
      return h('li', CLS.item, { 'data-fv-term': t.name }, [
        h('div', CLS.mosaic, { 'data-fv-mosaic': '' }),
        h('div', CLS.body, {}, [
          h('div', CLS.grid, {}, [
            termLink(t, CLS.label), familyLink(t, CLS.familyCard), countLink(t, CLS.countCard),
            h('span', CLS.keyQuiet, { 'data-fv-key': '' }),
          ]),
          meta,
        ]),
      ]);
    }
    function row(t) {
      var dash = '–';
      var cells = [h('th', CLS.rowHead, { scope: 'row' }, [termLink(t, CLS.rowLink)])];
      if (groups.length) cells.push(h('td', 'whitespace-nowrap ' + CLS.cell, {}, [familyLink(t, '')]));
      cells.push(h('td', CLS.cell, {}, [countLink(t, '')]));
      cells.push(h('td', CLS.cell, {}, [t.n ? h('div', 'flex items-center gap-2', {}, [
        h('div', 'h-1.5 w-16 shrink-0 rounded-full bg-gray-200 dark:bg-gray-600', {}, [h('div', CLS.barFill, { style: width(t) })]),
        h('span', 'whitespace-nowrap tabular-nums', {}, [str('facet.share_value', { pct: share(t) })]),
      ]) : dash]));
      cells.push(h('td', CLS.cellNo, {}, [t.n ? String(t.artists) : dash]));
      cells.push(h('td', CLS.cellNo, {}, [t.n ? years(t) : dash]));
      cells.push(h('td', 'whitespace-nowrap ' + CLS.cell, {}, [t.n ? newestLink(t) : dash]));
      cells.push(h('td', CLS.cell, {}, [t.n ? topArtist(t, 'max-w-[16rem]') : dash]));
      return h('tr', CLS.row, {
        'data-fv-term': t.name, 'data-fv-n': t.n, 'data-fv-label': t.label, 'data-fv-family': t.family,
        'data-fv-newest': t.newest, 'data-fv-first': t.first, 'data-fv-artists': t.artists,
      }, cells);
    }
    // A still of a track, sized as the `still` component sizes it (data/media.toml [youtube], or
    // the track's derived local cover).
    function still(i) {
      var tr = data.tracks[String(i)];
      var img = /** @type {HTMLImageElement} */ (h('img', CLS.stillImg, {
        alt: tr.artist + ' – ' + tr.track, 'data-thumb': '', loading: 'lazy', decoding: 'async', width: 320, height: 180,
      }));
      if (tr.cover) {
        img.src = Sonic.base + '/' + tr.cover;
      } else {
        img.sizes = '(min-width: 1536px) 10vw, (min-width: 1280px) 14vw, (min-width: 640px) 24vw, 50vw';
        img.srcset = data.stills.map(function (s) {
          return 'https://i.ytimg.com/vi/' + tr.youtube + '/' + s.file + '.jpg ' + s.width + 'w';
        }).join(', ');
        img.src = 'https://i.ytimg.com/vi/' + tr.youtube + '/' + data.stills[0].file + '.jpg';
      }
      return h('a', CLS.still, { href: trackHref(i) }, [img]);
    }
    var built = {};
    function build(holder) {
      if (built[holder]) return;
      built[holder] = true;
      if (holder === 'cards') terms.forEach(function (t) { t.at.cards = holders.cards.appendChild(card(t)); });
      if (holder === 'table') terms.forEach(function (t) { t.at.table = tbody.appendChild(row(t)); });
    }
    var mosaics = false;
    function fillMosaics() {
      if (mosaics) return;
      mosaics = true;
      terms.forEach(function (t) {
        var box = t.at.cards.querySelector('[data-fv-mosaic]');
        var stills = t.d.stills || [];
        stills.forEach(function (i) { box.appendChild(still(i)); });
        for (var k = stills.length; k < 4; k += 1) box.appendChild(h('span', CLS.blank, { 'aria-hidden': 'true' }));
      });
    }

    // --- State. ------------------------------------------------------------------------------
    var KEY = {
      count: function (a, b) { return a.n - b.n; },
      name: function (a, b) { return collator.compare(a.label, b.label); },
      newest: function (a, b) { return byText(a.newest, b.newest); },
      first: function (a, b) { return byText(a.first, b.first); },
      artists: function (a, b) { return a.artists - b.artists; },
      family: function (a, b) {
        return (a.family in rank ? rank[a.family] : 1e6) - (b.family in rank ? rank[b.family] : 1e6);
      },
    };
    // The chosen key in the chosen direction; equal terms most used first, then by the term as
    // the build orders it (so the default state moves nothing the page already shows).
    function compare(s) {
      var dir = s.order === 'asc' ? 1 : -1;
      var key = KEY[s.sort];
      return function (a, b) { return dir * key(a, b) || b.n - a.n || byText(a.name, b.name); };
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
      if (!(s.sort in NATURAL) || (s.sort === 'family' && !groups.length)) s.sort = 'count';
      if (s.order !== 'asc' && s.order !== 'desc') s.order = NATURAL[s.sort];
      if (!(s.family in rank)) s.family = '';
      return s;
    }

    // The state in the URL: only this module's keys change, only what differs from the default
    // is written; a family's anchor stays only in the grouped view, where its section is.
    function write(s, push, hash) {
      var p = new URLSearchParams(window.location.search);
      KEYS.forEach(function (k) { p.delete(k); });
      if (s.view !== 'grouped') p.set('view', s.view);
      if (s.sort !== 'count') p.set('sort', s.sort);
      if (s.order !== NATURAL[s.sort]) p.set('order', s.order);
      if (s.q) p.set('q', s.q);
      if (s.family) p.set('family', s.family);
      if (s.min) p.set('min', String(s.min));
      var anchor = hash === undefined ? window.location.hash : hash;
      if (s.view !== 'grouped' && anchor.indexOf('#family-') === 0) anchor = '';
      var url = window.location.pathname + (p.toString() ? '?' + p : '') + anchor;
      if (url === window.location.pathname + window.location.search + window.location.hash) return;
      if (push) window.history.pushState(null, '', url);
      else window.history.replaceState(window.history.state, '', url);
    }

    var current = read();

    // The value of the sort key a list row shows: the newest review unless the list is sorted by
    // another key, which then shows on a phone too.
    function keyText(t, s) {
      if (!t.n) return null;
      if (s.sort === 'first') return h('time', '', { datetime: t.first }, [t.first]);
      if (s.sort === 'artists') return str('facet.artists_n', { n: t.artists });
      if (s.sort === 'family') return str(groupKey[t.family]);
      return h('time', '', { datetime: t.newest }, [t.newest]);
    }

    function show(s) {
      current = s;
      // The controls say the state (a URL or Back may have set it).
      if (document.activeElement !== query) query.value = s.q;
      viewSel.value = s.view;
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
      var holder = HOLDER[s.view];
      build(holder);
      if (s.view === 'previews') fillMosaics();

      var words = fold(s.q).split(/\s+/).filter(Boolean);
      var shown = 0;
      terms.forEach(function (t) {
        t.hit = t.n >= s.min && (!s.family || t.family === s.family)
          && words.every(function (w) { return t.q.indexOf(w) >= 0; });
        if (t.hit) shown += 1;
      });
      // Every view's elements in the chosen order, each within its own parent (a group's grid,
      // the cards list, the table's body), and hidden where the filters leave the term out.
      var quiet = s.sort === 'count' || s.sort === 'name';
      terms.slice().sort(compare(s)).forEach(function (t) {
        Object.keys(t.at).forEach(function (name) {
          var node = t.at[name];
          node.hidden = !t.hit;
          node.parentElement.appendChild(node);
        });
        if (t.at.cards) {
          var key = /** @type {HTMLElement} */ (t.at.cards.querySelector('[data-fv-key]'));
          key.className = quiet ? CLS.keyQuiet : CLS.keyOn;
          key.replaceChildren();
          var value = keyText(t, s);
          if (value) key.append(value);
        }
      });
      root.querySelectorAll('[data-fv-group]').forEach(function (node) {
        var section = /** @type {HTMLElement} */ (node);
        section.hidden = !section.querySelector('[data-fv-term]:not([hidden])');
        var chip = el('[data-fv-chip="' + section.dataset.fvGroup + '"]');
        if (chip) chip.hidden = section.hidden;
      });
      if (holder === 'cards') holders.cards.dataset.layout = s.view;
      Object.keys(holders).forEach(function (name) { holders[name].hidden = name !== holder || shown === 0; });
      /** @type {HTMLElement} */ (el('[data-fv-empty]')).hidden = shown !== 0;
      var counts = { shown: shown, n: terms.length };
      /** @type {HTMLElement} */ (el('[data-fv-status]')).textContent = Sonic.t('facet.status', counts);
      /** @type {HTMLElement} */ (el('[data-fv-live]')).textContent = Sonic.t('facet.status', counts);
      /** @type {HTMLElement} */ (el('[data-fv-showing]')).textContent = Sonic.t('facet.showing', counts);
      // The Filters button (below md) counts what its panel has changed.
      var changed = (s.family ? 1 : 0) + (s.min ? 1 : 0) + (s.sort !== 'count' || s.order !== NATURAL.count ? 1 : 0);
      active.hidden = !changed;
      active.textContent = String(changed);
      if (holder === 'table') onScroll();
      delete document.documentElement.dataset.fvPendingState;
      root.dataset.fvState = s.view;
    }

    function change(patch, push) {
      var s = Object.assign({}, current, patch);
      show(s);
      write(s, push);
    }

    // --- The toolbar. ------------------------------------------------------------------------
    var timer = /** @type {ReturnType<typeof setTimeout> | undefined} */ (undefined);
    function onInput() {
      clearTimeout(timer);
      timer = setTimeout(function () { change({ q: query.value.trim() }, false); }, 150);
    }
    function onChange(event) {
      var target = event.target;
      if (target === viewSel) change({ view: viewSel.value }, true);
      else if (target === sortSel) change({ sort: sortSel.value, order: NATURAL[sortSel.value] }, true);
      else if (target === orderSel) change({ order: orderSel.value }, true);
      else if (target === familySel) change({ family: familySel.value }, true);
      else if (target === minInput) change({ min: Math.max(0, parseInt(minInput.value, 10) || 0) }, true);
    }
    // The Filters panel (below md): opens under the sticky row, closes on Escape or outside.
    function open(on) {
      form.toggleAttribute('data-open', on);
      filtersButton.setAttribute('aria-expanded', String(on));
    }
    // Enter in the filter or the minimum keeps what was typed at once, as its own history entry;
    // Escape closes the Filters panel. The form has no submit button, so it never submits.
    function onKey(event) {
      if (event.key === 'Escape' && form.hasAttribute('data-open')) {
        open(false);
        filtersButton.focus();
        return;
      }
      if (event.key !== 'Enter' || (event.target !== query && event.target !== minInput)) return;
      event.preventDefault();
      clearTimeout(timer);
      change({ q: query.value.trim(), min: Math.max(0, parseInt(minInput.value, 10) || 0) }, true);
    }
    function onOutside(event) {
      if (form.hasAttribute('data-open') && !form.contains(/** @type {Node} */ (event.target))) open(false);
    }
    function onClick(event) {
      var origin = /** @type {Element} */ (event.target);
      if (origin.closest('[data-fv-filters]')) {
        open(!form.hasAttribute('data-open'));
        if (form.hasAttribute('data-open')) /** @type {HTMLElement} */ (form.querySelector('#fv-panel select')).focus();
        return;
      }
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
    }
    // The table's first column stays while the rest scrolls; its edge shadows once it covers.
    var more = /** @type {HTMLElement} */ (holders.table.querySelector('[data-fv-more]'));
    function onScroll() {
      region.toggleAttribute('data-scrolled', region.scrollLeft > 0);
      more.hidden = region.scrollLeft + region.clientWidth >= region.scrollWidth - 1;
    }
    // Below md the toolbar stays under the navbar while the page scrolls past it (the page's
    // shell clips overflow, so CSS sticky has nothing to stick to): fixed there, its place held.
    var spacer = /** @type {HTMLElement} */ (root.previousElementSibling);
    var wide = window.matchMedia('(min-width: 768px)');
    var pinning = 0;
    function pin() {
      pinning = 0;
      var stuck = !wide.matches && spacer.getBoundingClientRect().top < 64;
      if (stuck === form.hasAttribute('data-stuck')) return;
      var gap = parseFloat(getComputedStyle(form).marginBottom) || 0;
      spacer.style.height = stuck ? form.offsetHeight + gap + 'px' : '';
      form.toggleAttribute('data-stuck', stuck);
      // The player's toast keeps clear of the pinned toolbar (static/js/player.js placeToast).
      if (window.SonicPlayer && window.SonicPlayer.placeToast) window.SonicPlayer.placeToast();
    }
    function onPageScroll() { if (!pinning) pinning = requestAnimationFrame(pin); }
    // Back and Forward within the page (the router leaves a change of query on the same page to
    // its page's modules): the state of the entry.
    function onPop() {
      if (window.location.pathname === path) show(read());
    }
    query.addEventListener('input', onInput);
    form.addEventListener('change', onChange);
    form.addEventListener('keydown', onKey);
    root.addEventListener('click', onClick);
    region.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('resize', onScroll, { passive: true });
    window.addEventListener('scroll', onPageScroll, { passive: true });
    wide.addEventListener('change', pin);
    document.addEventListener('click', onOutside);
    window.addEventListener('popstate', onPop);
    cleanup.push(function () {
      document.removeEventListener('click', onOutside);
      window.removeEventListener('popstate', onPop);
      window.removeEventListener('resize', onScroll);
      window.removeEventListener('scroll', onPageScroll);
      wide.removeEventListener('change', pin);
      cancelAnimationFrame(pinning);
    });
    // The module's own texts are rendered again when the language's strings arrive.
    cleanup.push(Sonic.on('sonic:locale', function () { show(current); }));

    show(current);
    form.inert = false;
    return function stop() {
      clearTimeout(timer);
      cleanup.forEach(function (fn) { fn(); });
    };
  }
})();
