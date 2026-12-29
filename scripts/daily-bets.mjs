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
const RULES = 5; // bump when the picking rules change: the day is topped up with new picks for events not yet started
// Rules 5 (30 Dec 2026), from BetLab's first 43 settled bets: racing win bets 2 of 14 (-£36), DraftKings longshot wins
// in League One/Two 1 of 7 (-£25), place bets at 1/5 terms about break-even. So: no racing win bets, no outsiders,
// top leagues only for DraftKings prices, a cap on 'too good to be true' edges (that's the model being wrong), fewer bets.
const STAKE = 5, PICK_FROM_HOUR = 8, MAX_FOOTBALL = 6, MAX_PER_MATCH = 1, MAX_RACING = 0, MAX_PLACE = 4, MAX_WIN_ODDS = 6, MAX_NBA = 2;
const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');

const ledger = fs.existsSync(FILE) ? JSON.parse(fs.readFileSync(FILE, 'utf8')) : { stake: STAKE, started: null, days: {}, picks: [] };
const uk = (o) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/London', ...o }).format(new Date());
const today = process.env.BETLAB_DAY || uk({ year: 'numeric', month: '2-digit', day: '2-digit' }); // BETLAB_DAY: for testing only
const hour = +uk({ hour: '2-digit', hourCycle: 'h23' });
const now = Date.now() / 1000;
const OPEN = p => !['won', 'lost', 'void'].includes(p.status);
// football is checked from about 2 hours after kick-off, races from 15 minutes after the off
const due = p => OPEN(p) && now > p.ts + (p.sport === 'racing' ? 15 * 60 : 115 * 60);
const needPick = (!ledger.days[today] || (ledger.days[today].rules || 1) < RULES) && hour >= PICK_FROM_HOUR && hour < 21;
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
// MO_KEY (a GitHub secret, optional): bet365 prices from MoviOdds for football, horse racing and the NBA
await page.addInitScript((mo) => localStorage.setItem('bl_settings', JSON.stringify({ source: 'espn', days: 1, players: true, book: 'bet365', moKey: mo })), process.env.MO_KEY || '');
await page.goto('http://localhost:8791/');
await page.evaluate(() => loadFeed(true));

/* ---------- settle ---------- */
if (needSettle) {
  const open = ledger.picks.filter(due);
  const res = await page.evaluate(async (open) => {
    const out = {};
    const fb = [...new Set(open.filter(p => p.sport === 'football').map(p => p.leg.eventId))];
    for (const p of open.filter(p => p.sport === 'basketball')) {
      try { const r = await nbaResult(p.leg.id); const st = nbaJudge(p.leg.mid, r); out[p.id] = { st: st || 'pending', score: r && r.done ? `${p.leg.away} ${r.as}-${r.hs} ${p.leg.home}` : null }; } catch (e) { }
    }
    for (const id of fb) {
      try { const d = await matchDetail(id, true); if (d) liveInfo[id] = { ...d, t: d.ev.status?.type, o: actualOutcome(d.ev, d.st, d.ln), at: Date.now() }; } catch (e) { }
    }
    for (const p of open) {
      if (p.sport === 'basketball') continue;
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
  await page.evaluate(async () => { try { await nbaLoad(true); window.__nbaVal = nbaValue().map(({ g, m }) => ({ g: { id: g.id, ts: g.ts, home: g.home, away: g.away, ph: g.ph, pa: g.pa }, m })); } catch (e) { window.__nbaVal = []; } });
  const picks = await page.evaluate(({ today, MAX_FOOTBALL, MAX_PER_MATCH, MAX_RACING, MAX_PLACE, MAX_WIN_ODDS, MAX_NBA, STAKE }) => {
    const dayOf = ts => new Date(ts * 1000).toLocaleDateString('en-CA');
    const said = (h, fx) => {
      if (!h) return null;
      if (h.p) return `Landed in ${h.p[0]} of the player's last ${h.p[1]} appearances (${h.seq.join(', ')})`;
      return ['h', 'a'].filter(k => h[k]).map(k => `${h[k][0]} of ${k === 'h' ? fx.home : fx.away}'s last ${h[k][1]}`).join(', ').replace(/^/, 'Landed in ');
    };
    const out = [], per = {};
    // The rule: a real bet365 price, BetLab's chance (model blended with that price) beats the price by 1.5%+,
    // and it landed in at least 3 of the last 5 (each team, or the player). Odds 1.25 to 6.00.
    const vp = fixtures.filter(fx => fx.markets && dayOf(fx.ts) === today && fx.ts > Date.now() / 1000 + 600)
      .flatMap(fx => fx.markets.filter(m => m.b365 && m.b365 >= 1.4 && m.b365 <= 3 && m.p * m.b365 - 1 >= 0.03 && m.p * m.b365 - 1 <= 0.2 && !/^PL\|.*\|g\|/.test(m.id) && (!m.h5 || m.h5.rate >= 0.6)).map(m => ({ fx, m: { ...m, odds: m.b365, book: 'bet365', edge: m.p * m.b365 - 1 } })))
      .sort((a, b) => (b.m.edge + 0.1 * (b.m.h5?.rate ?? 0.5)) - (a.m.edge + 0.1 * (a.m.h5?.rate ?? 0.5)));
    // Rules 3: bet365 prices are rare, so results and goals lines priced by DraftKings (ESPN's feed) count too,
    // with a stricter bar: 4%+ better than the price, odds 1.40 to 4.00, and landed in 3+ of the last 5.
    const seenFx = new Set(vp.map(x => x.fx.id + x.m.fam));
    const TOP = new Set([17, 18, 8, 35, 34, 36]);
    const dk = fixtures.filter(fx => fx.markets && fx.odds && TOP.has(fx.lid) && dayOf(fx.ts) === today && fx.ts > Date.now() / 1000 + 600)
      .flatMap(fx => fx.markets.filter(m => !m.b365 && fx.odds[m.id] && /^(RES|TOT\|g)\|/.test(m.id)).map(m => ({ fx, m: { ...m, odds: fx.odds[m.id], book: 'DraftKings (via ESPN)', edge: m.p * fx.odds[m.id] - 1 } })))
      .filter(({ fx, m }) => m.odds >= 1.5 && m.odds <= 2.6 && m.edge >= 0.04 && m.edge <= 0.15 && (!m.h5 || m.h5.rate >= 0.6) && !seenFx.has(fx.id + m.fam))
      .sort((a, b) => b.m.edge - a.m.edge);
    vp.push(...dk);
    for (const { fx, m } of vp) {
      if (out.length >= MAX_FOOTBALL || (per[fx.id] = (per[fx.id] || 0) + 1) > MAX_PER_MATCH) continue;
      out.push({
        id: `${today}-f-${fx.id}-${m.id}`, day: today, sport: 'football', ts: fx.ts, league: fx.league, match: `${fx.home} v ${fx.away}`,
        bet: m.label, odds: m.odds, book: m.book, stake: STAKE, status: 'pending',
        why: [said(m.h5, fx), `BetLab gives it ${Math.round(m.p * 100)}%, the ${m.book} price says ${Math.round(100 / m.odds)}%`, m.b365src ? `Price quoted by ${m.b365src}` : null].filter(Boolean),
        leg: { eventId: fx.id, mid: m.id, label: m.label, names: { home: fx.home, away: fx.away }, match: `${fx.home} v ${fx.away}`, ts: fx.ts },
      });
    }
    // bet365 prices tipsters quoted for horses, when there are any
    const hq = new Map();
    for (const t of feed.tips?.tips || []) if (t.sport === 'racing' && /bet365/i.test(t.bookie || '')) for (const l of t.legs) {
      const o = l.odds || (t.legs.length === 1 ? t.odds : null); if (o) hq.set(normHorse(l.selection), { odds: +o, src: t.src }); }
    const races = (feed.racing?.races || []).filter(r => !r.done && Date.parse(r.start) > Date.now() + 600e3 && dayOf(Date.parse(r.start) / 1000) === today);
    const rp = (r, x, kind) => {
      const N = r.terms.places, q = hq.get(normHorse(x.horse)), win = kind === 'win';
      const odds = win ? (q ? q.odds : x.dec) : +(1 + ((q ? q.odds : x.dec) - 1) * r.terms.frac).toFixed(2);
      return {
        id: `${today}-r${win ? '' : 'p'}-${r.id}-${x.horse}`, day: today, sport: 'racing', ts: Date.parse(r.start) / 1000, league: r.course, match: `${r.time} ${r.course}`,
        bet: win ? `${x.horse} to win` : `${x.horse} to finish top ${N}`, odds: +odds.toFixed(2), stake: STAKE, status: 'pending',
        book: q ? `bet365 (quoted by ${q.src})${win ? '' : `, top ${N} at 1/${Math.round(1 / r.terms.frac)} odds`}` : x.b365 ? (win ? 'bet365' : `bet365 each-way place part (1/${Math.round(1 / r.terms.frac)} odds, ${N} places)`) : win ? 'Sporting Life morning price' : `Place part of each-way (1/${Math.round(1 / r.terms.frac)} odds, ${N} places)`,
        why: [`BetLab ranks it #${x.rank} of ${r.order.length}`, ...x.why],
        leg: { kind: 'race', raceId: r.id, horse: x.horse, placeOnly: win ? null : N, label: win ? `${x.horse} to win` : `${x.horse} top ${N} finish`, match: `${r.time} ${r.course}`, ts: Date.parse(r.start) / 1000 },
      };
    };
    const winH = races.flatMap(r => r.order.filter(x => x.rating === 'A' && x.dec && x.dec <= MAX_WIN_ODDS).map(x => ({ r, x }))).sort((a, b) => b.x.edge - a.x.edge).slice(0, MAX_RACING);
    const topH = races.flatMap(r => r.order.filter(x => x.top && x.placeDec >= 1.3 && r.terms.frac >= 0.2).map(x => ({ r, x }))).sort((a, b) => b.x.placeValue - a.x.placeValue).slice(0, MAX_PLACE);
    // NBA: BetLab's chance (model blended 40/60 with the price) beats the price by 4%+, odds 1.50 to 3.50, one bet a game, up to 4 a day
    for (const { g, m } of (window.__nbaVal || []).filter(({ g, m }) => m.ok !== false && g.ts < Date.now() / 1000 + 20 * 3600 && m.edge >= 0.04 && m.odds >= 1.5 && m.odds <= 3.5).filter((x, i, a) => a.findIndex(y => y.g.id === x.g.id) === i).slice(0, MAX_NBA))
      out.push({ id: `${today}-b-${g.id}-${m.id}`, day: today, sport: 'basketball', ts: g.ts, league: 'NBA', match: `${g.away} @ ${g.home}`, bet: m.label, odds: +m.odds.toFixed(2), book: m.book, stake: STAKE, status: 'pending',
        why: [`BetLab gives it ${Math.round(m.p * 100)}%, the ${m.book} price says ${Math.round(100 / m.odds)}%`, `BetLab expects ${g.away} ${Math.round(g.pa)}-${Math.round(g.ph)} ${g.home}`],
        leg: { kind: 'nba', id: g.id, mid: m.id, label: m.label, home: g.home, away: g.away, match: `${g.away} @ ${g.home}`, ts: g.ts } });
    for (const { r, x } of winH) out.push(rp(r, x, 'win'));
    for (const { r, x } of topH) out.push(rp(r, x, 'place'));
    return out;
  }, { today, MAX_FOOTBALL, MAX_PER_MATCH, MAX_RACING, MAX_PLACE, MAX_WIN_ODDS, MAX_NBA, STAKE });
  const pickedAt = new Date().toISOString();
  const added = picks.filter(p => !ledger.picks.some(x => x.id === p.id || (x.day === today && x.match === p.match && x.bet === p.bet) || (p.sport === 'basketball' && x.leg?.kind === 'nba' && x.leg.id === p.leg.id)));
  for (const p of added) ledger.picks.push({ ...p, pickedAt, rules: RULES });
  ledger.days[today] = { ...(ledger.days[today] || {}), pickedAt: ledger.days[today]?.pickedAt || pickedAt, n: ledger.picks.filter(p => p.day === today).length, scan: status, rules: RULES };
  ledger.started = ledger.started || today;
  console.log('picked', picks.map(p => `${p.match}: ${p.bet} @${p.odds}`));
}

ledger.updated = new Date().toISOString();
fs.writeFileSync(FILE, JSON.stringify(ledger));
await browser.close(); server.close();
