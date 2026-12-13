/* Check a story (check.html). A real news clipping from 2026 is dealt; you guess whether the
   government's public weekly record lists it; a stamp comes down with the answer and the
   government's row appears beside it, with the district's record in the reports since 2009.
   Or type a district or place and see its stamp at once.
   Every number, date, place and disease comes from data/two_records.json (outbreaks) and
   data/summary.json (by_district).
   Links: check.html#deal=<uid of the outbreak's government row> (or #deal=n<index in outbreaks>)
   deals that clipping first, unstamped. */
(function () {
  'use strict';

  /* ---- The words (Main Chat's; reword only here) ---- */
  var STAMP = {
    'in both': 'IN THE RECORD',
    'under another name': 'IN THE RECORD, AS ANOTHER DISEASE',
    'not in the record': 'NOT IN THE PUBLIC WEEKLY RECORD',
    'too recent to judge': 'TOO RECENT TO JUDGE',
    'after the record ends': 'AFTER THE RECORD ENDS'
  };
  var GUESS = { 'in': 'In the record', 'out': 'Not in the record' };
  var NONE = 'No row of the 2026 reports lists it. A State’s own files may hold it.';
  function tooSoon(ends) { return 'The public record ends on ' + ends + '. It cannot be judged yet.'; }
  function ahead(n) { return 'The news was at least ' + n + ' days ahead of this report.'; }
  // the verdicts a guess can be held against, and what each one means for the guess
  var TRUTH = { 'in both': 'in', 'under another name': 'in', 'not in the record': 'out' };
  var ROUND = 7;                // stories in a round (the game's rule; js/check-end.js ends each round)
  var KEY_HOLD = 350;           // ms after a deal in which a guess key is not taken as a guess
  var FIRST_STATE = 'Odisha';   // first in "Deal from", after All India (the judges are in Odisha)

  var $ = function (id) { return document.getElementById(id); };
  var num = function (v) { return LP.num(v); };
  function isN(v) { return v !== null && v !== '' && v !== undefined && isFinite(Number(v)); }
  function plural(n, one, many) { return num(n) + (Number(n) === 1 ? one : many); }

  var RAW = [], ALL = [], POOL = [], DECK = [], DISTRICTS = [], T = {}, at = 0, ENDS = '';
  var cur = null, answered = false, inRound = 0, rightInRound = 0, dealtAt = 0, streak = 0, RECORD_ENDS = '';
  var called = false;           // the clipping on the desk was guessed (so it goes to a pile on the next deal)
  var PILE_MAX = 7;             // slips drawn in a pile
  var reduce = !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);

  /* ---- The clipping ---- */
  function facts(o) {
    var bits = [[o.district, o.state].filter(Boolean).join(', ')];
    if (o.disease) bits.push(o.disease);
    if (isN(o.cases_reported)) bits.push(num(Number(o.cases_reported)) + ' ill');
    if (isN(o.deaths_reported)) {
      var s = plural(Number(o.deaths_reported), ' death', ' deaths') + ' in the news';
      if (isN(o.deaths_official)) s += ' (' + num(Number(o.deaths_official)) + ' by officials’ count)';
      bits.push(s);
    }
    return bits.join(' · ');
  }

  /* "Story n of 7 · you called r": the story on the desk, in this round of seven */
  function tally() {
    $('t-n').textContent = Math.min(ROUND, inRound + (answered ? 0 : 1));
    $('t-of').textContent = ROUND;
    $('t-right').textContent = rightInRound;
    $('tally').hidden = false;
  }
  // after the seventh call the ending (js/check-end.js) rises; keys do not deal under it
  function endingDue() { return inRound >= ROUND && !!document.querySelector('.lpe-marks'); }

  function replay(node, cls) {
    node.classList.remove(cls);
    void node.offsetWidth;   // let the animation start again
    node.classList.add(cls);
  }

  function show(o, judged) {
    cur = o;
    called = false;
    answered = false;
    $('desk').hidden = false;
    $('c-paper').textContent = o.first_press_paper || '';
    $('c-date').textContent = o.first_press_date ? LP.fmtDate(o.first_press_date) : '';
    $('c-head').textContent = o.first_press_headline || o.place || o.disease || '';
    $('c-facts').textContent = facts(o);
    var open = $('c-open');
    if (o.first_press_url && /^https?:\/\//.test(o.first_press_url)) { open.href = o.first_press_url; open.hidden = false; }
    else open.hidden = true;
    $('stamp').hidden = true;
    $('gov').hidden = true;
    $('slot').hidden = false;
    $('since').hidden = true;
    $('guess').hidden = !judged;
    $('after').hidden = true;
    $('said').textContent = '';
    var clip = $('clip');
    clip.style.translate = '';
    clip.style.rotate = '';
    replay(clip, 'is-dealt');
    clockStart(o);

    // the links follow the outbreak on the desk
    $('l-district').href = 'app.html' + LP.placeHash(o.state, o.district_in_the_record_as || o.district);
    $('l-fix').href = 'fix.html#' + encodeURIComponent(o.state);
    $('l-state').textContent = o.state;

    if (!judged) reveal(null);
  }

  /* ---- The lag clock: Day 0 is the day the news reports it. On the stamp it runs to the day the
     government's weekly report is made (a row matched by the place named, the news ahead of it),
     or, for an outbreak no row lists, to the day the public record ends. Otherwise it greys. ---- */
  var race = 0;
  function dayNum(iso) {
    var m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(iso || ''));
    return m ? Date.UTC(+m[1], +m[2] - 1, +m[3]) / 86400000 : null;
  }
  function clockStart(o) {
    cancelAnimationFrame(race);
    var box = $('clock');
    box.className = 'chk-clock';
    $('k-plus').hidden = true;
    if (!o.first_press_date) { box.hidden = true; return; }
    $('k-n').textContent = 'Day 0';
    $('k-label').textContent = 'the news reports it \u00b7 ' + LP.fmtDate(o.first_press_date);
    box.hidden = false;
  }
  function clockRun(o) {
    var box = $('clock'), v = o.verdict, a = o.press_ahead_of_the_report_days, to = null, kind = '';
    if (box.hidden) return;
    if (TRUTH[v] === 'in' && o.matched_by === 'the place named' && isN(a) && Number(a) > 0) { to = Number(a); kind = 'report'; }
    else if (v === 'not in the record') {
      var d0 = dayNum(o.first_press_date), d1 = dayNum(RECORD_ENDS);
      if (d0 != null && d1 != null && d1 - d0 > 0) { to = d1 - d0; kind = 'ends'; }
    }
    if (to == null) {
      // a loose match, or nothing to count: the clock greys (and stays out of the way where it has no words)
      if (TRUTH[v] && o.matched_by !== 'the place named') {
        box.className = 'chk-clock is-grey';
        $('k-label').textContent = 'no day count for a loose match';
      } else box.hidden = true;
      return;
    }
    var label = kind === 'report' ? ' \u00b7 the government\u2019s weekly report is made' : ' \u00b7 the public record ends. No row lists it.';
    function done() {
      $('k-n').textContent = 'Day ' + num(to);
      $('k-label').textContent = 'Day ' + num(to) + label;
      if (kind === 'ends') { box.className = 'chk-clock is-red'; $('k-plus').hidden = false; }
    }
    if (kind === 'ends') box.className = 'chk-clock is-red';
    if (reduce) { done(); return; }
    var t0 = null, wait = performance.now() + 200;   // starts as the stamp lands
    function step(t) {
      if (t < wait) { race = requestAnimationFrame(step); return; }
      if (t0 == null) t0 = t;
      var p = Math.min(1, (t - t0) / 900), e = 1 - Math.pow(1 - p, 3);
      if (p < 1) { $('k-n').textContent = 'Day ' + num(Math.round(to * e)); race = requestAnimationFrame(step); }
      else done();
    }
    race = requestAnimationFrame(step);
  }

  /* ---- The two piles: on the next deal the stamped clipping shrinks and flies to its pile ---- */
  var piled = { 'in': 0, 'out': 0 };
  function clearPiles() {
    piled = { 'in': 0, 'out': 0 };
    ['in', 'out'].forEach(function (k) {
      $('pile-' + k + '-n').textContent = '0';
      $('pile-' + k).querySelector('.chk-pile-stack').textContent = '';
    });
    $('piles').hidden = true;
  }
  function addSlip(k) {
    piled[k]++;
    $('pile-' + k + '-n').textContent = num(piled[k]);
    var stack = $('pile-' + k).querySelector('.chk-pile-stack');
    if (stack.children.length < PILE_MAX) {
      var i = stack.children.length, slip = document.createElement('i');
      slip.className = 'chk-slip' + (k === 'out' ? ' is-out' : '');
      slip.style.setProperty('--r', ((i % 2 ? 1 : -1) * (2 + i * 1.6)).toFixed(1) + 'deg');
      slip.style.setProperty('--y', (-i * 3) + 'px');
      stack.appendChild(slip);
    }
  }
  function toPile(o) {
    var k = TRUTH[o.verdict];
    if (!k) return;
    $('piles').hidden = false;
    var clip = $('clip'), stack = $('pile-' + k).querySelector('.chk-pile-stack');
    var from = clip.getBoundingClientRect(), to = stack.getBoundingClientRect();
    if (reduce || !clip.animate || !from.width || !to.width) { addSlip(k); return; }
    var ghost = document.createElement('div');
    ghost.className = 'chk-ghost' + (k === 'out' ? ' is-out' : '');
    ghost.style.cssText = 'left:' + from.left + 'px;top:' + from.top + 'px;width:' + from.width + 'px;height:' + from.height + 'px';
    document.body.appendChild(ghost);
    var dx = to.left + to.width / 2 - (from.left + from.width / 2), dy = to.top + to.height / 2 - (from.top + from.height / 2);
    var sc = Math.max(.06, to.width / from.width);
    var a = ghost.animate([
      { transform: 'translate(0, 0) scale(1) rotate(-1.2deg)', opacity: 1 },
      { transform: 'translate(' + dx + 'px, ' + dy + 'px) scale(' + sc + ') rotate(' + (k === 'out' ? -14 : 14) + 'deg)', opacity: .9 }
    ], { duration: 460, easing: 'cubic-bezier(0.2, 0, 0, 1)' });
    a.onfinish = function () { if (ghost.parentNode) ghost.parentNode.removeChild(ghost); addSlip(k); };
  }

  /* ---- The district in the government's reports since 2009 ---- */
  function district(o) {
    var want = o.district_in_the_record_as || o.district;
    var hit = DISTRICTS.filter(function (d) { return d.state === o.state && d.name === want; })[0];
    if (!hit) {
      var n = LP.norm(want), s = LP.norm(o.state);
      hit = DISTRICTS.filter(function (d) { return LP.norm(d.state) === s && LP.norm(d.name) === n; })[0];
    }
    return hit || null;
  }
  function since(o) {
    var d = district(o), box = $('since');
    if (!d || !isN(d.outbreaks) || !d.first_year) { box.hidden = true; return; }
    var line = d.name + ' in the government’s reports since ' + d.first_year + ': '
      + plural(d.outbreaks, ' outbreak', ' outbreaks');
    if (isN(d.late_share_pct)) line += ' · ' + d.late_share_pct + '% listed as reported late';
    if (isN(d.late_median_at_least_days) && Number(d.late_median_at_least_days) > 0) {
      line += ' · half of those took at least ' + plural(d.late_median_at_least_days, ' day', ' days');
    }
    $('since-line').textContent = line + '.';
    box.hidden = false;
    replay(box, 'is-in');
  }

  /* ---- The stamp and the government's paper ---- */
  function reveal(guess) {
    var o = cur, v = o.verdict;
    answered = true;
    var st = $('stamp');
    $('stamp-words').textContent = STAMP[v] || String(v || '').toUpperCase();
    st.className = 'chk-stamp ' + (v === 'not in the record' ? 'is-red' : (TRUTH[v] ? 'is-ink' : 'is-grey'));
    st.hidden = false;
    replay(st, 'is-down');

    var row = (o.record_rows || [])[0];
    var none = $('g-none');
    if (TRUTH[v] === 'in' && row) {
      $('gov-row').hidden = false;
      none.hidden = true;
      var rows = o.record_rows, box = $('g-rows');
      box.textContent = '';
      rows.forEach(function (r) {
        var u = document.createElement('p'); u.className = 'chk-uid'; u.textContent = r.uid || '';
        var l = document.createElement('p'); l.className = 'chk-gov-line'; l.textContent = 'listed as ' + (r.disease || '');
        box.appendChild(u); box.appendChild(l);
      });
      // one row: its own counts; several rows: the outbreak's sums (record_cases, record_deaths)
      var c = rows.length === 1 && isN(row.cases) ? Number(row.cases) : o.record_cases;
      var d = rows.length === 1 && isN(row.deaths) ? Number(row.deaths) : o.record_deaths;
      var cn = isN(c) ? Number(c) : null, dn = isN(d) ? Number(d) : null;
      $('g-counts').textContent = (cn == null ? '—' : num(cn)) + (cn === 1 ? ' case' : ' cases') + ' · '
        + (dn == null ? '—' : num(dn)) + (dn === 1 ? ' death' : ' deaths');
      $('g-made').textContent = o.report_made_on ? 'report made on ' + LP.fmtDate(o.report_made_on) : '';
      $('g-made').hidden = !o.report_made_on;
      var a = o.press_ahead_of_the_report_days;
      $('g-ahead').hidden = !(isN(a) && Number(a) > 0);
      if (!$('g-ahead').hidden) $('g-ahead').textContent = ahead(num(Number(a)));
      // deaths: only where the row was matched by the place named (a looser match is not compared)
      var gd = $('g-deaths'), dr = o.deaths_reported, rd = o.record_deaths;
      if (o.matched_by === 'the place named' && isN(dr) && isN(rd) && Number(dr) > Number(rd)) {
        gd.textContent = 'The news reported ' + plural(Number(dr), ' death', ' deaths')
          + (isN(o.deaths_official) ? ' (' + num(Number(o.deaths_official)) + ' by officials’ count)' : '')
          + (o.record_rows.length > 1 ? '. These rows print ' : '. This row prints ') + num(Number(rd)) + '.';
        gd.hidden = false;
      } else gd.hidden = true;
      $('g-loose').hidden = o.matched_by !== 'district, kind and dates';
      var go = $('g-open');
      if (row.url && /^https?:\/\//.test(row.url)) { go.href = row.url; go.hidden = false; } else go.hidden = true;
    } else {
      $('gov-row').hidden = true;
      none.hidden = false;
      none.textContent = TRUTH[v] === 'out' ? NONE : tooSoon(ENDS);
    }
    $('slot').hidden = true;
    $('gov').hidden = false;
    replay($('gov'), 'is-in');
    since(o);

    $('guess').hidden = true;
    $('after').hidden = false;
    replay($('desk'), 'is-jolt');   // the desk takes the stamp's weight
    clockRun(o);
    var said = $('said');
    said.classList.remove('is-wrong');
    if (guess) {
      var ok = TRUTH[v] === guess;
      inRound++;
      if (ok) rightInRound++;
      streak = ok ? streak + 1 : 0;
      $('s-n').textContent = num(streak);
      $('streak').hidden = streak < 3;
      if (streak >= 3) replay($('streak'), 'is-in');
      said.textContent = 'You said: ' + GUESS[guess] + '. ' + (ok ? 'Right.' : 'The record says otherwise.');
      said.classList.toggle('is-wrong', !ok);
      tally();
      called = true;
      tell('guess', o, { guess: guess, right: ok });
    }
    if (endingDue()) { if (document.activeElement && document.activeElement.blur) document.activeElement.blur(); }
    else $('deal').focus({ preventScroll: true });
  }

  /* ---- The hook for the end of the game (js/check-end.js, its own module): an 'lp:check' event
     after each guess on a dealt clipping and on each deal; window.LPCheck.deal deals the next. ---- */
  function tell(type, o, more) {
    var detail = { type: type, outbreak: o };
    if (more) { detail.guess = more.guess; detail.right = more.right; }
    try { document.dispatchEvent(new CustomEvent('lp:check', { detail: detail })); } catch (e) { /* old browser */ }
  }

  /* ---- Dealing: random order, no repeats until every clipping has been seen ---- */
  function shuffle(a) {
    for (var i = a.length - 1; i > 0; i--) { var j = Math.floor(Math.random() * (i + 1)), t = a[i]; a[i] = a[j]; a[j] = t; }
    return a;
  }
  function deal() {
    if (!DECK.length) return;
    if (at >= DECK.length) { shuffle(DECK); at = 0; }
    var o = DECK[at++];
    if (inRound >= ROUND) { inRound = 0; rightInRound = 0; clearPiles(); }   // a deal after the seventh call starts a new round
    else if (called && cur) toPile(cur);
    show(o, true);
    dealtAt = Date.now();
    tally();
    tell('deal', o);
    var b = document.querySelector('#guess .chk-btn');
    if (b) b.focus({ preventScroll: true });
  }
  function buildDeck(state) {
    DECK = shuffle(POOL.filter(function (o) { return !state || o.state === state; }));
    at = 0;
  }

  /* ---- "Deal from": All India, then Odisha, then every other State A to Z ---- */
  function fillFrom() {
    var count = {};
    POOL.forEach(function (o) { count[o.state] = (count[o.state] || 0) + 1; });
    var states = Object.keys(count).sort(function (a, b) {
      return (a === FIRST_STATE ? -1 : b === FIRST_STATE ? 1 : a.localeCompare(b));
    });
    var sel = $('from');
    states.forEach(function (s) {
      var op = document.createElement('option');
      op.value = s;
      op.textContent = s + ' (' + num(count[s]) + ')';
      sel.appendChild(op);
    });
    sel.addEventListener('change', function () { buildDeck(sel.value); deal(); });
  }

  /* ---- #deal=<uid> or #deal=n<index>: deal that clipping first ---- */
  function fromHash() {
    var m = /^#deal=(.+)$/.exec(location.hash || '');
    if (!m) return null;
    var want;
    try { want = decodeURIComponent(m[1]); } catch (e) { want = m[1]; }
    var k = /^n(\d+)$/.exec(want);
    if (k) return RAW[+k[1]] || null;
    return RAW.filter(function (o) { return o && o.record_rows && o.record_rows[0] && o.record_rows[0].uid === want; })[0] || null;
  }
  function openHash() {
    var o = fromHash();
    if (!o || !o.state) return false;
    // take it out of the deck so it does not come round again straight away
    var i = DECK.indexOf(o);
    if (i !== -1) { DECK.splice(i, 1); if (i < at) at--; DECK.splice(at, 0, o); at++; }
    show(o, !!TRUTH[o.verdict]);
    if (TRUTH[o.verdict]) {
      if (inRound >= ROUND) { inRound = 0; rightInRound = 0; clearPiles(); }
      dealtAt = Date.now();
      tally();
      tell('deal', o);
    }
    if (TRUTH[o.verdict]) { var b = document.querySelector('#guess .chk-btn'); if (b) b.focus({ preventScroll: true }); }
    return true;
  }

  /* ---- The search over all the outbreaks in the news ---- */
  var list = [], sel = -1;
  function label(o) { return [o.district, o.state].filter(Boolean).join(', ') + (o.disease ? ' · ' + o.disease : ''); }
  function hay(o) { return LP.norm([o.district, o.place, o.state, o.first_press_headline, (o.district_other_names || []).join(' ')].join(' ')); }
  function suggest() {
    var q = LP.norm($('q').value), ul = $('q-list');
    ul.textContent = '';
    sel = -1;
    if (!q) { list = []; close(); $('q-none').hidden = true; return; }
    var words = q.split(' ');
    list = ALL.filter(function (o) { var h = o._h; return words.every(function (w) { return h.indexOf(w) !== -1; }); })
      .sort(function (a, b) { return (LP.norm(a.district).indexOf(q) === 0 ? 0 : 1) - (LP.norm(b.district).indexOf(q) === 0 ? 0 : 1); })
      .slice(0, 8);
    $('q-none').hidden = list.length > 0;
    list.forEach(function (o, i) {
      var li = document.createElement('li');
      li.id = 'q-o' + i;
      li.setAttribute('role', 'option');
      li.setAttribute('aria-selected', 'false');
      var a = document.createElement('span'); a.className = 'o-name'; a.textContent = label(o);
      var b = document.createElement('span'); b.className = 'o-state'; b.textContent = o.first_press_headline || o.place || '';
      li.appendChild(a); li.appendChild(b);
      li.addEventListener('mousedown', function (e) { e.preventDefault(); pick(i); });
      ul.appendChild(li);
    });
    ul.hidden = !list.length;
    $('q').setAttribute('aria-expanded', list.length ? 'true' : 'false');
  }
  function close() { $('q-list').hidden = true; $('q').setAttribute('aria-expanded', 'false'); $('q').removeAttribute('aria-activedescendant'); }
  function mark(i) {
    var lis = $('q-list').children;
    for (var j = 0; j < lis.length; j++) lis[j].setAttribute('aria-selected', j === i ? 'true' : 'false');
    sel = i;
    if (i >= 0) { $('q').setAttribute('aria-activedescendant', 'q-o' + i); lis[i].scrollIntoView({ block: 'nearest' }); }
  }
  function pick(i) {
    var o = list[i];
    if (!o) return;
    $('q').value = label(o);
    close();
    show(o, false);
  }

  /* ---- Swipe on touch: the clipping follows the finger; past 80 px it is a guess ---- */
  function swipe() {
    var clip = $('clip'), x0 = 0, y0 = 0, dx = 0, on = false, id = null;
    clip.addEventListener('animationend', function () { clip.classList.remove('is-dealt'); });
    clip.addEventListener('pointerdown', function (e) {
      if (e.pointerType === 'mouse' || answered || $('guess').hidden) return;
      x0 = e.clientX; y0 = e.clientY; dx = 0; on = false; id = e.pointerId;
    });
    clip.addEventListener('pointermove', function (e) {
      if (id !== e.pointerId) return;
      dx = e.clientX - x0;
      if (!on) {
        if (Math.abs(dx) < 8 || Math.abs(dx) < Math.abs(e.clientY - y0)) return;
        on = true;
        clip.classList.remove('is-back');
        try { clip.setPointerCapture(id); } catch (er) { /* fine without */ }
      }
      clip.style.translate = dx + 'px 0';
      clip.style.rotate = Math.max(-12, Math.min(12, -1.2 + dx / 18)) + 'deg';
    });
    function end(e) {
      if (id !== e.pointerId) return;
      id = null;
      if (!on) return;
      on = false;
      clip.classList.add('is-back');
      clip.style.translate = '';
      clip.style.rotate = '';
      if (Math.abs(dx) > 80 && !answered && cur) reveal(dx > 0 ? 'in' : 'out');
    }
    clip.addEventListener('pointerup', end);
    clip.addEventListener('pointercancel', end);
  }

  function wire() {
    Array.prototype.forEach.call(document.querySelectorAll('#guess .chk-btn'), function (b) {
      b.addEventListener('click', function (e) {
        if (answered || !cur) return;
        if (e.detail === 0 && Date.now() - dealtAt < KEY_HOLD) return;   // Enter still held from the deal
        reveal(b.getAttribute('data-guess'));
      });
    });
    $('deal').addEventListener('click', deal);
    var q = $('q');
    q.addEventListener('input', suggest);
    q.addEventListener('blur', function () { setTimeout(close, 120); });
    q.addEventListener('keydown', function (e) {
      if (e.key === 'ArrowDown') { e.preventDefault(); if (list.length) mark(Math.min(sel + 1, list.length - 1)); }
      else if (e.key === 'ArrowUp') { e.preventDefault(); if (list.length) mark(Math.max(sel - 1, 0)); }
      else if (e.key === 'Enter') { e.preventDefault(); if (list.length) pick(sel >= 0 ? sel : 0); }
      else if (e.key === 'Escape') { close(); }
    });
    document.addEventListener('keydown', function (e) {
      var t = e.target, tag = t && t.tagName, k = e.key;
      if (e.defaultPrevented || document.querySelector('.lpe')) return;   // the ending's own layer has the keys
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || e.altKey || e.ctrlKey || e.metaKey) return;
      var arrow = k === 'ArrowRight' || k === 'ArrowLeft';
      // before the stamp: right = in the record, left = not in the record
      if (!answered && cur && !$('guess').hidden && arrow) {
        e.preventDefault();
        if (Date.now() - dealtAt < KEY_HOLD) return;
        reveal(k === 'ArrowRight' ? 'in' : 'out');
        return;
      }
      // after the stamp: Space, Enter, Left or Right deals the next one (a focused button or link keeps Space and Enter)
      if (!answered || !(arrow || k === ' ' || k === 'Enter')) return;
      if (!arrow && (tag === 'BUTTON' || tag === 'A')) return;
      if (endingDue()) return;
      e.preventDefault();
      deal();
    });
    window.addEventListener('hashchange', openHash);
    swipe();
  }

  Promise.all([LP.load('two_records.json'), LP.load('summary.json').catch(function () { return null; })]).then(function (res) {
    T = res[0] || {};
    DISTRICTS = (res[1] && res[1].by_district) || [];
    ENDS = T.record_ends ? LP.fmtDate(T.record_ends) : '';
    RECORD_ENDS = T.record_ends || '';
    RAW = T.outbreaks || [];
    ALL = RAW.filter(function (o) { return o && o.state && o.verdict; });
    ALL.forEach(function (o) { o._h = hay(o); });
    POOL = ALL.filter(function (o) { return TRUTH[o.verdict] && o.first_press_headline; });
    window.LPCheck = { deal: deal };
    buildDeck('');
    fillFrom();
    wire();
    if (!openHash()) deal();
  }).catch(function (e) { if (window.console) console.warn(e); });
})();
