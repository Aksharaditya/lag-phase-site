/* Lag Phase: helpers shared by every page.
   No libraries and no outside requests. Every number comes from site/data/ when the page loads.
   The pure functions at the top can be checked with Node: require('./site/js/site.js'). */
(function (root) {
  'use strict';

  var LP = {};
  var DASH = '–';
  var MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  var DAY_MS = 86400000;

  LP.DASH = DASH;
  LP.NOT_STATED = 'Not stated';

  /* 'all.late_share_pct' or 'first_week.0' -> the value inside obj, or undefined. */
  LP.get = function (obj, path) {
    return String(path).split('.').reduce(function (o, k) {
      return o == null ? undefined : o[k];
    }, obj);
  };

  LP.isNum = function (v) { return typeof v === 'number' && isFinite(v); };

  /* A number with Indian digit grouping (1,23,456); a dash when there is no value. */
  LP.num = function (v) {
    if (v == null || v === '') return DASH;
    if (LP.isNum(v)) return v.toLocaleString('en-IN');
    return String(v);
  };

  /* "2 days", "1 day", "at least 14 days". */
  LP.days = function (v, atLeast) {
    if (!LP.isNum(v)) return DASH;
    return (atLeast ? 'at least ' : '') + LP.num(v) + (v === 1 ? ' day' : ' days');
  };

  /* How a [data-n] value is written.
     f = 'raw'  : as stored (for years: 2009, not 2,009)
     f = 'week' : [2016, 18] -> "week 18 of 2016" (arrays are treated this way by default)
     unit = 'day': adds " day" or " days" */
  LP.format = function (v, f, unit) {
    if (v == null || v === '') return DASH;
    if (f === 'raw') return String(v);
    if (f === 'week' || (Array.isArray(v) && v.length === 2)) return 'week ' + v[1] + ' of ' + v[0];
    if (Array.isArray(v)) return v.join(', ');
    if (unit === 'day') return LP.days(v);
    return LP.num(v);
  };

  /* Days since day_zero -> a UTC Date. */
  LP.dayToDate = function (day, dayZero) {
    var p = String(dayZero).split('-').map(Number);
    return new Date(Date.UTC(p[0], p[1] - 1, p[2]) + day * DAY_MS);
  };

  /* A Date or 'YYYY-MM-DD' -> "31 Jan 2014". */
  LP.fmtDate = function (d) {
    if (d == null || d === '') return DASH;
    if (typeof d === 'string') {
      var m = /^(\d{4})-(\d{2})-(\d{2})/.exec(d);
      if (!m) return d;
      return Number(m[3]) + ' ' + MONTHS[Number(m[2]) - 1] + ' ' + m[1];
    }
    return d.getUTCDate() + ' ' + MONTHS[d.getUTCMonth()] + ' ' + d.getUTCFullYear();
  };

  /* A report file and page -> the government's PDF link, opened at that page. */
  LP.sourceUrl = function (source, page, reports) {
    var url = reports && reports[source];
    if (!url) return null;
    return page ? url + '#page=' + page : url;
  };

  /* A ref like "2015_11 p5" -> the PDF link. Official codes (JH/SBG/2022/13/104) give null. */
  LP.refUrl = function (ref, reports) {
    var m = /^(\d{4}_\d{2})\s*p\s*(\d+)$/.exec(String(ref || '').trim());
    if (!m) return null;
    return LP.sourceUrl(m[1] + '.pdf', m[2], reports);
  };

  /* The reference shown for a case in summary.json: the official code, else "file pN". */
  LP.caseRef = function (c) {
    if (c.uid) return c.uid;
    var f = String(c.source || '').replace(/\.pdf$/i, '');
    return f + (c.page ? ' p' + c.page : '');
  };

  LP.diseaseName = function (d) { return d ? d : LP.NOT_STATED; };

  /* Sort rows by a key. dir = -1 for highest first. Empty values always go last. */
  LP.sortRows = function (rows, key, dir) {
    return rows.slice().sort(function (a, b) {
      var x = a[key], y = b[key];
      var xe = x == null || x === '', ye = y == null || y === '';
      if (xe || ye) return xe === ye ? 0 : (xe ? 1 : -1);
      if (typeof x === 'string' || typeof y === 'string') {
        return dir * String(x).localeCompare(String(y), 'en', { sensitivity: 'base' });
      }
      return dir * (x - y);
    });
  };

  /* The n rows with the highest value of key (rows with no value are skipped). */
  LP.topBy = function (rows, key, n) {
    return LP.sortRows(rows.filter(function (r) { return LP.isNum(r[key]); }), key, -1).slice(0, n);
  };

  /* Every outbreak in outbreaks.json that belongs to one row of the league table, longest delay first.
     tab: 'states' | 'districts' | 'diseases'; item: a row of by_state / by_district / by_disease. */
  LP.casesFor = function (O, tab, item) {
    var c = {};
    O.columns.forEach(function (name, i) { c[name] = i; });
    var test;
    if (tab === 'states') {
      var si = O.states.indexOf(item.name);
      test = function (p) { return p[c.state] === si; };
    } else if (tab === 'districts') {
      var di = O.states.indexOf(item.state);
      var pi = c.place != null ? LP.placeIndex(O, item.state, item.name) : -1;
      if (pi !== -1) {
        // Newer files carry a `place` column: the index of the matched district in O.places.
        test = function (p) { return p[c.place] === pi; };
      } else if (c.district_matched != null) {
        test = function (p) { return p[c.state] === di && p[c.district_matched] === item.name; };
      } else {
        // outbreaks.json keeps each district's spelling from the report ("Purulia"), while the
        // table uses the matched name ("Puruliya"). Both share the district's centre, so match on
        // state + centre. Points drawn at the centre of their state are never a district's.
        test = function (p) {
          return p[c.state] === di && p[c.placed_at_state_centre] !== 1 &&
            Math.abs(p[c.lat] - item.lat) < 0.006 && Math.abs(p[c.lon] - item.lon) < 0.006;
        };
      }
    } else {
      test = function (p) { return LP.diseaseName(O.diseases[p[c.disease]]) === item.name; };
    }
    return O.points.filter(test).sort(function (a, b) { return b[c.delay] - a[c.delay]; });
  };

  /* The index of a district in the `places` list of outbreaks.json, or -1. */
  LP.placeIndex = function (O, state, name) {
    var places = (O && O.places) || [];
    for (var i = 0; i < places.length; i++) {
      if (places[i].state === state && places[i].name === name) return i;
    }
    return -1;
  };

  /* A name as typed -> a plain form for matching: lower case, no accents, no punctuation, single spaces. */
  LP.norm = function (s) {
    s = String(s == null ? '' : s).toLowerCase();
    if (s.normalize) s = s.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
    return s.replace(/[^a-z0-9]+/g, ' ').trim();
  };

  /* Districts (rows with name and state) that match what was typed, best match first:
     the name starts with it, a word of the name starts with it, the name holds it, then the state. */
  LP.findPlaces = function (rows, query, limit) {
    var q = LP.norm(query), hits = [];
    rows.forEach(function (r) {
      var n = LP.norm(r.name), s = LP.norm(r.state), full = n + ' ' + s, score = -1;
      if (!q) score = 0;
      else if (n.indexOf(q) === 0 || full.indexOf(q) === 0) score = 0;
      else if ((' ' + n).indexOf(' ' + q) !== -1) score = 1;
      else if (n.indexOf(q) !== -1) score = 2;
      else if ((' ' + s).indexOf(' ' + q) !== -1) score = 3;
      else if (full.indexOf(q) !== -1) score = 4;
      if (score !== -1) hits.push({ row: r, score: score });
    });
    hits.sort(function (a, b) {
      return a.score - b.score ||
        String(a.row.name).localeCompare(String(b.row.name), 'en', { sensitivity: 'base' }) ||
        String(a.row.state).localeCompare(String(b.row.state), 'en', { sensitivity: 'base' });
    });
    var out = hits.map(function (h) { return h.row; });
    return limit ? out.slice(0, limit) : out;
  };

  /* The link to one district on app.html: "#State/District", each part URI-encoded. */
  LP.placeHash = function (state, name) {
    return '#' + encodeURIComponent(state) + '/' + encodeURIComponent(name);
  };

  /* "#State/District" -> { state, name }; "#District" -> { state: null, name }; anything else -> null. */
  LP.readPlaceHash = function (hash) {
    var parts = String(hash || '').replace(/^#/, '').split('/').map(function (s) {
      try { return decodeURIComponent(s); } catch (e) { return s; }
    });
    if (parts.length === 1) return parts[0] ? { state: null, name: parts[0] } : null;
    if (!parts[0] || !parts[1]) return null;
    return { state: parts[0], name: parts.slice(1).join('/') };
  };

  /* The district row a hash points to, or null. Exact spelling first, then a forgiving match.
     A hash with no state is used only when one district alone has that name. */
  LP.placeFromHash = function (rows, hash) {
    var want = LP.readPlaceHash(hash);
    if (!want) return null;
    var exact = rows.filter(function (r) { return r.name === want.name && (want.state == null || r.state === want.state); });
    if (exact.length === 1) return exact[0];
    var n = LP.norm(want.name), s = want.state == null ? null : LP.norm(want.state);
    var loose = rows.filter(function (r) { return LP.norm(r.name) === n && (s == null || LP.norm(r.state) === s); });
    return loose.length === 1 ? loose[0] : null;
  };

  /* One outbreak point -> a plain object, using the column names in the file. */
  LP.point = function (O, p) {
    var o = {};
    O.columns.forEach(function (name, i) { o[name] = p[i]; });
    o.stateName = O.states[o.state];
    o.diseaseName = LP.diseaseName(O.diseases[o.disease]);
    o.startDate = LP.dayToDate(o.start_day, O.day_zero);
    return o;
  };

  /* ---------- page helpers (browser only) ---------- */

  var cache = {};
  LP.load = function (name) {
    if (!cache[name]) {
      cache[name] = fetch('data/' + name).then(function (r) {
        if (!r.ok) throw new Error(name + ': ' + r.status);
        return r.json();
      });
    }
    return cache[name];
  };

  /* Fill every [data-n] inside root from the data object. */
  LP.fill = function (rootEl, data) {
    rootEl.querySelectorAll('[data-n]').forEach(function (el) {
      el.textContent = LP.format(LP.get(data, el.getAttribute('data-n')), el.getAttribute('data-f'), el.getAttribute('data-unit'));
    });
  };

  /* Put a dash in every [data-n] still waiting, and show the page's load-error line. */
  LP.failed = function () {
    document.querySelectorAll('[data-n]').forEach(function (el) { el.textContent = DASH; });
    var e = document.getElementById('load-error');
    if (e) e.hidden = false;
  };

  /* Step bars: one column per step of a list from the data (for example deaths_by_delay.all),
     the bar's height from one field, its value printed above it, the step's own label under it
     and "n = <count>" under that. The words come from the container: data-n-word (default "n =")
     and data-suffix (default "%"). The first step's bar is neutral so the climb reads.
     opts: { value: field for the height, label: field for the label, count: field for n }.
     Returns false (and draws nothing) when no step has a value. */
  LP.stepBars = function (el, steps, opts) {
    opts = opts || {};
    var key = opts.value || 'with_a_death_pct', lab = opts.label || 'delay', cnt = opts.count || 'outbreaks';
    var rows = (steps || []).filter(function (r) { return r && LP.isNum(r[key]); });
    if (!el || !rows.length) return false;
    var max = Math.max.apply(null, rows.map(function (r) { return r[key]; }));
    var nWord = el.getAttribute('data-n-word') || 'n =';
    var suffix = el.hasAttribute('data-suffix') ? el.getAttribute('data-suffix') : '%';
    var list = document.createElement('ol');
    list.className = 'steps-list';
    list.style.setProperty('--steps', rows.length);
    rows.forEach(function (r, i) {
      var h = max > 0 ? 88 * r[key] / max : 0;          // the tallest bar leaves room for its value
      var li = document.createElement('li');
      li.className = 'step' + (i === 0 ? ' is-first' : '') + (i === rows.length - 1 ? ' is-last' : '');
      var plot = document.createElement('span');
      plot.className = 'step-plot';
      var bar = document.createElement('span');
      bar.className = 'step-bar';
      bar.style.height = h + '%';
      var v = document.createElement('span');
      v.className = 'step-v';
      v.style.bottom = 'calc(' + h + '% + 6px)';
      v.textContent = LP.num(r[key]) + suffix;
      plot.appendChild(bar);
      plot.appendChild(v);
      var l = document.createElement('span');
      l.className = 'step-l';
      l.textContent = r[lab] == null ? DASH : String(r[lab]);
      var n = document.createElement('span');
      n.className = 'step-n';
      n.textContent = nWord + ' ' + LP.num(r[cnt]);
      li.appendChild(plot);
      li.appendChild(l);
      li.appendChild(n);
      list.appendChild(li);
    });
    el.textContent = '';
    el.appendChild(list);
    return true;
  };

  /* A small step line over time: one flat step per item of a list (for example
     same_day.by_quarter_since_2021), as inline SVG fitted to the container's width. Each year's
     first item gets the year under it (the year is the first four characters of the label);
     the first and last values are printed. A plain table carries every value for screen readers.
     opts: { value: field for the height, label: field naming the item, suffix: after values ("%") }.
     Returns false (and draws nothing) when fewer than two items have a value. */
  LP.stepLine = function (el, items, opts) {
    opts = opts || {};
    var key = opts.value || 'same_day_pct', lab = opts.label || 'quarter';
    var suffix = opts.suffix != null ? opts.suffix : '%';
    var pts = (items || []).filter(function (r) { return r && LP.isNum(r[key]); });
    if (!el || pts.length < 2) return false;
    var esc = function (s) {
      return String(s).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; });
    };
    var W = Math.max(280, Math.floor(el.clientWidth || 560)), H = 156;
    var padL = 0, padR = 56, padT = 24, padB = 28, base = H - padB;
    var top = Math.max.apply(null, pts.map(function (r) { return r[key]; })) || 1;
    var step = (W - padL - padR) / pts.length;
    var y = function (v) { return +(padT + (base - padT) * (1 - v / top)).toFixed(1); };
    var line = '', ticks = '', years = '', last = '';
    pts.forEach(function (r, i) {
      var x0 = +(padL + i * step).toFixed(1), x1 = +(x0 + step).toFixed(1), yy = y(r[key]);
      line += (i === 0 ? 'M' + x0 + ' ' + yy : 'V' + yy) + 'H' + x1;
      var yr = String(r[lab] == null ? '' : r[lab]).slice(0, 4);
      if (yr && yr !== last) {
        if (i > 0) ticks += '<line class="sl-tick" x1="' + x0 + '" x2="' + x0 + '" y1="' + padT + '" y2="' + (base + 4) + '"/>';
        years += '<text class="sl-yr" x="' + (x0 + 2) + '" y="' + (H - 8) + '">' + esc(yr) + '</text>';
        last = yr;
      }
    });
    var first = pts[0], end = pts[pts.length - 1];
    var svg = '<svg width="' + W + '" height="' + H + '" viewBox="0 0 ' + W + ' ' + H + '" aria-hidden="true" focusable="false">' +
      '<line class="sl-base" x1="' + padL + '" x2="' + (W - padR) + '" y1="' + base + '" y2="' + base + '"/>' + ticks +
      '<path class="sl-area" d="' + line + 'V' + base + 'H' + padL + 'Z"/>' +
      '<path class="sl-line" d="' + line + '"/>' + years +
      '<text class="sl-v" x="' + padL + '" y="' + (y(first[key]) - 8) + '">' + esc(LP.num(first[key]) + suffix) + '</text>' +
      '<text class="sl-v" x="' + (W - padR + 8) + '" y="' + (y(end[key]) + 4) + '">' + esc(LP.num(end[key]) + suffix) + '</text>' +
      '</svg>';
    var rows = pts.map(function (r) {
      return '<tr><th scope="row">' + esc(r[lab]) + '</th><td>' + esc(LP.num(r[key]) + suffix) + '</td></tr>';
    }).join('');
    var box = el.querySelector('.stepline-plot') || el;
    box.innerHTML = svg + '<table class="vh"><tbody>' + rows + '</tbody></table>';
    return true;
  };

  LP.reducedMotion = function () {
    return !!(root.matchMedia && root.matchMedia('(prefers-reduced-motion: reduce)').matches);
  };

  /* Bring each part of a .screen in as it scrolls into view, 100ms after the part before it.
     css/site.css decides how: a fade for everyone, plus a small rise and blur unless the reader
     has asked for less motion. */
  LP.reveal = function () {
    if (!('IntersectionObserver' in root)) return;
    var items = [];
    document.querySelectorAll('.screen').forEach(function (s) {
      if (s.hasAttribute('data-no-reveal')) return;
      Array.prototype.forEach.call(s.children, function (el, i) {
        if (el.classList.contains('cue') || el.tagName === 'TEMPLATE') return;
        el.setAttribute('data-reveal', '');
        el.style.transitionDelay = Math.min(i, 5) * 100 + 'ms';
        items.push(el);
      });
    });
    document.documentElement.classList.add('lp-reveal');
    var io = new IntersectionObserver(function (entries) {
      entries.forEach(function (e) {
        if (e.isIntersecting) { e.target.classList.add('is-in'); io.unobserve(e.target); }
      });
    }, { rootMargin: '0px 0px -6% 0px', threshold: 0.12 });
    items.forEach(function (el) { io.observe(el); });
  };

  root.LP = LP;
  if (typeof module === 'object' && module.exports) module.exports = LP;
})(typeof window !== 'undefined' ? window : globalThis);
