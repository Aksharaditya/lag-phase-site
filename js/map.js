/*
  Lag Phase: the map where every outbreak stays dark until somebody reports it.

  Plain script: no modules, no libraries, no build step. Usage:

    var map = mountMap(document.getElementById('map'), { autoplay: true });
    map.play(); map.pause(); map.toggle();
    map.seek('2013-03-14');            // or a day number counted from day_zero
    map.setSpeed(90);                  // days per second
    map.setFilter({ disease: 'Cholera', state: 'Odisha' });   // null or 'all' clears one
    map.focus('Odisha|Ganjam');        // or a place index; null shows all of India again
    map.setBlindspot(true);            // shade districts by blind-spot score
    map.destroy();

  Options:
    dataUrl, outlineUrl, reportsUrl, blindspotUrl   where the JSON files are
    autoplay (false), speed (30 days per second), start (YYYY-MM-DD), loop (false)
    controls (true)   false hides every control, for a clean recording
    hud (true)        the date and the counters
    legend (true)
    compact (false)   shorthand for a small embed: no controls, no legend, small counters
    focus             a place index or 'State|Name': open centred on one district
    focusZoom (2.5)   how far to zoom in on a focused district
    blindspot (false) start with blind-spot shading on
    globalKeys (false) space toggles play anywhere on the page
    look              overrides for the LOOK numbers below

  Every count, date range, disease, state and district comes from the data at
  load time. The pure logic (dates, projection, window search, dark counts,
  place lookup) touches no page and is exported for Node checks.
*/
(function () {
  'use strict';

  var TAU = Math.PI * 2;
  var DEG = Math.PI / 180;
  var MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

  // How the marks look and move. Times are in days on the map clock, with a
  // floor in real seconds so the red is still visible at fast speeds.
  var LOOK = {
    darkLow: 0.88,         // the unreported mark: pale, steady (set darkLow below darkHigh to make it breathe)
    darkHigh: 0.88,
    pulseSeconds: 2.8,
    ringAlpha: 0.22,        // the faint ring that widens while an outbreak waits,
    ringStartDays: 3,      //   from this many days on,
    ringGrowth: 0.9,       //   radius growing with the square root of days waited,
    ringMax: 6,            //   up to this many mark-widths; stronger after 2 and 6 weeks
    flashDays: 1,          // the report moment...
    flashSeconds: 0.6,     // ...lasts at least this long in real time:
    snap: 0.25,            //   this share pulls the waiting ring and its haze into the mark,
    bloom: 0,              //   optional red glow, this many mark-widths across (off: no decoration)
    bloomAlpha: 0.75,
    shock: 7,              //   and a thin shockwave runs out this many mark-widths
    shockAlpha: 0.5,
    fadeDays: 28,          // then it settles to dull red and fades over about four weeks...
    fadeSeconds: 0.9,      // ...or at least this long in real time
    litAlpha: 0.9,
    aura: 0,               // optional red haze round reported outbreaks, strongest at the report
    auraSize: 9,           //   this many mark-widths across
    ash: 0,                // optional grey haze round outbreaks still waiting, spreading as they wait
    ashSize: 2.8,          //   this many times the waiting ring
    camZoom: 0,            // optional: while playing, the whole map pushes in this much and back out...
    camSeconds: 32         // ...once every this many seconds
  };

  var AURA_SCALE = 3;          // the haze is drawn at a third of the size and stretched, which softens it

  var SPEEDS = [7, 30, 90, 365];
  var CAPS = [1, 2, 3, 7, 14, 30, Infinity];
  var GAME_SPEED = 8;          // days per second while playing "Beat the record": one year in about 45 seconds
  var GAME_DAYS = 365;   // "what if every report took at most N days"; the last is the real record
  var DEFAULT_SPREAD = 0.15;   // degrees, for state-centre points when the state outline is unknown
  var FADE_STEPS = 12;         // fading marks are drawn in this many opacity steps, one path each
  var RING_STEPS = 6;
  var RING_AGES = [14, 42];    // days: the waiting ring gets stronger past each
  var RING_WEIGHT = [0.6, 1, 1.6];

  var FALLBACK = {
    bg: '#0a0808', ink: '#a8a29e', dim: '#6b6460', red: '#8f1d1d', redHot: '#c1272d', line: '#241c1c',
    lift: '#120d0d', white: '#ece6dc'
  };

  // ------------------------------------------------------------------ dates

  // Days since 1970-01-01 for a calendar date (H. Hinnant's algorithm).
  function daysFromCivil(y, m, d) {
    y -= m <= 2 ? 1 : 0;
    var era = Math.floor(y / 400);
    var yoe = y - era * 400;
    var doy = Math.floor((153 * (m + (m > 2 ? -3 : 9)) + 2) / 5) + d - 1;
    var doe = yoe * 365 + Math.floor(yoe / 4) - Math.floor(yoe / 100) + doy;
    return era * 146097 + doe - 719468;
  }

  // Writes [year, month 1-12, day] for days since 1970-01-01 into out.
  function civilFromDays(z, out) {
    z += 719468;
    var era = Math.floor(z / 146097);
    var doe = z - era * 146097;
    var yoe = Math.floor((doe - Math.floor(doe / 1460) + Math.floor(doe / 36524) - Math.floor(doe / 146096)) / 365);
    var doy = doe - (365 * yoe + Math.floor(yoe / 4) - Math.floor(yoe / 100));
    var mp = Math.floor((5 * doy + 2) / 153);
    var m = mp + (mp < 10 ? 3 : -9);
    out[0] = yoe + era * 400 + (m <= 2 ? 1 : 0);
    out[1] = m;
    out[2] = doy - Math.floor((153 * mp + 2) / 5) + 1;
    return out;
  }

  // 'YYYY-MM-DD' -> days since 1970-01-01, or NaN.
  function parseISO(s) {
    var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(s == null ? '' : s).trim());
    if (!m) return NaN;
    var y = +m[1], mo = +m[2], d = +m[3];
    if (mo < 1 || mo > 12 || d < 1 || d > 31) return NaN;
    return daysFromCivil(y, mo, d);
  }

  var ymd = [0, 0, 0];

  // Day number (days since day_zero) -> '14 MAR 2013'.
  function formatDay(day, zero) {
    civilFromDays(zero + day, ymd);
    return (ymd[2] < 10 ? '0' : '') + ymd[2] + ' ' + MONTHS[ymd[1] - 1] + ' ' + ymd[0];
  }

  // Day number -> 'YYYY-MM-DD'.
  function isoDay(day, zero) {
    civilFromDays(zero + day, ymd);
    return ymd[0] + '-' + (ymd[1] < 10 ? '0' : '') + ymd[1] + '-' + (ymd[2] < 10 ? '0' : '') + ymd[2];
  }

  // --------------------------------------------------------------- searching

  // First index with arr[i] >= v.
  function lowerBound(arr, n, v) {
    var lo = 0, hi = n;
    while (lo < hi) { var mid = (lo + hi) >>> 1; if (arr[mid] < v) lo = mid + 1; else hi = mid; }
    return lo;
  }

  // First index with arr[i] > v.
  function upperBound(arr, n, v) {
    var lo = 0, hi = n;
    while (lo < hi) { var mid = (lo + hi) >>> 1; if (arr[mid] <= v) lo = mid + 1; else hi = mid; }
    return lo;
  }

  // ------------------------------------------------------------------ hashing

  function hash32(str) {
    var h = 2166136261;
    for (var i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 16777619); }
    return h >>> 0;
  }

  function mix32(h) {
    h ^= h >>> 16; h = Math.imul(h, 0x7feb352d);
    h ^= h >>> 15; h = Math.imul(h, 0x846ca68b);
    h ^= h >>> 16;
    return h >>> 0;
  }

  // Moves a state-centre point to a spot inside a disc of radius R degrees.
  // The spot depends only on the key, so it is the same every time.
  function spreadPoint(lat, lon, R, key, out) {
    var h = hash32(key);
    var u1 = mix32(h) / 4294967296;
    var u2 = mix32(h ^ 0x9e3779b9) / 4294967296;
    var r = R * Math.sqrt(u2), a = TAU * u1;
    out[0] = lat + r * Math.sin(a);
    out[1] = lon + r * Math.cos(a) / Math.max(0.2, Math.cos(lat * DEG));
    return out;
  }

  // --------------------------------------------------------------- geography

  function eachRing(geom, fn) {
    if (!geom) return;
    var polys = geom.type === 'Polygon' ? [geom.coordinates] : geom.type === 'MultiPolygon' ? geom.coordinates : [];
    for (var p = 0; p < polys.length; p++) for (var r = 0; r < polys[p].length; r++) fn(polys[p][r]);
  }

  function boundsOf(features) {
    var b = { minLon: Infinity, maxLon: -Infinity, minLat: Infinity, maxLat: -Infinity };
    for (var f = 0; f < features.length; f++) {
      eachRing(features[f].geometry, function (ring) {
        for (var i = 0; i < ring.length; i++) {
          var lon = ring[i][0], lat = ring[i][1];
          if (lon < b.minLon) b.minLon = lon; if (lon > b.maxLon) b.maxLon = lon;
          if (lat < b.minLat) b.minLat = lat; if (lat > b.maxLat) b.maxLat = lat;
        }
      });
    }
    return b;
  }

  // Spread radius (degrees) for each state, from the size of its outline.
  function stateRadii(geo, states) {
    var out = [];
    var feats = (geo && geo.features) || [];
    for (var f = 0; f < feats.length; f++) {
      var name = feats[f].properties && feats[f].properties.name;
      var i = states.indexOf(name);
      if (i < 0) continue;
      var b = boundsOf([feats[f]]);
      if (!isFinite(b.minLon)) continue;   // empty outline: the default spread is used
      var w = (b.maxLon - b.minLon) * Math.cos((b.minLat + b.maxLat) / 2 * DEG);
      var h = b.maxLat - b.minLat;
      out[i] = Math.min(0.45, Math.max(0.04, 0.12 * Math.min(w, h)));
    }
    return out;
  }

  // Equirectangular projection with a cos(latitude) correction, fitted to the
  // bounds inside a width x height box with padding [top, right, bottom, left].
  function fitProjection(b, width, height, pad) {
    var latMid = (b.minLat + b.maxLat) / 2, lonMid = (b.minLon + b.maxLon) / 2;
    var c = Math.cos(latMid * DEG);
    var w = Math.max(1e-6, (b.maxLon - b.minLon) * c), h = Math.max(1e-6, b.maxLat - b.minLat);
    var boxW = Math.max(1, width - pad[1] - pad[3]), boxH = Math.max(1, height - pad[0] - pad[2]);
    var k = Math.min(boxW / w, boxH / h);
    return { k: k, c: c, lonMid: lonMid, latMid: latMid, cx: pad[3] + boxW / 2, cy: pad[0] + boxH / 2 };
  }

  // Zooms a fitted projection and moves it so (lat, lon) sits at (x, y).
  function centreOn(p, lat, lon, zoom, x, y) {
    p.k *= zoom;
    p.cx = x - (lon - p.lonMid) * p.c * p.k;
    p.cy = y + (lat - p.latMid) * p.k;
    return p;
  }

  function projectX(p, lon) { return p.cx + (lon - p.lonMid) * p.c * p.k; }
  function projectY(p, lat) { return p.cy - (lat - p.latMid) * p.k; }

  // -------------------------------------------------------------------- data

  var NEEDED = ['start_day', 'delay', 'late', 'lat', 'lon', 'state', 'disease', 'cases', 'deaths',
    'placed_at_state_centre', 'district', 'ref', 'report', 'page', 'place'];

  function columnIndex(columns) {
    var c = {};
    for (var i = 0; i < NEEDED.length; i++) c[NEEDED[i]] = columns ? columns.indexOf(NEEDED[i]) : -1;
    if (c.start_day < 0 || c.delay < 0 || c.lat < 0 || c.lon < 0) throw new Error('outbreaks.json is missing a column the map needs');
    return c;
  }

  function num(v) { v = +v; return isFinite(v) ? v : 0; }

  function lookup(v, list) {
    if (v == null) return -1;
    if (typeof v === 'string') return list.indexOf(v);
    return v | 0;
  }

  // Turns outbreaks.json into flat arrays sorted by start day.
  function buildModel(data, radii) {
    var cols = columnIndex(data.columns);
    var pts = data.points || [];
    var n = pts.length;
    var states = data.states || [], diseases = data.diseases || [];
    var zero = parseISO(data.day_zero);
    if (!isFinite(zero)) throw new Error('outbreaks.json has no day_zero');

    var order = new Array(n), sorted = true;
    for (var i = 0; i < n; i++) {
      order[i] = i;
      if (i && num(pts[i][cols.start_day]) < num(pts[i - 1][cols.start_day])) sorted = false;
    }
    if (!sorted) order.sort(function (a, b) { return num(pts[a][cols.start_day]) - num(pts[b][cols.start_day]) || a - b; });

    var m = {
      n: n, cols: cols, points: pts, zero: zero, states: states, diseases: diseases,
      places: data.places || [], reports: data.reports || [],
      raw: new Int32Array(n), start: new Int32Array(n), delay: new Int32Array(n), late: new Uint8Array(n),
      lat: new Float64Array(n), lon: new Float64Array(n), state: new Int32Array(n), disease: new Int32Array(n),
      cases: new Float64Array(n), centre: new Uint8Array(n), place: new Int32Array(n),
      eff: new Int32Array(n),   // the delay the map draws: the real one, or capped by "what if"
      maxDelay: 0, firstStart: 0, lastReport: 0
    };
    var tmp = [0, 0], first = Infinity, last = -Infinity;
    for (var j = 0; j < n; j++) {
      var r = order[j], p = pts[r];
      var s = Math.round(num(p[cols.start_day])), d = Math.max(0, Math.round(num(p[cols.delay])));
      m.raw[j] = r;
      m.start[j] = s;
      m.delay[j] = d;
      m.eff[j] = d;
      m.late[j] = cols.late >= 0 && +p[cols.late] === 1 ? 1 : 0;
      m.state[j] = cols.state >= 0 ? lookup(p[cols.state], states) : -1;
      m.disease[j] = cols.disease >= 0 ? lookup(p[cols.disease], diseases) : -1;
      m.cases[j] = cols.cases >= 0 ? Math.max(0, num(p[cols.cases])) : 0;
      m.centre[j] = cols.placed_at_state_centre >= 0 && +p[cols.placed_at_state_centre] === 1 ? 1 : 0;
      m.place[j] = cols.place >= 0 && p[cols.place] != null ? p[cols.place] | 0 : -1;
      var la = num(p[cols.lat]), lo = num(p[cols.lon]);
      if (m.centre[j]) {
        var R = radii && m.state[j] >= 0 && radii[m.state[j]] > 0 ? radii[m.state[j]] : DEFAULT_SPREAD;
        spreadPoint(la, lo, R, String(cols.ref >= 0 ? p[cols.ref] : '') + '#' + r, tmp);
        la = tmp[0]; lo = tmp[1];
      }
      m.lat[j] = la;
      m.lon[j] = lo;
      if (d > m.maxDelay) m.maxDelay = d;
      if (s < first) first = s;
      if (s + d > last) last = s + d;
    }
    m.firstStart = n ? first : 0;
    m.lastReport = n ? last : 0;
    return m;
  }

  // The outbreaks that pass a filter, as arrays ready for binary search.
  // keep(i) -> true to include outbreak i; null keeps all.
  function buildIndex(m, keep, delays) {
    var dl = delays || m.eff || m.delay;
    var ids = new Int32Array(m.n), starts = new Int32Array(m.n), reports = new Int32Array(m.n);
    var k = 0, maxDelay = 0;
    for (var i = 0; i < m.n; i++) {
      if (keep && !keep(i)) continue;
      ids[k] = i;
      starts[k] = m.start[i];
      reports[k] = m.start[i] + dl[i];
      if (dl[i] > maxDelay) maxDelay = dl[i];
      k++;
    }
    return {
      n: k, maxDelay: maxDelay,
      ids: ids.subarray(0, k), starts: starts.subarray(0, k),
      reportsSorted: reports.slice(0, k).sort()   // typed-array sort is numeric
    };
  }

  // How many outbreaks have started by day D but are not yet reported.
  // An outbreak is dark on day D when start <= D < start + delay.
  // Late-list outbreaks count until their floor date (start + delay).
  function darkOn(index, day) {
    var D = Math.floor(day);
    return upperBound(index.starts, index.n, D) - upperBound(index.reportsSorted, index.n, D);
  }

  // How many outbreaks have been reported by day D (start + delay <= D).
  function reportedBy(index, day) {
    return upperBound(index.reportsSorted, index.n, Math.floor(day));
  }

  // Index range [lo, hi) of outbreaks that started in the last spanDays days
  // up to day D. Everything visible on day D lies inside it.
  function windowFor(index, day, spanDays, out) {
    var D = Math.floor(day);
    out[0] = lowerBound(index.starts, index.n, D - spanDays);
    out[1] = upperBound(index.starts, index.n, D);
    return out;
  }

  // Length of the flash and of the fade, in days, at a given speed.
  function timing(look, speed, out) {
    out = out || {};
    out.flash = Math.max(look.flashDays, look.flashSeconds * speed);
    out.fade = Math.max(look.fadeDays, look.fadeSeconds * speed, out.flash * 2);
    return out;
  }

  function normName(s) { return String(s == null ? '' : s).toLowerCase().replace(/\s+/g, ' ').trim(); }

  // A place index, or 'State|Name', or a district name that is unique -> place index, or -1.
  function findPlace(m, v) {
    var places = m.places;
    if (v == null || v === '') return -1;
    if (typeof v === 'number' || /^\d+$/.test(String(v).trim())) {
      var i = +v;
      return i >= 0 && i < places.length ? i : -1;
    }
    var s = String(v), bar = s.indexOf('|');
    var st = bar >= 0 ? normName(s.slice(0, bar)) : null, nm = normName(bar >= 0 ? s.slice(bar + 1) : s);
    var found = -1, count = 0;
    for (var j = 0; j < places.length; j++) {
      var p = places[j];
      if (!p || normName(p.name) !== nm) continue;
      if (st !== null && normName(p.state) !== st) continue;
      found = j;
      count++;
    }
    return count === 1 ? found : -1;
  }

  // Where a place is: the location of its first placed outbreak. Writes [lat, lon].
  function placeLatLon(m, place, out) {
    for (var j = 0; j < m.n; j++) {
      if (m.place[j] === place && !m.centre[j]) { out[0] = m.lat[j]; out[1] = m.lon[j]; return true; }
    }
    return false;
  }

  // The government's own page for an outbreak, or null.
  function sourceUrl(m, id, reportsMap) {
    if (!reportsMap) return null;
    var c = m.cols, p = m.points[m.raw[id]], file = null, page = 0;
    if (c.report >= 0 && p[c.report] != null && p[c.report] >= 0) {
      file = m.reports[p[c.report]];
      page = c.page >= 0 ? +p[c.page] || 0 : 0;
    } else if (c.ref >= 0) {
      var r = /^(\d{4}_\d{2})\s*p\s*(\d+)$/.exec(String(p[c.ref] || '').trim());   // "2015_11 p5"
      if (r) { file = r[1] + '.pdf'; page = +r[2]; }
    }
    var url = file && reportsMap[file];
    if (!url) return null;
    return { url: page ? url + '#page=' + page : url, page: page };
  }

  function fmtInt(n) { return String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ','); }

  function plural(n, one, many) { return fmtInt(n) + ' ' + (n === 1 ? one : many); }

  function diseaseName(list, i) {
    var s = i >= 0 && i < list.length ? list[i] : '';
    return s ? s : 'Not stated';
  }

  function rgbOf(col, fallback) {
    var m = /^#([0-9a-f]{6})$/i.exec(String(col).trim()) || /^#([0-9a-f]{6})$/i.exec(fallback);
    var n = parseInt(m[1], 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  }

  // ------------------------------------------------------------------- page

  function el(tag, cls, text) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  }

  function readPalette(node) {
    var cs = getComputedStyle(node);
    function v(name, fb) { var x = cs.getPropertyValue(name).trim(); return x || fb; }
    return {
      bg: v('--bg', FALLBACK.bg), ink: v('--ink', FALLBACK.ink), dim: v('--dim', FALLBACK.dim),
      red: v('--red', FALLBACK.red), redHot: v('--red-hot', FALLBACK.redHot), line: v('--line', FALLBACK.line),
      lift: v('--lift', FALLBACK.lift), white: v('--white', FALLBACK.white)
    };
  }

  function rgba(rgb, a) { return 'rgba(' + rgb[0] + ',' + rgb[1] + ',' + rgb[2] + ',' + a + ')'; }

  // A soft round glow, drawn once and stamped many times. stops: [offset, alpha, ...].
  function makeGlow(rgb, stops) {
    var c = document.createElement('canvas');
    c.width = c.height = 256;   // large, so a big glow is never stretched from a small one
    var g = c.getContext('2d'), gr = g.createRadialGradient(128, 128, 0, 128, 128, 128);
    stops = stops || [0, 0.85, 0.22, 0.35, 1, 0];
    for (var i = 0; i < stops.length; i += 2) gr.addColorStop(stops[i], rgba(rgb, stops[i + 1]));
    g.fillStyle = gr;
    g.fillRect(0, 0, 256, 256);
    return c;
  }

  var HAZE = [0, 0.6, 0.35, 0.3, 0.7, 0.08, 1, 0];   // a slow falloff, no hard core

  function getJSON(url) {
    return fetch(url).then(function (r) {
      if (!r.ok) throw new Error(url + ' answered ' + r.status);
      return r.json();
    });
  }

  function mountMap(root, options) {
    options = options || {};
    var compact = !!options.compact;
    var opt = {
      dataUrl: options.dataUrl || 'data/outbreaks.json',
      outlineUrl: options.outlineUrl || 'data/india_states.json',
      reportsUrl: options.reportsUrl || 'data/reports.json',
      blindspotUrl: options.blindspotUrl || 'data/blindspot.json',
      nowcastUrl: options.nowcastUrl || 'data/nowcast.json',
      autoplay: !!options.autoplay,
      speed: +options.speed > 0 ? +options.speed : 30,
      start: options.start || null,
      controls: options.controls != null ? options.controls !== false : !compact,
      loop: !!options.loop,
      hud: options.hud !== false,
      legend: options.legend != null ? options.legend !== false : !compact,
      focusZoom: +options.focusZoom > 0 ? +options.focusZoom : 2.5,
      quality: options.quality === 'normal' || options.quality === 'ultra' ? options.quality : 'high',
      globalKeys: !!options.globalKeys,
      film: !!options.film,   // a set shot for the video: fast through the years, slowing into the record's end, then the dark
      twoUrl: options.twoUrl || 'data/two_records.json',
      two: options.view === 'two-records'   // 2026 in two records: the government's and the press record
    };
    if (opt.film) { opt.controls = false; opt.autoplay = true; opt.loop = false; }
    if (opt.two) opt.loop = false;
    var look = {};
    for (var key in LOOK) look[key] = options.look && options.look[key] != null ? +options.look[key] : LOOK[key];

    // ---- state
    var destroyed = false, ready = false;
    var model = null, index = null, geo = null, bounds = null, featureByName = {};
    var reportsMap = null, blind = null, blindOn = false, blindLoading = false;
    var nowcast = null, darkFrom = Infinity, inDark = false;   // the stretch after the public record ends
    var tintCanvas = document.createElement('canvas'), tctx = tintCanvas.getContext('2d'), tintReady = false;
    var filter = { disease: -1, state: -1 };
    var playing = opt.autoplay, speed = opt.speed, clock = 0, loopStart = 0, rangeStart = 0, endDay = 0;
    var cap = Infinity, realIndex = null;            // "what if": the cap on every delay, and the real count beside it
    var compareOn = false, splitFrac = 0.5;
    var game = null, spotted = null;                // "Beat the record": the round, and which outbreaks were spotted          // the drag-to-compare divider, as a share of the width
    var pendingSeek = null, pendingFilter = null, pendingFocus = options.focus != null ? options.focus : null;
    var focusPlace = -1, focusLL = [0, 0];
    var rafId = 0, lastNow = 0, hidden = document.hidden, offscreen = false;
    var cssW = 1, cssH = 1, dpr = 1, W = 1, H = 1, base = 2, proj = null;
    var px = null, py = null, rad = null;
    var win = [0, 0], tm = { flash: 1, fade: 1 }, ll = [0, 0];
    var darkList = null, flashList = null, fadeList = null, fadeStep = null;   // scratch, allocated once
    var pulse = 0, idleTimer = 0;
    var reduced = !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
    var lastHudDay = NaN, hudDirty = true, lastDark = -1, lastReported = -1;
    var pointer = { inside: false, x: 0, y: 0, touch: false }, lastPointerType = 'mouse';
    var hoverId = -1, tipDay = NaN, pinned = -1, pinX = 0, pinY = 0, dragging = false;
    var pal = readPalette(root);
    var redRGB = rgbOf(pal.red, FALLBACK.red);
    var whiteRGB = rgbOf(pal.white, FALLBACK.white);
    // The flare's glow is added light, so it is kept nearly pure red: where many
    // land at once it burns brighter red, never towards white.
    var hotRGB = rgbOf(pal.redHot, FALLBACK.redHot);
    var glow = makeGlow([hotRGB[0], Math.round(hotRGB[1] * 0.3), Math.round(hotRGB[2] * 0.3)]);
    var hazeRed = makeGlow(redRGB, HAZE);
    var hazeAsh = makeGlow(rgbOf(pal.ink, FALLBACK.ink), HAZE);
    var camS = 1, camTx = 0, camTy = 0, playT = 0;
    var auraCanvas = document.createElement('canvas'), actx = auraCanvas.getContext('2d');
    var two = null, speedPicked = false;   // the press record (two-records view), and whether a speed was chosen by hand

    // ---- DOM
    root.classList.add('lp-map');
    if (!opt.controls) root.classList.add('lp-clean');
    if (opt.film) root.classList.add('lp-film');
    if (opt.two) root.classList.add('lp-two');
    if (compact) root.classList.add('lp-compact');
    while (root.firstChild) root.removeChild(root.firstChild);

    var stage = el('div', 'lp-stage');
    var outlineCanvas = el('canvas', 'lp-outline');
    var marksCanvas = el('canvas', 'lp-marks');
    outlineCanvas.setAttribute('aria-hidden', 'true');
    marksCanvas.setAttribute('role', 'img');
    marksCanvas.setAttribute('aria-label', 'Map of India. Each outbreak appears as a red mark, not yet reported, on the day it started and turns grey on the day it was reported.');
    stage.appendChild(outlineCanvas);
    stage.appendChild(marksCanvas);
    // The outline is drawn once into a hidden canvas and copied each frame
    // through the camera, so the slow push-in costs one copy, not a redraw.
    var oview = outlineCanvas.getContext('2d');
    var outlineCache = document.createElement('canvas');
    var octx = outlineCache.getContext('2d');
    var ctx = marksCanvas.getContext('2d');

    // The title card: date, the count of outbreaks still dark, what it means, the running total.
    var hud = el('div', 'lp-hud');
    var dateEl = el('div', 'lp-date', '');
    var darkNum = el('div', 'lp-count-num', '');
    var darkLbl = el('div', 'lp-count-label', 'outbreaks not yet reported');
    var totalWrap = el('div', 'lp-total');
    var repNum = el('span', 'lp-total-num', '');
    totalWrap.appendChild(repNum);
    totalWrap.appendChild(document.createTextNode(' reported so far'));
    hud.appendChild(dateEl);
    hud.appendChild(darkNum);
    hud.appendChild(darkLbl);
    // Two-records view: a title, and three counts that tick up as the press record arrives.
    var twoNums = [];
    if (opt.two) {
      hud.insertBefore(el('div', 'lp-two-title', 'Two records, 2026'), dateEl);
      var twoCounts = el('div', 'lp-two-counts');
      var TWO_LABELS = ['in both records', 'not in the government record', 'after the public record ends'];
      for (var tl = 0; tl < 3; tl++) {
        var trow = el('div', 'lp-two-row');
        trow.appendChild(el('span', 'lp-ring lp-ring-' + tl));
        twoNums[tl] = el('span', 'lp-two-num', '0');
        trow.appendChild(twoNums[tl]);
        trow.appendChild(el('span', 'lp-two-label', TWO_LABELS[tl]));
        twoCounts.appendChild(trow);
      }
      hud.appendChild(twoCounts);
    }
    var whatNote = el('div', 'lp-whatif-note');
    whatNote.hidden = true;
    hud.appendChild(whatNote);
    var gameHud = el('div', 'lp-game-hud');
    var gamePre = el('div', 'lp-game-pre', 'at least');
    gamePre.hidden = true;
    var gameNum = el('div', 'lp-count-num', '0');
    var gameLbl = el('div', 'lp-count-label', 'days ahead of the public record');
    var gameSub = el('div', 'lp-whatif-note', '');
    gameHud.appendChild(gamePre);
    gameHud.appendChild(gameNum);
    gameHud.appendChild(gameLbl);
    gameHud.appendChild(gameSub);
    hud.appendChild(gameHud);
    // After the last day the public record covers: Main Chat's words, every number from nowcast.json.
    var darkNote = el('div', 'lp-dark');
    var darkL1 = el('p', 'lp-dark-line'), darkL2 = el('p', 'lp-dark-line'), darkL3 = el('p', 'lp-dark-range');
    var darkTint = el('p', 'lp-dark-tint', 'Shading: estimated, by state');
    var darkLink = el('a', 'lp-dark-link', 'How this is estimated');
    darkLink.href = 'method.html#dark-count';
    var darkBig = el('p', 'lp-dark-big');   // two-records view: the record's last day, the one big thing at that moment
    darkBig.hidden = true;
    darkNote.appendChild(darkBig);
    darkNote.appendChild(darkL1);
    darkNote.appendChild(darkL2);
    darkNote.appendChild(darkL3);
    darkNote.appendChild(darkTint);
    darkNote.appendChild(darkLink);
    hud.appendChild(darkNote);
    if (opt.hud) stage.appendChild(hud);

    var legend = el('div', 'lp-legend');
    function legendRow(swatch, text) {
      var row = el('div', 'lp-legend-row');
      row.appendChild(el('span', 'lp-swatch ' + swatch));
      row.appendChild(el('span', null, text));
      legend.appendChild(row);
      return row;
    }
    if (opt.two) {
      // Government marks are all drawn filled in this view, so a hollow ring always means the press record.
      legendRow('lp-swatch-dark', 'Government record, not yet reported');
      legendRow('lp-swatch-ontime', 'Government record, reported');
      legendRow('lp-ring lp-ring-3', 'Press record, too recent to judge');
    } else {
      legendRow('lp-swatch-dark', 'Not yet reported');
      legendRow('lp-swatch-ontime', 'Reported');
      legendRow('lp-swatch-late', 'Reported late, minimum delay');
    }
    var blindRow = legendRow('lp-swatch-blind', 'Blind spots');
    blindRow.hidden = true;
    if (opt.legend) stage.appendChild(legend);

    // Drag to compare: left of the line, what was happening; right of it, only what the record showed.
    var splitEl = el('div', 'lp-split');
    splitEl.hidden = true;
    var splitL = el('span', 'lp-split-tag lp-split-left', 'What was happening');
    var splitR = el('span', 'lp-split-tag lp-split-right', 'What the public record showed');
    var splitHandle = el('button', 'lp-split-handle');
    splitHandle.type = 'button';
    splitHandle.setAttribute('role', 'slider');
    splitHandle.setAttribute('aria-label', 'Compare: drag left or right');
    splitHandle.setAttribute('aria-valuemin', '0');
    splitHandle.setAttribute('aria-valuemax', '100');
    splitEl.appendChild(splitL);
    splitEl.appendChild(splitR);
    splitEl.appendChild(splitHandle);
    stage.appendChild(splitEl);

    var gameCard = el('div', 'lp-game');
    gameCard.hidden = true;
    gameCard.setAttribute('role', 'dialog');
    gameCard.setAttribute('aria-label', 'Beat the record');
    stage.appendChild(gameCard);

    var focusTag = el('div', 'lp-focus');
    focusTag.hidden = true;
    stage.appendChild(focusTag);

    var tip = el('div', 'lp-tip');
    tip.setAttribute('role', 'status');
    var tipText = el('div', 'lp-tip-text');
    var tipLink = el('a', 'lp-tip-link');
    tipLink.target = '_blank';
    tipLink.rel = 'noopener';
    var tipLink2 = el('a', 'lp-tip-link');   // a press outbreak in both records: its government report
    tipLink2.target = '_blank';
    tipLink2.rel = 'noopener';
    tipLink2.hidden = true;
    var tipHint = el('div', 'lp-tip-hint', 'Click to keep it open');
    tip.appendChild(tipText);
    tip.appendChild(tipLink);
    tip.appendChild(tipLink2);
    tip.appendChild(tipHint);
    stage.appendChild(tip);

    var msg = el('div', 'lp-msg', 'Loading the outbreaks…');
    stage.appendChild(msg);
    root.appendChild(stage);

    var bar = null, playBtn = null, scrub = null, speedSel = null, diseaseSel = null, stateSel = null;
    var blindBtn = null, allBtn = null, compareBtn = null, whatIf = null, whatOut = null;

    // ---- loading
    getJSON(opt.reportsUrl).then(function (r) { reportsMap = r; }).catch(function () { reportsMap = null; });
    if (!opt.two) getJSON(opt.nowcastUrl).then(function (n) { nowcast = n; if (ready) applyNowcast(); }).catch(function () { nowcast = null; });

    Promise.all([getJSON(opt.dataUrl), getJSON(opt.outlineUrl), opt.two ? getJSON(opt.twoUrl) : null]).then(function (res) {
      if (destroyed) return;
      var data = res[0];
      geo = res[1];
      var feats = (geo && geo.features) || [];
      for (var f = 0; f < feats.length; f++) {
        var nm = feats[f].properties && feats[f].properties.name;
        if (nm) featureByName[nm] = feats[f];
      }
      bounds = boundsOf(feats);
      if (!isFinite(bounds.minLon)) throw new Error(opt.outlineUrl + ' has no outlines');
      model = buildModel(data, stateRadii(geo, data.states || []));
      index = buildIndex(model, null);
      px = new Float32Array(model.n);
      py = new Float32Array(model.n);
      rad = new Float32Array(model.n);
      darkList = new Int32Array(model.n);
      flashList = new Int32Array(model.n);
      fadeList = new Int32Array(model.n);
      fadeStep = new Uint8Array(model.n);

      rangeStart = model.firstStart;
      endDay = Math.max(model.lastReport, rangeStart) + 1;
      if (opt.two) setupTwo(res[2]);
      var s = opt.start != null ? parseISO(opt.start) - model.zero : NaN;
      if (opt.film && !two && !isFinite(s)) s = model.lastReport - 1000;
      loopStart = isFinite(s) ? Math.min(Math.max(s, rangeStart), endDay) : rangeStart;
      clock = loopStart;
      if (pendingSeek != null) { clock = clampDay(toDay(pendingSeek)); pendingSeek = null; }

      stage.removeChild(msg);
      if (opt.controls) buildControls();
      ready = true;
      setFocusPlace(pendingFocus);   // before sizing, so the first fit is already centred
      pendingFocus = null;
      updateHud();   // fill the counters first so their height is known when the map is fitted
      resize();
      root.classList.add('lp-ready');
      if (pendingFilter) { var pf = pendingFilter; pendingFilter = null; setFilter(pf); }
      if (options.blindspot) setBlindspot(true);
      if (nowcast) applyNowcast();
      if (options.cap) setCap(options.cap);
      if (options.compare) setCompare(true);
      if (options.game) showGameIntro();
      syncControls();
      ensureLoop();
    }).catch(function (err) {
      if (destroyed) return;
      msg.textContent = 'The map could not load its data (' + (err && err.message ? err.message : 'unknown error') + ').' +
        (location.protocol === 'file:' ? ' Open the site through a web server, not as a file.' : '');
      msg.classList.add('lp-msg-error');
      if (typeof console !== 'undefined') console.error(err);
    });

    // ---- controls
    function option(sel, value, text) {
      var o = el('option', null, text);
      o.value = String(value);
      sel.appendChild(o);
    }

    function labelled(control, text) {
      var lab = el('label', 'lp-field');
      lab.appendChild(el('span', 'lp-sr', text));
      lab.appendChild(control);
      return lab;
    }

    function button(text, onClick) {
      var b = el('button', 'lp-btn', text);
      b.type = 'button';
      b.addEventListener('click', onClick);
      return b;
    }

    function buildControls() {
      bar = el('div', 'lp-controls');

      playBtn = button('Play', function () { toggle(); });

      scrub = el('input', 'lp-scrub');
      scrub.type = 'range';
      scrub.min = String(rangeStart);
      scrub.max = String(endDay);
      scrub.step = '1';
      scrub.addEventListener('input', function () { seek(+scrub.value); });
      scrub.addEventListener('pointerdown', function () { dragging = true; });
      scrub.addEventListener('pointerup', function () { dragging = false; });
      scrub.addEventListener('pointercancel', function () { dragging = false; });
      scrub.addEventListener('blur', function () { dragging = false; });

      speedSel = el('select', 'lp-select');
      var speeds = SPEEDS.slice();
      if (!two && speeds.indexOf(speed) < 0) { speeds.push(speed); speeds.sort(function (a, b) { return a - b; }); }
      if (two) option(speedSel, 'auto', 'Set pace');   // fast through the year, slow past the record's end
      for (var i = 0; i < speeds.length; i++) option(speedSel, speeds[i], fmtInt(speeds[i]) + (speeds[i] === 1 ? ' day' : ' days') + ' a second');
      speedSel.addEventListener('change', function () {
        if (speedSel.value === 'auto') { speedPicked = false; requestDraw(); return; }
        speedPicked = true;
        setSpeed(+speedSel.value);
      });

      // Diseases and states that actually occur, alphabetical; "Not stated" last.
      var dCount = [], sCount = [];
      for (var j = 0; j < model.n; j++) {
        if (model.disease[j] >= 0) dCount[model.disease[j]] = (dCount[model.disease[j]] || 0) + 1;
        if (model.state[j] >= 0) sCount[model.state[j]] = (sCount[model.state[j]] || 0) + 1;
      }
      diseaseSel = el('select', 'lp-select');
      option(diseaseSel, 'all', 'All diseases');
      var dl = [], blank = [];
      for (var d = 0; d < model.diseases.length; d++) {
        if (!dCount[d]) continue;
        (model.diseases[d] && model.diseases[d] !== 'Not stated' ? dl : blank).push(d);
      }
      dl.sort(function (a, b) { return model.diseases[a].localeCompare(model.diseases[b]); });
      dl = dl.concat(blank);
      for (var q = 0; q < dl.length; q++) option(diseaseSel, dl[q], diseaseName(model.diseases, dl[q]));
      diseaseSel.addEventListener('change', function () {
        setFilter({ disease: diseaseSel.value === 'all' ? null : +diseaseSel.value });
      });

      stateSel = el('select', 'lp-select');
      option(stateSel, 'all', 'All states');
      var sl = [];
      for (var st = 0; st < model.states.length; st++) if (sCount[st]) sl.push(st);
      sl.sort(function (a, b) { return String(model.states[a]).localeCompare(String(model.states[b])); });
      for (var w = 0; w < sl.length; w++) option(stateSel, sl[w], model.states[sl[w]]);
      stateSel.addEventListener('change', function () {
        setFilter({ state: stateSel.value === 'all' ? null : +stateSel.value });
      });

      blindBtn = button('Blind spots', function () { setBlindspot(!blindOn); });
      allBtn = button('All India', function () { focus(null); });
      allBtn.hidden = true;

      // One line: play, the years, then the pickers. It fades away while the map plays untouched.
      var scrubField = labelled(scrub, 'Date');
      scrubField.classList.add('lp-field-scrub');
      bar.appendChild(playBtn);
      bar.appendChild(scrubField);
      bar.appendChild(labelled(speedSel, 'Speed'));
      var extra = two ? document.createElement('div') : bar;   // the two-records view keeps to play, the year and the speed
      extra.appendChild(labelled(diseaseSel, 'Disease'));
      extra.appendChild(labelled(stateSel, 'State'));
      compareBtn = button('Compare', function () { setCompare(!compareOn); });
      whatIf = el('input', 'lp-scrub lp-whatif');
      whatIf.type = 'range';
      whatIf.min = '0';
      whatIf.max = String(CAPS.length - 1);
      whatIf.step = '1';
      whatIf.value = String(CAPS.length - 1);
      whatIf.addEventListener('input', function () { setCap(CAPS[+whatIf.value]); });
      whatOut = el('output', 'lp-whatif-out', 'Real delays');
      var whatField = el('label', 'lp-field lp-field-whatif');
      whatField.appendChild(el('span', 'lp-whatif-pre', 'What if'));
      whatField.appendChild(whatIf);
      whatField.appendChild(whatOut);
      var gameBtn = button('Beat the record', function () { showGameIntro(); });
      gameBtn.classList.add('lp-btn-game');
      extra.appendChild(gameBtn);
      extra.appendChild(compareBtn);
      extra.appendChild(whatField);
      extra.appendChild(blindBtn);
      extra.appendChild(allBtn);
      root.appendChild(bar);
      root.addEventListener('pointermove', wake);
      root.addEventListener('pointerdown', wake);
      root.addEventListener('focusin', wake);
    }

    // Controls show on any movement, touch or key, and hide again after a quiet spell while playing.
    function wake() {
      if (!bar) return;
      root.classList.remove('lp-idle');
      clearTimeout(idleTimer);
      idleTimer = playing ? setTimeout(sleep, 2600) : 0;
    }

    function sleep() {
      idleTimer = 0;
      if (!playing || pinned >= 0 || dragging) return;
      var a = document.activeElement;
      if (a && a !== document.body && bar.contains(a)) {
        var keyboard = false;
        try { keyboard = a.matches(':focus-visible'); } catch (e) { keyboard = false; }
        if (keyboard) return;   // someone is using the controls from the keyboard
      }
      root.classList.add('lp-idle');
    }

    function syncControls() {
      root.classList.toggle('lp-playing', playing);
      if (!bar) return;
      playBtn.textContent = playing ? 'Pause' : 'Play';
      playBtn.setAttribute('aria-label', playing ? 'Pause' : 'Play');
      speedSel.value = two && !speedPicked ? 'auto' : String(speed);
      diseaseSel.value = filter.disease >= 0 ? String(filter.disease) : 'all';
      stateSel.value = filter.state >= 0 ? String(filter.state) : 'all';
      blindBtn.setAttribute('aria-pressed', blindOn ? 'true' : 'false');
      compareBtn.setAttribute('aria-pressed', compareOn ? 'true' : 'false');
      whatIf.value = String(Math.max(0, CAPS.indexOf(cap)));
      whatOut.textContent = capWords(cap);
      whatIf.setAttribute('aria-valuetext', capWords(cap));
      allBtn.hidden = focusPlace < 0;
      syncScrub();
    }

    function syncScrub() {
      if (!scrub || dragging) return;
      var D = Math.floor(clock);
      scrub.value = String(D);
      scrub.setAttribute('aria-valuetext', formatDay(D, model.zero));
    }

    // ---- sizing
    function resize() {
      if (!ready || destroyed) return;
      var rect = stage.getBoundingClientRect();
      cssW = Math.max(1, rect.width);
      cssH = Math.max(1, rect.height);
      dpr = renderScale(cssW, cssH);
      W = Math.max(1, Math.round(cssW * dpr));
      H = Math.max(1, Math.round(cssH * dpr));
      outlineCanvas.width = W; outlineCanvas.height = H;
      outlineCache.width = W; outlineCache.height = H;
      marksCanvas.width = W; marksCanvas.height = H;
      auraCanvas.width = Math.max(1, Math.ceil(W / AURA_SCALE));
      auraCanvas.height = Math.max(1, Math.ceil(H / AURA_SCALE));

      // Keep the map clear of the title card above, the controls below and,
      // on tall screens, the legend.
      // On wide screens the title card stands to the left of the map, so India
      // can use the full height; on tall screens it sits above.
      var edge = Math.max(12, Math.min(cssW, cssH) * 0.04);
      var pad = [edge, edge, edge, edge];
      var tall = cssW / cssH < 1.1;
      var side = opt.hud && !compact && cssW / cssH >= 1.15;
      root.classList.toggle('lp-side', side);
      var barH = bar ? bar.offsetHeight : 0;
      legend.style.bottom = bar ? (barH + 8) + 'px' : '';
      pad[2] = edge + barH;
      // The side title card sits a little above the middle, but never down over the legend:
      // on a short window it moves up until it clears it.
      hud.style.top = '';
      hud.style.transform = '';
      if (side && opt.legend) {
        var hh = hud.offsetHeight, roomEnd = legend.offsetTop - 20;
        if (cssH * 0.44 + hh / 2 > roomEnd) {
          hud.style.top = Math.max(edge, roomEnd - hh) + 'px';
          hud.style.transform = 'none';
        }
      }
      if (side) pad[3] = Math.max(edge, hud.offsetLeft + hud.offsetWidth + edge);
      else if (opt.hud && (!compact || tall)) pad[0] = Math.max(edge, hud.offsetTop + hud.offsetHeight + edge * 0.6);
      if (opt.legend && tall && legend.offsetParent !== null) pad[2] = Math.max(pad[2], cssH - legend.offsetTop + 12);
      for (var i = 0; i < 4; i++) pad[i] *= dpr;
      proj = fitProjection(bounds, W, H, pad);
      if (focusPlace >= 0) {
        centreOn(proj, focusLL[0], focusLL[1], opt.focusZoom, pad[3] + (W - pad[1] - pad[3]) / 2, pad[0] + (H - pad[0] - pad[2]) / 2);
      }

      base = Math.min(3.6, Math.max(1.4, Math.min(cssW, cssH) / 270)) * dpr;
      for (var j = 0; j < model.n; j++) {
        px[j] = projectX(proj, model.lon[j]);
        py[j] = projectY(proj, model.lat[j]);
        rad[j] = base * Math.min(2.6, Math.max(0.75, 0.75 + Math.sqrt(model.cases[j]) / 10));
      }
      if (two) placeTwo();
      drawOutline();
      placeFocusTag();
      drawTint();
      hudDirty = true;
      requestDraw();
    }

    // How many canvas pixels per CSS pixel. 'high' (the default) and 'ultra'
    // draw at two or three times the screen's own detail and let the browser
    // scale down: sharp edges, smooth glows. Capped so a canvas never passes
    // the browser's size limit. 'normal' draws at screen detail, for weak machines.
    function renderScale(w, h) {
      var dev = window.devicePixelRatio || 1;
      var mult = opt.quality === 'ultra' ? 3 : opt.quality === 'normal' ? 1 : 2;
      var maxArea = opt.quality === 'ultra' ? 40e6 : 25e6;
      var s = Math.min(4, Math.max(1, dev * mult));
      if (w * h * s * s > maxArea) s = Math.sqrt(maxArea / (w * h));
      s = Math.min(s, 8192 / Math.max(w, h));
      return Math.max(1, s);
    }

    function traceFeature(c, f) {
      eachRing(f.geometry, function (ring) {
        for (var i = 0; i < ring.length; i++) {
          var x = projectX(proj, ring[i][0]), y = projectY(proj, ring[i][1]);
          if (i) c.lineTo(x, y); else c.moveTo(x, y);
        }
        c.closePath();
      });
    }

    function traceLand(c) {
      var feats = geo.features || [];
      c.beginPath();
      for (var f = 0; f < feats.length; f++) traceFeature(c, feats[f]);
    }

    function drawOutline() {
      octx.setTransform(1, 0, 0, 1, 0, 0);
      octx.clearRect(0, 0, W, H);
      octx.globalAlpha = 1;
      octx.lineJoin = 'round';

      // 1. The coast and the border: a pale hairline, no glow. It is stroked under
      //    the land, so only its outer half shows, not the state lines.
      traceLand(octx);
      octx.strokeStyle = rgba(whiteRGB, 0.32);
      octx.lineWidth = 2 * dpr;
      octx.stroke();

      // 2. The land, one shade above the background.
      octx.fillStyle = pal.lift;
      octx.fill('evenodd');

      // 3. Blind-spot shading, if on.
      if (blindOn && blind) drawBlindspots();

      // 4. State lines, faint.
      traceLand(octx);
      octx.strokeStyle = pal.line;
      octx.lineWidth = dpr;
      octx.stroke();
      var name = filter.state >= 0 ? model.states[filter.state] : null;
      if (name && featureByName[name]) {
        octx.beginPath();
        traceFeature(octx, featureByName[name]);
        octx.globalAlpha = 0.5;
        octx.strokeStyle = pal.white;
        octx.stroke();
        octx.globalAlpha = 1;
      }
      blitOutline();
    }

    function blitOutline() {
      oview.setTransform(1, 0, 0, 1, 0, 0);
      oview.clearRect(0, 0, W, H);
      oview.setTransform(camS, 0, 0, camS, camTx, camTy);
      oview.imageSmoothingQuality = 'high';
      oview.drawImage(outlineCache, 0, 0);
    }

    // A slow push-in and back out while playing, centred on the map. It holds
    // still when paused, for reduced motion, and on a focused district.
    function updateCamera() {
      if (reduced || focusPlace >= 0 || !proj || !(look.camZoom > 0)) {
        if (camS !== 1) { camS = 1; camTx = camTy = 0; blitOutline(); }
        return;
      }
      var z = 1 + look.camZoom * (0.5 - 0.5 * Math.cos(playT * TAU / look.camSeconds));
      camS = z;
      camTx = proj.cx * (1 - z);
      camTy = proj.cy * (1 - z);
      blitOutline();
    }

    // Soft dull-red patches at district centres, stronger where a slow report
    // is likelier than for the country as a whole. Clipped to the land.
    function drawBlindspots() {
      var list = blind.districts || [];
      var maxT = 1;
      for (var i = 0; i < list.length; i++) if (+list[i].times_country > maxT) maxT = +list[i].times_country;
      var R = Math.max(6 * dpr, 0.35 * proj.k);
      var rgb = redRGB[0] + ',' + redRGB[1] + ',' + redRGB[2];
      octx.save();
      traceLand(octx);
      octx.clip('evenodd');
      for (var j = 0; j < list.length; j++) {
        var d = list[j], t = +d.times_country;
        if (!(t > 1) || d.lat == null || d.lon == null) continue;
        var a = maxT > 1 ? (t - 1) / (maxT - 1) : 1;
        var x = projectX(proj, +d.lon), y = projectY(proj, +d.lat);
        if (x < -R || x > W + R || y < -R || y > H + R) continue;
        var g = octx.createRadialGradient(x, y, 0, x, y, R);
        g.addColorStop(0, 'rgba(' + rgb + ',' + (0.12 + 0.5 * a).toFixed(3) + ')');
        g.addColorStop(1, 'rgba(' + rgb + ',0)');
        octx.fillStyle = g;
        octx.fillRect(x - R, y - R, 2 * R, 2 * R);
      }
      octx.restore();
    }

    function placeFocusTag() {
      if (focusPlace < 0 || !proj) { focusTag.hidden = true; return; }
      var x = projectX(proj, focusLL[1]) / dpr, y = projectY(proj, focusLL[0]) / dpr;
      focusTag.hidden = false;
      focusTag.style.transform = 'translate(' + Math.round(x + 16) + 'px,' + Math.round(y - 8) + 'px)';
    }

    // ---- the clock and the loop
    function running() { return playing && !hidden && !offscreen && ready && !destroyed; }

    function ensureLoop() {
      if (!rafId && ready && !destroyed) rafId = requestAnimationFrame(frame);
    }

    function requestDraw() { ensureLoop(); }

    function frame(now) {
      rafId = 0;
      if (running()) {
        var dt = lastNow ? Math.min(opt.film || two ? 0.5 : 0.1, (now - lastNow) / 1000) : 0;   // the film keeps its schedule on a slow machine (frames skip, time does not stretch)
        lastNow = now;
        playT += dt;   // real seconds of playing: drives the breathing and the camera, so neither jumps after a pause
        advance(dt);
        pulse = playT * TAU / look.pulseSeconds;
        updateCamera();
      } else {
        lastNow = 0;
      }
      render();
      if (running()) rafId = requestAnimationFrame(frame);
    }

    // Film mode: about 90 days a second far from the record's end, easing down to 8 as the
    // last weeks of the record arrive, then 6 through the dark stretch, so the ending can be read.
    var FILM = { far: 90, near: 8, dark: 6, easeDays: 240 };
    function filmSpeed(d) {
      var end = isFinite(darkFrom) ? darkFrom : model.lastReport;
      if (d >= end) return FILM.dark;
      var r = Math.min(1, (end - d) / FILM.easeDays);
      var e = r * r * (3 - 2 * r);   // smoothstep
      return FILM.near + (FILM.far - FILM.near) * e;
    }

    // Two-records view: about 28 days a second through the year, easing to 7 as the
    // public record's end arrives, then 6 while only the press record goes on.
    // It holds still for a moment at the start, so a recording opens on a still map.
    var TWO_PACE = { far: 28, near: 7, after: 6, easeDays: 60, holdSeconds: 1 };
    function twoSpeed(d) {
      if (d >= darkFrom) return TWO_PACE.after;
      var r = Math.min(1, (darkFrom - d) / TWO_PACE.easeDays);
      var e = r * r * (3 - 2 * r);   // smoothstep
      return TWO_PACE.near + (TWO_PACE.far - TWO_PACE.near) * e;
    }

    function advance(dt) {
      if (two && !speedPicked) {
        if (playT < TWO_PACE.holdSeconds && clock <= loopStart) return;
        speed = twoSpeed(clock);
      } else if (opt.film && !game) speed = filmSpeed(clock);
      clock += dt * speed;
      if (game && !game.done && clock >= game.end) { clock = game.end; endGame(); return; }
      if (clock >= endDay) {
        if (opt.loop) clock = loopStart;
        else { clock = endDay; playing = false; syncControls(); wake(); }
      }
    }

    function render() {
      drawMarks();
      updateHud();
      var D = Math.floor(clock);
      if (pinned >= 0) { if (D !== tipDay) showTip(pinned); }
      else if (pointer.inside && !game && (playing || D !== tipDay)) updateHover();
    }

    // Date and counters change only when the day does.
    function updateHud() {
      var D = Math.floor(clock);
      if (D === lastHudDay && !hudDirty) return;
      lastHudDay = D;
      hudDirty = false;
      var dark = D >= darkFrom;
      if (dark !== inDark) {
        inDark = dark;
        root.classList.toggle('lp-in-dark', dark);
        // Phones, two-records view: the closing lines take room above the map only once they arrive, so fit it again.
        if (two && window.matchMedia && window.matchMedia('(max-width: 640px)').matches) queueResize();
      }
      dateEl.textContent = formatDay(D, model.zero);
      var dark = darkOn(index, D), rep = reportedBy(index, D);
      if (isFinite(cap)) {
        whatNote.hidden = false;
        whatNote.textContent = 'If every report took at most ' + plural(cap, 'day', 'days') + '. Really: ' + fmtInt(darkOn(realIndex, D)) + '.';
      } else whatNote.hidden = true;
      if (dark !== lastDark) { lastDark = dark; darkNum.textContent = fmtInt(dark); }
      if (rep !== lastReported) { lastReported = rep; repNum.textContent = fmtInt(rep); }
      if (two) {
        for (var c = 0; c < 3; c++) {
          var cn = upperBound(two.daysBy[c], two.daysBy[c].length, D);
          if (cn !== two.shown[c]) { two.shown[c] = cn; twoNums[c].textContent = fmtInt(cn); }
        }
      }
      syncScrub();
    }

    // Is outbreak i visible at time t? 1 = dark, 2 = reported and fading, 0 = no.
    function visibility(i, t, fade) {
      var s = model.start[i];
      if (s > t) return 0;
      var rep = s + model.eff[i];
      if (t < rep) return 1;
      return t - rep < fade ? 2 : 0;
    }

    function waitRing(i, days) {
      return rad[i] + base * Math.min(look.ringMax, look.ringGrowth * Math.sqrt(days));
    }

    // The haze is drawn small on its own canvas and stretched over the map,
    // which blurs it for free.
    function drawHaze(t, nDark, nFlash, nFade) {
      var s = 1 / AURA_SCALE, k, id, R, x, y;
      actx.setTransform(1, 0, 0, 1, 0, 0);
      actx.clearRect(0, 0, auraCanvas.width, auraCanvas.height);
      actx.imageSmoothingQuality = 'high';
      ctx.imageSmoothingQuality = 'high';
      if (look.ash > 0) {
        actx.globalAlpha = look.ash;
        for (k = 0; k < nDark; k++) {
          id = darkList[k];
          R = waitRing(id, t - model.start[id]) * look.ashSize * s;
          actx.drawImage(hazeAsh, px[id] * s - R, py[id] * s - R, 2 * R, 2 * R);
        }
      }
      var snap = reduced ? 0 : look.snap;
      for (k = 0; k < nFlash; k++) {
        id = flashList[k];
        var v = flashAfterSnap(id, t, snap);
        if (v < 0) {
          // Being reported: its grey haze is sucked into the mark, faster as it goes.
          if (!(look.ash > 0)) continue;
          var u = (t - model.start[id] - model.eff[id]) / tm.flash / snap;
          R = waitRing(id, model.eff[id]) * look.ashSize * (1 - u * u * u) * s;
          actx.globalAlpha = look.ash;
          actx.drawImage(hazeAsh, px[id] * s - R, py[id] * s - R, 2 * R, 2 * R);
        } else if (look.aura > 0) {
          // Just reported: the red haze swells out from it.
          R = rad[id] * look.auraSize * (0.6 + 0.4 * v) * s;
          actx.globalAlpha = look.aura;
          actx.drawImage(hazeRed, px[id] * s - R, py[id] * s - R, 2 * R, 2 * R);
        }
      }
      if (look.aura > 0) {
        for (k = 0; k < nFade; k++) {
          id = fadeList[k];
          actx.globalAlpha = look.aura * (fadeStep[k] + 0.5) / FADE_STEPS;
          R = rad[id] * look.auraSize * s;
          x = px[id] * s; y = py[id] * s;
          actx.drawImage(hazeRed, x - R, y - R, 2 * R, 2 * R);
        }
      }
      ctx.globalAlpha = 1;
      ctx.imageSmoothingEnabled = true;
      ctx.drawImage(auraCanvas, 0, 0, W, H);
    }

    // ---- "Beat the record"
    // One year of real outbreaks plays at a set speed. Tap a red mark (an outbreak
    // already under way that the public record has not listed yet) to spot it; the
    // score is the days between your tap and the day the record listed it.
    function showGameIntro() {
      if (!ready) return;
      pause();
      unpin();
      gameCard.innerHTML = '';
      gameCard.appendChild(el('h2', 'lp-game-title', 'Beat the record'));
      gameCard.appendChild(el('p', 'lp-game-text', 'A year of real outbreaks plays. Red marks have begun but have not been reported yet. Tap one before it turns grey.'));
      gameCard.appendChild(el('p', 'lp-game-text lp-game-muted', 'You score the days you were ahead of the record.'));
      var row = el('div', 'lp-game-actions');
      row.appendChild(button('Start', startGame));
      row.appendChild(button('Not now', function () { gameCard.hidden = true; }));
      row.firstChild.classList.add('lp-btn-primary');
      gameCard.appendChild(row);
      gameCard.hidden = false;
      row.firstChild.focus();
    }

    function startGame() {
      if (!ready) return;
      gameCard.hidden = true;
      if (compareOn) setCompare(false);
      if (isFinite(cap)) setCap(null);
      if (filter.disease >= 0 || filter.state >= 0) setFilter({ disease: null, state: null });
      if (focusPlace >= 0) focus(null);
      // A random full year that the record covers.
      civilFromDays(model.zero + model.firstStart, ymd);
      var y0 = ymd[0] + 1;
      civilFromDays(model.zero + Math.min(model.lastReport, darkFrom - 1) - GAME_DAYS, ymd);
      var y1 = Math.max(y0, ymd[0]);
      var year = y0 + Math.floor(Math.random() * (y1 - y0 + 1));
      var d0 = daysFromCivil(year, 1, 1) - model.zero;
      var began = upperBound(index.starts, index.n, d0 + GAME_DAYS - 1) - lowerBound(index.starts, index.n, d0);
      game = { year: year, start: d0, end: d0 + GAME_DAYS, score: 0, late: false, n: 0, began: began, done: false,
        speedBefore: speed };
      spotted = new Uint8Array(model.n);
      root.classList.add('lp-gaming');
      updateGameHud();
      speed = GAME_SPEED;
      clock = d0;
      lastNow = 0;
      hudDirty = true;
      play();
    }

    function updateGameHud() {
      gamePre.hidden = !(game.late && game.score);
      gameNum.textContent = fmtInt(game.score);
      gameLbl.textContent = game.score === 1 ? 'day ahead of the public record' : 'days ahead of the public record';
      gameSub.textContent = game.year + ' \u00b7 spotted ' + fmtInt(game.n);
    }

    function gameTap() {
      var t = clock;
      timing(look, speed, tm);
      windowFor(index, t, index.maxDelay + Math.ceil(tm.fade) + 1, win);
      var x = pointer.x * dpr, y = pointer.y * dpr, reach = (pointer.touch ? 18 : 10) * dpr;
      var best = -1, bestD = Infinity, bestVis = 0;
      for (var i = win[0]; i < win[1]; i++) {
        var id = index.ids[i], vis = visibility(id, t, tm.fade);
        if (!vis || spotted[id]) continue;
        var dx = px[id] - x, dy = py[id] - y, d2 = dx * dx + dy * dy, lim = rad[id] + reach;
        // a white mark wins over a red one under the same finger
        if (d2 <= lim * lim && (vis < bestVis || bestVis === 0 || (vis === bestVis && d2 < bestD))) { best = id; bestD = d2; bestVis = vis; }
      }
      if (best < 0) return;
      if (bestVis === 2) { toast('Already in the record', true); return; }
      var ahead = Math.max(1, Math.round(model.start[best] + model.delay[best] - t));   // against the real record
      spotted[best] = 1;
      game.n++;
      game.score += ahead;
      if (model.late[best]) game.late = true;
      updateGameHud();
      toast('+' + (model.late[best] ? 'at least ' : '') + plural(ahead, 'day', 'days'), false);
      requestDraw();
    }

    // A short note where the finger landed. It rises and fades (it only fades for reduced motion).
    function toast(text, quiet) {
      var tEl = el('div', 'lp-toast' + (quiet ? ' lp-toast-quiet' : ''), text);
      tEl.style.left = Math.round(pointer.x) + 'px';
      tEl.style.top = Math.round(pointer.y) + 'px';
      stage.appendChild(tEl);
      setTimeout(function () { if (tEl.parentNode) tEl.parentNode.removeChild(tEl); }, 900);
    }

    function endGame() {
      game.done = true;
      playing = false;
      syncControls();
      var best = 0, key = 'lagphase-beat-the-record-best';
      try { best = +(localStorage.getItem(key) || 0); } catch (e) { best = 0; }
      var isBest = game.score > best;
      if (isBest) { try { localStorage.setItem(key, String(game.score)); } catch (e) { /* private window */ } best = game.score; }
      gameCard.innerHTML = '';
      gameCard.appendChild(el('h2', 'lp-game-title', game.n ? (isBest ? 'Your best yet' : 'Round over') : 'The record won this one'));
      if (game.late && game.score) gameCard.appendChild(el('p', 'lp-game-pre', 'at least'));
      gameCard.appendChild(el('p', 'lp-game-big', fmtInt(game.score)));
      gameCard.appendChild(el('p', 'lp-game-text', game.n
        ? 'days ahead of the public record, from ' + plural(game.n, 'outbreak', 'outbreaks') + ' you spotted in ' + game.year + ', out of ' + fmtInt(game.began) + ' that began that year.'
        : 'You spotted none of the ' + fmtInt(game.began) + ' outbreaks that began in ' + game.year + ' before the record listed them.'));
      if (best > 0 && !isBest) gameCard.appendChild(el('p', 'lp-game-text lp-game-muted', 'Your best: ' + plural(best, 'day', 'days') + '.'));
      var row = el('div', 'lp-game-actions');
      row.appendChild(button('Play again', startGame));
      row.appendChild(button('Back to the map', leaveGame));
      row.firstChild.classList.add('lp-btn-primary');
      gameCard.appendChild(row);
      gameCard.hidden = false;
      row.firstChild.focus();
    }

    function leaveGame() {
      if (!game) return;
      var sp = game.speedBefore;
      game = null;
      spotted = null;
      gameCard.hidden = true;
      root.classList.remove('lp-gaming');
      setSpeed(sp);
      pause();
      hudDirty = true;
      requestDraw();
    }

    // Clip to the left of the compare divider. Returns true when a clip was pushed.
    function clipHappening() {
      if (!compareOn) return false;
      var sx = (splitFrac * W - camTx) / camS;
      ctx.save();
      ctx.beginPath();
      ctx.rect(-1e6, -1e6, sx + 1e6, 2e6);
      ctx.clip();
      return true;
    }

    // Progress 0..1 through the flare after the ring has shut, or -1 while it is still closing.
    function flashAfterSnap(i, t, snap) {
      var p = (t - model.start[i] - model.eff[i]) / tm.flash;
      var s = model.eff[i] >= look.ringStartDays ? snap : 0;
      if (p < s) return -1;
      return s < 1 ? (p - s) / (1 - s) : 1;
    }

    function drawMarks() {
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, W, H);
      ctx.setTransform(camS, 0, 0, camS, camTx, camTy);
      if (tintReady && clock >= darkFrom) {
        ctx.globalAlpha = Math.min(1, (clock - darkFrom) / 21);   // rises over the first three weeks of the dark stretch
        ctx.drawImage(tintCanvas, 0, 0);
        ctx.globalAlpha = 1;
      }
      if (index.n) drawOutbreaks();
      if (two) drawPress();
      drawFocus();
      ctx.globalAlpha = 1;
    }

    // ---- the press record (two-records view)
    // Verdict -> kind: 0 in both records (or in the record as another disease), 1 not in the
    // government record, 2 after the public record ends, 3 too recent to judge.
    var KIND_OF = { 'in both': 0, 'under another name': 0, 'not in the record': 1, 'after the record ends': 2, 'too recent to judge': 3 };
    var VERDICT_WORDS = {
      'in both': 'in both records', 'under another name': 'in the record, as another disease',
      'not in the record': 'not in the government record', 'too recent to judge': 'too recent to judge',
      'after the record ends': 'after the public record ends'
    };
    var LONG_MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
    function longDay(day) {
      civilFromDays(day + model.zero, ymd);
      return ymd[2] + ' ' + LONG_MONTHS[ymd[1] - 1] + ' ' + ymd[0];
    }

    function setupTwo(t) {
      if (!t || !t.outbreaks || !t.record_ends) throw new Error(opt.twoUrl + ' is missing the press record');
      var y0 = daysFromCivil(+t.year || 2026, 1, 1) - model.zero;
      var rs = parseISO(t.record_ends) - model.zero, mo = parseISO(t.made_on) - model.zero;
      // The government row each matched press outbreak was held against, by its case-file code.
      var byUid = {}, c = model.cols;
      if (c.ref >= 0) for (var i = 0; i < model.n; i++) {
        if (model.start[i] < y0 - 400) continue;
        var u = model.points[model.raw[i]][c.ref];
        if (u) byUid[u] = i;
      }
      var list = t.outbreaks.filter(function (o) { return o && o.first_press_date && isFinite(+o.lat) && isFinite(+o.lon) && o.verdict in KIND_OF; });
      list.sort(function (a, b) { return a.first_press_date < b.first_press_date ? -1 : a.first_press_date > b.first_press_date ? 1 : 0; });
      var n = list.length, last = rs;
      two = {
        list: list, n: n, y0: y0, rs: rs,
        day: new Int32Array(n), kind: new Uint8Array(n), gov: new Int32Array(n),
        x: new Float32Array(n), y: new Float32Array(n), r: new Float32Array(n),
        daysBy: [[], [], []], shown: [-1, -1, -1]
      };
      for (var k = 0; k < n; k++) {
        var o = list[k], d = parseISO(o.first_press_date) - model.zero, kd = KIND_OF[o.verdict];
        two.day[k] = d;
        two.kind[k] = kd;
        var rr = o.record_rows && o.record_rows[0];
        two.gov[k] = kd === 0 && rr && rr.uid in byUid ? byUid[rr.uid] : -1;
        if (kd < 3) two.daysBy[kd].push(d);
        if (d > last) last = d;
      }
      for (var b = 0; b < 3; b++) two.daysBy[b] = Int32Array.from(two.daysBy[b]);   // already in day order
      // The counts must end where the data's own totals do.
      var want = [(+t.in_both || 0) + (+t.under_another_name || 0), +t.not_in_the_record || 0, +t.after_the_record_ends || 0];
      for (b = 0; b < 3; b++) if (two.daysBy[b].length !== want[b] && typeof console !== 'undefined') {
        console.warn('Lag Phase map: press count ' + b + ' is ' + two.daysBy[b].length + ', two_records.json says ' + want[b]);
      }
      darkFrom = rs + 1;
      rangeStart = y0;
      endDay = isFinite(mo) ? Math.max(mo, last) : last + 2;   // the clock stops on the day the press record was made
      applyFilter();   // the government's outbreaks of the same year only
      darkBig.textContent = longDay(rs);
      darkBig.hidden = false;
      darkL1.textContent = 'The government’s public record ends on ' + longDay(rs) + '.';
      darkL2.textContent = 'The press record does not stop: ' + plural(+t.after_the_record_ends || 0, 'outbreak', 'outbreaks') +
        ' since then, ' + fmtInt(+t.cases_reported_after_the_record_ends || 0) + ' people reported ill.';
      darkL3.hidden = true;
      darkTint.hidden = true;
      darkLink.textContent = 'The two records, side by side';
      darkLink.href = 'two-records.html';
      marksCanvas.setAttribute('aria-label', 'Map of India in ' + (+t.year || 2026) + '. Government outbreaks appear as dots, red while not yet reported; outbreaks in the press record appear as rings on the day the news reported them.');
    }

    function placeTwo() {
      for (var k = 0; k < two.n; k++) {
        var o = two.list[k], g = two.gov[k];
        var cases = +o.cases_reported > 0 ? +o.cases_reported : 0;
        var r = base * (2.2 + Math.min(2, Math.sqrt(cases) / 8));
        if (g >= 0) {   // ring the government dot it matches
          two.x[k] = px[g];
          two.y[k] = py[g];
          r = Math.max(r, rad[g] + 3 * dpr);
        } else {
          two.x[k] = projectX(proj, +o.lon);
          two.y[k] = projectY(proj, +o.lat);
        }
        two.r[k] = r;
      }
    }

    var PRESS_IN = 0.7, PRESS_PING = 1.1;   // seconds: a ring settles onto its place; a ping runs out from it
    function drawPress() {
      var t = clock, n = upperBound(two.day, two.n, Math.floor(t)), sp = Math.max(1, speed);
      var k, kd, x, y, r, age, e, any;
      var live = playing && !reduced;   // arrivals animate only while playing: a paused or final frame shows every ring settled
      var STROKE = [pal.ink, pal.redHot, pal.white, pal.ink];
      var ALPHA = [0.5, 0.95, 0.9, 0.32];
      var WIDTH = [1, 1.8, 1.6, 1];
      // 1. The ping: a thin ring running outward as an outbreak that is not in the
      //    government record (or comes after its end) arrives.
      if (live) {
        for (k = 0; k < n; k++) {
          kd = two.kind[k];
          if (kd !== 1 && kd !== 2) continue;
          age = (t - two.day[k]) / sp;
          if (age >= PRESS_PING) continue;
          e = 1 - Math.pow(1 - age / PRESS_PING, 3);
          ctx.globalAlpha = 0.6 * (1 - age / PRESS_PING);
          ctx.strokeStyle = STROKE[kd];
          ctx.lineWidth = dpr;
          ctx.beginPath();
          ctx.arc(two.x[k], two.y[k], two.r[k] * (1 + 2.5 * e), 0, TAU);
          ctx.stroke();
        }
      }
      // 2. In both records: the government's dot stays at the ring's centre, grey (it was reported).
      ctx.fillStyle = pal.dim;
      ctx.globalAlpha = 0.85;
      any = false;
      ctx.beginPath();
      for (k = 0; k < n; k++) {
        if (two.kind[k] !== 0) continue;
        var g = two.gov[k], pr = g >= 0 ? Math.min(rad[g], base * 1.4) : base;
        ctx.moveTo(two.x[k] + pr, two.y[k]);
        ctx.arc(two.x[k], two.y[k], pr, 0, TAU);
        any = true;
      }
      if (any) ctx.fill();
      // 3. The rings: settled ones in one path per kind; arriving ones close in from wider.
      for (kd = 0; kd < 4; kd++) {
        ctx.strokeStyle = STROKE[kd];
        ctx.lineWidth = WIDTH[kd] * dpr;
        ctx.globalAlpha = ALPHA[kd];
        any = false;
        ctx.beginPath();
        for (k = 0; k < n; k++) {
          if (two.kind[k] !== kd) continue;
          age = (t - two.day[k]) / sp;
          if (age < PRESS_IN && live) continue;
          x = two.x[k]; y = two.y[k]; r = two.r[k];
          ctx.moveTo(x + r, y);
          ctx.arc(x, y, r, 0, TAU);
          any = true;
        }
        if (any) ctx.stroke();
        if (!live) continue;
        for (k = 0; k < n; k++) {
          if (two.kind[k] !== kd) continue;
          age = (t - two.day[k]) / sp;
          if (age >= PRESS_IN) continue;
          e = 1 - Math.pow(1 - age / PRESS_IN, 3);
          ctx.globalAlpha = ALPHA[kd] * Math.min(1, age / 0.2);
          ctx.beginPath();
          ctx.arc(two.x[k], two.y[k], two.r[k] * (1 + 1.4 * (1 - e)), 0, TAU);
          ctx.stroke();
        }
      }
      // 4. The ring under the pointer, or the pinned one.
      var h = hoverId - model.n;
      if (h >= 0 && h < two.n) {
        ctx.globalAlpha = 0.9;
        ctx.strokeStyle = pal.white;
        ctx.lineWidth = dpr;
        ctx.beginPath();
        ctx.arc(two.x[h], two.y[h], two.r[h] + 4 * dpr, 0, TAU);
        ctx.stroke();
      }
    }

    // The press outbreak under (x, y), as model.n + its place in the list, or -1.
    function hitPress(x, y) {
      var n = upperBound(two.day, two.n, Math.floor(clock)), best = -1, bestD = Infinity;
      var reach = (pointer.touch ? 12 : 5) * dpr;
      for (var k = 0; k < n; k++) {
        var dx = two.x[k] - x, dy = two.y[k] - y, d2 = dx * dx + dy * dy, lim = two.r[k] + reach;
        if (d2 <= lim * lim && d2 < bestD) { bestD = d2; best = k; }
      }
      return best < 0 ? -1 : model.n + best;
    }

    // The card for one press outbreak: where, what, as reported, the verdict, and the links.
    function showPressTip(k) {
      var o = two.list[k], rr = o.record_rows && o.record_rows[0];
      var lines = [
        (o.district || 'District not stated') + ', ' + (o.state || 'State not stated'),
        o.disease || 'Disease not stated'
      ];
      var counts = [];
      if (o.cases_reported != null) counts.push(plural(+o.cases_reported, 'person ill', 'people ill'));
      if (o.deaths_reported != null) counts.push(plural(+o.deaths_reported, 'death', 'deaths'));
      if (counts.length) lines.push(counts.join(' · ') + ', as reported');
      if (o.deaths_official != null && +o.deaths_official !== +o.deaths_reported) lines.push('Officials confirmed ' + plural(+o.deaths_official, 'death', 'deaths'));
      lines.push('In the news on ' + formatDay(two.day[k], model.zero));
      lines.push(VERDICT_WORDS[o.verdict]);
      if (two.kind[k] === 0 && rr && rr.uid) lines.push(String(rr.uid));
      tipText.textContent = lines.join('\n');
      if (o.first_press_url) {
        tipLink.href = o.first_press_url;
        tipLink.textContent = 'Open the news report';
        tipLink.hidden = false;
      } else { tipLink.removeAttribute('href'); tipLink.hidden = true; }
      if (two.kind[k] === 0 && rr && rr.url) {
        tipLink2.href = rr.url;
        tipLink2.textContent = 'Open the government report';
        tipLink2.hidden = false;
      } else { tipLink2.removeAttribute('href'); tipLink2.hidden = true; }
      tipHint.hidden = pinned >= 0;
      tip.classList.add('lp-tip-on');
    }

    function drawOutbreaks() {
      var t = clock;
      timing(look, speed, tm);
      windowFor(index, t, index.maxDelay + Math.ceil(tm.fade) + 1, win);
      var lo = win[0], hi = win[1], ids = index.ids, S = model.start, Dl = model.eff;
      var M = 24 * dpr, xMin = -M, xMax = W + M, yMin = -M, yMax = H + M;   // skip marks off the canvas (when zoomed in)
      var i, k, g, id, x, y, r, rep, age, since, nDark = 0, nFlash = 0, nFade = 0, step, any;

      // Sort what is visible into: still dark, being reported now, settling.
      for (i = lo; i < hi; i++) {
        id = ids[i];
        x = px[id]; y = py[id];
        if (x < xMin || x > xMax || y < yMin || y > yMax) continue;
        rep = S[id] + Dl[id];
        if (t < rep) { darkList[nDark++] = id; continue; }
        since = t - rep;
        if (since >= tm.fade) continue;
        if (since < tm.flash) { flashList[nFlash++] = id; continue; }
        var q = (since - tm.flash) / (tm.fade - tm.flash);
        fadeList[nFade] = id;
        fadeStep[nFade] = Math.min(FADE_STEPS - 1, ((1 - q) * (1 - q) * FADE_STEPS) | 0);
        nFade++;
      }

      // 0. The haze under everything: dull red where reports are landing,
      //    grey ash spreading round what is still waiting.
      if (look.aura > 0 || look.ash > 0) drawHaze(t, nDark, nFlash, nFade);

      // In compare mode the not-yet-reported marks show only left of the divider:
      // right of it is what the public record showed, which had none of them yet.
      var clipped = clipHappening();

      // 1. Not yet reported: red marks (they breathe only if LOOK.darkLow < darkHigh), in four groups out of step
      //    with each other so the map never pulses as one.
      ctx.fillStyle = pal.redHot;   // red means one thing: not (yet) in the government's record
      for (g = 0; g < 4; g++) {
        any = false;
        ctx.beginPath();
        for (k = 0; k < nDark; k++) {
          id = darkList[k];
          if ((id & 3) !== g) continue;
          x = px[id]; y = py[id]; r = rad[id];
          ctx.moveTo(x + r, y);
          ctx.arc(x, y, r, 0, TAU);
          any = true;
        }
        if (!any) continue;
        ctx.globalAlpha = reduced ? (look.darkLow + look.darkHigh) / 2
          : look.darkLow + (look.darkHigh - look.darkLow) * (0.5 + 0.5 * Math.sin(pulse + g * 1.5708));
        ctx.fill();
      }

      // 2. The longer one waits, the wider its faint ring, and the stronger
      //    once it has waited past two and six weeks.
      ctx.strokeStyle = pal.redHot;
      ctx.lineWidth = dpr;
      for (g = 0; g < 3; g++) {
        any = false;
        ctx.beginPath();
        for (k = 0; k < nDark; k++) {
          id = darkList[k];
          age = t - S[id];
          if (age < look.ringStartDays) continue;
          if ((age < RING_AGES[0] ? 0 : age < RING_AGES[1] ? 1 : 2) !== g) continue;
          x = px[id]; y = py[id]; r = waitRing(id, age);
          ctx.moveTo(x + r, y);
          ctx.arc(x, y, r, 0, TAU);
          any = true;
        }
        if (!any) continue;
        ctx.globalAlpha = Math.min(1, look.ringAlpha * RING_WEIGHT[g]);
        ctx.stroke();
      }
      if (clipped) ctx.restore();

      // 3. Reported, settling: dull red, fading, one path per opacity step
      //    (filled dot = delay measured, hollow ring = listed as late).
      ctx.fillStyle = pal.dim;
      ctx.strokeStyle = pal.dim;
      ctx.lineWidth = 1.4 * dpr;
      for (step = 0; step < FADE_STEPS; step++) {
        var alpha = 0.7 * look.litAlpha * (step + 0.5) / FADE_STEPS;   // reported marks stay quiet: red is for what is not yet reported
        for (var pass = 0; pass < 2; pass++) {
          var wantLate = pass === 1, any = false;
          ctx.beginPath();
          for (k = 0; k < nFade; k++) {
            if (fadeStep[k] !== step) continue;
            id = fadeList[k];
            if ((!two && model.late[id] === 1) !== wantLate) continue;   // the two-records view draws them all filled
            x = px[id]; y = py[id]; r = rad[id];
            ctx.moveTo(x + r, y);
            ctx.arc(x, y, r, 0, TAU);
            any = true;
          }
          if (!any) continue;
          ctx.globalAlpha = alpha;
          if (wantLate) ctx.stroke(); else ctx.fill();
        }
      }

      // 4. The report moment. An outbreak that waited closes its waiting ring
      //    onto itself, speeding up as it shuts; at the instant it shuts (or at
      //    once, for a short wait) a red glow blooms and the mark flares, then
      //    both settle into the dull red above.
      var snap = reduced ? 0 : look.snap;

      // 4a. Closing rings, still dark at the centre.
      ctx.strokeStyle = pal.redHot;
      ctx.lineWidth = 1.2 * dpr;
      for (step = 0; step < RING_STEPS; step++) {
        any = false;
        ctx.beginPath();
        for (k = 0; k < nFlash; k++) {
          id = flashList[k];
          if (Dl[id] < look.ringStartDays || snap <= 0) continue;
          var u = (t - S[id] - Dl[id]) / tm.flash / snap;
          if (u >= 1 || Math.min(RING_STEPS - 1, (u * RING_STEPS) | 0) !== step) continue;
          var r0 = waitRing(id, Dl[id]), rr = r0 + (rad[id] - r0) * u * u * u;
          x = px[id]; y = py[id];
          ctx.moveTo(x + rr, y);
          ctx.arc(x, y, rr, 0, TAU);
          any = true;
        }
        if (!any) continue;
        ctx.globalAlpha = 0.3 + 0.6 * (step + 0.5) / RING_STEPS;
        ctx.stroke();
      }
      clipped = clipHappening();
      ctx.fillStyle = pal.redHot;
      ctx.globalAlpha = look.darkHigh;
      any = false;
      ctx.beginPath();
      for (k = 0; k < nFlash; k++) {
        id = flashList[k];
        if (flashAfterSnap(id, t, snap) >= 0) continue;
        x = px[id]; y = py[id]; r = rad[id];
        ctx.moveTo(x + r, y);
        ctx.arc(x, y, r, 0, TAU);
        any = true;
      }
      if (any) ctx.fill();
      if (clipped) ctx.restore();

      // 4b. The glow, in opacity steps, under the flare. Added light, so reports
      //     landing together burn brighter.
      ctx.globalCompositeOperation = 'lighter';
      for (step = 0; step < RING_STEPS && !reduced && look.bloom > 0; step++) {
        any = false;
        for (k = 0; k < nFlash; k++) {
          id = flashList[k];
          var v = flashAfterSnap(id, t, snap);
          if (v < 0 || Math.min(RING_STEPS - 1, (v * RING_STEPS) | 0) !== step) continue;
          if (!any) { ctx.globalAlpha = look.bloomAlpha * Math.pow(1 - (step + 0.5) / RING_STEPS, 2); any = true; }
          var gs = rad[id] * look.bloom * (1 - 0.35 * v);
          ctx.drawImage(glow, px[id] - gs, py[id] - gs, 2 * gs, 2 * gs);
        }
      }
      ctx.globalCompositeOperation = 'source-over';

      // 4b'. The shockwave: a thin ring running outward from the moment of report,
      //      fast at first, thinning as it goes.
      ctx.strokeStyle = pal.ink;
      ctx.lineWidth = dpr;
      for (step = 0; step < RING_STEPS && !reduced && look.shock > 0; step++) {
        any = false;
        ctx.beginPath();
        for (k = 0; k < nFlash; k++) {
          id = flashList[k];
          var vs = flashAfterSnap(id, t, snap);
          if (vs < 0 || Math.min(RING_STEPS - 1, (vs * RING_STEPS) | 0) !== step) continue;
          var e = 1 - (1 - vs) * (1 - vs) * (1 - vs);
          var R2 = rad[id] + base * look.shock * e;
          x = px[id]; y = py[id];
          ctx.moveTo(x + R2, y);
          ctx.arc(x, y, R2, 0, TAU);
          any = true;
        }
        if (!any) continue;
        ctx.globalAlpha = look.shockAlpha * Math.pow(1 - (step + 0.5) / RING_STEPS, 1.5);
        ctx.stroke();
      }

      // 4c. The flare: grey, a little larger at first, shrinking to the mark's size.
      ctx.globalAlpha = 0.55;
      ctx.fillStyle = pal.ink;
      ctx.strokeStyle = pal.ink;
      ctx.lineWidth = 1.4 * dpr;
      for (var pass2 = 0; pass2 < 2; pass2++) {
        var late2 = pass2 === 1;
        any = false;
        ctx.beginPath();
        for (k = 0; k < nFlash; k++) {
          id = flashList[k];
          if ((!two && model.late[id] === 1) !== late2) continue;
          var v2 = flashAfterSnap(id, t, snap);
          if (v2 < 0) continue;
          var size = rad[id] * (1 + 0.6 * (1 - v2) * (1 - v2));
          x = px[id]; y = py[id];
          ctx.moveTo(x + size, y);
          ctx.arc(x, y, size, 0, TAU);
          any = true;
        }
        if (!any) continue;
        if (late2) ctx.stroke(); else ctx.fill();
      }

      // 4d. Outbreaks the player spotted ahead of the record: a grey ring that stays while the mark shows.
      if (game && spotted) {
        ctx.globalAlpha = 0.9;
        ctx.strokeStyle = pal.ink;
        ctx.lineWidth = 1.5 * dpr;
        any = false;
        ctx.beginPath();
        for (i = lo; i < hi; i++) {
          id = ids[i];
          if (!spotted[id] || !visibility(id, t, tm.fade)) continue;
          x = px[id]; y = py[id]; r = rad[id] + 5 * dpr;
          ctx.moveTo(x + r, y);
          ctx.arc(x, y, r, 0, TAU);
          any = true;
        }
        if (any) ctx.stroke();
      }

      // 5. The mark under the pointer, or the pinned one.
      if (hoverId >= 0 && hoverId < model.n && visibility(hoverId, t, tm.fade)) {
        ctx.globalAlpha = 0.9;
        ctx.strokeStyle = pal.ink;
        ctx.lineWidth = dpr;
        ctx.beginPath();
        ctx.arc(px[hoverId], py[hoverId], rad[hoverId] + 3 * dpr, 0, TAU);
        ctx.stroke();
      }
    }

    // A thin ring round the focused district.
    function drawFocus() {
      if (focusPlace < 0) return;
      var x = projectX(proj, focusLL[1]), y = projectY(proj, focusLL[0]);
      var r = Math.max(10 * dpr, 0.12 * proj.k);
      ctx.globalAlpha = 0.7;
      ctx.strokeStyle = pal.ink;
      ctx.lineWidth = dpr;
      ctx.beginPath();
      ctx.arc(x, y, r, 0, TAU);
      ctx.stroke();
    }

    // ---- hover, click and tap
    function hitTest(x, y) {
      var t = clock;
      timing(look, speed, tm);
      windowFor(index, t, index.maxDelay + Math.ceil(tm.fade) + 1, win);
      if (two) { var pr = hitPress(x, y); if (pr >= 0) return pr; }   // a press ring wins over the dot under it
      var best = -1, bestD = Infinity, ids = index.ids;
      var reach = (pointer.touch ? 14 : 7) * dpr;
      for (var i = win[0]; i < win[1]; i++) {
        var id = ids[i];
        var vis = visibility(id, t, tm.fade);
        if (!vis) continue;
        if (vis === 1 && compareOn && px[id] > (splitFrac * W - camTx) / camS) continue;
        var dx = px[id] - x, dy = py[id] - y, d2 = dx * dx + dy * dy;
        var lim = rad[id] + reach;
        if (d2 <= lim * lim && d2 < bestD) { bestD = d2; best = id; }
      }
      return best;
    }

    function updateHover() {
      var id = hitTest((pointer.x * dpr - camTx) / camS, (pointer.y * dpr - camTy) / camS);
      var D = Math.floor(clock);
      if (id !== hoverId || (id >= 0 && D !== tipDay)) {
        hoverId = id;
        if (id >= 0) showTip(id); else hideTip();
        if (!running()) requestDraw();
      }
      if (hoverId >= 0) placeTip(pointer.x, pointer.y);
    }

    function showTip(id) {
      var D = Math.floor(clock);
      tipDay = D;
      if (two && id >= model.n) { showPressTip(id - model.n); return; }
      tipLink2.hidden = true;
      tipText.textContent = caseFile(id, D);
      var src = sourceUrl(model, id, reportsMap);
      if (src) {
        tipLink.href = src.url;
        tipLink.textContent = 'Open the government report' + (src.page ? ', page ' + src.page : '');
        tipLink.hidden = false;
      } else {
        tipLink.removeAttribute('href');
        tipLink.hidden = true;
      }
      tipHint.hidden = pinned >= 0 || !src;
      tip.classList.add('lp-tip-on');
    }

    function hideTip() {
      tip.classList.remove('lp-tip-on', 'lp-tip-pinned');
    }

    function placeTip(px0, py0) {
      var tw = tip.offsetWidth, th = tip.offsetHeight;
      var x = px0 + 14, y = py0 + 14;
      if (x + tw > cssW - 8) x = px0 - tw - 14;
      if (y + th > cssH - 8) y = py0 - th - 14;
      tip.style.transform = 'translate(' + Math.round(Math.max(8, x)) + 'px,' + Math.round(Math.max(8, y)) + 'px)';
    }

    function pin(id) {
      pinned = id;
      hoverId = id;
      pinX = pointer.x;
      pinY = pointer.y;
      showTip(id);
      tip.classList.add('lp-tip-pinned');
      placeTip(pinX, pinY);
      requestDraw();
    }

    function unpin() {
      if (pinned < 0 && hoverId < 0) return;
      pinned = -1;
      hoverId = -1;
      hideTip();
      requestDraw();
    }

    // The case-file text for one outbreak.
    function caseFile(id, D) {
      var c = model.cols, p = model.points[model.raw[id]];
      var district = c.district >= 0 && p[c.district] ? String(p[c.district]) : 'District not stated';
      var state = model.state[id] >= 0 && model.states[model.state[id]] ? model.states[model.state[id]] : 'State not stated';
      var deaths = c.deaths >= 0 ? Math.max(0, Math.round(num(p[c.deaths]))) : null;
      var cases = Math.round(model.cases[id]);
      var d = model.delay[id];
      var lines = [
        district + ', ' + state,
        c.disease >= 0 ? diseaseName(model.diseases, model.disease[id]) : 'Disease not stated',
        plural(cases, 'case', 'cases') + (deaths != null ? ' · ' + plural(deaths, 'death', 'deaths') : ''),
        'started ' + formatDay(model.start[id], model.zero),
        model.late[id] ? 'delay at least ' + plural(d, 'day', 'days') + ' (listed as reported late)'
          : 'delay ' + plural(d, 'day', 'days')
      ];
      if (D < model.start[id] + d) lines.push('not yet reported: ' + plural(D - model.start[id], 'day', 'days') + ' so far');
      if (c.ref >= 0 && p[c.ref]) lines.push(String(p[c.ref]));
      if (model.centre[id]) lines.push('district not placed');
      return lines.join('\n');
    }

    function pointerAt(e) {
      var rect = stage.getBoundingClientRect();
      pointer.x = e.clientX - rect.left;
      pointer.y = e.clientY - rect.top;
    }

    function onMove(e) {
      if (!ready || e.pointerType === 'touch' || pinned >= 0 || game) return;
      if (tip.contains(e.target)) return;
      pointer.touch = false;
      pointer.inside = true;
      pointerAt(e);
      updateHover();
    }

    function onLeave(e) {
      if (e.pointerType === 'touch') return;
      pointer.inside = false;
      if (pinned < 0 && hoverId >= 0) { hoverId = -1; hideTip(); requestDraw(); }
    }

    function onDown(e) { lastPointerType = e.pointerType || 'mouse'; }

    // Click or tap a mark to pin its case file (with the report link); anywhere else to close it.
    function onClick(e) {
      if (!ready || tip.contains(e.target) || splitEl.contains(e.target) || gameCard.contains(e.target)) return;
      if (game && !game.done) { pointer.touch = lastPointerType === 'touch'; pointerAt(e); gameTap(); return; }
      pointer.touch = lastPointerType === 'touch';
      pointerAt(e);
      var id = hitTest((pointer.x * dpr - camTx) / camS, (pointer.y * dpr - camTy) / camS);
      if (id >= 0) pin(id); else unpin();
    }

    // ---- keys, visibility, resizing
    function onKey(e) {
      if (e.key === 'Escape' && pinned >= 0) { unpin(); return; }
      if (e.key === 'Escape' && game) { leaveGame(); return; }
      if ((e.key === 'c' || e.key === 'C') && opt.globalKeys && ready && !two && !e.ctrlKey && !e.metaKey && !e.altKey) {
        var tg0 = e.target && e.target.tagName;
        if (tg0 !== 'INPUT' && tg0 !== 'SELECT' && tg0 !== 'TEXTAREA') { setCompare(!compareOn); return; }
      }
      if (e.key !== ' ' && e.code !== 'Space') return;
      if (e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey) return;
      var tg = e.target, tag = tg && tg.tagName;
      if (tag === 'SELECT' || tag === 'TEXTAREA' || tag === 'BUTTON' || tag === 'A' || (tg && tg.isContentEditable)) return;
      if (tag === 'INPUT' && tg.type !== 'range') return;
      if (!opt.globalKeys && !root.contains(tg)) return;
      e.preventDefault();
      toggle();
    }

    function onVisibility() {
      hidden = document.hidden;
      lastNow = 0;
      if (!hidden) ensureLoop();
    }

    var resizeQueued = false;
    function queueResize() {
      if (resizeQueued) return;
      resizeQueued = true;
      requestAnimationFrame(function () { resizeQueued = false; resize(); });
    }

    stage.addEventListener('pointermove', onMove);
    stage.addEventListener('pointerleave', onLeave);
    stage.addEventListener('pointerdown', onDown);
    stage.addEventListener('click', onClick);
    document.addEventListener('keydown', onKey);
    document.addEventListener('visibilitychange', onVisibility);
    var ro = null, io = null;
    if (typeof ResizeObserver !== 'undefined') { ro = new ResizeObserver(queueResize); ro.observe(stage); }
    else window.addEventListener('resize', queueResize);
    // The big count's font changes the title card's size once it arrives: fit the map again.
    if (document.fonts && document.fonts.ready) document.fonts.ready.then(function () { if (!destroyed) queueResize(); });
    window.addEventListener('resize', queueResize);   // also catches a move to a screen with a different pixel density
    if (typeof IntersectionObserver !== 'undefined') {
      io = new IntersectionObserver(function (entries) {
        offscreen = !entries[entries.length - 1].isIntersecting;
        lastNow = 0;
        if (!offscreen) ensureLoop();
      });
      io.observe(root);
    }

    // ---- controller
    function toDay(v) {
      if (v instanceof Date) return Math.floor(v.getTime() / 86400000) - model.zero;
      if (typeof v === 'number') return v;
      return parseISO(v) - model.zero;
    }

    function clampDay(d) {
      return isFinite(d) ? Math.min(Math.max(d, rangeStart), endDay) : clock;
    }

    function play() {
      if (ready && !opt.loop && clock >= endDay) clock = loopStart;
      playing = true;
      lastNow = 0;
      syncControls();
      wake();
      ensureLoop();
    }

    function pause() {
      playing = false;
      syncControls();
      wake();
      requestDraw();
    }

    function toggle() { if (playing) pause(); else play(); }

    function seek(v) {
      if (!ready) { pendingSeek = v; return; }
      clock = clampDay(toDay(v));
      lastNow = 0;
      hudDirty = true;
      requestDraw();
    }

    function setSpeed(v) {
      v = +v;
      if (!(v > 0)) return;
      speed = v;
      if (speedSel && !speedSel.querySelector('option[value="' + v + '"]')) option(speedSel, v, fmtInt(v) + ' days a second');
      syncControls();
      requestDraw();
    }

    function resolveFilterValue(v, list, isDisease) {
      if (v == null || v === 'all' || v === '') return -1;
      if (typeof v === 'number') return v >= 0 && v < list.length ? v : -1;
      var i = list.indexOf(v);
      if (i < 0 && isDisease && v === 'Not stated') i = list.indexOf('');
      return i;
    }

    function applyFilter() {
      var fd = filter.disease, fs = filter.state, y0 = two ? two.y0 : -Infinity;
      var keep = fd < 0 && fs < 0 && !two ? null : function (i) {
        return model.start[i] >= y0 && (fd < 0 || model.disease[i] === fd) && (fs < 0 || model.state[i] === fs);
      };
      index = buildIndex(model, keep, model.eff);
      realIndex = isFinite(cap) ? buildIndex(model, keep, model.delay) : index;
    }

    function capWords(c) { return isFinite(c) ? 'Within ' + plural(c, 'day', 'days') : 'Real delays'; }

    // "What if every report took at most N days?" The map redraws with every delay capped at N;
    // the count shows the real number beside it. Infinity restores the real record.
    function setCap(c) {
      c = c == null || !(c > 0) ? Infinity : +c;
      cap = c;
      if (!ready) return;
      for (var i = 0; i < model.n; i++) model.eff[i] = model.delay[i] < c ? model.delay[i] : c;
      applyFilter();
      lastDark = lastReported = -1;
      hudDirty = true;
      syncControls();
      requestDraw();
    }

    function setCompare(on) {
      compareOn = !!on;
      if (compareOn && proj) splitFrac = Math.min(0.9, Math.max(0.1, proj.cx / W));   // start at the middle of India
      splitEl.hidden = !compareOn;
      placeSplit();
      syncControls();
      requestDraw();
    }

    function placeSplit() {
      splitEl.style.left = (splitFrac * 100).toFixed(3) + '%';
      splitHandle.setAttribute('aria-valuenow', String(Math.round(splitFrac * 100)));
    }

    function moveSplit(frac) {
      splitFrac = Math.min(0.98, Math.max(0.02, frac));
      placeSplit();
      requestDraw();
    }

    var splitDrag = false;
    splitEl.addEventListener('pointerdown', function (e) {
      splitDrag = true;
      try { splitEl.setPointerCapture(e.pointerId); } catch (err) { /* older browsers */ }
      e.preventDefault();
    });
    splitEl.addEventListener('pointermove', function (e) {
      if (!splitDrag) return;
      var r = stage.getBoundingClientRect();
      moveSplit((e.clientX - r.left) / r.width);
    });
    function endSplitDrag() { splitDrag = false; }
    splitEl.addEventListener('pointerup', endSplitDrag);
    splitEl.addEventListener('pointercancel', endSplitDrag);
    splitHandle.addEventListener('keydown', function (e) {
      var step = e.shiftKey ? 0.1 : 0.02;
      if (e.key === 'ArrowLeft') moveSplit(splitFrac - step);
      else if (e.key === 'ArrowRight') moveSplit(splitFrac + step);
      else if (e.key === 'Home') moveSplit(0);
      else if (e.key === 'End') moveSplit(1);
      else return;
      e.preventDefault();
    });

    function setFilter(f) {
      f = f || {};
      if (!ready) {   // remember it until the lists are known
        pendingFilter = pendingFilter || {};
        if ('disease' in f) pendingFilter.disease = f.disease;
        if ('state' in f) pendingFilter.state = f.state;
        return;
      }
      if ('disease' in f) filter.disease = resolveFilterValue(f.disease, model.diseases, true);
      if ('state' in f) filter.state = resolveFilterValue(f.state, model.states, false);
      applyFilter();
      pinned = -1;
      hoverId = -1;
      hideTip();
      lastDark = lastReported = -1;
      hudDirty = true;
      drawOutline();
      syncControls();
      requestDraw();
    }

    // Returns false when the place is not found.
    function setFocusPlace(v) {
      var i = v == null || v === '' ? -1 : findPlace(model, v);
      if (i >= 0 && !placeLatLon(model, i, ll)) i = -1;
      focusPlace = i;
      if (i >= 0) {
        focusLL[0] = ll[0];
        focusLL[1] = ll[1];
        var pl = model.places[i];
        focusTag.textContent = pl.name + ', ' + pl.state;
      }
      focusTag.hidden = i < 0;
      return i >= 0 || v == null || v === '';
    }

    function focus(v) {
      if (!ready) { pendingFocus = v; return true; }
      var ok = setFocusPlace(v);
      if (!ok && typeof console !== 'undefined') console.warn('Lag Phase map: no single district matches', v);
      pinned = -1;
      hoverId = -1;
      hideTip();
      if (focusPlace >= 0) { camS = 1; camTx = camTy = 0; }   // a focused district holds still
      syncControls();
      resize();
      return ok;
    }

    function setBlindspot(on) {
      blindOn = !!on;
      blindRow.hidden = !blindOn;
      syncControls();
      if (!ready) return;
      if (blindOn && !blind) {
        if (blindLoading) return;
        blindLoading = true;
        getJSON(opt.blindspotUrl).then(function (b) {
          blind = b;
          blindLoading = false;
          if (!destroyed && blindOn) drawOutline();
        }).catch(function (err) {
          blindLoading = false;
          blindOn = false;
          blindRow.hidden = true;
          syncControls();
          if (typeof console !== 'undefined') console.warn(err);
        });
        return;
      }
      drawOutline();
    }

    // The dark stretch: from the day after the public record ends to the day the
    // estimate was made. The clock runs on with no new marks; the count gives way
    // to the estimate. Every number and date comes from nowcast.json.
    function applyNowcast() {
      var n = nowcast, rs = parseISO(n.record_ends) - model.zero, mo = parseISO(n.made_on) - model.zero;
      if (!isFinite(rs) || !isFinite(mo) || !(mo > rs) || n.estimate == null) return;
      var lr = n.likely_range || [];
      darkFrom = rs + 1;
      endDay = Math.max(endDay, mo);
      if (scrub) scrub.max = String(endDay);
      darkL1.textContent = 'After ' + formatDay(rs, model.zero) + ' the public record is dark.';
      darkL2.textContent = 'About ' + fmtInt(n.estimate) + ' outbreaks have probably begun since.';
      darkL3.textContent = lr.length === 2 ? 'Likely between ' + fmtInt(lr[0]) + ' and ' + fmtInt(lr[1]) + '.' : '';
      darkL3.hidden = lr.length !== 2;
      darkTint.hidden = !(n.states && n.states.length);
      drawTint();
      hudDirty = true;
      requestDraw();
    }

    // A very faint red by state, stronger where more are estimated. Drawn once per fit.
    function drawTint() {
      tintReady = false;
      if (!nowcast || !nowcast.states || !nowcast.states.length || !proj) return;
      tintCanvas.width = W;
      tintCanvas.height = H;
      tctx.setTransform(1, 0, 0, 1, 0, 0);
      tctx.clearRect(0, 0, W, H);
      var list = nowcast.states, max = 0, i;
      for (i = 0; i < list.length; i++) if (+list[i].estimate > max) max = +list[i].estimate;
      if (!(max > 0)) return;
      tctx.fillStyle = pal.red;
      for (i = 0; i < list.length; i++) {
        var f = featureByName[list[i].state], v = +list[i].estimate;
        if (!f || !(v > 0)) continue;
        tctx.globalAlpha = 0.05 + 0.25 * v / max;
        tctx.beginPath();
        traceFeature(tctx, f);
        tctx.fill('evenodd');
      }
      tctx.globalAlpha = 1;
      tintReady = true;
    }

    // A still of the map exactly as drawn, at full drawing resolution (two to
    // three times the screen), with the date, the counters, the legend and a
    // focused district's name written in. Resolves to a PNG Blob.
    function snapshot() {
      if (!ready) return Promise.reject(new Error('the map has not loaded yet'));
      render();
      var c = document.createElement('canvas');
      c.width = W;
      c.height = H;
      var g = c.getContext('2d');
      g.fillStyle = pal.bg;
      g.fillRect(0, 0, W, H);
      g.drawImage(outlineCanvas, 0, 0);
      g.drawImage(marksCanvas, 0, 0);

      var bgRGB = rgbOf(pal.bg, FALLBACK.bg);   // the same soft vignette as on screen
      var vg = g.createRadialGradient(W / 2, H * 0.55, Math.min(W, H) * 0.4, W / 2, H * 0.55, Math.hypot(W, H) * 0.6);
      vg.addColorStop(0, rgba(bgRGB, 0));
      vg.addColorStop(1, rgba(bgRGB, 0.7));
      g.fillStyle = vg;
      g.fillRect(0, 0, W, H);

      var base0 = stage.getBoundingClientRect();
      if (opt.hud) writeText(g, hud, base0);
      if (opt.legend && (!inDark || two)) {
        writeText(g, legend, base0);
        var sw = legend.querySelectorAll('.lp-swatch');
        for (var i = 0; i < sw.length; i++) {
          if (sw[i].offsetParent === null || sw[i].classList.contains('lp-ring')) continue;   // hidden row; rings below
          var r = sw[i].getBoundingClientRect(), cx = (r.left + r.width / 2 - base0.left) * dpr, cy = (r.top + r.height / 2 - base0.top) * dpr;
          var rr = r.width / 2 * dpr, cls = sw[i].className;
          g.beginPath();
          g.arc(cx, cy, cls.indexOf('lp-swatch-late') >= 0 ? rr - 0.75 * dpr : rr, 0, TAU);
          var scs = getComputedStyle(sw[i]);
          g.globalAlpha = +scs.opacity || 1;
          if (cls.indexOf('lp-swatch-late') >= 0) { g.strokeStyle = scs.borderTopColor; g.lineWidth = 1.5 * dpr; g.stroke(); }
          else { g.fillStyle = scs.backgroundColor; g.fill(); }
          g.globalAlpha = 1;
        }
      }
      // The press-record ring keys beside the counts and in the legend, in their own colours.
      var rings = stage.querySelectorAll('.lp-ring');
      for (var q = 0; q < rings.length; q++) {
        if (rings[q].offsetParent === null) continue;
        var rc = rings[q].getBoundingClientRect(), rs2 = getComputedStyle(rings[q]);
        var bw = parseFloat(rs2.borderTopWidth) || 1;
        g.globalAlpha = +rs2.opacity || 1;
        g.strokeStyle = rs2.borderTopColor;
        g.lineWidth = bw * dpr;
        g.beginPath();
        g.arc((rc.left + rc.width / 2 - base0.left) * dpr, (rc.top + rc.height / 2 - base0.top) * dpr, (rc.width / 2 - bw / 2) * dpr, 0, TAU);
        g.stroke();
        if (rings[q].classList.contains('lp-ring-0')) {
          g.fillStyle = getComputedStyle(rings[q], '::after').backgroundColor;
          g.beginPath();
          g.arc((rc.left + rc.width / 2 - base0.left) * dpr, (rc.top + rc.height / 2 - base0.top) * dpr, rc.width / 6 * dpr, 0, TAU);
          g.fill();
        }
        g.globalAlpha = 1;
      }
      if (!focusTag.hidden) writeText(g, focusTag, base0);
      if (compareOn) {
        var sx = splitFrac * W;
        g.globalAlpha = 0.6;
        g.strokeStyle = pal.white;
        g.lineWidth = dpr;
        g.beginPath();
        g.moveTo(sx, 0);
        g.lineTo(sx, H);
        g.stroke();
        g.globalAlpha = 1;
        writeText(g, splitEl, base0);
      }
      return new Promise(function (resolve, reject) {
        c.toBlob(function (b) { if (b) resolve(b); else reject(new Error('the browser could not make the image')); }, 'image/png');
      });
    }

    // Writes every word inside node onto g where it sits on screen, in its own font and colour.
    function writeText(g, node, base0) {
      var walker = document.createTreeWalker(node, NodeFilter.SHOW_TEXT, null);
      var range = document.createRange(), t;
      g.textBaseline = 'alphabetic';
      while ((t = walker.nextNode())) {
        var parent = t.parentElement;
        if (!parent || parent.offsetParent === null) continue;
        var cs = getComputedStyle(parent);
        if (cs.visibility !== 'visible') continue;   // held space, not shown (the two-records closing lines before the record ends)
        g.font = cs.fontStyle + ' ' + cs.fontWeight + ' ' + (parseFloat(cs.fontSize) * dpr) + 'px ' + cs.fontFamily;
        g.fillStyle = cs.color;
        var ls = parseFloat(cs.letterSpacing);
        if ('letterSpacing' in g) g.letterSpacing = (isFinite(ls) ? ls * dpr : 0) + 'px';
        var text = cs.textTransform === 'uppercase' ? t.textContent.toUpperCase() : t.textContent, re = /\S+/g, m;
        while ((m = re.exec(text))) {
          range.setStart(t, m.index);
          range.setEnd(t, m.index + m[0].length);
          var r = range.getBoundingClientRect();
          if (!r.width) continue;
          var mt = g.measureText(m[0]);
          var asc = mt.fontBoundingBoxAscent || parseFloat(cs.fontSize) * dpr * 0.8;
          var desc = mt.fontBoundingBoxDescent || parseFloat(cs.fontSize) * dpr * 0.2;
          var y = (r.top - base0.top) * dpr + (r.height * dpr - asc - desc) / 2 + asc;
          g.fillText(m[0], (r.left - base0.left) * dpr, y);
        }
      }
      if ('letterSpacing' in g) g.letterSpacing = '0px';
    }

    function getState() {
      if (!ready) return { ready: false, playing: playing, speed: speed };
      var D = Math.floor(clock);
      return {
        ready: true, playing: playing, speed: speed, day: D, date: isoDay(D, model.zero),
        dark: darkOn(index, D), reported: reportedBy(index, D), focus: focusPlace, blindspot: blindOn,
        recordDark: D >= darkFrom, end: isoDay(endDay, model.zero),
        cap: isFinite(cap) ? cap : null, compare: compareOn ? splitFrac : null
      };
    }

    function destroy() {
      destroyed = true;
      if (rafId) cancelAnimationFrame(rafId);
      rafId = 0;
      document.removeEventListener('keydown', onKey);
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('resize', queueResize);
      if (ro) ro.disconnect();
      if (io) io.disconnect();
      while (root.firstChild) root.removeChild(root.firstChild);
      root.classList.remove('lp-map', 'lp-clean', 'lp-compact', 'lp-ready');
    }

    return {
      play: play, pause: pause, toggle: toggle, seek: seek, setSpeed: setSpeed,
      setFilter: setFilter, focus: focus, setBlindspot: setBlindspot, snapshot: snapshot,
      setCap: setCap, setCompare: setCompare, game: showGameIntro,
      destroy: destroy, getState: getState
    };
  }

  // ----------------------------------------------------------------- exports

  var core = {
    LOOK: LOOK, daysFromCivil: daysFromCivil, civilFromDays: civilFromDays, parseISO: parseISO,
    formatDay: formatDay, isoDay: isoDay, lowerBound: lowerBound, upperBound: upperBound,
    hash32: hash32, spreadPoint: spreadPoint, boundsOf: boundsOf, stateRadii: stateRadii,
    fitProjection: fitProjection, centreOn: centreOn, projectX: projectX, projectY: projectY,
    buildModel: buildModel, buildIndex: buildIndex, darkOn: darkOn, reportedBy: reportedBy,
    windowFor: windowFor, timing: timing, findPlace: findPlace, placeLatLon: placeLatLon,
    sourceUrl: sourceUrl
  };

  if (typeof module === 'object' && module.exports) module.exports = core;
  if (typeof window !== 'undefined') {
    window.mountMap = mountMap;
    window.LagPhaseMap = core;
  }
})();
