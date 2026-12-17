// ================================================================
//  REVERSI — PewPlay
//  Original PewPlay game, revised: 8x8 board, discs flip when they
//  are trapped in a line, positional weights + mobility computer
//  (Easy/Medium/Hard, search depths 1/3/5 as in the original).
//  vs Computer (Black or White), 2 players on one device, and
//  Online with the common lobby. Turn-based with no move clock, so
//  no pewplay-net.js, no latency rule 4a and no lag-test: the host
//  arbitrates every move and broadcasts the authoritative board.
//  Zero-bar HUD: mode top-left, big Black/White scoreboard
//  top-centre, red fullscreen + pause/sound top-right (also in the
//  menu), mini ping bottom-left online only (room.netStats).
//  Old save keys kept: reversi:mode (0 computer, 1 two players),
//  reversi:level, reversi:stats-<level> ({w,l,d} vs Computer),
//  reversi:muted (JSON).
// ================================================================
(function () {
  'use strict';
  var GAME_ID = 'reversi';
  var LEVELS = ['Easy', 'Medium', 'Hard'];
  function clamp(v, a, b) { return v < a ? a : v > b ? b : v; }
  function store(k, v) {
    try {
      if (v === undefined) {
        var raw = localStorage.getItem(GAME_ID + ':' + k);
        return raw === null ? null : JSON.parse(raw);
      }
      if (v === null) localStorage.removeItem(GAME_ID + ':' + k);
      else localStorage.setItem(GAME_ID + ':' + k, JSON.stringify(v));
    } catch (e) { return null; }
  }
  var reduced = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  /* ---------- sound (WebAudio, from code) ---------- */
  var muted = store('muted') === true;
  var AC = null;
  function audio() {
    if (!AC) { try { AC = new (window.AudioContext || window.webkitAudioContext)(); } catch (e) { AC = null; } }
    if (AC && AC.state === 'suspended') AC.resume();
    return AC;
  }
  function tone(freq, dur, type, vol, delay) {
    if (muted) return;
    var ac = audio(); if (!ac) return;
    var o = ac.createOscillator(), g = ac.createGain(), t = ac.currentTime + (delay || 0);
    o.type = type || 'sine'; o.frequency.setValueAtTime(freq, t);
    g.gain.setValueAtTime(vol || 0.06, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g); g.connect(ac.destination); o.start(t); o.stop(t + dur + 0.02);
  }
  function sClick() { tone(660, 0.07, 'triangle', 0.04); }
  function sPlace(black, flips) {
    tone(black ? 600 : 480, 0.06, 'triangle', 0.1);
    for (var i = 0; i < Math.min(flips, 8); i++) tone(800 + i * 40, 0.04, 'sine', 0.045, 0.05 + i * 0.04);
  }
  function sPass() { tone(300, 0.15, 'sine', 0.07); }
  function sBad() { tone(170, 0.08, 'square', 0.05); }
  function sWin() { [392, 523, 659, 784].forEach(function (f, i) { setTimeout(function () { tone(f, 0.2, 'triangle', 0.07); }, i * 110); }); }
  function sLose() { tone(330, 0.28, 'triangle', 0.06); }

  /* ENGINE START — pure rules + computer, no DOM (also used by tests).
     Board is a flat array of 64: 0 empty, 1 Black, 2 White.
     Weights, evaluation, depths and Easy behaviour are the original's. */
  var DEPTH = [1, 3, 5];
  var DIRS = [[-1, -1], [-1, 0], [-1, 1], [0, -1], [0, 1], [1, -1], [1, 0], [1, 1]];
  var W8 = [
    120, -20, 20, 5, 5, 20, -20, 120,
    -20, -40, -5, -5, -5, -5, -40, -20,
    20, -5, 15, 3, 3, 15, -5, 20,
    5, -5, 3, 3, 3, 3, -5, 5,
    5, -5, 3, 3, 3, 3, -5, 5,
    20, -5, 15, 3, 3, 15, -5, 20,
    -20, -40, -5, -5, -5, -5, -40, -20,
    120, -20, 20, 5, 5, 20, -20, 120
  ];
  function newBoard() {
    var b = new Array(64).fill(0);
    b[27] = b[36] = 2; b[28] = b[35] = 1;
    return b;
  }
  function flipsFor(b, i, p) {
    if (b[i]) return [];
    var r = (i / 8) | 0, c = i % 8, out = [];
    for (var d = 0; d < 8; d++) {
      var dr = DIRS[d][0], dc = DIRS[d][1], line = [];
      var rr = r + dr, cc = c + dc;
      while (rr >= 0 && rr < 8 && cc >= 0 && cc < 8 && b[rr * 8 + cc] === 3 - p) {
        line.push(rr * 8 + cc); rr += dr; cc += dc;
      }
      if (line.length && rr >= 0 && rr < 8 && cc >= 0 && cc < 8 && b[rr * 8 + cc] === p) {
        out = out.concat(line);
      }
    }
    return out;
  }
  function movesFor(b, p) {
    var m = [];
    for (var i = 0; i < 64; i++) {
      var f = flipsFor(b, i, p);
      if (f.length) m.push({ i: i, f: f });
    }
    return m;
  }
  function countDiscs(b, p) {
    var n = 0;
    for (var i = 0; i < 64; i++) if (b[i] === p) n++;
    return n;
  }
  function applyTo(b, m, p) {
    var nb = b.slice();
    nb[m.i] = p;
    for (var k = 0; k < m.f.length; k++) nb[m.f[k]] = p;
    return nb;
  }
  function hasFlip(b, i, p) {
    var r = (i / 8) | 0, c = i % 8;
    for (var d = 0; d < 8; d++) {
      var dr = DIRS[d][0], dc = DIRS[d][1], n = 0;
      var rr = r + dr, cc = c + dc;
      while (rr >= 0 && rr < 8 && cc >= 0 && cc < 8 && b[rr * 8 + cc] === 3 - p) {
        n++; rr += dr; cc += dc;
      }
      if (n && rr >= 0 && rr < 8 && cc >= 0 && cc < 8 && b[rr * 8 + cc] === p) return true;
    }
    return false;
  }
  function countMoves(b, p) {
    var n = 0;
    for (var i = 0; i < 64; i++) if (!b[i] && hasFlip(b, i, p)) n++;
    return n;
  }
  function evaluate(b, p) {
    // same value as the original; mobility counted without building flip lists
    var s = 0, empties = 0, mine = 0, theirs = 0;
    for (var i = 0; i < 64; i++) {
      if (b[i] === p) { s += W8[i]; mine++; }
      else if (b[i]) { s -= W8[i]; theirs++; }
      else empties++;
    }
    s += (countMoves(b, p) - countMoves(b, 3 - p)) * 6;
    if (empties < 12) s += (mine - theirs) * 8;
    return s;
  }
  function minimax(b, depth, alpha, beta, me, who) {
    var moves = movesFor(b, who);
    if (depth === 0) return evaluate(b, me);
    if (!moves.length) {
      if (!movesFor(b, 3 - who).length) return (countDiscs(b, me) - countDiscs(b, 3 - me)) * 1000;
      return minimax(b, depth - 1, alpha, beta, me, 3 - who);
    }
    // order by static weight only to prune harder; values are unchanged
    moves.sort(function (a, c) { return W8[c.i] - W8[a.i]; });
    var best = who === me ? -Infinity : Infinity;
    for (var k = 0; k < moves.length; k++) {
      var v = minimax(applyTo(b, moves[k], who), depth - 1, alpha, beta, me, 3 - who);
      if (who === me) { best = Math.max(best, v); alpha = Math.max(alpha, v); }
      else { best = Math.min(best, v); beta = Math.min(beta, v); }
      if (beta <= alpha) break;
    }
    return best;
  }
  function cpuChoose(b, p, level, rand) {
    rand = rand || Math.random;
    var moves = movesFor(b, p);
    if (!moves.length) return null;
    if (level === 0) {
      // original Easy: half the time a random move, else the most flips
      var shuffled = moves.slice();
      for (var i = shuffled.length - 1; i > 0; i--) {
        var j = (rand() * (i + 1)) | 0, t = shuffled[i]; shuffled[i] = shuffled[j]; shuffled[j] = t;
      }
      if (rand() < 0.5) return shuffled[0];
      return shuffled.sort(function (a, c) { return c.f.length - a.f.length; })[0];
    }
    var best = moves[0], bv = -Infinity;
    for (var k = 0; k < moves.length; k++) {
      var v = minimax(applyTo(b, moves[k], p), DEPTH[level] - 1, -Infinity, Infinity, p, 3 - p);
      if (v > bv) { bv = v; best = moves[k]; }
    }
    return best;
  }
  /* ENGINE END */

  function $(id) { return document.getElementById(id); }
  var startEl = $('start'), stageEl = $('stage'), boardEl = $('board');
  var resultEl = $('result'), recordEl = $('record'), overlayEl = $('overlay');
  var hudTurn = $('hud-turn'), hudScore = $('hud-score');
  var hudModeEl = $('hud-mode'), hudModeName = $('hud-mode-name'), hudModeSub = $('hud-mode-sub');
  var scoreboardEl = $('scoreboard'), sbBlack = $('sb-black'), sbWhite = $('sb-white');
  var pingEl = $('ping'), pingMs = $('ping-ms'), btnFs = $('btn-fullscreen');
  var pingRtt = 0, pingTimer = 0;
  var undoBtn = $('btn-undo'), hintBtn = $('btn-hint'), resignBtn = $('btn-resign');
  var continueBtn = $('btn-continue');

  var level = clamp(store('level') === null ? 1 : store('level'), 0, 2);
  var colorChoice = store('color') === 2 ? 2 : 1; // original: human is Black

  var mode = 'cpu';           // cpu | duo | online
  var playing = false, paused = false, panelOpen = false;
  var S = null;               // authoritative state (local modes + online host)
  var G = null;               // guest snapshot view
  var history = [];
  var humanColor = 1;         // vs Computer
  var mySlot = 0, blackSlot = 0; // online: slot 0 host, 1 guest; blackSlot plays black
  var room = null, stateSeq = 0, appliedSeq = 0, localLock = false;
  var againMe = false, againPeer = false;
  var timers = [], counted = false, hintAt = -1, resignArmed = false;
  var lastPeerSeen = 0, lastPeerBeat = 0, beatTimer = 0, waitingShown = false, hiddenSince = 0;
  var primaryFn = null, secondaryFn = null;
  var cells = [], animatedFor = -1;

  function after(sec, fn) { timers.push({ t: sec, fn: fn }); }
  function coord(i) { return 'abcdefgh'[i % 8] + (8 - ((i / 8) | 0)); }
  function colorName(c) { return c === 1 ? 'Black' : 'White'; }
  function mark(c) { return c === 1 ? '●' : '○'; }
  function myColor() {
    if (mode === 'cpu') return humanColor;
    if (mode === 'online') return mySlot === blackSlot ? 1 : 2;
    return 0;
  }
  function view() { return mode === 'online' && room && !room.isHost ? G : S; }
  function myTurn() {
    var v = view();
    if (!v || v.over || !playing) return false;
    if (mode === 'duo') return true;
    return v.turn === myColor();
  }
  function isCpuTurn() { return mode === 'cpu' && S && !S.over && S.turn !== humanColor; }

  function newState() {
    return {
      board: newBoard(), turn: 1, last: -1, flipped: [], passed: 0,
      over: false, winner: 0, resigned: 0, moves: 0
    };
  }

  /* ---------- core actions (authoritative side) ---------- */
  function applyMove(i) {
    if (!S || S.over) return false;
    var f = flipsFor(S.board, i, S.turn);
    if (!f.length) return false;
    history.push(JSON.parse(JSON.stringify(S)));
    var mover = S.turn;
    S.board = applyTo(S.board, { i: i, f: f }, mover);
    S.last = i; S.flipped = f; S.moves++;
    var next = 3 - mover;
    S.passed = 0;
    if (!movesFor(S.board, next).length) {
      if (!movesFor(S.board, mover).length) {
        S.turn = next;
        finishGame();
        return true;
      }
      S.passed = next;      // opponent has no move and passes
      S.turn = mover;
    } else {
      S.turn = next;
    }
    hintAt = -1; resignArmed = false;
    sPlace(mover === 1, f.length);
    if (S.passed) sPass();
    var text = colorName(mover) + ' ' + mark(mover) + ' plays ' + coord(i) +
      ', flips ' + f.length + '.';
    if (S.passed) text += ' ' + colorName(S.passed) + ' has no move and passes.';
    afterAction(text);
    return true;
  }
  function applyResign(c) {
    if (!S || S.over) return false;
    S.over = true; S.resigned = c; S.winner = 3 - c;
    hintAt = -1;
    saveContinue();
    if (mode === 'online') broadcast();
    render();
    resultEl.textContent = colorName(c) + ' resigns. ' + colorName(S.winner) + ' wins ' +
      countDiscs(S.board, 1) + '–' + countDiscs(S.board, 2) + '.';
    countResult();
    after(reduced ? 0.4 : 1.0, gameOverPanel);
    return true;
  }
  function finishGame() {
    S.over = true;
    var a = countDiscs(S.board, 1), b = countDiscs(S.board, 2);
    S.winner = a > b ? 1 : b > a ? 2 : 0;
    hintAt = -1; resignArmed = false;
    sPlace(S.last >= 0 && S.board[S.last] === 1, S.flipped.length);
    saveContinue();
    if (mode === 'online') broadcast();
    render();
    resultEl.textContent = S.winner
      ? colorName(S.winner) + ' wins ' + a + '–' + b + '.'
      : 'Draw ' + a + '–' + b + '.';
    countResult();
    after(reduced ? 0.4 : 1.2, gameOverPanel);
  }
  function countResult() {
    if (counted || mode !== 'cpu' || !S || !S.over) return;
    counted = true;
    var st = store('stats-' + level) || { w: 0, l: 0, d: 0 };
    if (S.winner === humanColor) { st.w++; sWin(); }
    else if (S.winner === 0) { st.d++; }
    else { st.l++; sLose(); }
    store('stats-' + level, st);
  }
  function afterAction(text) {
    saveContinue();
    if (mode === 'online') broadcast();
    render();
    resultEl.textContent = text;
    maybeCpu();
  }
  function maybeCpu() {
    if (!isCpuTurn()) return;
    resultEl.textContent = 'Computer is thinking…';
    after(reduced ? 0.3 : 0.65, function () {
      if (!isCpuTurn() || paused) return;
      var m = cpuChoose(S.board, S.turn, level, Math.random);
      if (m) applyMove(m.i);
    });
  }

  /* ---------- continue save (local modes only) ---------- */
  function saveContinue() {
    if (mode === 'online' || !S) return;
    if (S.over) { store('save', null); updateContinue(); return; }
    store('save', { mode: mode, level: level, humanColor: humanColor, S: S, history: history.slice(-80) });
  }
  function updateContinue() {
    var sv = store('save');
    var ok = sv && sv.S && !sv.S.over && (sv.mode === 'cpu' || sv.mode === 'duo');
    continueBtn.classList.toggle('hidden', !ok);
    if (ok) {
      continueBtn.textContent = 'Continue game · ● ' + countDiscs(sv.S.board, 1) +
        ' – ○ ' + countDiscs(sv.S.board, 2) + ' · move ' + (sv.S.moves + 1);
    }
  }

  /* ---------- rendering ---------- */
  function buildBoard() {
    if (cells.length === 64) return;
    cells = [];
    boardEl.innerHTML = '';
    var dots = [18, 22, 42, 46]; // guide dots at the 2-2 points, as in the original
    for (var i = 0; i < 64; i++) {
      var b = document.createElement('button');
      b.type = 'button'; b.className = 'sq empty'; b.dataset.i = i;
      if (dots.indexOf(i) >= 0) {
        var d = document.createElement('span'); d.className = 'dot'; b.appendChild(d);
      }
      var lm = document.createElement('span'); lm.className = 'legal-mark'; b.appendChild(lm);
      b.addEventListener('click', (function (idx, btn) {
        return function () { btn.blur(); humanMove(idx); };
      })(i, b));
      boardEl.appendChild(b);
      cells.push(b);
    }
  }
  function render() {
    var v = view();
    if (!v) return;
    buildBoard();
    var legal = {};
    if (!v.over) movesFor(v.board, v.turn).forEach(function (m) { legal[m.i] = m.f.length; });
    var mine = myTurn();
    boardEl.className = (v.turn === 1 ? 'turn-b' : 'turn-w') + (mine && !localLock ? ' show-legal' : '');
    var flipSet = {};
    (v.flipped || []).forEach(function (i, k) { flipSet[i] = k; });
    for (var i = 0; i < 64; i++) {
      var b = cells[i], c = v.board[i];
      var cls = 'sq ' + (c === 1 ? 'b' : c === 2 ? 'w' : 'empty');
      if (legal[i]) cls += ' legal';
      if (i === v.last) cls += ' last';
      var wasFlip = b.classList.contains('flip');
      b.className = cls + (wasFlip ? ' flip' : '');
      var disc = b.querySelector('.disc');
      if (c && !disc) {
        disc = document.createElement('span'); disc.className = 'disc'; b.appendChild(disc);
        if (i === v.last && !reduced) {
          b.classList.add('pop');
          (function (btn) { setTimeout(function () { btn.classList.remove('pop'); }, 300); })(b);
        }
      } else if (!c && disc) disc.remove();
      if (c && flipSet[i] !== undefined && !reduced && !wasFlip && v.moves !== animatedFor) {
        b.style.setProperty('--d', (flipSet[i] * 0.05) + 's');
        b.classList.add('flip');
        (function (btn) { setTimeout(function () { btn.classList.remove('flip'); }, 900); })(b);
      }
      var lm = b.querySelector('.legal-mark');
      if (lm) lm.textContent = legal[i] ? String(legal[i]) : '';
      var hm = b.querySelector('.hintmark');
      if (i === hintAt) {
        if (!hm) { hm = document.createElement('span'); hm.className = 'hintmark'; hm.textContent = '★'; b.appendChild(hm); }
      } else if (hm) hm.remove();
      b.setAttribute('aria-label', coord(i) + ', ' +
        (c ? colorName(c).toLowerCase() + ' disc' :
          legal[i] ? 'legal move, flips ' + legal[i] : 'empty') +
        (i === v.last ? ', last move' : ''));
    }
    animatedFor = v.moves;
    var a = countDiscs(v.board, 1), w = countDiscs(v.board, 2);
    hudTurn.textContent = v.over
      ? (v.winner ? colorName(v.winner) + ' ' + mark(v.winner) + ' wins' : 'Draw')
      : mode === 'duo'
        ? colorName(v.turn) + ' ' + mark(v.turn) + ' to play'
        : mine ? 'Your turn · ' + colorName(v.turn) + ' ' + mark(v.turn)
        : mode === 'cpu' ? 'Computer · ' + colorName(v.turn) + ' ' + mark(v.turn)
        : 'Rival · ' + colorName(v.turn) + ' ' + mark(v.turn);
    hudScore.textContent = '● ' + a + ' – ○ ' + w;
    sbBlack.textContent = a; sbWhite.textContent = w;
    hudModeName.textContent = mode === 'cpu' ? 'vs Computer · ' + LEVELS[level]
      : mode === 'duo' ? '2 players' : 'Online';
    hudModeSub.textContent = mode === 'duo' ? 'Same device · Black first'
      : 'You are ' + colorName(myColor()) + ' ' + mark(myColor());
    syncPing();
    var canAct = playing && !v.over && mine && !localLock;
    undoBtn.disabled = !(playing && !v.over && mode !== 'online' && history.length && (mode === 'duo' || mine));
    undoBtn.classList.toggle('hidden', mode === 'online');
    hintBtn.disabled = !(canAct && mode !== 'online');
    hintBtn.classList.toggle('hidden', mode === 'online');
    resignBtn.disabled = !(playing && !v.over && (mode === 'duo' || mode === 'online' || mine));
    resignBtn.textContent = resignArmed ? 'Tap again to resign' : 'Resign';
    resignBtn.classList.toggle('armed', resignArmed);
  }

  /* ---------- human input ---------- */
  function sendIntent(m) {
    if (!room) return;
    localLock = true; render();
    if (!room.sendDirect(m, { reliable: true })) room.send(m.k, m);
  }
  function humanMove(i) {
    if (!playing || paused || panelOpen) return;
    var v = view();
    if (!v || v.over || !myTurn() || localLock) return;
    if (!flipsFor(v.board, i, v.turn).length) {
      resultEl.textContent = v.board[i]
        ? coord(i) + ' is taken.'
        : 'No flip from ' + coord(i) + ' — a move must trap rival discs in a line.';
      sBad(); return;
    }
    if (mode === 'online' && room && !room.isHost) { sendIntent({ k: 'move', i: i }); return; }
    applyMove(i);
  }
  function humanResign() {
    var v = view();
    if (!playing || paused || panelOpen || !v || v.over) return;
    if (!resignArmed) {
      resignArmed = true; render();
      resultEl.textContent = 'Tap Resign again to give up this game.';
      after(3.5, function () { resignArmed = false; render(); });
      return;
    }
    resignArmed = false;
    var c = mode === 'duo' ? v.turn : myColor();
    if (mode === 'online' && room && !room.isHost) { sendIntent({ k: 'resign' }); return; }
    applyResign(c);
  }
  function humanUndo() {
    if (mode === 'online' || !S || S.over || !history.length || paused || panelOpen) return;
    if (mode === 'cpu' && !myTurn()) return;
    if (mode === 'duo') {
      S = history.pop();
    } else {
      // back to the human's previous decision (one ply if the computer passed)
      var popped = 0;
      while (history.length && (popped === 0 || S.turn !== humanColor)) {
        S = history.pop(); popped++;
      }
    }
    hintAt = -1; resignArmed = false;
    saveContinue(); render();
    resultEl.textContent = 'Undone. ' + colorName(S.turn) + ' ' + mark(S.turn) + ' to play.';
    sClick();
    maybeCpu();
  }
  function humanHint() {
    if (!S || S.over || !myTurn() || mode === 'online') return;
    var m = cpuChoose(S.board, S.turn, 2, Math.random);
    if (!m) return;
    hintAt = m.i; render();
    var corner = [0, 7, 56, 63].indexOf(m.i) >= 0;
    resultEl.textContent = 'Hint: try ' + coord(m.i) + ' ★ — flips ' + m.f.length +
      (corner ? ', and a corner can never flip back.' : '.');
    sClick();
  }
  undoBtn.addEventListener('click', function (e) { e.currentTarget.blur(); humanUndo(); });
  hintBtn.addEventListener('click', function (e) { e.currentTarget.blur(); humanHint(); });
  resignBtn.addEventListener('click', function (e) { e.currentTarget.blur(); humanResign(); });

  document.addEventListener('keydown', function (e) {
    if (e.code === 'Escape' && fsElement()) return; // Esc exits fullscreen, no pause
    if (!playing) return;
    if (e.code === 'Escape' || e.code === 'KeyP') {
      if (panelOpen) { if (mode !== 'online') hidePanel(); }
      else pauseGame();
      return;
    }
    if (panelOpen || paused) return;
    if (e.code === 'KeyZ') { humanUndo(); return; }
    if (e.code === 'KeyH') { humanHint(); return; }
    var cur = cells.indexOf(document.activeElement);
    var d = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -8, ArrowDown: 8 }[e.code];
    if (d !== undefined) {
      e.preventDefault();
      if (cur < 0) {
        var v = view();
        cur = v && v.last >= 0 ? v.last : 27;
      } else {
        var nx = cur + d;
        if (nx >= 0 && nx < 64 && !(Math.abs(d) === 1 && ((nx / 8) | 0) !== ((cur / 8) | 0))) cur = nx;
      }
      if (cells[cur]) cells[cur].focus();
    }
  });

  /* ---------- mini ping: online only, bottom-left ---------- */
  function syncPing() {
    var show = playing && mode === 'online' && room && pingRtt > 0;
    pingEl.classList.toggle('hidden', !show);
    if (show) {
      pingMs.textContent = Math.round(pingRtt) + ' ms';
      pingEl.className = pingRtt <= 100 ? '' : pingRtt <= 200 ? 'warn' : 'bad';
    }
  }

  /* ---------- panels / screens ---------- */
  function showPanel(eyebrow, title, text, primary, pf, secondary, sf) {
    $('ov-title').textContent = eyebrow;
    $('ov-name').textContent = title;
    $('ov-text').textContent = text;
    var p = $('ov-primary'), s = $('ov-secondary');
    p.textContent = primary; s.textContent = secondary;
    primaryFn = pf; secondaryFn = sf;
    /* pp-sec-dup: niente secondo pulsante uguale al primo */
    document.getElementById('ov-secondary').style.display = (!secondary || secondary === primary) ? 'none' : '';
    overlayEl.classList.remove('hidden');
    panelOpen = true;
    p.focus({ preventScroll: true });
  }
  function hidePanel() { overlayEl.classList.add('hidden'); panelOpen = false; paused = false; }
  $('ov-primary').addEventListener('click', function (e) { e.currentTarget.blur(); sClick(); if (primaryFn) primaryFn(); });
  $('ov-secondary').addEventListener('click', function (e) { e.currentTarget.blur(); sClick(); if (secondaryFn) secondaryFn(); });

  function gameOverPanel() {
    var v = view();
    if (!v || !v.over) return;
    var a = countDiscs(v.board, 1), w = countDiscs(v.board, 2);
    var title, text;
    if (v.resigned) {
      title = mode === 'duo' ? colorName(v.winner) + ' wins'
        : v.winner === myColor() ? 'You win' : mode === 'cpu' ? 'The computer wins' : 'Rival wins';
      text = colorName(v.resigned) + ' resigned.\nFinal count: ● ' + a + ' – ○ ' + w + '.';
    } else if (!v.winner) {
      title = 'Draw';
      text = 'Neither side can move, and the discs are level.\n● Black ' + a + ' · ○ White ' + w + '.';
    } else {
      title = mode === 'duo' ? colorName(v.winner) + ' wins'
        : v.winner === myColor() ? 'You win'
        : mode === 'cpu' ? 'The computer wins' : 'Rival wins';
      text = 'Neither side can move.\n● Black ' + a + ' · ○ White ' + w + '.';
    }
    if (mode === 'cpu') {
      var st = store('stats-' + level) || { w: 0, l: 0, d: 0 };
      text += '\n' + LEVELS[level] + ': ' + st.w + ' W · ' + st.l + ' L · ' + st.d + ' D';
    }
    showPanel('Game over', title, text,
      mode === 'online' ? 'Rematch' : 'Play again',
      mode === 'online' ? requestRematch : function () { startLocal(mode); },
      'Main menu', openMenu);
  }
  function pauseGame() {
    if (!playing || panelOpen) return;
    var v = view();
    if (!v || v.over) return;
    if (mode === 'online') {
      showPanel('Paused', 'Reversi', 'Online games keep going — your rival can still play.',
        'Resume', hidePanel, 'Leave game', openMenu);
    } else {
      paused = true;
      showPanel('Paused', 'Reversi',
        '● ' + countDiscs(v.board, 1) + ' – ○ ' + countDiscs(v.board, 2) + ' · ' +
        colorName(v.turn) + ' to play.',
        'Resume', hidePanel, 'Main menu', openMenu);
    }
  }
  function showStage() {
    startEl.classList.add('hidden');
    stageEl.classList.remove('hidden');
    hudModeEl.classList.remove('hidden');
    scoreboardEl.classList.remove('hidden');
    hidePanel();
  }
  function startLocal(m) {
    leaveOnline();
    mode = m; playing = true; paused = false; counted = false; timers = [];
    hintAt = -1; resignArmed = false; history = [];
    humanColor = colorChoice;
    store('mode', m === 'duo' ? 1 : 0);
    S = newState();
    showStage();
    saveContinue(); render();
    resultEl.textContent = m === 'duo'
      ? 'Black ● plays first. Marked squares show how many discs flip.'
      : humanColor === 1 ? 'You are Black ● and play first.'
      : 'You are White ○. The computer opens.';
    maybeCpu();
  }
  function continueGame() {
    var sv = store('save');
    if (!sv || !sv.S) return;
    leaveOnline();
    mode = sv.mode; level = sv.level; humanColor = sv.humanColor;
    S = sv.S; history = sv.history || [];
    playing = true; paused = false; counted = false; timers = [];
    hintAt = -1; resignArmed = false;
    syncSegs();
    showStage(); render();
    resultEl.textContent = 'Welcome back. ' + colorName(S.turn) + ' ' + mark(S.turn) + ' to play.';
    maybeCpu();
  }
  function openMenu() {
    leaveOnline();
    playing = false; paused = false; timers = [];
    hidePanel();
    pingRtt = 0; syncPing();
    stageEl.classList.add('hidden');
    hudModeEl.classList.add('hidden'); scoreboardEl.classList.add('hidden');
    startEl.classList.remove('hidden');
    updateRecord(); updateContinue();
  }
  function updateRecord() {
    var parts = [];
    for (var i = 0; i < 3; i++) {
      var st = store('stats-' + i);
      if (st && (st.w || st.l || st.d)) {
        parts.push(LEVELS[i] + ': ' + st.w + ' W · ' + st.l + ' L · ' + st.d + ' D');
      }
    }
    recordEl.textContent = parts.length ? 'Vs Computer — ' + parts.join('   ') : '';
  }

  /* ---------- online: host arbitrates (turn-based) ---------- */
  function snapshot() {
    return {
      seq: ++stateSeq, board: S.board, turn: S.turn, last: S.last,
      flipped: S.flipped, passed: S.passed, over: S.over,
      winner: S.winner, resigned: S.resigned, moves: S.moves,
      blackSlot: blackSlot
    };
  }
  function broadcast() { if (room) room.replaceState(snapshot()); }
  function hostReceive(m) {
    if (!room || !room.isHost || !S) return;
    var gc = blackSlot === 1 ? 1 : 2; // guest slot is 1
    if (m.k === 'again') { againPeer = true; checkRematch(); return; }
    if (S.over) return;
    if (m.k === 'resign') { applyResign(gc); return; }
    if (S.turn !== gc) return; // out of turn
    if (m.k === 'move' && typeof m.i === 'number') applyMove(m.i | 0);
  }
  function applySnapshot(snap) {
    if (!snap || snap.seq <= appliedSeq) return;
    if (room && room.isHost) { appliedSeq = snap.seq; return; }
    var wasOver = G && G.over;
    var prevMoves = G ? G.moves : 0;
    appliedSeq = snap.seq; G = snap; blackSlot = snap.blackSlot;
    localLock = false; hintAt = -1;
    if (!snap.over) { againMe = false; againPeer = false; if (panelOpen) hidePanel(); }
    render();
    if (snap.moves > prevMoves && !snap.over) {
      sPlace(snap.board[snap.last] === 1, (snap.flipped || []).length);
      if (snap.passed) sPass();
      var mover = snap.board[snap.last];
      resultEl.textContent = 'Rival plays ' + coord(snap.last) +
        ', flips ' + (snap.flipped || []).length + '.' +
        (snap.passed === myColor()
          ? ' You have no move and pass — rival plays again.'
          : snap.passed ? ' ' + colorName(snap.passed) + ' passes. Your turn.'
          : ' Your turn.');
      void mover;
    }
    if (snap.over && !wasOver) {
      var a = countDiscs(snap.board, 1), w = countDiscs(snap.board, 2);
      resultEl.textContent = snap.resigned
        ? colorName(snap.resigned) + ' resigns. ' + colorName(snap.winner) + ' wins ' + a + '–' + w + '.'
        : snap.winner ? colorName(snap.winner) + ' wins ' + a + '–' + w + '.'
        : 'Draw ' + a + '–' + w + '.';
      if (snap.winner === myColor()) sWin();
      else if (snap.winner) sLose();
      after(reduced ? 0.4 : 1.2, gameOverPanel);
    }
  }
  function requestRematch() {
    againMe = true;
    if (room) {
      if (!room.sendDirect({ k: 'again' }, { reliable: true })) room.send('again', { k: 'again' });
    }
    showPanel('Game over', 'Rematch?', 'Waiting for your rival to accept the rematch… Colours swap.',
      'Waiting…', function () {}, 'Leave game', openMenu);
    checkRematch();
  }
  function checkRematch() {
    if (!room || !room.isHost || !againMe || !againPeer) return;
    againMe = false; againPeer = false;
    hidePanel(); counted = false; timers = []; history = [];
    blackSlot = 1 - blackSlot;
    S = newState();
    broadcast(); render();
    resultEl.textContent = blackSlot === 0
      ? 'New game — you are Black ● and play first.'
      : 'New game — you are White ○, your rival opens.';
  }
  function startOnline(r) {
    room = r; mode = 'online'; mySlot = r.isHost ? 0 : 1;
    playing = true; paused = false; counted = false; timers = []; history = [];
    hintAt = -1; resignArmed = false; localLock = false;
    againMe = false; againPeer = false;
    stateSeq = 0; appliedSeq = 0; G = null; waitingShown = false;
    blackSlot = 0; // host is Black in game one
    pingRtt = 0; pingTimer = 0; syncPing();
    lastPeerSeen = performance.now(); lastPeerBeat = 0; beatTimer = 0;
    showStage();
    if (r.isHost) {
      S = newState();
      broadcast(); render();
      resultEl.textContent = 'You are Black ● and play first. Marked squares show how many discs flip.';
    } else {
      S = null;
      resultEl.textContent = 'You are White ○. Waiting for the board…';
    }
    r.on('state', function (s) { lastPeerSeen = performance.now(); if (s) applySnapshot(s); });
    function onMsg(m) {
      if (!m || m.mine) return;
      lastPeerSeen = performance.now();
      var d = m.d || m;
      if (!d.k && m.type) d = { k: m.type, i: d.i };
      hostReceive(d);
    }
    r.on('event', onMsg);
    r.on('direct-message', onMsg);
    r.on('players-data', function (all) {
      Object.keys(all || {}).forEach(function (uid) {
        if (uid !== r.uid && all[uid] && all[uid].t && all[uid].t !== lastPeerBeat) {
          lastPeerBeat = all[uid].t; lastPeerSeen = performance.now();
        }
      });
    });
    r.on('player-left', function () { leftAlone('Your rival left the game.'); });
    r.on('closed', function (ev) { if (ev && ev.reason !== 'left') leftAlone('The game was closed.'); });
  }
  function leftAlone(text) {
    if (!playing || mode !== 'online') return;
    showPanel('Online', 'Game over', text, 'Main menu', openMenu, 'Main menu', openMenu);
  }
  function leaveOnline() {
    if (room) { var r = room; room = null; try { r.leave(); } catch (e) {} }
  }

  /* ---------- start screen wiring ---------- */
  function segGroup(selector, attr, apply) {
    document.querySelectorAll(selector).forEach(function (b) {
      b.addEventListener('click', function () {
        apply(+b.dataset[attr]); sClick(); syncSegs(); b.blur();
      });
    });
  }
  function syncSegs() {
    document.querySelectorAll('.seg-btn.lvl').forEach(function (b) {
      var on = +b.dataset.level === level;
      b.classList.toggle('on', on); b.setAttribute('aria-pressed', String(on));
    });
    document.querySelectorAll('.seg-btn.col').forEach(function (b) {
      var on = +b.dataset.color === colorChoice;
      b.classList.toggle('on', on); b.setAttribute('aria-pressed', String(on));
    });
  }
  segGroup('.seg-btn.lvl', 'level', function (v) { level = v; store('level', v); });
  segGroup('.seg-btn.col', 'color', function (v) { colorChoice = v; store('color', v); });
  $('btn-cpu').addEventListener('click', function (e) { e.currentTarget.blur(); sClick(); startLocal('cpu'); });
  $('btn-duo').addEventListener('click', function (e) { e.currentTarget.blur(); sClick(); startLocal('duo'); });
  continueBtn.addEventListener('click', function (e) { e.currentTarget.blur(); sClick(); continueGame(); });
  $('btn-online').addEventListener('click', function (e) {
    e.currentTarget.blur(); sClick();
    if (!window.PewPlayLobby) return;
    window.PewPlayLobby.open({ game: GAME_ID, max: 2, title: 'Play online', gameTitle: 'Reversi', onReady: startOnline, onCancel: openMenu });
  });
  $('btn-pause').addEventListener('click', function (e) { e.currentTarget.blur(); pauseGame(); });
  var soundBtn = $('btn-sound');
  function syncSound() {
    soundBtn.setAttribute('aria-pressed', String(!muted));
    soundBtn.setAttribute('aria-label', muted ? 'Sound off' : 'Sound on');
  }
  soundBtn.addEventListener('click', function (e) {
    e.currentTarget.blur(); muted = !muted; store('muted', muted); syncSound();
    if (!muted) sClick();
  });
  /* ---------- fullscreen: red button in game, also in menu ----------
     Safari iPhone has no element fullscreen: button stays hidden.
     If the request is refused (iframe without allowfullscreen) hide it. */
  function fsElement() { return document.fullscreenElement || document.webkitFullscreenElement || null; }
  function fsSupported() {
    var el = document.documentElement;
    return !!((document.fullscreenEnabled || document.webkitFullscreenEnabled) &&
              (el.requestFullscreen || el.webkitRequestFullscreen));
  }
  function syncFs() { btnFs.setAttribute('aria-label', fsElement() ? 'Exit fullscreen' : 'Enter fullscreen'); }
  if (!fsSupported()) btnFs.classList.add('hidden');
  document.addEventListener('fullscreenchange', syncFs);
  document.addEventListener('webkitfullscreenchange', syncFs);
  btnFs.addEventListener('click', function (e) {
    e.currentTarget.blur(); sClick();
    try {
      var pr;
      if (fsElement()) pr = document.exitFullscreen ? document.exitFullscreen() : document.webkitExitFullscreen();
      else {
        var el = document.documentElement;
        pr = el.requestFullscreen ? el.requestFullscreen() : el.webkitRequestFullscreen();
      }
      if (pr && pr.catch) pr.catch(function () { btnFs.classList.add('hidden'); });
    } catch (err) { btnFs.classList.add('hidden'); }
  });
  syncSegs(); syncSound(); updateRecord(); updateContinue();

  document.addEventListener('visibilitychange', function () {
    if (document.hidden) {
      hiddenSince = performance.now();
      if (playing && mode !== 'online' && !panelOpen) pauseGame();
    } else hiddenSince = 0;
  });
  window.addEventListener('pagehide', leaveOnline);

  /* ---------- main loop: timers + online heartbeat ---------- */
  var last = performance.now();
  function frame(now) {
    requestAnimationFrame(frame);
    var dt = Math.min(0.1, (now - last) / 1000); last = now;
    if (playing && (!paused || mode === 'online')) {
      for (var i = timers.length - 1; i >= 0; i--) {
        timers[i].t -= dt;
        if (timers[i].t <= 0) { var fn = timers[i].fn; timers.splice(i, 1); fn(); }
      }
    }
    if (mode === 'online' && room && playing) {
      pingTimer -= dt;
      if (pingTimer <= 0) {
        pingTimer = 2;
        if (room.netStats) room.netStats().then(function (st) {
          pingRtt = st && st.rtt ? st.rtt : 0; syncPing();
        }).catch(function () { pingRtt = 0; syncPing(); });
      }
      beatTimer -= dt;
      if (beatTimer <= 0) { beatTimer = 2; try { room.setMine({ t: Date.now() }); } catch (e) {} }
      var v = view();
      var silent = (now - lastPeerSeen) / 1000;
      if (silent > 30 && v && !v.over) { leftAlone('Your rival lost the connection or closed the game.'); lastPeerSeen = now; }
      else if (silent > 9 && !panelOpen && v && !v.over && !waitingShown) {
        waitingShown = true;
        showPanel('Online', 'Waiting…', 'Waiting for your rival…', 'Keep waiting', hidePanel, 'Leave game', openMenu);
      }
      if (silent <= 9) waitingShown = false;
      if (hiddenSince && now - hiddenSince > 15000) openMenu();
    }
  }
  requestAnimationFrame(frame);
})();
