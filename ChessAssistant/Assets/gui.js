// JavaScript / gui.js / Android WebView / GlassLab panel, 3 functions, color pickers, timing toast.
(function () {
  if (window.__qxGui) return;

  var EASE = 'cubic-bezier(.22,1,.36,1)';
  var FILL_GRAD = 'linear-gradient(90deg,#425f3f 0%,#597c53 45%,#6c8f63 100%)';
  var NOSEL = '-webkit-tap-highlight-color:transparent;user-select:none;-webkit-user-select:none;' +
    '-webkit-touch-callout:none;outline:none;';
  var TEXT = '#f2f1ed';

  try {
    document.documentElement.style.setProperty('-webkit-tap-highlight-color', 'transparent');
  } catch (e) {}

  // Every control gets the same press-in: a quick spring-like squeeze plus a
  // brightness lift. The rule is scoped to the panel's own subtree and only
  // lives in the document while the panel is open — a global `button` rule
  // would restyle the whole site and sit there as a fingerprint.
  var pressCss = null;
  function attachPressCss() {
    if (pressCss && pressCss.parentNode) return;
    try {
      if (!pressCss) {
        pressCss = document.createElement('style');
        pressCss.textContent =
          '.qxp button,.qxp [role="button"]{transition:transform 140ms cubic-bezier(.2,1.3,.4,1),opacity 140ms ease,filter 140ms ease !important;' +
          'transform-origin:center center;will-change:transform;}' +
          '.qxp button:active,.qxp [role="button"]:active{transform:scale(.93) !important;opacity:.85 !important;filter:brightness(1.1);}' +
          '.qxp button:disabled,.qxp [aria-disabled="true"]{transform:none !important;opacity:.5 !important;}';
      }
      (document.head || document.documentElement).appendChild(pressCss);
    } catch (e) {}
  }
  function detachPressCss() {
    try { if (pressCss && pressCss.parentNode) pressCss.parentNode.removeChild(pressCss); } catch (e) {}
  }

  var cfg = {
    accuracy: 78,
    accuracyOn: false,
    rating: 1500,
    multi: false,
    arrows: false,
    auto: false,
    timing: true,
    focusPause: true,
    weakMoves: false,
    proctorGuard: true,
    stealthDot: true,
    hintDelay: 0,
    autoTakes: false,
    autoMode: 0,
    autoQueue: false,
    queueTc: 0,
    engine: 'sf',
    opening: '',
    style: 'squares',
    fromColor: '#14B8A6',
    toColor: '#14B8A6',
    arrowColor: '#14B8A6'
  };

  var openMenu = null;
  var openColor = null;
  var colorOpens = 0, colorCloses = 0, okClicks = 0;
  var picking = null;
  var draft = { h: 0, s: 0, v: 0 };
  var queued = 0;
  var lastConfigUrl = '';
  var toastShown = false, toastTimer = 0;

  var menus = {};
  var rows = {};
  var dots = {};
  var segEls = [];

  function clamp(v, lo, hi) { return Math.max(lo, Math.min(hi, v)); }
  function reduced() {
    return !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  }
  function stop(e) { e.stopPropagation(); }
  function el(tag, css, parent, text) {
    var e = document.createElement(tag);
    e.style.cssText = NOSEL + (css || '');
    if (text != null) e.textContent = text;
    if (parent) parent.appendChild(e);
    return e;
  }
  function jelly(node) {
    if (reduced() || !node || !node.animate) return;
    node.animate([
      { transform: 'scale(1)' },
      { transform: 'scale(1.03,.94)', offset: .24 },
      { transform: 'scale(.985,1.04)', offset: .45 },
      { transform: 'scale(1.012,.985)', offset: .68 },
      { transform: 'scale(1)' }
    ], { duration: 620, easing: EASE });
  }
  function plateBg() {
    return 'rgba(100,100,100,.245)';
  }
  function plateCss(radius) {
    return 'background:' + plateBg() + ';' +
      '-webkit-backdrop-filter:blur(30px) saturate(150%);backdrop-filter:blur(30px) saturate(150%);' +
      'border-radius:' + radius + 'px;';
  }

  // ---------- root + panel (lab geometry, mobile branch) ----------
  var root = el('div',
    'position:fixed;left:0;top:0;width:100%;height:100%;z-index:2147483647;' +
    'display:none;align-items:center;justify-content:center;box-sizing:border-box;' +
    'pointer-events:none;font-family:Inter,"Segoe UI",system-ui,-apple-system,sans-serif;', null);
  root.className = 'qxp';

  var panel = el('div',
    'position:relative;width:86vw;max-width:400px;min-height:200px;box-sizing:border-box;' +
    'border-radius:20px;border:0;overflow:visible;pointer-events:auto;color:' + TEXT + ';' +
    'background:rgba(18,20,26,.45);' +
    '-webkit-backdrop-filter:blur(7px) saturate(150%);backdrop-filter:blur(7px) saturate(150%);' +
    'box-shadow:0 28px 70px rgba(0,0,0,.42);' +
    'transition:background 260ms ease;', root);
  panel.className = 'glass';
  root.addEventListener('pointerdown', stop);
  root.addEventListener('selectstart', function (e) { e.preventDefault(); });

  // ---------- panel drag ----------
  // The panel floats above the page, so it can be parked anywhere. Position is
  // kept as a translate offset from the flex-centred layout: no reflow, no
  // fight with the open/close animations, and the board keeps spinning.
  var panelPos = { x: 0, y: 0 };
  var panelDrag = null;

  function panelTf(dx, dy, scale) {
    return 'translate3d(' + (panelPos.x + (dx || 0)) + 'px,' +
      (panelPos.y + (dy || 0)) + 'px,0)' + (scale ? ' scale(' + scale + ')' : '');
  }
  function applyPanelPos() {
    panel.style.transform = panelTf(0, 0, 1);
  }
  function panelLimits(baseL, baseT, w, h) {
    var vw = window.innerWidth || 360, vh = window.innerHeight || 640, m = 6;
    var minX = m - baseL, maxX = vw - m - baseL - w;
    var minY = m - baseT, maxY = vh - m - baseT - h;
    if (minX > maxX) minX = maxX = (vw - w) / 2 - baseL;
    if (minY > maxY) minY = maxY = (vh - h) / 2 - baseT;
    return { minX: minX, maxX: maxX, minY: minY, maxY: maxY };
  }
  function clampPanelPos() {
    if (root.style.display === 'none') return;
    var r = panel.getBoundingClientRect();
    var lim = panelLimits(r.left - panelPos.x, r.top - panelPos.y, r.width, r.height);
    panelPos.x = clamp(panelPos.x, lim.minX, lim.maxX);
    panelPos.y = clamp(panelPos.y, lim.minY, lim.maxY);
    applyPanelPos();
  }
  function startPanelDrag(e) {
    if (panelDrag) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    if (panel.getAnimations) {
      panel.getAnimations().forEach(function (a) {
        try { a.cancel(); } catch (er) {}
      });
    }
    var r = panel.getBoundingClientRect();
    panelDrag = {
      id: e.pointerId, sx: e.clientX, sy: e.clientY, ox: panelPos.x, oy: panelPos.y,
      baseL: r.left - panelPos.x, baseT: r.top - panelPos.y, w: r.width, h: r.height
    };
    panel.style.cursor = 'grabbing';
    try { panel.setPointerCapture(e.pointerId); } catch (er) {}
    e.preventDefault();
    e.stopPropagation();
  }
  function movePanelDrag(e) {
    if (!panelDrag || e.pointerId !== panelDrag.id) return;
    var d = panelDrag;
    var lim = panelLimits(d.baseL, d.baseT, d.w, d.h);
    panelPos.x = clamp(d.ox + (e.clientX - d.sx), lim.minX, lim.maxX);
    panelPos.y = clamp(d.oy + (e.clientY - d.sy), lim.minY, lim.maxY);
    applyPanelPos();
    e.preventDefault();
  }
  function endPanelDrag(e) {
    if (!panelDrag || (e && e.pointerId !== panelDrag.id)) return;
    panelDrag = null;
    panel.style.cursor = 'grab';
  }
  // A real grip instead of touch-action:none on the whole panel: keeps the
  // function stack scrollable and the accuracy slider draggable.
  var dragGrip = el('div',
    'position:absolute;left:0;top:0;right:0;height:38px;z-index:0;' +
    'touch-action:none;cursor:grab;background:transparent;', panel);
  dragGrip.className = 'glass-drag';
  dragGrip.setAttribute('aria-label', 'Перетащить панель');
  dragGrip.addEventListener('pointerdown', startPanelDrag);
  panel.addEventListener('pointermove', movePanelDrag);
  panel.addEventListener('pointerup', endPanelDrag);
  panel.addEventListener('pointercancel', endPanelDrag);
  panel.addEventListener('lostpointercapture', endPanelDrag);
  panel.addEventListener('pointerdown', function (e) {
    if (e.target === panel) startPanelDrag(e);
  });
  window.addEventListener('resize', clampPanelPos);

  // ---------- 3D board (baked turntable of marble_chess_board.glb) ----------
  var board = el('div',
    'position:absolute;top:40px;left:4px;width:140px;height:140px;overflow:hidden;' +
    'border-radius:10px;touch-action:none;cursor:grab;z-index:0;', panel);
  board.className = 'glass-canvas';
  var boardCanvas = document.createElement('canvas');
  boardCanvas.width = 280;
  boardCanvas.height = 280;
  boardCanvas.style.cssText = 'display:block;width:100%;height:100%;opacity:.9;';
  board.appendChild(boardCanvas);
  var boardCtx = boardCanvas.getContext('2d');
  var boardImg = null;
  var BOARD_FRAMES = 36, BOARD_COLS = 6, BOARD_STEP = Math.PI * 2 / BOARD_FRAMES;
  var boardYaw = 0, boardVel = 0, boardDrag = false, boardLastX = 0, boardLastT = 0;
  (function loadBoard() {
    var src = window.__qxBoardSheet;
    if (!src) return;
    var img = new Image();
    img.onload = function () { boardImg = img; };
    img.src = src;
  })();
  function drawBoard(now) {
    var dt = boardLastT ? Math.min(0.06, (now - boardLastT) / 1000) : 0;
    boardLastT = now;
    if (!boardImg || root.style.display === 'none') {
      requestAnimationFrame(drawBoard);
      return;
    }
    if (!boardDrag) {
      boardYaw += (0.1 + boardVel) * dt;
      boardVel *= Math.exp(-2.6 * dt);
      if (Math.abs(boardVel) < 0.0006) boardVel = 0;
    }
    if (boardImg) {
      var f = (((boardYaw % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2)) / BOARD_STEP;
      var base = Math.floor(f);
      var i0 = base % BOARD_FRAMES, i1 = (i0 + 1) % BOARD_FRAMES, t = f - base;
      boardCtx.clearRect(0, 0, 280, 280);
      boardCtx.globalAlpha = 1 - t;
      boardCtx.drawImage(boardImg, (i0 % BOARD_COLS) * 280, Math.floor(i0 / BOARD_COLS) * 280,
        280, 280, 0, 0, 280, 280);
      if (t > 0.002) {
        boardCtx.globalAlpha = t;
        boardCtx.drawImage(boardImg, (i1 % BOARD_COLS) * 280, Math.floor(i1 / BOARD_COLS) * 280,
          280, 280, 0, 0, 280, 280);
      }
      boardCtx.globalAlpha = 1;
    }
    requestAnimationFrame(drawBoard);
  }
  requestAnimationFrame(drawBoard);
  board.addEventListener('pointerdown', function (e) {
    e.preventDefault();
    e.stopPropagation();
    boardDrag = true;
    boardLastX = e.clientX;
    boardVel = 0;
    board.style.cursor = 'grabbing';
    try { board.setPointerCapture(e.pointerId); } catch (er) {}
  });
  board.addEventListener('pointermove', function (e) {
    if (!boardDrag) return;
    var dx = e.clientX - boardLastX;
    boardLastX = e.clientX;
    var step = dx * 0.006;
    boardYaw += step;
    boardVel = step * 18;
  });
  function boardRelease() {
    if (!boardDrag) return;
    boardDrag = false;
    board.style.cursor = 'grab';
  }
  board.addEventListener('pointerup', boardRelease);
  board.addEventListener('pointercancel', boardRelease);
  board.addEventListener('lostpointercapture', boardRelease);

  // ---------- header ----------
  var avatar = el('img',
    'position:absolute;top:12px;left:8px;width:28px;height:28px;display:block;' +
    'object-fit:cover;object-position:center;border:0;border-radius:50%;', panel);
  avatar.src = window.__qxGuiAvatar || '';
  avatar.alt = '';
  avatar.draggable = false;

  var link = el('a',
    'position:absolute;top:12px;left:44px;height:28px;display:flex;align-items:center;' +
    'color:rgba(255,255,255,.82);font:500 12px/1 Inter,"Segoe UI",system-ui,sans-serif;' +
    'letter-spacing:.01em;text-decoration:none;white-space:nowrap;cursor:pointer;' +
    'text-shadow:0 1px 2px rgba(0,0,0,.6),0 -1px 0 rgba(255,255,255,.14);', panel, 't.me/scriptpump');
  link.href = 'https://t.me/scriptpump';
  link.target = '_blank';
  link.rel = 'noopener noreferrer';

  var closeBtn = el('button',
    'position:absolute;top:-2px;right:2px;width:32px;height:32px;padding:0;border:0;' +
    'display:grid;place-items:center;background:transparent;z-index:40;cursor:pointer;' +
    'color:rgba(255,255,255,.42);font:300 18px/1 Inter,"Segoe UI",system-ui,sans-serif;' +
    'text-shadow:0 1px 2px rgba(0,0,0,.55);', panel, '\u00d7');
  closeBtn.type = 'button';
  closeBtn.className = 'glass-close';
  closeBtn.setAttribute('aria-label', 'Закрыть');
  closeBtn.addEventListener('pointerenter', function () { closeBtn.style.color = 'rgba(255,255,255,.9)'; });
  closeBtn.addEventListener('pointerleave', function () { closeBtn.style.color = 'rgba(255,255,255,.42)'; });

  // ---------- function stack ----------
  var stack = el('div',
    'position:absolute;top:72px;left:146px;right:10px;bottom:12px;display:flex;' +
    'flex-direction:column;align-items:stretch;justify-content:flex-start;gap:4px;' +
    'overflow-y:auto;overflow-x:hidden;overflow-anchor:none;padding-right:2px;' +
    'scrollbar-width:thin;', panel);
  stack.className = 'glass-functions';

  var ROW_CSS =
    'position:relative;overflow:hidden;isolation:isolate;flex:0 0 auto;width:100%;box-sizing:border-box;' +
    'min-height:24px;padding:4px 8px;border:0;border-radius:10px;' + plateCss(10) +
    'color:rgba(255,255,255,.58);font:500 10px/1.3 Inter,"Segoe UI",system-ui,sans-serif;text-align:left;' +
    'text-shadow:0 1px 0 rgba(255,255,255,.2),0 -1px 2px rgba(0,0,0,.9);cursor:pointer;' +
    'transition:color 280ms ease,transform 450ms ' + EASE + ';';
  var FILL_CSS =
    'position:absolute;left:0;top:0;right:0;bottom:0;z-index:0;border-radius:inherit;background:' + FILL_GRAD + ';' +
    'transform:scaleX(0);transform-origin:left center;pointer-events:none;' +
    'transition:transform 520ms ' + EASE + ';';

  function makeRow(key, label, hasDots) {
    var wrap = el('div', 'position:relative;flex:0 0 auto;width:100%;', stack);
    wrap.className = 'glass-function-wrap';
    var button = el('button', ROW_CSS, wrap);
    button.type = 'button';
    button.className = 'glass-function';
    var fill = el('span', FILL_CSS, button);
    fill.className = 'glass-function-fill';
    el('span', 'position:relative;z-index:1;padding-right:24px;', button, label);
    var dot = null;
    if (hasDots) {
      dot = el('span',
        'position:absolute;right:7px;top:50%;width:14px;height:18px;z-index:2;cursor:pointer;' +
        'transform:translateY(-50%);display:flex;flex-direction:column;align-items:center;' +
        'justify-content:center;gap:2px;', button);
      dot.className = 'glass-function-dots';
      dot.setAttribute('role', 'button');
      dot.setAttribute('aria-label', 'Настройки');
      dot.tabIndex = 0;
      for (var d = 0; d < 3; d++) {
        el('span', 'width:3px;height:3px;border-radius:50%;background:rgba(255,255,255,.55);', dot);
      }
    }
    rows[key] = { wrap: wrap, button: button, fill: fill, dots: dot };
    return rows[key];
  }

  function paintRow(key, on) {
    var r = rows[key];
    if (!r) return;
    r.fill.style.transform = 'scaleX(' + (on ? 1 : 0) + ')';
    r.button.style.color = on ? '#f2ede4' : 'rgba(255,255,255,.58)';
    r.button.style.textShadow = on
      ? '0 1px 0 rgba(255,255,255,.14),0 -1px 2px rgba(0,0,0,.8)'
      : '0 1px 0 rgba(255,255,255,.2),0 -1px 2px rgba(0,0,0,.9)';
    r.button.setAttribute('aria-pressed', on ? 'true' : 'false');
  }

  // Ban-risk label: the row itself still works, the tag just says how visible
  // that function is to fair-play analysis. A falsy level removes the tag, so
  // a row whose risk changes with its value (accuracy) can be repainted.
  function riskTag(key, level) {
    var r = rows[key];
    if (!r) return;
    if (!level) {
      if (r.risk && r.risk.parentNode) r.risk.parentNode.removeChild(r.risk);
      r.risk = null;
      return;
    }
    var hex = level === 'high' ? '#ef4444' : (level === 'medium' ? '#f59e0b' : '#22c55e');
    var text = level === 'low' ? 'низкий' : (level === 'medium' ? 'средний' : 'высокий');
    if (!r.risk) {
      r.risk = el('span',
        'display:inline-block;vertical-align:middle;margin-left:6px;padding:1px 5px;' +
        'border-radius:999px;font:700 7.5px/1.25 Inter,system-ui,sans-serif;letter-spacing:.02em;' +
        'position:relative;z-index:2;white-space:nowrap;',
        r.button);
    }
    r.risk.style.color = hex;
    r.risk.style.background = hex + '1f';
    r.risk.style.border = '1px solid ' + hex + '59';
    r.risk.textContent = text;
    r.risk.setAttribute('aria-label', 'Риск блокировки: ' + level);
  }

  // ---------- menus ----------
  function menuFor(key) {
    var m = el('div',
      'display:block;max-height:0;opacity:0;transform:translateY(-6px);overflow:hidden;' +
      'pointer-events:none;transition:max-height 320ms ' + EASE + ',opacity 220ms ease,' +
      'transform 320ms ' + EASE + ';', rows[key].wrap);
    m.className = 'glass-menu';
    var inner = el('div', 'min-height:0;overflow:hidden;margin-top:4px;padding:10px;' + plateCss(10), m);
    inner.className = 'glass-menu-inner';
    menus[key] = { root: m, inner: inner, defTransition: m.style.transition };
    return inner;
  }

  function setMenu(key, open, instant) {
    var m = menus[key];
    if (!m) return;
    if (open) {
      closeMenus(key, true);
      m.root.style.transition = m.defTransition || '';
      m.root.style.maxHeight = (m.inner.scrollHeight + 6) + 'px';
      m.root.style.opacity = '1';
      m.root.style.transform = 'translateY(0)';
      m.root.style.pointerEvents = 'auto';
      openMenu = key;
    } else {
      // Instant close (opening another row) must not animate; the plain close
      // keeps the 320ms collapse.
      m.root.style.transition = instant ? 'none' : (m.defTransition || '');
      m.root.style.maxHeight = '0px';
      m.root.style.opacity = '0';
      m.root.style.transform = 'translateY(-6px)';
      m.root.style.pointerEvents = 'none';
      if (openMenu === key) openMenu = null;
    }
  }
  function closeMenus(except, instant) {
    Object.keys(menus).forEach(function (k) {
      if (k !== except) setMenu(k, false, instant);
    });
    if (!except) openMenu = null;
  }
  function toggleMenu(key) {
    closeColor(true);
    setMenu(key, openMenu !== key);
  }

  function bindDots(key) {
    var d = rows[key] && rows[key].dots;
    if (!d) return;
    d.addEventListener('pointerdown', stop);
    d.addEventListener('click', function (e) {
      stop(e);
      toggleMenu(key);
    });
    d.addEventListener('keydown', function (e) {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        stop(e);
        toggleMenu(key);
      }
    });
  }

  // ---------- engine picker ----------
  // Shared by the "multi" and "auto" submenus: one config key, two lists of
  // buttons that must always show the same selection.
  var ENGINE_OPTS = [
    ['maia', 'Maia — 1100-1900 (legit) elo'],
    ['nova', 'Nova — 500-2500 (legit) elo'],
    ['sf', 'Stockfish — 2500-3600 (no legit) elo']
  ];
  var engineEls = [];
  var engRow = null;
  function renderEngines() {
    engineEls.forEach(function (s) {
      var on = cfg.engine === s.key;
      s.fill.style.transform = 'scaleX(' + (on ? 1 : 0) + ')';
      s.root.style.color = on ? '#fff' : 'rgba(255,255,255,.68)';
    });
    if (engRow && engRow.label) {
      var nm = cfg.engine === 'maia' ? 'Maia' : (cfg.engine === 'nova' ? 'Nova' : 'Stockfish');
      engRow.label.textContent = 'Движок: ' + nm;
      paintRow('engine', true);
    }
  }
  function enginePicker(parent) {
    var line = el('div',
      'display:flex;flex-direction:column;align-items:stretch;gap:6px;margin-bottom:8px;' +
      'color:rgba(255,255,255,.72);font-size:11px;', parent);
    line.className = 'glass-menu-row is-engine';
    el('span', 'font:500 11px/1.3 Inter,"Segoe UI",system-ui,sans-serif;', line, 'Движок');
    var list = el('div', 'display:flex;flex-direction:column;gap:4px;width:100%;', line);
    ENGINE_OPTS.forEach(function (p) {
      var b = el('button',
        'position:relative;overflow:hidden;isolation:isolate;width:100%;text-align:left;' +
        'padding:5px 6px;border:0;border-radius:7px;background:rgba(255,255,255,.08);' +
        'color:rgba(255,255,255,.68);font:500 9.5px/1.2 Inter,sans-serif;cursor:pointer;' +
        'white-space:nowrap;transition:color 280ms ease;', list);
      b.type = 'button';
      b.className = 'glass-engine';
      var f = el('span',
        'position:absolute;left:0;top:0;right:0;bottom:0;z-index:0;border-radius:inherit;background:' + FILL_GRAD + ';' +
        'transform:scaleX(0);transform-origin:left center;pointer-events:none;' +
        'transition:transform 520ms ' + EASE + ';', b);
      el('span', 'position:relative;z-index:1;', b, p[1]);
      b.addEventListener('click', function (e) {
        e.stopPropagation();
        if (cfg.engine === p[0]) return;
        cfg.engine = p[0];
        renderEngines();
        queue();
        jelly(b);
      });
      engineEls.push({ key: p[0], root: b, fill: f });
    });
    renderEngines();
  }

  // ---------- engine tab ----------
  engRow = makeRow('engine', 'Движок: Stockfish', true);
  bindDots('engine');
  engRow.button.addEventListener('click', function () {
    toggleMenu('engine');
    jelly(engRow.button);
  });
  var engInner = menuFor('engine');
  enginePicker(engInner);

  // ---------- multi ----------
  var multi = makeRow('multi', 'Несколько вариантов ходов', true);
  bindDots('multi');
  multi.button.addEventListener('click', function () {
    cfg.multi = !cfg.multi;
    paintRow('multi', cfg.multi);
    queue();
    jelly(multi.button);
  });

  var multiInner = menuFor('multi');
  var displayRow = el('div',
    'display:flex;flex-direction:column;align-items:stretch;gap:6px;margin-bottom:8px;' +
    'color:rgba(255,255,255,.72);font-size:11px;', multiInner);
  displayRow.className = 'glass-menu-row is-display';
  el('span', 'font:500 11px/1.3 Inter,"Segoe UI",system-ui,sans-serif;', displayRow, 'Отображение');
  var seg = el('div', 'display:flex;gap:4px;flex-shrink:0;width:100%;', displayRow);
  seg.className = 'glass-menu-seg';
  [['arrows', 'стрелки'], ['squares', 'квадраты']].forEach(function (p) {
    var b = el('button',
      'position:relative;overflow:hidden;isolation:isolate;flex:1;text-align:center;' +
      'padding:5px 4px;border:0;border-radius:7px;background:rgba(255,255,255,.08);' +
      'color:rgba(255,255,255,.68);font:500 10px/1 Inter,sans-serif;cursor:pointer;white-space:nowrap;' +
      'transition:color 280ms ease;', seg);
    b.type = 'button';
    var f = el('span',
      'position:absolute;left:0;top:0;right:0;bottom:0;z-index:0;border-radius:inherit;background:' + FILL_GRAD + ';' +
      'transform:scaleX(0);transform-origin:left center;pointer-events:none;' +
      'transition:transform 520ms ' + EASE + ';', b);
    el('span', 'position:relative;z-index:1;', b, p[1]);
    b.addEventListener('click', function (e) {
      e.stopPropagation();
      cfg.style = p[0];
      cfg.arrows = p[0] === 'arrows';
      renderSeg();
      queue();
      jelly(b);
    });
    segEls.push({ key: p[0], root: b, fill: f });
  });
  function renderSeg() {
    segEls.forEach(function (s) {
      var on = cfg.style === s.key;
      s.fill.style.transform = 'scaleX(' + (on ? 1 : 0) + ')';
      s.root.style.color = on ? '#fff' : 'rgba(255,255,255,.68)';
    });
  }

  var COLOR_ROWS = [['fromColor', 'Откуда'], ['toColor', 'Куда'], ['arrowColor', 'Стрелка']];
  COLOR_ROWS.forEach(function (p) {
    var line = el('div',
      'display:flex;align-items:center;justify-content:space-between;gap:8px;' +
      'margin-bottom:8px;color:rgba(255,255,255,.72);font-size:11px;', multiInner);
    line.className = 'glass-menu-color-row';
    el('span', 'font:500 11px/1.3 Inter,"Segoe UI",system-ui,sans-serif;', line, p[1]);
    var dot = el('button',
      'width:22px;height:22px;flex:none;border:0;border-radius:6px;cursor:pointer;' +
      'box-shadow:inset 0 0 0 1px rgba(255,255,255,.22);', line);
    dot.type = 'button';
    dot.className = 'color-dot';
    dot.setAttribute('aria-label', 'Выбрать цвет');
    dot.addEventListener('pointerdown', stop);
    dot.addEventListener('click', function (e) {
      stop(e);
      if (openColor === p[0]) closeColor();
      else openPicker(p[0], dot);
    });
    dots[p[0]] = dot;
  });
  function renderColors() {
    COLOR_ROWS.forEach(function (p) {
      if (dots[p[0]]) dots[p[0]].style.background = cfg[p[0]];
    });
  }

  // ---------- accuracy ----------
  var acc = makeRow('accuracy', 'Точность', true);
  bindDots('accuracy');
  acc.button.addEventListener('click', function () {
    cfg.accuracyOn = !cfg.accuracyOn;
    paintRow('accuracy', cfg.accuracyOn);
    queue();
    jelly(acc.button);
  });

  var accInner = menuFor('accuracy');
  var accRow = el('div',
    'display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:8px;' +
    'color:rgba(255,255,255,.72);font-size:11px;', accInner);
  accRow.className = 'glass-menu-row';
  var accLabel = el('span', 'font:500 11px/1.3 Inter,"Segoe UI",system-ui,sans-serif;', accRow, '78%');
  var meter = el('div',
    'position:relative;height:12px;border-radius:999px;background:rgba(255,255,255,.1);overflow:hidden;', accInner);
  meter.className = 'glass-menu-meter';
  var meterFill = el('div',
    'position:absolute;left:0;top:0;bottom:0;width:0;' +
    'transition:width 120ms linear,background-color 180ms ease;', meter);
  meterFill.className = 'glass-menu-meter-fill';
  var accRange = el('input',
    'position:absolute;left:0;right:0;top:-4px;bottom:-4px;width:100%;height:20px;margin:0;' +
    'opacity:0;cursor:pointer;', meter);
  accRange.type = 'range';
  accRange.min = '30';
  accRange.max = '100';
  accRange.step = '1';
  accRange.className = 'acc-range';
  accRange.setAttribute('aria-label', 'Точность');
  function accColor(v) {
    return v < 50 ? '#d45a4a' : v < 70 ? '#d4b24a' : v < 90 ? '#8bc978' : '#4f8a4c';
  }
  function paintAccuracy() {
    var v = clamp(Math.round(cfg.accuracy), 30, 100);
    accLabel.textContent = v + '%';
    meterFill.style.width = (((v - 30) / 70) * 100) + '%';
    meterFill.style.background = accColor(v);
    accRange.value = String(v);
    paintRow('accuracy', cfg.accuracyOn);
    // Above 70% the app starts picking near-engine lines every move, which is
    // exactly what fair-play stats flag. Below it the tag stays off.
    riskTag('accuracy', v > 70 ? 'high' : null);
  }
  accRange.addEventListener('input', function () {
    cfg.accuracy = clamp(parseInt(accRange.value, 10) || 30, 30, 100);
    paintAccuracy();
    queue();
  });

  // ---------- stealth button ----------
  // Shows the otherwise invisible hide button while stealth is on, so there
  // is always a way back out of it.
  var sdot = makeRow('stealthDot', 'Кнопка скрытия', false);
  sdot.button.addEventListener('click', function () {
    cfg.stealthDot = !cfg.stealthDot;
    paintRow('stealthDot', cfg.stealthDot);
    queue();
    jelly(sdot.button);
  });

  // ---------- timer ----------
  // The countdown length. 0 keeps the adaptive timing chosen by the engine;
  // 1-10 s pins it to an exact number of seconds.
  var tmr = makeRow('hintDelay', 'Таймер', true);
  bindDots('hintDelay');
  var tmrInner = menuFor('hintDelay');
  var tmrRow = el('div',
    'display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:8px;' +
    'color:rgba(255,255,255,.72);font-size:11px;', tmrInner);
  tmrRow.className = 'glass-menu-row';
  var tmrLabel = el('span', 'font:500 11px/1.3 Inter,"Segoe UI",system-ui,sans-serif;', tmrRow, 'Авто');
  var tmrMeter = el('div',
    'position:relative;height:12px;border-radius:999px;background:rgba(255,255,255,.1);overflow:hidden;', tmrInner);
  tmrMeter.className = 'glass-menu-meter';
  var tmrFill = el('div',
    'position:absolute;left:0;top:0;bottom:0;width:0;' +
    'transition:width 120ms linear,background-color 180ms ease;', tmrMeter);
  tmrFill.className = 'glass-menu-meter-fill';
  var tmrRange = el('input',
    'position:absolute;left:0;right:0;top:-4px;bottom:-4px;width:100%;height:20px;margin:0;' +
    'opacity:0;cursor:pointer;', tmrMeter);
  tmrRange.type = 'range';
  tmrRange.min = '0';
  tmrRange.max = '11';
  tmrRange.step = '1';
  tmrRange.className = 'acc-range';
  tmrRange.setAttribute('aria-label', 'Таймер');
  function paintTimer() {
    var v = clamp(Math.round(cfg.hintDelay), 0, 11);
    tmrLabel.textContent = v === 0 ? 'Авто' : (v === 11 ? 'Как у соперника' : v + ' с');
    tmrFill.style.width = (v / 11 * 100) + '%';
    tmrFill.style.background = v === 0 ? 'rgba(255,255,255,.25)'
      : (v <= 3 ? '#4f8a4c' : (v <= 6 ? '#8bc978' : '#d4b24a'));
    tmrRange.value = String(v);
    paintRow('hintDelay', v > 0);
  }
  tmrRange.addEventListener('input', function () {
    cfg.hintDelay = clamp(parseInt(tmrRange.value, 10) || 0, 0, 11);
    paintTimer();
    queue();
  });

  // ---------- auto ----------
  var auto = makeRow('auto', 'Авто ход', true);
  bindDots('auto');
  riskTag('auto', 'high');
  auto.button.addEventListener('click', function () {
    cfg.auto = !cfg.auto;
    if (!cfg.auto && cfg.autoQueue) { cfg.autoQueue = false; renderQueue(); renderQueueTc(); }
    paintRow('auto', cfg.auto);
    queue();
    jelly(auto.button);
  });

  var autoInner = menuFor('auto');
  var speedLine = el('div',
    'display:flex;flex-direction:column;align-items:stretch;gap:6px;margin-bottom:8px;' +
    'color:rgba(255,255,255,.72);font-size:11px;', autoInner);
  speedLine.className = 'glass-menu-row is-speed';
  el('span', 'font:500 11px/1.3 Inter,"Segoe UI",system-ui,sans-serif;', speedLine, 'Скорость');
  var speedSeg = el('div', 'display:flex;gap:4px;flex-shrink:0;width:100%;', speedLine);
  speedSeg.className = 'glass-menu-seg';
  var modeEls = [];
  [['0', 'Обычный'], ['2', 'Пуля'], ['3', '0 сек']].forEach(function (p) {
    var b = el('button',
      'position:relative;overflow:hidden;isolation:isolate;flex:1;text-align:center;' +
      'padding:5px 2px;border:0;border-radius:7px;background:rgba(255,255,255,.08);' +
      'color:rgba(255,255,255,.68);font:500 9.5px/1 Inter,sans-serif;cursor:pointer;white-space:nowrap;' +
      'transition:color 280ms ease;', speedSeg);
    b.type = 'button';
    b.className = 'glass-mode';
    var f = el('span',
      'position:absolute;left:0;top:0;right:0;bottom:0;z-index:0;border-radius:inherit;background:' + FILL_GRAD + ';' +
      'transform:scaleX(0);transform-origin:left center;pointer-events:none;' +
      'transition:transform 520ms ' + EASE + ';', b);
    el('span', 'position:relative;z-index:1;', b, p[1]);
    b.addEventListener('click', function (e) {
      e.stopPropagation();
      cfg.autoMode = parseInt(p[0], 10);
      renderAutoMode();
      queue();
      jelly(b);
    });
    modeEls.push({ mode: parseInt(p[0], 10), root: b, fill: f });
  });
  function renderAutoMode() {
    modeEls.forEach(function (s) {
      var on = cfg.autoMode === s.mode;
      s.fill.style.transform = 'scaleX(' + (on ? 1 : 0) + ')';
      s.root.style.color = on ? '#fff' : 'rgba(255,255,255,.68)';
    });
  }

  // Captures only: the hand plays the manoeuvres, the assistant steps in
  // just to take a piece.
  var takesLine = el('div',
    'display:flex;align-items:center;justify-content:space-between;gap:8px;' +
    'margin-bottom:8px;color:rgba(255,255,255,.72);font-size:11px;', autoInner);
  takesLine.className = 'glass-menu-row is-takes';
  el('span', 'font:500 11px/1.3 Inter,"Segoe UI",system-ui,sans-serif;', takesLine, 'Только взятия');
  var takesBtn = el('button',
    'position:relative;overflow:hidden;isolation:isolate;flex:none;padding:5px 12px;' +
    'border:0;border-radius:7px;background:rgba(255,255,255,.08);' +
    'color:rgba(255,255,255,.68);font:500 9.5px/1 Inter,sans-serif;cursor:pointer;' +
    'transition:color 280ms ease;', takesLine);
  takesBtn.type = 'button';
  takesBtn.className = 'glass-takes';
  var takesFill = el('span',
    'position:absolute;left:0;top:0;right:0;bottom:0;z-index:0;border-radius:inherit;background:' + FILL_GRAD + ';' +
    'transform:scaleX(0);transform-origin:left center;pointer-events:none;' +
    'transition:transform 520ms ' + EASE + ';', takesBtn);
  var takesLabel = el('span', 'position:relative;z-index:1;', takesBtn, 'выкл');
  function renderTakes() {
    var on = !!cfg.autoTakes;
    takesFill.style.transform = 'scaleX(' + (on ? 1 : 0) + ')';
    takesBtn.style.color = on ? '#fff' : 'rgba(255,255,255,.68)';
    takesLabel.textContent = on ? 'вкл' : 'выкл';
  }
  takesBtn.addEventListener('click', function (e) {
    e.stopPropagation();
    cfg.autoTakes = !cfg.autoTakes;
    if (cfg.autoTakes && cfg.autoQueue) { cfg.autoQueue = false; renderQueue(); renderQueueTc(); }
    // The rule only means something with the mover switched on.
    if (cfg.autoTakes && !cfg.auto) {
      cfg.auto = true;
      paintRow('auto', true);
    }
    renderTakes();
    queue();
    jelly(takesBtn);
  });

  // ---------- auto match launcher ----------
  // Own tab: the row arms the queue, the submenu picks the clock. The queue
  // joins the pool, plays the game out and joins the next one.
  var QUEUE_TCS = ['Пуля 1+0', 'Блиц 3+0', 'Рапид 10+0', 'Рапид 15+10'];
  var match = makeRow('match', 'Авто запуск матча', true);
  bindDots('match');
  riskTag('match', 'high');
  match.button.addEventListener('click', function () {
    cfg.autoQueue = !cfg.autoQueue;
    // A queued game is played by the mover, so it has to come along.
    if (cfg.autoQueue) {
      cfg.auto = true;
      cfg.autoTakes = false;
      paintRow('auto', true);
      renderTakes();
    }
    renderQueue();
    queue();
    jelly(match.button);
  });

  var matchInner = menuFor('match');
  function renderQueue() {
    paintRow('match', !!cfg.autoQueue);
    renderQueueTc();
  }

  // Visible, direct selection rather than cycling through controls one by one.
  var tcLine = el('div',
    'display:flex;flex-direction:column;gap:6px;margin-bottom:8px;' +
    'color:rgba(255,255,255,.72);font-size:11px;', matchInner);
  tcLine.className = 'glass-menu-row is-queue-tc';
  el('span', 'font:500 11px/1.3 Inter,"Segoe UI",system-ui,sans-serif;', tcLine, 'Режим игры');
  var tcButtonsRow = el('div', 'display:flex;flex-wrap:wrap;gap:4px;', tcLine);
  var tcButtons = [];
  QUEUE_TCS.forEach(function (label, i) {
    var btn = el('button',
      'border:0;border-radius:7px;padding:6px 8px;cursor:pointer;' +
      'font:500 10px/1.15 Inter,system-ui,sans-serif;transition:background 200ms,color 200ms;',
      tcButtonsRow, label);
    btn.type = 'button';
    btn.className = 'glass-queue-tc';
    btn.setAttribute('aria-label', label);
    btn.addEventListener('click', function (e) {
      e.stopPropagation();
      cfg.queueTc = i;
      renderQueueTc();
      queue();
      jelly(btn);
    });
    tcButtons.push(btn);
  });
  function renderQueueTc() {
    tcButtons.forEach(function (btn, i) {
      var selected = (cfg.queueTc | 0) === i;
      btn.style.background = selected ? '#0f8d82' : 'rgba(255,255,255,.08)';
      btn.style.color = selected ? '#fff' : 'rgba(255,255,255,.68)';
      btn.setAttribute('aria-pressed', selected ? 'true' : 'false');
    });
  }

  var openLine = el('div',
    'display:flex;flex-direction:column;gap:5px;' +
    'color:rgba(255,255,255,.72);font-size:11px;', autoInner);
  openLine.className = 'glass-menu-open';
  el('span', 'font:500 11px/1.3 Inter,"Segoe UI",system-ui,sans-serif;', openLine, 'Дебют (SAN)');
  var openInput = el('input',
    'width:100%;box-sizing:border-box;border:0;border-radius:7px;padding:5px 6px;' +
    'background:rgba(255,255,255,.08);color:#f2f1ed;outline:none;' +
    'font:500 9.5px/1.25 Inter,"Segoe UI",system-ui,sans-serif;', openLine);
  openInput.type = 'text';
  openInput.className = 'glass-open-input';
  openInput.placeholder = 'e4 e5 Nf3 Nc6';
  openInput.autocomplete = 'off';
  openInput.autocapitalize = 'off';
  openInput.spellcheck = false;
  openInput.setAttribute('aria-label', 'Дебют или гамбит в SAN');
  openInput.addEventListener('pointerdown', function (e) { e.stopPropagation(); });
  var openBtns = el('div', 'display:flex;gap:4px;margin-top:1px;', openLine);
  var openSave = el('button',
    'flex:1;border:0;border-radius:6px;padding:4px 6px;background:rgba(255,255,255,.1);' +
    'color:rgba(255,255,255,.82);font:500 9.5px/1 Inter,sans-serif;cursor:pointer;', openBtns, 'Сохранить');
  openSave.type = 'button';
  openSave.className = 'glass-open-save';
  var openReset = el('button',
    'flex:none;border:0;border-radius:6px;padding:4px 6px;background:rgba(255,255,255,.06);' +
    'color:rgba(255,255,255,.58);font:500 9.5px/1 Inter,sans-serif;cursor:pointer;', openBtns, 'Сброс');
  openReset.type = 'button';
  openReset.className = 'glass-open-reset';
  function saveOpening() {
    var v = (openInput.value || '').replace(/\s+/g, ' ').trim();
    cfg.opening = v;
    openInput.value = v;
    queue();
    jelly(openSave);
  }
  openSave.addEventListener('click', function (e) { e.stopPropagation(); saveOpening(); });
  openReset.addEventListener('click', function (e) {
    e.stopPropagation();
    cfg.opening = '';
    openInput.value = '';
    queue();
    jelly(openReset);
  });
  openInput.addEventListener('keydown', function (e) {
    if (e.key === 'Enter') { e.preventDefault(); saveOpening(); }
  });

  // ---------- color popup ----------
  var pop = el('div',
    'position:absolute;left:146px;right:10px;bottom:12px;z-index:20;padding:10px;' + plateCss(10) +
    'display:none;opacity:0;transform:translateY(8px) scale(.9);', panel);
  pop.className = 'color-pop';
  var area = el('div',
    'position:relative;width:100%;height:96px;border-radius:8px;overflow:hidden;touch-action:none;cursor:crosshair;' +
    'background-image:linear-gradient(to top,#000,transparent),linear-gradient(to right,#fff,transparent);', pop);
  area.className = 'color-area';
  var areaDot = el('div',
    'position:absolute;width:12px;height:12px;margin:-6px 0 0 -6px;border-radius:50%;' +
    'border:2px solid #fff;box-shadow:0 0 0 1px rgba(0,0,0,.35);pointer-events:none;', area);
  areaDot.className = 'color-area-dot';
  var hue = el('div',
    'position:relative;width:100%;height:10px;margin:10px 0 0;border-radius:999px;' +
    'background:linear-gradient(90deg,#f00,#ff0,#0f0,#0ff,#00f,#f0f,#f00);' +
    'box-shadow:0 0 0 1px rgba(0,0,0,.35);cursor:pointer;touch-action:none;', pop);
  hue.className = 'color-hue';
  var hueDot = el('div',
    'position:absolute;top:50%;width:14px;height:14px;margin:-7px 0 0 -7px;border-radius:50%;' +
    'border:2px solid #fff;background:transparent;box-shadow:0 0 0 1px rgba(0,0,0,.45);' +
    'pointer-events:none;', hue);
  hueDot.className = 'color-hue-dot';
  var ok = el('button',
    'margin-top:8px;width:100%;border:0;border-radius:8px;padding:5px;background:rgba(255,255,255,.12);' +
    'color:rgba(255,255,255,.88);font:500 11px/1 Inter,sans-serif;cursor:pointer;', pop, 'ok');
  ok.type = 'button';
  ok.className = 'color-ok';

  function hsv2hex(h, s, v) {
    var sat = s / 100, val = v / 100;
    var c = val * sat, x = c * (1 - Math.abs(((h / 60) % 2) - 1)), m = val - c;
    var r = 0, g = 0, b = 0;
    if (h < 60) { r = c; g = x; } else if (h < 120) { r = x; g = c; }
    else if (h < 180) { g = c; b = x; } else if (h < 240) { g = x; b = c; }
    else if (h < 300) { r = x; b = c; } else { r = c; b = x; }
    function q(n) { return Math.round((n + m) * 255).toString(16).padStart(2, '0'); }
    return '#' + q(r) + q(g) + q(b);
  }
  function hex2hsv(hex) {
    var m = /^#?([a-f\d]{2})([a-f\d]{2})([a-f\d]{2})$/i.exec(hex);
    if (!m) return { h: 0, s: 0, v: 100 };
    var r = parseInt(m[1], 16) / 255, g = parseInt(m[2], 16) / 255, b = parseInt(m[3], 16) / 255;
    var max = Math.max(r, g, b), min = Math.min(r, g, b), d = max - min;
    var h = 0;
    if (d) {
      if (max === r) h = ((g - b) / d) % 6;
      else if (max === g) h = (b - r) / d + 2;
      else h = (r - g) / d + 4;
      h *= 60;
      if (h < 0) h += 360;
    }
    return { h: h, s: max ? (d / max) * 100 : 0, v: max * 100 };
  }
  function paintPicker() {
    area.style.backgroundColor = 'hsl(' + draft.h + ' 100% 50%)';
    areaDot.style.left = draft.s + '%';
    areaDot.style.top = (100 - draft.v) + '%';
    areaDot.style.background = hsv2hex(draft.h, draft.s, draft.v);
    hueDot.style.left = ((draft.h / 360) * 100) + '%';
  }
  function pickArea(e) {
    var r = area.getBoundingClientRect();
    if (!r.width || !r.height) return;
    draft.s = clamp(((e.clientX - r.left) / r.width) * 100, 0, 100);
    draft.v = clamp(100 - ((e.clientY - r.top) / r.height) * 100, 0, 100);
    paintPicker();
    liveColor();
  }
  function pickHue(e) {
    var r = hue.getBoundingClientRect();
    if (!r.width) return;
    draft.h = clamp(((e.clientX - r.left) / r.width) * 360, 0, 360);
    paintPicker();
    liveColor();
  }
  // The colour follows the finger instead of waiting for OK, so the layer on
  // the board changes while the picker is still open.
  function liveColor() {
    if (!openColor) return;
    cfg[openColor] = hsv2hex(draft.h, draft.s, draft.v);
    renderColors();
    queue();
  }
  area.addEventListener('pointerdown', function (e) {
    e.preventDefault(); e.stopPropagation();
    picking = 'area';
    pickArea(e);
  });
  hue.addEventListener('pointerdown', function (e) {
    e.preventDefault(); e.stopPropagation();
    picking = 'hue';
    pickHue(e);
  });
  document.addEventListener('pointermove', function (e) {
    if (!picking) return;
    if (picking === 'area') pickArea(e);
    else pickHue(e);
  }, { passive: true });
  document.addEventListener('pointerup', function () { picking = null; }, { passive: true });
  document.addEventListener('pointercancel', function () { picking = null; }, { passive: true });

  function openPicker(key, anchor) {
    openColor = key;
    draft = hex2hsv(cfg[key]);
    paintPicker();
    colorOpens++;
    pop.style.display = 'block';
    pop.style.transition = 'none';
    pop.style.opacity = '0';
    pop.style.transform = 'translateY(8px) scale(.9)';
    requestAnimationFrame(function () {
      pop.style.transition = 'opacity 200ms ease,transform 300ms ' + EASE;
      pop.style.opacity = '1';
      pop.style.transform = 'translateY(0) scale(1)';
      if (!reduced() && pop.animate) {
        pop.animate([
          { transform: 'translateY(8px) scale(.82,.92)' },
          { transform: 'translateY(0) scale(1.05,.95)', offset: .34 },
          { transform: 'translateY(0) scale(.98,1.03)', offset: .6 },
          { transform: 'translateY(0) scale(1.01,.99)', offset: .8 },
          { transform: 'translateY(0) scale(1)' }
        ], { duration: 440, easing: EASE });
      }
    });
    if (anchor) jelly(anchor);
  }
  function closeColor(instant) {
    if (!openColor) return;
    openColor = null;
    colorCloses++;
    if (instant || reduced() || !pop.animate) {
      pop.style.display = 'none';
      pop.style.opacity = '0';
      return;
    }
    pop.style.transition = 'opacity 300ms ease,transform 300ms ' + EASE;
    pop.style.opacity = '0';
    pop.style.transform = 'translateY(6px) scale(.88)';
    setTimeout(function () {
      if (!openColor) pop.style.display = 'none';
    }, 300);
  }
  ok.addEventListener('click', function (e) {
    e.stopPropagation();
    if (!openColor) return;
    cfg[openColor] = hsv2hex(draft.h, draft.s, draft.v);
    okClicks++;
    renderColors();
    jelly(dots[openColor]);
    closeColor();
    queue();
  });
  pop.addEventListener('pointerdown', stop);

  // ---------- config push ----------
  function queue() {
    if (queued) clearTimeout(queued);
    queued = setTimeout(pushConfig, 120);
  }
  function pushConfig() {
    queued = 0;
    // Persist on every change: page storage survives reloads and finished
    // games, the native snapshot survives an app restart.
    try { localStorage.setItem('p_v3', JSON.stringify(cfg)); } catch (e) {}
    try {
      if (window.webkit && window.webkit.messageHandlers && window.webkit.messageHandlers.caCfg) {
        window.webkit.messageHandlers.caCfg.postMessage(JSON.stringify(cfg));
        // Delivered natively — no navigation attempt, so the page never sees a
        // failed `ca:` load on every slider tick.
        lastConfigUrl = 'bridge';
        return;
      }
    } catch (e) {}
    // Primary path: the JS bridge. On lichess an active game installs an
    // beforeunload handler, so the old ca://cfg navigation popped
    // "Do you want to close the page?" and the config never arrived.
    if (window.caHost && typeof window.caHost.cfg === 'function') {
      try { window.caHost.cfg(JSON.stringify(cfg)); return; } catch (e) {}
    }
    var url = 'ca://cfg?accuracy=' + cfg.accuracy +
      '&accuracyOn=' + (cfg.accuracyOn ? 1 : 0) +
      '&rating=' + cfg.rating +
      '&multi=' + (cfg.multi ? 1 : 0) +
      '&arrows=' + (cfg.arrows ? 1 : 0) +
      '&auto=' + (cfg.auto ? 1 : 0) +
      '&timing=' + (cfg.timing ? 1 : 0) +
      '&focusPause=' + (cfg.focusPause ? 1 : 0) +
      '&weakMoves=' + (cfg.weakMoves ? 1 : 0) +
      '&proctorGuard=' + (cfg.proctorGuard ? 1 : 0) +
      '&autoTakes=' + (cfg.autoTakes ? 1 : 0) +
      '&stealthDot=' + (cfg.stealthDot ? 1 : 0) +
      '&hintDelay=' + (cfg.hintDelay | 0) +
      '&autoMode=' + cfg.autoMode +
      '&autoQueue=' + (cfg.autoQueue ? 1 : 0) +
      '&queueTc=' + (cfg.queueTc | 0) +
      '&engine=' + encodeURIComponent(cfg.engine || 'sf') +
      '&opening=' + encodeURIComponent(cfg.opening || '') +
      '&style=' + cfg.style +
      '&fromColor=' + encodeURIComponent(cfg.fromColor) +
      '&toColor=' + encodeURIComponent(cfg.toColor) +
      '&arrowColor=' + encodeURIComponent(cfg.arrowColor);
    lastConfigUrl = url;
    if (window.__qxGuiNoNav) return;
    try { location.href = url; } catch (e) {}
  }

  // ---------- timing toast ----------
  var toast = el('div',
    'position:fixed;left:50%;bottom:19%;transform:translate(-50%,14px);z-index:2147483646;' +
    'display:none;align-items:center;gap:8px;padding:7px 12px 7px 7px;border-radius:999px;' +
    'background:rgba(18,20,26,.84);color:' + TEXT + ';' +
    '-webkit-backdrop-filter:blur(12px) saturate(140%);backdrop-filter:blur(12px) saturate(140%);' +
    'box-shadow:0 12px 30px rgba(0,0,0,.35);opacity:0;pointer-events:none;' +
    'font-family:Inter,"Segoe UI",system-ui,sans-serif;transition:opacity 220ms ease,transform 260ms ' + EASE + ';', null);
  var toastAvatar = el('img',
    'width:24px;height:24px;flex:none;object-fit:cover;border-radius:50%;' +
    'border:2px solid rgba(255,255,255,.85);box-shadow:0 3px 10px rgba(0,0,0,.35);', toast);
  toastAvatar.src = window.__qxGuiAvatar || '';
  toastAvatar.alt = '';
  toastAvatar.draggable = false;
  var toastText = el('div',
    'font-size:12.5px;font-weight:500;color:' + TEXT + ';white-space:nowrap;', toast, '');

  function guiState() {
    try {
      return window.__qx && window.__qx.getGuiState ? window.__qx.getGuiState() : null;
    } catch (e) { return null; }
  }
  function showToast(txt) {
    if (window.__qx && window.__qx.stealth) {
      if (toastShown) hideToast();
      return;
    }
    if (toastText.textContent !== txt) toastText.textContent = txt;
    if (toastShown) return;
    toastShown = true;
    if (toastTimer) { clearTimeout(toastTimer); toastTimer = 0; }
    // Into the DOM only while it is actually on screen.
    if (!toast.parentNode) document.documentElement.appendChild(toast);
    toast.style.display = 'flex';
    requestAnimationFrame(function () {
      toast.style.opacity = '1';
      toast.style.transform = 'translate(-50%,0)';
      if (!reduced() && toast.animate) {
        toast.animate([
          { opacity: 0, transform: 'translate(-50%,14px) scale(.94)' },
          { opacity: 1, transform: 'translate(-50%,-2px) scale(1.015)', offset: .7 },
          { opacity: 1, transform: 'translate(-50%,0) scale(1)' }
        ], { duration: 280, easing: EASE });
      }
    });
  }
  function hideToast() {
    if (!toastShown) return;
    toastShown = false;
    toast.style.opacity = '0';
    toast.style.transform = 'translate(-50%,14px)';
    toastTimer = setTimeout(function () {
      toast.style.display = 'none';
      try { if (toast.parentNode) toast.parentNode.removeChild(toast); } catch (e) {}
      toastTimer = 0;
    }, 230);
  }

  setInterval(function () {
    var g = guiState();
    if (g && g.our && !g.proctor && !g.stealth && ((g.autoMode | 0) === 3 || !g.auto)) {
      // Red while the suggested move is still "powering up", green the moment
      // the countdown reaches zero.
      var ready = (g.delaySec | 0) <= 0;
      toast.style.boxShadow = ready
        ? '0 0 0 1.5px #22c55e, 0 12px 30px rgba(0,0,0,.35)'
        : '0 0 0 1.5px #ef4444, 0 12px 30px rgba(0,0,0,.35)';
      toastText.style.color = ready ? '#22c55e' : TEXT;
      showToast('Лучший ход - через ' + g.delaySec + ' секунд.');
    } else {
      hideToast();
    }
  }, 240);

  // ---------- open / close / apply ----------
  function notifyNativeClose() {
    try {
      if (window.caHost && typeof caHost.closeGui === 'function') {
        caHost.closeGui();
        return;
      }
      if (!window.__qxGuiNoNav) location.href = 'ca://close';
    } catch (e) {}
  }
  function open() {
    if (!root.parentNode) document.documentElement.appendChild(root);
    attachPressCss();
    root.style.display = 'flex';
    clampPanelPos();
    closeMenus(null, true);
    closeColor(true);
    if (reduced() || !panel.animate) return;
    panel.animate([
      { opacity: 0, transform: panelTf(0, 18, .98) },
      { opacity: 1, transform: panelTf(0, 0, 1) }
    ], { duration: 620, easing: 'cubic-bezier(.2,.8,.2,1)' });
  }
  function close() {
    if (root.style.display === 'none') return;
    closeMenus(null, true);
    closeColor(true);
    var done = function () {
      root.style.display = 'none';
      // Out of the document while closed: nothing to find by scanning the DOM.
      try { if (root.parentNode) root.parentNode.removeChild(root); } catch (e) {}
      detachPressCss();
      try { if (toast.parentNode) toast.parentNode.removeChild(toast); } catch (e) {}
      notifyNativeClose();
    };
    if (reduced() || !panel.animate) { done(); return; }
    panel.animate([
      { opacity: 1, transform: panelTf(0, 0, 1) },
      { transform: panelTf(0, -3, 1.018), offset: .34 },
      { opacity: 0, transform: panelTf(0, 10, .94) }
    ], { duration: 300, easing: 'cubic-bezier(.4,0,.7,1)' }).onfinish = done;
  }

  function apply(c) {
    if (!c) return;
    if (typeof c.accuracy === 'number') cfg.accuracy = clamp(Math.round(c.accuracy), 30, 100);
    if (typeof c.accuracyOn === 'boolean') cfg.accuracyOn = c.accuracyOn;
    if (typeof c.rating === 'number') cfg.rating = clamp(Math.round(c.rating), 400, 2900);
    if (typeof c.multi === 'boolean') cfg.multi = c.multi;
    if (typeof c.auto === 'boolean') cfg.auto = c.auto;
    if (typeof c.timing === 'boolean') cfg.timing = c.timing;
    if (typeof c.focusPause === 'boolean') cfg.focusPause = c.focusPause;
    if (typeof c.weakMoves === 'boolean') cfg.weakMoves = c.weakMoves;
    if (typeof c.proctorGuard === 'boolean') cfg.proctorGuard = c.proctorGuard;
    if (typeof c.autoTakes === 'boolean') cfg.autoTakes = c.autoTakes;
    if (typeof c.stealthDot === 'boolean') cfg.stealthDot = c.stealthDot;
    if (typeof c.hintDelay === 'number') {
      cfg.hintDelay = Math.max(0, Math.min(11, Math.round(c.hintDelay)));
    }
    if (typeof c.autoQueue === 'boolean') cfg.autoQueue = c.autoQueue;
    if (typeof c.queueTc === 'number') {
      cfg.queueTc = Math.max(0, Math.min(3, Math.round(c.queueTc)));
    }
    if (typeof c.autoMode === 'number') {
      cfg.autoMode = clamp(Math.round(c.autoMode), 0, 3);
      if (cfg.autoMode === 1) cfg.autoMode = 2;
    }
    if (typeof c.opening === 'string') cfg.opening = c.opening;
    if (c.engine === 'maia' || c.engine === 'nova' || c.engine === 'sf') cfg.engine = c.engine;
    if (typeof c.arrows === 'boolean') cfg.arrows = c.arrows;
    if (c.style === 'arrows' || c.style === 'squares') {
      cfg.style = c.style;
      cfg.arrows = cfg.style === 'arrows';
    }
    if (c.fromColor) cfg.fromColor = c.fromColor;
    if (c.toColor) cfg.toColor = c.toColor;
    if (c.arrowColor) cfg.arrowColor = c.arrowColor;
    paintRow('multi', cfg.multi);
    paintRow('auto', cfg.auto);
    paintRow('stealthDot', cfg.stealthDot);
    paintTimer();
    paintAccuracy();
    renderSeg();
    renderEngines();
    renderColors();
    renderAutoMode();
    renderTakes();
    renderQueue();
    renderQueueTc();
    openInput.value = cfg.opening || '';
  }

  closeBtn.addEventListener('click', function (e) {
    e.stopPropagation();
    close();
  });

  window.__qxGui = {
    open: open,
    close: close,
    apply: apply,
    state: function () {
      return {
        cfg: {
          accuracy: cfg.accuracy, accuracyOn: cfg.accuracyOn, rating: cfg.rating,
          multi: cfg.multi, auto: cfg.auto, timing: cfg.timing, focusPause: cfg.focusPause,
          weakMoves: cfg.weakMoves, proctorGuard: cfg.proctorGuard,
          stealthDot: cfg.stealthDot,
          hintDelay: cfg.hintDelay,
          autoTakes: cfg.autoTakes,
          autoQueue: cfg.autoQueue,
          queueTc: cfg.queueTc,
          autoMode: cfg.autoMode, engine: cfg.engine, opening: cfg.opening,
          style: cfg.style, fromColor: cfg.fromColor, toColor: cfg.toColor, arrowColor: cfg.arrowColor
        },
        openMenu: openMenu, openColor: openColor,
        colorOpens: colorOpens, colorCloses: colorCloses, okClicks: okClicks,
        lastUrl: lastConfigUrl,
        boardReady: !!boardImg, boardYaw: boardYaw,
        panelX: Math.round(panelPos.x), panelY: Math.round(panelPos.y),
        panelDragging: !!panelDrag,
        visible: root.style.display !== 'none'
      };
    }
  };
  // Hidden from enumeration as well, so Object.keys(window) stays clean.
  try {
    Object.defineProperty(window, '__qxGui', {
      value: window.__qxGui,
      enumerable: false,
      configurable: true
    });
  } catch (e) {}
  // and app restarts), then whatever the native side seeded at document start.
  try {
    var rawSaved = null;
    try { rawSaved = localStorage.getItem('p_v3') || localStorage.getItem('ca_cfg'); } catch (e) {}
    if (!rawSaved && window.__qxSavedCfg) rawSaved = JSON.stringify(window.__qxSavedCfg);
    if (rawSaved) {
      var saved = JSON.parse(rawSaved);
      Object.keys(saved).forEach(function (k) {
        if (saved[k] !== null && typeof saved[k] !== 'undefined') cfg[k] = saved[k];
      });
    }
  } catch (e) {}
  apply(cfg);
  try { if (window.__qx && window.__qx.setConfig) window.__qx.setConfig(cfg); } catch (e) {}
})();
