/* Lag Phase: the league table and case files (table.html).
   Headers and labels live in table.html; this file fills rows from site/data/.
   Link to a tab or a place with a hash: #states, #districts, #diseases,
   #states/Kerala, #diseases/Dengue, #districts/Karnataka/Tumkur. */
(function () {
  'use strict';
  var LP = window.LP;
  if (!LP) return;

  var KEYS = { states: 'by_state', districts: 'by_district', diseases: 'by_disease' };
  var RANK_MIN = { states: 'state_rank_min', districts: 'district_rank_min' };   // keys in summary.json
  var LIMIT = 200;

  function $(id) { return document.getElementById(id); }
  function el(tag, cls, text) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  }
  function dec(s) { try { return decodeURIComponent(s); } catch (e) { return s; } }

  var wrap = $('league-wrap'), table = $('league-table'), tbody = table.tBodies[0];
  var heads = Array.prototype.slice.call(table.tHead.rows[0].cells);
  var tabs = Array.prototype.slice.call(document.querySelectorAll('[data-tab-btn]'));
  var q = $('q'), files = $('files'), filesTable = $('files-table');
  var narrow = window.matchMedia ? window.matchMedia('(max-width: 1099px)') : { matches: true };

  var st = { tab: 'states', key: 'over_7_days_at_least_pct', dir: -1, query: '', open: null, all: false };
  var S = null, view = [];

  /* ---------- the league table ---------- */

  function rowName(r) { return st.tab === 'diseases' ? LP.diseaseName(r.name) : String(r.name); }

  function fillCell(td, th, r) {
    var key = th.getAttribute('data-key'), type = th.getAttribute('data-type'), v = r[key];
    if (type === 'name') {
      td.className = 'name';
      td.appendChild(el('button', 'open', rowName(r))).type = 'button';
      return;
    }
    if (type === 'text') { td.textContent = v || LP.DASH; return; }
    td.className = 'num';
    if (!LP.isNum(v)) { td.textContent = LP.DASH; return; }
    if (key.indexOf('at_least') !== -1) td.appendChild(el('span', 'al', 'at least'));
    if (type === 'pct') td.appendChild(document.createTextNode(LP.num(v) + '%'));
    else if (type === 'days') {
      td.appendChild(document.createTextNode(LP.num(v)));
      td.appendChild(el('span', 'unit', v === 1 ? 'day' : 'days'));
    } else td.appendChild(document.createTextNode(LP.num(v)));
  }

  /* The fewest outbreaks a row needs to be ranked on a tab, or null when the data sets no such number. */
  function rankMin(tab) {
    var v = S && RANK_MIN[tab] ? S[RANK_MIN[tab]] : null;
    return LP.isNum(v) ? v : null;
  }

  /* The rows a tab ranks. States with fewer outbreaks than summary.state_rank_min, and districts with
     fewer than summary.district_rank_min, are left out of the ranking (one outbreak can make a 100%
     share); they still open from a link, and any district opens in the tool. */
  function tabRows(tab) {
    var list = S ? (S[KEYS[tab]] || []) : [];
    var min = rankMin(tab);
    if (min != null) list = list.filter(function (r) { return r.outbreaks >= min; });
    return list;
  }

  function render() {
    var list = tabRows(st.tab);
    var note = $('rank-note');
    if (note) {
      var min = rankMin(st.tab);
      note.hidden = min == null;
      Array.prototype.forEach.call(note.querySelectorAll('[data-rank-for]'), function (n) {
        n.hidden = min == null || n.getAttribute('data-rank-for') !== st.tab;
        if (!n.hidden) Array.prototype.forEach.call(n.querySelectorAll('[data-rank-min]'), function (m) { m.textContent = LP.num(min); });
      });
    }
    var qq = st.query.trim().toLowerCase();
    var shown = !qq ? list : list.filter(function (r) {
      return (rowName(r) + ' ' + (r.state || '')).toLowerCase().indexOf(qq) !== -1;
    });
    view = LP.sortRows(shown, st.key, st.dir);

    heads.forEach(function (th) {
      if (th.getAttribute('data-key') === st.key) th.setAttribute('aria-sort', st.dir < 0 ? 'descending' : 'ascending');
      else th.removeAttribute('aria-sort');
    });

    var cols = heads.filter(function (th) {
      var only = th.getAttribute('data-tabs');
      return !only || only === st.tab;
    });
    var frag = document.createDocumentFragment();
    view.forEach(function (r, i) {
      var tr = document.createElement('tr');
      tr.setAttribute('data-i', i);
      if (r === st.open) tr.className = 'is-open';
      cols.forEach(function (th) {
        var td = document.createElement('td');
        fillCell(td, th, r);
        tr.appendChild(td);
      });
      frag.appendChild(tr);
    });
    tbody.textContent = '';
    tbody.appendChild(frag);
    $('shown-n').textContent = LP.num(view.length);
    $('shown-total').textContent = LP.num(list.length);
  }

  function setTab(tab, keepOpen) {
    st.tab = tab;
    wrap.setAttribute('data-tab', tab);
    filesTable.setAttribute('data-mode', tab);
    tabs.forEach(function (b) {
      var on = b.getAttribute('data-tab-btn') === tab;
      b.setAttribute('aria-selected', on ? 'true' : 'false');
      b.tabIndex = on ? 0 : -1;
      if (on) $('league').setAttribute('aria-labelledby', b.id);
    });
    if (!keepOpen) closeFiles(true);
    render();
  }

  /* ---------- case files ---------- */

  function caseRow(O, p, reports) {
    var o = LP.point(O, p), tr = document.createElement('tr');
    var late = o.late === 1;

    var ref = document.createElement('td');
    ref.appendChild(el('span', late ? 'dot late' : 'dot'));
    var url = LP.refUrl(o.ref, reports);
    if (url) {
      var a = el('a', null, o.ref);
      a.href = url; a.target = '_blank'; a.rel = 'noopener';
      ref.appendChild(a);
    } else ref.appendChild(document.createTextNode(o.ref || LP.DASH));
    tr.appendChild(ref);

    var place = st.tab === 'diseases' ? [o.district, o.stateName].filter(Boolean).join(', ') : (o.district || LP.DASH);
    tr.appendChild(el('td', 'c-place', place || LP.DASH));
    tr.appendChild(el('td', 'c-disease', o.diseaseName));
    tr.appendChild(el('td', null, LP.fmtDate(o.startDate)));
    tr.appendChild(el('td', 'num', LP.days(o.delay, late)));
    tr.appendChild(el('td', 'num', LP.num(o.cases)));
    tr.appendChild(el('td', 'num', LP.num(o.deaths)));
    return tr;
  }

  function fillFiles() {
    var r = st.open;
    if (!r) return;
    var body = filesTable.tBodies[0];
    $('files-wait').hidden = false;
    Promise.all([LP.load('outbreaks.json'), LP.load('reports.json').catch(function () { return {}; })]).then(function (res) {
      if (st.open !== r) return;
      var O = res[0], reports = res[1];
      var pts = LP.casesFor(O, st.tab, r);
      var n = st.all ? pts.length : Math.min(LIMIT, pts.length);
      var frag = document.createDocumentFragment();
      for (var i = 0; i < n; i++) frag.appendChild(caseRow(O, pts[i], reports));
      body.textContent = '';
      body.appendChild(frag);
      $('files-n').textContent = LP.num(pts.length);
      $('files-total').textContent = '(' + LP.num(pts.length) + ')';
      $('files-all').hidden = n >= pts.length;
      $('files-wait').hidden = true;
    }).catch(function (e) {
      $('files-wait').textContent = LP.DASH;
      if (window.console) console.warn(e);
    });
  }

  function openFiles(r, scroll) {
    if (!r) return;
    st.open = r;
    st.all = false;
    $('files-title').textContent = st.tab === 'districts' ? r.name + ', ' + r.state : rowName(r);
    $('files-n').textContent = '…';
    filesTable.tBodies[0].textContent = '';
    files.hidden = false;
    wrap.classList.add('has-files');
    Array.prototype.forEach.call(tbody.rows, function (tr) {
      tr.classList.toggle('is-open', view[tr.getAttribute('data-i')] === r);
    });
    writeHash();
    fillFiles();
    if (scroll && narrow.matches) files.scrollIntoView({ block: 'start', behavior: LP.reducedMotion() ? 'auto' : 'smooth' });
  }

  function closeFiles(quiet) {
    st.open = null;
    files.hidden = true;
    wrap.classList.remove('has-files');
    Array.prototype.forEach.call(tbody.querySelectorAll('tr.is-open'), function (tr) { tr.classList.remove('is-open'); });
    if (!quiet) writeHash();
  }

  /* ---------- the address bar ---------- */

  function writeHash() {
    var h = '#' + st.tab;
    if (st.open) {
      h += st.tab === 'districts'
        ? '/' + encodeURIComponent(st.open.state) + '/' + encodeURIComponent(st.open.name)
        : '/' + encodeURIComponent(rowName(st.open));
    }
    if (location.hash !== h) history.replaceState(null, '', h);
  }

  function readHash() {
    var parts = location.hash.replace(/^#/, '').split('/').map(dec);
    var tab = KEYS[parts[0]] ? parts[0] : null;
    if (!tab) return;
    var want = null;
    if (tab === 'districts' && parts.length >= 3) want = { state: parts[1], name: parts[2] };
    else if (tab !== 'districts' && parts.length >= 2) want = { name: parts[1] };
    if (tab !== st.tab) setTab(tab, false);
    if (!want) { closeFiles(true); return; }
    var hit = (S[KEYS[tab]] || []).filter(function (r) {
      return rowName(r) === want.name && (!want.state || r.state === want.state);
    })[0];
    if (!hit) return;
    openFiles(hit, false);
    var i = view.indexOf(hit);
    if (i !== -1 && tbody.rows[i]) tbody.rows[i].scrollIntoView({ block: 'nearest' });
  }

  /* ---------- wiring ---------- */

  heads.forEach(function (th) {
    var b = th.querySelector('button');
    if (!b) return;
    b.addEventListener('click', function () {
      var key = th.getAttribute('data-key'), type = th.getAttribute('data-type');
      if (st.key === key) st.dir = -st.dir;
      else { st.key = key; st.dir = (type === 'name' || type === 'text') ? 1 : -1; }
      render();
    });
  });

  tabs.forEach(function (b, i) {
    b.addEventListener('click', function () {
      q.value = ''; st.query = '';
      setTab(b.getAttribute('data-tab-btn'), false);
      writeHash();
    });
    b.addEventListener('keydown', function (e) {
      var step = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
      if (!step) return;
      e.preventDefault();
      var next = tabs[(i + step + tabs.length) % tabs.length];
      next.focus();
      next.click();
    });
  });

  q.addEventListener('input', function () { st.query = q.value; render(); });

  tbody.addEventListener('click', function (e) {
    var tr = e.target.closest('tr');
    if (tr) openFiles(view[tr.getAttribute('data-i')], true);
  });

  $('files-close').addEventListener('click', function () { closeFiles(false); });
  $('files-all').addEventListener('click', function () { st.all = true; fillFiles(); });
  window.addEventListener('hashchange', function () { if (S) readHash(); });

  LP.load('summary.json').then(function (s) {
    S = s;
    setTab(st.tab, false);
    readHash();
  }).catch(function (e) {
    LP.failed();
    if (window.console) console.warn(e);
  });
})();
