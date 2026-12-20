// Collects tipster tips and horse-racing cards into JSON files for BetLab.
// Runs on a schedule in GitHub Actions (see .github/workflows/fetch-data.yml).
// Usage: node scripts/fetch-data.mjs <output-folder>     Node 20+, no dependencies.
import fs from 'node:fs';
import path from 'node:path';

const OUT = process.argv[2] || 'out';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const sources = {};

async function get(url, tries = 2) {
  for (let i = 0; ; i++) {
    try {
      const r = await fetch(url, { headers: { 'User-Agent': UA, 'Accept-Language': 'en-GB,en;q=0.9', Accept: 'text/html,application/json' }, signal: AbortSignal.timeout(25000) });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      return await r.text();
    } catch (e) {
      if (i >= tries) throw new Error(`${e.message} ${url}`);
      await new Promise(r => setTimeout(r, 1500 * (i + 1)));
    }
  }
}
async function pool(items, n, fn) {
  const out = []; let i = 0;
  await Promise.all(Array.from({ length: n }, async () => { while (i < items.length) { const k = i++; out[k] = await fn(items[k]).catch(e => ({ error: e.message })); } }));
  return out;
}
const nextData = html => { const m = html.match(/<script id="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/); return m ? JSON.parse(m[1]) : null; };
const ENT = { '&nbsp;': ' ', '&amp;': '&', '&quot;': '"', '&#39;': "'", '&#039;': "'", '&rsquo;': "'", '&lsquo;': "'", '&#8217;': "'", '&#8216;': "'", '&ldquo;': '"', '&rdquo;': '"', '&#8220;': '"', '&#8221;': '"', '&ndash;': '-', '&mdash;': '-', '&#8211;': '-', '&#8212;': '-', '&pound;': '£', '&hellip;': '...' };
const text = h => String(h || '').replace(/<br\s*\/?>|<\/p>|<\/li>/gi, ' ').replace(/<[^>]+>/g, '').replace(/&[#a-z0-9]+;/gi, e => ENT[e.toLowerCase()] ?? ' ').replace(/\s+/g, ' ').trim();
// Short excerpts only: the full write-up stays on the tipster's site, linked from each tip.
const excerpt = (h, n = 280) => { const t = text(h); return t.length > n ? t.slice(0, n).replace(/\s\S*$/, '') + '…' : t; };
const iso = s => { if (!s) return null; const d = typeof s === 'number' ? new Date(s * 1000) : new Date(String(s).replace(' ', 'T') + (/[zZ+]/.test(s) ? '' : 'Z')); return isNaN(d) ? null : d.toISOString(); };

/* ---------------- Freesupertips ---------------- */
async function freesupertips() {
  const pages = ['football-tips', 'accumulator-tips', 'bet-builder-tips', 'both-teams-to-score-tips', 'horse-racing-tips', 'predictions'];
  const tips = [], seen = new Set();
  for (const p of pages) {
    let nd; try { nd = nextData(await get(`https://www.freesupertips.com/${p}/`)); } catch (e) { continue; }
    let list = nd?.props?.pageProps?.responses?.tips;
    if (list && !Array.isArray(list)) list = list.tips || list.data || [];
    for (const t of list || []) {
      if (seen.has(t.id)) continue; seen.add(t.id);
      const sport = (t.sport?.[0]?.slug || '').includes('racing') ? 'racing' : 'football';
      const bt = t.betslipTableData || {};
      const bk = (bt.bookmakers || [])[0];
      tips.push({
        src: 'Freesupertips', id: 'fst' + t.id, title: text(t.title), kind: text(t.type?.[0]?.name || ''), sport,
        start: iso(t.start), odds: Number(bt.odds) || null, fractional: bt.oddsFractional || null, bookie: bk?.name || null,
        url: 'https://www.freesupertips.com' + (t.url || ''),
        legs: (t.legs || []).map(l => ({ event: text(l.name), start: iso(l.start), selection: text(l.textOne), detail: text(l.textTwo), teams: (l.teams || []).map(x => x.name), reason: excerpt(l.reasoning?.description) })),
      });
    }
  }
  return tips;
}

/* ---------------- Freesupertips match previews (bet365 prices per match) ---------------- */
async function fstPredictions() {
  const idx = await get('https://www.freesupertips.com/predictions/');
  const links = [...new Set([...idx.matchAll(/href="(\/predictions\/[a-z0-9-]+-predictions-betting-tips-match-previews\/)"/g)].map(m => m[1]))].slice(0, 60);
  const pages = await pool(links, 4, async l => {
    const ps = nextData(await get('https://www.freesupertips.com' + l))?.props?.pageProps?.responses?.predictionsSingle;
    const e = Array.isArray(ps) ? ps[0] : ps; if (!e) return [];
    const teams = e.teams || [], H = teams.find(t => t.homeAway === 'home')?.name, A = teams.find(t => t.homeAway === 'away')?.name;
    const event = text(e.title).replace(/\s*Predictions?$/i, ''), start = iso(e.start), comp = e.competition?.[0]?.name || e.competition?.name || null;
    return (e.tips || []).filter(t => Number(t.odds) > 1 && t.textOne).map((t, i) => {
      const bk = (t.betslipTableData?.bookmakers || [])[0];
      return {
        src: 'Freesupertips', id: `fstp${e.id}_${i}`, title: text(t.textOne), kind: 'Match preview', sport: 'football', start, competition: comp,
        odds: +Number(t.odds).toFixed(2), fractional: t.oddsFractional || null, bookie: bk?.name || 'bet365', confidence: Number(t.confidence) || null,
        url: 'https://www.freesupertips.com' + l,
        legs: [{ event, start, home: H, away: A, marketName: text(t.title), selection: text(t.textOne), odds: +Number(t.odds).toFixed(2), reason: excerpt(t.reasoning?.description ?? t.reasoning) }],
      };
    });
  });
  return pages.filter(Array.isArray).flat();
}

/* ---------------- Andy's Bet Club (Nuxt payload) ---------------- */
function nuxtPayload(html) {
  const m = [...html.matchAll(/<script[^>]*>(\[\{"data"[\s\S]*?)<\/script>/g)][0];
  if (!m) return null;
  const a = JSON.parse(m[1]); const memo = new Map();
  const WRAP = new Set(['ShallowReactive', 'Reactive', 'Ref', 'ShallowRef', 'EmptyRef', 'EmptyShallowRef', 'Set', 'Map', 'Date', 'NuxtError', 'Skip']);
  const h = i => {
    if (memo.has(i)) return memo.get(i);
    const v = a[i]; let r;
    if (Array.isArray(v)) {
      if (typeof v[0] === 'string' && WRAP.has(v[0])) r = typeof v[1] === 'number' ? h(v[1]) : null;
      else { r = []; memo.set(i, r); for (const x of v) r.push(typeof x === 'number' ? h(x) : x); }
    } else if (v && typeof v === 'object') { r = {}; memo.set(i, r); for (const k in v) r[k] = typeof v[k] === 'number' ? h(v[k]) : v[k]; }
    else r = v;
    memo.set(i, r); return r;
  };
  return h(0);
}
async function andysbetclub() {
  const pages = ['tips/football', 'tips/football/bet-builder', 'tips/football/accumulator', 'tips/football/bet-of-the-day', 'tips/horse-racing', 'tips/horse-racing/each-way', 'tips/horse-racing/nap-of-the-day'];
  const tips = [], seen = new Set();
  for (const p of pages) {
    let root; try { root = nuxtPayload(await get(`https://andysbetclub.co.uk/${p}/`)); } catch (e) { continue; }
    const data = root?.data || {};
    for (const k in data) {
      if (!k.startsWith('tips-hub-initial')) continue;
      for (const t of data[k]?.response?.data || []) {
        if (seen.has(t.id)) continue; seen.add(t.id);
        const st = t.sport_type?.type || '';
        const legs = (t.tips || []).map(x => ({
          event: text(x.event_name), start: iso(x.event_start_time), market: x.market_type || '', marketName: text(x.market_name), selection: text(x.selection_name),
          title: text(x.title), odds: Number(x.odds?.decimal) || null, reason: excerpt(x.research),
          home: x.extra?.home_team_name || null, away: x.extra?.away_team_name || null, competition: x.extra?.competition_name || null, player: x.extra?.related_player_name || null,
        }));
        const total = Number(t.odds?.decimal || t.total_odds?.decimal || t.combined_odds?.decimal) || (legs.length && legs.every(l => l.odds) ? +legs.reduce((s, l) => s * l.odds, 1).toFixed(2) : null);
        tips.push({
          src: "Andy's Bet Club", id: 'abc' + t.id, title: text(t.title), kind: text(t.bet_type?.title || ''), sport: /horse|racing/.test(st) ? 'racing' : st === 'soccer' ? 'football' : st,
          start: legs.map(l => l.start).filter(Boolean).sort()[0] || null, odds: total, bookie: t.bookmaker?.name || null, expert: t.expert_name || null,
          narrative: text(t.bet_narrative), url: `https://andysbetclub.co.uk/${p}/`, legs,
        });
      }
    }
  }
  return tips.filter(t => t.sport === 'football' || t.sport === 'racing');
}

/* ---------------- Andy's Bet Club match pages (one page per fixture, priced single tips) ---------------- */
async function abcMatchTips() {
  const links = new Set();
  for (const p of ['football-fixtures/', 'tips/football/']) {
    try { for (const m of (await get('https://andysbetclub.co.uk/' + p)).matchAll(/\/football-fixtures\/[a-z0-9-]+-v-[a-z0-9-]+-\d{8}\//g)) links.add(m[0]); } catch (e) { }
  }
  const pages = await pool([...links].slice(0, 60), 4, async l => {
    const d = nuxtPayload(await get('https://andysbetclub.co.uk' + l + 'tips/'))?.data || {};
    const k = Object.keys(d).find(k => k.startsWith('page-match-centre-tips')); const list = d[k]?.tips || [];
    return list.flatMap(t => (t.tips?.length ? t.tips : [t]).map(x => ({ t, x }))).filter(({ x }) => Number(x.odds?.decimal) > 1).map(({ t, x }) => ({
      src: "Andy's Bet Club", id: 'abcm' + (x.id || t.id), title: text(x.title || t.title), kind: 'Match tip', sport: 'football', start: iso(x.event_start_time), odds: Number(x.odds.decimal),
      bookie: t.bookmaker?.name || null, url: 'https://andysbetclub.co.uk' + l + 'tips/', // the match pages don't say which bookmaker the price is from
      legs: [{ event: text(x.event_name), start: iso(x.event_start_time), market: x.market_type || '', marketName: text(x.market_name), selection: text(x.selection_name), title: text(x.title),
        odds: Number(x.odds.decimal), reason: excerpt(x.research), home: x.extra?.home_team_name || null, away: x.extra?.away_team_name || null, competition: x.extra?.competition_name || null, player: x.extra?.related_player_name || null }],
    }));
  });
  return pages.filter(Array.isArray).flat();
}

/* ---------------- Sporting Life racecards ---------------- */
const UKIRE = new Set(['ENG', 'SCO', 'WAL', 'IRE', 'EIRE', 'IRL', 'GB', 'NI', 'UK']);
async function sportingLife() {
  // Sporting Life lists the current day's cards; the schedule picks up the next day after midnight.
  const links = [];
  {
    const nd = nextData(await get('https://www.sportinglife.com/racing/racecards'));
    const slug = x => String(x || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
    // the page only links featured races, so build every race's link from the meeting list
    for (const m of nd?.props?.pageProps?.meetings || []) {
      if (!UKIRE.has(String(m.meeting_summary?.course?.country?.short_name).toUpperCase())) continue;
      const day = m.meeting_summary.date;
      for (const r of m.races || []) {
        const id = r.race_summary_reference?.id; if (!id) continue;
        const l = `/racing/racecards/${day}/${slug(r.course_name || m.meeting_summary.course.name)}/racecard/${id}/${slug(r.name) || 'race'}`;
        if (!links.includes(l)) links.push(l);
      }
    }
  }
  const races = await pool(links, 4, async link => {
    const pp = nextData(await get('https://www.sportinglife.com' + link))?.props?.pageProps;
    const r = pp?.race; if (!r) return null; const s = r.race_summary || {};
    const verdictTop = [...String(s.verdict || '').matchAll(/<li>\s*<b>(.*?)<\/b>/g)].map(x => text(x[1]).replace(/\s*\((IRE|FR|GB|USA|GER|NZ|AUS)\)\s*$/i, ''));
    return {
      id: s.race_summary_reference?.id, url: 'https://www.sportinglife.com' + link, course: s.course_name, date: s.date, time: s.time,
      start: s.date && s.time ? new Date(`${s.date}T${s.time}:00${ukOffset(s.date)}`).toISOString() : null,
      name: s.name, distance: s.distance, cls: s.race_class, going: s.going, handicap: !!s.has_handicap, stage: s.race_stage,
      runners: s.ride_count, places: r.number_of_placed_rides || null, verdict: excerpt(s.verdict, 500), verdictTop,
      forecast: r.betting_forecast || null,
      rides: (r.rides || []).map(x => ({
        no: x.cloth_number, horse: x.horse?.name, age: x.horse?.age, form: x.horse?.formsummary?.display_text || '', lastRan: x.horse?.last_ran_days ?? null,
        status: x.ride_status, pos: x.finish_position || null, or: x.official_rating || null, weight: x.handicap || null,
        jockey: x.jockey?.name || null, trainer: x.trainer?.name || null, odds: x.betting?.current_odds || null, hist: x.betting?.historical_odds || [],
        fav: !!(x.betting?.favourite && Object.keys(x.betting.favourite).length), move: x.bet_movements || null, stars: x.timeform_stars ?? null,
        comment: excerpt(x.commentary, 220), insights: (x.insights || []).map(i => i.type),
        life: x.horse_lifetime_stats?.[0] ? { runs: +x.horse_lifetime_stats[0].run_count || 0, wins: +x.horse_lifetime_stats[0].win_count || 0, places: +x.horse_lifetime_stats[0].place_count || 0 } : null,
        recent: (x.horse?.previous_results || []).filter(p => p.race_id !== s.race_summary_reference?.id).slice(0, 6).map(p => ({ date: p.date, course: p.course_shortcode, pos: p.position, of: p.runner_count, odds: p.odds, dist: p.distance, going: p.going_shortcode, cls: p.race_class })),
      })),
    };
  });
  return races.filter(r => r && !r.error && r.id);
}
// UK clock: GMT in winter, BST (UTC+1) from the last Sunday of March to the last Sunday of October.
function ukOffset(date) {
  const d = new Date(date + 'T12:00:00Z'), y = d.getUTCFullYear();
  const lastSun = m => { const x = new Date(Date.UTC(y, m + 1, 0)); x.setUTCDate(x.getUTCDate() - x.getUTCDay()); return x; };
  return d >= lastSun(2) && d < lastSun(9) ? '+01:00' : '+00:00';
}

/* ---------------- SofaScore reachability check ---------------- */
async function sofascoreProbe() {
  try { const r = await fetch('https://api.sofascore.com/api/v1/sport/football/events/live', { headers: { 'User-Agent': UA, Referer: 'https://www.sofascore.com/' }, signal: AbortSignal.timeout(15000) }); return r.status; }
  catch (e) { return String(e.message); }
}

async function run(name, fn) {
  const t = Date.now();
  try { const v = await fn(); sources[name] = { ok: true, count: v.length, ms: Date.now() - t }; return v; }
  catch (e) { sources[name] = { ok: false, error: String(e.message || e) }; return []; }
}

const [fst, fstp, abc, abcm, races, sofa] = await Promise.all([run('freesupertips', freesupertips), run('fst_previews', fstPredictions), run('andysbetclub', andysbetclub), run('abc_match_pages', abcMatchTips), run('sportinglife', sportingLife), sofascoreProbe()]);
// match-page tips repeat many hub tips: keep one copy, so one tipster isn't counted twice
const legKey = l => `${String(l.event).toLowerCase()}|${String(l.selection).toLowerCase()}|${l.market || l.marketName}`;
const abcSeen = new Set(abc.flatMap(t => t.legs.map(legKey)));
fs.mkdirSync(OUT, { recursive: true });
const updated = new Date().toISOString();
fs.writeFileSync(path.join(OUT, 'tips.json'), JSON.stringify({ updated, sources, sofascore: sofa, tips: [...fst, ...fstp, ...abc, ...abcm.filter(t => !abcSeen.has(legKey(t.legs[0])))] }));
fs.writeFileSync(path.join(OUT, 'racing.json'), JSON.stringify({ updated, races }));
console.log(JSON.stringify({ updated, sources, sofascore: sofa }, null, 1));
