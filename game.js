// ================================================================
//  REVERSI — PewPlay
//  @bg #0b2a1e
//  @accent #39c27a
//  8×8, mosse valide evidenziate, pedine che si girano, IA con pesi
//  di posizione e mobilità (3 livelli) o due giocatori.
// ================================================================
(function () {
  'use strict';
  const { sfx, store } = PP;

  const GAME_ID = 'reversi';
  const MODES = ['vs Computer', '2 Players'];
  const LEVELS = ['Easy', 'Medium', 'Hard'];
  const DEPTH = [1, 3, 5];
  const DIRS = [[-1, -1], [-1, 0], [-1, 1], [0, -1], [0, 1], [1, -1], [1, 0], [1, 1]];
  const W8 = [
    [120, -20, 20, 5, 5, 20, -20, 120],
    [-20, -40, -5, -5, -5, -5, -40, -20],
    [20, -5, 15, 3, 3, 15, -5, 20],
    [5, -5, 3, 3, 3, 3, -5, 5],
    [5, -5, 3, 3, 3, 3, -5, 5],
    [20, -5, 15, 3, 3, 15, -5, 20],
    [-20, -40, -5, -5, -5, -5, -40, -20],
    [120, -20, 20, 5, 5, 20, -20, 120],
  ];

  let mode = 0, level = 1;
  let board, turn, flips = [], legal = [], last, aiTimer, passMsg, done;
  let geo = { x: 0, y: 0, cell: 60 };
  let stats = { w: 0, l: 0, d: 0 };

  function layout() {
    const top = 70, bottom = 20;
    const cell = Math.floor(Math.min((PP.W - 20) / 8, (PP.H - top - bottom) / 8));
    geo = { cell, x: (PP.W - cell * 8) / 2, y: top + (PP.H - top - bottom - cell * 8) / 2 };
  }

  function newBoard() {
    const b = Array.from({ length: 8 }, () => Array(8).fill(0));
    b[3][3] = b[4][4] = 2; b[3][4] = b[4][3] = 1;
    return b;
  }

  function flipsFor(b, r, c, p) {
    if (b[r][c]) return [];
    const out = [];
    for (const [dr, dc] of DIRS) {
      const line = [];
      let rr = r + dr, cc = c + dc;
      while (rr >= 0 && rr < 8 && cc >= 0 && cc < 8 && b[rr][cc] === 3 - p) { line.push([rr, cc]); rr += dr; cc += dc; }
      if (line.length && rr >= 0 && rr < 8 && cc >= 0 && cc < 8 && b[rr][cc] === p) out.push(...line);
    }
    return out;
  }
  function movesFor(b, p) {
    const m = [];
    for (let r = 0; r < 8; r++) for (let c = 0; c < 8; c++) { const f = flipsFor(b, r, c, p); if (f.length) m.push({ r, c, f }); }
    return m;
  }
  const count = (b, p) => b.flat().filter(v => v === p).length;

  // ── IA ──────────────────────────────────────────
  function evaluate(b, p) {
    let s = 0;
    const empties = b.flat().filter(v => !v).length;
    for (let r = 0; r < 8; r++) for (let c = 0; c < 8; c++) { const v = b[r][c]; if (v === p) s += W8[r][c]; else if (v) s -= W8[r][c]; }
    const mob = movesFor(b, p).length - movesFor(b, 3 - p).length;
    s += mob * 6;
    if (empties < 12) s += (count(b, p) - count(b, 3 - p)) * 8;
    return s;
  }
  function minimax(b, depth, alpha, beta, me, who) {
    const moves = movesFor(b, who);
    if (depth === 0) return evaluate(b, me);
    if (!moves.length) {
      if (!movesFor(b, 3 - who).length) { const d = count(b, me) - count(b, 3 - me); return d * 1000; }
      return minimax(b, depth - 1, alpha, beta, me, 3 - who);
    }
    let best = who === me ? -Infinity : Infinity;
    for (const m of moves) {
      const nb = b.map(r => r.slice());
      nb[m.r][m.c] = who; for (const [r, c] of m.f) nb[r][c] = who;
      const v = minimax(nb, depth - 1, alpha, beta, me, 3 - who);
      if (who === me) { best = Math.max(best, v); alpha = Math.max(alpha, v); } else { best = Math.min(best, v); beta = Math.min(beta, v); }
      if (beta <= alpha) break;
    }
    return best;
  }
  function aiMove() {
    const moves = PP.shuffle(movesFor(board, 2));
    if (level === 0) return Math.random() < 0.5 ? moves[0] : moves.sort((a, b) => b.f.length - a.f.length)[0];
    let best = moves[0], bv = -Infinity;
    for (const m of moves) {
      const nb = board.map(r => r.slice());
      nb[m.r][m.c] = 2; for (const [r, c] of m.f) nb[r][c] = 2;
      const v = minimax(nb, DEPTH[level] - 1, -Infinity, Infinity, 2, 1);
      if (v > bv) { bv = v; best = m; }
    }
    return best;
  }

  // ── FLUSSO ──────────────────────────────────────
  function start() {
    layout();
    board = newBoard(); turn = 1; flips = []; last = null; aiTimer = 0; passMsg = 0; done = false;
    legal = movesFor(board, 1);
  }

  function place(m) {
    board[m.r][m.c] = turn;
    flips = m.f.map(([r, c], i) => ({ r, c, from: 3 - turn, t: -i * 0.05 }));
    for (const [r, c] of m.f) board[r][c] = turn;
    last = [m.r, m.c];
    sfx.tone(turn === 1 ? 600 : 480, 0.06, 'triangle', 0.12);
    m.f.forEach((_, i) => sfx.tone(800 + i * 40, 0.04, 'sine', 0.05, null, 0.05 + i * 0.04));
    nextTurn();
  }

  function nextTurn() {
    turn = 3 - turn;
    legal = movesFor(board, turn);
    if (!legal.length) {
      turn = 3 - turn;
      legal = movesFor(board, turn);
      if (!legal.length) return finish();
      passMsg = 1.8;
      sfx.tone(300, 0.15, 'sine', 0.08);
    }
    if (mode === 0 && turn === 2) aiTimer = 0.6;
  }

  function finish() {
    done = true;
    const a = count(board, 1), b = count(board, 2);
    const w = a > b ? 1 : b > a ? 2 : 3;
    if (mode === 0) { if (w === 1) stats.w++; else if (w === 2) stats.l++; else stats.d++; store.set(`stats-${level}`, stats); }
    if (w === 1 || (mode === 1 && w !== 3)) sfx.win(); else if (w === 2) sfx.lose();
    const title = w === 3 ? 'Draw!' : mode === 1 ? `${w === 1 ? 'Black' : 'White'} wins!` : w === 1 ? 'You win!' : 'Computer wins';
    PP.game.overDelay = 1100;
    PP.over(title, `Black ${a} · White ${b}${mode === 0 ? `\n${LEVELS[level]}: ${stats.w} W · ${stats.l} L · ${stats.d} D` : ''}`);
  }

  function update(dt) {
    for (const f of flips) f.t += dt * 4;
    flips = flips.filter(f => f.t < 1);
    passMsg = Math.max(0, passMsg - dt);
    if (!done && mode === 0 && turn === 2 && !flips.length) {
      aiTimer -= dt;
      if (aiTimer <= 0) place(aiMove());
    }
  }

  // ── DISEGNO ─────────────────────────────────────
  function disc(ctx, x, y, r, p, squash = 1) {
    ctx.save();
    ctx.translate(x, y); ctx.scale(squash, 1);
    ctx.fillStyle = 'rgba(0,0,0,.35)'; ctx.beginPath(); ctx.arc(0, r * 0.12, r, 0, 7); ctx.fill();
    const g = ctx.createRadialGradient(-r * 0.3, -r * 0.35, r * 0.1, 0, 0, r);
    if (p === 1) { g.addColorStop(0, '#5a5f66'); g.addColorStop(1, '#101214'); } else { g.addColorStop(0, '#ffffff'); g.addColorStop(1, '#c9ced6'); }
    ctx.fillStyle = g; ctx.beginPath(); ctx.arc(0, 0, r, 0, 7); ctx.fill();
    ctx.restore();
  }

  function draw(ctx, W, H) {
    layout();
    const bg = ctx.createRadialGradient(W / 2, H / 2, 10, W / 2, H / 2, Math.max(W, H) * 0.75);
    bg.addColorStop(0, '#15402e'); bg.addColorStop(1, '#061810');
    ctx.fillStyle = bg; ctx.fillRect(0, 0, W, H);
    const { x, y, cell } = geo;
    ctx.save(); ctx.shadowColor = 'rgba(0,0,0,.5)'; ctx.shadowBlur = 28; ctx.shadowOffsetY = 10;
    PP.rr(x - cell * 0.2, y - cell * 0.2, cell * 8.4, cell * 8.4, cell * 0.25); ctx.fillStyle = '#1b1b1b'; ctx.fill(); ctx.restore();
    const felt = ctx.createLinearGradient(0, y, 0, y + cell * 8);
    felt.addColorStop(0, '#2aa364'); felt.addColorStop(1, '#1d8550');
    ctx.fillStyle = felt; ctx.fillRect(x, y, cell * 8, cell * 8);
    ctx.strokeStyle = 'rgba(0,0,0,.35)'; ctx.lineWidth = 1.5;
    for (let i = 0; i <= 8; i++) { ctx.beginPath(); ctx.moveTo(x + i * cell, y); ctx.lineTo(x + i * cell, y + cell * 8); ctx.stroke(); ctx.beginPath(); ctx.moveTo(x, y + i * cell); ctx.lineTo(x + cell * 8, y + i * cell); ctx.stroke(); }
    for (const [r, c] of [[2, 2], [2, 6], [6, 2], [6, 6]]) PP.circle(x + c * cell, y + r * cell, cell * 0.06, 'rgba(0,0,0,.5)');
    if (!board) return;
    const rad = cell * 0.4;
    const flipping = new Map(flips.map(f => [f.r * 8 + f.c, f]));
    for (let r = 0; r < 8; r++) for (let c = 0; c < 8; c++) {
      const v = board[r][c]; if (!v) continue;
      const f = flipping.get(r * 8 + c);
      const cx = x + (c + 0.5) * cell, cy = y + (r + 0.5) * cell;
      if (f && f.t < 1) { const t = Math.max(0, f.t); disc(ctx, cx, cy, rad, t < 0.5 ? f.from : v, Math.abs(Math.cos(t * Math.PI))); }
      else disc(ctx, cx, cy, rad, v);
    }
    if (last && PP.state !== 'menu') PP.circle(x + (last[1] + 0.5) * cell, y + (last[0] + 0.5) * cell, cell * 0.08, '#ff5a5a');
    const humanTurn = PP.state === 'playing' && !done && (mode === 1 || turn === 1) && !flips.length;
    if (humanTurn) for (const m of legal) {
      ctx.strokeStyle = turn === 1 ? 'rgba(0,0,0,.45)' : 'rgba(255,255,255,.6)'; ctx.lineWidth = 2;
      ctx.beginPath(); ctx.arc(x + (m.c + 0.5) * cell, y + (m.r + 0.5) * cell, rad * 0.45, 0, 7); ctx.stroke();
    }
    PP.drawFx();
    if (PP.state !== 'menu') {
      const a = count(board, 1), b = count(board, 2);
      disc(ctx, 26, 34, 11, 1); PP.text(`${a}`, 44, 35, 20, '#fff', 'left', 800);
      disc(ctx, 100, 34, 11, 2); PP.text(`${b}`, 118, 35, 20, '#fff', 'left', 800);
      const msg = done ? 'Game over' : passMsg > 0 ? `${turn === 1 ? (mode === 0 ? 'Computer' : 'White') : mode === 0 ? 'You' : 'Black'} had to pass` : mode === 0 ? (turn === 1 ? 'Your turn' : 'Computer is thinking…') : `${turn === 1 ? 'Black' : 'White'}'s turn`;
      PP.text(msg, 18, 62, 13, passMsg > 0 ? '#ffd54a' : 'rgba(255,255,255,.75)', 'left', 700);
    }
  }

  function pointerDown(p) {
    if (done || flips.length || (mode === 0 && turn === 2)) return;
    const c = Math.floor((p.x - geo.x) / geo.cell), r = Math.floor((p.y - geo.y) / geo.cell);
    const m = legal.find(m => m.r === r && m.c === c);
    if (m) place(m);
    else if (r >= 0 && r < 8 && c >= 0 && c < 8) sfx.tone(170, 0.08, 'square', 0.06);
  }

  function demo(n) {
    const boards = {
      1: ['........', '........', '...2....', '..2221..', '..1112..', '...12...', '........', '........'],
      2: ['1111....', '1222221.', '12112212', '.2121122', '.2211122', '..21212.', '...1122.', '....12..'],
      3: ['........', '...1....', '..112...', '..2121..', '..1122..', '...22...', '........', '........'],
    }[n];
    board = boards.map(row => [...row].map(ch => ch === '.' ? 0 : +ch));
    turn = 1; legal = movesFor(board, 1); done = false; passMsg = 0;
    last = n === 1 ? [3, 5] : n === 2 ? [6, 4] : [4, 3];
    flips = n === 3 ? [{ r: 3, c: 3, from: 2, t: 0.35 }, { r: 4, c: 2, from: 2, t: 0.2 }] : [];
    if (n === 3) PP.game.update = () => {};
  }

  function icon(c, S) {
    c.fillStyle = '#1d8550'; c.fillRect(0, 0, S, S);
    const g = c.createRadialGradient(S / 2, S / 2, 10, S / 2, S / 2, S * 0.7); g.addColorStop(0, 'rgba(255,255,255,.12)'); g.addColorStop(1, 'rgba(0,0,0,.35)');
    c.fillStyle = g; c.fillRect(0, 0, S, S);
    const r = S * 0.13;
    const pos = [[0.38, 0.38, 2], [0.62, 0.38, 1], [0.38, 0.62, 1], [0.62, 0.62, 2]];
    for (const [x, y, p] of pos) disc(c, x * S, y * S, r, p);
  }

  const realUpdate = update;
  PP.run({
    id: GAME_ID,
    title: 'Reversi',
    intro: 'Place a disc to trap your opponent\'s discs between yours and flip them.\nThe player with the most discs at the end wins.',
    bestText: () => (mode === 0 ? `${LEVELS[level]}: ${stats.w} W · ${stats.l} L · ${stats.d} D` : ''),
    choices: () => [
      { label: 'Opponent', options: MODES, value: mode, onChange: i => { mode = i; store.set('mode', i); PP.showMain(); } },
      ...(mode === 0 ? [{ label: 'Difficulty', options: LEVELS, value: level, onChange: i => { level = i; store.set('level', i); stats = store.get(`stats-${level}`, { w: 0, l: 0, d: 0 }); PP.showMain(); } }] : []),
    ],
    pauseText: () => `Black ${count(board, 1)} · White ${count(board, 2)}`,
    init() { mode = store.get('mode', 0); level = store.get('level', 1); stats = store.get(`stats-${level}`, { w: 0, l: 0, d: 0 }); board = newBoard(); },
    start() { PP.game.update = realUpdate; PP.game.overDelay = 650; start(); },
    update, draw, pointerDown, demo, icon,
    resize: layout,
  });
})();
