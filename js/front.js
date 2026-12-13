/* Lag Phase: the front of the story page (index.html), the auditor's three instruments.
   Every number comes from site/data: nowcast.json (the Dark Count), press_check.json (press against
   record), reports.json (links to report pages) and summary.json (the districts for the look-up).
   The words are Main Chat's and live in index.html. A panel whose file does not load stays hidden. */
(function () {
  'use strict';
  var LP = window.LP;
  if (!LP) return;

  var DAY = 864e5;
  var MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

  function $(id) { return document.getElementById(id); }
  function all(sel, root) { return Array.prototype.slice.call((root || document).querySelectorAll(sel)); }
  function utc(s) {
    var m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(s || ''));
    return m ? Date.UTC(+m[1], +m[2] - 1, +m[3]) : NaN;
  }
  function show(v) { return LP.isNum(v) ? LP.num(v) : (v == null || v === '' ? LP.DASH : String(v)); }
  /* Fill every [attr] inside root from obj, by the path the attribute names. */
  function fill(root, attr, obj) {
    all('[' + attr + ']', root).forEach(function (n) { n.textContent = show(LP.get(obj, n.getAttribute(attr))); });
  }
  function safeUrl(u) { return /^https?:\/\//.test(String(u || '')) ? u : null; }

  /* ---------- a. the Dark Count ---------- */

  /* The estimate made on made_on, counted on by the day: every day after made_on, up to the reader's
     today, adds that day's week's expected_in_all / 7 (weeks_ahead). Days past the last week add nothing. */
  function darkToday(N, now) {
    var base = N.estimate, made = utc(N.made_on);
    if (!LP.isNum(base) || isNaN(made)) return null;
    var today = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
    var weeks = (N.weeks_ahead || []).map(function (w) { return { from: utc(w.week_start), v: w.expected_in_all }; });
    var add = 0;
    for (var d = made + DAY; d <= today; d += DAY) {
      for (var i = 0; i < weeks.length; i++) {
        if (d >= weeks[i].from && d < weeks[i].from + 7 * DAY) {
          if (LP.isNum(weeks[i].v)) add += weeks[i].v / 7;
          break;
        }
      }
    }
    return Math.round(base + add);
  }

  /* One column per week: the solid part is what the record holds, the outlined part on top of it
     is what is expected but not listed yet. All columns share one scale. */
  function strip(box, weeks) {
    var rows = (weeks || []).filter(function (w) { return w && (LP.isNum(w.in_the_record) || LP.isNum(w.expected_not_yet_listed)); });
    if (!box || !rows.length) return null;
    var val = function (v) { return LP.isNum(v) && v > 0 ? v : 0; };
    var top = Math.max.apply(null, rows.map(function (w) { return val(w.in_the_record) + val(w.expected_not_yet_listed); })) || 1;
    box.textContent = '';
    rows.forEach(function (w) {
      var col = document.createElement('span'), out = document.createElement('span'), inn = document.createElement('span');
      col.className = 'wk';
      out.className = 'wk-out';
      inn.className = 'wk-in';
      out.style.height = (val(w.expected_not_yet_listed) / top * 100) + '%';
      inn.style.height = (val(w.in_the_record) / top * 100) + '%';
      col.appendChild(out);
      col.appendChild(inn);
      box.appendChild(col);
    });
    return rows;
  }

  /* The big number climbs to its value once, the first time it is seen (not for readers who ask
     for less motion). Until then, and without motion, it shows the value itself. */
  function climbWhenSeen(el, to) {
    el.textContent = LP.num(to);
    if (LP.reducedMotion() || !('IntersectionObserver' in window) || !window.requestAnimationFrame) return;
    var io = new IntersectionObserver(function (entries) {
      if (!entries[entries.length - 1].isIntersecting) return;
      io.disconnect();
      var t0 = null, dur = 1200;
      function step(t) {
        if (t0 == null) t0 = t;
        var p = Math.min(1, (t - t0) / dur), e = 1 - Math.pow(1 - p, 3);
        el.textContent = LP.num(Math.round(to * e));
        if (p < 1) requestAnimationFrame(step);
      }
      requestAnimationFrame(step);
    }, { threshold: 0.6 });
    io.observe(el);
  }

  function fillDark(N) {
    var panel = $('dark');
    var n = panel ? darkToday(N, new Date()) : null;
    if (!LP.isNum(n)) return;
    fill(panel, 'data-k', N);
    $('dark-ends').textContent = LP.fmtDate(N.record_ends);
    $('dark-about').textContent = LP.num(n);
    var rows = strip($('dark-bars'), N.weeks);
    if (rows) {
      $('dark-from').textContent = LP.fmtDate(rows[0].week_start);
      $('dark-to').textContent = LP.fmtDate(rows[rows.length - 1].week_start);
    } else {
      panel.querySelector('.dark-strip').hidden = true;
    }
    panel.hidden = false;
    climbWhenSeen($('dark-num'), n);
  }

  /* ---------- b. press against record ---------- */

  function monthYear(s) {
    var m = /^(\d{4})-(\d{2})/.exec(String(s || ''));
    return m ? MONTHS[+m[2] - 1] + ' ' + m[1] : LP.DASH;
  }

  /* The lead case, side by side: what the press reported, and what the weekly record holds. */
  function fillLead(o, reports) {
    var box = $('press-lead');
    var rows = o.record_rows_related_kind_same_weeks || [];
    if (!box || !rows.length) return;
    var kinds = [];
    rows.forEach(function (r) { if (r.disease && kinds.indexOf(r.disease) === -1) kinds.push(r.disease); });
    var vals = {
      deaths_reported: o.deaths_reported,
      deaths_official: o.deaths_official,
      cases_reported: o.cases_reported,
      record_disease: kinds.join(' and '),
      cases_on_record: o.cases_on_record,
      record_deaths_any_kind: o.record_deaths_any_kind
    };
    fill(box, 'data-l', vals);
    $('lead-place').textContent = [o.district, o.state].filter(Boolean).join(', ');
    $('lead-when').textContent = monthYear(o.first_press_date || o.began);

    var press = $('lead-press-link'), url = safeUrl(o.peak_url || o.first_press_url);
    if (url) press.href = url; else press.remove();
    var rec = $('lead-record-link'), page = LP.sourceUrl(rows[0].source, rows[0].page, reports);
    if (page) rec.href = page; else rec.remove();
    box.hidden = false;
  }

  function fillMissing(list) {
    var box = $('press-missing'), tpl = $('press-item');
    if (!box || !tpl) return;
    box.textContent = '';
    list.forEach(function (o) {
      var li = tpl.content.firstElementChild.cloneNode(true);
      var vals = {
        district: o.district,
        state: o.state,
        disease: o.disease,
        year: String(o.began || '').slice(0, 4) || null,
        deaths: o.deaths_reported
      };
      all('[data-m]', li).forEach(function (n) {
        var k = n.getAttribute('data-m');
        if (k === 'link') {
          var url = safeUrl(o.peak_url || o.first_press_url);
          if (url) n.href = url; else n.remove();
        } else if (k === 'deaths-w') {
          n.textContent = o.deaths_reported === 1 ? 'death' : 'deaths';
        } else {
          n.textContent = show(vals[k]);
        }
      });
      box.appendChild(li);
    });
  }

  function fillPress(P, reports) {
    var panel = $('press');
    if (!panel || !LP.isNum(P.outbreaks_checked)) return;
    fill(panel.querySelector('.press-head'), 'data-k', P);
    var list = P.outbreaks || [];
    var lead = list.filter(function (o) { return LP.norm(o.district) === 'jajpur'; })[0];
    if (lead) fillLead(lead, reports);
    var missing = list.filter(function (o) { return o.verdict === 'not found'; });
    fillMissing(missing);
    panel.querySelector('.press-sub').hidden = !missing.length;
    panel.hidden = false;
  }

  /* ---------- c. look up a district ---------- */

  function fillLook(S) {
    var form = $('look-form'), q = $('look-q'), list = $('look-list'), said = $('look-said');
    var rows = ((S && S.by_district) || []).filter(function (r) { return r && r.name && r.state; });
    if (!form || !rows.length) return;
    var label = function (r) { return r.name + ', ' + r.state; };
    var frag = document.createDocumentFragment();
    rows.slice().sort(function (a, b) { return label(a).localeCompare(label(b), 'en', { sensitivity: 'base' }); })
      .forEach(function (r) {
        var o = document.createElement('option');
        o.value = label(r);
        frag.appendChild(o);
      });
    list.appendChild(frag);

    form.addEventListener('submit', function (e) {
      e.preventDefault();
      var text = q.value.trim();
      if (!text) { q.focus(); return; }
      var want = LP.norm(text);
      var hit = rows.filter(function (r) { return LP.norm(label(r)) === want; })[0] ||
        LP.findPlaces(rows, text.split(',')[0], 1)[0];
      if (!hit) {
        said.textContent = 'No district by that name on record. Try the first few letters.';
        return;
      }
      said.textContent = '';
      window.location.href = 'app.html' + LP.placeHash(hit.state, hit.name);
    });
    q.addEventListener('input', function () { said.textContent = ''; });
  }

  /* ---------- Two records (two_records.json): Main Chat's sentences, every number from the file ---------- */

  var SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  var ORDER = ['in both', 'under another name', 'not in the record', 'too recent to judge', 'after the record ends'];
  var KIND = { 'in both': 'both', 'under another name': 'both', 'not in the record': 'missing', 'too recent to judge': 'open', 'after the record ends': 'after' };

  function longDate(s) {
    var m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(s || ''));
    return m ? (+m[3]) + ' ' + MONTHS[+m[2] - 1] + ' ' + m[1] : LP.DASH;
  }
  function el(tag, cls, text) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  }

  /* The year in two lanes: the government's bars on top (hatched where there is no report yet),
     the press marks below, one per outbreak, coloured by what the government record holds.
     Each week carries its place (--i) so the chart can draw from January to December. */
  function twoYear(t) {
    var gov = $('two-gov'), press = $('two-press'), months = $('two-months');
    var weeks = t.weeks || [];
    if (!gov || !weeks.length) return -1;
    var top = Math.max.apply(null, weeks.map(function (w) { return w.government_record || 0; })) || 1;
    var monthOf = function (w) { var m = /^\d{4}-(\d{2})/.exec((w && w.week_start) || ''); return m ? +m[1] : -1; };
    var last = -1, stop = -1;
    // a lone first week from the month before (late December) gets no label, so it cannot crowd January's
    if (weeks.length > 1 && monthOf(weeks[0]) !== monthOf(weeks[1])) last = monthOf(weeks[0]);
    weeks.forEach(function (w, i) {
      var g = el('span');
      g.style.setProperty('--i', i);
      if (w.government_record == null) {
        g.className = 'off';
        if (stop < 0) stop = i;
      } else {
        var bar = el('i');
        bar.style.height = (100 * w.government_record / top) + '%';
        g.appendChild(bar);
      }
      gov.appendChild(g);
      var p = el('span'), j = 0;
      p.style.setProperty('--i', i);
      ORDER.forEach(function (v) {
        for (var k = 0; k < ((w.press || {})[v] || 0); k++) {
          var b = el('b', KIND[v]);
          b.style.setProperty('--j', j++);
          p.appendChild(b);
        }
      });
      press.appendChild(p);
      var tick = el('span');
      if (monthOf(w) !== last) { last = monthOf(w); if (last > 0) tick.textContent = SHORT[last - 1]; }
      months.appendChild(tick);
    });
    return stop < 0 ? -1 : stop / weeks.length;
  }

  /* Draw the year once, when it comes into view: about four seconds, January to December. */
  function drawWhenSeen(chart) {
    if (!chart || LP.reducedMotion() || !('IntersectionObserver' in window)) return;
    document.documentElement.classList.add('lp-trm');
    var io = new IntersectionObserver(function (entries) {
      if (!entries[entries.length - 1].isIntersecting) return;
      io.disconnect();
      requestAnimationFrame(function () { requestAnimationFrame(function () { chart.classList.add('is-drawn'); }); });
    }, { threshold: 0.35 });
    io.observe(chart);
  }

  function monthYear2(s) {
    var m = /^(\d{4})-(\d{2})/.exec(String(s || ''));
    return m ? MONTHS[+m[2] - 1] + ' ' + m[1] : LP.DASH;
  }

  function fillTwo(t) {
    var box = $('two');
    if (!box || !LP.isNum(t.press_record_outbreaks)) return;
    var n = LP.num, set = function (id, text) { var e = $(id); if (e) e.textContent = text; };
    var langs = Object.keys(t.source_languages || {}).filter(function (l) { return l !== 'not stated'; });

    // 1. the title's one line
    set('two-sub', 'AI models read the news of ' + t.year + ' in ' + langs.length + ' languages and found ' +
      n(t.press_record_outbreaks) + ' outbreaks. Code held each one against the government\'s weekly record.');

    // 2. the year
    var at = twoYear(t), stop = $('tr-stop');
    if (stop && at >= 0) {
      stop.style.setProperty('--at', at);
      stop.style.setProperty('--i', Math.round(at * (t.weeks || []).length));
      set('tr-stop-line', 'The government\'s public record ends on ' + longDate(t.record_ends) + '.');
      stop.hidden = false;
    }
    drawWhenSeen($('tr-chart'));

    // 3. one case: Indore
    var o = (t.outbreaks || []).filter(function (x) {
      return (x.record_rows || []).some(function (r) { return r.uid === 'MP/IND/2026/01/16'; });
    })[0];
    if (o) {
      var r0 = o.record_rows[0];
      set('case-head', o.district + ', ' + o.state + '. ' + monthYear2(o.first_press_date) + '.');
      set('case-news', n(o.deaths_reported));
      set('case-official', n(o.deaths_official));
      set('case-record', n(o.record_deaths));
      set('case-small', 'The record lists it as ' + (o.record_calls_it || []).join(', ') + ': ' + n(o.record_cases) +
        ' cases, case file ' + r0.uid + '. The weekly report that holds it was made on ' + longDate(o.report_made_on) +
        ', ' + n(o.press_ahead_of_the_report_days) + ' days after the news.');
      var a = $('case-news-link'), g = $('case-gov-link');
      if (safeUrl(o.first_press_url)) a.href = o.first_press_url; else a.remove();
      if (safeUrl(r0.url)) g.href = r0.url; else g.remove();
      // the two real pieces of paper: the news report's headline, and the row as the government printed it
      var again = o.sources_read_again || {}, pic = again.record_row_picture, clip = $('case-clip'), doc = $('case-doc');
      if (clip && again.first_report_headline) {
        var when = new Date(o.first_press_date + 'T00:00:00Z');
        set('case-mast', again.first_report_paper);
        set('case-dateline-place', o.district);
        set('case-dateline-day', ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'][when.getUTCDay()] + ', ' + longDate(o.first_press_date));
        set('case-headline', again.first_report_headline);
        if (safeUrl(o.first_press_url)) clip.href = o.first_press_url;
        clip.hidden = false;
      }
      if (doc && pic) {
        var img = $('case-doc-img');
        img.src = pic.file;
        img.alt = 'The row for ' + o.district + ' in the government weekly outbreak report: ' + n(o.record_cases) + ' cases, ' + n(o.record_deaths) + ' deaths.';
        doc.style.setProperty('--zx', pic.deaths_at[0]);
        doc.style.setProperty('--zy', pic.deaths_at[1]);
        set('case-slip', 'IDSP weekly outbreak report · week ' + r0.week + ', ' + r0.year + ' · page ' + r0.page);
        set('case-doc-cap', 'The row as the government printed it: ' + o.district + ', ' + (o.record_calls_it || []).join(', ') + ', ' + n(o.record_cases) + ' cases, ' + n(o.record_deaths) + ' deaths.');
        if (safeUrl(r0.url)) doc.href = r0.url;
        doc.hidden = false;
      }
      $('tr-case').hidden = false;
    }

    // 4. one number
    var f = t.who_had_it_first || {};
    set('ahead-n', n(f.press_ahead_of_the_report_days_median) + ' days');
    set('ahead-small', 'The districts usually told the programme as early as the press did: before the news in ' +
      n(f.reported_to_the_programme_before_the_press) + ', the same day in ' + n(f.same_day) + ', after it in ' +
      n(f.press_before_the_reporting_date) + '. What comes late is the public record.');

    // 5. deaths
    var d = t.deaths || {};
    set('d-press', n(d.press));
    set('d-record', n(d.record));
    set('d-small', 'In ' + n(d.outbreaks_with_press_deaths) + ' outbreaks that are in both records. ' +
      n(d.press_counting_only_what_officials_confirmed) + ' counting only what officials confirmed. ' +
      'The record prints deaths as known in the week an outbreak was listed and is not updated afterwards; a press count can be wrong.');

    // 6. after the record ends
    set('after-n', n(t.after_the_record_ends));
    set('after-line', 'outbreaks in the news since the government\'s public record stopped on ' + longDate(t.record_ends) + '. ' +
      n(t.cases_reported_after_the_record_ends) + ' people reported ill.');
    // the wall: the real headline of each of those reports, in two rows that drift past
    var wall = $('after-wall'), LANG = { Hindi: 'hi', Odia: 'or', Marathi: 'mr', Malayalam: 'ml', Gujarati: 'gu', Telugu: 'te', Assamese: 'as', Kannada: 'kn', Tamil: 'ta', English: 'en' };
    var MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    var late = (t.outbreaks || []).filter(function (x) {
      return x.verdict === 'after the record ends' && x.first_press_headline && safeUrl(x.first_press_url);
    }).sort(function (a, b) { return a.first_press_date < b.first_press_date ? -1 : 1; });
    if (wall && late.length) {
      [0, 1].forEach(function (half) {
        var row = el('div', 'wall-row'), track = el('div', 'wall-track');
        var mine = late.filter(function (_, i) { return i % 2 === half; });
        [0, 1].forEach(function (copy) {            // each row twice over, so the drift loops without a seam
          mine.forEach(function (x) {
            var a = el('a', 'wall-clip'), d = new Date(x.first_press_date + 'T00:00:00Z');
            a.href = x.first_press_url; a.target = '_blank'; a.rel = 'noopener';
            if (copy) { a.setAttribute('aria-hidden', 'true'); a.tabIndex = -1; }
            var head = el('span', 'wall-head', x.first_press_headline);
            if (LANG[x.source_language]) head.lang = LANG[x.source_language];
            a.append(el('span', 'wall-paper', x.first_press_paper + ' · ' + d.getUTCDate() + ' ' + MON[d.getUTCMonth()]), head);
            track.append(a);
          });
        });
        track.style.setProperty('--n', mine.length);
        row.append(track); wall.append(row);
      });
      wall.hidden = false;
    }

    // 7. what could be compared
    set('two-held', 'Of ' + n(t.could_be_judged) + ' press outbreaks from weeks the government record already covers, ' +
      n(t.in_the_record) + ' are in it and ' + n(t.not_in_the_record) + ' are not.');
    set('n-both', n(t.in_both));
    set('n-other', n(t.under_another_name));
    set('n-missing', n(t.not_in_the_record));
    set('n-after', n(t.after_the_record_ends));
    set('two-limits', t.limits || '');
    box.removeAttribute('data-loading');
  }

  /* ---------- start ---------- */

  LP.load('two_records.json').then(fillTwo).catch(function (e) { if (window.console) console.warn(e); });
  LP.load('nowcast.json').then(fillDark).catch(function (e) { if (window.console) console.warn(e); });
  Promise.all([
    LP.load('press_check.json'),
    LP.load('reports.json').catch(function () { return {}; })
  ]).then(function (res) { fillPress(res[0], res[1]); })
    .catch(function (e) { if (window.console) console.warn(e); });
  /* Behind the LAG PHASE title: one tile for every weekly report read, the archive the story opens. */
  function fillTitleWall(S) {
    var wall = $('title-wall'), n = S && S.reports_read;
    if (!wall || !LP.isNum(n)) return;
    var frag = document.createDocumentFragment();
    for (var i = 0; i < n; i++) frag.appendChild(document.createElement('i'));
    wall.appendChild(frag);
  }
  LP.load('summary.json').then(fillTitleWall).catch(function () {});

  /* What to fix: three numbers from fix_list.json. */
  function fillFix(F) {
    var c = (F && F.counts) || {}, box = $('tr-fix');
    if (!box || !LP.isNum(c.add)) return;
    $('fix-add').textContent = LP.num(c.add);
    $('fix-deaths').textContent = LP.num(c.deaths);
    $('fix-since').textContent = LP.num(c.since);
    box.hidden = false;
  }
  LP.load('fix_list.json').then(fillFix).catch(function () {});

  /* "Where they start": three framed photographs, one for each way the news outbreaks of 2026 began.
     Every number is added up here from two_records.json (by_kind); the words are Main Chat's.
     The photographs show the kind of place, never an outbreak (the line under the row says so). */
  var STARTS = [
    { photo: 'midday-meal-being-cooked-2014', kinds: ['food_poisoning'], title: 'A shared meal',
      line: 'Food poisoning: a school lunch, a hostel mess, a wedding feast.' },
    { photo: 'rajasthan-village-hand-pump', kinds: ['cholera_diarrhoea', 'hepatitis'], title: 'Drinking water',
      line: 'Cholera, diarrhoea and jaundice: illnesses that travel in drinking water.' },
    { photo: 'howrah-mosquito-fogging-2016', kinds: ['dengue', 'malaria'], title: 'Standing water',
      line: 'Dengue and malaria: the mosquitoes that carry them breed in it.' }
  ];
  // where to centre a crop inside the frame (the fogging photograph is tall: keep the man with the
  // machine and the two men walking)
  var FOCUS = { 'howrah-mosquito-fogging-2016': '50% 24%' };
  /* Under every photograph: its title, then who made it and under what licence (the licence asks for it). */
  function credit(ph) {
    return ph.era === 'archive' ? ph.title + ' Wellcome Collection, public domain.'
      : ph.title + ' Photograph by ' + ph.author + ', ' + ph.licence + ', ' + (ph.source || 'Wikimedia Commons') + '.';
  }
  function fillStarts(res) {
    var P = res[0], T = res[1];
    var box = $('frames'), photos = (P && P.photos) || [], kinds = (T && T.by_kind) || [];
    if (!box) return;
    var total = 0, n = 0;
    STARTS.forEach(function (c) {
      var ph = photos.filter(function (x) { return String(x.file).indexOf(c.photo) !== -1; })[0];
      var rows = c.kinds.map(function (k) { return kinds.filter(function (r) { return r.kind === k; })[0]; });
      if (!ph || rows.some(function (r) { return !r || !LP.isNum(r.outbreaks); })) return;
      var sum = function (f) {
        return rows.every(function (r) { return LP.isNum(r[f]); })
          ? rows.reduce(function (a, r) { return a + r[f]; }, 0) : null;
      };
      var outbreaks = sum('outbreaks'), ill = sum('people_reported_ill'), gap = sum('not_in_the_record');
      total += outbreaks;

      var fig = el('figure', 'frame start'), img = el('img'), body = el('div', 'start-body');
      fig.style.setProperty('--i', n++);
      img.src = ph.file;
      img.alt = ph.title;
      img.loading = 'lazy';
      img.decoding = 'async';
      if (FOCUS[c.photo]) img.style.objectPosition = FOCUS[c.photo];
      if (LP.isNum(ph.original_width) && LP.isNum(ph.original_height)) { img.width = ph.original_width; img.height = ph.original_height; }
      var link = el('a');
      if (safeUrl(ph.page)) { link.href = ph.page; link.target = '_blank'; link.rel = 'noopener'; }
      link.appendChild(img);

      var big = el('p', 'start-n');
      big.appendChild(el('span', 'tr-huge', LP.num(outbreaks)));
      big.appendChild(el('span', 'start-unit', outbreaks === 1 ? 'outbreak' : 'outbreaks'));
      body.appendChild(big);
      body.appendChild(el('h3', 'start-title', c.title));
      body.appendChild(el('p', 'start-line', c.line));
      if (ill != null) {
        var meta = el('p', 'start-ill', LP.num(ill) + ' people reported ill');
        if (gap > 0) meta.appendChild(el('span', 'start-gap', ' · ' + LP.num(gap) + ' not in the government’s public weekly record'));
        body.appendChild(meta);
      }

      fig.appendChild(link);
      fig.appendChild(body);
      fig.appendChild(el('figcaption', null, credit(ph)));
      box.appendChild(fig);
    });
    if (!n) return;
    var part = $('starts-part'), all = $('starts-all'), sentence = $('starts-share');
    if (n === STARTS.length && LP.isNum(T.press_record_outbreaks)) {
      part.textContent = LP.num(total);
      all.textContent = LP.num(T.press_record_outbreaks);
    } else if (sentence) sentence.hidden = true;
    $('tr-photos').hidden = false;
  }
  Promise.all([LP.load('photos.json'), LP.load('two_records.json')]).then(fillStarts)
    .catch(function (e) { if (window.console) console.warn(e); });

  LP.load('summary.json').then(fillLook).catch(function (e) { if (window.console) console.warn(e); });
})();
