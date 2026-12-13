/* Lag Phase: the story page (index.html).
   All the words are in index.html. This file fills in numbers from site/data/, hides the screens whose
   numbers have not arrived yet, draws the two year charts and runs the few moving parts
   (the count on the title, the one-case clock and stamp).
   The small pure functions at the top can be checked with Node: require('./site/js/story.js'). */
(function (root) {
  'use strict';
  var LP = root.LP;
  if (!LP && typeof require === 'function') { try { LP = require('./site.js'); } catch (e) { LP = null; } }
  if (!LP) return;

  /* ---------- pure helpers ---------- */
  var P = {};

  /* v as a share of max, 0 to 100. */
  P.share = function (v, max) {
    if (!LP.isNum(v) || !LP.isNum(max) || !(max > 0)) return 0;
    return Math.round(Math.max(0, Math.min(1, v / max)) * 10000) / 100;
  };

  /* "a.b,c.d" -> true only when every path holds a value in data. No list means nothing is needed. */
  P.needsMet = function (data, needs) {
    return String(needs || '').split(',').every(function (path) {
      path = path.trim();
      if (!path) return true;
      var v = LP.get(data, path);
      return v != null && v !== '';
    });
  };

  /* The number a counter shows when it is the fraction p of the way to total. */
  P.countAt = function (p, total) {
    if (!LP.isNum(total)) return 0;
    return Math.round(Math.max(0, Math.min(1, p)) * total);
  };

  /* 14 -> { n: "14", unit: "days" }; 1 -> { n: "1", unit: "day" }; no value -> a dash and no unit. */
  P.splitDays = function (v) {
    if (!LP.isNum(v)) return { n: LP.DASH, unit: '' };
    var s = LP.days(v), i = s.lastIndexOf(' ');
    return { n: s.slice(0, i), unit: s.slice(i + 1) };
  };

  /* The hand-checked example cases in summary.json, in the order given; an empty list when there are none. */
  P.featured = function (s) {
    return Array.isArray(s && s.featured_cases) ? s.featured_cases.filter(Boolean) : [];
  };

  /* A case is "late" (no reporting date printed: its delay is a floor) unless its kind says "on_time". */
  P.isLate = function (c) { return !c || c.kind !== 'on_time'; };

  /* The days to show for a case: the floor for a late one, the true gap for one reported on time. */
  P.delayOf = function (c) {
    var v = P.isLate(c) ? c.delay_min_days : c.delay_days;
    return LP.isNum(v) ? v : null;
  };

  /* The rows that may be ranked: those with at least min outbreaks. With no min, every row. */
  P.rankable = function (rows, min) {
    if (!LP.isNum(min)) return rows.slice();
    return rows.filter(function (r) { return LP.isNum(r.outbreaks) && r.outbreaks >= min; });
  };

  P.place = function (c) {
    return [c.district, c.state].filter(Boolean).join(', ') || LP.DASH;
  };

  P.weekText = function (c) {
    return LP.isNum(c.year) && LP.isNum(c.week) ? LP.format([c.year, c.week], 'week') : LP.DASH;
  };

  /* The first row at or after the year the reporting system changed; -1 when there is none. */
  P.cutIndex = function (rows, year) {
    if (!LP.isNum(year)) return -1;
    for (var i = 0; i < rows.length; i++) { if (rows[i].name >= year) return i; }
    return -1;
  };

  P.niceMax = function (v, step) { return v > 0 ? Math.ceil(v / step) * step : step; };

  if (typeof module === 'object' && module.exports) { module.exports = P; }
  if (typeof document === 'undefined') return;

  /* ---------- page ---------- */
  var window = root;
  var motion = !LP.reducedMotion() && 'IntersectionObserver' in window;
  if (motion) document.documentElement.classList.add('lp-motion');

  var CASE_RUN = 4200;                    // ms the one-case clock takes
  var COUNT_RUN = 1800;                   // ms a title figure takes to count up

  function safe(fn) {
    try { fn(); } catch (e) { if (window.console) console.warn(e); }
  }
  function slot(node, name) { return node.querySelector('[data-k="' + name + '"]'); }
  function esc(s) {
    return String(s).replace(/[&<>"]/g, function (ch) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[ch];
    });
  }
  function each(sel, fn, scope) { Array.prototype.forEach.call((scope || document).querySelectorAll(sel), fn); }

  /* Run fn once, the first time el is on screen. With reduced motion it is never called:
     the page already rests in its final state. */
  function inView(el, fn, threshold) {
    if (!motion) return;
    var io = new IntersectionObserver(function (entries) {
      if (entries.some(function (e) { return e.isIntersecting; })) { io.disconnect(); fn(); }
    }, { threshold: threshold || 0.3 });
    io.observe(el);
  }

  /* ---------- screens that wait for their numbers ---------- */
  function needs(s) {
    each('[data-needs]', function (el) { el.hidden = !P.needsMet(s, el.getAttribute('data-needs')); });
  }

  /* A link to a screen that is hidden goes to the next screen that is shown instead (the "Scroll" link). */
  function cues() {
    each('a.cue[href^="#"]', function (a) {
      var el = document.getElementById(a.getAttribute('href').slice(1));
      while (el && (el.hidden || !el.id)) el = el.nextElementSibling;
      if (el) a.setAttribute('href', '#' + el.id); else a.remove();
    });
  }

  /* "1 case", "1 death", "1 outbreak": the singular word is kept in index.html as data-one. */
  function oneWord(node, name, n) {
    var e = slot(node, name);
    if (e && n === 1 && e.getAttribute('data-one')) e.textContent = e.getAttribute('data-one');
  }

  /* ---------- the title: the two figures count up once ---------- */
  function countUps(s) {
    if (!motion) return;
    each('[data-count][data-n]', function (el) {
      var total = LP.get(s, el.getAttribute('data-n'));
      if (!LP.isNum(total) || !(total > 0)) return;
      el.textContent = LP.num(0);
      inView(el, function () {
        var t0 = null, shown = 0, wrote = 0;
        function frame(now) {
          if (t0 === null) t0 = now;
          var p = Math.min(1, (now - t0) / COUNT_RUN);
          var n = P.countAt(1 - Math.pow(1 - p, 3), total);
          if (p === 1 || (n !== shown && now - wrote >= 40)) { el.textContent = LP.num(n); shown = n; wrote = now; }
          if (p < 1) window.requestAnimationFrame(frame);
        }
        window.requestAnimationFrame(frame);
      }, 0.5);
    });
  }

  /* ---------- one case: the card, the day clock, the stamp ----------
     The case is featured_cases[0]. A late case counts up to its floor ("at least") and is stamped;
     a case reported on time counts up to its true delay, with no "at least" and no stamp. */
  function oneCase(s, reports) {
    var sec = document.getElementById('one-case'), box = document.getElementById('case-one');
    if (!sec || !box) return;
    var c = P.featured(s)[0], total = c ? P.delayOf(c) : null;
    if (!c || total === null) { sec.hidden = true; return; }
    var kind = P.isLate(c) ? 'late' : 'on_time';
    box.setAttribute('data-kind', kind);
    // Parts marked data-only in the page belong to one kind of case.
    each('[data-only]', function (el) { if (el.getAttribute('data-only') !== kind) el.remove(); }, sec);
    var text = {
      ref: LP.caseRef(c) || LP.DASH,
      district: c.district || LP.DASH,
      state: c.state || LP.DASH,
      disease: LP.diseaseName(c.disease),
      start: LP.fmtDate(c.start_date),
      'reported-date': LP.fmtDate(c.report_date),
      cases: LP.num(c.cases),
      deaths: LP.num(c.deaths),
      week: P.weekText(c),
      delay: LP.days(total)
    };
    var clock = null, unit = null;
    function showClock(n) {
      var d = P.splitDays(n);
      if (clock) clock.textContent = d.n;
      if (unit) unit.textContent = d.unit;     // "day" for 1, "days" otherwise
    }
    each('[data-c]', function (el) {
      var k = el.getAttribute('data-c');
      if (k === 'link') {
        var url = LP.sourceUrl(c.source, c.page, reports);
        if (url) el.href = url; else el.remove();
      } else if (k === 'reported') {
        // The words in the page ("not printed") stay unless this row does carry a reporting date.
        if (c.report_date) { el.textContent = LP.fmtDate(c.report_date); el.classList.remove('blank'); }
      } else if (k === 'clock') {
        clock = el;
      } else if (k === 'unit') {
        unit = el;
      } else if (text[k] != null) {
        el.textContent = text[k];
      }
    }, sec);

    showClock(total);
    if (!motion) return;

    // The clock and the bar run together, once, when the case is first seen; the stamp lands at the end.
    showClock(0);
    var fill = box.querySelector('.tl-fill');
    if (fill) fill.style.transitionDuration = CASE_RUN + 'ms';

    inView(box, function () {
      box.classList.add('is-run');
      var t0 = null, shown = 0, wrote = 0;
      function frame(now) {
        if (t0 === null) t0 = now;
        var p = Math.min(1, (now - t0) / CASE_RUN), n = P.countAt(p, total);
        if (p === 1 || (n !== shown && now - wrote >= 45)) { showClock(n); shown = n; wrote = now; }
        if (p < 1) window.requestAnimationFrame(frame);
        else box.classList.add('is-done');
      }
      window.requestAnimationFrame(frame);
    }, 0.25);
  }

  /* ---------- the split bar: on time against late, by count ---------- */
  function splitBar(s) {
    var bar = document.getElementById('split-bar');
    var on = LP.get(s, 'all.on_time'), late = LP.get(s, 'all.late');
    if (!bar || !LP.isNum(on) || !LP.isNum(late)) { if (bar) bar.hidden = true; return; }
    bar.querySelector('.seg-on').style.flexGrow = on;
    bar.querySelector('.seg-late').style.flexGrow = late;
  }

  /* ---------- days of delay: the number and the word apart; thin bars on one shared scale ---------- */
  function bigDays(s) {
    each('[data-days]', function (el) {
      var d = P.splitDays(LP.get(s, el.getAttribute('data-days')));
      var n = document.createElement('span'), u = document.createElement('span');
      n.className = 'dn'; n.textContent = d.n;
      u.className = 'du'; u.textContent = d.unit;
      el.textContent = '';
      el.appendChild(n);
      if (d.unit) el.appendChild(u);
    });
  }

  function bars(s) {
    each('[data-bar-group]', function (group) {
      var els = Array.prototype.slice.call(group.querySelectorAll('[data-bar]'));
      var vals = els.map(function (el) { return LP.get(s, el.getAttribute('data-bar')); });
      var max = Math.max.apply(null, vals.filter(LP.isNum).concat([0]));
      els.forEach(function (el, i) {
        if (!LP.isNum(vals[i]) || !(max > 0)) { el.parentNode.hidden = true; return; }
        el.style.setProperty('--w', P.share(vals[i], max));
      });
    });
  }

  /* ---------- year by year: two bar columns sharing one row per year ---------- */
  var niceMax = P.niceMax;

  function barPath(x, y, w, h, cls) {
    if (!(w > 0.5)) return '';
    var r = Math.min(3, w, h / 2);
    return '<path class="' + cls + '" d="M' + x + ' ' + y + 'h' + (w - r) +
      'a' + r + ' ' + r + ' 0 0 1 ' + r + ' ' + r + 'v' + (h - 2 * r) +
      'a' + r + ' ' + r + ' 0 0 1 ' + (-r) + ' ' + r + 'h' + (-(w - r)) + 'z"/>';
  }

  function drawYears(box, rows, heads) {
    var W = Math.max(300, Math.floor(box.clientWidth));
    var yearW = 56, gap = 16, room = 66;           // room: space after a bar for its value
    var rowH = 30, barH = 12, axisH = 28;
    var colW = (W - yearW - gap * 2) / 2;
    var len = colW - room;
    var x1 = yearW + gap, x2 = x1 + colW + gap;
    var H = rows.length * rowH + axisH;

    var lateMax = niceMax(Math.max.apply(null, rows.map(function (r) { return r.late_share_pct || 0; })), 10);
    var onMax = niceMax(Math.max.apply(null, rows.map(function (r) { return r.on_time_median_days || 0; })), 1);

    var out = ['<svg width="' + W + '" height="' + H + '" viewBox="0 0 ' + W + ' ' + H + '" aria-hidden="true">'];
    rows.forEach(function (r, i) {
      var y = i * rowH, by = y + (rowH - barH) / 2, ty = y + rowH / 2 + 4.5;
      var late = r.late_share_pct, on = r.on_time_median_days;
      var wl = LP.isNum(late) ? len * late / lateMax : 0;
      var wo = LP.isNum(on) ? len * on / onMax : 0;
      var lateText = LP.isNum(late) ? LP.num(late) + '%' : LP.DASH;
      var onText = LP.days(on);
      out.push('<g class="row"><title>' + esc(r.name + ' · ' + heads[1] + ': ' + lateText + ' · ' + heads[2] + ': ' + onText) + '</title>');
      out.push('<rect class="row-hit" x="0" y="' + y + '" width="' + W + '" height="' + rowH + '"/>');
      out.push('<text class="yr" x="0" y="' + ty + '">' + esc(r.name) + '</text>');
      out.push(barPath(x1, by, wl, barH, 'b-late'));
      out.push('<text x="' + (x1 + wl + 8) + '" y="' + ty + '">' + esc(lateText) + '</text>');
      out.push(barPath(x2, by, wo, barH, 'b-on'));
      out.push('<text x="' + (x2 + wo + 8) + '" y="' + ty + '">' + esc(onText) + '</text>');
      out.push('</g>');
    });
    var axisY = rows.length * rowH;
    [x1, x2].forEach(function (x) {
      out.push('<line class="base" x1="' + (x + .5) + '" x2="' + (x + .5) + '" y1="0" y2="' + (axisY + 6) + '"/>');
    });
    var ty2 = axisY + 22;
    out.push('<text class="tick" x="' + x1 + '" y="' + ty2 + '">0</text>');
    out.push('<text class="tick" x="' + (x1 + len) + '" y="' + ty2 + '" text-anchor="middle">' + esc(LP.num(lateMax) + '%') + '</text>');
    out.push('<text class="tick" x="' + x2 + '" y="' + ty2 + '">0</text>');
    out.push('<text class="tick" x="' + (x2 + len) + '" y="' + ty2 + '" text-anchor="middle">' + esc(LP.days(onMax)) + '</text>');
    out.push('</svg>');

    // The same figures as a plain table, for screen readers.
    var t = ['<table class="vh"><tr>' + heads.map(function (h) { return '<th>' + esc(h) + '</th>'; }).join('') + '</tr>'];
    rows.forEach(function (r) {
      t.push('<tr><td>' + esc(r.name) + '</td><td>' + esc(LP.isNum(r.late_share_pct) ? LP.num(r.late_share_pct) + '%' : LP.DASH) +
        '</td><td>' + esc(LP.days(r.on_time_median_days)) + '</td></tr>');
    });
    t.push('</table>');
    box.innerHTML = out.join('') + t.join('');
  }

  /* Draw into box now and again whenever its width changes (also when a hidden screen is shown). */
  function keepDrawn(box, drawFn) {
    var lastW = 0;
    function draw() {
      var w = Math.floor(box.clientWidth);
      if (w === lastW || w === 0) return;
      lastW = w;
      drawFn();
    }
    draw();
    if ('ResizeObserver' in window) new ResizeObserver(draw).observe(box);
    else window.addEventListener('resize', draw);
  }

  function yearRows(s) {
    return (s.by_year || []).slice().sort(function (a, b) { return a.name - b.name; });
  }

  function years(s) {
    var box = document.getElementById('years-chart');
    var rows = yearRows(s);
    if (!box || !rows.length) return;
    var heads = Array.prototype.map.call(document.querySelectorAll('#years-head span'), function (e) { return e.textContent.trim(); });
    keepDrawn(box, function () { drawYears(box, rows, heads); });
  }

  /* ---------- did the new system fix it: one column per year, parted at the year the system changed ---------- */
  function drawFix(box, rows, key, cutYear, label) {
    var W = Math.max(280, Math.floor(box.clientWidth));
    var top = 22, plotH = 120, axisH = 26, H = top + plotH + axisH;
    var n = rows.length, colW = W / n;
    var barW = Math.max(3, Math.min(36, colW * 0.62));
    var wide = colW >= 36;                         // room for a value above and a year below every column
    var max = niceMax(Math.max.apply(null, rows.map(function (r) { return r[key] || 0; })), 10);
    var cut = P.cutIndex(rows, cutYear);
    var baseY = top + plotH;

    var out = ['<svg width="' + W + '" height="' + H + '" viewBox="0 0 ' + W + ' ' + H + '" aria-hidden="true">'];
    rows.forEach(function (r, i) {
      var v = r[key], h = LP.isNum(v) ? plotH * v / max : 0;
      var x = i * colW + (colW - barW) / 2, mid = i * colW + colW / 2;
      var text = LP.isNum(v) ? LP.num(v) + '%' : LP.DASH;
      out.push('<g><title>' + esc(r.name + ': ' + text) + '</title>');
      if (h > 0.5) {
        out.push('<rect class="' + (cut >= 0 && i >= cut ? 'since' : 'before') + '" x="' + x.toFixed(1) + '" y="' + (baseY - h).toFixed(1) +
          '" width="' + barW.toFixed(1) + '" height="' + h.toFixed(1) + '"/>');
      }
      if (wide && LP.isNum(v)) out.push('<text x="' + mid.toFixed(1) + '" y="' + (baseY - h - 6).toFixed(1) + '" text-anchor="middle">' + esc(LP.num(v)) + '</text>');
      var isCut = i === cut, isEnd = i === 0 || i === n - 1;
      // On a narrow chart only the first, the change and the last year are named (the ends give way if they would touch it).
      var named = wide || isCut || (isEnd && (cut < 0 || Math.abs(i - cut) * colW >= 44));
      if (named) {
        var anchor = wide ? 'middle' : (i === 0 ? 'start' : (i === n - 1 ? 'end' : 'middle'));
        var tx = anchor === 'start' ? 0 : (anchor === 'end' ? W : mid);
        out.push('<text' + (isCut ? ' class="cut-label"' : '') + ' x="' + tx.toFixed(1) + '" y="' + (baseY + 18) + '" text-anchor="' + anchor + '">' + esc(r.name) + '</text>');
      }
      out.push('</g>');
    });
    out.push('<line class="base" x1="0" x2="' + W + '" y1="' + (baseY + .5) + '" y2="' + (baseY + .5) + '"/>');
    if (cut > 0) {
      var cx = Math.round(cut * colW) + .5;
      out.push('<line class="cut" x1="' + cx + '" x2="' + cx + '" y1="0" y2="' + (baseY + 4) + '"/>');
    }
    out.push('</svg>');

    var t = ['<table class="vh"><tr><th scope="col">Name</th><th scope="col">' + esc(label) + '</th></tr>'];
    rows.forEach(function (r) {
      t.push('<tr><td>' + esc(r.name) + '</td><td>' + esc(LP.isNum(r[key]) ? LP.num(r[key]) + '%' : LP.DASH) + '</td></tr>');
    });
    t.push('</table>');
    box.innerHTML = out.join('') + t.join('');
  }

  function fixChart(s) {
    var fig = document.getElementById('fix-chart');
    var rows = yearRows(s), cutYear = s.reporting_system_change_year;
    if (!fig || !rows.length || !LP.isNum(cutYear)) return;
    each('.ba-plot[data-series]', function (box) {
      var key = box.getAttribute('data-series');
      var prev = box.previousElementSibling;
      var label = prev ? prev.textContent.trim() : key;
      keepDrawn(box, function () { drawFix(box, rows, key, cutYear, label); });
    }, fig);
  }

  /* ---------- where it is slowest: the top five states ----------
     When summary.json gives state_rank_min, only states with at least that many outbreaks are ranked. */
  function slowest(s) {
    var list = document.getElementById('slow-list'), tpl = document.getElementById('slow-item');
    if (!list || !tpl) return;
    var rows = P.rankable(s.by_state || [], s.state_rank_min);
    LP.topBy(rows, 'over_7_days_at_least_pct', 5).forEach(function (r) {
      var li = tpl.content.cloneNode(true);
      var a = slot(li, 'name');
      a.textContent = r.name;
      a.href = 'table.html#states/' + encodeURIComponent(r.name);
      slot(li, 'pct').textContent = LP.num(r.over_7_days_at_least_pct);
      slot(li, 'bar').style.width = Math.max(0, Math.min(100, r.over_7_days_at_least_pct)) + '%';
      slot(li, 'outbreaks').textContent = LP.num(r.outbreaks);
      oneWord(li, 'outbreaks-w', r.outbreaks);
      list.appendChild(li);
    });
  }

  /* ---------- case files: every hand-checked example in featured_cases, in the order given ----------
     A late case shows "at least" and its floor in red; one reported on time shows its delay without it. */
  function caseFiles(s, reports) {
    var sec = document.getElementById('cases');
    var list = document.getElementById('case-list'), tpl = document.getElementById('case-item');
    if (!list || !tpl) return;
    var rows = P.featured(s);
    if (!rows.length) { if (sec) sec.hidden = true; return; }
    rows.forEach(function (c) {
      var li = tpl.content.cloneNode(true);
      slot(li, 'ref').textContent = LP.caseRef(c);
      slot(li, 'place').textContent = P.place(c);
      slot(li, 'disease').textContent = LP.diseaseName(c.disease);
      slot(li, 'start').textContent = LP.fmtDate(c.start_date);
      slot(li, 'delay').textContent = LP.days(P.delayOf(c));
      slot(li, 'cases').textContent = LP.num(c.cases);
      slot(li, 'deaths').textContent = LP.num(c.deaths);
      oneWord(li, 'cases-w', c.cases);
      oneWord(li, 'deaths-w', c.deaths);
      if (!P.isLate(c)) {
        var floor = slot(li, 'floor'), item = li.querySelector('.case');
        if (floor) floor.remove();
        if (item) item.classList.add('on-time');
      }
      var a = slot(li, 'link'), url = LP.sourceUrl(c.source, c.page, reports);
      if (url) a.href = url; else a.remove();
      list.appendChild(li);
    });
  }

  /* ---------- the map (js/map.js): mounted the first time its screen is seen.
     The map stops its own loop off screen and resumes where it was; this page never plays or pauses it. ---------- */
  function map() {
    var mount = document.getElementById('map-mount'), note = document.getElementById('map-missing');
    if (!mount) return;
    function start() {
      if (typeof window.mountMap !== 'function') { if (note) note.hidden = false; return; }
      try { window.mountMap(mount, { controls: true, autoplay: !LP.reducedMotion() }); }
      catch (e) { if (note) note.hidden = false; if (window.console) console.warn(e); }
    }
    if (!('IntersectionObserver' in window)) { start(); return; }
    var io = new IntersectionObserver(function (entries) {
      if (entries.some(function (e) { return e.isIntersecting; })) { io.disconnect(); start(); }
    }, { threshold: 0.2 });
    io.observe(mount);
  }

  /* ---------- the last button: if the page it points to is missing, use its data-fallback ---------- */
  function wayIn() {
    each('a[data-fallback]', function (a) {
      var back = a.getAttribute('data-fallback');
      function use() { a.setAttribute('href', back); }
      if (typeof window.fetch !== 'function') { use(); return; }
      window.fetch(a.getAttribute('href'), { method: 'HEAD' }).then(function (r) { if (!r.ok) use(); }).catch(use);
    });
  }

  /* ---------- start ---------- */
  safe(LP.reveal);
  safe(map);
  safe(wayIn);
  Promise.all([
    LP.load('summary.json'),
    LP.load('reports.json').catch(function () { return {}; })
  ]).then(function (res) {
    var s = res[0], reports = res[1];
    safe(function () { needs(s); });
    safe(function () { LP.fill(document, s); });
    safe(function () { countUps(s); });
    safe(function () { bigDays(s); });
    safe(function () { bars(s); });
    safe(function () { oneCase(s, reports); });
    safe(function () { splitBar(s); });
    safe(function () { years(s); });
    safe(function () { fixChart(s); });
    safe(function () { slowest(s); });
    safe(function () { caseFiles(s, reports); });
    // The longer it waited: share of outbreaks with a death, step by step of delay.
    safe(function () { LP.stepBars(document.getElementById('waited-chart'), LP.get(s, 'deaths_by_delay.all')); });
    safe(cues);
  }).catch(function (e) {
    safe(cues);
    LP.failed();
    if (window.console) console.warn(e);
  });
})(typeof window !== 'undefined' ? window : globalThis);
