// JavaScript / cheat.js / injected into chess.com or lichess.org inside Android WebView / board read + Stockfish hints.
(function () {
    'use strict';
    // No CFBridge, no __sf* globals. One neutral handle, attached to an engine
    // supplied by the host as a plain callback.
    if (window.__qx) return;

    // Both sites ship the same feature set here; only the DOM and the move
    // channel differ. The host app loads the matching site per build flavor.
    var SITE = /lichess/i.test(String(window.location && window.location.host || '')) ? 'lichess' : 'chesscom';

    // chessground refuses synthetic input: drag.start bails on e.isTrusted
    // unless trustAllEvents is on (it is not), keyboardMove filters keyup the
    // same way. On modern Chromium isTrusted is a non-configurable own
    // property of every event — neither the prototype nor the instance can be
    // shadowed, so the events we dispatch are always dropped there. The
    // working path is calling the board's own handlers directly through the
    // listener registry installed by hook.js before the page scripts run.
    if (SITE === 'lichess') {
        try {
            var dsc = Object.getOwnPropertyDescriptor(Event.prototype, 'isTrusted');
            if (dsc && typeof dsc.get === 'function' && dsc.configurable) {
                Object.defineProperty(Event.prototype, 'isTrusted', {
                    get: function () { return true; },
                    configurable: true
                });
            }
        } catch (e) {}
        // Late injection (hook.js missed the page start): take the registry
        // from here, listeners bound before this point stay unreachable.
        if (!window.__qxHook && typeof window.__qxHookInstall === 'function') {
            try { window.__qxHookInstall(); } catch (e) {}
        }
    }

    var FILES = 'abcdefgh';
    var PIECE = { pawn: 'p', knight: 'n', bishop: 'b', rook: 'r', queen: 'q', king: 'k' };
    var PIECE_RU = { p: 'Пешка', n: 'Конь', b: 'Слон', r: 'Ладья', q: 'Ферзь', k: 'Король' };

    // lichess stamps the whole round payload (player color, opponent rating,
    // tournament id, starting FEN) into <script id="page-init-data"> and the
    // page module deletes it right after boot. The host shim copies it into
    // window.__qxRoundInit before that happens; this only parses the copy.
    function roundData() {
        if (CF.__rd) return CF.__rd;
        try {
            var raw = window.__qxRoundInit;
            if (!raw) {
                var s = document.getElementById('page-init-data');
                if (s) raw = s.textContent;
            }
            if (raw) {
                var o = JSON.parse(raw);
                if (o && o.data && o.data.player && o.data.player.color) CF.__rd = o.data;
            }
        } catch (e) {}
        return CF.__rd;
    }

    var CF = {
        enabled: true,
        think: 1500,
        board: null,
        castling: 'KQkq',
        ep: '-',
        side: 'w',
        myColor: 'w',
        teamLocked: false,
        manualTeam: false,
        busy: false,
        pendingFen: '',
        analyzeAt: 0,
        hint: null,
        hintPiece: null,
        marker: false,
        status: 'Нет игры',
        engineInit: false,
        engineSend: null,
        mpv: 0,
        candidates: [],
        display: [],
        chosen: null,
        reanalyze: false,
        moveCount: 0,
        lastEval: 0,
        lastMate: false,
        lastThinkMs: 0,
        markerRect: '',
        autoTimer: 0,
        autoFen: '',
        autoQuiet: '',
        autoBusy: false,
        blunderQuota: 0,
        blundersUsed: 0,
        bestDelayMs: 1800,
        complexity: 0.5,
        moveKind: '',
        autoDue: 0,
        autoSetAt: 0,
        autoCheckAt: 0,
        autoTries: 0,
        analyzedFen: '',
        book: null,
        hiddenAt: 0,
        autoMv: '',
        blunderMoves: [],
        oppElo: 0,
        oppEloBest: 0,
        eloBest: 0,
        oppEloTurn: -1,
        oppEloMissTurn: -1,
        iprSum: 0,
        iprN: 0,
        iprRating: 0,
        topStreak: 0,
        awayMs: 0,
        awayCount: 0,
        proctor: false,
        stealth: true,
        config: {
            accuracy: 78,
            accuracyOn: false,
            rating: 1500,
            multi: false,
            auto: false,
            timing: true,
            focusPause: true,
            weakMoves: false,
            proctorGuard: true,
            hintDelay: 0,
            autoTakes: false,
            autoMode: 0,
            autoQueue: false,
            queueTc: 0,
            engine: 'sf',
            opening: '',
            style: 'arrows',
            fromColor: '#14B8A6',
            toColor: '#14B8A6',
            arrowColor: '#14B8A6'
        }
    };
    try {
        Object.defineProperty(window, '__qx', {
            value: CF,
            enumerable: false,
            configurable: false,
            writable: false
        });
    } catch (e) {
        window.__qx = CF;
    }

    function status(t) {
        CF.status = t;
    }

    function logLine(t) {
        // No on-screen log: the hint itself is the only visible feedback.
    }

    function reportTeam() {
    }

    CF.setTeam = function (c) {
        c = (c === 'b') ? 'b' : 'w';
        CF.myColor = c;
        CF.teamLocked = true;
        CF.manualTeam = true;
        CF.hint = null;
        clearHint();
        reportTeam();
        maybeAnalyze();
        return CF.myColor;
    };

    function pieceTitle(p) {
        return PIECE_RU[p] || 'Фигура';
    }

    function hintText(mv) {
        var from = mv.slice(0, 2), to = mv.slice(2, 4);
        var pc = CF.board && CF.board[sqIndex(from)];
        return pieceTitle(pc && pc.p) + ' ' + from + ' → ' + to;
    }

    CF.setEnabled = function (v) {
        CF.enabled = !!v;
        if (!CF.enabled) { clearHint(); CF.hint = null; status('ХИНТ ВЫКЛ'); }
        else status('ХИНТ ВКЛ');
    };

    // Stealth: the hint layer disappears from the screen, analysis and the
    // auto mover keep running.
    CF.fullOff = false;
    CF.setFullOff = function (v) {
        CF.fullOff = !!v;
        syncBoardDom();
    };

    CF.setStealth = function (v) {
        CF.stealth = !!v;
        if (CF.stealth) {
            status('СТЕЛС');
            syncBoardDom();
        } else {
            status('ХИНТ ВКЛ');
            drawHint();
            syncBoardDom();
        }
    };

    CF.setDepth = function (ms) {
        CF.think = Math.max(300, Math.min(6000, parseInt(ms, 10) || 1500));
        status('ВРЕМЯ ' + (CF.think / 1000).toFixed(1) + 'с');
    };

    function cancelAuto() {
        if (CF.autoTimer) { clearTimeout(CF.autoTimer); CF.autoTimer = 0; }
        CF.autoFen = '';
        CF.autoMv = '';
        CF.autoDue = 0;
        CF.autoSetAt = 0;
        CF.autoCheckAt = 0;
        CF.autoTries = 0;
        CF.autoBusy = false;
    }

    // A game gets 2 or 3 deliberately weak moves scattered through the middle.
    // They are planned up front instead of fired by a fixed timer, so neither
    // the count nor the spacing becomes a pattern.
    function planBlunders() {
        CF.blundersUsed = 0;
        CF.blunderMoves = [];
        if (!CF.config.weakMoves) { CF.blunderQuota = 0; return; }
        var quota = 2 + (Math.random() < 0.5 ? 0 : 1);
        CF.blunderQuota = quota;
        while (CF.blunderMoves.length < quota) {
            var n = 6 + Math.floor(Math.random() * 36);
            if (CF.blunderMoves.indexOf(n) < 0) CF.blunderMoves.push(n);
        }
    }

    CF.setConfig = function (c) {
        if (!c) return CF.config;
        var accChanged = false, multiChanged = false, ratingChanged = false, engineChanged = false;
        var modeChanged = false, bookChanged = false;
        if (typeof c.accuracyOn === 'boolean' && c.accuracyOn !== CF.config.accuracyOn) {
            CF.config.accuracyOn = c.accuracyOn;
            accChanged = true;
        }
        if (typeof c.accuracy === 'number') {
            var a = Math.max(20, Math.min(100, Math.round(c.accuracy)));
            if (a !== CF.config.accuracy) { CF.config.accuracy = a; accChanged = true; }
        }
        if (typeof c.rating === 'number') {
            var r = Math.max(400, Math.min(2900, Math.round(c.rating)));
            if (r !== CF.config.rating) { CF.config.rating = r; ratingChanged = true; }
        }
        if (typeof c.multi === 'boolean' && c.multi !== CF.config.multi) {
            CF.config.multi = c.multi;
            multiChanged = true;
        }
        if (typeof c.auto === 'boolean' && c.auto !== CF.config.auto) {
            CF.config.auto = c.auto;
            cancelAuto();
            if (c.auto) armAuto();
        }
        if (typeof c.autoMode === 'number') {
            var mode = Math.max(0, Math.min(3, Math.round(c.autoMode)));
            if (mode === 1) mode = 2; // Блиц убран: старые настройки уходят в пулю.
            if (mode !== CF.config.autoMode) {
                CF.config.autoMode = mode;
                modeChanged = true;
            }
        }
        if (typeof c.hintDelay === 'number') {
            var hd = Math.max(0, Math.min(11, Math.round(c.hintDelay)));
            CF.config.hintDelay = hd;
        }
        if ((c.engine === 'maia' || c.engine === 'nova' || c.engine === 'sf') && c.engine !== CF.config.engine) {
            CF.config.engine = c.engine;
            engineChanged = true;
        }
        if (typeof c.opening === 'string' && c.opening !== CF.config.opening) {
            CF.config.opening = c.opening;
            CF.book = buildBook(c.opening);
            bookChanged = true;
        }
        if (typeof c.timing === 'boolean') CF.config.timing = c.timing;
        if (typeof c.focusPause === 'boolean') CF.config.focusPause = c.focusPause;
        if (typeof c.autoTakes === 'boolean' && c.autoTakes !== CF.config.autoTakes) {
            CF.config.autoTakes = c.autoTakes;
            // The plan in flight was chosen under the old rule: drop it and
            // re-arm so a capture is picked straight away.
            cancelAuto();
            armAuto();
        }
        if (typeof c.autoQueue === 'boolean' && c.autoQueue !== CF.config.autoQueue) {
            CF.config.autoQueue = c.autoQueue;
            CF.queueTries = 0;
            CF.queueAt = 0;
            CF.queueStep = '';
            if (c.autoQueue) {
                // The queue plays its own games: the mover has to be on.
                if (!CF.config.auto) {
                    CF.config.auto = true;
                    armAuto();
                }
                status('Авто-партии: ждём');
            }
        }
        if (typeof c.queueTc === 'number') {
            var qtc = Math.max(0, Math.min(3, Math.round(c.queueTc)));
            if (qtc !== CF.config.queueTc) {
                CF.config.queueTc = qtc;
                // A new clock means a new seek: drop the one in flight.
                CF.queueTries = 0;
                CF.queueAt = 0;
                CF.queueStep = '';
            }
        }
        if (typeof c.proctorGuard === 'boolean') {
            CF.config.proctorGuard = c.proctorGuard;
            if (!c.proctorGuard) CF.proctor = false;
        }
        if (typeof c.weakMoves === 'boolean' && c.weakMoves !== CF.config.weakMoves) {
            CF.config.weakMoves = c.weakMoves;
            planBlunders();
        }
        if (c.style === 'arrows' || c.style === 'squares') CF.config.style = c.style;
        if (typeof c.fromColor === 'string') CF.config.fromColor = c.fromColor;
        if (typeof c.toColor === 'string') CF.config.toColor = c.toColor;
        if (typeof c.arrowColor === 'string') CF.config.arrowColor = c.arrowColor;
        syncBoardDom();

        if (bookChanged && CF.board && CF.side === CF.myColor) {
            // A newly saved line may already cover the position on screen.
            var bfen = currentFen();
            var bmv = bookMove(bfen);
            if (bmv) {
                var blist = CF.candidates.filter(function (x) { return !!x; });
                blist.sort(function (x, y) { return y.cp - x.cp; });
                CF.chosen = { mv: bmv, cp: blist.length ? blist[0].cp : (CF.chosen ? CF.chosen.cp : 0), book: true };
                CF.hint = bmv;
                var bpc = CF.board[sqIndex(bmv.slice(0, 2))];
                CF.hintPiece = bpc ? bpc.p : null;
                if (blist.length) CF.display = buildDisplay(CF.chosen, blist);
                drawHint();
                if (CF.config.auto) {
                    CF.autoFen = bfen;
                    CF.autoMv = bmv;
                    CF.autoDue = Date.now() + (CF.config.autoMode === 3 ? 1200 + Math.random() * 800 : (CF.config.autoMode === 2 ? 400 + Math.random() * 300 : 650));
                    scheduleAuto(bfen, bmv, Math.max(60, CF.autoDue - Date.now()));
                }
            } else if (CF.config.auto && CF.autoMv) {
                armAuto();
            }
        }
        if (modeChanged && CF.config.auto && CF.autoMv && CF.autoFen === currentFen()) {
            var wait = Math.max(60, CF.autoDue - Date.now());
            if (CF.config.autoMode === 2) wait = Math.min(wait, 320 + Math.random() * 330);
            scheduleAuto(CF.autoFen, CF.autoMv, wait);
        }

        // Re-pick from the already analysed candidates: changing strength or the
        // number of lines must not restart the search on every slider tick.
        if (CF.board && CF.side === CF.myColor && (accChanged || multiChanged || ratingChanged)) {
            var list = CF.candidates.filter(function (x) { return !!x; });
            list.sort(function (x, y) { return y.cp - x.cp; });
            if (list.length) {
                if (accChanged || ratingChanged || engineChanged || !CF.chosen) {
                    CF.chosen = chooseMove(list, moveFeatures(list[0].mv, list));
                    CF.hint = CF.chosen.mv;
                    var pc = CF.board[sqIndex(CF.chosen.mv.slice(0, 2))];
                    CF.hintPiece = pc ? pc.p : null;
                }
                CF.display = buildDisplay(CF.chosen, list);
                drawHint();
            } else if (engineReady()) {
                CF.pendingFen = '';
                if (CF.busy) CF.reanalyze = true;
                else maybeAnalyze();
            }
        }
        return CF.config;
    };

    CF.refresh = function () {
        CF.board = null;
        CF.hint = null;
        clearHint();
        scan();
    };

    CF.attachEngine = function (fn) {
        CF.engineSend = fn;
        CF.engineInit = false;
        CF.engineRequested = false;
        // A freshly attached engine must not inherit the previous engine's
        // cached evaluation of the same position — otherwise every engine
        // answers with the line the old one already computed.
        CF.analyzedFen = '';
        CF.pendingFen = '';
        CF.busy = false;
        CF.reanalyze = true;
        maybeAnalyze();
    };

    CF.testHint = function (mv) {
        CF.enabled = true;
        CF.hint = mv || 'e2e4';
        CF.display = [{ mv: CF.hint, cp: 0, acc: 92, main: true }];
        var pc = CF.board && CF.board[sqIndex(CF.hint.slice(0, 2))];
        CF.hintPiece = pc ? pc.p : null;
        drawHint();
        return 'hint=' + CF.hint + ' piece=' + (CF.hintPiece || '?') + ' marker=' + !!CF.marker;
    };

    // ---------- engine ----------

    function cmd(s) {
        if (typeof CF.engineSend === 'function') CF.engineSend({ data: s });
    }

    function initEngine() {
        cmd('uci');
        // 3 lines are enough for the variants panel. Every extra line costs
        // depth: on the shipped engine MultiPV 6 is 3-4 plies shallower.
        CF.mpv = multiPv();
        cmd('setoption name MultiPV value ' + CF.mpv);
        cmd('isready');
    }

    function multiPv() {
        // At 2100+ only the top line is ever played, so let the engine spend
        // the whole search on it.
        return eliteOn() ? 1 : 3;
    }

    function parseInfo(line) {
        var sc = line.match(/\bscore\s+(cp|mate)\s+(-?\d+)/);
        if (!sc) return;
        var raw = parseInt(sc[2], 10);
        var cp = sc[1] === 'mate' ? (raw >= 0 ? 10000 : -10000) : raw;
        var mp = line.match(/\bmultipv\s+(\d+)/);
        var pv = line.match(/\bpv\s+([a-h][1-8][a-h][1-8][qrbn]?)/);
        if (!pv) return;
        var n = mp ? parseInt(mp[1], 10) : 1;
        if (n < 1 || n > 6) return;
        CF.candidates[n - 1] = { mv: pv[1], cp: cp, mate: sc[1] === 'mate' };
        if (n === 1) {
            CF.lastEval = cp;
            CF.lastMate = sc[1] === 'mate';
        }
    }

    function otherSide(c) {
        return c === 'w' ? 'b' : 'w';
    }

    function findKing(b, c) {
        for (var i = 0; i < 64; i++) {
            var p = b[i];
            if (p && p.c === c && p.p === 'k') return i;
        }
        return -1;
    }

    function attacked(b, idx, by) {
        var row = rowOf(idx), col = colOf(idx), i, r, f, dr, df;
        var pr = by === 'w' ? row + 1 : row - 1;
        if (pr >= 0 && pr < 8) {
            if (col > 0) {
                var p1 = b[pr * 8 + col - 1];
                if (p1 && p1.c === by && p1.p === 'p') return true;
            }
            if (col < 7) {
                var p2 = b[pr * 8 + col + 1];
                if (p2 && p2.c === by && p2.p === 'p') return true;
            }
        }
        var kn = [[-2, -1], [-2, 1], [-1, -2], [-1, 2],
                [1, -2], [1, 2], [2, -1], [2, 1]];
        for (i = 0; i < kn.length; i++) {
            r = row + kn[i][0]; f = col + kn[i][1];
            if (r < 0 || r > 7 || f < 0 || f > 7) continue;
            var n = b[r * 8 + f];
            if (n && n.c === by && n.p === 'n') return true;
        }
        for (r = -1; r <= 1; r++) {
            for (f = -1; f <= 1; f++) {
                if (!r && !f) continue;
                var rr = row + r, ff = col + f;
                if (rr < 0 || rr > 7 || ff < 0 || ff > 7) continue;
                var k = b[rr * 8 + ff];
                if (k && k.c === by && k.p === 'k') return true;
            }
        }
        var dirs = [[-1, 0], [1, 0], [0, -1], [0, 1],
                [-1, -1], [-1, 1], [1, -1], [1, 1]];
        for (i = 0; i < dirs.length; i++) {
            dr = dirs[i][0]; df = dirs[i][1];
            r = row + dr; f = col + df;
            while (r >= 0 && r < 8 && f >= 0 && f < 8) {
                var pc = b[r * 8 + f];
                if (pc) {
                    if (pc.c === by) {
                        var straight = dr === 0 || df === 0;
                        if ((straight && (pc.p === 'r' || pc.p === 'q'))
                                || (!straight && (pc.p === 'b' || pc.p === 'q'))) return true;
                    }
                    break;
                }
                r += dr; f += df;
            }
        }
        return false;
    }

    function movedCopy(b, from, to, promo) {
        var n = b.slice();
        var pc = n[from];
        if (!pc) return n;
        if (pc.p === 'p' && CF.ep === sqName(to) && !n[to]) {
            var capRow = rowOf(to) + (pc.c === 'w' ? 1 : -1);
            if (capRow >= 0 && capRow < 8) n[capRow * 8 + colOf(to)] = null;
        }
        n[to] = promo ? { c: pc.c, p: promo } : pc;
        n[from] = null;
        if (pc.p === 'k' && Math.abs(colOf(to) - colOf(from)) === 2) {
            var base = rowOf(to) * 8;
            if (colOf(to) === 6) {
                n[base + 5] = n[base + 7];
                n[base + 7] = null;
            } else {
                n[base + 3] = n[base];
                n[base] = null;
            }
        }
        return n;
    }

    // Real legal moves for the low-accuracy branch. MultiPV only offers good
    // candidates; this is what makes 20% actually weak instead of cosmetic.
    function legalMoves() {
        var b = CF.board, side = CF.side, out = [];
        if (!b) return out;

        function add(from, to, promo) {
            var pc = b[from];
            if (!pc) return;
            var nb = movedCopy(b, from, to, promo);
            var k = findKing(nb, side);
            if (k < 0 || attacked(nb, k, otherSide(side))) return;
            out.push(sqName(from) + sqName(to) + (promo || ''));
        }

        for (var i = 0; i < 64; i++) {
            var pc = b[i];
            if (!pc || pc.c !== side) continue;
            var row = rowOf(i), col = colOf(i), oi, rr, ff, tt, dirs;
            if (pc.p === 'p') {
                var dir = side === 'w' ? -1 : 1;
                var startRow = side === 'w' ? 6 : 1;
                var promoRow = side === 'w' ? 0 : 7;
                var one = i + dir * 8;
                if (one >= 0 && one < 64 && !b[one]) {
                    if (rowOf(one) === promoRow) add(i, one, 'q');
                    else {
                        add(i, one);
                        if (row === startRow) {
                            var two = i + dir * 16;
                            if (two >= 0 && two < 64 && !b[two]) add(i, two);
                        }
                    }
                }
                for (var dc = -1; dc <= 1; dc += 2) {
                    var cc = col + dc;
                    var tr = row + dir;
                    if (cc < 0 || cc > 7 || tr < 0 || tr > 7) continue;
                    tt = tr * 8 + cc;
                    if (b[tt] && b[tt].c !== side) {
                        if (tr === promoRow) add(i, tt, 'q');
                        else add(i, tt);
                    } else if (!b[tt] && CF.ep === sqName(tt)) {
                        add(i, tt);
                    }
                }
            } else if (pc.p === 'n' || pc.p === 'k') {
                var offs = pc.p === 'n'
                        ? [[-2, -1], [-2, 1], [-1, -2], [-1, 2],
                           [1, -2], [1, 2], [2, -1], [2, 1]]
                        : [[-1, -1], [-1, 0], [-1, 1], [0, -1],
                           [0, 1], [1, -1], [1, 0], [1, 1]];
                for (oi = 0; oi < offs.length; oi++) {
                    rr = row + offs[oi][0]; ff = col + offs[oi][1];
                    if (rr < 0 || rr > 7 || ff < 0 || ff > 7) continue;
                    tt = rr * 8 + ff;
                    if (b[tt] && b[tt].c === side) continue;
                    add(i, tt);
                }
            } else {
                dirs = pc.p === 'b'
                        ? [[-1, -1], [-1, 1], [1, -1], [1, 1]]
                        : pc.p === 'r'
                          ? [[-1, 0], [1, 0], [0, -1], [0, 1]]
                          : [[-1, -1], [-1, 1], [1, -1], [1, 1],
                             [-1, 0], [1, 0], [0, -1], [0, 1]];
                for (var di = 0; di < dirs.length; di++) {
                    rr = row + dirs[di][0]; ff = col + dirs[di][1];
                    while (rr >= 0 && rr < 8 && ff >= 0 && ff < 8) {
                        tt = rr * 8 + ff;
                        if (b[tt]) {
                            if (b[tt].c !== side) add(i, tt);
                            break;
                        }
                        add(i, tt);
                        rr += dirs[di][0]; ff += dirs[di][1];
                    }
                }
            }
        }

        var rank = side === 'w' ? 7 : 0;
        var kingSq = rank * 8 + 4;
        var king = b[kingSq];
        if (king && king.p === 'k' && king.c === side) {
            var enemy = otherSide(side);
            var shortRight = side === 'w' ? 'K' : 'k';
            var longRight = side === 'w' ? 'Q' : 'q';
            if (CF.castling.indexOf(shortRight) >= 0
                    && !b[rank * 8 + 5] && !b[rank * 8 + 6]
                    && !attacked(b, kingSq, enemy) && !attacked(b, rank * 8 + 5, enemy)
                    && !attacked(b, rank * 8 + 6, enemy)) {
                out.push(sqName(kingSq) + sqName(rank * 8 + 6));
            }
            if (CF.castling.indexOf(longRight) >= 0
                    && !b[rank * 8 + 1] && !b[rank * 8 + 2] && !b[rank * 8 + 3]
                    && !attacked(b, kingSq, enemy) && !attacked(b, rank * 8 + 3, enemy)
                    && !attacked(b, rank * 8 + 2, enemy)) {
                out.push(sqName(kingSq) + sqName(rank * 8 + 2));
            }
        }
        return out;
    }

    CF.testLegal = function () { return legalMoves(); };
    CF.testFen = function () { return currentFen(); };

    // ---------- opening book ----------
    // A custom line is compiled once into a position -> UCI map. The bot plays
    // it while the game follows the line; the first opponent deviation leaves
    // the map and the engine takes over. Nothing is stored globally, so this
    // works for both colors and any gambit Jack types in the panel.
    function startBoardArr() {
        var b = new Array(64), back = ['r', 'n', 'b', 'q', 'k', 'b', 'n', 'r'], f;
        for (f = 0; f < 8; f++) {
            b[f] = { c: 'b', p: back[f] };
            b[8 + f] = { c: 'b', p: 'p' };
            b[48 + f] = { c: 'w', p: 'p' };
            b[56 + f] = { c: 'w', p: back[f] };
        }
        return b;
    }

    // legalMoves() reads the live CF position. Swap it for the book position
    // and restore it afterwards, so a saved line never disturbs the game.
    function withPosition(b, side, castling, ep, fn) {
        var sb = CF.board, ss = CF.side, sc = CF.castling, se = CF.ep;
        CF.board = b; CF.side = side; CF.castling = castling; CF.ep = ep;
        try { return fn(); }
        finally { CF.board = sb; CF.side = ss; CF.castling = sc; CF.ep = se; }
    }

    function parseSan(tok) {
        var t = String(tok || '').replace(/[!?]+$/g, '').replace(/[+#]$/, '');
        // A plain coordinate token is already UCI: e2e4, e7e8q.
        if (/^[a-h][1-8][a-h][1-8][qrbn]?$/i.test(t)) return { uci: t.toLowerCase() };
        t = t.replace(/^(0-0-0|o-o-o)$/i, 'O-O-O').replace(/^(0-0|o-o)$/i, 'O-O');
        if (t === 'O-O-O') return { castle: 'q' };
        if (t === 'O-O') return { castle: 'k' };
        var promo = null;
        var pm = t.match(/=([QRBN])$/i);
        if (pm) { promo = pm.charAt(1).toLowerCase(); t = t.slice(0, -2); }
        if (t.length < 2) return null;
        var to = t.slice(-2);
        if (!/^[a-h][1-8]$/.test(to)) return null;
        var head = t.slice(0, -2).replace('x', '');
        var piece = 'p';
        if (/^[KQRBN]/.test(head)) { piece = head.charAt(0).toLowerCase(); head = head.slice(1); }
        if (head && !/^[a-h1-8]{1,2}$/.test(head)) return null;
        return { piece: piece, to: to, from: head, promo: promo };
    }

    function matchBookMove(parsed, list, b) {
        if (parsed.uci) return list.indexOf(parsed.uci) >= 0 ? parsed.uci : null;
        var found = [];
        for (var i = 0; i < list.length; i++) {
            var mv = list[i], from = mv.slice(0, 2), to = mv.slice(2, 4);
            if (!parsed.castle && to !== parsed.to) continue;
            if (parsed.promo && mv.charAt(4) !== parsed.promo) continue;
            var pc = b[sqIndex(from)];
            if (!pc) continue;
            if (parsed.castle) {
                if (pc.p !== 'k') continue;
                if (Math.abs(colOf(sqIndex(from)) - colOf(sqIndex(to))) !== 2) continue;
                if ((parsed.castle === 'k') !== (colOf(sqIndex(to)) === 6)) continue;
            } else {
                if (pc.p !== parsed.piece) continue;
                if (parsed.from) {
                    if (parsed.from.length === 2) {
                        if (from !== parsed.from) continue;
                    } else if (/[a-h]/.test(parsed.from)) {
                        if (from.charAt(0) !== parsed.from) continue;
                    } else if (from.charAt(1) !== parsed.from) continue;
                }
            }
            found.push(mv);
        }
        return found.length ? found[0] : null;
    }

    function buildBook(src) {
        var book = {}, st = { board: startBoardArr(), side: 'w', castling: 'KQkq', ep: '-' };
        var toks = String(src || '').trim().split(/[\s,]+/), i;
        for (i = 0; i < toks.length && i < 80; i++) {
            var tok = toks[i].replace(/^\d+\.(\.\.)?/, '').replace(/^\.+/, '');
            if (!tok || /^(\.\.\.|-|\*|1-0|0-1|1\/2-1\/2)$/.test(tok)) continue;
            var parsed = parseSan(tok);
            if (!parsed) break;
            var found = withPosition(st.board, st.side, st.castling, st.ep, function () {
                return matchBookMove(parsed, legalMoves(), st.board);
            });
            if (!found) break;
            var fen = withPosition(st.board, st.side, st.castling, st.ep, currentFen);
            book[fen] = found;
            var from = sqIndex(found.slice(0, 2)), to = sqIndex(found.slice(2, 4));
            var promo = found.charAt(4) || null;
            var nb = withPosition(st.board, st.side, st.castling, st.ep, function () {
                return movedCopy(st.board, from, to, promo);
            });
            withPosition(st.board, st.side, st.castling, st.ep, function () {
                applyMove(found, st.board, nb);
                st.castling = CF.castling;
                st.ep = CF.ep;
            });
            st.board = nb;
            st.side = otherSide(st.side);
        }
        return book;
    }

    function bookMove(fen) {
        if (!CF.book || !fen) return null;
        var mv = CF.book[fen];
        if (!mv) return null;
        var legal = legalMoves();
        return legal.indexOf(mv) >= 0 ? mv : null;
    }

    CF.testBook = function (src) { return buildBook(src || CF.config.opening); };

    function randomLegal(exclude) {
        var all = legalMoves();
        if (!all.length) return null;
        var filtered = [];
        for (var i = 0; i < all.length; i++) {
            if (exclude.indexOf(all[i]) < 0) filtered.push(all[i]);
        }
        if (!filtered.length) filtered = all;
        return filtered[Math.floor(Math.random() * filtered.length)];
    }

    function accuracyOf(c, bestCp) {
        if (!c) return 0;
        var loss = Math.max(0, bestCp - c.cp);
        return Math.max(5, Math.min(99, Math.round(100 * Math.exp(-loss / 120))));
    }

    // Pick the line whose own accuracy sits closest to the requested strength.
    // This is what "play at 1650" means in practice: not "best move N% of the
    // time", but the move a player of that level would actually consider. The
    // selection is deterministic per position: the main hint and the auto move
    // both show that line instead of the 99% engine move. A hard centipawn cap
    // keeps the Elo-appropriate choice from turning into a blunder.
    function pickAtAccuracy(list, target) {
        if (list.length < 2) return list[0];
        var bestCp = list[0].cp, i;
        var ev = CF.lastEval | 0;
        var cap = ev > 250 ? 70 : (ev < -150 ? 260 : 110);
        // The losing branch above (260 cp) is exactly how a bad position turned
        // into a lost game. Above 2100 the cap stays tight no matter what the
        // eval says; bullet gets a tighter cap too, one dropped piece ends it.
        // Even at the top level a small pool of near-best lines stays open:
        // engine-perfect play every move is impossible for a human and reads as
        // one on the stats page.
        if (eliteOn()) cap = 55;
        else if (bulletOn()) cap = Math.min(cap, 35);
        var pick = list[0], pickD = Infinity;
        for (i = 0; i < list.length; i++) {
            var loss = Math.max(0, bestCp - list[i].cp);
            if (i > 0 && loss > cap) continue;
            var acc = accuracyOf(list[i], bestCp);
            var d = Math.abs(acc - target);
            if (d < pickD) { pick = list[i]; pickD = d; }
        }
        return pick;
    }

    // Level 1 legitimacy: the engine-vs-human gap is kept near the declared
    // rating. IPR is a rolling 400-2900 estimate from actual move quality; if it
    // drifts above the target the selector starts taking less-perfect lines.
    function targetAccuracy() {
        return clamp(45 + (CF.config.rating - 600) / 2300 * 40, 40, 90);
    }

    function effectiveAccuracy(feat) {
        var p = CF.config.accuracy * 0.62 + targetAccuracy() * 0.38;
        // The self-handicapping feedback (IPR drift, top streak, complexity
        // tax) is what keeps a 2100+ game from ever being finished. It stays
        // off at that level; below 2100 the curve is untouched.
        if (!eliteOn()) {
            if (CF.iprN >= 4) p -= clamp((CF.iprRating - CF.config.rating) / 12, -10, 10);
            if (feat && feat.complexity > 0.75) p -= 4;
            if (CF.topStreak >= 3) p -= 10;
            if (Math.abs(CF.lastEval | 0) > 700) p -= 6;
        }
        // Ceiling under 95 plus a small per-move jitter: no human sustains
        // engine-grade precision, and a flat distribution is a signature.
        return clamp(p + (Math.random() - 0.5) * 2.4, 18, 94);
    }

    function recordMove(chosen, list) {
        var bestCp = list[0] ? list[0].cp : chosen.cp;
        var acc = accuracyOf(chosen, bestCp);
        CF.iprSum += acc;
        CF.iprN++;
        var avg = CF.iprSum / Math.max(1, CF.iprN);
        CF.iprRating = Math.round(clamp(400 + 2500 * Math.pow(avg / 100, 2.2), 400, 2900));
        if (list[0] && chosen.mv === list[0].mv && !chosen.weak) CF.topStreak++;
        else CF.topStreak = 0;
    }

    function parseEloText(t) {
        if (!t) return 0;
        var m = String(t).match(/\b(\d{3,4})\b/);
        if (!m) return 0;
        var v = parseInt(m[1], 10);
        return (v >= 400 && v <= 3000) ? v : 0;
    }

    // Live opponent rating from the page. Chess.com always puts us at the
    // bottom of the board (auto-flip for black), so the player block on the
    // other side is the opponent. Falls back to the configured level.
    // lichess: exact number lives in the round payload; the DOM only shows
    // <rating> inside .ruser blocks when ratings are visible at all.
    function lichessOppRating() {
        var rd = roundData();
        var v = rd && rd.opponent ? (rd.opponent.rating | 0) : 0;
        if (v >= 400 && v <= 3000) return v;
        var rs = document.querySelectorAll('.ruser rating'), found = [], i;
        for (i = 0; i < rs.length; i++) {
            var w = parseEloText(rs[i].textContent);
            if (!w) continue;
            var blk = rs[i].closest ? rs[i].closest('.ruser') : rs[i].parentElement;
            var rect = blk ? blk.getBoundingClientRect() : rs[i].getBoundingClientRect();
            if (rect.width < 2 || rect.height < 2) continue;
            found.push({ elo: w, top: rect.top });
        }
        if (!found.length) return 0;
        if (found.length === 1) return found[0].elo;
        found.sort(function (a, b) { return a.top - b.top; });
        var board = getBoardEl();
        var bottomTeam = board && isBlackBottom(board) ? 'b' : 'w';
        var opp = bottomTeam === CF.myColor ? found[0] : found[found.length - 1];
        return opp.elo;
    }

    function opponentRating() {
        var turn = CF.moveCount;
        if (CF.oppElo && CF.oppEloTurn === turn) return CF.oppElo;
        if (CF.oppEloMissTurn === turn) return 0;
        var elo = 0;
        try {
            if (SITE === 'lichess') {
                elo = lichessOppRating();
            } else {
                var board = getBoardEl();
                var nodes = document.querySelectorAll(
                    '.player-component, .cc-player-component, [data-test-element="player-component"]');
                var found = [], i;
                for (i = 0; i < nodes.length; i++) {
                    var el = nodes[i];
                    var r = el.querySelector(
                        '.user-tagline-rating, .cc-user-rating, [data-test-element="user-tagline-rating"], .rating');
                    var v = parseEloText(r && r.textContent);
                    if (!v) continue;
                    var rect = el.getBoundingClientRect();
                    if (rect.width < 2 || rect.height < 2) continue;
                    found.push({ el: el, elo: v, top: rect.top });
                }
                if (found.length === 1) {
                    elo = found[0].elo;
                } else if (found.length >= 2) {
                    found.sort(function (a, b) { return a.top - b.top; });
                    var top = found[0], bottom = found[found.length - 1];
                    var bottomTeam = isBlackBottom(board) ? 'b' : 'w';
                    var opp = bottomTeam === CF.myColor ? top : bottom;
                    elo = opp.elo;
                }
                for (i = 0; i < found.length; i++) {
                    if (found[i].elo > CF.eloBest) CF.eloBest = found[i].elo;
                }
            }
            if (elo > CF.eloBest) CF.eloBest = elo;
        } catch (e) {}
        if (elo) {
            CF.oppElo = elo;
            CF.oppEloTurn = turn;
            // Sticky for the whole game: one failed DOM read must not drop the
            // strength back to the 1500 default halfway through a 2100+ game.
            if (elo > CF.oppEloBest) CF.oppEloBest = elo;
        } else {
            CF.oppEloMissTurn = turn;
        }
        return elo;
    }

    // Bullet has no time to rebuild a lost piece, so it plays tighter than the
    // normal mode regardless of the opponent.
    function bulletOn() {
        var m = CF.config.autoMode | 0;
        return m === 2 || m === 3;
    }

    // Highest level the game is known to be at: configured rating, the best
    // rating seen on the page (either side), current opponent block. The page
    // read runs first: it is what fills the cached values below.
    function playLevel() {
        var opp = opponentRating();
        var r = CF.config.rating | 0;
        if (CF.oppEloBest > r) r = CF.oppEloBest;
        if (CF.eloBest > r) r = CF.eloBest;
        if (opp > r) r = opp;
        return r;
    }

    function eliteOn() {
        return playLevel() >= 2100;
    }

    // Minimum target accuracy. Even the top setting stays inside the range a
    // strong human actually produces: a flat 98% every game is the loudest
    // fingerprint there is. The value is randomised per game so the recorded
    // accuracy has a real spread.
    function strongFloor() {
        var form = CF.formBase || 89;
        if (eliteOn()) return form + (Math.random() - 0.5) * 3;
        if (bulletOn()) return form - 4 + (Math.random() - 0.5) * 3;
        return 0;
    }

    // Accuracy off means "play at the declared Elo", not "play the engine's
    // best move": the rating is converted back through the same IPR curve the
    // app uses for its strength estimate. The live opponent rating sets the
    // level (+150 Elo), with the configured rating as fallback. A losing eval
    // adds a little more gas so it can come back instead of quietly going down.
    function ratingAccuracy() {
        var base = clamp(CF.config.rating, 400, 2900);
        var opp = opponentRating();
        if (opp) base = clamp(opp, 600, 2500);
        var elo = Math.min(2900, base + 150);
        var acc = 100 * Math.pow(Math.max(1, elo - 400) / 2500, 1 / 2.2);
        // Floor keeps a game against a weak opponent from becoming a piece
        // giveaway; the +150 base still leaves the game clearly winnable.
        acc = Math.max(60, acc);
        var ev = CF.lastEval | 0;
        if (CF.lastMate && ev < 0) acc += 12;
        else if (ev <= -400) acc += 10;
        else if (ev <= -150) acc += 6;
        else if (ev <= -60) acc += 3;
        return clamp(acc, 18, 97);
    }

    function engineTargetAccuracy() {
        var eng = CF.config.engine || 'sf';
        if (eng === 'sf') return 99;
        if (eng === 'maia') {
            var baseM = clamp(CF.config.rating || 1500, 1100, 1900);
            var accM = 100 * Math.pow(Math.max(1, (baseM + 120) - 400) / 2500, 1 / 2.2);
            return clamp(Math.round(accM), 68, 86);
        }
        return ratingAccuracy();
    }

    function chooseMove(list, feat) {
        if (!list || !list.length) return null;
        if (list.length < 2) return list[0];
        if ((CF.config.engine || 'sf') === 'sf' && !CF.config.accuracyOn) {
            CF.targetNow = 99;
            return list[0];
        }
        var target = CF.config.accuracyOn ? effectiveAccuracy(feat) : engineTargetAccuracy();
        var floor = strongFloor();
        if (floor > target) target = floor;
        CF.targetNow = target;
        return pickAtAccuracy(list, target);
    }

    function displayTarget() {
        if (typeof CF.targetNow === 'number') return CF.targetNow;
        var t = CF.config.accuracyOn
                ? effectiveAccuracy({ complexity: CF.complexity || 0.5 })
                : engineTargetAccuracy();
        var floor = strongFloor();
        return floor > t ? floor : t;
    }

    function buildDisplay(chosen, list) {
        var bestCp = list[0] ? list[0].cp : chosen.cp;
        var out = [{ mv: chosen.mv, cp: chosen.cp, acc: accuracyOf(chosen, bestCp), main: true }];
        if (CF.config.multi) {
            // Variants must match the strength actually being played: near the
            // Elo target when accuracy is off, near the slider target when on.
            var target = displayTarget();
            var pool = [];
            for (var i = 0; i < list.length; i++) {
                if (list[i].mv === chosen.mv) continue;
                var acc = accuracyOf(list[i], bestCp);
                pool.push({ mv: list[i].mv, cp: list[i].cp, acc: acc, main: false,
                            d: Math.abs(acc - target) });
            }
            pool.sort(function (a, b) { return a.d - b.d; });
            for (var j = 0; j < pool.length && out.length < 3; j++) out.push(pool[j]);
            out.sort(function (a, b) { return b.acc - a.acc; });
        }
        return out;
    }

    CF.onEngineLine = function (line) {
        if (line.indexOf('info ') === 0) {
            parseInfo(line);
            return;
        }
        if (line.indexOf('bestmove ') !== 0) return;
        var mv = line.split(/\s+/)[1];
        CF.busy = false;
        if (CF.reanalyze) {
            CF.reanalyze = false;
            CF.pendingFen = '';
            maybeAnalyze(true);
            return;
        }
        if (Date.now() - CF.analyzeAt < 120) return;
        if (CF.pendingFen !== currentFen()) return;
        if (!CF.enabled || CF.proctor || !mv || mv === '(none)' || mv.length < 4) {
            clearHint();
            status(CF.proctor ? 'Турнир: assist off' : 'Нет хода');
            return;
        }

        var list = CF.candidates.filter(function (x) { return !!x; });
        list.sort(function (a, b) { return b.cp - a.cp; });
        if (!list.length) list = [{ mv: mv, cp: 0 }];
        var found = false, i;
        for (i = 0; i < list.length; i++) {
            if (list[i].mv === mv) { found = true; break; }
        }
        if (!found) list.unshift({ mv: mv, cp: list[0].cp });

        var feat = moveFeatures(list[0] ? list[0].mv : mv, list);
        var chosen = chooseMove(list, feat);
        // Custom opening first: while the game follows the saved line, that
        // move wins over the engine pick. Timing still uses the position.
        var bm = bookMove(currentFen());
        if (bm) chosen = { mv: bm, cp: chosen.cp, book: true };
        feat = moveFeatures(chosen.mv, list);
        if (bm) { feat.kind = 'дебют'; feat.complexity = Math.min(feat.complexity, 0.3); }
        planTiming(feat);
        var planned = bm ? null : plannedWeakMove(list, feat);
        if (planned) chosen = planned;
        var pc = CF.board && CF.board[sqIndex(chosen.mv.slice(0, 2))];
        if (pc && pc.c !== CF.myColor) {
            clearHint();
            CF.hint = null;
            status('Не наш ход');
            return;
        }
        recordMove(chosen, list);
        CF.hint = chosen.mv;
        CF.hintPiece = pc ? pc.p : null;
        CF.chosen = chosen;
        CF.display = buildDisplay(chosen, list);
        drawHint();
        var text = hintText(chosen.mv);
        status(text);
        logLine(text);

        // One deadline for both the non-auto toast and the auto mover. It is
        // anchored to the start of analysis, so engine time is part of the
        // human pause instead of being stacked on top of it.
        var now = Date.now();
        var due = Math.max(CF.analyzeAt + CF.bestDelayMs, now + 80);
        CF.autoFen = currentFen();
        CF.autoSetAt = CF.analyzeAt;
        CF.autoDue = due;
        if (CF.config.auto) {
            var amv = chosen.mv;
            if (CF.config.autoTakes && !isCaptureMv(amv)) {
                // Captures only: the arrow still shows the best quiet move for
                // the hand, while the assistant spends its turn taking.
                var cap = pickCapture(list);
                if (cap) amv = cap;
            }
            scheduleAuto(CF.autoFen, amv, Math.max(80, due - now));
        }
    };

    function parseClockMs(el) {
        if (!el) return -1;
        var t = (el.textContent || '').trim();
        var m = t.match(/^(\d+):(\d+(?:\.\d+)?)$/);
        if (m) return (parseInt(m[1], 10) * 60 + parseFloat(m[2])) * 1000;
        var s = t.match(/^(\d+(?:\.\d+)?)$/);
        if (s) return parseFloat(s[1]) * 1000;
        return -1;
    }

    function matchOpponentDelayMs() {
        var topEl = document.querySelector('.clock-top .clock-time-monospace, .player-top .clock-time-monospace, .clock-top, .player-top .clock-component');
        var botEl = document.querySelector('.clock-bottom .clock-time-monospace, .player-bottom .clock-time-monospace, .clock-bottom, .player-bottom .clock-component');
        var oppMs = parseClockMs(topEl);
        var ourMs = parseClockMs(botEl);
        if (oppMs > 0 && ourMs > oppMs) {
            var jitterMs = (Math.random() * 20 - 10) * 1000;
            return Math.max(400, Math.round((ourMs - oppMs) + jitterMs));
        }
        return 400;
    }

    function engineReady() {
        return typeof CF.engineSend === 'function';
    }

    // Thinking time is position-dependent, not a fixed metronome:
    //  - opening moves (first ~6) are quick, like a player who knows the line;
    //  - a one-square shuffle is medium;
    //  - complex / unclear positions and anything near a mate get real thought;
    //  - every value is jittered so identical moves never take the same time.
    function clamp(v, lo, hi) { return Math.max(lo, Math.min(hi, v)); }

    // Position complexity drives both engine time and the human-style delay.
    // Cheap book moves are fast; close candidate scores, equal evaluations,
    // many legal moves and mate threats push the delay into human "thinking".
    function moveFeatures(mv, list) {
        var from = CF.board ? CF.board[sqIndex(mv.slice(0, 2))] : null;
        var to = CF.board ? CF.board[sqIndex(mv.slice(2, 4))] : null;
        var capture = !!to;
        var promo = mv.length > 4;
        var legal = legalMoves().length;
        var top = list[0] ? list[0].cp : 0;
        var gap = list.length > 1 ? Math.max(0, top - list[1].cp) : 420;
        var spread = list.length > 1 ? Math.max(0, top - list[list.length - 1].cp) : 420;
        var abs = Math.abs(CF.lastEval | 0);
        var book = CF.moveCount <= 6;

        var c = 0.2;
        c += Math.min(0.2, legal / 110);
        c += gap < 45 ? 0.22 : (gap < 110 ? 0.12 : 0);
        c += spread < 90 ? 0.13 : 0;
        c += abs <= 60 ? 0.12 : 0;
        c += (CF.lastMate || abs >= 650) ? 0.16 : 0;
        c -= (capture && gap > 120) ? 0.18 : 0;
        c -= book ? 0.18 : 0;
        if (promo) c += 0.05;
        c = clamp(c, 0.06, 1);

        var kind = book ? 'дебют' : (capture && gap > 120 ? 'вынужденное взятие'
                : (gap < 45 ? 'нетипичное решение' : (c > 0.7 ? 'сложная позиция'
                : (c < 0.3 ? 'очевидный ход' : 'обычный ход'))));
        return { complexity: c, kind: kind, capture: capture, gap: gap, legal: legal };
    }

    function humanDelay(c) {
        return Math.round(clamp(520 + c * c * 8800, 480, 12000));
    }

    function planTiming(features) {
        CF.complexity = features.complexity;
        CF.moveKind = features.kind;
        var mode = CF.config.autoMode | 0;
        var hd = CF.config.hintDelay | 0;
        if (hd === 11) {
            CF.bestDelayMs = matchOpponentDelayMs();
            CF.moveKind = 'Соперник';
            return;
        }
        var fixed = hd * 1000;
        if (fixed > 0) {
            // Timer value picked in the settings panel: the countdown always
            // runs exactly this long, whatever the speed mode is.
            CF.bestDelayMs = fixed;
            CF.moveKind = (CF.config.hintDelay | 0) + ' с';
            return;
        }
        if (!CF.config.timing) {
            CF.bestDelayMs = Math.round(850 + Math.random() * 550);
            if (mode === 3) CF.bestDelayMs = Math.round(1200 + Math.random() * 800);
            else if (mode === 2) CF.bestDelayMs = Math.round(320 + Math.random() * 330);
            CF.moveKind = 'без тайминга';
            return;
        }
        var c = features.complexity;
        if (mode === 3) {
            // 0 сек: a short countdown that is actually visible, and the move
            // leaves exactly when it reads zero (scheduleAuto and getGuiState
            // share the same one-second alignment).
            CF.bestDelayMs = Math.round(1200 + Math.random() * 800);
            CF.moveKind = '0 сек';
            return;
        }
        if (mode === 2) {
            // Пуля: ordinary moves leave as soon as the engine answers; only a
            // genuinely complex position gets one short human pause.
            var hard = c >= 0.78 || CF.lastMate;
            CF.bestDelayMs = Math.round(hard ? 1000 + Math.random() * 200
                                            : 320 + Math.random() * 330);
            if (hard) CF.moveKind = 'сложная позиция';
            return;
        }
        var base = humanDelay(c);
        if (CF.lastMate) base += 1100;
        var j = (Math.random() + Math.random() + Math.random() - 1.5) / 1.5;
        var t = base * Math.exp(j * 0.33);
        if (Math.random() < 0.10) t *= 1.35 + Math.random() * 0.55;
        // Auto is judged by the pause, not just the move: on genuinely
        // thoughtful positions it sits 1.6-2x longer, which is what a human
        // staring at a hard position actually does.
        if (CF.config.auto && c >= 0.55) t *= 1.6 + Math.random() * 0.4;
        CF.bestDelayMs = Math.round(clamp(t, 480, CF.config.auto ? 26000 : 13000));
    }

    // Pre-analysis estimate: engine time must depend on the CURRENT position,
    // never on the previous move's delay. Otherwise one hard move makes every
    // following obvious move slow, which is exactly the metronome pattern.
    function preComplexity() {
        var c = 0.16 + Math.min(0.34, legalMoves().length / 90);
        if (CF.moveCount <= 6) c -= 0.12;
        if (CF.lastMate) c += 0.1;
        return clamp(c, 0.08, 1);
    }

    function analyzeBudget() {
        var mode = CF.config.autoMode | 0;
        if (mode === 2 || mode === 3) {
            // Bullet: short search, but long enough to see the tactic that
            // decides the game. Still well under a second per move.
            var pc = preComplexity();
            var bb = pc >= 0.78 ? 680 + Math.round(Math.random() * 270)
                                : 320 + Math.round(Math.random() * 160);
            if (eliteOn()) bb += 170;
            return bb;
        }
        if (!CF.config.timing) return CF.config.auto ? 1300 : 900;
        if (!CF.config.auto) {
            // Manual play: a hint that arrives late is worth less than a good
            // one, so the search is short — just long enough to see the tactic.
            var hc = preComplexity();
            return Math.round(hc >= 0.78 ? 850 + Math.random() * 250
                                         : 380 + Math.random() * 170);
        }
        var c = preComplexity();
        var b = clamp(420 + c * c * 4200, 420, 4600);
        // Auto also gets more search on hard positions; the longer human pause
        // above covers it, so this is real depth, not a stretched timer.
        if (CF.config.auto && c >= 0.55) b = Math.min(7000, Math.round(b * (1.3 + Math.random() * 0.4)));
        // 2100+: deeper search on top of the untouched normal budget. The
        // pause does not grow, so the move still leaves inside the same window
        // unless the engine is genuinely still calculating.
        if (eliteOn()) b = Math.min(6500, Math.round(b * 1.45));
        return b;
    }

    function thinkBudget() { return analyzeBudget(); }

    function plannedWeakMove(list, feat) {
        var turn = CF.moveCount + 1;
        if (!CF.config.weakMoves) return null;
        // Auto never hands the game away on purpose: no scripted blunders when
        // the app is the one moving.
        if (CF.config.auto) return null;
        if (!CF.blunderMoves.length || CF.blundersUsed >= CF.blunderQuota) return null;
        if (CF.blunderMoves.indexOf(turn) < 0) return null;
        // Only when the game is already won, and only an engine line with a
        // controlled centipawn drop. No random legal moves, no hanging pieces.
        if (CF.lastMate || feat.gap > 600 || (CF.lastEval | 0) < 220) return null;
        for (var i = 1; i < list.length; i++) {
            var loss = list[0].cp - list[i].cp;
            if (loss >= 40 && loss <= 140) {
                CF.blundersUsed++;
                return { mv: list[i].mv, cp: list[i].cp, mate: false, weak: true };
            }
        }
        return null;
    }

    function absSq(name) {
        return String(FILES.indexOf(name.charAt(0)) + 1) + name.charAt(1);
    }

    // Replays an event through the listeners the page registered for this
    // target and type — capture phase down, target, bubble phase up — with an
    // event-shaped object. chessground reads only a handful of fields
    // (isTrusted, buttons, clientX/Y, button, ctrlKey, target, preventDefault),
    // and a plain object can carry isTrusted: true where a real synthetic
    // event never can. Returns false when the page has no listener for it, so
    // the caller can fall back to dispatching a real event.
    function callListeners(target, type, init) {
        var reg = window.__qxHook;
        if (!reg || !target) return false;
        // Path from the target up to the window, as the browser walks it.
        var path = [target], n = target;
        while (n.parentNode) { n = n.parentNode; path.push(n); }
        if (path[path.length - 1] === document) path.push(window);

        var x = init.clientX || 0, y = init.clientY || 0;
        var stopped = false;
        var ev = {
            type: type, target: target, currentTarget: target,
            isTrusted: true, bubbles: true, cancelable: true, composed: true,
            defaultPrevented: false, timeStamp: Date.now(),
            clientX: x, clientY: y, screenX: x, screenY: y, pageX: x, pageY: y,
            button: 0, buttons: init.buttons || 0, detail: init.detail || 0,
            shiftKey: false, ctrlKey: false, altKey: false, metaKey: false,
            view: init.view || window,
            preventDefault: function () { this.defaultPrevented = true; },
            stopPropagation: function () { stopped = true; },
            stopImmediatePropagation: function () { stopped = true; }
        };
        var any = false;
        function fire(node, phase) {
            if (stopped || !node) return;
            var m = reg.get(node);
            var fns = m && m[type];
            if (!fns || !fns.length) return;
            ev.currentTarget = node;
            for (var i = 0; i < fns.length; i++) {
                if (phase === 'capture' && !fns[i].capture) continue;
                if (phase === 'bubble' && fns[i].capture) continue;
                any = true;
                if (stopped) break;
                try { fns[i].fn.call(node, ev); } catch (e) { CF.lastErr = String(e); }
            }
        }
        // capture: root down to the target's parent, then the target itself,
        // then bubble back up — the order a real event would take.
        for (var i = path.length - 1; i >= 1; i--) fire(path[i], 'capture');
        fire(path[0], 'both');
        for (var j = 1; j < path.length; j++) fire(path[j], 'bubble');
        return any;
    }

    function firePtr(win, target, type, x, y, buttons, id, pressure, contact) {
        var press = buttons ? (pressure == null ? 0.5 : pressure) : 0;
        var size = contact || 1;
        // chessground (lichess) binds mousedown/mousemove/mouseup on the board
        // and document; pointer events never reach it. chess.com listens to
        // pointer input, so the type mapping is site-specific.
        var gt = type;
        if (SITE === 'lichess') {
            gt = type === 'pointerdown' ? 'mousedown'
               : type === 'pointermove' ? 'mousemove'
               : type === 'pointerup' ? 'mouseup' : type;
        }
        var init = {
            bubbles: true, cancelable: true, composed: true,
            clientX: x, clientY: y, screenX: x, screenY: y,
            button: 0, buttons: buttons, which: buttons ? 1 : 0,
            pointerId: id, pointerType: 'touch', isPrimary: true,
            pressure: press, width: size, height: size,
            detail: (gt === 'mousedown' || gt === 'click') ? 1 : 0, view: win
        };
        var ev;
        // lichess: the board's own handlers are called straight away, a real
        // dispatched event would be rejected as untrusted (see callListeners).
        if (SITE === 'lichess' && callListeners(target, gt, init)) return;
        try {
            ev = (SITE === 'lichess' || !win.PointerEvent)
                ? new win.MouseEvent(gt, init)
                : new win.PointerEvent(gt, init);
        }
        catch (e) {
            ev = win.document.createEvent('MouseEvents');
            ev.initMouseEvent(gt, true, true, win, 1, x, y, x, y,
                false, false, false, false, 0, null);
        }
        target.dispatchEvent(ev);
    }

    function findPieceEl(board, name) {
        var el = board.querySelector('.piece.square-' + absSq(name));
        if (el) return el;
        // chessground keeps the live square on the element itself
        // (<piece cgKey="e4">), which stays correct mid-animation.
        var keyed = board.querySelectorAll('piece');
        for (var q = 0; q < keyed.length; q++) {
            if (keyed[q].cgKey === name) return keyed[q];
        }
        var g = boardGeom(board), r = squareRect(name, g);
        var ps = board.querySelectorAll('.piece, piece'), best = null, bd = 1e9;
        for (var i = 0; i < ps.length; i++) {
            var pr = ps[i].getBoundingClientRect();
            var d = Math.hypot(pr.left + pr.width / 2 - (r.x + r.s / 2),
                               pr.top + pr.height / 2 - (r.y + r.s / 2));
            if (d < bd && d < r.s * 0.6) { bd = d; best = ps[i]; }
        }
        return best;
    }

    // The site draws its own selection and destination list as <square> nodes
    // carrying the real key — the ground truth for both squares, already in
    // screen coordinates and immune to an orientation mistake.
    function selectedKey(board) {
        var s = board.querySelector('square.selected');
        if (!s) return '';
        return s.cgKey || (s.dataset && s.dataset.key) || '';
    }

    function destNode(board, key) {
        var ns = board.querySelectorAll('square.move-dest, square.premove-dest');
        for (var i = 0; i < ns.length; i++) {
            var k = ns[i].cgKey || (ns[i].dataset && ns[i].dataset.key);
            if (k === key) return ns[i];
        }
        return null;
    }

    function selectPromotion(board, mv) {
        var want = (mv.charAt(4) || 'q').toLowerCase();
        var sels = [];
        // lichess: div#promotion-choice > square > piece.<fullRole>
        if (SITE === 'lichess') {
            var full = { q: 'queen', r: 'rook', n: 'knight', b: 'bishop' }[want] || want;
            sels.push('#promotion-choice square > piece.' + full);
        }
        sels.push('.promotion-piece-' + want, '[data-piece="' + want + '"]',
            '.promotion-piece.' + (CF.myColor === 'w' ? 'w' : 'b') + want,
            '.promotion-piece[class*="' + want + '"]');
        for (var i = 0; i < sels.length; i++) {
            var el = board.ownerDocument.querySelector(sels[i]);
            if (el) {
                firePtr(board.ownerDocument.defaultView || window, el, 'click',
                    el.getBoundingClientRect().left + 4,
                    el.getBoundingClientRect().top + 4, 0, 1);
                return;
            }
        }
    }

    // Human-style drag: one smooth curved path, varied duration and easing,
    // a real grab point and a short hold before the drop. No per-frame jitter:
    // tremor is the first thing an anti-cheat filter picks out of a pointer
    // trace, so the curve is continuous and the variance lives in its shape.
    function dragMove(mv) {
        if ((document.visibilityState || 'visible') === 'hidden') return false;
        var board = getBoardEl();
        if (!board || !mv || mv.length < 4) return false;
        var piece = findPieceEl(board, mv.slice(0, 2));
        if (!piece) return false;
        var doc = piece.ownerDocument || document;
        var win = doc.defaultView || window;
        var g = boardGeom(board);
        var a = squareRect(mv.slice(0, 2), g), b = squareRect(mv.slice(2, 4), g);
        var id = 2 + ((Math.random() * 8) | 0);
        // Real touch contacts are finger-sized and press harder than a mouse.
        var press = 0.34 + Math.random() * 0.42;
        var contact = 8 + Math.random() * 10;
        var origKey = mv.slice(0, 2), destKey = mv.slice(2, 4);
        // The grab point comes from the piece's own rect, so a flipped
        // orientation guess can no longer aim at the mirrored square.
        var pr = piece.getBoundingClientRect();
        var sx = pr.width > 2 ? pr.left + pr.width * (0.32 + Math.random() * 0.36)
                              : a.x + a.s * (0.30 + Math.random() * 0.40);
        var sy = pr.height > 2 ? pr.top + pr.height * (0.32 + Math.random() * 0.36)
                               : a.y + a.s * (0.30 + Math.random() * 0.40);
        var tx = b.x + b.s * (0.33 + Math.random() * 0.34);
        var ty = b.y + b.s * (0.33 + Math.random() * 0.34);
        // Trajectory constants: rebuilt in go() once the real landing square
        // is known, because everything below depends on it.
        var dx = tx - sx, dy = ty - sy;
        var dist = Math.max(1, Math.hypot(dx, dy));
        var bullet = bulletOn();
        var nx = -dy / dist, ny = dx / dist;
        var bow = (0.08 + Math.random() * 0.14) * dist;
        if (Math.random() < 0.5) bow = -bow;
        var sCurve = Math.random() < 0.32;
        var c1x = sx + dx * (0.24 + Math.random() * 0.10) + nx * bow;
        var c1y = sy + dy * (0.24 + Math.random() * 0.10) + ny * bow;
        var c2x = sx + dx * (0.66 + Math.random() * 0.10) + nx * bow * (sCurve ? -0.75 : 0.55);
        var c2y = sy + dy * (0.66 + Math.random() * 0.10) + ny * bow * (sCurve ? -0.75 : 0.55);
        var steps = bullet
            ? Math.round(clamp(6 + dist / a.s * 4 + Math.random() * 4, 6, 13))
            : Math.round(clamp(10 + dist / a.s * 7 + Math.random() * 9, 11, 38));
        var dur = bullet
            ? clamp(70 + dist / a.s * 45 + Math.random() * 60, 75, 190)
            : clamp(240 + dist / a.s * 105 + Math.random() * 260, 260, 980);
        var pauseAt = Math.random() < (bullet ? 0.08 : 0.22)
            ? Math.round(steps * (0.25 + Math.random() * 0.4)) : -1;
        var pauseMs = bullet ? 15 + Math.random() * 25 : 45 + Math.random() * 90;
        var profile = Math.floor(Math.random() * 4);
        function ease(t) {
            if (profile === 0) return t * t * (3 - 2 * t);              // smooth
            if (profile === 1) return 1 - (1 - t) * (1 - t);            // fast start
            if (profile === 2) return t * t;                            // slow start
            return t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2; // ease in-out
        }
        function point(t) {
            var u = 1 - t;
            return {
                x: u * u * u * sx + 3 * u * u * t * c1x + 3 * u * t * t * c2x + t * t * t * tx,
                y: u * u * u * sy + 3 * u * u * t * c1y + 3 * u * t * t * c2y + t * t * t * ty
            };
        }
        // Move attempt 1: the click trail. With pref.moveEvent = Click the site
        // turns dragging off entirely (draggable.enabled = false), so the drag
        // trail below never starts there — but two mousedowns always move a
        // piece: the first selects it, the second on the dest square runs
        // selectSquare -> userMove. It is tried first because a drag attempt
        // leaves the piece selected, which would make the click trail unselect
        // it instead of moving it.
        var fenBefore = currentFen();

        function go() {
            // Landing square straight from the site's own highlight node: it
            // carries the real key, so an orientation mistake can no longer
            // move the press next door. Falls back to the computed square when
            // the destination list is not drawn.
            var dn = destNode(board, destKey);
            if (dn) {
                var dr = dn.getBoundingClientRect();
                if (dr.width > 2) {
                    tx = dr.left + dr.width * (0.34 + Math.random() * 0.32);
                    ty = dr.top + dr.height * (0.34 + Math.random() * 0.32);
                }
            }
            dx = tx - sx; dy = ty - sy;
            dist = Math.max(1, Math.hypot(dx, dy));
            nx = -dy / dist; ny = dx / dist;
            bow = (0.08 + Math.random() * 0.14) * dist;
            if (Math.random() < 0.5) bow = -bow;
            c1x = sx + dx * (0.24 + Math.random() * 0.10) + nx * bow;
            c1y = sy + dy * (0.24 + Math.random() * 0.10) + ny * bow;
            c2x = sx + dx * (0.66 + Math.random() * 0.10) + nx * bow * (sCurve ? -0.75 : 0.55);
            c2y = sy + dy * (0.66 + Math.random() * 0.10) + ny * bow * (sCurve ? -0.75 : 0.55);
            steps = bullet
                ? Math.round(clamp(6 + dist / a.s * 4 + Math.random() * 4, 6, 13))
                : Math.round(clamp(10 + dist / a.s * 7 + Math.random() * 9, 11, 38));
            dur = bullet
                ? clamp(70 + dist / a.s * 45 + Math.random() * 60, 75, 190)
                : clamp(240 + dist / a.s * 105 + Math.random() * 260, 260, 980);
            pauseAt = Math.random() < (bullet ? 0.08 : 0.22)
                ? Math.round(steps * (0.25 + Math.random() * 0.4)) : -1;
            pauseMs = bullet ? 15 + Math.random() * 25 : 45 + Math.random() * 90;

            // Second mousedown on the destination square: chessground turns it
            // into selectSquare -> userMove. Dispatch on the board itself, an
            // overlay above the square would swallow a node-level event.
            firePtr(win, board, 'pointerdown', tx, ty, 1, id + 1, press, contact);
            win.setTimeout(function () {
                firePtr(win, doc, 'pointerup', tx, ty, 0, id + 1, 0, contact);
                if (mv.length > 4) win.setTimeout(function () { selectPromotion(board, mv); }, 120 + Math.random() * 140);
                win.setTimeout(function () {
                    if (currentFen() !== fenBefore) return; // the click landed
                    startTrail();
                }, 300 + Math.random() * 220);
            }, 40 + Math.random() * 70);
        }

        // Pressing an already selected piece unselects it whenever dragging is
        // off (move by click), which ate the second press and left the move
        // hanging while the site clearly showed the press. Skip it then.
        if (selectedKey(board) === origKey) go();
        else {
            firePtr(win, piece, 'pointerdown', sx, sy, 1, id, press, contact);
            win.setTimeout(go, 45 + Math.random() * 70);
        }
        return true;

        // Move attempt 2: the human drag trail, used when the click did not
        // change the position (Drag / ClickOrDrag preferences, click swallowed).
        function startTrail() {
        var i = 0;
        firePtr(win, piece, 'pointerdown', sx, sy, 1, id, press, contact);
        function step() {
            i++;
            var t = i / steps;
            var e = ease(t);
            var p = point(e);
            var hit = doc.elementFromPoint(p.x, p.y) || board;
            firePtr(win, hit, 'pointermove', p.x, p.y, 1, id, press, contact);
            if (i < steps) {
                // Speed is not a metronome: mostly even, with occasional
                // hesitation and the odd fast frame, like a real hand.
                var wait = dur / steps * (0.72 + Math.random() * 0.56);
                if (Math.random() < 0.06) wait *= 1.7;
                else if (Math.random() < 0.05) wait *= 0.55;
                if (i === pauseAt) wait += pauseMs;
                win.setTimeout(step, wait);
            } else {
                // Short settle on the target, occasional tiny overshoot.
                var over = Math.random() < (bullet ? 0.05 : 0.18);
                var ox = (tx - sx) / dist * a.s * (0.03 + Math.random() * 0.05);
                var oy = (ty - sy) / dist * a.s * (0.03 + Math.random() * 0.05);
                var drop = bullet ? 12 + Math.random() * 25 : 50 + Math.random() * 140;
                if (over) {
                    var oel = doc.elementFromPoint(tx + ox, ty + oy) || board;
                    firePtr(win, oel, 'pointermove', tx + ox, ty + oy, 1, id, press, contact);
                    var back = 3 + ((Math.random() * 3) | 0), bi = 0;
                    var side = Math.random() < 0.5 ? 1 : -1;
                    function backStep() {
                        bi++;
                        var bt = bi / back;
                        var arc = Math.sin(Math.PI * bt) * a.s * 0.045 * side;
                        var bx = tx + ox * (1 - bt) + nx * arc;
                        var by = ty + oy * (1 - bt) + ny * arc;
                        var bel = doc.elementFromPoint(bx, by) || board;
                        firePtr(win, bel, 'pointermove', bx, by, 1, id, press, contact);
                        if (bi < back) win.setTimeout(backStep, bullet ? 8 + Math.random() * 8 : 16 + Math.random() * 20);
                        else win.setTimeout(dropIt, bullet ? 15 + Math.random() * 20 : 45 + Math.random() * 90);
                    }
                    win.setTimeout(backStep, bullet ? 12 + Math.random() * 16 : 45 + Math.random() * 60);
                } else {
                    win.setTimeout(dropIt, drop);
                }
            }
        }
        function dropIt() {
            // The finger lets go a little off the exact landing point, still
            // inside the target square. Never the same pixel twice.
            var ux = clamp(tx + (Math.random() - 0.5) * b.s * 0.16, b.x + 2, b.x + b.s - 2);
            var uy = clamp(ty + (Math.random() - 0.5) * b.s * 0.16, b.y + 2, b.y + b.s - 2);
            var el = doc.elementFromPoint(ux, uy) || board;
            firePtr(win, el, 'pointerup', ux, uy, 0, id, 0, contact);
            if (mv.length > 4) win.setTimeout(function () { selectPromotion(board, mv); }, 140 + Math.random() * 120);
        }
        win.setTimeout(step, bullet ? 12 + Math.random() * 18 : 26 + Math.random() * 70);
        }
    }

    // Captures only mode: a move counts as a take when the landing square
    // holds an enemy piece, or when a pawn steps onto the en-passant square.
    function isCaptureMv(mv) {
        if (!CF.board || !mv || mv.length < 4) return false;
        var t = CF.board[sqIndex(mv.slice(2, 4))];
        if (t && t.c !== CF.side) return true;
        var f = CF.board[sqIndex(mv.slice(0, 2))];
        return !!(f && f.p === 'p' && CF.ep && CF.ep === mv.slice(2, 4));
    }

    var CAPTURE_VALUE = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 0 };

    // The plan may name a position one step behind the live board; only judge
    // the move when the board is the position it was planned for.
    function isCaptureMvFor(fen, mv) {
        if (fen !== currentFen()) return true;
        return isCaptureMv(mv);
    }

    // The move the assistant plays in captures-only mode: the best analysed
    // line that takes something, otherwise the heaviest piece that can be
    // taken right now. null = nothing to take, the hand plays on.
    function pickCapture(list) {
        var i, mv;
        if (list) {
            for (i = 0; i < list.length; i++) {
                mv = list[i] && list[i].mv;
                if (mv && isCaptureMv(mv)) return mv;
            }
        }
        var best = null, bestVal = -1;
        var all = legalMoves();
        for (i = 0; i < all.length; i++) {
            mv = all[i];
            if (typeof mv === 'object') mv = mv.mv;
            if (!mv || !isCaptureMv(mv)) continue;
            var victim = CF.board[sqIndex(mv.slice(2, 4))];
            var v = victim ? (CAPTURE_VALUE[victim.p] || 0) : 1; // en passant pawn
            if (v > bestVal) { bestVal = v; best = mv; }
        }
        return best;
    }

    // In-game clocks, so the mover can keep our remaining time a step ahead of
    // the opponent's instead of burning it on a fixed pause. Selectors cover
    // the current chess.com clock markup; anything unreadable returns null.
    function clockSeconds(txt) {
        var m = String(txt || '').replace(/\s+/g, '').match(/^(\d+):(\d{2})(?:\.(\d))?$/);
        if (!m) return null;
        return parseInt(m[1], 10) * 60 + parseInt(m[2], 10) + (m[3] ? parseInt(m[3], 10) / 10 : 0);
    }

    function inGameClocks() {
        var out = { my: null, opp: null };
        var els = document.querySelectorAll('.clock-component.clock-white, .clock-component.clock-black');
        for (var i = 0; i < els.length; i++) {
            var el = els[i];
            var white = el.classList.contains('clock-white');
            var node = el.querySelector('.clock-time-monospace') || el;
            var t = clockSeconds(node.textContent);
            if (t === null) continue;
            if ((white && CF.myColor === 'w') || (!white && CF.myColor === 'b')) out.my = t;
            else out.opp = t;
        }
        return out;
    }

    // Keep the clock gap inside 1-3 s: with no lead the move leaves quickly,
    // with a thin lead it only gets a token pause. A human floor always stays
    // in place, so a rushed move never lands on the opponent's heels.
    var HUMAN_FLOOR_MS = 190;

    function clockClamp(delay) {
        var c = inGameClocks();
        if (c.my === null || c.opp === null) return Math.max(delay, HUMAN_FLOOR_MS);
        var gap = c.my - c.opp;
        if (gap < 1) return Math.max(HUMAN_FLOOR_MS, Math.min(delay, 280));
        if (gap < 3) return Math.max(HUMAN_FLOOR_MS, Math.min(delay, 650));
        return Math.max(delay, HUMAN_FLOOR_MS);
    }

    // Occasional hesitation and the rare long think are what a hand looks
    // like. Fixed pauses are the loudest possible fingerprint.
    function humanize(delay) {
        if (!CF.config.auto) return delay;
        var out = delay;
        if (Math.random() < 0.12) out += 900 + Math.random() * 2600;
        var n = CF.moveCount | 0;
        if (n >= (CF.longPauseAt || 0)) {
            CF.longPauseAt = n + 6 + Math.floor(Math.random() * 9);
            out += 2200 + Math.random() * 4800;
        }
        return out;
    }

    function scheduleAuto(fen, mv, delay) {
        cancelAuto();
        if (CF.config.autoTakes && !isCaptureMvFor(fen, mv)) {
            // Nothing to take in this position: stand down for it instead of
            // dragging a quiet move the hand is meant to play.
            CF.autoQuiet = fen;
            return;
        }
        CF.autoFen = fen;
        CF.autoMv = mv;
        CF.autoSetAt = Date.now();
        delay = humanize(clockClamp(delay));
        // Spread the distribution: identical gap lengths are the pattern a
        // statistical check looks for first.
        delay = Math.round(delay * (0.86 + Math.random() * 0.28));
        CF.autoDue = CF.autoSetAt + delay;
        // Mode 3: fire when the on-screen countdown reaches 0, i.e. one second
        // before the stored deadline that the display is aligned to.
        var timerDelay = delay;
        if ((CF.config.autoMode | 0) === 3 && delay > 1000) timerDelay = delay - 1000;
        if ((document.visibilityState || 'visible') === 'hidden') return;
        CF.autoTimer = setTimeout(runAuto, Math.max(60, timerDelay));
    }

    // Enabling auto after the analysis already finished must not wait for the
    // next opponent move: use the move that is already chosen for this fen.
    function armAuto() {
        if (!CF.config.auto || !CF.board || CF.side !== CF.myColor) return;
        var fen = currentFen();
        if (CF.autoQuiet === fen) return; // nothing to take here
        if (CF.autoMv && CF.autoFen === fen) {
            scheduleAuto(fen, CF.autoMv, Math.max(60, CF.autoDue - Date.now()));
            return;
        }
        if (CF.chosen) {
            scheduleAuto(fen, CF.chosen.mv, Math.max(60, CF.autoDue - Date.now()));
            return;
        }
        maybeAnalyze();
    }

    function runAuto() {
        CF.autoTimer = 0;
        if (!CF.config.auto || !CF.autoMv || !CF.autoFen) return;
        if ((document.visibilityState || 'visible') === 'hidden') return;
        if (currentFen() !== CF.autoFen) {
            // The game moved on (our drag landed, or the opponent moved):
            // old plan is stale, let scan() analyze the new position.
            cancelAuto();
            maybeAnalyze();
            return;
        }
        if (CF.side !== CF.myColor || CF.autoBusy) return;

        // Captures only: a quiet plan is dropped and the position is marked
        // as stood-down, so the watchdog does not re-search it forever.
        if (CF.config.autoTakes && !isCaptureMv(CF.autoMv)) {
            CF.autoQuiet = CF.autoFen;
            cancelAuto();
            return;
        }

        var bullet = bulletOn();
        // Reaction before the hand starts moving. Jittered independently of
        // the engine result, so pointerdown does not land 0 ms after bestmove.
        var pre = HUMAN_FLOOR_MS + Math.random() * (bullet ? 190 : 330);
        CF.autoBusy = true;
        // A full human drag can run ~2 s with the settle and overshoot; bullet
        // drags finish in ~0.2 s, so a dropped move is retried much sooner.
        CF.autoCheckAt = Date.now() + pre + (bullet ? 1000 : 2900);
        CF.autoTimer = setTimeout(function () {
            CF.autoTimer = 0;
            if (!CF.config.auto || !CF.autoMv) {
                CF.autoBusy = false;
                CF.autoCheckAt = 0;
                return;
            }
            if (currentFen() !== CF.autoFen) {
                CF.autoBusy = false;
                CF.autoCheckAt = 0;
                return;
            }
            if (!dragMove(CF.autoMv)) {
                // Piece was between animation frames or covered by a promo layer.
                // Drop the guard and retry shortly instead of losing the move.
                CF.autoBusy = false;
                CF.autoCheckAt = 0;
                CF.autoTries = (CF.autoTries || 0) + 1;
                if (CF.autoTries <= 8) {
                    CF.autoTimer = setTimeout(runAuto, 180 + CF.autoTries * 90);
                } else {
                    CF.autoTries = 0;
                    // dragMove never even dispatched: no board, no piece element.
                    status('Авто: фигура не найдена');
                }
            }
        }, pre);
    }

    // Runs from scan() while the page is visible. Covers the silent failures:
    // engine attached after the first scan, auto enabled late, a dropped timer,
    // a drag that never landed, and a stuck engine search.
    function autoWatchdog() {
        if (!CF.config.auto || !CF.board || CF.side !== CF.myColor) return;
        if ((document.visibilityState || 'visible') === 'hidden') return;
        var now = Date.now();
        var fen = currentFen();

        if (CF.busy && CF.analyzeAt && now - CF.analyzeAt > (CF.lastThinkMs || 4000) + 3500) {
            // Engine never answered. Reset the flag and search this position again.
            CF.busy = false;
            CF.reanalyze = false;
            CF.pendingFen = '';
            CF.analyzedFen = '';
            maybeAnalyze();
            return;
        }

        // Dead end: the position is marked analysed but no move was armed. A
        // result can be dropped by a guard (the board changed under the search,
        // the answer arrived too late), or the schedule step can simply never
        // run. Without this the app waits forever for a move that will not come.
        if (!CF.busy && !CF.autoMv && !CF.autoTimer && !CF.autoBusy
                && CF.analyzedFen === fen && CF.autoQuiet !== fen
                && now - (CF.analyzeAt || 0) > 1500) {
            CF.analyzedFen = '';
            CF.pendingFen = '';
            maybeAnalyze();
            return;
        }

        if (CF.autoBusy) {
            if (CF.autoCheckAt && now >= CF.autoCheckAt) {
                CF.autoBusy = false;
                CF.autoCheckAt = 0;
                if (CF.autoFen === fen && CF.autoMv) {
                    CF.autoTries = (CF.autoTries || 0) + 1;
                    if (CF.autoTries <= 8) {
                        CF.autoTimer = setTimeout(runAuto, 160 + CF.autoTries * 80);
                    } else {
                        CF.autoTries = 0;
                        status('Авто: ход не принят');
                    }
                }
            }
            return;
        }

        if (!CF.busy && CF.analyzedFen !== fen && (!CF.autoMv || CF.autoFen !== fen)) {
            maybeAnalyze();
            return;
        }
        if (CF.autoMv && CF.autoFen === fen && !CF.autoTimer && now >= CF.autoDue - 60) {
            CF.autoTimer = setTimeout(runAuto, 60);
        }
    }

    document.addEventListener('visibilitychange', function () {
        var vis = document.visibilityState || 'visible';
        if (vis === 'hidden') {
            if (!CF.hiddenAt) CF.hiddenAt = Date.now();
            return;
        }
        var now = Date.now();
        // Time spent away is not thinking time: shift the deadline forward by
        // the hidden interval, so both the toast countdown and auto move pause.
        if (CF.hiddenAt) {
            CF.awayMs += now - CF.hiddenAt;
            CF.awayCount++;
        }
        if (CF.config.focusPause && CF.hiddenAt && CF.autoDue) {
            var from = Math.max(CF.hiddenAt, CF.autoSetAt || 0);
            CF.autoDue += Math.max(0, now - from);
        }
        CF.hiddenAt = 0;
        if (CF.config.auto && CF.autoMv && CF.autoFen && currentFen() === CF.autoFen) {
            if (CF.autoTimer) clearTimeout(CF.autoTimer);
            var back = Math.max(60, CF.autoDue - Date.now());
            if ((CF.config.autoMode | 0) === 3 && back > 1000) back -= 1000;
            CF.autoTimer = setTimeout(runAuto, back);
        }
    });

    CF.getGuiState = function () {
        var left = CF.autoDue ? (CF.autoDue - Date.now()) : (CF.bestDelayMs || 1800);
        // The countdown has to read 0 at the moment the move leaves. Mode 3
        // fires one second before the deadline, so its displayed seconds are
        // shifted by one to meet the mover exactly at 0.
        var secs = Math.max(0, Math.ceil(left / 1000));
        if ((CF.config.autoMode | 0) === 3 && CF.autoDue) secs = Math.max(0, secs - 1);
        return {
            our: !!(CF.board && CF.side === CF.myColor && !CF.proctor),
            auto: !!CF.config.auto,
            autoMode: CF.config.autoMode | 0,
            delaySec: secs,
            kind: CF.moveKind || '',
            complexity: CF.complexity || 0,
            thinking: !!CF.busy,
            stealth: !!CF.stealth,
            status: CF.proctor ? 'Турнир: assist off' : (CF.status || ''),
            proctor: !!CF.proctor,
            ipr: CF.iprRating || 0,
            rating: CF.config.rating,
            weakLeft: Math.max(0, (CF.blunderQuota || 0) - (CF.blundersUsed || 0)),
            weakTotal: CF.blunderQuota || 0,
            awaySec: Math.round((CF.awayMs || 0) / 1000),
            awayCount: CF.awayCount || 0,
        };
    };

    function analyze(fen) {
        if (!engineReady()) return;
        if (!CF.engineInit) {
            CF.engineInit = true;
            initEngine();
        }
        if (CF.busy) return;
        CF.busy = true;
        CF.candidates = [];
        CF.targetNow = null;
        CF.pendingFen = fen;
        CF.analyzedFen = fen;
        CF.analyzeAt = Date.now();
        CF.lastThinkMs = thinkBudget();
        // Preliminary countdown from the moment the position appeared. The
        // engine result refines the same deadline, it does not add a new delay.
        CF.autoFen = fen;
        CF.autoSetAt = CF.analyzeAt;
        CF.autoMv = '';
        var preC = preComplexity();
        var preDelay = humanDelay(preC);
        if (CF.config.auto && preC >= 0.55) preDelay *= 1.6 + Math.random() * 0.4;
        if (CF.config.autoMode === 3) {
            preDelay = 1200 + Math.random() * 800;
        } else if (CF.config.autoMode === 2) {
            preDelay = (preC >= 0.78 || CF.lastMate)
                ? 1000 + Math.random() * 200
                : 320 + Math.random() * 330;
        }
        var hdPre = CF.config.hintDelay | 0;
        if (hdPre === 11) preDelay = matchOpponentDelayMs();
        else if (hdPre > 0) preDelay = hdPre * 1000;
        CF.autoDue = CF.analyzeAt + preDelay;
        cmd('stop');
        // MultiPV is a search option, so it may only change between searches.
        // The stop above is already queued, the engine parses commands in order.
        var wantMpv = multiPv();
        if (CF.mpv && wantMpv !== CF.mpv) {
            CF.mpv = wantMpv;
            cmd('setoption name MultiPV value ' + wantMpv);
        }
        cmd('position fen ' + fen);
        cmd('go movetime ' + Math.round(CF.lastThinkMs));
        status('Думаю...');
    }

    function maybeAnalyze(force) {
        if (!CF.enabled || !CF.board || CF.proctor) return;
        if (CF.side !== CF.myColor) return;
        var fen = currentFen();
        if (!fen) return;
        // The host injects the engine up front and attaches it via attachEngine().
        // If it is not there yet, simply wait — no bridge call, no global flag.
        if (!engineReady()) return;
        if (!force) {
            if (fen === CF.pendingFen && CF.busy && !CF.reanalyze) return;
            if (fen === CF.analyzedFen && !CF.reanalyze) return;
        }
        analyze(fen);
    }

    // ---------- board reading ----------

    function findBoard(doc, depth) {
        if (!doc) return null;
        // Real chess.com board is <wc-chess-board class="board"> with DIV.piece.square-XX
        // children. Older/lichess layouts use cg-board with <piece> children. Score
        // candidates instead of taking the first [class*=board] (that is BODY).
        var sels = ['wc-chess-board', 'cg-board', '.cg-board', 'chess-board',
                '[id*="board-play"]', '.board-layout-chessboard', '.board-board',
                '[class*="board"]'];
        var cands = [], seen = [], i, j;
        for (i = 0; i < sels.length; i++) {
            var els = doc.querySelectorAll(sels[i]);
            for (j = 0; j < els.length; j++) {
                var el = els[j];
                if (seen.indexOf(el) >= 0) continue;
                seen.push(el);
                var r = el.getBoundingClientRect();
                if (r.width > 80 && r.height > 80) cands.push(el);
            }
        }
        var best = null, bestScore = -1;
        for (i = 0; i < cands.length; i++) {
            var c = cands[i], cr = c.getBoundingClientRect();
            var np = c.querySelectorAll('piece, .piece, [class*="square-"]').length;
            if (!np) continue;
            var score = np * 10 - cr.width;
            var ratio = cr.width / Math.max(1, cr.height);
            if (ratio > 0.8 && ratio < 1.25) score += 1000;
            var tag = c.tagName || '';
            if (tag === 'WC-CHESS-BOARD' || tag === 'CG-BOARD') score += 2000;
            if (/board-play|chessboard|board-board/.test((c.id || '') + ' ' + (c.className || ''))) {
                score += 500;
            }
            if (score > bestScore) { bestScore = score; best = c; }
        }
        if (best) return best;
        if (depth > 0) {
            var frames = doc.querySelectorAll('iframe');
            for (var k = 0; k < frames.length; k++) {
                try {
                    var b = findBoard(frames[k].contentDocument, depth - 1);
                    if (b) return b;
                } catch (e) {}
            }
        }
        return null;
    }

    function getBoardEl() {
        var board = findBoard(document, 2);
        if (board && inGame(board)) return board;
        return null;
    }

    // Proctor / prize tournaments are the one place where no assist is worth
    // running: the client is wrapped, screen and inputs are monitored. The
    // guard disables hints, toast and auto there instead of pretending.
    function isProctorPage() {
        var u = '';
        try { u = (location.href || '').toLowerCase(); } catch (e) {}
        if (/proctor|fair-play|titled-tuesday|\/tournaments?\//.test(u)) return true;
        // lichess tags tournament rounds on <body data-tournament-id="...">
        // and again inside the round payload.
        try {
            if (document.body && document.body.hasAttribute('data-tournament-id')) return true;
        } catch (e) {}
        var rd = roundData();
        if (rd && (rd.tournament || rd.swiss)) return true;
        return !!document.querySelector('[class*="proctor"],[data-cy*="proctor"],[class*="fair-play"]');
    }

    function inGame(board) {
        // Bot training and coach/lesson pages use the same wc-chess-board as live games.
        // URL blacklists were the reason hints were silent there — only require pieces.
        // Three, not four: a K+Q or K+R ending is down to three pieces and the
        // assist must keep working there.
        return !!(board && board.querySelectorAll('.piece, piece').length >= 3);
    }

    function isBotGame(board) {
        var url = '';
        try { url = (board.ownerDocument && board.ownerDocument.URL) || location.href; } catch (e) {}
        // lichess bot games carry the AI level on the opponent player object;
        // the color is not fixed to white there.
        if (SITE === 'lichess') {
            var rd = roundData();
            if (rd && rd.opponent && rd.opponent.ai) return true;
        }
        // In computer/bot games Jack always plays white. The player rows carry no
        // reliable "You" marker there, so never let DOM guessing flip the team.
        return /\/play\/(computer|bot)(?:\/|\?|$)/i.test(url);
    }

    function isBlackBottom(board) {
        var el = board, s = '';
        for (var i = 0; i < 6 && el; i++) {
            s += ' ' + (el.className || '');
            if (el.getAttribute) s += ' ' + (el.getAttribute('data-orientation') || '');
            el = el.parentElement;
        }
        if (/orientation-black|black-bottom|board-flipped|flipped/.test(s)) return true;

        // chess.com encodes absolute squares in classes (square-88 = h8). Compare
        // visual cells with absolute cells and vote across pieces — a single piece
        // mid-animation must not flip the detected team.
        var br = board.getBoundingClientRect();
        var ps = board.querySelectorAll('.piece, piece');
        var voteFlip = 0, voteNormal = 0;
        for (var k = 0; k < Math.min(16, ps.length); k++) {
            var cls = ps[k].className || '';
            if (typeof cls !== 'string') continue;
            var m = cls.match(/\bsquare-([1-8])([1-8])\b/);
            if (!m) continue;
            var pr = ps[k].getBoundingClientRect();
            if (pr.width < 2 || br.width < 2) continue;
            var vc = (pr.left + pr.width / 2 - br.left) / br.width * 8;
            var vr = (pr.top + pr.height / 2 - br.top) / br.height * 8;
            var ec = (+m[1] - 1), er = 8 - (+m[2]);
            var normal = Math.abs(vc - (ec + 0.5)) + Math.abs(vr - (er + 0.5));
            var flip = Math.abs(vc - (7 - ec + 0.5)) + Math.abs(vr - (7 - er + 0.5));
            if (flip < normal) voteFlip++;
            else voteNormal++;
        }
        return voteFlip > voteNormal;
    }

    // Online team detection. Bottom color is unreliable when the board is flipped,
    // so identify the current user by three independent signals:
    //   1) "You" / "Вы" marker on a player row
    //   2) own username from the header profile link, matched in a player row
    //   3) own avatar URL from the header, matched against a player row avatar
    // Returns {color:'w'|'b', score:N} or null. Higher score = safer to lock.
    function detectTeamFromDom(board) {
        // lichess: the round payload states the color we play outright; no DOM
        // guessing needed (and the ruser blocks carry no "You" marker anyway).
        if (SITE === 'lichess') {
            var rd = roundData();
            if (rd && rd.player && rd.player.color) {
                return { color: rd.player.color, score: 10 };
            }
        }
        var d = board.ownerDocument || document;

        function normUrl(u) {
            if (!u) return '';
            u = String(u).trim();
            if (u.indexOf('//') === 0) u = (d.location ? d.location.protocol : location.protocol) + u;
            try { var a = d.createElement('a'); a.href = u; u = a.href; } catch (e) {}
            return u.split(/[?#]/)[0].toLowerCase();
        }
        function sameAvatar(x, y) {
            if (!x || !y) return false;
            if (x === y) return true;
            var a = normUrl(x), b = normUrl(y);
            if (a === b) return true;
            var pa = a.split('/'), pb = b.split('/');
            var fa = pa[pa.length - 1], fb = pb[pb.length - 1];
            if (fa && fa === fb && fa.length > 6) return true;
            var ua = a.match(/\/user\/(\d+)\//), ub = b.match(/\/user\/(\d+)\//);
            return !!(ua && ub && ua[1] === ub[1]);
        }
        function attrText(el) {
            var s = '', at = el && el.attributes ? el.attributes : [], i;
            for (i = 0; i < at.length; i++) s += ' ' + at[i].name + '=' + at[i].value;
            return s;
        }
        function collectAvatars(root, out) {
            if (!root || !root.querySelectorAll) return;
            var nodes = [root].concat([].slice.call(
                    root.querySelectorAll('img,[style*="background"],[data-src],[data-avatar],[data-image]')));
            nodes.forEach(function (n) {
                var vals = [];
                if (n.tagName === 'IMG') {
                    vals.push(n.getAttribute('src'), n.src, n.getAttribute('data-src'));
                }
                var st = n.getAttribute ? (n.getAttribute('style') || '') : '';
                var m = st.match(/url\(["']?([^"')]+)["']?\)/i);
                if (m) vals.push(m[1]);
                ['data-src', 'data-original', 'data-avatar', 'data-image'].forEach(function (key) {
                    if (n.getAttribute) vals.push(n.getAttribute(key));
                });
                vals.forEach(function (v) {
                    if (!v) return;
                    v = normUrl(v);
                    if (v && out.indexOf(v) < 0) out.push(v);
                });
            });
        }

        // Own identity from the top navigation. Restrict to the top 160 px so
        // an opponent's avatar elsewhere on the page cannot be mistaken for ours.
        var names = [], avatars = [], seenName = {}, seenAv = {};
        var candidates = d.querySelectorAll('a[href],[class*="profile"],[data-cy*="profile"],[class*="avatar"],[data-cy*="avatar"]');
        [].forEach.call(candidates, function (n) {
            var r = n.getBoundingClientRect ? n.getBoundingClientRect() : null;
            if (r && r.top > 160) return;
            var sig = ((n.id || '') + ' ' + (typeof n.className === 'string' ? n.className : '')
                    + ' ' + attrText(n)).toLowerCase();
            var href = n.getAttribute ? (n.getAttribute('href') || '') : '';
            var hm = href.match(/^\/([a-z0-9_-]{3,25})\/?(?:\?|$)/i);
            if (hm && /profile|user|account|nav|header|avatar|username/.test(sig)) {
                var nm = hm[1].toLowerCase();
                if (!seenName[nm]) { seenName[nm] = 1; names.push(nm); }
            }
            collectAvatars(n, avatars);
        });
        avatars = avatars.filter(function (v) {
            if (seenAv[v]) return false;
            seenAv[v] = 1;
            return true;
        });

        var bottomColor = isBlackBottom(board) ? 'b' : 'w';
        var topColor = bottomColor === 'w' ? 'b' : 'w';
        var br = board.getBoundingClientRect();
        var midY = br.top + br.height / 2;
        var rows = [], seen = [];
        var rowSel = ['#player-top', '#player-bottom',
            '[data-cy="player-row-top"]', '[data-cy="player-row-bottom"]',
            '[class*="player-row-top"]', '[class*="player-row-bottom"]',
            '.player-row', '[class*="player-row"]'];
        rowSel.forEach(function (sel) {
            [].forEach.call(d.querySelectorAll(sel), function (el) {
                if (seen.indexOf(el) >= 0) return;
                var r = el.getBoundingClientRect ? el.getBoundingClientRect() : null;
                if (!r || r.height < 18 || r.width < 60) return;
                seen.push(el);
                var sig = ((el.id || '') + ' ' + (typeof el.className === 'string' ? el.className : '')
                        + ' ' + attrText(el)).toLowerCase();
                var isTop = /top/.test(sig) || (r.top + r.height / 2 < midY && !/bottom/.test(sig));
                rows.push({ el: el, color: isTop ? topColor : bottomColor });
            });
        });

        var best = null;
        rows.forEach(function (row) {
            var el = row.el;
            var sig = ((el.id || '') + ' ' + (typeof el.className === 'string' ? el.className : '')
                    + ' ' + attrText(el)).toLowerCase();
            var txt = (el.textContent || '').toLowerCase().replace(/\s+/g, ' ');
            var score = 0;

            // An explicit "You" label wins over any avatar/name coincidence.
            if (/\b(you|вы|ты)\b/.test(sig) || /\b(you|вы|ты)\b/.test(txt)) score += 30;
            if (/is-me|my-profile|current-user|player-me|\bself\b/.test(sig)) score += 30;

            names.forEach(function (nm) {
                if (nm && txt.indexOf(nm) >= 0) score += 8;
            });

            var rowAvatars = [];
            collectAvatars(el, rowAvatars);
            var avatarHit = false;
            rowAvatars.forEach(function (u) {
                avatars.forEach(function (a) {
                    if (sameAvatar(u, a)) avatarHit = true;
                });
            });
            if (avatarHit) score += 10;

            if (score > 0 && (!best || score > best.score)) best = { color: row.color, score: score };
        });

        return best && best.score >= 4 ? best : null;
    }

    function visualToSquare(x, y, black) {
        var f = black ? (7 - x) : x;
        var rank = black ? (1 + y) : (8 - y);
        return FILES[f] + rank;
    }

    function readBoard(board) {
        var rect = board.getBoundingClientRect();
        if (rect.width < 80) return null;
        var pieces = [].slice.call(board.querySelectorAll('.piece, piece'));
        if (!pieces.length) return null;

        var b = new Array(64), i;
        for (i = 0; i < 64; i++) b[i] = null;
        var found = 0, raw = [], maxPct = 0, minV = 0;

        pieces.forEach(function (p) {
            // chessground: <piece cgKey="e4" cgPiece="white pawn"> — the key is
            // updated immediately, while transform still animates, so read it
            // first on sites that carry it.
            if (p.cgKey && p.cgPiece && typeof p.cgKey === 'string') {
                var kp = String(p.cgPiece).split(' ');
                var kc = kp[0] === 'white' ? 'w' : (kp[0] === 'black' ? 'b' : null);
                var kr = PIECE[kp[1]];
                if (kc && kr && /^[a-h][1-8]$/.test(p.cgKey)) {
                    b[sqIndex(p.cgKey)] = { c: kc, p: kr };
                    found++;
                    return;
                }
            }

            var cls = p.className || '';
            if (typeof cls !== 'string') cls = cls.baseVal || '';

            // chess.com: <div class="piece br square-88"> — absolute square, no transform.
            var sq = cls.match(/\bsquare-([1-8])([1-8])\b/);
            var pc = cls.match(/\b([wb])([pnbrqk])\b/);
            if (sq && pc) {
                var name = FILES[+sq[1] - 1] + sq[2];
                b[sqIndex(name)] = { c: pc[1], p: pc[2] };
                found++;
                return;
            }

            // lichess/chessground: <piece class="white rook" style="transform:translate(X%,Y%)">
            var tr = p.style.transform || '';
            var m = tr.match(/translate(?:3d)?\(\s*([-+]?[\d.]+)(px|%)?\s*[, ]\s*([-+]?[\d.]+)(px|%)?/);
            if (!m) return;
            var vx = parseFloat(m[1]), vy = parseFloat(m[3]);
            var unit = m[2] || m[4] || 'px';
            if (unit === '%') maxPct = Math.max(maxPct, Math.abs(vx), Math.abs(vy));
            minV = Math.min(minV, vx, vy);
            raw.push({ el: p, vx: vx, vy: vy, unit: unit });
        });

        if (raw.length) {
            var off = minV < 0 ? -minV : 0;
            var scale = maxPct >= 100 ? 100 : 12.5;
            var sqPx = rect.width / 8;
            var black = isBlackBottom(board);
            raw.forEach(function (r) {
                var x = r.unit === '%' ? Math.round((r.vx + off) / scale) : Math.round((r.vx + off) / sqPx);
                var y = r.unit === '%' ? Math.round((r.vy + off) / scale) : Math.round((r.vy + off) / sqPx);
                if (x < 0 || x > 7 || y < 0 || y > 7) return;
                var name = visualToSquare(x, y, black);
                var cls = r.el.className || '';
                var color = /\bwhite\b/.test(cls) ? 'w' : (/\bblack\b/.test(cls) ? 'b' : null);
                var mt = cls.match(/\b(pawn|knight|bishop|rook|queen|king)\b/);
                if (!color || !mt) return;
                b[sqIndex(name)] = { c: color, p: PIECE[mt[1]] };
                found++;
            });
        }
        return found ? b : null;
    }

    function sqIndex(name) {
        return (8 - parseInt(name.charAt(1), 10)) * 8 + FILES.indexOf(name.charAt(0));
    }

    function sqName(idx) {
        return FILES.charAt(idx % 8) + (8 - Math.floor(idx / 8));
    }

    function rowOf(idx) { return Math.floor(idx / 8); }
    function colOf(idx) { return idx % 8; }

    // Which color actually played the last move — derived fresh from the two
    // board snapshots. No cumulative toggle, so a missed move can't desync it.
    function moverColor(oldB, newB) {
        if (!oldB || !newB) return null;
        var addedW = 0, addedB = 0, changedW = false, changedB = false, i;
        for (i = 0; i < 64; i++) {
            var a = oldB[i], b = newB[i];
            var wa = a && a.c === 'w', wb = b && b.c === 'w';
            var ba = a && a.c === 'b', bb = b && b.c === 'b';
            if (wa !== wb) changedW = true;
            if (ba !== bb) changedB = true;
            if (wb && !wa) addedW++;
            if (bb && !ba) addedB++;
        }
        if (addedW && !addedB) return 'w';
        if (addedB && !addedW) return 'b';
        if (changedW && !changedB) return 'w';
        if (changedB && !changedW) return 'b';
        return null;
    }

    function sameBoard(a, b) {
        if (!a || !b) return false;
        for (var i = 0; i < 64; i++) {
            var x = a[i], y = b[i];
            if (!x && !y) continue;
            if (!x || !y || x.c !== y.c || x.p !== y.p) return false;
        }
        return true;
    }

    function isStart(b) {
        var back = ['r', 'n', 'b', 'q', 'k', 'b', 'n', 'r'];
        for (var f = 0; f < 8; f++) {
            if (!b[f] || b[f].c !== 'w' || b[f].p !== back[f]) return false;
            if (!b[48 + f] || b[48 + f].c !== 'b' || b[48 + f].p !== back[f]) return false;
            if (!b[8 + f] || b[8 + f].p !== 'p' || !b[56 + f] || b[56 + f].p !== 'p') return false;
        }
        return true;
    }

    function guessCastling(b) {
        var r = '';
        function at(name, c, p) {
            var x = b[sqIndex(name)];
            return x && x.c === c && x.p === p;
        }
        if (at('e1', 'w', 'k')) {
            if (at('h1', 'w', 'r')) r += 'K';
            if (at('a1', 'w', 'r')) r += 'Q';
        }
        if (at('e8', 'b', 'k')) {
            if (at('h8', 'b', 'r')) r += 'k';
            if (at('a8', 'b', 'r')) r += 'q';
        }
        return r || '-';
    }

    function currentFen() {
        if (!CF.board) return '';
        var rows = [], r, f, empty;
        for (r = 0; r < 8; r++) {
            var row = '';
            empty = 0;
            for (f = 0; f < 8; f++) {
                var pc = CF.board[r * 8 + f];
                if (!pc) { empty++; continue; }
                if (empty) { row += empty; empty = 0; }
                row += pc.c === 'w' ? pc.p.toUpperCase() : pc.p;
            }
            if (empty) row += empty;
            rows.push(row);
        }
        return rows.join('/') + ' ' + CF.side + ' ' + CF.castling + ' ' + CF.ep + ' 0 1';
    }

    // ---------- move inference ----------

    function diffMove(oldB, newB) {
        var emptied = [], filled = [], changed = [], i;
        for (i = 0; i < 64; i++) {
            var a = oldB[i], b = newB[i];
            if (a && !b) emptied.push(i);
            if (b && !a) filled.push(i);
            if (a && b && (a.c !== b.c || a.p !== b.p)) changed.push(i);
        }
        var from = -1, to = -1;
        if (emptied.length === 1 && changed.length === 1 && filled.length === 0) {
            from = emptied[0]; to = changed[0];
        } else if (emptied.length === 1 && filled.length === 1 && changed.length === 0) {
            from = emptied[0]; to = filled[0];
        } else if (emptied.length === 2 && filled.length === 1 && changed.length === 0) {
            to = filled[0];
            for (i = 0; i < emptied.length; i++) {
                var e = emptied[i];
                if (rowOf(e) === rowOf(to) && Math.abs(colOf(e) - colOf(to)) === 1) { from = e; break; }
            }
            if (from < 0) return null;
        } else if (emptied.length === 2 && filled.length === 2 && changed.length === 0) {
            for (i = 0; i < filled.length; i++) {
                if (newB[filled[i]].p === 'k') {
                    to = filled[i];
                    for (var j = 0; j < emptied.length; j++) {
                        var o = emptied[j];
                        if (oldB[o].p === 'k' && rowOf(o) === rowOf(to)
                                && Math.abs(colOf(o) - colOf(to)) === 2) { from = o; break; }
                    }
                    break;
                }
            }
            if (from < 0) return null;
        } else {
            return null;
        }

        var mv = sqName(from) + sqName(to);
        if (newB[to].p === 'q' && oldB[from].p === 'p'
                && (rowOf(to) === 0 || rowOf(to) === 7)) mv += 'q';
        return mv;
    }

    function applyMove(mv, oldB, newB) {
        var from = sqIndex(mv.slice(0, 2)), to = sqIndex(mv.slice(2, 4));
        var pc = oldB[from];
        if (!pc) return;
        var fn = mv.slice(0, 2), tn = mv.slice(2, 4);
        var epCap = -1;

        if (pc.p === 'p' && tn === CF.ep && !oldB[to]) {
            var capRow = rowOf(to) + (pc.c === 'w' ? 1 : -1);
            if (capRow >= 0 && capRow < 8) {
                epCap = capRow * 8 + colOf(to);
                var capPc = oldB[epCap];
                if (capPc && capPc.p === 'r') removeRookRight(sqName(epCap), capPc.c);
            }
        }

        if (pc.p === 'k') {
            CF.castling = CF.castling.replace(pc.c === 'w' ? 'K' : 'k', '');
            CF.castling = CF.castling.replace(pc.c === 'w' ? 'Q' : 'q', '');
        } else if (pc.p === 'r') {
            removeRookRight(fn, pc.c);
        }

        var victim = oldB[to];
        if (victim && victim.p === 'r') removeRookRight(tn, victim.c);

        if (pc.p === 'p' && Math.abs(rowOf(to) - rowOf(from)) === 2) {
            var mid = (rowOf(to) + rowOf(from)) / 2;
            CF.ep = FILES.charAt(colOf(from)) + (8 - mid);
        } else {
            CF.ep = '-';
        }
        if (!CF.castling) CF.castling = '-';
        // Side-to-move is set by scan() from moverColor(), never toggled here.
    }

    function removeRookRight(name, color) {
        var table = { h1: 'K', a1: 'Q', h8: 'k', a8: 'q' };
        var ch = table[name];
        if (ch && (color === 'w' ? /[KQ]/.test(ch) : /[kq]/.test(ch))) {
            CF.castling = CF.castling.replace(ch, '');
        }
    }

    // ---------- highlight ----------

    // Visual grid coords (col,row) of a square, accounting for the ACTUAL board
    // orientation. Player color is not the same thing: chess.com lets you flip.
    function squareXY(name, black) {
        var f = FILES.indexOf(name.charAt(0));
        var rank = parseInt(name.charAt(1), 10);
        var x = f, y = 8 - rank;
        if (black) { x = 7 - x; y = 7 - y; }
        return { x: x, y: y };
    }

    // Board geometry in TOP-document viewport coordinates. Square size comes from
    // an actual piece rect, so a CSS transform or padding on cg-board can't skew it.
    function boardGeom(board) {
        var r = board.getBoundingClientRect();
        var s = r.width / 8;
        var p = board.querySelector('.piece') || board.querySelector('piece');
        if (p) {
            var pr = p.getBoundingClientRect();
            // Only trust the piece rect when it's about one eighth of the board.
            if (pr.width > s * 0.6 && pr.width < s * 1.4) s = pr.width;
        }
        if (!(s > 2)) s = 40;

        // If the board is inside one or more iframes, add every frame offset.
        var left = r.left, top = r.top;
        var d = board.ownerDocument || document;
        var guard = 0;
        while (d && d !== document && guard++ < 5) {
            var w = d.defaultView;
            var fe = w && w.frameElement;
            if (!fe) break;
            var fr = fe.getBoundingClientRect();
            left += fr.left;
            top += fr.top;
            d = fe.ownerDocument;
        }
        return { left: left, top: top, s: s, w: r.width, h: r.height,
                 black: isBlackBottom(board) };
    }

    function squareRect(name, g) {
        var p = squareXY(name, g.black);
        return { x: g.left + p.x * g.s, y: g.top + p.y * g.s, s: g.s };
    }

    var stealthEls = [null, null];
    var normalWrap = null;
    var VAR_PAL = ['#14B8A6', '#F59E0B', '#8B5CF6', '#F43F5E', '#38BDF8', '#10B981'];

    function hideStealthDom() {
        for (var i = 0; i < 2; i++) {
            if (stealthEls[i] && stealthEls[i].parentNode) {
                stealthEls[i].parentNode.removeChild(stealthEls[i]);
            }
        }
    }

    function hideNormalDom() {
        if (normalWrap && normalWrap.parentNode) {
            normalWrap.parentNode.removeChild(normalWrap);
        }
    }

    function hideAllDom() {
        hideStealthDom();
        hideNormalDom();
    }

    CF.stealthTouched = false;
    function onScreenTouch() {
        if (CF.stealth && !CF.stealthTouched) {
            CF.stealthTouched = true;
            hideStealthDom();
        }
    }
    try {
        document.addEventListener('touchstart', onScreenTouch, { passive: true, capture: true });
        document.addEventListener('pointerdown', onScreenTouch, { passive: true, capture: true });
    } catch (e) {}

    function ensureNoYellowCss(root) {
        try {
            var doc = root || document;
            if (doc.getElementById && doc.getElementById('qx-no-yellow')) return;
            if (doc.querySelector && doc.querySelector('#qx-no-yellow')) return;
            var st = (doc.ownerDocument || document).createElement('style');
            st.id = 'qx-no-yellow';
            st.textContent = 'wc-chess-board .highlight, chess-board .highlight, .board .highlight, [data-test-element="highlight"], wc-chess-board .last-move, chess-board .last-move { opacity: 0 !important; background: transparent !important; background-color: transparent !important; visibility: hidden !important; }';
            (doc.head || doc.documentElement || doc).appendChild(st);
        } catch (e) {}
    }
    ensureNoYellowCss(document);

    function hideYellowNodes(board) {
        if (!board) return;
        try {
            ensureNoYellowCss(board.ownerDocument || document);
            if (board.shadowRoot) ensureNoYellowCss(board.shadowRoot);
            var scope = board.shadowRoot || board;
            var hs = scope.querySelectorAll('.highlight, [data-test-element="highlight"], .last-move');
            for (var i = 0; i < hs.length; i++) {
                hs[i].style.setProperty('opacity', '0', 'important');
                hs[i].style.setProperty('background', 'transparent', 'important');
                hs[i].style.setProperty('background-color', 'transparent', 'important');
                hs[i].style.setProperty('visibility', 'hidden', 'important');
            }
        } catch (e) {}
    }

    function syncStealthDom() {
        ensureNoYellowCss(document);
        hideNormalDom();
        var board = getBoardEl();
        if (board) hideYellowNodes(board);
        if (!CF.stealth || CF.stealthTouched || CF.proctor || !CF.enabled || !CF.hint || CF.hint.length < 4) {
            hideStealthDom();
            return;
        }
        if (!board) { hideStealthDom(); return; }
        var black = isBlackBottom(board);
        var sqs = [CF.hint.slice(0, 2), CF.hint.slice(2, 4)];
        for (var i = 0; i < 2; i++) {
            var el = stealthEls[i];
            if (!el) {
                el = document.createElement('div');
                stealthEls[i] = el;
            }
            var p = squareXY(sqs[i], black);
            var light = isLightSq(sqs[i]);
            var borderCol = light ? 'rgba(188,188,138,0.52)' : 'rgba(72,104,46,0.55)';
            el.style.cssText = 'position:absolute;pointer-events:none;box-sizing:border-box;z-index:15;' +
                'left:' + (p.x * 12.5) + '%;top:' + (p.y * 12.5) + '%;width:12.5%;height:12.5%;' +
                'border-radius:0;border:1.5px solid ' + borderCol + ';';
            if (el.parentNode !== board) board.appendChild(el);
        }
    }

    function syncNormalDom() {
        hideStealthDom();
        if (CF.stealth || CF.proctor || !CF.enabled || !CF.hint || !CF.display.length) {
            hideNormalDom();
            return;
        }
        var board = getBoardEl();
        if (!board) { hideNormalDom(); return; }
        var black = isBlackBottom(board);
        if (!normalWrap) {
            normalWrap = document.createElement('div');
            normalWrap.style.cssText = 'position:absolute;left:0;top:0;width:100%;height:100%;pointer-events:none;z-index:16;overflow:hidden;';
        }
        var html = '';
        var mode = CF.config.style || 'squares';
        var fromColMain = CF.config.fromColor || '#14B8A6';
        var toColMain = CF.config.toColor || '#14B8A6';
        var arrowColMain = CF.config.arrowColor || '#14B8A6';

        for (var i = 0; i < CF.display.length; i++) {
            var d = CF.display[i];
            var f = squareXY(d.mv.slice(0, 2), black);
            var t = squareXY(d.mv.slice(2, 4), black);
            var fc = (i === 0 || d.main) ? fromColMain : VAR_PAL[i % VAR_PAL.length];
            var tc = (i === 0 || d.main) ? toColMain : VAR_PAL[i % VAR_PAL.length];
            if (mode === 'squares') {
                var fop = d.main ? '0.32' : '0.18';
                html += '<div style="position:absolute;box-sizing:border-box;left:' + (f.x * 12.5) + '%;top:' + (f.y * 12.5) +
                    '%;width:12.5%;height:12.5%;border-radius:4px;border:2px solid ' + fc + ';background:' + fc + ';opacity:' + fop + ';"></div>';
                html += '<div style="position:absolute;box-sizing:border-box;left:' + (t.x * 12.5) + '%;top:' + (t.y * 12.5) +
                    '%;width:12.5%;height:12.5%;border-radius:4px;border:2px solid ' + tc + ';background:' + tc + ';opacity:' + fop + ';"></div>';
            } else if (d.main) {
                html += '<div style="position:absolute;box-sizing:border-box;left:' + (t.x * 12.5) + '%;top:' + (t.y * 12.5) +
                    '%;width:12.5%;height:12.5%;border-radius:4px;border:2px solid ' + tc + ';opacity:0.65;"></div>';
            }
        }

        html += '<svg viewBox="0 0 800 800" style="position:absolute;left:0;top:0;width:100%;height:100%;pointer-events:none;">';
        for (var j = CF.display.length - 1; j >= 0; j--) {
            var dj = CF.display[j];
            var fj = squareXY(dj.mv.slice(0, 2), black);
            var tj = squareXY(dj.mv.slice(2, 4), black);
            var ac = (j === 0 || dj.main) ? arrowColMain : VAR_PAL[j % VAR_PAL.length];
            var x1 = fj.x * 100 + 50, y1 = fj.y * 100 + 50;
            var x2 = tj.x * 100 + 50, y2 = tj.y * 100 + 50;
            var dx = x2 - x1, dy = y2 - y1, dist = Math.hypot(dx, dy);
            if (dist < 2) continue;
            var ang = Math.atan2(dy, dx);
            var lw = dj.main ? 14 : 9;
            var hl = dj.main ? 36 : 26;
            var sx1 = x1 + Math.cos(ang) * 12, sy1 = y1 + Math.sin(ang) * 12;
            var sx2 = x2 - Math.cos(ang) * (hl * 0.65), sy2 = y2 - Math.sin(ang) * (hl * 0.65);
            var p1x = x2 - hl * Math.cos(ang - Math.PI / 6), p1y = y2 - hl * Math.sin(ang - Math.PI / 6);
            var p2x = x2 - hl * Math.cos(ang + Math.PI / 6), p2y = y2 - hl * Math.sin(ang + Math.PI / 6);
            var op = dj.main ? '0.90' : '0.72';
            html += '<line x1="' + sx1 + '" y1="' + sy1 + '" x2="' + sx2 + '" y2="' + sy2 + '" stroke="rgba(0,0,0,0.42)" stroke-width="' + (lw + 4) + '" stroke-linecap="round"/>';
            html += '<line x1="' + sx1 + '" y1="' + sy1 + '" x2="' + sx2 + '" y2="' + sy2 + '" stroke="' + ac + '" stroke-opacity="' + op + '" stroke-width="' + lw + '" stroke-linecap="round"/>';
            html += '<polygon points="' + x2 + ',' + y2 + ' ' + p1x + ',' + p1y + ' ' + p2x + ',' + p2y + '" fill="' + ac + '" fill-opacity="' + op + '" stroke="rgba(0,0,0,0.42)" stroke-width="2" stroke-linejoin="round"/>';
        }
        html += '</svg>';

        if (CF.config.accuracyOn) {
            for (var k = 0; k < CF.display.length; k++) {
                var dk = CF.display[k];
                if (dk.acc == null) continue;
                var tk = squareXY(dk.mv.slice(2, 4), black);
                var bc = (k === 0 || dk.main) ? arrowColMain : VAR_PAL[k % VAR_PAL.length];
                var txt = CF.display.length > 1 ? ('#' + (k + 1) + ' ' + dk.acc + '%') : (dk.acc + '%');
                html += '<div style="position:absolute;left:' + (tk.x * 12.5 + 1) + '%;top:' + (tk.y * 12.5 + 0.5) +
                    '%;padding:1px 4px;border-radius:999px;background:rgba(0,0,0,0.78);color:#fff;font:700 10px/1.2 system-ui,sans-serif;border:1px solid ' + bc + ';white-space:nowrap;">' + txt + '</div>';
            }
        }

        normalWrap.innerHTML = html;
        if (normalWrap.parentNode !== board) board.appendChild(normalWrap);
    }

    function syncBoardDom() {
        if (CF.fullOff) { hideAllDom(); return; }
        if (CF.stealth) syncStealthDom();
        else syncNormalDom();
    }

    function clearHint() {
        CF.marker = false;
        CF.display = [];
        hideAllDom();
    }

    function drawHint() {
        CF.marker = false;
        if (!CF.hint || !CF.enabled) { hideAllDom(); return; }
        var board = getBoardEl();
        if (!board) { hideAllDom(); return; }
        var g = boardGeom(board);
        CF.markerRect = g.left + '|' + g.top + '|' + g.w + '|' + g.h + '|' + g.s
                + '|' + g.black;
        CF.marker = true;
        syncBoardDom();
    }

    // Pulled by the host on a timer. No DOM node, no console channel, no bridge
    // object visible to the page.
    function isLightSq(sq) {
        var f = FILES.indexOf(sq.charAt(0));
        var r = parseInt(sq.charAt(1), 10) - 1;
        return ((f + r) & 1) === 1;
    }

    CF.getHintState = function () {
        if (CF.proctor || CF.fullOff) return null;
        if (!CF.enabled || !CF.hint || !CF.marker || !CF.display.length) return null;
        var board = getBoardEl();
        if (!board) return null;
        var g = boardGeom(board);
        var arrows = [];
        for (var i = 0; i < CF.display.length; i++) {
            var d = CF.display[i];
            var fromSq = d.mv.slice(0, 2);
            var toSq = d.mv.slice(2, 4);
            arrows.push({
                from: squareRect(fromSq, g),
                to: squareRect(toSq, g),
                fromLight: isLightSq(fromSq),
                toLight: isLightSq(toSq),
                mv: d.mv.slice(0, 4),
                label: (CF.config.accuracyOn && d.acc != null) ? String(d.acc) + '%' : '',
                main: !!d.main
            });
        }
        var vv = window.visualViewport;
        var de = document.documentElement || document.body;
        var gst = CF.getGuiState();
        return {
            mode: CF.config.style,
            multi: CF.config.multi,
            auto: gst.auto,
            delaySec: gst.delaySec,
            kind: gst.kind,
            arrows: arrows,
            view: {
                w: vv ? vv.width : (de.clientWidth || window.innerWidth || 1),
                h: vv ? vv.height : (de.clientHeight || window.innerHeight || 1),
                ox: vv ? vv.offsetLeft : 0,
                oy: vv ? vv.offsetTop : 0
            }
        };
    };

    function pretty(mv) {
        return mv.slice(0, 2).toUpperCase() + ' → ' + mv.slice(2, 4).toUpperCase();
    }

    // ---------- loop ----------

    function scan() {
        // A lobby preview uses a normal board element. During chess.com auto
        // queue it must not be analysed or played as if it were a live game.
        var blockedQueueBoard = SITE === 'chesscom' && CF.config.autoQueue &&
            (!chessQueueGame() || chessQueueFinished());
        var gamePath = SITE === 'chesscom' && chessQueueGame() ? location.pathname : '';
        if (SITE === 'chesscom' && CF.config.autoQueue && CF.queueGamePath !== gamePath) {
            CF.queueGamePath = gamePath;
            CF.board = null; CF.stableBoard = null; CF.teamLocked = false;
            CF.pendingFen = ''; CF.analyzedFen = ''; CF.busy = false;
            CF.hint = null; clearHint(); cancelAuto();
        }
        var board = blockedQueueBoard ? null : getBoardEl();
        if (!board) {
            if (CF.board) {
                CF.board = null;
                CF.stableBoard = null;
                clearHint();
                CF.hint = null;
                status('Нет игры');
            }
            return;
        }
        // Proctor / prize tournament pages: no hints, no toast, no auto.
        if (CF.config.proctorGuard && isProctorPage()) {
            if (!CF.proctor) {
                CF.proctor = true;
                CF.hint = null;
                clearHint();
                cancelAuto();
                status('Турнир: assist off');
            }
            return;
        }
        if (CF.proctor) {
            CF.proctor = false;
            status('Assist on');
        }

        // A fresh board (no tracked position yet) starts a new game: drop an
        // automatically locked team, but keep an explicit manual override.
        if (!CF.board) {
            CF.candidates = [];
            CF.display = [];
            CF.chosen = null;
            CF.pendingFen = '';
            CF.analyzedFen = '';
            CF.busy = false;
            CF.reanalyze = false;
            CF.moveCount = 0;
            CF.lastEval = 0;
            CF.lastMate = false;
            CF.bestDelayMs = 1800;
            CF.complexity = 0.5;
            CF.moveKind = '';
            CF.iprSum = 0;
            CF.iprN = 0;
            CF.iprRating = 0;
            CF.topStreak = 0;
            // Per-game form: every human has a good day and a bad day, and a
            // constant strength is the pattern fair-play checks look for.
            CF.formBase = 88 + Math.random() * 5;
            CF.oppElo = 0;
            CF.oppEloBest = 0;
            CF.eloBest = 0;
            CF.oppEloTurn = -1;
            CF.oppEloMissTurn = -1;
            CF.awayMs = 0;
            CF.awayCount = 0;
            cancelAuto();
            planBlunders();
            if (!CF.manualTeam) CF.teamLocked = false;
        }

        var dom = CF.teamLocked ? null : detectTeamFromDom(board);
        // chess.com bot games always put us on white. On lichess the AI game
        // color comes from the round payload, so never force it there.
        if (!CF.manualTeam && isBotGame(board) && SITE === 'chesscom') {
            CF.myColor = 'w';
            CF.teamLocked = true;
            dom = null;
        }
        var bottomTeam = isBlackBottom(board) ? 'b' : 'w';
        var team = dom && dom.score >= 4 ? dom.color : bottomTeam;
        if (!CF.teamLocked && CF.myColor !== team) {
            CF.myColor = team;
            CF.oppElo = 0;
            CF.oppEloTurn = -1;
            CF.oppEloMissTurn = -1;
            reportTeam();
            logLine('Я: ' + (team === 'w' ? 'БЕЛЫЕ' : 'ЧЁРНЫЕ'));
        }
        // Strong DOM/avatar evidence is stable — lock it so a later animation
        // or flipped view cannot silently swap the side we play.
        if (!CF.teamLocked && dom && dom.score >= 8) CF.teamLocked = true;

        var nb = readBoard(board);
        if (!nb) return;

        if (!CF.board) {
            CF.board = nb;
            CF.castling = isStart(nb) ? 'KQkq' : guessCastling(nb);
            CF.ep = '-';
            // Corrected on the first detected move; start position is white to move.
            CF.side = 'w';
            // lichess payload carries the live FEN: exact side, castling rights
            // and ep square for a page opened mid-game.
            if (SITE === 'lichess') {
                var rd0 = roundData();
                var sf = rd0 && rd0.game && rd0.game.fen ? String(rd0.game.fen).split(' ') : null;
                if (sf && sf.length >= 4) {
                    CF.side = sf[1] === 'b' ? 'b' : 'w';
                    if (sf[2] && /^[KQkq]+$/.test(sf[2])) CF.castling = sf[2];
                    if (sf[3]) CF.ep = sf[3];
                }
            }
            status('Игра найдена');
            if (CF.side === CF.myColor) {
                CF.autoFen = currentFen();
                CF.autoSetAt = Date.now();
                CF.autoDue = CF.autoSetAt + (CF.bestDelayMs || 1800);
            }
            maybeAnalyze();
            return;
        }
        if (sameBoard(nb, CF.board)) {
            if (CF.marker) {
                var g = boardGeom(board);
                var key = g.left + '|' + g.top + '|' + g.w + '|' + g.h + '|' + g.s
                        + '|' + g.black;
                if (key !== CF.markerRect) drawHint();
            }
            // Keep auto alive even when the board itself did not move: engine
            // may have attached late, the timer may have been dropped, or a
            // drag may have failed without changing the position.
            CF.stableBoard = null;
            autoWatchdog();
            return;
        }

        // chess.com animates a move over several frames: for a moment the piece
        // has left its origin square but has not arrived yet. Applying that
        // frame would store a board with a missing piece, so the side-to-move
        // would flip from a half-moved position, the engine would be asked for
        // a move out of a position that does not exist, and both the hint and
        // the auto move would die for the rest of the game. Only a board that
        // reads the same twice in a row is real.
        if (!CF.stableBoard || !sameBoard(nb, CF.stableBoard)) {
            CF.stableBoard = nb;
            autoWatchdog();
            return;
        }
        CF.stableBoard = null;

        // Recompute side-to-move from the actual color that played — never from
        // a running toggle or chess.com's DOM classes, both of which drift.
        var mover = moverColor(CF.board, nb);
        var mv = diffMove(CF.board, nb);
        if (mover) CF.side = (mover === 'w') ? 'b' : 'w';
        if (mv) {
            applyMove(mv, CF.board, nb);
            if (mover === CF.myColor) CF.moveCount++;
            if (mover) CF.side = (mover === 'w') ? 'b' : 'w';
        } else {
            CF.castling = isStart(nb) ? 'KQkq' : guessCastling(nb);
            CF.ep = '-';
        }
        CF.board = nb;
        CF.busy = false;
        CF.pendingFen = '';
        CF.analyzedFen = '';
        CF.candidates = [];
        CF.display = [];
        CF.chosen = null;
        clearHint();
        CF.hint = null;
        CF.stealthTouched = false;
        cancelAuto();
        CF.bestDelayMs = 1800;
        CF.complexity = 0.5;
        if (CF.side === CF.myColor) {
            CF.autoFen = currentFen();
            CF.autoSetAt = Date.now();
            CF.autoDue = CF.autoSetAt + CF.bestDelayMs;
        }
        maybeAnalyze();
    }

    // Exposed for the DEV console dump.
    CF.detectTeam = detectTeamFromDom;

    // ---------- recorded steps ----------
    // The loop replays whatever the recorder wrote into localStorage:
    // step 0 is the opening pair of presses, step 1 the "play on" press
    // after a round. Only the reading side lives here.
    var REC_KEY = 'caRec';
    function recLoad() {
        try {
            var raw = localStorage.getItem(REC_KEY);
            if (raw) {
                var o = JSON.parse(raw);
                if (o && o.steps instanceof Array) {
                    return {
                        steps: o.steps,
                        step: o.step | 0,
                        cnt: Math.max(0, Math.min(2, o.cnt | 0)),
                        last: typeof o.last === 'string' ? o.last : ''
                    };
                }
            }
        } catch (e) {}
        return { steps: [], step: 0, cnt: 0, last: '' };
    }
    CF.rec = recLoad();

    // ---------- auto game queue (lichess) ----------
    // One checkbox spins the whole loop: open the lobby, click the clock
    // cell in the quick pairing grid, wait in the pool for a pairing, play
    // the game out, then start the next one. Every step is a click on the
    // site's own DOM (selectors below), never a socket call, so it behaves
    // exactly like a hand pressing the buttons.
    var QUEUE_TCS = [
        // All four exist in lila's PoolList; the key is the cell's clock text.
        { key: '1+0' },
        { key: '3+0' },
        { key: '10+0' },
        { key: '15+10' }
    ];
    CF.queueStep = '';
    CF.queueAt = 0;
    CF.queueSince = 0;
    CF.queueTries = 0;
    CF.queueTabTries = 0;
    // Replay state for a recorded pair of steps.
    CF.qSt = '';
    CF.qSub = 0;
    CF.qSince = 0;
    CF.qRet = 0;

    function clickEl(el) {
        if (!el) return false;
        var r = el.getBoundingClientRect ? el.getBoundingClientRect() : null;
        var x = r ? r.left + r.width / 2 : 0;
        var y = r ? r.top + r.height / 2 : 0;
        // firePtr marks its input synthetic; the recorder skips it.
        firePtr(window, el, 'click', x, y, 0, 1);
        return true;
    }
    // Exposed so the queue can be driven and inspected from the console.
    CF.queueClick = clickEl;

    function queueTc() {
        var i = CF.config.queueTc | 0;
        return QUEUE_TCS[i] || QUEUE_TCS[0];
    }

    // Press one recorded selector. A pool cell we already sit in would
    // toggle us out of the queue, so that one is skipped, not pressed.
    function queuePress(sel) {
        var el = null;
        try { el = document.querySelector(sel); } catch (e) {}
        if (!el) {
            status('Авто-партии: кнопка не найдена');
            return false;
        }
        var cls = el.className ? String(el.className) : '';
        if (cls.indexOf('lpool') >= 0 && cls.indexOf('active') >= 0) return true;
        clickEl(el);
        return true;
    }

    // Replay of Jack's recording: step 0 (the opening presses) on the
    // lobby, step 1 (the "play on" press) once the round is played out,
    // then around again. Everything else is waiting.
    function queueReplay(s0, s1, now, onGame, finished, d) {
        // Live round: hands off, the mover is playing it.
        if (onGame && !finished) {
            CF.qSt = 'play';
            CF.qSub = 0;
            CF.queueAt = now + 2000;
            return;
        }
        // Round played out: the recorded continuation, then home.
        if (finished) {
            if (CF.qSt !== 'act1') {
                CF.qSt = 'act1';
                CF.qSub = 0;
                CF.qSince = now;
                CF.qRet = 0;
                status('Авто-партии: новая партия');
                CF.queueAt = now + 1500 + Math.random() * 2500;
                return;
            }
            if (s1 && CF.qSub < s1.length) {
                queuePress(s1[CF.qSub]);
                CF.qSub++;
                status('Авто-партии: продолжаем ' + CF.qSub + '/' + s1.length);
                CF.queueAt = now + 700 + Math.random() * 900;
                return;
            }
            // Everything pressed: wait for the page to leave this round.
            // Stuck too long means a click did not land — press again.
            if (now - CF.qSince > 90000) {
                if (CF.qRet < 3 && s1) {
                    CF.qRet++;
                    CF.qSub = 0;
                    CF.queueAt = now;
                    return;
                }
                CF.qSince = now;
                CF.qRet = 0;
            }
            CF.queueAt = now + 2000;
            return;
        }
        // Somewhere else entirely: back to the lobby.
        if (location.pathname !== '/') {
            status('Авто-партии: лобби');
            try { location.href = '/'; } catch (e) {}
            CF.queueAt = now + 4000;
            return;
        }
        // Lobby: the recorded opening presses, once per visit.
        if (CF.qSt !== 'act0') {
            CF.qSt = 'act0';
            CF.qSub = 0;
            CF.qSince = now;
            CF.qRet = 0;
            status('Авто-партии: лобби');
            CF.queueAt = now + 500 + Math.random() * 600;
            return;
        }
        if (CF.qSub < s0.length) {
            queuePress(s0[CF.qSub]);
            CF.qSub++;
            status('Авто-партии: лобби ' + CF.qSub + '/' + s0.length);
            CF.queueAt = now + 700 + Math.random() * 900;
            return;
        }
        // Pressed everything: wait for the pairing. Sitting outside a pool
        // for too long means a press did not land — run the opening again.
        var inPool = !!d.querySelector('div.lpool.active');
        if (!inPool && now - CF.qSince > 120000) {
            CF.qSt = 'act0';
            CF.qSub = 0;
            CF.qSince = now;
            CF.queueAt = now;
            return;
        }
        CF.queueAt = now + 2000;
    }

    // The queue only ever works on a clean homepage: that is where the
    // quick pairing grid lives.
    function queueHome() {
        if (location.pathname === '/' && !location.search && !location.hash) return false;
        var now = Date.now();
        CF.queueStep = 'home';
        CF.queueSince = now;
        CF.queueAt = now + 5000;
        status('Авто-партии: лобби');
        try { location.href = '/'; } catch (e) {}
        return true;
    }

    // Chess.com queue: acts only on the online lobby and completed live games.
    // Do not guess another time control or repeatedly click a pending seek.
    function chessQueueVisible(el) {
        if (!el || el.disabled || el.getAttribute('aria-disabled') === 'true') return false;
        var r = el.getBoundingClientRect();
        var style = window.getComputedStyle(el);
        return r.width > 0 && r.height > 0 && style.display !== 'none' && style.visibility !== 'hidden';
    }
    function chessQueueFind(root, selector, matcher) {
        var items = root.querySelectorAll(selector);
        for (var i = 0; i < items.length; i++) {
            var el = items[i];
            if (chessQueueVisible(el) && (!matcher || matcher(el))) return el;
        }
        return null;
    }
    function chessQueueGame() {
        return /^\/(?:game\/(?:live\/)?|live\/game\/)\d+(?:\/|$)/i.test(location.pathname);
    }
    function chessQueueFinished() {
        return !!chessQueueFind(document,
            '.game-over-modal-content, .game-over-modal-component, .live-game-buttons-game-over, .player-game-over-component, [data-cy="game-over-modal"], [data-test-element="game-over-modal"]');
    }
    function chessQueueLabel(el) {
        return String(el.textContent || el.getAttribute('aria-label') || '').replace(/\s+/g, ' ').trim();
    }
    function chessQueueMatches(text, key) {
        text = String(text).replace(/\s/g, '').toLowerCase();
        var p = key.split('+'), n = p[0], inc = p[1];
        // The selected 10+0 is typically shown as "10 min (Rapid)".
        if (new RegExp('(?:^|[^0-9])' + n + '(?:\\+|\\|)' + inc + '(?:[^0-9]|$)').test(text)) return true;
        return inc === '0' && new RegExp('^' + n + '(?:min|мин|минута|минут|м)(?:[^0-9]|$)').test(text);
    }
    function chessQueueTick(now) {
        if (CF.config.proctorGuard && isProctorPage()) {
            status('Авто-партии: недоступно в турнире'); CF.queueAt = now + 5000; return;
        }
        if (chessQueueGame()) {
            if (!chessQueueFinished()) {
                CF.queueStep = 'play'; CF.queueAt = now + 1200; return;
            }
            cancelAuto();
            if (CF.queueStep !== 'end') {
                CF.queueStep = 'end'; CF.queueAt = now + 2500;
                status('Авто-партии: партия окончена'); return;
            }
            CF.queueGames = (CF.queueGames || 0) + 1;
            if (!CF.queueCap) CF.queueCap = 6 + Math.floor(Math.random() * 7);
            if (CF.queueGames >= CF.queueCap) {
                // Long break after a batch: a session that never pauses is the
                // loudest pattern there is.
                CF.queueGames = 0;
                CF.queueCap = 6 + Math.floor(Math.random() * 7);
                CF.queueAt = now + 180000 + Math.random() * 420000;
                status('Авто-партии: перерыв');
                location.href = 'https://www.chess.com/play/online'; return;
            }
            // A navigation after a confirmed result, never in an active game.
            // Random break between games: back-to-back instant re-queues are a
            // pattern no human shows.
            CF.queueAt = now + 20000 + Math.random() * 50000;
            status('Авто-партии: пауза');
            location.href = 'https://www.chess.com/play/online'; return;
        }
        var path = location.pathname;
        if (path === '/' || /^\/play\/?$/.test(path)) {
            CF.queueStep = 'home'; CF.queueAt = now + 8000;
            status('Авто-партии: открываем лобби');
            location.href = 'https://www.chess.com/play/online'; return;
        }
        if (!/^\/play\/online\/?$/.test(path)) {
            // First start counts too: from any non-game page go straight to the
            // pairing lobby instead of waiting for the user to open it.
            CF.queueStep = 'home';
            CF.queueAt = now + 8000;
            status('Авто-партии: открываем лобби');
            location.href = 'https://www.chess.com/play/online'; return;
        }
        var seeking = chessQueueFind(document, '.seek-panel-indicator-seek:not(.seek-panel-indicator-hidden), .seek-panel-indicator-cancel');
        if (seeking) {
            CF.queueStep = 'seeking'; CF.queueAt = now + 2000;
            status('Авто-партии: ждём соперника'); return;
        }
        // Never double-submit while a slow server is processing a seek.
        if (CF.queueStep === 'submitted' && now - CF.queueSince < 30000) {
            CF.queueAt = now + 1500; return;
        }
        if (CF.queueStep === 'seeking') {
            CF.queueStep = ''; CF.queueAt = now + 5000;
            status('Авто-партии: поиск прерван, повтор'); return;
        }
        var root = chessQueueFind(document, '.new-game-component');
        var chooser = root && chessQueueFind(root, '.time-selector-next-component > button, .time-selector-next-component button');
        var start = root && chessQueueFind(root, '.new-game-primary button', function (el) {
            return /^(start game|начать партию|начать игру|играть)$/i.test(chessQueueLabel(el));
        });
        if (!root || !chooser || !start) {
            status('Авто-партии: элементы лобби не найдены'); CF.queueAt = now + 5000; return;
        }
        var key = queueTc().key;
        if (!chessQueueMatches(chessQueueLabel(chooser), key)) {
            var options = root.querySelectorAll('.time-selector-next-component button, .time-selector-next-component [role="button"]');
            var option = null;
            for (var i = 0; i < options.length; i++) {
                if (options[i] !== chooser && chessQueueVisible(options[i]) && chessQueueMatches(chessQueueLabel(options[i]), key)) {
                    option = options[i]; break;
                }
            }
            if (option) {
                clickEl(option); CF.queueStep = 'selected'; CF.queueAt = now + 1200;
                status('Авто-партии: выбран ' + key); return;
            }
            if (CF.queueStep !== 'choose') {
                clickEl(chooser); CF.queueStep = 'choose'; CF.queueSince = now;
                CF.queueAt = now + 1500; return;
            }
            // Don't silently play a different clock; allow the UI to load.
            if (now - CF.queueSince > 12000) CF.queueStep = '';
            status('Авто-партии: таймконтроль ' + key + ' не найден');
            CF.queueAt = now + 2000; return;
        }
        clickEl(start); CF.queueStep = 'submitted'; CF.queueSince = now;
        CF.queueAt = now + 1500; status('Авто-партии: поиск соперника');
    }

    function queueTick() {
        if (!CF.enabled || CF.proctor || !CF.config.autoQueue) {
            if (CF.queueStep) {
                CF.queueStep = '';
                CF.queueAt = 0;
            }
            CF.qSt = '';
            CF.qSub = 0;
            CF.qSince = 0;
            CF.qRet = 0;
            return;
        }
        var now = Date.now();
        if (CF.queueAt && now < CF.queueAt) return;
        if (SITE === 'chesscom') { chessQueueTick(now); return; }

        var d = document;
        var onGame = /\/game\//.test(location.pathname);
        var finished = onGame && !!d.querySelector('.follow-up');

        // A recording beats the built-in pattern: replay it instead.
        var steps = (CF.rec && CF.rec.steps) || [];
        var s0 = steps[0] && steps[0].length ? steps[0] : null;
        var s1 = steps[1] && steps[1].length ? steps[1] : null;
        if (s0) {
            queueReplay(s0, s1, now, onGame, finished, d);
            return;
        }

        // Live game: hands off, the mover is playing it.
        if (onGame && !finished) {
            if (CF.queueStep !== 'play') {
                CF.queueStep = 'play';
                CF.queueTries = 0;
            }
            CF.queueAt = now + 2000;
            return;
        }

        // Game over: breathe for a moment, then back to the lobby.
        if (finished) {
            if (CF.queueStep !== 'end') {
                CF.queueStep = 'end';
                CF.queueAt = now + 1500 + Math.random() * 2500;
                status('Авто-партии: новая партия');
                return;
            }
            queueHome();
            return;
        }

        // A board in play is a game even when the URL says otherwise.
        if (CF.board && inGame(CF.board)) {
            CF.queueAt = now + 1500;
            return;
        }

        if (queueHome()) return;

        var cells = d.querySelectorAll('div.lpool[data-id]');
        if (!cells.length) {
            // The quick pairing tab is not the one on screen. It is the
            // first tab of the strip; the rest is lobby/correspondence.
            if (CF.queueStep !== 'tab') {
                CF.queueStep = 'tab';
                CF.queueSince = now;
                CF.queueAt = now + 500 + Math.random() * 500;
                return;
            }
            if (now - CF.queueSince < 500) { CF.queueAt = now + 300; return; }
            var tabs = d.querySelectorAll('div.tabs-horiz button[role="tab"]');
            if (!tabs.length) { CF.queueAt = now + 800; return; }
            clickEl(tabs[0]);
            CF.queueTabTries = (CF.queueTabTries | 0) + 1;
            if (CF.queueTabTries >= 6) {
                // No quick pairing grid anywhere — bots have no pools tab.
                CF.queueTabTries = 0;
                CF.queueStep = '';
                CF.queueAt = now + 60000;
                status('Авто-партии: пулы не найдены');
                return;
            }
            CF.queueStep = '';
            CF.queueAt = now + 900 + Math.random() * 700;
            return;
        }
        CF.queueTabTries = 0;

        // The cell for the chosen clock, first cell as the fallback.
        var tc = queueTc(), cell = null, i, clock;
        for (i = 0; i < cells.length; i++) {
            clock = cells[i].querySelector('.clock');
            if (clock && String(clock.textContent || '').replace(/\s+/g, '') === tc.key) {
                cell = cells[i];
                break;
            }
        }
        if (!cell) {
            status('Авто-партии: выбранный таймконтроль не найден');
            CF.queueAt = now + 5000; return;
        }

        // In the pool: the site keeps us in the waiting room until a
        // pairing comes — there is nothing to press there.
        if (cell.className.indexOf('active') >= 0) {
            if (CF.queueStep !== 'wait') {
                CF.queueStep = 'wait';
                CF.queueSince = now;
                CF.queueTries = 0;
                status('Авто-партии: ждём соперника');
            }
            // Dropped out of the pool without a game: join it again.
            if (now - CF.queueSince > 180000) {
                CF.queueStep = '';
                CF.queueAt = 0;
                return;
            }
            CF.queueAt = now + 2000;
            return;
        }

        if (CF.queueStep === 'poolWait') {
            // Clicked, but the site has not marked the cell active yet.
            if (now - CF.queueSince < 6000) { CF.queueAt = now + 700; return; }
            CF.queueTries++;
            if (CF.queueTries >= 4) {
                CF.queueTries = 0;
                CF.queueStep = '';
                CF.queueAt = now + 30000;
                status('Авто-партии: пул не принялся');
                return;
            }
            CF.queueStep = '';
            CF.queueAt = 0;
            return;
        }
        if (CF.queueStep !== 'pool') {
            CF.queueStep = 'pool';
            CF.queueSince = now;
            CF.queueAt = now + 400 + Math.random() * 500;
            return;
        }
        if (now - CF.queueSince < 400) { CF.queueAt = now + 300; return; }
        clickEl(cell);
        CF.queueStep = 'poolWait';
        CF.queueSince = now;
        CF.queueAt = now + 1500 + Math.random() * 700;
    }

    // Deliberately no document-wide MutationObserver: chess.com mutates styles and
    // classes constantly. A plain poll keeps the renderer responsive on weak phones.
    // Bullet polls faster: the 400 ms tick alone used to eat a third of the move.
    var scanTimer = 0;
    function scanLoop() {
        scan();
        queueTick();
        var fast = CF.config.auto && bulletOn();
        scanTimer = setTimeout(scanLoop, fast ? 120 : 220);
    }
    scanLoop();
})();
