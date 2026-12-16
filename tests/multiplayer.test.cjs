// Automated multiplayer test (two simulated remote users, relay path).
// Run: node tests/multiplayer.test.cjs [--delay ms] [--jitter ms] [--duplicate 0..1] [--seed n]
// See tests/README.md.
// reversi online relay, finto Firebase semantica RTDB vera, diretto off.
const { chromium } = require('playwright');
const fs = require('fs'), path = require('path'), http = require('http');
const root = path.join(__dirname, '..');
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.json': 'application/json' };
const server = http.createServer((req, res) => {
  let p = decodeURIComponent(req.url.split('?')[0]); if (p === '/') p = '/index.html';
  fs.readFile(path.join(root, p), (e, d) => { if (e) { res.writeHead(404); res.end(); } else { res.writeHead(200, { 'Content-Type': types[path.extname(p)] || 'text/plain' }); res.end(d); } });
});
const sleep = ms => new Promise(r => setTimeout(r, ms));
const logs = [];
(async () => {
  await new Promise(r => server.listen(0, r));
  const url = 'http://127.0.0.1:' + server.address().port + '/index.html';
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 1100, height: 900 }, reducedMotion: 'reduce' });
  const fake = fs.readFileSync(path.join(__dirname, 'fake-firebase.js'), 'utf8');
  await ctx.addInitScript(() => {
    delete window.RTCPeerConnection;
    try { localStorage.setItem('reversi:muted', 'true'); } catch (e) {}
  });
  const __arg=(n,d)=>{const i=process.argv.indexOf('--'+n);return i>=0?+process.argv[i+1]:d;};
  await ctx.addInitScript(o=>{window.__FAKE_FB__=o;},{delay:__arg('delay',0),jitter:__arg('jitter',0),duplicate:__arg('duplicate',0),seed:__arg('seed',12345)});
  await ctx.route('https://www.gstatic.com/firebasejs/**', r => r.fulfill({ status: 200, contentType: 'text/javascript', headers: { 'Access-Control-Allow-Origin': '*' }, body: fake }));
  async function mkPage(name) {
    const p = await ctx.newPage();
    p.on('console', m => { if ((m.type() === 'error' || m.type() === 'warning') && !/AudioContext/.test(m.text())) logs.push(name + ' console.' + m.type() + ': ' + m.text()); });
    p.on('pageerror', e => logs.push(name + ' PAGEERROR: ' + e.message + (e.stack ? ' | ' + e.stack.split('\n').slice(0, 3).join(' ') : '')));
    await p.goto(url);
    return p;
  }
  const host = await mkPage('HOST'), guest = await mkPage('GUEST');
  await sleep(500);
  await host.click('#btn-online');
  await host.waitForSelector('.ppl-btn.primary', { timeout: 20000 });
  await host.click('.ppl-btn.primary');
  await host.waitForSelector('.ppl-code', { timeout: 30000 });
  const code = (await host.$eval('.ppl-code', e => e.textContent)).trim();
  console.log('CODE', code);
  await guest.click('#btn-online');
  await guest.waitForSelector('.ppl-box .ppl-btn', { timeout: 20000 });
  const btns = await guest.$$('.ppl-box .ppl-btn');
  await btns[1].click();
  await guest.fill('.ppl-input', code);
  await guest.keyboard.press('Enter');
  await sleep(3000);

  const info = async p => p.evaluate(() => ({
    hudTurn: document.getElementById('hud-turn').textContent,
    hudScore: document.getElementById('hud-score').textContent,
    result: document.getElementById('result').textContent,
    black: document.querySelectorAll('#board .sq.b').length,
    white: document.querySelectorAll('#board .sq.w').length,
    legal: document.querySelectorAll('#board .sq.legal').length,
    cells: document.querySelectorAll('#board .sq').length,
    panel: !document.getElementById('overlay').classList.contains('hidden'),
    ovName: document.getElementById('ov-name').textContent,
    ovText: document.getElementById('ov-text').textContent,
    primary: document.getElementById('ov-primary').textContent,
  }));
  const show = async label => console.log(label, 'HOST', JSON.stringify(await info(host)), 'GUEST', JSON.stringify(await info(guest)));
  await show('join');
  const j = await info(guest), jh = await info(host);
  const joinOk = j.cells === 64 && j.black === 2 && j.white === 2 && /Rival/.test(j.hudTurn)
    && /Black/.test(j.hudTurn) && /● 2 – ○ 2/.test(j.hudScore) && /Your turn/.test(jh.hudTurn) && jh.legal === 4;
  console.log('join ok', joinOk);

  async function waitFor(fn, label, timeout = 20000) {
    const t0 = Date.now();
    while (Date.now() - t0 < timeout) { if (await fn()) return true; await sleep(150); }
    console.log('TIMEOUT', label); await show(label);
    return false;
  }
  async function fullMatch(label) {
    let moves = 0;
    while (moves < 70) {
      const h = await info(host), g = await info(guest);
      if (h.panel && g.panel) break;
      if (h.black + h.white !== g.black + g.white || h.black !== g.black) {
        console.log(label, 'DESYNC', JSON.stringify(h), JSON.stringify(g)); return false;
      }
      const page = /Your turn/.test(h.hudTurn) ? host : /Your turn/.test(g.hudTurn) ? guest : null;
      if (!page) { await sleep(200); continue; }
      const total = h.black + h.white;
      const cell = await page.$('#board .sq.legal');
      if (!cell) { await sleep(200); continue; }
      await cell.click();
      moves++;
      const advanced = await waitFor(async () => {
        const hh = await info(host), gg = await info(guest);
        return (hh.black + hh.white > total && gg.black + gg.white > total) || (hh.panel && gg.panel);
      }, label + ' move ' + moves);
      if (!advanced) return false;
    }
    const h = await info(host), g = await info(guest);
    const ok = h.panel && g.panel && h.black === g.black && h.white === g.white
      && h.black + h.white >= 60 && h.hudScore === g.hudScore
      && /wins|Draw/.test(h.hudTurn) && h.hudTurn === g.hudTurn;
    console.log(label, 'over moves', moves, 'score', h.hudScore, 'hud', h.hudTurn, 'ok', ok);
    await show(label + ' over');
    return ok;
  }
  let ok1 = joinOk && await fullMatch('m1');
  console.log('match1 ok', ok1);

  let ok2 = false;
  if (ok1) {
    await guest.click('#ov-primary');
    await sleep(800);
    await host.click('#ov-primary');
    const started = await waitFor(async () => {
      const h = await info(host), g = await info(guest);
      return !h.panel && !g.panel && g.black === 2 && g.white === 2 && h.black === 2 && h.white === 2
        && /Your turn/.test(g.hudTurn) && /Black/.test(g.hudTurn) && g.legal === 4
        && /Rival/.test(h.hudTurn) && /● 2 – ○ 2/.test(g.hudScore);
    }, 'rematch start guest black');
    await show('rematch');
    console.log('rematch started guest black first:', started);
    if (started) {
      ok2 = await fullMatch('m2');
      console.log('match2 ok', ok2);
    }
  }
  console.log('--- ERROR LOGS (' + logs.length + ') ---');
  logs.slice(0, 15).forEach(l => console.log(l));
  await browser.close(); server.close();
  process.exit(logs.length || !ok1 || !ok2 ? 2 : 0);
})().catch(e => { console.error('SCRIPT FAIL', e.message); logs.slice(0, 15).forEach(l => console.log(l)); process.exit(1); });
