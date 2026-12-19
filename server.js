// BetLab local server: serves the app and proxies the SofaScore API.
// Run with: node server.js   then open http://localhost:8787
// No dependencies. Node 18 or newer.
const http = require('http');
const https = require('https');
const fs = require('fs');
const path = require('path');

const PORT = process.env.PORT || 8787;
const UPSTREAM = process.env.UPSTREAM || 'https://api.sofascore.com';
const cache = new Map(); // short cache so several tabs don't hammer SofaScore

function proxy(req, res) {
  const url = UPSTREAM + req.url; // /api/v1/...
  const hit = cache.get(url);
  const ttl = /\/(statistics|lineups|events\/live|event\/\d+$)/.test(req.url) ? 15000 : 120000;
  if (hit && Date.now() - hit.t < ttl) return send(res, hit.status, hit.body);
  const u = new URL(url);
  const mod = u.protocol === 'http:' ? http : https;
  const up = mod.get(u, {
    headers: {
      'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36',
      'Accept': 'application/json, text/plain, */*',
      'Accept-Language': 'en-GB,en;q=0.9',
      'Referer': 'https://www.sofascore.com/',
      'Origin': 'https://www.sofascore.com',
      'Cache-Control': 'no-cache',
    },
  }, r => {
    const chunks = [];
    r.on('data', c => chunks.push(c));
    r.on('end', () => {
      const body = Buffer.concat(chunks);
      if (r.statusCode === 200) cache.set(url, { t: Date.now(), status: 200, body });
      send(res, r.statusCode, body);
    });
  });
  up.on('error', e => send(res, 502, Buffer.from(JSON.stringify({ error: e.message }))));
  up.setTimeout(15000, () => up.destroy(new Error('timeout')));
}
function send(res, status, body) {
  res.writeHead(status, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' });
  res.end(body);
}

http.createServer((req, res) => {
  if (req.url.startsWith('/api/')) return proxy(req, res);
  const types = { '.html': 'text/html; charset=utf-8', '.json': 'application/json', '.png': 'image/png' };
  let name = path.basename(decodeURIComponent(req.url.split('?')[0])) || 'index.html';
  if (!types[path.extname(name)] || !fs.existsSync(path.join(__dirname, name))) name = 'index.html';
  res.writeHead(200, { 'Content-Type': types[path.extname(name)] });
  fs.createReadStream(path.join(__dirname, name)).pipe(res);
}).listen(PORT, '0.0.0.0', () => {
  console.log(`BetLab running at http://localhost:${PORT}`);
  // show LAN addresses so phones/tablets on the same Wi-Fi can open it too
  for (const list of Object.values(require('os').networkInterfaces()))
    for (const a of list || []) if (a.family === 'IPv4' && !a.internal) console.log(`  on your Wi-Fi: http://${a.address}:${PORT}`);
});
