/* The end of a round of "Check a story" (check.html). Its own module: js/check.js tells it what
   happens through 'lp:check' events and deals through window.LPCheck.deal.
   While playing: seven small squares at the foot of the page, one filled per guess.
   After the seventh guess: a black layer with three short beats, then "Deal seven more".
   No number is typed here: every one is read from the seven outbreaks or from data/two_records.json.
   If window.LPCheck is missing or no event arrives, this does nothing. */
(function () {
  'use strict';
  if (typeof document === 'undefined' || typeof window === 'undefined') return;

  var ROUND = 7;                 // guesses in a round (the game's rule, not a figure from the data)
  var READ_MS = 2000;            // time to read the seventh stamp before the layer rises
  var COUNT_MS = 700;            // numbers count up from 0
  var LINE_GAP = 900, BEAT_GAP = 1500, START_AT = 600;
  var DATA = 'two_records.json';
  var IN = { 'in both': true, 'under another name': true };

  var round = [], start = null, ending = false, marks = null, layer = null, lastFocus = null;
  var timers = [], frames = [], data = null, loading = null;

  function game() { return window.LPCheck && typeof window.LPCheck.deal === 'function'; }
  function still() {
    try { return window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches; } catch (e) { return false; }
  }
  function now() { return (window.performance && performance.now) ? performance.now() : Date.now(); }
  function n(v) { var x = Number(v); return (v === null || v === undefined || v === '' || !isFinite(x)) ? 0 : x; }
  function fmt(v) { try { return Number(v).toLocaleString('en-IN'); } catch (e) { return String(v); } }
  function el(tag, cls, text) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  }
  function later(fn, ms) { timers.push(setTimeout(fn, ms)); }
  function stopAll() {
    timers.forEach(clearTimeout); timers = [];
    frames.forEach(function (f) { if (window.cancelAnimationFrame) cancelAnimationFrame(f); }); frames = [];
  }

  /* the press record's top-level figures; the page has usually loaded it already (LP.load caches) */
  function load() {
    if (loading) return loading;
    var p;
    try {
      p = (window.LP && typeof window.LP.load === 'function') ? window.LP.load(DATA)
        : fetch('data/' + DATA).then(function (r) { if (!r.ok) throw new Error(r.status); return r.json(); });
    } catch (e) { p = Promise.reject(e); }
    loading = p.then(function (d) { data = d; return d; }, function () { loading = null; return null; });
    return loading;
  }

  /* ---- the round, while playing ---- */
  function drawMarks() {
    if (!marks) {
      marks = el('div', 'lpe-marks');
      marks.setAttribute('aria-hidden', 'true');
      for (var i = 0; i < ROUND; i++) marks.appendChild(el('i'));
      document.body.appendChild(marks);
    }
    var sq = marks.children;
    for (var j = 0; j < sq.length; j++) {
      var g = round[j];
      sq[j].className = !g ? '' : (g.right ? 'is-right' : 'is-wrong');
    }
  }

  function onCheck(ev) {
    try {
      if (!game() || !document.body) return;
      var d = ev && ev.detail;
      if (!d || !d.outbreak || ending) return;
      if (d.type === 'deal') {
        if (!round.length && start === null) start = now();
        drawMarks();
      } else if (d.type === 'guess' && (d.guess === 'in' || d.guess === 'out')) {
        if (start === null) start = now();
        round.push({ o: d.outbreak, guess: d.guess, right: d.right === true, at: now() });
        drawMarks();
        if (round.length === 1) load();
        if (round.length >= ROUND) {
          ending = true;
          later(function () { load().then(open, open); }, READ_MS);
        }
      }
    } catch (e) { /* the game goes on without its ending */ }
  }

  /* ---- what the seven add up to ---- */
  function sums() {
    var trusted = 0, listed = 0, wrong = 0, ill = 0, newsDeaths = 0, rowDeaths = 0, deathRows = 0;
    round.forEach(function (g) {
      var o = g.o;
      if (g.guess === 'in') trusted++;
      if (IN[o.verdict]) listed++;
      if (!g.right) wrong++;
      ill += n(o.cases_reported);
      if (IN[o.verdict] && o.matched_by === 'the place named' && o.record_deaths != null
          && o.deaths_reported != null && n(o.deaths_reported) > n(o.record_deaths)) {
        newsDeaths += n(o.deaths_reported); rowDeaths += n(o.record_deaths); deathRows++;
      }
    });
    var t0 = start === null ? round[0].at : start;
    var seconds = Math.max(0, Math.round((round[round.length - 1].at - t0) / 1000));
    var w = data && data.who_had_it_first, median = w ? w.press_ahead_of_the_report_days_median : null;
    return {
      trusted: trusted, listed: listed, wrong: wrong, ill: ill,
      newsDeaths: newsDeaths, rowDeaths: rowDeaths, deathRows: deathRows,
      seconds: seconds, median: (typeof median === 'number' && isFinite(median)) ? median : null
    };
  }

  /* a line is a list of parts: plain text, or { n: number, red: bool } for a big counted number */
  function line(parts, quiet) {
    var p = el('p', 'lpe-line lpe-in' + (quiet ? ' is-quiet' : ''));
    var said = '';
    parts.forEach(function (part) {
      if (typeof part === 'string') { p.appendChild(document.createTextNode(part)); said += part; return; }
      var box = el('span', 'lpe-n' + (part.red ? ' is-red' : ''));
      var ghost = el('span', 'lpe-ghost', fmt(part.n));
      var count = el('span', 'lpe-count', fmt(part.n));
      ghost.setAttribute('aria-hidden', 'true');
      count.setAttribute('aria-hidden', 'true');
      count.setAttribute('data-to', String(part.n));
      box.appendChild(ghost); box.appendChild(count); box.appendChild(el('span', 'lpe-vh', fmt(part.n)));
      p.appendChild(box);
      said += fmt(part.n);
    });
    p.setAttribute('data-said', said);
    return p;
  }

  function countUp(p) {
    var cs = p.querySelectorAll('.lpe-count');
    Array.prototype.forEach.call(cs, function (c) {
      var to = Number(c.getAttribute('data-to')) || 0;
      if (still() || !window.requestAnimationFrame || to === 0) { c.textContent = fmt(to); return; }
      var t0 = null;
      c.textContent = fmt(0);
      var step = function (t) {
        if (t0 === null) t0 = t;
        var k = Math.min(1, (t - t0) / COUNT_MS), e = 1 - Math.pow(1 - k, 3);
        c.textContent = fmt(Math.round(to * e));
        if (k < 1) frames.push(requestAnimationFrame(step));
      };
      frames.push(requestAnimationFrame(step));
    });
  }

  /* ---- the layer ---- */
  function open() {
    try {
      if (layer || !game() || round.length < ROUND) { if (!layer) reset(); return; }
      var s = sums(), u = ROUND;

      lastFocus = document.activeElement;
      layer = el('div', 'lpe');
      layer.setAttribute('role', 'dialog');
      layer.setAttribute('aria-modal', 'true');
      layer.setAttribute('aria-label', 'The end of the round');
      layer.tabIndex = -1;

      var col = el('div', 'lpe-col');
      var live = el('div', 'lpe-vh');
      live.setAttribute('role', 'status');
      live.setAttribute('aria-live', 'polite');

      // Beat 1: their belief against the record
      var b1 = el('div', 'lpe-beat');
      b1.appendChild(line(['You trusted the record on ', { n: s.trusted }, ' of ' + u + '.']));
      if (s.trusted === s.listed && s.wrong > 0) b1.appendChild(line(['It listed ', { n: s.listed }, '. But not always the ones you picked.'], true));
      else b1.appendChild(line(['It listed ', { n: s.listed }, '.'], true));

      // Beat 2: the people behind the seven clippings
      var b2 = el('div', 'lpe-beat');
      b2.appendChild(line(['These were not seven headlines. They were ', { n: s.ill }, ' people reported ill.']));
      if (s.deathRows > 0) {
        b2.appendChild(line([{ n: s.newsDeaths }, (s.newsDeaths === 1 ? ' death' : ' deaths') + ' in the news. ', { n: s.rowDeaths }, ' in the government’s rows.'], true));
      }

      // Beat 3: the turn
      var b3 = el('div', 'lpe-beat');
      b3.appendChild(line(['You checked seven stories in ', { n: s.seconds }, ' seconds.'], true));
      if (s.median !== null) {
        b3.appendChild(line(['For half of the outbreaks in both records, the public record took at least ', { n: s.median, red: true }, ' days longer than the news.']));
      }

      // the way out
      var end = el('div', 'lpe-end lpe-in');
      var act = el('div', 'lpe-act');
      var again = el('button', 'lpe-btn is-main', 'Deal seven more');
      again.type = 'button';
      again.addEventListener('click', function () { close(true); });
      var fix = el('a', 'lpe-btn', 'What each State should fix');
      fix.href = 'fix.html';
      act.appendChild(again); act.appendChild(fix);
      end.appendChild(act);
      end.appendChild(el('p', 'lpe-note', 'A press count can be wrong. ‘Not in the record’ means the public weekly record.'));

      col.appendChild(b1); col.appendChild(b2); col.appendChild(b3); col.appendChild(end);
      layer.appendChild(col); layer.appendChild(live);
      layer.addEventListener('keydown', onKey);
      layer.addEventListener('click', function (e) {
        if (!e.target.closest || !e.target.closest('.lpe-btn')) showAll();
      });
      document.body.appendChild(layer);
      layer.__overflow = document.documentElement.style.overflow;
      document.documentElement.style.overflow = 'hidden';

      var lines = Array.prototype.slice.call(col.querySelectorAll('.lpe-line'));
      var showLine = function (p) {
        if (p.classList.contains('is-in')) return;
        p.classList.add('is-in');
        countUp(p);
        live.appendChild(el('p', null, p.getAttribute('data-said')));
      };
      var showEnd = function () {
        if (end.classList.contains('is-in')) return;
        end.classList.add('is-in');
        try { again.focus({ preventScroll: true }); } catch (e) { again.focus(); }
      };
      // a click, Enter or Space during the beats: everything at once, every number at its value
      var L = layer;
      L.__showAll = function () {
        stopAll();
        L.classList.add('is-open');
        lines.forEach(showLine);
        stopAll();
        Array.prototype.forEach.call(L.querySelectorAll('.lpe-count'), function (c) { c.textContent = fmt(Number(c.getAttribute('data-to')) || 0); });
        showEnd();
      };

      if (still()) { layer.classList.add('is-open'); layer.__showAll(); return; }

      layer.focus({ preventScroll: true });
      // read the layout once so the rise is a transition, not a jump
      void layer.offsetWidth;
      layer.classList.add('is-open');
      var t = START_AT, beats = [b1, b2, b3];
      beats.forEach(function (b, i) {
        Array.prototype.forEach.call(b.querySelectorAll('.lpe-line'), function (p, j) {
          if (j > 0) t += LINE_GAP;
          later(function () { showLine(p); }, t);
        });
        t += (i < beats.length - 1) ? BEAT_GAP : LINE_GAP + 400;
      });
      later(showEnd, t);
    } catch (e) {
      try { close(false); } catch (e2) { /* nothing more to do */ }
    }
  }

  function showAll() { if (layer && layer.__showAll) layer.__showAll(); }

  function onKey(e) {
    if (e.key === 'Escape' || e.key === 'Esc') { e.preventDefault(); close(false); return; }
    if (e.key === 'Tab') {
      var f = Array.prototype.filter.call(layer.querySelectorAll('.lpe-end.is-in .lpe-btn'), function (x) { return x.offsetParent !== null; });
      if (!f.length) { e.preventDefault(); return; }
      var i = f.indexOf(document.activeElement);
      e.preventDefault();
      f[(i + (e.shiftKey ? -1 : 1) + f.length) % f.length].focus();
      return;
    }
    // during the beats, Enter or Space shows the rest at once
    if ((e.key === 'Enter' || e.key === ' ') && document.activeElement === layer) { e.preventDefault(); showAll(); }
  }

  function reset() {
    round = []; start = null; ending = false;
    if (marks) drawMarks();
  }

  function close(dealMore) {
    stopAll();
    var L = layer;
    layer = null;
    reset();
    if (L) {
      document.documentElement.style.overflow = L.__overflow || '';
      L.removeEventListener('keydown', onKey);
      if (still()) { if (L.parentNode) L.parentNode.removeChild(L); }
      else {
        L.classList.add('is-closing');
        setTimeout(function () { if (L.parentNode) L.parentNode.removeChild(L); }, 260);
      }
    }
    if (dealMore && game()) {
      try { window.LPCheck.deal(); } catch (e) { /* the page's own deal failed */ }
    } else {
      var back = (lastFocus && document.contains(lastFocus) && lastFocus.offsetParent !== null) ? lastFocus : document.getElementById('deal');
      if (back && back.focus && back.offsetParent !== null) { try { back.focus({ preventScroll: true }); } catch (e) { back.focus(); } }
    }
    lastFocus = null;
  }

  try { document.addEventListener('lp:check', onCheck); } catch (e) { /* nothing to listen to */ }
})();
