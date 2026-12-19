/* ==========================================================================
   lp-motion.js — KsLP Editor with do の「動き」プリセット（lp-motion.css とセット）
   要素の data-lpe-motion / data-lpe-slides を見て動かします。ライブラリは使っていません。
   何度呼んでも二重にならないよう、処理済みの要素は WeakSet で覚えます（HTMLには印を残しません）。
   ========================================================================== */
(function () {
  'use strict';
  if (window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches) return;

  var done = new WeakSet();          // 写真の切り替え（ホバー）用
  var prepared = new WeakMap();      // 要素 → 準備済みの動きの名前（動きを変えたら準備し直す）
  var timers = [], scrollItems = [], ticking = false, lastY = window.scrollY;
  var $$ = function (sel, root) { return Array.prototype.slice.call((root || document).querySelectorAll(sel)); };

  /* --- 文字を1文字ずつ span に分ける（<br> や強調などのタグはそのまま） --- */
  function splitChars(el) {
    var i = 0;
    (function walk(node) {
      Array.prototype.slice.call(node.childNodes).forEach(function (c) {
        if (c.nodeType === 3) {
          var frag = document.createDocumentFragment();
          Array.from(c.textContent).forEach(function (ch) {
            if (/\s/.test(ch) && ch !== ' ') { frag.appendChild(document.createTextNode(ch)); return; }
            var s = document.createElement('span');
            s.setAttribute('data-lpe-split', '');
            s.style.setProperty('--lpm-i', i++);
            s.textContent = ch;
            frag.appendChild(s);
          });
          c.replaceWith(frag);
        } else if (c.nodeType === 1 && !c.hasAttribute('data-lpe-split')) walk(c);
      });
    })(el);
  }

  /* --- テキストリビール：1文字ずつ分け、何行目かを --lpm-l に入れる（行ごとにずらしてせり上がる）。
     文字は inline のままなので、折り返しの位置（<br>・<wbr>・禁則）は元のまま。画面幅が変わったら数え直す。
     長い文・写真などを含むかたまりは分けず、かたまりごとせり上がる --- */
  function canSplitLines(el) {
    return (el.textContent || '').trim().length <= 300 && !el.querySelector('img, picture, video, svg, iframe, canvas, input, textarea, select, button, table, ul, ol, div, p, section');
  }
  function numberLines(el) {
    var chars = $$('[data-lpe-split]', el), line = -1, top = null;
    chars.forEach(function (s) {
      var r = s.getBoundingClientRect();
      if (!r.height) return;
      if (top === null || r.top > top + r.height * 0.5) { line++; top = r.top; }
      s.style.setProperty('--lpm-l', line);
    });
  }

  /* --- 数字を0から数え上げる（終わったら元の文字に戻す） --- */
  function countUp(el) {
    var nodes = [];
    (function walk(n) { n.childNodes.forEach(function (c) { if (c.nodeType === 3 && /\d/.test(c.textContent)) nodes.push(c); else if (c.nodeType === 1) walk(c); }); })(el);
    var orig = nodes.map(function (n) { return n.textContent; });
    var t0 = performance.now(), D = 1600;
    (function step(t) {
      var p = Math.min(1, (t - t0) / D), e = 1 - Math.pow(1 - p, 3);
      nodes.forEach(function (n, k) {
        n.textContent = p >= 1 ? orig[k] : orig[k].replace(/\d[\d,]*(\.\d+)?/g, function (m) {
          var dec = (m.split('.')[1] || '').length, v = parseFloat(m.replace(/,/g, '')) * e;
          var s = v.toFixed(dec);
          return m.indexOf(',') >= 0 ? Number(s).toLocaleString('en-US', { minimumFractionDigits: dec, maximumFractionDigits: dec }) : s;
        });
      });
      if (p < 1) requestAnimationFrame(step);
    })(t0);
  }

  /* --- 線を描く準備（SVGの線の長さを測る） --- */
  function prepareLines(el) {
    $$('path, line, polyline, polygon, circle, rect, ellipse', el).forEach(function (p) {
      if (!p.getTotalLength) return;
      var L = p.getTotalLength();
      p.classList.add('lpm-line');
      p.style.strokeDasharray = L; p.style.strokeDashoffset = L;
    });
  }

  /* --- 幕（左右に開く）・光の粒 --- */
  function addCurtain(el) {
    if (getComputedStyle(el).position === 'static') el.style.position = 'relative';
    ['l', 'r'].forEach(function (s) { var d = document.createElement('div'); d.className = 'lpm-curtain ' + s; d.setAttribute('aria-hidden', 'true'); el.appendChild(d); });
  }
  function addParticles(el) {
    if (getComputedStyle(el).position === 'static') el.style.position = 'relative';
    var c = document.createElement('canvas'); c.className = 'lpm-particles'; c.setAttribute('aria-hidden', 'true'); el.appendChild(c);
    var P = []; for (var i = 0; i < 32; i++) P.push({ x: Math.random(), y: Math.random(), r: 1 + Math.random() * 2.4, v: .0006 + Math.random() * .0016, w: Math.random() * 6 });
    var visible = false;
    new IntersectionObserver(function (es) { visible = es[0].isIntersecting; }).observe(el);
    (function draw(t) {
      if (visible && c.isConnected) {
        var dpr = window.devicePixelRatio || 1, w = c.width = c.clientWidth * dpr, h = c.height = c.clientHeight * dpr, g = c.getContext('2d');
        g.clearRect(0, 0, w, h); g.fillStyle = 'rgba(255,255,255,.85)';
        P.forEach(function (p) { p.y -= p.v; if (p.y < -.05) { p.y = 1.05; p.x = Math.random(); } g.beginPath(); g.arc((p.x + Math.sin(t / 1400 + p.w) * .02) * w, p.y * h, p.r * dpr, 0, 7); g.fill(); });
      }
      if (c.isConnected) requestAnimationFrame(draw);
    })(0);
  }

  /* --- マウスに反応（傾く・吸い寄せ） --- */
  function addTilt(el) {
    el.addEventListener('pointermove', function (e) {
      var r = el.getBoundingClientRect(), x = (e.clientX - r.left) / r.width - .5, y = (e.clientY - r.top) / r.height - .5;
      el.style.transform = 'perspective(800px) rotateY(' + (x * 14) + 'deg) rotateX(' + (-y * 14) + 'deg)';
    });
    el.addEventListener('pointerleave', function () { el.style.transform = ''; });
  }
  function addMagnetic(el) {
    window.addEventListener('pointermove', function (e) {
      if (!el.isConnected) return;
      var r = el.getBoundingClientRect(), dx = e.clientX - (r.left + r.width / 2), dy = e.clientY - (r.top + r.height / 2), d = Math.hypot(dx, dy);
      var k = d < 140 ? (1 - d / 140) * .35 : 0;
      el.style.translate = k ? (dx * k) + 'px ' + (dy * k) + 'px' : '';   // サイトの transform はそのまま
    });
  }

  /* --- スクロール量に合わせて動くもの --- */
  function onScroll() {
    if (ticking) return; ticking = true;
    requestAnimationFrame(function () {
      ticking = false;
      var vh = window.innerHeight, y = window.scrollY, down = y > lastY;
      scrollItems.forEach(function (it) {
        var el = it.el; if (!el.isConnected) return;
        var r = el.getBoundingClientRect();
        if (it.type === 'parallax') {
          var off = (r.top + r.height / 2 - vh / 2) * -0.12;
          el.style.translate = '0 ' + off.toFixed(1) + 'px';
          if (el.tagName === 'IMG') el.style.scale = '1.15';
        } else if (it.type === 'scroll-zoom') {
          var p = Math.min(1, Math.max(0, (vh - r.top) / (vh * .8)));
          el.style.scale = (.82 + .18 * p).toFixed(3);
        } else if (it.type === 'hide-on-scroll') {
          el.classList.toggle('lpm-hidden', down && y > 80);
        }
      });
      lastY = y;
    });
  }
  window.addEventListener('scroll', onScroll, { passive: true });

  /* --- 画面に入ったら .lpm-in を付ける ---
     IntersectionObserver は clip-path で隠れた要素（マスク・ワイプ・丸く広がる）を「見えていない」と判定してしまうので、
     要素の位置（getBoundingClientRect は clip-path の影響を受けない）で自分で判定する。
     「隠れた状態」を一度描いてから .lpm-in を付ける（そうしないと途中の動きが見えない） */
  var items = [];
  function inView(el) {
    var r = el.getBoundingClientRect(), vh = window.innerHeight || document.documentElement.clientHeight;
    if (!r.width && !r.height) return false;
    // 下端は 0 より下にあれば「入った」とみなす（ヘッダーのロゴなど画面の上端にある小さな要素が、ずっと隠れたままにならないように）
    return r.top < vh * 0.92 && r.bottom > 0;
  }
  function show(el) {
    if (el.classList.contains('lpm-in') || el.__lpmShowing) return;
    el.__lpmShowing = true;
    getComputedStyle(el).opacity;   // 隠れた状態を確定させる
    requestAnimationFrame(function () { requestAnimationFrame(function () {
      el.__lpmShowing = false;
      el.classList.add('lpm-in');
      var m = el.getAttribute('data-lpe-motion');
      if (m === 'countup') countUp(el);
      if (m === 'line-draw') $$('.lpm-line', el).forEach(function (p) { p.style.strokeDashoffset = 0; });
    }); });
  }
  /* 文中の言葉（span など inline の要素）に付けたとき：inline の箱は translate・scale が効かず、2行にまたがると clip-path は1行目しか出ない。
     1行に収まる言葉は inline-block にして動かす（見た目は同じ）。2行以上にまたがる言葉は、行ごとのマスク（せり上がる・ワイプ）や
     位置のずらし（ふわっと出る・横から）で動かし、行の折り返しやサイトの帯の背景はそのまま残す */
  var NO_IB = /^(marker|char-fade|typewriter|outline-text|glow|gradient-bg|blob|ring|countup|stagger|line-draw|curtain|particles|sticky)$/;
  var INL = /^(mask-up|wipe-in|circle-in|reveal|slide-left|slide-right)$/;
  function fitInline(el, m) {
    el.classList.remove('lpm-ib', 'lpm-inl');
    if (NO_IB.test(m)) return;
    var cs = getComputedStyle(el);
    if (cs.display !== 'inline') return;
    if (el.getClientRects().length <= 1) el.classList.add('lpm-ib');
    else if (INL.test(m) && (cs.position === 'static' || /^mask|wipe|circle/.test(m))) el.classList.add('lpm-inl');
  }
  function hide(el) {
    el.classList.remove('lpm-in');
    if (el.getAttribute('data-lpe-motion') === 'line-draw') $$('.lpm-line', el).forEach(function (p) { p.style.strokeDashoffset = p.style.strokeDasharray; });
  }
  function check() {
    items.forEach(function (el) {
      if (!el.isConnected) return;
      var start = el.getAttribute('data-lpe-start');
      if (start === 'load' || inView(el)) show(el);
      else if (el.getAttribute('data-lpe-repeat') === '1' && el.classList.contains('lpm-in')) hide(el);   // 画面に入るたびに動く
    });
  }
  function setup() {
    scrollItems = []; items = [];
    $$('[data-lpe-motion]').forEach(function (el) {
      var m = el.getAttribute('data-lpe-motion');
      if (prepared.get(el) !== m) {
        prepared.set(el, m);
        el.classList.remove('lpm-rv');   // 動きを付け替えたとき
        if (m === 'stagger') Array.prototype.forEach.call(el.children, function (c, i) { c.style.setProperty('--lpm-i', i); });
        if (m === 'char-fade' || m === 'typewriter') splitChars(el);
        if (m === 'mask-up' && canSplitLines(el)) { splitChars(el); el.classList.add('lpm-rv'); }
        if (m === 'line-draw') prepareLines(el);
        if (m === 'curtain') addCurtain(el);
        if (m === 'particles') addParticles(el);
        if (m === 'tilt') addTilt(el);
        if (m === 'magnetic') addMagnetic(el);
        if (m === 'hover-zoom' && el.parentElement) el.parentElement.style.overflow = 'hidden';
      }
      if (m === 'mask-up' && el.classList.contains('lpm-rv')) numberLines(el); else fitInline(el, m);
      if (m === 'parallax' || m === 'scroll-zoom' || m === 'hide-on-scroll') scrollItems.push({ el: el, type: m });
      items.push(el);
    });
    onScroll();
    requestAnimationFrame(check);
  }
  var checking = false;
  function onCheck() { if (checking) return; checking = true; requestAnimationFrame(function () { checking = false; check(); }); }
  window.addEventListener('scroll', onCheck, { passive: true });
  window.addEventListener('resize', onCheck);
  var fitTimer = 0;   // 画面の幅が変わると行の数も変わるので、測り直す
  window.addEventListener('resize', function () { clearTimeout(fitTimer); fitTimer = setTimeout(function () { items.forEach(function (el) { if (el.classList.contains('lpm-rv')) numberLines(el); else fitInline(el, el.getAttribute('data-lpe-motion')); }); }, 200); });
  window.addEventListener('load', onCheck);

  /* --- 写真の切り替え：一定時間ごとに次の写真を一番上に重ねて表示する --- */
  function setupSlides() {
    timers.forEach(clearInterval); timers = [];
    $$('[data-lpe-slides]').forEach(function (box) {
      if (box.getAttribute('data-lpe-slides') === 'hover') {   // ホバーで切り替え（スマホはタップ）
        if (!done.has(box)) { done.add(box); box.addEventListener('click', function () { box.classList.toggle('lpm-hover'); }); }
        return;
      }
      var items = Array.prototype.filter.call(box.children, function (c) { return /^(IMG|PICTURE|VIDEO)$/.test(c.tagName); });
      if (items.length < 2) return;
      var cur = 0;
      items.forEach(function (c, i) { c.classList.toggle('lpm-active', i === 0); c.style.zIndex = i === 0 ? 1 : 0; });
      var sec = parseFloat(box.getAttribute('data-lpe-interval')) || 4;
      timers.push(setInterval(function () {
        var prev = items[cur];
        cur = (cur + 1) % items.length;
        var next = items[cur];
        // 重なり順は「次の写真＞前の写真＞ほか」の3段だけ（数を増やし続けると、ページの固定ボタンより上に出てしまうため）
        items.forEach(function (c) { c.style.zIndex = c === next ? 2 : c === prev ? 1 : 0; });
        next.classList.add('lpm-active');
        box.classList.remove('lpm-wiping'); void box.offsetWidth; box.classList.add('lpm-wiping');   // ワイプの境目の線
        setTimeout(function () { if (prev !== items[cur]) prev.classList.remove('lpm-active'); }, 1300);
      }, Math.max(1.5, sec) * 1000));
    });
  }

  // 準備ができてから隠す（スクリプトが動かない環境では最初から表示）
  document.documentElement.classList.add('lpm-ready');

  // エディタから呼ぶ：動きを付け直したとき・もう一度見たいとき
  window.lpMotion = {
    refresh: function (replay) {
      // もう一度再生：動きなしで一度「始まりの形」に戻してから動かす（戻る途中で再生すると、ほとんど動かないように見える）
      if (replay) $$('[data-lpe-motion]').forEach(function (el) {
        el.classList.add('lpm-reset');
        hide(el);
        void el.offsetWidth;
        el.classList.remove('lpm-reset');
        // ずっと動く系（ケン・バーンズ等）は最初から再生し直す
        var prev = el.style.animation; el.style.animation = 'none'; void el.offsetWidth; el.style.animation = prev;
      });
      setup(); setupSlides();
    }
  };

  function start() { setup(); setupSlides(); }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
  else start();
})();
