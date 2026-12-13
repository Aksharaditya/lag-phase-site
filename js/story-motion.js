/*
  Lag Phase story page: extra motion by the Animations chat. Load after story.js.

  Two things. (1) The Two records screens at the top of the page: parts come up one after
  another and big numbers climb, the first time each screen is seen (see below).
  (2) The bars that the page's own motion does not already grow
  (the year-by-year chart, the before-and-after chart, the slowest states and
  the longer-it-waited chart)
  grow into place, one after another, the first time each comes into view, so
  a ranking or a change over the years is seen happening rather than all at once.
  The same curve and timing as the page's other bars (story.css: --ease, 1.2s,
  0.4s in). Runs once per chart, never loops, and is off for reduced motion.

  Needs these to stay as they are (story.js and index.html):
    #years-chart with .b-late and .b-on (its bars, drawn as paths)
    .ba-plot with rect.before, rect.since, line.cut and its text labels
    #slow-list with .track span (each row's bar)
    #waited-chart with .step-bar (anchored to the bottom) and .step-v (its value)
*/
(function () {
  'use strict';

  var reduce = !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  if (reduce || !('IntersectionObserver' in window)) return;

  document.documentElement.classList.add('lp-sm');

  var BARS = '.b-late, .b-on, rect.before, rect.since, .track span, .step-bar';
  var GROW = 1200;         // ms for one bar to grow (story-motion.css, and story.css's own bars)
  var LEAD = 400;          // ms before the first bar, while the screen finishes fading in
  var SPREAD = 700;        // ms over which the starts of a long run of bars are spread
  var STEP = 60;           // ms between bars in a short run

  // Each bar starts a little after the one before it, in the order they are drawn.
  function start(box) {
    var bars = box.querySelectorAll(BARS);
    var step = bars.length > 1 ? Math.min(STEP, SPREAD / (bars.length - 1)) : 0;
    for (var i = 0; i < bars.length; i++) bars[i].style.transitionDelay = Math.round(LEAD + i * step) + 'ms';
    box.style.setProperty('--sm-after', Math.round(LEAD + (bars.length - 1) * step + GROW * 0.5) + 'ms');
    // Two frames, so the folded state is painted before the bars are let go.
    requestAnimationFrame(function () {
      requestAnimationFrame(function () { box.classList.add('sm-in'); });
    });
  }

  // When the chart is drawn after it is already in view, wait for its bars.
  function whenDrawn(box, fn) {
    if (box.querySelector(BARS)) { fn(); return; }
    var mo = new MutationObserver(function () {
      if (!box.querySelector(BARS)) return;
      mo.disconnect();
      fn();
    });
    mo.observe(box, { childList: true, subtree: true });
  }

  function arm(box) {
    if (!box) return;
    box.classList.add('sm-wait');
    var io = new IntersectionObserver(function (entries) {
      if (!entries[entries.length - 1].isIntersecting) return;
      io.disconnect();
      whenDrawn(box, function () { start(box); });
    }, { threshold: 0.35 });
    io.observe(box);
  }

  // ---- The Two records screens on the front page (index.html: .tr-case, .tr-one, .tr-deaths,
  // .tr-after, .tr-count; js/front.js fills their numbers). The first time a screen is seen,
  // its label, number, sentence and links come up one after another, and its big numbers
  // climb from zero to the value front.js wrote. A red number (what the government's record
  // holds, or lacks) climbs last, after the others have landed, so the gap is seen opening.
  // Each number ends on front.js's own text, character for character.
  // Also the year screen, the three instruments, the old story's title and its map screen.
  var SCREENS = '.tr-year, #tr-photos, #tr-fix, .tr-case, .tr-one, .tr-deaths, .tr-after, .tr-count, #front .tr-screen, section#title, section.map-screen';
  var NUMS = '.tr-huge, .two-n';
  var RISE_GAPS = [0, 130, 240, 330, 400, 460, 510];   // ms: each part a little after the last, gaps closing
  var PAPER_GAP = 450;     // ms between the two pieces of paper on the Indore screen
  var PAPER_LAND = 700;    // ms for one to land
  var CLIMB = 1100;        // ms for a number to climb
  var RED_AFTER = 250;     // ms after the other numbers land before a red one starts
  var RED_CLIMB = 900;

  function isRed(n) { return n.classList.contains('red') || !!(n.parentElement && n.parentElement.closest('.red')); }

  // Waits until front.js has written a number into el (it starts as an ellipsis).
  function whenFilled(el, fn) {
    if (/\d/.test(el.textContent)) { fn(); return; }
    var mo = new MutationObserver(function () {
      if (!/\d/.test(el.textContent)) return;
      mo.disconnect();
      fn();
    });
    mo.observe(el, { childList: true, characterData: true, subtree: true });
  }

  function climb(el, delay, dur) {
    whenFilled(el, function () {
      var final = el.textContent;
      var m = /^(\D*?)([\d,]+)(.*)$/.exec(final);
      var to = m ? +m[2].replace(/,/g, '') : NaN;
      if (!(to > 0)) return;   // nothing to climb (a dash, or zero)
      var fmt = function (v) { return m[1] + v.toLocaleString('en-IN') + m[3]; };
      el.textContent = fmt(0);
      setTimeout(function () {
        var t0 = null;
        function step(t) {
          if (t0 == null) t0 = t;
          var p = Math.min(1, (t - t0) / dur), e = 1 - Math.pow(1 - p, 3);   // fast, then settling
          if (p < 1) { el.textContent = fmt(Math.round(to * e)); requestAnimationFrame(step); }
          else el.textContent = final;   // front.js's own text, exactly
        }
        requestAnimationFrame(step);
      }, delay);
    });
  }

  function showScreen(scr) {
    var parts = scr.children, at = 0, lastPlain = 0;
    for (var i = 0; i < parts.length; i++) {
      at += RISE_GAPS[Math.min(i, RISE_GAPS.length - 1)] - (i ? RISE_GAPS[Math.min(i - 1, RISE_GAPS.length - 1)] : 0);
      parts[i].style.transitionDelay = at + 'ms';
      parts[i].setAttribute('data-sm-at', at);
    }
    // Indore: the news clipping lands, then the government's row; the numbers wait for both.
    var hold = 0, pair = scr.querySelector('.case-pair');
    if (pair) {
      var pairAt = +(pair.getAttribute('data-sm-at') || 0), cuts = pair.querySelectorAll('.case-cut');
      for (var c = 0; c < cuts.length; c++) cuts[c].style.transitionDelay = (pairAt + 150 + c * PAPER_GAP) + 'ms';
      hold = pairAt + 150 + (cuts.length - 1) * PAPER_GAP + PAPER_LAND;
      var ring = pair.querySelector('.case-ring');
      if (ring) ring.style.transitionDelay = (hold + CLIMB + RED_AFTER + 200) + 'ms';
    }
    // Plain numbers climb as their line arrives; red ones wait for them to land.
    var nums = scr.querySelectorAll(NUMS), reds = [];
    for (var j = 0; j < nums.length; j++) {
      var part = nums[j];
      while (part.parentElement && part.parentElement !== scr) part = part.parentElement;
      var d = Math.max(+(part.getAttribute('data-sm-at') || 0) + 150, hold);
      if (isRed(nums[j])) { reds.push([nums[j], d]); continue; }
      climb(nums[j], d, CLIMB);
      lastPlain = Math.max(lastPlain, d + CLIMB);
    }
    for (var k = 0; k < reds.length; k++) climb(reds[k][0], Math.max(reds[k][1], lastPlain + RED_AFTER), RED_CLIMB);
    requestAnimationFrame(function () {
      requestAnimationFrame(function () { scr.classList.add('sm-in'); });
    });
  }

  function armScreen(scr) {
    scr.classList.add('sm-screen');
    var io = new IntersectionObserver(function (entries) {
      if (!entries[entries.length - 1].isIntersecting) return;
      io.disconnect();
      showScreen(scr);
    }, { threshold: 0.3 });
    io.observe(scr);
  }

  // ---- The old story's screens (.screen): js/site.js brings each direct part in as it is seen.
  // Where a part holds several blocks (a list, a quote and its source, a row of numbers), its
  // blocks follow it one after another, so every screen comes in piece by piece.
  function subStagger() {
    var parts = document.querySelectorAll('section.screen > [data-reveal]');
    for (var i = 0; i < parts.length; i++) {
      var p = parts[i], kids = p.children;
      if (p.tagName === 'FIGURE' || kids.length < 2) continue;   // charts have their own motion
      var base = parseFloat(p.style.transitionDelay) || 0;
      for (var k = 0; k < kids.length && k < 14; k++) {
        if (kids[k].tagName === 'TEMPLATE') continue;
        kids[k].classList.add('sm-sub');
        kids[k].style.transitionDelay = Math.round(base + 120 + Math.min(k, 9) * 70) + 'ms';
      }
    }
  }

  // ---- The opening screen: alive the moment the page loads. The headline arrives line by line,
  // then the label, the sentence and the cue (story-motion.css), over faint red points that
  // appear and ring out across the dark, like outbreaks being noticed. The points stop while
  // the screen is out of view.
  var TITLE_AFTER = 1900;   // ms: the headline arrives once the tiles, letters and cards are in
  function openTitle() {
    var t = document.querySelector('.tr-title');
    if (!t) return;
    var h = t.querySelector('.tr-claim');
    if (h && !h.querySelector('.sm-w')) {
      var walker = document.createTreeWalker(h, NodeFilter.SHOW_TEXT, null), texts = [], n;
      while ((n = walker.nextNode())) texts.push(n);
      texts.forEach(function (node) {
        var frag = document.createDocumentFragment();
        node.textContent.split(/(\s+)/).forEach(function (w) {
          if (!w) return;
          if (/^\s+$/.test(w)) { frag.appendChild(document.createTextNode(w)); return; }
          var o = document.createElement('span');
          o.className = 'sm-w';
          o.textContent = w;
          frag.appendChild(o);
        });
        node.parentNode.replaceChild(frag, node);
      });
      // One line after another: words on the same line share a start, a hair apart.
      var words = h.querySelectorAll('.sm-w'), top = null, line = -1, inLine = 0;
      for (var i = 0; i < words.length; i++) {
        var y = words[i].offsetTop;
        if (top === null || Math.abs(y - top) > 4) { top = y; line++; inLine = 0; }
        words[i].style.animationDelay = (TITLE_AFTER + line * 170 + inLine * 22) + 'ms';   // after the tiles (below)
        inLine++;
      }
    }
    t.classList.add('sm-open');
  }

  function ready() {
    openTitle();
    var screens = document.querySelectorAll(SCREENS);
    for (var s = 0; s < screens.length; s++) armScreen(screens[s]);
    // The lists are filled once the data arrives, so look again a little later (it is cheap and idempotent).
    subStagger();
    setTimeout(subStagger, 1500);
    setTimeout(subStagger, 4000);
    window.addEventListener('load', subStagger);
    arm(document.getElementById('years-chart'));
    var plots = document.querySelectorAll('.ba-plot');
    for (var i = 0; i < plots.length; i++) arm(plots[i]);
    arm(document.getElementById('slow-list'));
    arm(document.getElementById('waited-chart'));
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', ready);
  else ready();
})();

/*
  The first screen as glass tiles (Animations chat, by Main Chat's brief from the builder's
  reference): one photograph, shown black and white, seen through a grid of separate rounded panes with
  thin dark gaps, LAG PHASE lettered one letter per pane across the top row, and three card panes
  carrying lines already on the page (copied from the page, never typed). The photograph:
  site/img/photos/bihar-vaccination-cards-2021.jpg, its caption and credit from data/photos.json.
  Motion (not for reduced motion, which gets the finished grid, still): one pane first, where the
  pen is, spreading pane by pane over the whole picture; the letters land; the cards turn in;
  then the grid stays alive, a pane now and then dimming or edged red. Built over .tr-title, no
  change to index.html.
*/
(function () {
  'use strict';
  var title = document.querySelector('.tr-title');
  if (!title) return;
  var reduce = !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  // Poshina, north-east Gujarat, 2013: a woman carrying drinking water home, a child beside her (black and white)
  var PHOTO = 'img/photos/gujarat-women-fetching-drinking-water-2013.jpg', IW = 3840, IH = 2563;
  var ORIGIN = [0.335, 0.3];   // the woman, as a share of the photograph's width and height: the spread starts there
  var FOCUS = [0.33, 0];       // the crop keeps her in, from the photograph's top edge (the trees)
  var POTS_TOP = 0.095;        // her water pots begin this far down the photograph: the letter band stays above
  var WORD = 'LAG PHASE';
  var root = document.documentElement;

  var grid = document.createElement('div');
  grid.className = 'sm-tiles';
  grid.setAttribute('aria-hidden', 'true');
  var cap = document.createElement('p');
  cap.className = 'sm-tiles-cap';
  title.insertBefore(grid, title.firstChild);
  title.appendChild(cap);
  title.classList.add('sm-tiled');
  if (!reduce) title.classList.add('sm-tiles-wait');

  // The caption: the photograph's own title, and where it is from.
  if (window.fetch) fetch('data/photos.json').then(function (r) { return r.json(); }).then(function (d) {
    var list = (d && d.photos) || [];
    for (var i = 0; i < list.length; i++) if (list[i].file === PHOTO) {
      var ph = list[i];
      cap.textContent = ph.title + (ph.author ? ' Photograph by ' + ph.author + ', ' + ph.licence + ', ' + ph.source + '.' : ' ' + ph.source + ', public domain.');
      return;
    }
  }).catch(function () {});

  // The three cards: each copies a number and its words from a later screen, once it is filled.
  var CARDS = [
    { num: 'ahead-n', label: function () { var l = document.querySelector('.tr-one .tr-label'); return l && l.textContent.trim(); } },
    { num: 'n-missing', red: true, label: function () { var n = document.getElementById('n-missing'), p = n && n.parentElement; return p ? p.textContent.replace(n.textContent, '').trim() : ''; } },
    { num: 'after-n', light: true, label: function () { var l = document.querySelector('.tr-after .tr-label'); return l && l.textContent.trim(); } }
  ];
  var cardEls = CARDS.map(function (c) {
    var e = document.createElement('div');
    e.className = 'sm-tile sm-card' + (c.red ? ' sm-card-red' : '') + (c.light ? ' sm-card-light' : '');
    var b = document.createElement('b'), s = document.createElement('span');
    e.appendChild(b); e.appendChild(s);
    function fill() {
      var n = document.getElementById(c.num);
      if (!n || !/\d/.test(n.textContent)) return false;
      b.textContent = n.textContent.trim();
      s.textContent = c.label() || '';
      fit(e);
      return true;
    }
    if (!fill()) {
      var n0 = document.getElementById(c.num);
      if (n0) { var mo = new MutationObserver(function () { if (fill()) mo.disconnect(); }); mo.observe(n0, { childList: true, characterData: true, subtree: true }); }
    }
    return e;
  });

  // A card's number shrinks to fit its pane ("44 days" on a small screen).
  function fit(e) {
    var b = e.firstChild;
    if (!b || !e.clientWidth) return;
    b.style.fontSize = '';
    var room = e.clientWidth * 0.84, w = b.scrollWidth;
    if (w > room) b.style.fontSize = (1.9 * room / w).toFixed(2) + 'em';
  }
  var tiles = [], built = '', band = null, gridAt = [0, 0];
  // The glass behind the words: much darker behind the small label and the sentence (they must
  // read over a bright photograph), a little darker behind the headline, clear elsewhere.
  function shadeTiles() {
    function box(e, m) {
      if (!e || !e.offsetParent || getComputedStyle(e).display === 'none') return null;
      var x = e.offsetLeft - gridAt[0], y = e.offsetTop - gridAt[1];
      return [x - m, y - m, x + e.offsetWidth + m, y + e.offsetHeight + m];
    }
    var small = [box(title.querySelector('.tr-label'), 14), box(title.querySelector('.tr-body'), 14)].filter(Boolean);
    var big = box(title.querySelector('.tr-claim'), 10);
    function hit(t, b) { return b && t.offsetLeft < b[2] && b[0] < t.offsetLeft + t.offsetWidth && t.offsetTop < b[3] && b[1] < t.offsetTop + t.offsetHeight; }
    tiles.forEach(function (t) {
      var sh = 0.32;
      if (big && hit(t, big)) sh = 0.58;
      for (var i = 0; i < small.length; i++) if (hit(t, small[i])) sh = 0.9;
      t.style.setProperty('--shade', sh.toFixed(2));
    });
  }
  // Shrink the headline a step at a time until label, headline and sentence fit their band;
  // on a very short screen the small label goes. Measured from layout, not from moving parts.
  function fitText() {
    if (!band) return;
    var h1 = title.querySelector('.tr-claim'), label = title.querySelector('.tr-label'), body = title.querySelector('.tr-body');
    if (!h1) return;
    h1.style.fontSize = '';
    title.classList.remove('sm-nolabel');
    var room = title.clientHeight - band.top - band.bottom;
    function used() {
      var first = label && label.offsetParent ? label : h1, last = body && body.offsetParent ? body : h1;
      return last.offsetTop + last.offsetHeight - first.offsetTop;
    }
    var size = parseFloat(getComputedStyle(h1).fontSize), floor = size * 0.55;
    while (used() > room && size > floor) { size *= 0.92; h1.style.fontSize = size.toFixed(1) + 'px'; }
    if (used() > room) title.classList.add('sm-nolabel');
    shadeTiles();
  }
  function layout() {
    var W = title.clientWidth, H = title.clientHeight;
    var phone = W < 640;
    var head = document.querySelector('.site-head');
    var top = (head && getComputedStyle(head).position === 'absolute' ? head.offsetHeight : 0) + (phone ? 4 : 0);
    var pad = phone ? 8 : 12, gap = phone ? 4 : 6;
    var gw = W - 2 * pad, gh = H - top - pad;
    var cols = phone ? 5 : 9;
    var cw = (gw - gap * (cols - 1)) / cols;
    // the photograph, cover-fitted to the whole grid, and each pane showing its own piece
    var k = Math.max(gw / IW, gh / IH), dw = IW * k, dh = IH * k;
    var ox = Math.min(0, Math.max(gw - dw, gw / 2 - FOCUS[0] * dw)), oy = Math.min(0, Math.max(gh - dh, gh / 2 - FOCUS[1] * dh));
    // The letter band: one slim row (phones: two), all of it above the top of her water pots.
    var LR = phone ? 2 : 1;
    var h0 = Math.max(phone ? 26 : 48, Math.min(cw, (POTS_TOP * dh + oy - gap * LR) / LR));
    var rest = gh - LR * (h0 + gap), restRows = Math.max(2, Math.round((rest + gap) / (cw + gap)));
    var rows = LR + restRows, rh = (rest - gap * (restRows - 1)) / restRows;
    function rowY(r) { return r < LR ? r * (h0 + gap) : LR * (h0 + gap) + (r - LR) * (rh + gap); }
    function rowH(r) { return r < LR ? h0 : rh; }
    var key = [W, H, cols, rows, Math.round(h0)].join('x');
    if (key === built) return;
    built = key;
    gridAt = [pad, top];
    grid.style.cssText = 'top:' + top + 'px;left:' + pad + 'px;right:' + pad + 'px;bottom:' + pad + 'px;gap:' + gap + 'px;' +
      'grid-template-columns:repeat(' + cols + ',1fr);grid-template-rows:' + (phone ? h0 + 'px ' : '') + h0 + 'px repeat(' + restRows + ',1fr);';
    // where the cards go: the outer columns, clear of the woman, her pots and the child
    var cards = phone
      ? [[rows - 2, 0, 1], [rows - 2, cols - 1, 1], [rows - 1, cols - 1, 1]]
      : [[LR, 0, 1], [Math.min(LR + 1, rows - 1), cols - 1, 1], [rows - 1, cols - 1, 1]];
    var taken = {};
    cards.forEach(function (c) { for (var j = 0; j < c[2]; j++) taken[c[0] + ',' + (c[1] + j)] = true; });
    // the letters: one per pane across the top row (phones: LAG on one row, PHASE on the next)
    var letters = {};
    if (phone) { 'LAG'.split('').forEach(function (ch, i) { letters['0,' + i] = ch; }); 'PHASE'.split('').forEach(function (ch, i) { letters['1,' + i] = ch; }); }
    else WORD.split('').forEach(function (ch, i) { if (ch !== ' ') letters['0,' + i] = ch; });

    grid.textContent = '';
    tiles = [];
    var o = [ORIGIN[0] * dw + ox, ORIGIN[1] * dh + oy], step = cw + gap, maxD = 0, li = 0;
    for (var r = 0; r < rows; r++) for (var c = 0; c < cols; c++) {
      if (taken[r + ',' + c]) continue;
      var t = document.createElement('div');
      t.className = 'sm-tile';
      var x = c * (cw + gap), y = rowY(r), th = rowH(r);
      t.style.gridRow = (r + 1);
      t.style.gridColumn = (c + 1);
      t.style.backgroundImage = 'url(' + PHOTO + ')';
      t.style.backgroundSize = dw.toFixed(1) + 'px ' + dh.toFixed(1) + 'px';
      t.style.backgroundPosition = (ox - x).toFixed(1) + 'px ' + (oy - y).toFixed(1) + 'px';
      // panes under the headline are darker, so it stays readable
      var cx = (x + cw / 2) / gw, cy = (y + th / 2) / gh;
      t.style.setProperty('--shade', '0.32');   // set properly by shadeTiles() once the words are placed
      var d = Math.hypot(x + cw / 2 - o[0], y + th / 2 - o[1]) / step;
      if (d > maxD) maxD = d;
      t.style.setProperty('--d', d.toFixed(2));
      var ch = letters[r + ',' + c];
      if (ch) {
        var L = document.createElement('span');
        L.className = 'sm-letter';
        L.textContent = ch;
        L.style.fontSize = Math.round(Math.min(cw, th) * 0.7) + 'px';
        L.style.setProperty('--l', li++);
        t.appendChild(L);
        t.classList.add('sm-lettered');
      }
      grid.appendChild(t);
      tiles.push(t);
    }
    cards.forEach(function (c, i) {
      var e = cardEls[i];
      e.style.gridRow = (c[0] + 1);
      e.style.gridColumn = (c[1] + 1) + ' / span ' + c[2];
      e.style.setProperty('--c', i);
      e.style.fontSize = Math.round(phone ? Math.min(rh, cw) * 0.2 : Math.min(rh * 0.3, (cw * c[2]) * 0.19)) + 'px';
      grid.appendChild(e);
    });
    cardEls.forEach(fit);
    // The text block gets its own band: below the letter row(s), above the cards (phones) or the cue
    // and caption, and between the card columns. fitText() then shrinks the headline if it must.
    band = {
      top: top + LR * (h0 + gap) + (phone ? 18 : Math.max(28, rh * 0.25)),
      bottom: phone ? pad + 2 * (rh + gap) + 14 : 96,
      inner: phone ? W - 32 : gw - 2 * (cw + gap) - 48
    };
    title.style.setProperty('--sm-top', Math.round(band.top) + 'px');
    title.style.setProperty('--sm-bottom', Math.round(band.bottom) + 'px');
    title.style.setProperty('--sm-inner', Math.round(band.inner) + 'px');
    fitText();
    grid.style.setProperty('--spread', Math.round(maxD * 95 + 700) + 'ms');
    grid.style.setProperty('--letters', li);
  }
  layout();
  // The sentence is filled in when the data arrives (js/front.js): fit and shade again then.
  if (window.MutationObserver) {
    var words = new MutationObserver(function () { fitText(); });
    [title.querySelector('.tr-body'), title.querySelector('.tr-label')].forEach(function (e) {
      if (e) words.observe(e, { childList: true, characterData: true, subtree: true });
    });
  }
  var rq = false;
  window.addEventListener('resize', function () { if (rq) return; rq = true; requestAnimationFrame(function () { rq = false; layout(); }); });
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(function () { cardEls.forEach(fit); fitText(); });   // never rebuild the panes mid-spread

  if (reduce) return;
  // Go once the loading cover (index.html) has lifted, so the opening plays whole and in view;
  // two frames, so the waiting state is painted first.
  function whenCover(fn) {
    if (!document.getElementById('lp-cover') || window.LP_COVER_DONE) fn();
    else window.addEventListener('lp-cover-done', fn, { once: true });
  }
  whenCover(function () {
    requestAnimationFrame(function () { requestAnimationFrame(function () { title.classList.remove('sm-tiles-wait'); title.classList.add('sm-tiles-in'); }); });
    setTimeout(pulse, 4200);
  });

  // Alive: now and then one pane dims, or is edged in red, then settles back. Stops out of view.
  var live = true, timer = 0;
  function pulse() {
    timer = setTimeout(pulse, 900 + Math.random() * 1300);
    if (!live || !tiles.length || document.hidden) return;
    var t = tiles[(Math.random() * tiles.length) | 0];
    if (t.classList.contains('sm-lettered')) return;
    var cls = Math.random() < 0.35 ? 'sm-flash' : 'sm-dim';
    t.classList.add(cls);
    setTimeout(function () { t.classList.remove(cls); }, 1400);
  }
  if ('IntersectionObserver' in window) new IntersectionObserver(function (e) { live = e[e.length - 1].isIntersecting; }).observe(title);
})();

/*
  The LAG PHASE title screen (section#title): its 904 glass tiles, one per weekly report read, are
  spread to fill the whole screen over the photograph, edge to edge, instead of sitting in a band
  across the middle. Same tiles, same count; only their size changes with the screen.
*/
(function () {
  'use strict';
  var wall = document.querySelector('#title .title-wall');
  if (!wall) return;
  function size() {
    var n = wall.children.length, W = wall.clientWidth - 48, H = wall.clientHeight - 48, gap = 4;
    if (n < 2 || W < 50 || H < 50) return;
    for (var a = 60; a >= 6; a -= 0.5) {   // the largest tile (3 wide by 4 tall) whose rows still fit the height
      var cols = Math.max(1, Math.floor((W + gap) / (a + gap))), rows = Math.ceil(n / cols);
      if (rows * (a * 4 / 3 + gap) - gap <= H) break;
    }
    rows = Math.ceil(n / cols);
    wall.style.gridTemplateColumns = 'repeat(' + cols + ', 1fr)';
    wall.style.gridAutoRows = ((H - gap * (rows - 1)) / rows).toFixed(2) + 'px';
    wall.style.alignContent = 'stretch';
  }
  size();
  var q = 0;
  window.addEventListener('resize', function () { if (q) return; q = requestAnimationFrame(function () { q = 0; size(); }); });
  if (window.MutationObserver) new MutationObserver(size).observe(wall, { childList: true });   // the tiles arrive with the data
})();
