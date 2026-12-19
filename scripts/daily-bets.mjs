// BetLab's own daily bets: picks them each morning (UK time), settles them after the event,
// and keeps the record in ledger.json on the data branch. £5 flat stake per bet.
// It runs the real site in a headless browser, so the picks come from exactly the same model.
// Usage: node scripts/daily-bets.mjs <data-folder> [--check]
//   --check only reports (to GITHUB_OUTPUT) whether picking or settling is due, without a browser.
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { createRequire } from 'node:module';

const OUT = process.argv[2] || 'out';
const CHECK = process.argv.includes('--check');
const FILE = path.join(OUT, 'ledger.json');
const STAKE = 5, PICK_FROM_HOUR = 8, MAX_FOOTBALL = 6, MAX_PER_MATCH = 2, MAX_RACING = 3;
const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');

const ledger = fs.existsSync(FILE) ? JSON.parse(fs.readFileSync(FILE, 'utf8')) : { stake: STAKE, started: null, days: {}, picks: [] };
const uk = (o) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/London', ...o }).format(new Date());
const today = process.env.BETLAB_DAY || uk({ year: 'numeric', month: '2-digit', day: '2-digit' }); // BETLAB_DAY: for testing only
const hour = +uk({ hour: '2-digit', hourCycle: 'h23' });
const now = Date.now() / 1000;
const OPEN = p => !['won', 'lost', 'void'].includes(p.status);
// football is checked from about 2 hours after kick-off, races from 15 minutes after the off
const due = p => OPEN(p) && now > p.ts + (p.sport === 'racing' ? 15 * 60 : 115 * 60);
const needPick = !ledger.days[today] && hour >= PICK_FROM_HOUR;
const needSettle = ledger.picks.some(due);

if (CHECK) {
  const run = needPick || needSettle;
  console.log({ today, hour, needPick, needSettle, run });
  if (process.env.GITHUB_OUTPUT) fs.appendFileSync(process.env.GITHUB_OUTPUT, `run=${run}\n`);
  process.exit(0);
}
if (!needPick && !needSettle) { console.log('nothing to do'); process.exit(0); }

/* ---------- serve the site locally and open it ---------- */
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.json': 'application/json', '.png': 'image/png' };
const server = http.createServer((q, r) => {
  const f = path.join(ROOT, decodeURIComponent(q.url.split('?')[0]) === '/' ? 'index.html' : decodeURIComponent(q.url.split('?')[0]));
  if (!f.startsWith(ROOT) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { r.writeHead(404); return r.end(); }
  r.writeHead(200, { 'content-type': TYPES[path.extname(f)] || 'application/octet-stream' }); fs.createReadStream(f).pipe(r);
}).listen(8791);

const { chromium } = createRequire(import.meta.url)('playwright');
const browser = await chromium.launch();
const ctx = await browser.newContext({ timezoneId: 'Europe/London', locale: 'en-GB' });
const page = await ctx.newPage();
page.on('pageerror', e => console.warn('page error:', e.message));
// ESPN through Node (browsers from data centres get blocked), the feed from this run's files
await page.route(/site\.api\.espn\.com/, async route => {
  try { const r = await fetch(route.request().url(), { signal: AbortSignal.timeout(30000) }); route.fulfill({ status: r.status, body: Buffer.from(await r.arrayBuffer()), headers: { 'content-type': 'application/json', 'access-control-allow-origin': '*' } }); }
  catch { route.fulfill({ status: 502, body: '' }); }
});
await page.route(/raw\.githubusercontent\.com/, route => {
  const f = path.join(OUT, route.request().url().split('/').pop().split('?')[0]);
  fs.existsSync(f) ? route.fulfill({ status: 200, body: fs.readFileSync(f), headers: { 'content-type': 'application/json', 'access-control-allow-origin': '*' } }) : route.fulfill({ status: 404, body: '' });
});
await page.route(/the-odds-api\.com/, route => route.abort());
await page.addInitScript(() => localStorage.setItem('bl_settings', JSON.stringify({ source: 'espn', days: 1, players: true, book: 'bet365' })));
await page.goto('http://localhost:8791/');
await page.evaluate(() => loadFeed(true));

/* ---------- settle ---------- */
if (needSettle) {
  const open = ledger.picks.filter(due);
  const res = await page.evaluate(async (open) => {
    const out = {};
    const fb = [...new Set(open.filter(p => p.sport === 'football').map(p => p.leg.eventId))];
    for (const id of fb) {
      try { const d = await matchDetail(id, true); if (d) liveInfo[id] = { ...d, t: d.ev.status?.type, o: actualOutcome(d.ev, d.st, d.ln), at: Date.now() }; } catch (e) { }
    }
    for (const p of open) {
      const st = legState(p.leg);
      const li = p.leg.eventId && liveInfo[p.leg.eventId];
      out[p.id] = { st, score: li && li.t === 'finished' ? `${li.ev.homeScore?.current ?? ''}-${li.ev.awayScore?.current ?? ''}` : null };
    }
    return out;
  }, open);
  for (const p of open) {
    const r = res[p.id]; if (!r) continue;
    if (['won', 'lost', 'void'].includes(r.st)) {
      p.status = r.st; p.settledAt = new Date().toISOString(); if (r.score) p.result = r.score;
      p.pl = r.st === 'won' ? +(p.stake * (p.odds - 1)).toFixed(2) : r.st === 'lost' ? -p.stake : 0;
    } else if (now > p.ts + 3 * 86400) { p.status = 'void'; p.pl = 0; p.settledAt = new Date().toISOString(); p.result = 'No result found'; }
  }
  console.log('settled', open.map(p => `${p.bet}: ${p.status}`));
}

/* ---------- pick ---------- */
if (needPick) {
  await page.click('#scanBtn');
  await page.waitForFunction(() => /^(Scanned|No fixtures|Scan failed)/.test(document.querySelector('#status').textContent), null, { timeout: 20 * 60e3 });
  const status = await page.textContent('#status');console.log('scan:', status);
  if (/Scan failed/.test(status)) throw new Error('scan failed: ' + status);
  const picks = await page.evaluate(({ today, MAX_FOOTBALL, MAX_PER_MATCH, MAX_RACING, STAKE }) => {
    const dayOf = ts => new Date(ts * 1000).toLocaleDateString('en-CA');
    const said = (h, fx) => {
      if (!h) return null;
      if (h.p) return `Landed in ${h.p[0]} of the player's last ${h.p[1]} appearances (${h.seq.join(', ')})`;
      return ['h', 'a'].filter(k => h[k]).map(k => `${h[k][0]} of ${k === 'h' ? fx.home : fx.away}'s last ${h[k][1]}`).join(', ').replace(/^/, 'Landed in ');
    };
    const out = [], per = {};
    // The rule: a real bet365 price, the model still rates it above that price after blending with it (+1% or more),
    // and it landed in at least 3 of the last 5 (each team, or the player). Odds 1.30 to 6.00.
    const vp = fixtures.filter(fx => fx.markets && dayOf(fx.ts) === today && fx.ts > Date.now() / 1000 + 600)
      .flatMap(fx => fx.markets.filter(m => m.b365 && m.b365 >= 1.3 && m.b365 <= 6 && m.p * m.b365 - 1 >= 0.01 && (!m.h5 || m.h5.rate >= 0.6)).map(m => ({ fx, m: { ...m, odds: m.b365, book: 'bet365', edge: m.p * m.b365 - 1 } })))
      .sort((a, b) => (b.m.edge + 0.1 * (b.m.h5?.rate ?? 0.5)) - (a.m.edge + 0.1 * (a.m.h5?.rate ?? 0.5)));
    for (const { fx, m } of vp) {
      if (out.length >= MAX_FOOTBALL || (per[fx.id] = (per[fx.id] || 0) + 1) > MAX_PER_MATCH) continue;
      out.push({
        id: `${today}-f-${fx.id}-${m.id}`, day: today, sport: 'football', ts: fx.ts, league: fx.league, match: `${fx.home} v ${fx.away}`,
        bet: m.label, odds: m.odds, book: m.book, stake: STAKE, status: 'pending',
        why: [said(m.h5, fx), `BetLab's model rates this bet better than the ${m.book} price`, m.b365src ? `Price quoted by ${m.b365src}` : null].filter(Boolean),
        leg: { eventId: fx.id, mid: m.id, label: m.label, names: { home: fx.home, away: fx.away }, match: `${fx.home} v ${fx.away}`, ts: fx.ts },
      });
    }
    const horses = (feed.racing?.races || []).filter(r => !r.done && Date.parse(r.start) > Date.now() && dayOf(Date.parse(r.start) / 1000) === today)
      .flatMap(r => r.order.filter(x => x.rating === 'A' && x.dec && x.dec <= 21).map(x => ({ r, x }))).sort((a, b) => b.x.edge - a.x.edge).slice(0, MAX_RACING);
    for (const { r, x } of horses) out.push({
      id: `${today}-r-${r.id}-${x.horse}`, day: today, sport: 'racing', ts: Date.parse(r.start) / 1000, league: r.course, match: `${r.time} ${r.course}`,
      bet: `${x.horse} to win`, odds: +x.dec.toFixed(2), book: 'Sporting Life morning price', stake: STAKE, status: 'pending', why: x.why,
      leg: { kind: 'race', raceId: r.id, horse: x.horse, label: `${x.horse} to win`, match: `${r.time} ${r.course}`, ts: Date.parse(r.start) / 1000 },
    });
    return out;
  }, { today, MAX_FOOTBALL, MAX_PER_MATCH, MAX_RACING, STAKE });
  const pickedAt = new Date().toISOString();
  for (const p of picks) if (!ledger.picks.some(x => x.id === p.id)) ledger.picks.push({ ...p, pickedAt });
  ledger.days[today] = { pickedAt, n: picks.length, scan: status };
  ledger.started = ledger.started || today;
  console.log('picked', picks.map(p => `${p.match}: ${p.bet} @${p.odds}`));
}

ledger.updated = new Date().toISOString();
fs.writeFileSync(FILE, JSON.stringify(ledger));
await browser.close(); server.close();
