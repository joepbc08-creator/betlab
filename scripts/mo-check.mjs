// Tests the MO_KEY secret against MoviOdds and saves the result (never the key) to <out>/mo-status.json.
// Runs when the workflow is started by a push or by hand, not on the half-hourly schedule, to save requests.
import fs from 'node:fs';
const out = process.argv[2] || 'out', key = process.env.MO_KEY || '';
const res = { at: new Date().toISOString(), keySet: !!key };
const get = async (path) => {
  const r = await fetch('https://moviodds.com' + path, { headers: { 'X-API-Key': key }, signal: AbortSignal.timeout(30000) });
  const t = await r.text(); let j = null; try { j = JSON.parse(t); } catch { }
  if (!r.ok) return { ok: false, status: r.status, error: (j && (j.error || j.message || j.detail)) || t.slice(0, 120) };
  return { ok: true, j };
};
if (key) {
  for (const [name, path] of [['football', '/odds?site=com&sport=soccer&league=' + encodeURIComponent('England Premier League')], ['nba', '/odds?site=com&league=NBA'], ['racing', '/racing?code=horse&site=com&near=2']]) {
    try { const r = await get(path); res[name] = r.ok ? (name === 'racing' ? { ok: true, races: (r.j.races || []).length } : { ok: true, matches: (r.j.matches || []).length, prices: (r.j.matches || []).reduce((a, m) => a + (m.quotes || []).length, 0), warming: !!r.j.warming }) : r; }
    catch (e) { res[name] = { ok: false, error: String(e.message || e) }; }
  }
}
fs.mkdirSync(out, { recursive: true });
fs.writeFileSync(out + '/mo-status.json', JSON.stringify(res, null, 1));
console.log(res.keySet ? JSON.stringify({ football: res.football?.ok, nba: res.nba?.ok, racing: res.racing?.ok }) : 'no MO_KEY secret');
