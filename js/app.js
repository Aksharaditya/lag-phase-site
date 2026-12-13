/* Lag Phase: the tool (app.html).
   Headings, labels and sentences live in app.html; this file fills them from site/data/.
   No number, year, district or disease name is typed here.
   Link to a district with a hash: app.html#State/District (each part URI-encoded). */
(function () {
  'use strict';
  var LP = window.LP;
  if (!LP) return;

  var LIMIT = 200;        // case files shown before "Show all"
  var MAX_OPTIONS = 40;   // suggestions listed at once

  function $(id) { return document.getElementById(id); }
  function all(sel, root) { return Array.prototype.slice.call((root || document).querySelectorAll(sel)); }
  function el(tag, cls, text) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  }
  function keyOf(r) { return r.state + '\n' + r.name; }
  function placeName(r) { return r.name + ', ' + r.state; }

  var main = $('app'), input = $('q'), list = $('q-list'), none = $('q-none'), status = $('q-status');
  var filesTable = $('files-table');
  var baseTitle = document.title;

  var S = null;            // summary.json
  var rows = [];           // summary.json by_district
  var blind = null;        // blindspot.json, indexed: { by, rankOf, total }
  var st = { row: null, all: false, matches: [], active: -1, open: false };
  var dark = null;   // state (as LP.norm gives it) -> the Dark Count estimate, from nowcast.json

  /* ---------- writing one value ---------- */

  /* type: int | pct | days | raw | text. A key containing "at_least" is written with "at least". */
  function write(node, v, type, key) {
    node.textContent = '';
    if (type === 'text' || type === 'raw') {
      node.textContent = v == null || v === '' ? LP.DASH : String(v);
      return;
    }
    // is-none: no figure to show, so the lead figure is not drawn in red
    node.classList.toggle('is-none', !LP.isNum(v));
    if (!LP.isNum(v)) { node.textContent = LP.DASH; return; }
    if (String(key).indexOf('at_least') !== -1) node.appendChild(el('span', 'al', 'at least '));
    node.appendChild(document.createTextNode(LP.num(v) + (type === 'pct' ? '%' : '')));
    if (type === 'days') node.appendChild(el('span', 'unit', v === 1 ? ' day' : ' days'));
  }

  function when(root, attr, name) {
    all('[' + attr + ']', root).forEach(function (n) { n.hidden = n.getAttribute(attr) !== name; });
  }

  /* ---------- the scorecard ---------- */

  function fillCard(r) {
    all('[data-d]', main).forEach(function (n) {
      var k = n.getAttribute('data-d');
      write(n, r[k], n.getAttribute('data-type'), k);
    });
    var range = $('year-range');
    if (range) range.hidden = !LP.isNum(r.last_year) || r.last_year === r.first_year;
    fillDark(r);
  }

  /* The Dark Count for the district's state, from nowcast.json states[] (loaded at start). */
  function fillDark(r) {
    var p = $('card-dark');
    if (!p) return;
    var v = dark && r ? dark[LP.norm(r.state)] : null;
    p.hidden = !LP.isNum(v);
    if (p.hidden) return;
    all('[data-dark]', p).forEach(function (n) {
      n.textContent = n.getAttribute('data-dark') === 'state' ? r.state : LP.num(v);
    });
  }

  function fillCountry() {
    all('[data-all]', main).forEach(function (n) {
      var k = n.getAttribute('data-all');
      write(n, LP.get(S, 'all.' + k), n.getAttribute('data-type'), k);
    });
  }

  /* The district's blind-spot figure, and its place among districts with enough outbreaks to rank. */
  function fillBlindTile() {
    var card = $('card'), r = st.row;
    var b = blind && r ? blind.by[keyOf(r)] : null;
    var rank = b ? blind.rankOf[keyOf(r)] : null;
    var vals = {
      times_country: b ? b.times_country : null,
      rank: rank,
      ranked_total: blind ? blind.total : null
    };
    all('[data-b]', card).forEach(function (n) {
      var v = vals[n.getAttribute('data-b')];
      n.textContent = LP.isNum(v) ? LP.num(v) : (blind ? LP.DASH : '…');
    });
    when(card, 'data-b-when', !blind || !r ? '' : !b ? 'none' : rank ? 'ranked' : 'unranked');
  }

  function indexBlind(B) {
    var min = S.district_rank_min, bySummary = {}, out = { by: {}, rankOf: {}, total: 0 };
    rows.forEach(function (r) { bySummary[keyOf(r)] = r; });
    (B.districts || []).forEach(function (d) { out.by[keyOf(d)] = d; });
    // Rank only districts with at least district_rank_min outbreaks, in the order the file ranks them.
    var ranked = (B.districts || []).filter(function (d) {
      var r = bySummary[keyOf(d)];
      return r && LP.isNum(d.rank) && (!LP.isNum(min) || r.outbreaks >= min);
    }).sort(function (a, b) { return a.rank - b.rank; });
    ranked.forEach(function (d, i) { out.rankOf[keyOf(d)] = i + 1; });
    out.total = ranked.length;
    return out;
  }

  /* ---------- case files ---------- */

  function caseRow(O, p, reports) {
    var o = LP.point(O, p), tr = document.createElement('tr');
    var late = o.late === 1;

    var ref = document.createElement('td');
    ref.appendChild(el('span', late ? 'dot late' : 'dot'));
    var file = O.reports ? O.reports[o.report] : null;
    var url = LP.sourceUrl(file, o.page, reports) || LP.refUrl(o.ref, reports);
    var label = o.ref || LP.caseRef({ source: file, page: o.page }) || LP.DASH;
    if (url) {
      var a = el('a', null, label);
      a.href = url; a.target = '_blank'; a.rel = 'noopener';
      ref.appendChild(a);
    } else ref.appendChild(document.createTextNode(label));
    tr.appendChild(ref);

    tr.appendChild(el('td', 'c-disease', o.diseaseName));
    tr.appendChild(el('td', null, LP.fmtDate(o.startDate)));
    tr.appendChild(el('td', 'num', LP.days(o.delay, late)));
    tr.appendChild(el('td', 'num', LP.num(o.cases)));
    tr.appendChild(el('td', 'num', LP.num(o.deaths)));
    return tr;
  }

  function fillFiles() {
    var r = st.row;
    if (!r) return;
    var body = filesTable.tBodies[0], wait = $('files-wait');
    wait.hidden = false;
    Promise.all([LP.load('outbreaks.json'), LP.load('reports.json').catch(function () { return {}; })]).then(function (res) {
      if (st.row !== r) return;
      var O = res[0], reports = res[1];
      var pts = LP.casesFor(O, 'districts', r);
      var n = st.all ? pts.length : Math.min(LIMIT, pts.length);
      var frag = document.createDocumentFragment();
      for (var i = 0; i < n; i++) frag.appendChild(caseRow(O, pts[i], reports));
      body.textContent = '';
      body.appendChild(frag);
      $('files-n').textContent = LP.num(pts.length);
      $('files-one').hidden = pts.length !== 1;
      $('files-many').hidden = pts.length === 1;
      $('files-total').textContent = '(' + LP.num(pts.length) + ')';
      $('files-all').hidden = n >= pts.length;
      wait.hidden = true;
    }).catch(function (e) {
      if (st.row !== r) return;
      wait.hidden = true;
      $('files-n').textContent = LP.DASH;
      var err = $('load-error');
      if (err) err.hidden = false;
      if (window.console) console.warn(e);
    });
  }

  /* ---------- the small map beside the scorecard (js/map.js) ---------- */

  var mapBox = $('card-map'), mapEl = $('card-map-el');
  var mapCtl = null, mapWatched = false;
  function mapKey(r) { return r.state + '|' + r.name; }
  function hideMap() {
    if (!mapBox) return;
    mapBox.hidden = true;
    if (mapBox.parentNode) mapBox.parentNode.classList.add('no-map');
  }

  function mountSmallMap() {
    if (mapCtl || !st.row || !mapBox || mapBox.hidden) return;
    try {
      mapCtl = window.mountMap(mapEl, { compact: true, focus: mapKey(st.row), autoplay: !LP.reducedMotion(), loop: true });
    } catch (e) {
      mapCtl = null;
      hideMap();
      if (window.console) console.warn(e);
    }
  }

  /* Called each time a district is shown: mounts the map once, when it first scrolls into view,
     and afterwards moves it to the new district. */
  function syncMap(r) {
    if (!mapBox || !mapEl) return;
    if (typeof window.mountMap !== 'function') { hideMap(); return; }
    if (mapCtl) {
      try { if (mapCtl.focus(mapKey(r)) === false) mapCtl.focus(null); } catch (e) { if (window.console) console.warn(e); }
      return;
    }
    if (mapWatched) return;
    mapWatched = true;
    if (!('IntersectionObserver' in window)) { mountSmallMap(); return; }
    var io = new IntersectionObserver(function (entries) {
      if (!entries.some(function (e) { return e.isIntersecting; })) return;
      io.disconnect();
      mountSmallMap();
    }, { rootMargin: '100px 0px' });
    io.observe(mapBox);
  }

  /* ---------- choosing a district ---------- */

  function shareUrl(r) { return location.href.split('#')[0] + LP.placeHash(r.state, r.name); }

  function say(pattern, map) {
    var text = status.getAttribute(pattern) || '';
    Object.keys(map).forEach(function (k) { text = text.split('{' + k + '}').join(map[k]); });
    status.textContent = text;
  }

  /* how: 'default' | 'hash' | 'user' */
  function show(r, how) {
    if (!r) return;
    var same = st.row === r;
    st.row = r;
    st.all = false;
    fillCard(r);
    fillBlindTile();
    document.title = placeName(r) + ' | ' + baseTitle;

    $('share-link').href = shareUrl(r);
    $('share-link').hidden = true;   // shown only if copying fails
    $('map-link').href = 'map.html?d=' + encodeURIComponent(mapKey(r));
    syncMap(r);
    $('copied').textContent = '';
    $('default-note').hidden = how !== 'default';
    if (how !== 'default') $('hash-miss').hidden = true;

    if (how === 'user') {
      var h = LP.placeHash(r.state, r.name);
      if (location.hash !== h) history.pushState(null, '', h);
      say('data-showing', { place: placeName(r) });
    }
    if (!same) {
      filesTable.tBodies[0].textContent = '';
      $('files-n').textContent = '…';
      $('files-all').hidden = true;
      $('files-box').scrollTop = 0;
    }
    fillFiles();
  }

  /* The district shown first: summary.default_place when the data names one that exists in
     by_district (its own reason goes in the note); otherwise the district with the most outbreaks
     in the state named in data-default-state, or anywhere if that state is not in the data. */
  function defaultRow() {
    var same = function (a, b) {
      return LP.norm ? LP.norm(a) === LP.norm(b) : String(a).toLowerCase() === String(b).toLowerCase();
    };
    var dp = S && S.default_place;
    var pick = dp && dp.state && dp.name ? rows.filter(function (r) {
      return same(r.state, dp.state) && same(r.name, dp.name);
    })[0] : null;
    var why = pick && dp.why ? String(dp.why) : '';
    $('default-why-text').textContent = why;
    $('default-why').hidden = !why;
    $('default-most').hidden = !!why;
    if (pick) return pick;
    var state = main.getAttribute('data-default-state');
    var pool = rows.filter(function (r) { return r.state === state; });
    return LP.topBy(pool.length ? pool : rows, 'outbreaks', 1)[0] || null;
  }

  function fromAddress() {
    var hit = LP.placeFromHash(rows, location.hash);
    if (hit) { show(hit, 'hash'); return; }
    $('hash-miss').hidden = !LP.readPlaceHash(location.hash);
    show(defaultRow(), 'default');
  }

  /* ---------- the lookup box (a combobox with a list of suggestions) ---------- */

  function setActive(i) {
    st.active = i;
    all('[role="option"]', list).forEach(function (li, j) {
      li.setAttribute('aria-selected', j === i ? 'true' : 'false');
      if (j === i && li.scrollIntoView) li.scrollIntoView({ block: 'nearest' });
    });
    if (i >= 0) input.setAttribute('aria-activedescendant', 'q-opt-' + i);
    else input.removeAttribute('aria-activedescendant');
  }

  function closeList() {
    st.open = false;
    list.hidden = true;
    none.hidden = true;
    input.setAttribute('aria-expanded', 'false');
    input.removeAttribute('aria-activedescendant');
    st.active = -1;
  }

  function openList(firstActive) {
    if (!rows.length) return;
    st.matches = LP.findPlaces(rows, input.value, MAX_OPTIONS);
    var frag = document.createDocumentFragment();
    st.matches.forEach(function (r, i) {
      var li = el('li');
      li.id = 'q-opt-' + i;
      li.setAttribute('role', 'option');
      li.setAttribute('aria-selected', 'false');
      li.setAttribute('data-i', i);
      li.appendChild(el('span', 'o-name', r.name));
      li.appendChild(el('span', 'o-state', r.state));
      frag.appendChild(li);
    });
    list.textContent = '';
    list.appendChild(frag);
    list.scrollTop = 0;
    var any = st.matches.length > 0;
    st.open = any;
    list.hidden = !any;
    none.hidden = any;
    input.setAttribute('aria-expanded', any ? 'true' : 'false');
    if (any) {
      setActive(firstActive == null ? 0 : firstActive);
      say('data-count', { n: LP.num(st.matches.length) });
    } else {
      setActive(-1);
      status.textContent = none.textContent;
    }
  }

  function pick(r, byPointer) {
    if (!r) return;
    input.value = r.name;
    closeList();
    show(r, 'user');
    var coarse = window.matchMedia && window.matchMedia('(pointer: coarse)').matches;
    if (byPointer || coarse) input.blur();   // lets a phone keyboard drop away from the scorecard
  }

  input.addEventListener('input', function () {
    if (input.value.trim()) openList(0);
    else closeList();
  });

  input.addEventListener('focus', function () { if (input.value) input.select(); });

  input.addEventListener('keydown', function (e) {
    var n = st.matches.length;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      var down = e.key === 'ArrowDown';
      if (!st.open) { openList(0); if (!down && st.open) setActive(st.matches.length - 1); return; }
      setActive(down ? (st.active + 1) % n : (st.active - 1 + n) % n);
    } else if (e.key === 'Enter') {
      if (st.open && n) { e.preventDefault(); pick(st.matches[st.active >= 0 ? st.active : 0], false); }
      else if (input.value.trim()) { e.preventDefault(); openList(0); }
    } else if (e.key === 'Escape') {
      if (st.open || !none.hidden) { e.preventDefault(); closeList(); }
      else if (input.value) { e.preventDefault(); input.value = ''; }
    }
  });

  // Keep the keyboard focus in the box while a suggestion is pressed, so the list stays open for the click.
  list.addEventListener('mousedown', function (e) { e.preventDefault(); });
  list.addEventListener('click', function (e) {
    var li = e.target.closest ? e.target.closest('[role="option"]') : null;
    if (li) pick(st.matches[Number(li.getAttribute('data-i'))], true);
  });
  input.addEventListener('blur', function () {
    setTimeout(function () { if (document.activeElement !== input) closeList(); }, 150);
  });

  /* ---------- copy link ---------- */

  function copyText(text) {
    if (navigator.clipboard && navigator.clipboard.writeText) return navigator.clipboard.writeText(text);
    return new Promise(function (ok, fail) {
      var t = document.createElement('textarea');
      t.value = text;
      t.setAttribute('readonly', '');
      t.style.position = 'fixed';
      t.style.opacity = '0';
      document.body.appendChild(t);
      t.select();
      var done = false;
      try { done = document.execCommand('copy'); } catch (e) { done = false; }
      document.body.removeChild(t);
      if (done) ok(); else fail(new Error('copy'));
    });
  }

  $('copy-link').addEventListener('click', function () {
    if (!st.row) return;
    var said = $('copied');
    copyText(shareUrl(st.row)).then(function () {
      said.textContent = said.getAttribute('data-done');
      $('share-link').hidden = true;
    }).catch(function () {
      said.textContent = said.getAttribute('data-fail');
      $('share-link').hidden = false;
    });
  });

  $('files-all').addEventListener('click', function () { st.all = true; fillFiles(); });
  window.addEventListener('hashchange', function () { if (S) fromAddress(); });

  /* ---------- receipts ---------- */

  function fillReceipts() {
    all('[data-from="summary"]', main).forEach(function (box) { LP.fill(box, S); });

    var t = LP.get(S, 'receipts.tests') || {};
    all('[data-calc="tests-passing"]', main).forEach(function (n) {
      n.textContent = LP.isNum(t.run) && LP.isNum(t.failed) ? LP.num(t.run - t.failed) : LP.DASH;
    });

    var check = LP.get(S, 'receipts.check_against_original_pages');
    when($('receipts'), 'data-when', check ? 'check-done' : 'check-none');

    var a = $('outside-source'), url = LP.get(S, 'receipts.outside_count.url');
    if (a && /^https?:\/\//.test(String(url || ''))) a.href = url;
  }

  /* ---------- two findings, each shown only when the data has it ---------- */

  function fillFindings() {
    var pub = main.querySelector('[data-slot="main:publication"]');
    if (pub) {
      var p = S.publication || {};
      pub.hidden = !(LP.isNum(p.reports_with_a_usable_date) && p.reports_with_a_usable_date > 0 && LP.isNum(p.median_days_at_least));
      // the newest year, split into its two halves: shown only when both halves have a median
      var newest = $('pub-newest');
      if (newest) {
        newest.hidden = !(LP.get(p, 'newest_year.year') != null &&
          LP.isNum(LP.get(p, 'newest_year.weeks_1_to_26.median_days_at_least')) &&
          LP.isNum(LP.get(p, 'newest_year.weeks_27_on.median_days_at_least')));
      }
    }

    var same = main.querySelector('[data-slot="main:same-day"]');
    if (!same) return;
    var periods = LP.get(S, 'same_day.by_period') || [];
    var withShare = periods.filter(function (x) { return LP.isNum(LP.get(x, 'slow_onset_diseases.same_day_pct')); });
    var box = $('same-rows'), tpl = $('same-row');
    if (withShare.length < 2 || !box || !tpl) { same.hidden = true; return; }
    box.textContent = '';
    periods.forEach(function (x) {
      var tr = tpl.content.firstElementChild.cloneNode(true);
      all('[data-k]', tr).forEach(function (n) {
        var k = n.getAttribute('data-k');
        write(n, LP.get(x, k), n.getAttribute('data-type') || 'raw', k);
      });
      box.appendChild(tr);
    });
    all('[data-list]', same).forEach(function (n) {
      var items = LP.get(S, n.getAttribute('data-list'));
      n.textContent = Array.isArray(items) && items.length ? items.join('; ') : LP.DASH;
    });
    same.hidden = false;

    // quarter by quarter since 2021 (every disease), drawn by LP.stepLine; hidden without two quarters
    var q = $('same-quarters');
    if (q) {
      q.hidden = false;   // visible first, so the chart can measure its width
      q.hidden = !LP.stepLine(q, LP.get(S, 'same_day.by_quarter_since_2021'), { value: 'same_day_pct', label: 'quarter' });
    }
  }

  /* ---------- the blind-spot section ---------- */

  function fillBlindSection(B) {
    all('[data-from="blindspot"]', main).forEach(function (box) { LP.fill(box, B); });

    var bands = LP.get(B, 'test.bands_lowest_to_highest_score') || [];
    var lowest = bands[0], highest = bands[bands.length - 1];
    all('[data-band]', main).forEach(function (n) {
      var b = n.getAttribute('data-band') === 'highest' ? highest : lowest;
      n.textContent = b ? LP.num(b.slow_pct) : LP.DASH;
    });

    fillBlindYears(B);

    var box = $('bands'), tpl = $('band-item');
    if (!box || !tpl) return;
    var top = bands.reduce(function (m, b) { return LP.isNum(b.slow_pct) ? Math.max(m, b.slow_pct) : m; }, 0);
    box.textContent = '';
    bands.forEach(function (b) {
      var li = tpl.content.firstElementChild.cloneNode(true);
      all('[data-k]', li).forEach(function (n) { n.textContent = LP.num(b[n.getAttribute('data-k')]); });
      var bar = li.querySelector('.band-bar');
      if (bar) bar.style.height = top > 0 && LP.isNum(b.slow_pct) ? (b.slow_pct / top * 100) + '%' : '0';
      var end = b === lowest ? 'lowest' : b === highest ? 'highest' : '';
      all('[data-end]', li).forEach(function (n) { n.hidden = n.getAttribute('data-end') !== end; });
      if (end) li.classList.add('is-' + end);
      box.appendChild(li);
    });
  }

  /* The two limits and the year-by-year table: shown together, and only when blindspot.json has
     both gaps (plain and allowing for disease) and at least one row of test.by_test_year. */
  function fillBlindYears(B) {
    var lim = $('blind-limits'), wrap = $('blind-years-box'), box = $('blind-years'), tpl = $('blind-year-row');
    if (!lim || !wrap || !box || !tpl) return;
    var years = LP.get(B, 'test.by_test_year');
    var list = Array.isArray(years) ? years.filter(function (y) { return y && y.year != null; }) : [];
    var ok = list.length > 0 &&
      LP.isNum(LP.get(B, 'test.top_band_vs_bottom_band_allowing_for_disease')) &&
      LP.isNum(LP.get(B, 'test.top_band_vs_bottom_band'));
    box.textContent = '';
    if (ok) {
      list.forEach(function (y) {
        var tr = tpl.content.firstElementChild.cloneNode(true);
        all('[data-k]', tr).forEach(function (n) {
          var v = y[n.getAttribute('data-k')];
          if (n.getAttribute('data-type') === 'raw') { n.textContent = v == null ? LP.DASH : String(v); return; }
          n.textContent = LP.isNum(v) ? LP.num(v) + (n.getAttribute('data-suffix') || '') : LP.DASH;
        });
        box.appendChild(tr);
      });
    }
    lim.hidden = !ok;
    wrap.hidden = !ok;
  }

  /* ---------- the longer it waited ---------- */

  /* Shown only when the data has every step its sentences use; the bars come from LP.stepBars. */
  function fillWaited() {
    var box = $('waited');
    if (!box) return;
    var need = [
      'deaths_by_delay.all.0.with_a_death_pct',
      'deaths_by_delay.all.3.with_a_death_pct',
      'deaths_by_delay.only_outbreaks_with_both_dates_printed.0.with_a_death_pct',
      'deaths_by_delay.only_outbreaks_with_both_dates_printed.3.with_a_death_pct',
      'deaths_by_delay.all_without_encephalitis.6.with_a_death_pct'
    ];
    var ok = need.every(function (p) { return LP.isNum(LP.get(S, p)); });
    box.hidden = !(ok && LP.stepBars($('waited-chart'), LP.get(S, 'deaths_by_delay.all')));
  }

  /* ---------- start ---------- */

  all('[data-default-state]', main).forEach(function (n) {
    if (n !== main) n.textContent = main.getAttribute('data-default-state');
  });

  LP.load('nowcast.json').then(function (N) {
    dark = {};
    (N.states || []).forEach(function (x) { if (x && x.state) dark[LP.norm(x.state)] = x.estimate; });
    if (st.row) fillDark(st.row);
  }).catch(function (e) { if (window.console) console.warn(e); });

  LP.load('summary.json').then(function (s) {
    S = s;
    rows = (s.by_district || []).filter(function (r) { return r && r.name && r.state; });
    fillReceipts();
    fillFindings();
    fillWaited();
    fillCountry();
    fromAddress();

    LP.load('blindspot.json').then(function (B) {
      blind = indexBlind(B);
      fillBlindTile();
      fillBlindSection(B);
    }).catch(function (e) {
      blind = { by: {}, rankOf: {}, total: null };
      fillBlindTile();
      all('[data-from="blindspot"] [data-n], [data-band]', main).forEach(function (n) { n.textContent = LP.DASH; });
      if (window.console) console.warn(e);
    });
  }).catch(function (e) {
    LP.failed();
    all('[data-d], [data-all], [data-b], [data-band], [data-calc]', main).forEach(function (n) { n.textContent = LP.DASH; });
    if (window.console) console.warn(e);
  });

})();
