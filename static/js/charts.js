// Charts over the derived catalogue (static/data/catalog.json). Every number comes from the
// catalogue; every mark links somewhere (a facet page, the explorer with filters, a month of the
// archive, a track). Each chart has a table view (the <details> under it), a tooltip on hover,
// light and dark palettes validated with the dataviz validator, and re-renders on theme change.
//
//   <div data-chart="months|family|taste|genre|sentiment|heatmap|graph" data-limit="15" data-focus="<source>">
// A page module (static/js/core.js): mounts where a [data-chart] exists, loads the vendored
// ECharts and the catalogue only when a chart comes within NEAR of the viewport (a track page's
// graph sits below the review: a reader who never reaches it never pays ~380 kB gzip for it),
// and disposes its charts when the router leaves.
// The layer's shared parts (window.SonicChartKit): the validated palettes, the tooltip frame and
// the option of the review's constellation map (static/js/constellation.js draws it from the
// page's island, ADR 0008). Every ECharts option lives in this file, which scripts/vendor.mjs
// reads to build exactly the modules the site uses.
window.SonicChartKit = (function () {
  'use strict';
  // Validated palettes (dataviz validator, 2026-11-12): categorical first three slots pass
  // all-pairs in both modes on white / gray-800; single-series violet >= 3:1 on both surfaces.
  var PALETTE = {
    light: {
      ink: '#111827', muted: '#6b7280', grid: '#e5e7eb', surface: '#ffffff',
      single: '#6d28d9', categorical: ['#2a78d6', '#eb6834', '#1baf7a'], other: '#9ca3af',
      ramp: ['#ede9fe', '#ddd6fe', '#c4b5fd', '#a78bfa', '#8b5cf6', '#7c3aed', '#6d28d9', '#5b21b6', '#4c1d95'],
    },
    dark: {
      ink: '#f9fafb', muted: '#9ca3af', grid: '#374151', surface: '#1f2937',
      single: '#8b5cf6', categorical: ['#3987e5', '#d95926', '#199e70'], other: '#6b7280',
      ramp: ['#2e1065', '#3b0764', '#4c1d95', '#5b21b6', '#6d28d9', '#7c3aed', '#8b5cf6', '#a78bfa', '#c4b5fd'],
    },
  };
  function theme() {
    return document.documentElement.classList.contains('dark') ? PALETTE.dark : PALETTE.light;
  }
  function tooltip(p) {
    return {
      backgroundColor: p.surface, borderColor: p.grid, borderWidth: 1,
      textStyle: { color: p.ink, fontSize: 13 }, extraCssText: 'border-radius:8px;box-shadow:0 4px 12px rgba(0,0,0,.12)',
    };
  }

  // The constellation of one review (ADR 0008): its neighbours on rings by relation (curated
  // inside, mentioned, then the most alike), each ring ordered as the ledger lists it, so the same
  // island always gives the same picture (no physics). One link per visible ledger row: curated
  // solid with an arrow in the authored direction (both ends when it goes both ways), a mention
  // dotted, the most alike dashed. A mark's data carries its neighbour (peer) and its row's group.
  var RINGS = { mutual: 0, out: 0, in: 0, mention: 1, related: 2 };
  var STYLE = { connection: 'solid', mention: 'dotted', related: 'dashed' };
  /**
   * @param {{island: any, rows: Array<{group: string, peer: string, edges: string[]}>, selected: string,
   *   p: any, reduced: boolean, roam: boolean, label: string, what: (row: any) => string}} m
   */
  function constellation(m) {
    var island = m.island;
    var p = m.p;
    var ring = {};
    m.rows.forEach(function (r) {
      if (!(r.peer in ring) || RINGS[r.group] < ring[r.peer]) ring[r.peer] = RINGS[r.group];
    });
    var byRing = [[], [], []];
    m.rows.forEach(function (r) { if (ring[r.peer] === RINGS[r.group] && byRing[ring[r.peer]].indexOf(r.peer) < 0) byRing[ring[r.peer]].push(r.peer); });
    var at = {};
    at[island.focus] = [0, 0];
    byRing.forEach(function (peers, k) {
      var radius = 120 + k * 90;
      peers.forEach(function (peer, i) {
        var angle = -Math.PI / 2 + (2 * Math.PI * (i + (k % 2) / 2)) / peers.length;
        at[peer] = [Math.round(radius * Math.cos(angle)), Math.round(radius * Math.sin(angle))];
      });
    });
    var colour = { 0: p.categorical[0], 1: p.categorical[1], 2: p.categorical[2] };
    var nodes = Object.keys(at).map(function (id) {
      var n = island.nodes[id];
      var focus = id === island.focus;
      var chosen = id === m.selected;
      return { id: id, name: n.artist + ' – ' + n.track, peer: focus ? '' : id, x: at[id][0], y: at[id][1],
        symbolSize: focus ? 30 : chosen ? 22 : 14,
        itemStyle: { color: focus ? p.single : colour[ring[id]], borderColor: chosen ? p.ink : p.surface, borderWidth: chosen ? 3 : 1.5 },
        label: { show: focus || chosen, color: p.ink, fontSize: 12, position: 'right' } };
    });
    var links = m.rows.map(function (r) {
      var e = island.edges[r.edges[0]];
      var both = r.group === 'mutual';
      var out = both || e.from === island.focus;
      return { source: out ? island.focus : r.peer, target: out ? r.peer : island.focus, peer: r.peer, group: r.group,
        what: m.what(r), symbol: both ? ['arrow', 'arrow'] : ['none', 'arrow'],
        lineStyle: { type: STYLE[e.type], color: colour[RINGS[r.group]], width: r.peer === m.selected ? 3 : 1.5,
          curveness: r.group === 'related' ? 0.2 : r.group === 'mention' ? 0.1 : 0 } };
    });
    return {
      animation: !m.reduced,
      aria: { enabled: true, label: { description: m.label } },
      backgroundColor: 'transparent',
      textStyle: { fontFamily: 'Inter, ui-sans-serif, system-ui, sans-serif' },
      tooltip: Object.assign(tooltip(p), { formatter: function (e) {
        return e.dataType === 'edge' ? e.data.what : '<b>' + e.data.name + '</b>';
      } }),
      series: [{ type: 'graph', layout: 'none', roam: m.roam, draggable: false, data: nodes, links: links,
        edgeSymbol: ['none', 'arrow'], edgeSymbolSize: 8, left: 24, right: 24, top: 24, bottom: 24,
        emphasis: { focus: 'adjacency', label: { show: true, color: p.ink } } }],
    };
  }
  return { theme: theme, tooltip: tooltip, constellation: constellation };
})();

window.Sonic.module('charts', function mount() {
  'use strict';
  var holders = Array.prototype.slice.call(document.querySelectorAll('[data-chart]'));
  if (!holders.length) return null;
  var body = document.body;
  var base = window.Sonic.base;
  var t = function (key, vars) { return window.Sonic.t(key, vars); };
  var alive = true;

  var theme = window.SonicChartKit.theme;
  function label(kind, term) { return window.Sonic.term(kind, term); }
  // Through the router, so the player keeps playing (rule project.navigation-integrity).
  function go(url) { if (window.SonicRouter) window.SonicRouter.go(url); else window.location.href = url; }

  function axisStyle(p) {
    return {
      axisLine: { lineStyle: { color: p.grid } },
      axisTick: { show: false },
      axisLabel: { color: p.muted, fontSize: 12 },
      splitLine: { lineStyle: { color: p.grid } },
    };
  }
  var tooltip = window.SonicChartKit.tooltip;

  // --- The chart forms. Each returns {option, rows, onClick}. --------------------------------
  var FORMS = {
    months: function (c, p) {
      var months = c.months;
      return {
        rows: [[t('chart.col.month'), t('chart.tracks')]].concat(months.map(function (m) { return [m.month, m.count]; })),
        option: {
          grid: { left: 40, right: 16, top: 16, bottom: 32 },
          tooltip: Object.assign(tooltip(p), { trigger: 'axis', axisPointer: { type: 'shadow' } }),
          xAxis: Object.assign({ type: 'category', data: months.map(function (m) { return m.month; }) }, axisStyle(p), { splitLine: { show: false } }),
          yAxis: Object.assign({ type: 'value', minInterval: 1 }, axisStyle(p)),
          series: [{ type: 'bar', name: t('chart.tracks'), data: months.map(function (m) { return m.count; }),
            barMaxWidth: 48, itemStyle: { color: p.single, borderRadius: [4, 4, 0, 0] } }],
        },
        onClick: function (e) { go(base + '/' + window.Sonic.localPath('archive/') + '#m-' + months[e.dataIndex].month); },
      };
    },
    facet: function (kind) {
      return function (c, p, el) {
        var limit = Number(el.getAttribute('data-limit') || 15);
        var items = c.facets[kind].slice(0, limit).reverse();
        return {
          rows: [[t('chart.col.term'), t('chart.tracks')]].concat(items.slice().reverse().map(function (f) { return [label(kind, f.term), f.count]; })),
          option: {
            grid: { left: 8, right: 24, top: 8, bottom: 24, containLabel: true },
            tooltip: Object.assign(tooltip(p), { trigger: 'axis', axisPointer: { type: 'shadow' } }),
            xAxis: Object.assign({ type: 'value', minInterval: 1 }, axisStyle(p)),
            yAxis: Object.assign({ type: 'category', data: items.map(function (f) { return label(kind, f.term); }) }, axisStyle(p), { splitLine: { show: false } }),
            series: [{ type: 'bar', name: t('chart.tracks'), data: items.map(function (f) { return f.count; }),
              barMaxWidth: 18, itemStyle: { color: p.single, borderRadius: [0, 4, 4, 0] } }],
          },
          onClick: function (e) {
            // On the home page the chart drives the explorer; elsewhere it opens the facet page.
            var select = el.getAttribute('data-target') === 'explorer'
              && /** @type {HTMLSelectElement | null} */ (document.getElementById('explorer-' + kind));
            if (select) {
              select.value = items[e.dataIndex].term;
              select.dispatchEvent(new Event('change', { bubbles: true }));
              document.getElementById('explorer-title').scrollIntoView({ behavior: 'smooth' });
            } else {
              go(base + '/' + window.Sonic.termPath(kind, items[e.dataIndex].slug, items[e.dataIndex].term, c));
            }
          },
        };
      };
    },
    heatmap: function (c, p, el) {
      var n = Number(el.getAttribute('data-limit') || 10);
      var genres = c.facets.genre.slice(0, n).map(function (f) { return f.term; });
      var feelings = c.facets.sentiment.slice(0, n).map(function (f) { return f.term; });
      var data = [];
      var max = 1;
      genres.forEach(function (g, gi) {
        feelings.forEach(function (s, si) {
          var count = c.tracks.filter(function (t) {
            return t.facets.genre.indexOf(g) >= 0 && t.facets.sentiment.indexOf(s) >= 0;
          }).length;
          max = Math.max(max, count);
          data.push([si, gi, count]);
        });
      });
      var genreLabels = genres.map(function (g) { return label('genre', g); });
      var feelingLabels = feelings.map(function (s) { return label('sentiment', s); });
      return {
        rows: [[t('chart.col.cross')].concat(feelingLabels)].concat(genres.map(function (g, gi) {
          return [genreLabels[gi]].concat(feelings.map(function (s, si) { return data[gi * feelings.length + si][2]; }));
        })),
        option: {
          grid: { left: 8, right: 8, top: 8, bottom: 64, containLabel: true },
          tooltip: Object.assign(tooltip(p), { formatter: function (e) {
            return '<b>' + genreLabels[e.value[1]] + '</b> × <b>' + feelingLabels[e.value[0]] + '</b><br>' + t('chart.track_count', { n: e.value[2] });
          } }),
          xAxis: Object.assign({ type: 'category', data: feelingLabels }, axisStyle(p), { axisLabel: { color: p.muted, rotate: 35, fontSize: 12 }, splitLine: { show: false } }),
          yAxis: Object.assign({ type: 'category', data: genreLabels, inverse: true }, axisStyle(p), { splitLine: { show: false } }),
          visualMap: { min: 0, max: max, calculable: false, orient: 'horizontal', left: 'center', bottom: 0,
            itemWidth: 12, itemHeight: 120, textStyle: { color: p.muted }, inRange: { color: p.ramp } },
          series: [{ type: 'heatmap', data: data, itemStyle: { borderColor: p.surface, borderWidth: 2, borderRadius: 4 },
            emphasis: { itemStyle: { borderColor: p.ink, borderWidth: 2 } } }],
        },
        onClick: function (e) {
          go(base + '/' + window.Sonic.localPath('') + '?genre=' + encodeURIComponent(genres[e.value[1]]) + '&sentiment=' + encodeURIComponent(feelings[e.value[0]]));
        },
      };
    },
    graph: function (c, p, el) {
      var focus = el.getAttribute('data-focus');
      var bySource = {};
      c.tracks.forEach(function (t) { bySource[t.source] = t; });
      // Which tracks: the whole catalogue, or the focus and two steps of its relations.
      var keep = {};
      if (focus && bySource[focus]) {
        keep[focus] = 0;
        bySource[focus].related.forEach(function (r) {
          keep[r.source] = 1;
          bySource[r.source].related.forEach(function (r2) { if (!(r2.source in keep)) keep[r2.source] = 2; });
        });
      } else {
        c.tracks.forEach(function (t) { keep[t.source] = 1; });
      }
      // Colour: the three most common first genres, the rest "other" (series cap, all-pairs).
      var firsts = {};
      Object.keys(keep).forEach(function (s) { var g = bySource[s].facets.genre[0]; firsts[g] = (firsts[g] || 0) + 1; });
      var top = Object.keys(firsts).sort(function (a, b) { return firsts[b] - firsts[a] || a.localeCompare(b); }).slice(0, 3);
      var categories = top.map(function (g, i) { return { name: label('genre', g), itemStyle: { color: p.categorical[i] } }; })
        .concat([{ name: t('chart.other'), itemStyle: { color: p.other } }]);
      var degree = {};
      var links = [];
      var seen = {};
      Object.keys(keep).forEach(function (s) {
        bySource[s].related.forEach(function (r) {
          if (!(r.source in keep)) return;
          var key = s < r.source ? s + '|' + r.source : r.source + '|' + s;
          if (seen[key]) return;
          seen[key] = true;
          degree[s] = (degree[s] || 0) + 1;
          degree[r.source] = (degree[r.source] || 0) + 1;
          links.push({ source: s, target: r.source, value: r.score,
            lineStyle: { width: 0.5 + r.score * 3, opacity: 0.35 + r.score * 0.5 } });
        });
      });
      var nodes = Object.keys(keep).map(function (s) {
        var t = bySource[s];
        var cat = top.indexOf(t.facets.genre[0]);
        return { id: s, name: t.artist + ' – ' + t.track, category: cat < 0 ? top.length : cat,
          symbolSize: (s === focus ? 26 : 8 + Math.sqrt(degree[s] || 1) * 4),
          itemStyle: { borderColor: p.surface, borderWidth: s === focus ? 3 : 1.5 },
          label: { show: s === focus || (focus && keep[s] === 1), color: p.ink, fontSize: 12, position: 'right' },
          path: window.Sonic.trackPath(t), genre: t.facets.genre.map(function (g) { return label('genre', g); }).join(', ') };
      });
      return {
        rows: [[t('chart.col.track'), t('chart.col.genres'), t('chart.col.related')]].concat(nodes.map(function (n) {
          return [n.name, n.genre, degree[n.id] || 0];
        })),
        option: {
          tooltip: Object.assign(tooltip(p), { formatter: function (e) {
            return e.dataType === 'edge' ? t('chart.alike', { pct: Math.round(e.data.value * 100) })
              : '<b>' + e.data.name + '</b><br>' + e.data.genre;
          } }),
          legend: [{ data: categories.map(function (k) { return k.name; }), textStyle: { color: p.ink }, top: 0, icon: 'circle' }],
          series: [{ type: 'graph', layout: 'force', roam: true, draggable: true, data: nodes, links: links,
            categories: categories, top: 36,
            force: { repulsion: focus ? 220 : 60, edgeLength: focus ? [60, 140] : [20, 70], gravity: 0.08 },
            lineStyle: { color: p.muted, curveness: 0.15 },
            emphasis: { focus: 'adjacency', label: { show: true, color: p.ink } } }],
        },
        onClick: function (e) { if (e.dataType === 'node' && e.data.path) go(base + '/' + e.data.path); },
      };
    },
  };
  // The genre families (data/genres.toml through the catalogue): tracks per family, every family
  // shown, umbrella families last; the tooltip and the table name each family's terms, and a bar
  // opens the family on the genre index.
  FORMS.family = function (c, p) {
    var fams = (c.genre_families || []).slice().reverse();
    // A derived key (scripts/i18n.py writes one per family of data/genres.toml), not a written one.
    var FAMILY = 'genre.family.';
    function name(f) { return t(FAMILY + f.id); }
    function terms(f) {
      return f.terms.slice(0, 6).map(function (x) { return label('genre', x.term) + ' ' + x.count; }).join(', ');
    }
    return {
      rows: [[t('chart.col.family'), t('chart.tracks'), t('chart.col.genres')]].concat(fams.slice().reverse().map(function (f) {
        return [name(f), f.count, terms(f)];
      })),
      option: {
        grid: { left: 8, right: 24, top: 8, bottom: 24, containLabel: true },
        tooltip: Object.assign(tooltip(p), { trigger: 'axis', axisPointer: { type: 'shadow' }, formatter: function (e) {
          var f = fams[e[0].dataIndex];
          return '<b>' + name(f) + '</b><br>' + t('chart.track_count', { n: f.count }) + '<br>' + terms(f);
        } }),
        xAxis: Object.assign({ type: 'value', minInterval: 1 }, axisStyle(p)),
        yAxis: Object.assign({ type: 'category', data: fams.map(name) }, axisStyle(p), { splitLine: { show: false } }),
        series: [{ type: 'bar', name: t('chart.tracks'), data: fams.map(function (f) {
          return { value: f.count, itemStyle: { color: f.umbrella ? p.other : p.single } };
        }), barMaxWidth: 18, itemStyle: { borderRadius: [0, 4, 4, 0] } }],
      },
      onClick: function (e) {
        go(base + '/' + window.Sonic.localPath('genre/') + '#family-' + fams[e.dataIndex].id);
      },
    };
  };
  // The owner's taste over the years: each yearbook's songs per genre family (catalog.yearbooks
  // [].families), a row per scene family (umbrella families left out), a column per year; a cell
  // opens that year's yearbook.
  FORMS.taste = function (c, p) {
    var FAMILY = 'genre.family.';
    var books = (c.yearbooks || []).slice().sort(function (a, b) { return a.year - b.year; });
    var fams = (c.genre_families || []).filter(function (f) { return !f.umbrella; });
    var years = books.map(function (b) { return String(b.year); });
    var names = fams.map(function (f) { return t(FAMILY + f.id); });
    var data = [];
    var max = 1;
    fams.forEach(function (f, fi) {
      books.forEach(function (b, bi) {
        var hit = (b.families || []).filter(function (x) { return x.id === f.id; })[0];
        var n = hit ? hit.count : 0;
        max = Math.max(max, n);
        data.push([bi, fi, n]);
      });
    });
    return {
      rows: [[t('chart.col.family')].concat(years)].concat(fams.map(function (f, fi) {
        return [names[fi]].concat(books.map(function (b, bi) { return data[fi * books.length + bi][2]; }));
      })),
      option: {
        grid: { left: 8, right: 8, top: 8, bottom: 56, containLabel: true },
        tooltip: Object.assign(tooltip(p), { formatter: function (e) {
          var b = books[e.value[0]];
          return '<b>' + names[e.value[1]] + '</b> · ' + b.year + '<br>' + t('chart.track_count', { n: e.value[2] }) + ' / ' + b.present;
        } }),
        xAxis: Object.assign({ type: 'category', data: years }, axisStyle(p), { splitLine: { show: false } }),
        yAxis: Object.assign({ type: 'category', data: names, inverse: true }, axisStyle(p), { splitLine: { show: false } }),
        visualMap: { min: 0, max: max, calculable: false, orient: 'horizontal', left: 'center', bottom: 0,
          itemWidth: 12, itemHeight: 120, textStyle: { color: p.muted }, inRange: { color: p.ramp } },
        series: [{ type: 'heatmap', data: data, label: { show: true, color: p.ink, fontSize: 11, textBorderColor: p.surface, textBorderWidth: 2,
          formatter: function (e) { return e.value[2] || ''; } },
          itemStyle: { borderColor: p.surface, borderWidth: 2, borderRadius: 4 },
          emphasis: { itemStyle: { borderColor: p.ink, borderWidth: 2 } } }],
      },
      onClick: function (e) {
        go(base + '/' + window.Sonic.localPath('yearbook/' + books[e.value[0]].year + '/'));
      },
    };
  };
  FORMS.genre = FORMS.facet('genre');
  FORMS.sentiment = FORMS.facet('sentiment');

  function table(holder, rows) {
    var target = /** @type {HTMLElement | null} */ (document.querySelector('[data-chart-table="' + holder.id + '"]'));
    if (!target || target.dataset.filled) return;
    var t = document.createElement('table');
    t.className = 'w-full text-left text-sm text-gray-500 dark:text-gray-400';
    rows.forEach(function (row, i) {
      var tr = document.createElement('tr');
      tr.className = i ? 'border-b border-gray-200 dark:border-gray-700' : 'bg-gray-50 text-xs uppercase text-gray-700 dark:bg-gray-700 dark:text-gray-400';
      row.forEach(function (cell) {
        var td = document.createElement(i ? 'td' : 'th');
        td.className = 'px-3 py-2';
        if (!i) td.scope = 'col';
        td.textContent = cell;
        tr.appendChild(td);
      });
      t.appendChild(tr);
    });
    target.appendChild(t);
    target.dataset.filled = 'true';
  }

  var charts = [];
  function render(catalog) {
    var p = theme();
    charts.forEach(function (ch) { ch.instance.dispose(); });
    charts = [];
    holders.forEach(function (holder) {
      var form = FORMS[holder.getAttribute('data-chart')];
      if (!form) return;
      var built = form(catalog, p, holder);
      var instance = window.echarts.init(holder, null, { renderer: 'canvas' });
      built.option.aria = { enabled: true, label: { description: holder.getAttribute('aria-label') || '' } };
      built.option.backgroundColor = 'transparent';
      built.option.textStyle = { fontFamily: 'Inter, ui-sans-serif, system-ui, sans-serif' };
      instance.setOption(built.option);
      instance.on('click', built.onClick);
      holder.style.cursor = 'pointer';
      table(holder, built.rows);
      charts.push({ instance: instance });
    });
    document.documentElement.dataset.chartsState = String(charts.length);
  }

  var stopTheme = null;
  var ro = null;
  var near = null;
  var NEAR = '600px';  // start loading this far before a chart scrolls into view
  function start() {
    Promise.all([window.Sonic.script(body.getAttribute('data-echarts')), window.Sonic.catalog()])
      .then(function (loaded) {
        if (!alive || !window.echarts) return;
        var catalog = loaded[1];
        render(catalog);
        stopTheme = window.Sonic.on('dark-mode', function () { render(catalog); });
        var stopLocale = window.Sonic.on('sonic:locale', function () {
          holders.forEach(function (h) {
            var box = /** @type {HTMLElement | null} */ (document.querySelector('[data-chart-table="' + h.id + '"]'));
            if (box) { box.replaceChildren(); delete box.dataset.filled; }
          });
          render(catalog);
        });
        var stopThemeOnly = stopTheme;
        stopTheme = function () { stopThemeOnly(); stopLocale(); };
        if (window.ResizeObserver) {
          ro = new ResizeObserver(function () { charts.forEach(function (ch) { ch.instance.resize(); }); });
          holders.forEach(function (h) { ro.observe(h); });
        }
      })
      .catch(function (error) {
        document.documentElement.dataset.chartsState = 'failed';
        console.error('charts:', error.message);
      });
  }
  if (window.IntersectionObserver) {
    document.documentElement.dataset.chartsState = 'waiting';
    near = new IntersectionObserver(function (entries) {
      if (!entries.some(function (e) { return e.isIntersecting; })) return;
      near.disconnect();
      near = null;
      start();
    }, { rootMargin: NEAR });
    holders.forEach(function (h) { near.observe(h); });
  } else {
    start();
  }

  return function unmount() {
    alive = false;
    if (near) near.disconnect();
    if (stopTheme) stopTheme();
    if (ro) ro.disconnect();
    charts.forEach(function (ch) { ch.instance.dispose(); });
    charts = [];
    document.documentElement.dataset.chartsState = '';
  };
});
