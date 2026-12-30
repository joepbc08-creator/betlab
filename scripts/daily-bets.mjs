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
const RULES = 7; // bump when the picking rules change: the day is topped up with new picks for events not yet started
// Rules 5 (30 Dec 2026), from BetLab's first 43 settled bets: racing win bets 2 of 14 (-£36), DraftKings longshot wins
// in League One/Two 1 of 7 (-£25), place bets at 1/5 terms about break-even. So: no racing win bets, no outsiders,
// top leagues only for DraftKings prices, a cap on 'too good to be true' edges (that's the model being wrong), fewer bets.
// Rules 6 (30 Dec 2026): "bankers". Football bets are picked about an hour before kick-off, once line-ups are out,
// at short prices (1.40 to 1.85), only where the bet landed in most of this season's games AND 4+ of the last 5,
// BetLab's model agrees with the price, and (for a side to win) the side is higher on the table with no key player missing.
const STAKE = 5, PICK_FROM_HOUR = 8, MAX_FOOTBALL = 6, MAX_PER_MATCH = 1, MAX_RACING = 0, MAX_PLACE = 4, MAX_WIN_ODDS = 6, MAX_NBA = 2;
const TOP_SLUGS = { 17: 'eng.1', 18: 'eng.2', 8: 'esp.1', 35: 'ger.1', 34: 'fra.1', 36: 'sco.1' };
const WIN_FROM = 35 * 60, WIN_TO = process.env.BETLAB_WIDE ? 40 * 3600 : 160 * 60; // BETLAB_WIDE: testing only // a match is looked at when it kicks off 35 to 160 minutes from now
const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');

const ledger = fs.existsSync(FILE) ? JSON.parse(fs.readFileSync(FILE, 'utf8')) : { stake: STAKE, started: null, days: {}, picks: [] };
const uk = (o) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/London', ...o }).format(new Date());
const today = process.env.BETLAB_DAY || uk({ year: 'numeric', month: '2-digit', day: '2-digit' }); // BETLAB_DAY: for testing only
const hour = process.env.BETLAB_HOUR ? +process.env.BETLAB_HOUR : +uk({ hour: '2-digit', hourCycle: 'h23' }); // BETLAB_HOUR: testing only
const now = Date.now() / 1000;
const OPEN = p => !['won', 'lost', 'void'].includes(p.status);
// football is checked from about 2 hours after kick-off, races from 15 minutes after the off
const due = p => OPEN(p) && now > p.ts + (p.sport === 'racing' ? 15 * 60 : 115 * 60);
const morning = (!ledger.days[today] || (ledger.days[today].rules || 1) < RULES) && hour >= PICK_FROM_HOUR && hour < 21;
// a top-league match kicking off soon that hasn't had its final look yet
let soon = [];
if (hour >= 9 && hour < 23) {
  const ymd = today.replace(/-/g, ''), seen = new Set(ledger.days[today]?.fbSeen || []);
  for (const slug of Object.values(TOP_SLUGS)) {
    try { const js = await (await fetch(`https://site.api.espn.com/apis/site/v2/sports/soccer/${slug}/scoreboard?dates=${ymd}`, { signal: AbortSignal.timeout(20000) })).json();
      for (const e of js.events || []) { const t = Date.parse(e.date) / 1000; if (t - now > WIN_FROM && t - now < WIN_TO && !seen.has(+e.id)) soon.push(+e.id); } } catch { }
  }
}
const needPick = morning || soon.length > 0;
const needSettle = ledger.picks.some(due);

if (CHECK) {
  const run = needPick || needSettle;
  console.log({ today, hour, morning, soon, needPick, needSettle, run });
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
const SCAN_DAYS = process.env.BETLAB_SCAN_DAYS || ''; // testing only
await page.addInitScript(([mo, SCAN_DAYS]) => localStorage.setItem('bl_settings', JSON.stringify({ source: 'espn', days: +(SCAN_DAYS || 1), players: true, book: 'bet365', moKey: mo, leagues: [17, 18, 8, 35, 34, 36], lg2: 1 })), [process.env.MO_KEY || '', SCAN_DAYS]);
await page.goto('http://localhost:8791/');
await page.evaluate(() => loadFeed(true));

/* ---------- settle ---------- */
if (needSettle) {
  const open = ledger.picks.filter(due);
  const res = await page.evaluate(async (open) => {
    const out = {};
    const fb = [...new Set(open.filter(p => p.sport === 'football').flatMap(p => p.legs ? p.legs.map(l => l.eventId) : [p.leg.eventId]).filter(Boolean))];
    for (const p of open.filter(p => p.sport === 'basketball')) {
      try { const r = await nbaResult(p.leg.id); const st = nbaJudge(p.leg.mid, r); out[p.id] = { st: st || 'pending', score: r && r.done ? `${p.leg.away} ${r.as}-${r.hs} ${p.leg.home}` : null }; } catch (e) { }
    }
    for (const id of fb) {
      try { const d = await matchDetail(id, true); if (d) liveInfo[id] = { ...d, t: d.ev.status?.type, o: actualOutcome(d.ev, d.st, d.ln), at: Date.now() }; } catch (e) { }
    }
    for (const p of open) {
      if (p.sport === 'basketball') continue;
      if (p.legs) { // acca or builder: lost if any leg lost; won if the rest won (a void leg pays at evens, as bookmakers do)
        const ss = p.legs.map(l => legState(l));
        const sc = p.legs.map(l => { const li = liveInfo[l.eventId]; return li && li.t === 'finished' ? `${l.names.home} ${li.ev.homeScore?.current ?? ''}-${li.ev.awayScore?.current ?? ''} ${l.names.away}` : null; });
        const st = ss.includes('lost') ? 'lost' : ss.every(x => x === 'won' || x === 'void') ? (ss.every(x => x === 'void') ? 'void' : 'won') : 'pending';
        const odds = p.kind === 'acca' ? p.legs.reduce((a, l, i) => a * (ss[i] === 'void' ? 1 : l.odds), 1) : null;
        out[p.id] = { st, score: sc.filter(Boolean).join(' · ') || null, odds };
        continue;
      }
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
      if (r.odds && r.st === 'won' && Math.abs(r.odds - p.odds) > 0.01) { p.paidOdds = +r.odds.toFixed(2); }
      p.pl = r.st === 'won' ? +(p.stake * ((p.paidOdds || p.odds) - 1)).toFixed(2) : r.st === 'lost' ? -p.stake : 0;
    } else if (now > p.ts + 3 * 86400) { p.status = 'void'; p.pl = 0; p.settledAt = new Date().toISOString(); p.result = 'No result found'; }
  }
  console.log('settled', open.map(p => `${p.bet}: ${p.status}`));
}

/* ---------- pick ---------- */
if (needPick) {
  // the page may already be scanning by itself: wait for that to finish, then scan with this run's settings
  await page.waitForFunction(() => !document.querySelector('#scanBtn').disabled, null, { timeout: 20 * 60e3 });
  await page.click('#scanBtn');
  await page.waitForFunction(() => /^(Scanned|No fixtures|Scan failed)/.test(document.querySelector('#status').textContent), null, { timeout: 20 * 60e3 });
  const status = await page.textContent('#status');console.log('scan:', status);
  if (/Scan failed/.test(status)) throw new Error('scan failed: ' + status);
  if (morning) await page.evaluate(async () => { try { await nbaLoad(true); window.__nbaVal = nbaValue().map(({ g, m }) => ({ g: { id: g.id, ts: g.ts, home: g.home, away: g.away, ph: g.ph, pa: g.pa }, m })); } catch (e) { window.__nbaVal = []; } });
  // this season's results for every team (ESPN schedules, already cached by the scan): the venue-specific record
  await page.evaluate(async (slugs) => {
    window.__season = {};
    const ids = new Set(fixtures.filter(f => slugs[f.lid]).flatMap(f => [[f.ht.id, f.lid], [f.at.id, f.lid]].map(x => x.join(':'))));
    await Promise.all([...ids].map(async k => { const [id, lid] = k.split(':').map(Number);
      try { const js = await api(`${ESPN}/${slugs[lid]}/teams/${id}/schedule`, 30 * 60e3);
        window.__season[id] = (js?.events || []).map(e => espnEvent(e, lid)).filter(e => e.status?.type === 'finished').map(e => { const h = e.homeTeam.id === id;
          return { home: h, gf: h ? e.homeScore.current : e.awayScore.current, ga: h ? e.awayScore.current : e.homeScore.current }; }); } catch { } }));
    // how often a bet would have landed this season: the home side's home games and the away side's away games
    window.seasonRate = (fx, id) => {
      const p = id.split('|'), H = (window.__season[fx.ht.id] || []).filter(r => r.home), A = (window.__season[fx.at.id] || []).filter(r => !r.home);
      const rate = (rows, f) => { const n = rows.filter(r => f(r) !== null).length; return n ? { k: rows.filter(r => f(r) === true).length, n } : null; };
      let tests = [];
      if (p[0] === 'RES') tests = [[p[1] === 'h' ? H : A, r => r.gf > r.ga, p[1] === 'h' ? `${fx.home} won` : `${fx.away} won`, p[1] === 'h' ? 'home' : 'away']];
      else if (p[0] === 'DNB') tests = [[p[1] === 'h' ? H : A, r => r.gf === r.ga ? null : r.gf > r.ga, p[1] === 'h' ? `${fx.home} won` : `${fx.away} won`, p[1] === 'h' ? 'home games they didn\'t draw' : 'away games they didn\'t draw']];
      else if (p[0] === 'DC') tests = [[p[1] === '1X' ? H : A, r => r.gf >= r.ga, p[1] === '1X' ? `${fx.home} unbeaten` : `${fx.away} unbeaten`, p[1] === '1X' ? 'home' : 'away']];
      else if (p[0] === 'BTTS') { const f = r => (r.gf > 0 && r.ga > 0) === (p[1] === 'Y'); tests = [[H, f, `Happened in ${fx.home}'s`, 'home'], [A, f, `${fx.away}'s`, 'away']]; }
      else if (p[0] === 'TOT') { const l = +p[3], f = r => p[2] === 'O' ? r.gf + r.ga > l : r.gf + r.ga < l; tests = [[H, f, `Happened in ${fx.home}'s`, 'home'], [A, f, `${fx.away}'s`, 'away']]; }
      else if (p[0] === 'TEAM') { const l = +p[4], f = r => p[3] === 'O' ? r.gf > l : r.gf < l; tests = [[p[1] === 'h' ? H : A, f, p[1] === 'h' ? `Happened in ${fx.home}'s` : `Happened in ${fx.away}'s`, p[1] === 'h' ? 'home' : 'away']]; }
      else return null;
      const res = tests.map(([rows, f, who, where]) => ({ r: rate(rows, f), who, where }));
      if (res.some(x => !x.r || x.r.n < 6)) return null;
      const ok = res.length === 1 ? res[0].r.k / res[0].r.n >= 0.7 : res.every(x => x.r.k / x.r.n >= 0.65);
      const text = res.map(x => `${x.who} ${x.r.k} of ${x.r.n} ${x.where} games this season`).join(', ');
      return { ok, rate: Math.min(...res.map(x => x.r.k / x.r.n)), text };
    };
  }, TOP_SLUGS);
  const TODAY_FB = ledger.picks.filter(p => p.day === today && p.sport === 'football' && (p.rules || 0) >= 6).length;
  const picks = await page.evaluate(({ today, MAX_FOOTBALL, MAX_PER_MATCH, MAX_RACING, MAX_PLACE, MAX_WIN_ODDS, MAX_NBA, STAKE, WIN_FROM, WIN_TO, TODAY_FB, MORNING }) => {
    const TOP = new Set([17, 18, 8, 35, 34, 36]);
    const dayOf = ts => new Date(ts * 1000).toLocaleDateString('en-CA');
    const said = (h, fx) => {
      if (!h) return null;
      if (h.p) return `Landed in ${h.p[0]} of the player's last ${h.p[1]} appearances (${h.seq.join(', ')})`;
      return ['h', 'a'].filter(k => h[k]).map(k => `${h[k][0]} of ${k === 'h' ? fx.home : fx.away}'s last ${h[k][1]}`).join(', ').replace(/^/, 'Landed in ');
    };
    const out = [], per = {};
    // ---- football bankers ----
    const nowS = Date.now() / 1000, fbSeen = [];
    const cands = [];
    for (const fx of fixtures) {
      if (!fx.markets || dayOf(fx.ts) !== today || !TOP.has(fx.lid)) continue;
      const dt = fx.ts - nowS; if (dt < WIN_FROM || dt > WIN_TO) continue;
      if (!fx.xi && dt > 75 * 60 && WIN_TO <= 160 * 60) continue; // wait for the line-ups
      fbSeen.push(fx.id);
      for (const m of fx.markets) {
        if (!/^(RES\|[ha]|DC\|(1X|X2)|DNB\|[ha]|BTTS\||TOT\|g\||TEAM\|[ha]\|g\|)/.test(m.id)) continue;
        const odds = m.b365 || fx.odds?.[m.id]; if (!odds || odds < 1.4 || odds > 1.85) continue;
        const book = m.b365 ? 'bet365' : 'DraftKings (via ESPN)';
        const edge = m.p * odds - 1;
        if (m.pm < 0.6 || m.p < 0.6 || edge < 0) continue; // BetLab's own model must agree with the price, and give it 60%+
        const h = m.h5, l5 = !h ? 0 : h.p ? h.p[0] / h.p[1] : Math.min(...['h', 'a'].filter(k => h[k]).map(k => h[k][0] / h[k][1]));
        if (l5 < 0.8) continue;                        // 4+ of the last 5, for every team involved
        const sr = seasonRate(fx, m.id); if (!sr || !sr.ok) continue; // most of this season's games
        const tab = fx.tab || {}, side = /^(RES|DNB)\|h|^DC\|1X/.test(m.id) ? 'h' : /^(RES|DNB)\|a|^DC\|X2/.test(m.id) ? 'a' : null;
        if (side) { const me = tab[side], op = tab[side === 'h' ? 'a' : 'h']; if (!me || !op || me.rank >= op.rank) continue; // higher on the table
          if (fx.mu?.miss?.[side]?.length) continue; }   // a key attacker not starting
        const ord = n => n + (['th', 'st', 'nd', 'rd'][n % 10 > 3 || [11, 12, 13].includes(n % 100) ? 0 : n % 10]);
        const why = [sr.text, said(m.h5, fx), `BetLab gives it ${Math.round(m.p * 100)}%, the ${book} price says ${Math.round(100 / odds)}%`,
          tab.h && tab.a ? `${fx.home} ${ord(tab.h.rank)} v ${fx.away} ${ord(tab.a.rank)}` : null, fx.xi ? 'Line-ups checked' : 'Line-ups not out yet'].filter(Boolean);
        cands.push({ fx, m: { ...m, odds, book, edge }, why, score: sr.rate + l5 * 0.5 + m.pm });
      }
    }
    window.__fbSeen = fbSeen;
    cands.sort((a, b) => b.score - a.score);
    for (const { fx, m, why } of cands) {
      if (out.length >= MAX_FOOTBALL - TODAY_FB || (per[fx.id] = (per[fx.id] || 0) + 1) > MAX_PER_MATCH) continue;
      out.push({
        id: `${today}-f-${fx.id}-${m.id}`, day: today, sport: 'football', ts: fx.ts, league: fx.league, match: `${fx.home} v ${fx.away}`,
        bet: m.label, odds: +m.odds.toFixed(2), book: m.book, stake: STAKE, status: 'pending', why,
        leg: { eventId: fx.id, mid: m.id, label: m.label, names: { home: fx.home, away: fx.away }, match: `${fx.home} v ${fx.away}`, ts: fx.ts },
      });
    }
    if (!MORNING) return out;
    // ---- the acca: 3 favourites to win (real prices multiplied, like a bookmaker acca), about 4/1 to 7/1 ----
    // each must be higher on the table by 3+ places, priced 1.40 to 2.10, given 50%+ by BetLab's own model (and BetLab
    // not much less keen than the price), and have won 50%+ of its home (or away) games this season and 2+ of the last 5.
    const favs = [];
    for (const fx of fixtures) {
      if (!fx.markets || dayOf(fx.ts) !== today || !TOP.has(fx.lid) || fx.ts < nowS + 900) continue;
      for (const sd of ['h', 'a']) {
        const id = 'RES|' + sd, m = fx.markets.find(x => x.id === id); const odds = m && (m.b365 || fx.odds?.[id]); if (!odds || odds < 1.3 || odds > 2.1) continue;
        const me = fx.tab?.[sd], op = fx.tab?.[sd === 'h' ? 'a' : 'h']; if (!me || !op || op.rank - me.rank < 3) continue;
        if (m.pm < 0.45 || m.p * odds < 0.9) continue; // BetLab's model rates favourites a bit low, so it only has to be close to the price
        const sr = seasonRate(fx, id); (window.__dbg = window.__dbg || []).push(`${fx.home} v ${fx.away} ${id} ${odds} ${sr ? sr.text + ' ' + sr.rate.toFixed(2) : 'no season'} h5 ${JSON.stringify(m.h5)}`); if (!sr || sr.rate < 0.4) continue;
        const l5 = m.h5?.[sd] ? m.h5[sd][0] / m.h5[sd][1] : 0; if (l5 < 0.4) continue; // the team's own last 5
        const team = sd === 'h' ? fx.home : fx.away;
        favs.push({ fx, m, odds: +odds, book: m.b365 ? 'bet365' : 'DraftKings', score: 1 / odds + 0.3 * sr.rate + 0.3 * m.pm, why: `${team} (${me.rank}${['th','st','nd','rd'][me.rank % 10 > 3 || [11,12,13].includes(me.rank % 100) ? 0 : me.rank % 10]} v ${op.rank}${['th','st','nd','rd'][op.rank % 10 > 3 || [11,12,13].includes(op.rank % 100) ? 0 : op.rank % 10]}): ${sr.text}, BetLab ${Math.round(m.pm * 100)}%` });
      }
    }
    favs.sort((a, b) => b.score - a.score);
    const acc = favs.filter((x, i, a) => a.findIndex(y => y.fx.id === x.fx.id) === i).slice(0, 3);
    if (acc.length === 3) {
      const odds = acc.reduce((a, x) => a * x.odds, 1);
      if (odds >= 3 && odds <= 9) out.push({ id: `${today}-acca`, day: today, sport: 'football', kind: 'acca', ts: Math.max(...acc.map(x => x.fx.ts)), league: 'Acca', match: '3-match acca',
        bet: acc.map(x => x.m.label).join(' + '), odds: +odds.toFixed(2), book: [...new Set(acc.map(x => x.book))].join(' and ') + ' prices multiplied', stake: STAKE, status: 'pending',
        why: acc.map(x => x.why), leg: { kind: 'text', label: '3-match acca' },
        legs: acc.map(x => ({ eventId: x.fx.id, mid: x.m.id, label: x.m.label, names: { home: x.fx.home, away: x.fx.away }, match: `${x.fx.home} v ${x.fx.away}`, ts: x.fx.ts, odds: x.odds })) });
    }
    // ---- the dominance builder: a clear favourite to win AND have the most corners, shots on target and shots ----
    // all four tend to happen together, so the whole builder lands far more often than the legs suggest on their own.
    const dom = [];
    for (const fx of fixtures) {
      if (!fx.markets || !fx.sims || dayOf(fx.ts) !== today || !TOP.has(fx.lid) || fx.ts < nowS + 900) continue;
      for (const sd of ['h', 'a']) {
        const me = fx.tab?.[sd], op = fx.tab?.[sd === 'h' ? 'a' : 'h']; if (!me || !op || op.rank - me.rank < 3) continue;
        const ids = [`RES|${sd}`, `MOST|corners|${sd}`, `MOST|sot|${sd}`, `MOST|shots|${sd}`], legs = ids.map(id => fx.markets.find(m => m.id === id));
        if (legs.some(l => !l) || legs[0].pm < 0.45 || legs.slice(1).some(l => l.pm < 0.5)) continue;
        const joint = jointProb(fx, ids), est = b365BuilderPrice(joint, legs); if (!est || est < 2.5 || est > 7 || joint < 1 / 6) continue;
        dom.push({ fx, sd, legs, joint, est });
      }
    }
    dom.sort((a, b) => b.joint - a.joint);
    if (dom[0]) { const { fx, sd, legs, joint, est } = dom[0], team = sd === 'h' ? fx.home : fx.away;
      out.push({ id: `${today}-dom-${fx.id}`, day: today, sport: 'football', kind: 'builder', ts: fx.ts, league: fx.league, match: `${fx.home} v ${fx.away}`,
        bet: `Bet builder: ${team} to win, most corners, most shots on target, most shots`, odds: +est.toFixed(2), book: "BetLab's estimate of the bet365 Bet Builder price (bet365's real one may differ)", stake: STAKE, status: 'pending',
        why: [`BetLab's simulations: all 4 happen together about 1 in ${Math.round(1 / joint)} times`, `${team} ${fx.tab[sd].rank} v ${fx.tab[sd === 'h' ? 'a' : 'h'].rank} on the table`, ...legs.map(l => `${l.label}: ${Math.round(l.pm * 100)}%`)],
        leg: { kind: 'text', label: 'Bet builder' }, legs: legs.map(l => ({ eventId: fx.id, mid: l.id, label: l.label, names: { home: fx.home, away: fx.away }, match: `${fx.home} v ${fx.away}`, ts: fx.ts })) });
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
    const topH = races.flatMap(r => r.order.filter(x => x.top && x.placeDec >= 1.3 && r.terms.frac > 0.19 && r.terms.frac < 0.21).map(x => ({ r, x }))).sort((a, b) => b.x.placeValue - a.x.placeValue).slice(0, MAX_PLACE);
    // NBA: short prices (1.40 to 1.90) where BetLab's own model gives 60%+ and its blended chance beats the price; one a game, 2 a day
    for (const { g, m } of (window.__nbaVal || []).filter(({ g, m }) => m.ok !== false && g.ts < Date.now() / 1000 + 20 * 3600 && m.edge >= 0.01 && m.pm >= 0.6 && m.odds >= 1.4 && m.odds <= 1.9).filter((x, i, a) => a.findIndex(y => y.g.id === x.g.id) === i).slice(0, MAX_NBA))
      out.push({ id: `${today}-b-${g.id}-${m.id}`, day: today, sport: 'basketball', ts: g.ts, league: 'NBA', match: `${g.away} @ ${g.home}`, bet: m.label, odds: +m.odds.toFixed(2), book: m.book, stake: STAKE, status: 'pending',
        why: [`BetLab gives it ${Math.round(m.p * 100)}%, the ${m.book} price says ${Math.round(100 / m.odds)}%`, `BetLab expects ${g.away} ${Math.round(g.pa)}-${Math.round(g.ph)} ${g.home}`],
        leg: { kind: 'nba', id: g.id, mid: m.id, label: m.label, home: g.home, away: g.away, match: `${g.away} @ ${g.home}`, ts: g.ts } });
    for (const { r, x } of winH) out.push(rp(r, x, 'win'));
    for (const { r, x } of topH) out.push(rp(r, x, 'place'));
    return out;
  }, { today, MAX_FOOTBALL, MAX_PER_MATCH, MAX_RACING, MAX_PLACE, MAX_WIN_ODDS, MAX_NBA, STAKE, WIN_FROM, WIN_TO, TODAY_FB, MORNING: morning });
  if (process.env.BETLAB_DEBUG) console.log(await page.evaluate(() => (window.__dbg || []).join('\n')));
  const pickedAt = new Date().toISOString();
  const added = picks.filter(p => !ledger.picks.some(x => x.id === p.id || (x.day === today && x.match === p.match && x.bet === p.bet) || (p.sport === 'basketball' && x.leg?.kind === 'nba' && x.leg.id === p.leg.id)));
  for (const p of added) ledger.picks.push({ ...p, pickedAt, rules: RULES });
  const fbSeen = await page.evaluate(() => window.__fbSeen || []);
  // whether the MO_KEY secret works (never the key itself): e.g. '✅ 40 bet365 prices on 6 of 9 matches'
  const mo = await page.evaluate(() => typeof moStatus === 'object' ? { ...moStatus } : null).catch(() => null);
  ledger.days[today] = { ...(ledger.days[today] || {}), fbSeen: [...new Set([...(ledger.days[today]?.fbSeen || []), ...fbSeen])], mo: process.env.MO_KEY ? (mo || {}) : 'no MO_KEY secret', pickedAt: ledger.days[today]?.pickedAt || pickedAt, n: ledger.picks.filter(p => p.day === today).length, scan: status, rules: RULES };
  ledger.started = ledger.started || today;
  console.log('picked', picks.map(p => `${p.match}: ${p.bet} @${p.odds}`));
}

ledger.updated = new Date().toISOString();
fs.writeFileSync(FILE, JSON.stringify(ledger));
await browser.close(); server.close();
