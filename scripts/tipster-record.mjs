// Tipster record: saves every football tip from freesupertips and Andy's Bet Club the first
// time it is seen (always before kick-off), then settles it from ESPN results.
// Usage: node scripts/tipster-record.mjs <outDir>   (reads outDir/tips.json, keeps outDir/tipsters.json)
// Tips are never edited or deleted once saved, except to settle them.
import fs from 'node:fs';
import path from 'node:path';

const OUT = process.argv[2] || 'out';
const STAKE = 5;
const ESPN = 'https://site.api.espn.com/apis/site/v2/sports/soccer';
// "all" covers the big leagues; the rest are the lower and smaller leagues the tipsters use
const SLUGS = ['all', 'eng.1', 'eng.2', 'eng.3', 'eng.4', 'eng.5', 'sco.1', 'sco.2', 'sco.3', 'sco.4', 'esp.1', 'esp.2', 'ger.1', 'ger.2',
  'ita.1', 'ita.2', 'fra.1', 'fra.2', 'por.1', 'ned.1', 'bel.1', 'tur.1', 'gre.1', 'mar.1', 'ksa.1', 'usa.1', 'aus.1',
  'uefa.champions', 'uefa.europa', 'uefa.europa.conf', 'eng.fa', 'eng.league_cup', 'eng.trophy', 'sco.cis', 'sco.tennents', 'esp.copa_del_rey', 'ger.dfb_pokal', 'ita.coppa_italia', 'fra.coupe_de_france', 'por.taca.portugal'];

const file = path.join(OUT, 'tipsters.json');
const rec = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : { stake: STAKE, tips: [] };
rec.stake = STAKE;
const now = +process.env.TIPS_NOW || Date.now(); // TIPS_NOW only for testing
const srcKey = s => /andy/i.test(s) ? 'abc' : /supertips/i.test(s) ? 'fst' : null;

// 1. Save new tips (only ones whose first leg has not started yet)
let added = 0;
const feed = fs.existsSync(path.join(OUT, 'tips.json')) ? JSON.parse(fs.readFileSync(path.join(OUT, 'tips.json'), 'utf8')).tips || [] : [];
const have = new Set(rec.tips.map(t => t.key));
for (const t of feed) {
  const src = srcKey(t.src || '');
  if (!src || (t.sport && t.sport !== 'football') || !t.legs?.length || !(t.odds > 1)) continue;
  const starts = t.legs.map(l => Date.parse(l.start || t.start)).filter(Boolean);
  if (!starts.length || Math.min(...starts) <= now) continue;
  const key = `${src}|${t.id}|${t.legs.map(l => l.selection).join('+')}`;
  if (have.has(key)) continue;
  have.add(key); added++;
  rec.tips.push({
    key, src, id: t.id, title: t.title, kind: t.kind || '', odds: +t.odds, fractional: t.fractional || null, bookie: t.bookie || null,
    url: t.url || null, saved: new Date(now).toISOString(), start: new Date(Math.min(...starts)).toISOString(),
    last: new Date(Math.max(...starts)).toISOString(), status: 'pending',
    legs: t.legs.map(l => ({ event: l.event, start: l.start || t.start, selection: l.selection, market: l.market || null, marketName: l.marketName || null,
      title: l.title || null, home: l.home || null, away: l.away || null, teams: l.teams || null, player: l.player || null, odds: l.odds || null, state: 'pending' }))
  });
}

// 2. Settle
const norm = s => (s || '').replace(/[øØ]/g, 'o').replace(/[æÆ]/g, 'ae').replace(/ß/g, 'ss').replace(/[łŁ]/g, 'l').replace(/[đĐ]/g, 'd').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/&/g, 'and').replace(/[^a-z0-9.+ ]/g, ' ').replace(/\.(?!\d)|(?<!\d)\./g, ' ').replace(/\s+/g, ' ').trim();
const ALIAS = { 'inter milan': 'internazionale', 'sporting lisbon': 'sporting cp', 'man utd': 'manchester united', 'man united': 'manchester united',
  'man city': 'manchester city', 'spurs': 'tottenham hotspur', 'wolves': 'wolverhampton wanderers', 'nottm forest': 'nottingham forest',
  'psg': 'paris saint germain', 'atletico madrid': 'atletico madrid', 'bayern': 'bayern munich', 'qpr': 'queens park rangers',
  'west brom': 'west bromwich albion', 'athletic bilbao': 'athletic club', 'la coruna': 'deportivo la coruna', 'hearts': 'heart of midlothian', 'gladbach': 'borussia monchengladbach', 'sheff wed': 'sheffield wednesday', 'sheff utd': 'sheffield united', 'ac milan': 'ac milan', 'viseu': 'academico de viseu' };
const STOP = new Set(['fc', 'afc', 'cf', 'sc', 'ac', 'the', 'town', 'utd', 'club', 'de', 'cd', 'sv', 'fk', 'calcio', 'rovers', 'albion', 'athletic', 'county']);
const words = s => { const n = ALIAS[norm(s)] || norm(s); const all = n.split(' ').filter(w => w && w !== '+'), k = all.filter(w => !STOP.has(w)); return k.length ? k : all; };
function teamScore(a, b) { // how well name a matches team b (0..1)
  const A = words(a), B = words(b);
  if (!A.length || !B.length) return norm(a) === norm(b) ? 1 : 0;
  const eq = (w, x) => x === w || (w.length > 3 && x.startsWith(w)) || (x.length > 3 && w.startsWith(x));
  const ab = A.filter(w => B.some(x => eq(w, x))).length / A.length, ba = B.filter(x => A.some(w => eq(w, x))).length / B.length;
  return Math.max(ab, ba);
}
const ukDay = ms => new Date(ms).toLocaleDateString('en-CA', { timeZone: 'Europe/London' }).replace(/-/g, '');
const boards = new Map(), summaries = new Map();
async function getJSON(u) { for (let i = 0; i < 3; i++) { try { const r = await fetch(u); if (r.ok) return await r.json(); } catch {} await new Promise(r => setTimeout(r, 800)); } return null; }
async function eventsOn(day) {
  if (boards.has(day)) return boards.get(day);
  const map = new Map();
  for (const s of SLUGS) { const j = await getJSON(`${ESPN}/${s}/scoreboard?dates=${day}`); for (const e of j?.events || []) map.set(e.id, e); }
  boards.set(day, [...map.values()]); return boards.get(day);
}
async function findEvent(leg) {
  const t = Date.parse(leg.start);
  let home = leg.home, away = leg.away;
  if (!home && leg.teams?.length === 2) [home, away] = leg.teams;
  if (!home && leg.event) { const m = leg.event.split(/\s+(?:vs?\.?|v|-)\s+/i); if (m.length === 2) [home, away] = m; }
  if (!home) return null;
  const days = [...new Set([ukDay(t), ukDay(t - 6 * 3600e3), ukDay(t + 6 * 3600e3)])];
  let best = null, bs = 0;
  for (const d of days) for (const e of await eventsOn(d)) {
    const c = e.competitions?.[0]?.competitors || []; const h = c.find(x => x.homeAway === 'home'), a = c.find(x => x.homeAway === 'away');
    if (!h || !a) continue;
    const near = Math.abs(Date.parse(e.date) - t) < 4 * 3600e3 ? 0.2 : 0;
    const s = Math.min(teamScore(home, h.team.displayName), teamScore(away, a.team.displayName)) + near;
    if (s > bs) { bs = s; best = e; }
  }
  return bs >= 0.7 ? best : null;
}
async function summary(id) { if (!summaries.has(id)) summaries.set(id, await getJSON(`${ESPN}/all/summary?event=${id}`)); return summaries.get(id); }

function sideOf(name, M) { const h = teamScore(name, M.home), a = teamScore(name, M.away); return h >= 0.6 && h >= a ? 'h' : a >= 0.6 ? 'a' : null; }
const tidy = s => norm(s).replace(/\b(to win|win|fc)\b/g, '').trim();
function findPlayer(name, M) {
  const n = norm(name).split(' '), last = n[n.length - 1], first = n[0];
  let best = null;
  for (const p of M.players) { const q = norm(p.name).split(' ');
    if (norm(p.name) === norm(name)) return p;
    if (q.length === 1 && n.includes(q[0]) && q[0].length > 3) best = best || p;
    if (q[q.length - 1] === last && (q[0][0] === first[0] || n.length === 1)) best = best || p;
    else if (!best && q.includes(last) && last.length > 3) best = p; }
  return best;
}
// result of one leg against the finished match M: 'won' | 'lost' | 'void' | null (cannot check)
function judgeCode(leg, M) {
  const G = { h: M.hg, a: M.ag }, tot = M.hg + M.ag, btts = M.hg > 0 && M.ag > 0;
  const winOf = s => s === 'h' ? M.hg > M.ag : M.ag > M.hg;
  const sel = (leg.selection || '').trim(), s = norm(sel), mk = (leg.market || '').toUpperCase(), mn = norm(leg.marketName || leg.title || '');
  const yes = b => b ? 'won' : 'lost';
  const ou = (val, dir, line) => yes(dir === 'over' ? val > line : val < line);
  let m;
  // Andy's Bet Club market codes
  if (mk === 'BOTH_TEAMS_TO_SCORE') return yes(/no/i.test(sel) ? !btts : btts);
  if (mk === 'MATCH_ODDS') { if (/^draw$/i.test(sel)) return yes(M.hg === M.ag); const sd = sideOf(sel, M); return sd ? yes(winOf(sd)) : null; }
  if (mk === 'DOUBLE_CHANCE') { const parts = sel.split(/\s+(?:and|or)\s+/i); const ok = parts.map(p => /^draw$/i.test(p) ? M.hg === M.ag : (sideOf(p, M) ? winOf(sideOf(p, M)) : null)); return ok.includes(null) ? null : yes(ok.some(Boolean)); }
  if ((m = mk.match(/^OVER_UNDER_(\d)(\d)$/)) || (m = mk.match(/^OVER_UNDER_(\d)\.(\d)/))) { const line = +(m[1] + '.' + m[2]); return ou(tot, /under/i.test(sel) ? 'under' : 'over', line); }
  if (mk === 'TO_SCORE' || mk === 'ANYTIME_GOALSCORER' || mk === 'TO_SCORE_ANYTIME') { const p = findPlayer(leg.player || sel, M); return p ? yes(p.g > 0) : (M.players.length ? 'lost' : null); }
  if (mk === 'TO_BE_BOOKED' || mk === 'TO_BE_CARDED') { const p = findPlayer(leg.player || sel, M); return p ? yes(p.yc + p.rc > 0) : (M.players.length ? 'void' : null); }
  if ((m = mk.match(/^PLAYER_TO_HAVE_(\d+)_OR_MORE_SHOTS(_ON_TARGET)?$/))) { const p = findPlayer(leg.player || sel, M); if (!p) return M.players.length ? 'void' : null; const v = m[2] ? p.sot : p.sh; return v == null ? null : yes(v >= +m[1]); }
  if ((m = mk.match(/^PLAYER_TO_(?:BE_FOULED|WIN)_(\d+)_OR_MORE/))) { const p = findPlayer(leg.player || sel, M); if (!p) return M.players.length ? 'void' : null; return p.fw == null ? null : yes(p.fw >= +m[1]); }
  if ((m = mk.match(/^PLAYER_TO_COMMIT_(\d+)_OR_MORE/))) { const p = findPlayer(leg.player || sel, M); if (!p) return M.players.length ? 'void' : null; return p.fc == null ? null : yes(p.fc >= +m[1]); }
  const OU = () => { const q = sel.match(/(over|under)\s*(\d+(?:\.5)?)/i); return q ? [q[1].toLowerCase(), +q[2]] : null; };
  const tcard = sd => M.ts?.[sd] && 'yellowCards' in M.ts[sd] ? M.ts[sd].yellowCards + (M.ts[sd].redCards || 0) : null;
  if (mk === 'MATCH_ODDS_AND_BOTH_TEAMS_TO_SCORE') { if (/^draw/i.test(sel)) return yes(M.hg === M.ag && btts); const sd = sideOf(sel, M); return sd ? yes(winOf(sd) && btts) : null; }
  if (mk === 'TO_SCORE_OR_ASSIST') { const p = findPlayer(leg.player || sel, M); return p ? yes(p.g + p.as > 0) : (M.players.length ? 'lost' : null); }
  if ((m = mk.match(/^(HOME|AWAY)_TEAM_OVER\/UNDER_(\d+\.5)_GOALS$/))) { const sd = m[1] === 'HOME' ? 'h' : 'a', q = OU(); return ou(G[sd], q ? q[0] : (/no|not/i.test(sel) ? 'under' : 'over'), q ? q[1] : +m[2]); }
  if ((m = mk.match(/^TOTAL_CORNERS_(\d+\.5)$/))) { const q = OU(); return M.corners == null || !q ? null : ou(M.corners, q[0], q[1]); }
  if ((m = mk.match(/^OVER\/UNDER_(\d+\.5)_CARDS$/)) || (m = mk.match(/^TOTAL_CARDS_(\d+\.5)$/))) { const q = OU(); return M.cards == null || !q ? null : ou(M.cards, q[0], q[1]); }
  if ((m = mk.match(/^(HOME|AWAY)_TEAM_TOTAL_CARDS_(\d+\.5)$/))) { const q = OU(), v = tcard(m[1] === 'HOME' ? 'h' : 'a'); return v == null || !q ? null : ou(v, q[0], q[1]); }
  if ((m = mk.match(/^(HOME|AWAY)_TEAM_TOTAL_CORNERS_(\d+\.5)$/))) { const q = OU(); return !M.tc || !q ? null : ou(M.tc[m[1] === 'HOME' ? 'h' : 'a'], q[0], q[1]); }
  if ((m = mk.match(/^TEAM_TO_HAVE_(\d+)_OR_MORE_SHOTS_ON_TARGET$/))) { const sd = sideOf(sel, M); return sd && M.ts?.[sd] && 'shotsOnTarget' in M.ts[sd] ? yes(M.ts[sd].shotsOnTarget >= +m[1]) : null; }
  if ((m = mk.match(/^TEAM_TO_HAVE_(\d+)_OR_MORE_SHOTS$/))) { const sd = sideOf(sel, M); return sd && M.ts?.[sd] && 'totalShots' in M.ts[sd] ? yes(M.ts[sd].totalShots >= +m[1]) : null; }
  if ((m = mk.match(/^GOALKEEPER_TO_MAKE_(\d+)_OR_MORE_SAVES$/))) { const sd = sideOf(sel.replace(/goalkeeper|gk/ig, ''), M); return sd && M.ts?.[sd] && 'saves' in M.ts[sd] ? yes(M.ts[sd].saves >= +m[1]) : null; }
  if (mk === 'MATCH_HANDICAP_WITH_TIE' && (m = sel.match(/^(.+?)\s*\(([+-]?\d+)\)$/))) { const sd = sideOf(m[1], M); if (!sd) return null; const o = sd === 'h' ? 'a' : 'h'; return yes(G[sd] + +m[2] > G[o]); }
  if (mk.startsWith('MATCH_ODDS_AND_OVER/UNDER') && (m = mk.match(/(\d)\.(\d)/))) { const line = +(m[1] + '.' + m[2]); const under = /under/i.test(mn) || /under/i.test(sel);
    const r = /draw/i.test(sel) ? M.hg === M.ag : (sideOf(sel.replace(/\s*(and|&|\/).*$/i, ''), M) ? winOf(sideOf(sel.replace(/\s*(and|&|\/).*$/i, ''), M)) : null);
    if (r == null || !/over|under/i.test(mn + ' ' + sel)) return null; return yes(r && (under ? tot < line : tot > line)); }
  // Text selections (freesupertips, and Andy's Bet Club codes not listed above)
  if ((m = s.match(/^(over|under) (\d+(?:\.5)?) (?:match )?goals$/))) return ou(tot, m[1], +m[2]);
  if ((m = s.match(/^(over|under) (\d+(?:\.5)?) (?:match )?corners$/))) return M.corners == null ? null : ou(M.corners, m[1], +m[2]);
  if ((m = s.match(/^(over|under) (\d+(?:\.5)?) (?:match )?(?:cards|bookings)$/))) return M.cards == null ? null : ou(M.cards, m[1], +m[2]);
  if (/^both teams to score( yes)?$/.test(s) || s === 'btts') return yes(btts);
  if (/^both teams to score no$/.test(s)) return yes(!btts);
  if ((m = s.match(/^draw (\d+) (\d+)$/))) return yes(M.hg === +m[1] && M.ag === +m[2]);
  if (s === 'draw') return yes(M.hg === M.ag);
  if ((m = s.match(/^(.+) to score anytime$/)) || (m = s.match(/^(.+) anytime goalscorer$/))) { const p = findPlayer(m[1], M); return p ? yes(p.g > 0) : (M.players.length ? 'lost' : null); }
  if ((m = s.match(/^(.+) to score (?:first|1st)$/))) return null;
  if ((m = s.match(/^(.+) and both teams to score$/))) { const sd = sideOf(m[1], M); return sd ? yes(winOf(sd) && btts) : null; }
  if ((m = s.match(/^(.+) to win to nil$/))) { const sd = sideOf(m[1], M); return sd ? yes(winOf(sd) && G[sd === 'h' ? 'a' : 'h'] === 0) : null; }
  if ((m = s.match(/^(.+) double chance/))) { const sd = sideOf(m[1], M); return sd ? yes(winOf(sd) || M.hg === M.ag) : null; }
  if ((m = s.match(/^(.+) (over|under) (\d+(?:\.5)?) team goals$/))) { const sd = sideOf(m[1], M); return sd ? ou(G[sd], m[2], +m[3]) : null; }
  if ((m = s.match(/^(.+) (over|under) (\d+(?:\.5)?) (?:team )?corners$/))) { const sd = sideOf(m[1], M); return sd && M.tc ? ou(M.tc[sd], m[2], +m[3]) : null; }
  if ((m = s.match(/^(.+) and (over|under) (\d+(?:\.5)?) (?:match )?goals$/))) { const sd = /^draw$/.test(m[1]) ? 'x' : sideOf(m[1], M); if (!sd) return null; return yes((sd === 'x' ? M.hg === M.ag : winOf(sd)) && (m[2] === 'over' ? tot > +m[3] : tot < +m[3])); }
  if ((m = s.match(/^(.+) (\d+) (\d+)$/))) { const sd = sideOf(m[1], M); if (!sd) return null; const o = sd === 'h' ? 'a' : 'h'; return yes(G[sd] === +m[2] && G[o] === +m[3]); }
  if ((m = s.match(/^(.+) to win$/))) { const sd = sideOf(m[1], M); return sd ? yes(winOf(sd)) : null; }
  if ((m = s.match(/^(.+) or draw$/)) || (m = s.match(/^(.+) and draw$/))) { const sd = sideOf(m[1], M); return sd ? yes(winOf(sd) || M.hg === M.ag) : null; }
  // a bare team name in a match-result market
  if (/match result|match odds|1x2|full time result/.test(mn)) { const sd = sideOf(sel, M); return sd ? yes(winOf(sd)) : null; }
  return null;
}
// natural wording, e.g. "Bruno Fernandes 2+ Shots", "Ipswich Over 1.5 Cards v Brighton", "Over 5.5 Arsenal Corners v Man Utd"
function judgeText(text, M) {
  let s = norm(text).replace(/\s+v\s+.+$/, '').replace(/\s+vs?\s+.+$/, '').trim(), m;
  if (!s) return null;
  if (/^btts( in .+)?$/.test(s)) return (M.hg > 0 && M.ag > 0) ? 'won' : 'lost';
  const yes = b => b ? 'won' : 'lost', G = { h: M.hg, a: M.ag };
  const winOf = sd => sd === 'h' ? M.hg > M.ag : M.ag > M.hg;
  const stat = (who, kind) => { // player first, then team
    const gk = who.match(/^(.+?) (?:gk|goalkeeper|keeper)$/);
    if (gk) { const sd = sideOf(gk[1], M); return sd && M.ts?.[sd] ? M.ts[sd].saves ?? null : null; }
    const p = findPlayer(who, M);
    if (p) return { sot: p.sot, sh: p.sh, fw: p.fw, fc: p.fc, sv: p.sv }[kind] ?? null;
    const sd = sideOf(who, M); if (!sd || !M.ts?.[sd]) return undefined;
    return { sot: M.ts[sd].shotsOnTarget, sh: M.ts[sd].totalShots, fc: M.ts[sd].foulsCommitted, sv: M.ts[sd].saves }[kind] ?? null;
  };
  const KIND = [[/^shots? on target$/, 'sot'], [/^shots?$/, 'sh'], [/^(fouls? won|times fouled)$/, 'fw'], [/^fouls?( committed)?$/, 'fc'], [/^saves$/, 'sv']];
  if ((m = s.match(/^(.+?) (\d+)\+ (.+)$/))) { const k = KIND.find(([r]) => r.test(m[3])); if (k) { const v = stat(m[1], k[1]); return v === undefined ? (M.players.length ? 'void' : null) : v == null ? null : yes(v >= +m[2]); } }
  if ((m = s.match(/^(.+?) to score or assist$/))) { const p = findPlayer(m[1], M); return p ? yes(p.g + p.as > 0) : (M.players.length ? 'lost' : null); }
  if ((m = s.match(/^(.+?) to be (?:shown a card|booked|carded)$/))) { const p = findPlayer(m[1], M); return p ? yes(p.yc + p.rc > 0) : (M.players.length ? 'void' : null); }
  if ((m = s.match(/^(.+?) to score$/))) { const sd = sideOf(m[1], M); if (sd) return yes(G[sd] > 0); const p = findPlayer(m[1], M); return p ? yes(p.g > 0) : (M.players.length ? 'lost' : null); }
  if ((m = s.match(/^(.+?) to win$/))) { const sd = sideOf(m[1], M); return sd ? yes(winOf(sd)) : null; }
  if ((m = s.match(/^(?:(.+?) )?(over|under) (\d+(?:\.5)?) (?:(.+?) )?(cards|bookings|corners|goals)$/))) {
    const who = m[1] || m[4], kind = m[5], dir = m[2], line = +m[3];
    const val = sd => kind === 'goals' ? (sd ? G[sd] : M.hg + M.ag) : kind === 'corners' ? (sd ? M.tc?.[sd] : M.corners)
      : (sd ? (M.ts?.[sd] && 'yellowCards' in M.ts[sd] ? M.ts[sd].yellowCards + (M.ts[sd].redCards || 0) : null) : M.cards);
    if (who && who !== 'match' && who !== 'total') { const sd = sideOf(who, M); if (!sd) return null; const v = val(sd); return v == null ? null : yes(dir === 'over' ? v > line : v < line); }
    const v = val(null); return v == null ? null : yes(dir === 'over' ? v > line : v < line);
  }
  return null;
}
function judge(leg, M) {
  if (M.dnp.length) { const who = leg.player || (leg.title || leg.selection || '').split(/\s+\+\s+/)[0].replace(/\s+(\d+\+|to |over |under ).*$/i, '');
    const q = norm(who).split(' '); if (q.length >= 1 && M.dnp.some(d => norm(d.name) === norm(who) || (q.length > 1 && norm(d.name).endsWith(' ' + q[q.length - 1]) && norm(d.name)[0] === q[0][0]))) return 'void'; }
  const r = judgeCode(leg, M); if (r) return r;
  if (leg.selection && !/\+$/.test(leg.selection.trim())) { const t = judgeText(leg.selection, M); if (t) return t; }
  if (leg.title) { // "Pino 1+ Shots on Target + Ahoka 2+ Fouls Committed": every part must land
    const parts = leg.title.split(/\s+\+\s+/).map(x => judgeText(x, M));
    if (parts.includes('lost')) return 'lost';
    if (parts.length && parts.every(x => x === 'won')) return 'won';
    if (parts.length && parts.every(x => x === 'won' || x === 'void') && parts.includes('void')) return 'void';
  }
  return null;
}
async function matchFacts(e) {
  const c = e.competitions[0].competitors; const h = c.find(x => x.homeAway === 'home'), a = c.find(x => x.homeAway === 'away');
  const M = { home: h.team.displayName, away: a.team.displayName, hg: +h.score, ag: +a.score, players: [], dnp: [], corners: null, cards: null, tc: null,
    name: `${h.team.displayName} ${h.score}-${a.score} ${a.team.displayName}` };
  const d = await summary(e.id);
  if (d) {
    const bt = d.boxscore?.teams || []; const st = side => Object.fromEntries((bt.find(t => t.homeAway === side || t.team?.id === (side === 'home' ? h.team.id : a.team.id))?.statistics || []).map(x => [x.name, +x.displayValue]));
    const sh = st('home'), sa = st('away');
    if ('wonCorners' in sh && 'wonCorners' in sa) { M.corners = sh.wonCorners + sa.wonCorners; M.tc = { h: sh.wonCorners, a: sa.wonCorners }; }
    M.ts = { h: sh, a: sa };
    if ('yellowCards' in sh && 'yellowCards' in sa) M.cards = sh.yellowCards + sa.yellowCards + (sh.redCards || 0) + (sa.redCards || 0);
    for (const r of d.rosters || []) for (const p of r.roster || []) {
      const v = Object.fromEntries((p.stats || []).map(x => [x.name, x.value]));
      if ('starter' in p && !p.starter && !p.subbedIn) { M.dnp.push({ name: p.athlete?.displayName || '' }); continue; } // did not play: bet365 voids player bets
      M.players.push({ name: p.athlete?.displayName || '', g: v.totalGoals ?? 0, as: v.goalAssists ?? 0, sv: v.saves, pos: p.position?.abbreviation || '', team: r.homeAway === 'home' ? 'h' : r.homeAway === 'away' ? 'a' : null, yc: v.yellowCards ?? 0, rc: v.redCards ?? 0, sh: v.totalShots, sot: v.shotsOnTarget, fw: v.foulsSuffered, fc: v.foulsCommitted });
    }
    // goals from the play list too, in case the roster has no goal stats
    for (const k of d.keyEvents || []) if (k.scoringPlay && !/own goal/i.test(k.type?.text || '')) for (const pp of k.participants || []) {
      const nm = pp.athlete?.displayName; if (!nm) continue; const p = M.players.find(x => x.name === nm); if (p) p.g = Math.max(p.g, 1); else M.players.push({ name: nm, g: 1, yc: 0, rc: 0 });
    }
  }
  return M;
}

let settled = 0;
for (const t of rec.tips.filter(t => t.status === 'pending')) {
  for (const l of t.legs) {
    if (l.state !== 'pending') continue;
    const st = Date.parse(l.start);
    if (now < st + 115 * 60e3) continue;
    const e = await findEvent(l);
    if (!e) { if (now > st + 3 * 864e5) l.state = 'unchecked'; continue; }
    const type = e.status?.type || {};
    if (/postponed|canceled|cancelled|abandoned/i.test(type.name || '')) { l.state = 'void'; l.match = e.name; continue; }
    if (!type.completed) continue;
    const M = await matchFacts(e);
    const r = judge(l, M);
    l.match = M.name;
    if (r) l.state = r; else if (now > st + 3 * 864e5) l.state = 'unchecked';
  }
  const S = t.legs.map(l => l.state);
  if (S.includes('lost')) t.status = 'lost';
  else if (S.every(x => x === 'won')) t.status = 'won';
  else if (S.every(x => x !== 'pending')) t.status = S.includes('unchecked') ? 'unchecked' : 'void'; // void leg: price unknown, so the tip is left out
  if (t.status !== 'pending') { t.pl = t.status === 'won' ? +(STAKE * (t.odds - 1)).toFixed(2) : t.status === 'lost' ? -STAKE : 0; t.settled = new Date(now).toISOString(); settled++; }
}
rec.updated = new Date(now).toISOString();
fs.writeFileSync(file, JSON.stringify(rec));
console.log(`tipster record: ${added} new tips saved, ${settled} settled, ${rec.tips.length} in total`);
