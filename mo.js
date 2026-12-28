/* ============================== MoviOdds: bet365's own prices ==============================
   Free plan: 5,000 requests a month, main lines only (result, handicap, total, double chance, BTTS).
   BetLab asks for one league list per sport and caches it, so a normal day uses well under 160 requests.
   site=com = bet365's UK site. The key is kept only in this browser (Settings). */
const MO='https://moviodds.com';
const MO_DAY_CAP=150;
const moUse=()=>{const d=new Date().toISOString().slice(0,10),u=store.get('mouse',{});if(u.d!==d){u.d=d;u.n=0;u.err=null}return u};
let moMem={};
async function moCall(path,ttl){
  const key=S.moKey;if(!key)throw new Error('no MoviOdds key');
  const c=moMem[path];if(c&&Date.now()-c.t<ttl)return c.v;
  const u=moUse();if(u.n>=MO_DAY_CAP)throw new Error('BetLab\'s daily MoviOdds allowance is used up');
  if(u.err&&/key|401|403/i.test(u.err))throw new Error(u.err);
  u.n++;store.set('mouse',u);
  const r=await fetch(MO+path,{headers:{'X-API-Key':key}});
  let js=null;try{js=await r.json()}catch{}
  if(!r.ok){const e=(js&&(js.error||js.message))||('HTTP '+r.status);if(r.status===401||r.status===403){u.err=e+' ('+r.status+')';store.set('mouse',u)}throw new Error(e)}
  if(js&&js.warming){throw new Error('MoviOdds is restarting, try again in a minute')}
  moMem[path]={t:Date.now(),v:js};return js;
}
const moNum=v=>{const n=parseFloat(v);return isFinite(n)?n:null};

/* ---------- football ---------- */
const MO_LEAGUES={17:'England Premier League',18:'England Championship',24:'England League 1',25:'England League 2',
  8:'Spain Primera Liga',35:'Germany Bundesliga I',34:'France Ligue 1',36:'Scotland Premiership'};
function moSoccerMap(fx,mm,quotes){
  const out={},put=(id,o)=>{if(id&&o>1)out[id]=+o};
  const sideOf=l=>{l=String(l||'');if(teamMatch(l,mm.home)||teamMatch(l,fx.home))return 'h';if(teamMatch(l,mm.away)||teamMatch(l,fx.away))return 'a';return null};
  for(const q of quotes){if(q.suspended)continue;const g=String(q.group_name||''),lab=String(q.label||'').trim(),o=q.odds_dec;
    if(/^full time result$/i.test(g)){put(/^draw$/i.test(lab)?'RES|x':(s=>s&&'RES|'+s)(sideOf(lab)),o);continue}
    if(/^draw no bet$/i.test(g)){const s=sideOf(lab);if(s)put('DNB|'+s,o);continue}
    if(/^double chance$/i.test(g)){const p=lab.split(/\s+or\s+/i);if(p.length===2){const a=/draw/i.test(p[0])?'x':sideOf(p[0]),b=/draw/i.test(p[1])?'x':sideOf(p[1]);const k=[a,b].sort().join('');put({ahx:'DC|12',hx:'DC|1X',ax:'DC|X2'}[k==='ah'?'ahx':k],o)}continue}
    if(/^both teams to score$/i.test(g)){put(/^yes$/i.test(lab)?'BTTS|Y':/^no$/i.test(lab)?'BTTS|N':null,o);continue}
    if(/goal/i.test(g)&&!/half|team|corner|card|range|exact|odd|asian/i.test(g)){
      let ou=String(q.side||'').trim(),ln=moNum(q.line??q.handicap);const m=lab.match(/^(Over|Under|O|U)\s*([\d.]+)$/i);
      if(m){ou=m[1];ln=+m[2]}if(!/^(o|over|u|under)$/i.test(ou)||ln==null||Math.abs(ln%1)!==0.5)continue;
      put(`TOT|g|${ou[0].toUpperCase()}|${ln}`,o)}
  }
  return out;
}
async function loadMoFootball(list){
  if(!S.moKey)return 0;
  const names=[...new Set(list.map(f=>MO_LEAGUES[f.lid]).filter(Boolean))];if(!names.length)return 0;
  let js;try{js=await moCall(`/odds?site=com&links=1&sport=soccer&league=${encodeURIComponent(names.join(','))}`,15*60e3)}
  catch(e){console.warn('MoviOdds football',e.message);moStatus.football='❌ '+e.message;return 0}
  let n=0,m=0;
  for(const mm of js.matches||[]){if(mm.in_play)continue;
    const fx=findFixture(mm.home,mm.away,null,mm.kickoff_utc);if(!fx)continue;m++;
    const mp=moSoccerMap(fx,mm,mm.quotes||[]);fx.b365=fx.b365||{};const lk=mm.links?.prematch||mm.links?.match;if(lk&&/^https:\/\/[a-z.]*bet365\.[a-z.]+\//.test(lk))fx.b365link=lk;
    for(const [id,o] of Object.entries(mp)){fx.b365[id]={odds:o,src:'bet365 (MoviOdds)',at:mm.polled_at};n++}}
  moStatus.football=`✅ ${n} bet365 prices on ${m} of ${(js.matches||[]).length} matches`;
  return n;
}

/* ---------- horse racing: bet365 win prices and each-way terms onto the Sporting Life cards ---------- */
async function loadMoRacing(){
  if(!S.moKey||!feed.racing)return 0;
  let js;try{js=await moCall('/racing?code=horse&site=com',10*60e3)}
  catch(e){console.warn('MoviOdds racing',e.message);moStatus.racing='❌ '+e.message;return 0}
  const cn=s=>String(s||'').toLowerCase().replace(/\(.*?\)|racecourse|park|aw\b/g,'').replace(/[^a-z]/g,'');
  let n=0,rc=0;
  for(const r of feed.racing.races){
    const t=Date.parse(r.start);
    const mr=(js.races||[]).find(x=>Math.abs(Date.parse(x.jump_utc)-t)<12*60e3&&(cn(x.course).startsWith(cn(r.course).slice(0,6))||cn(r.course).startsWith(cn(x.course).slice(0,6))));
    if(!mr)continue;rc++;
    if(mr.each_way&&mr.each_way.places&&mr.each_way.frac_den)r.b365terms={places:mr.each_way.places,frac:mr.each_way.frac_num/mr.each_way.frac_den,raw:mr.each_way.raw};
    for(const x of r.rides){const ru=(mr.runners||[]).find(y=>normHorse(y.name)===normHorse(x.horse));
      if(ru&&ru.win_odds&&!ru.scratched&&!ru.suspended){x.b365=ru.win_odds;x.b365frac=ru.win_frac||null;n++}else{x.b365=null}}
  }
  moStatus.racing=`✅ bet365 prices for ${n} runners in ${rc} races`;
  return n;
}
let moStatus={};
async function moRefreshRacing(){if(!S.moKey||!feed.racing)return;const n=await loadMoRacing();if(n){analyseRacing();if($('#s-racing')?.classList.contains('on'))renderRacing();if($('#s-daily')?.classList.contains('on'))renderDaily()}}

/* ---------- Settings: test the key ---------- */
async function moTest(){
  const out=$('#moOut'),key=($('#moKeyIn')?.value||'').trim();if(!key){out.innerHTML='Paste your key first.';return}
  S.moKey=key;store.set('settings',S);const u=moUse();u.err=null;store.set('mouse',u);moMem={};
  out.innerHTML='Testing…';const L=[];
  try{const r=await moCall('/racing?code=horse&site=com&near=3',0);L.push(`✅ Key works. Horse racing: next ${(r.races||[]).length} races with bet365 prices`)}
  catch(e){L.push('❌ '+esc(e.message));out.innerHTML=L.join('<br>');return}
  try{const b=await moCall('/odds?site=com&league=NBA',0);const g=(b.matches||[]),q=g.reduce((a,x)=>a+(x.quotes||[]).length,0);L.push(`✅ NBA: ${g.length} games, ${q} bet365 prices`)}catch(e){L.push('❌ NBA: '+esc(e.message))}
  try{const s=await moCall(`/odds?site=com&sport=soccer&league=${encodeURIComponent('England Premier League')}`,0);const g=s.matches||[];L.push(`✅ Premier League: ${g.length} matches, e.g. ${esc(g[0]?(g[0].home+' v '+g[0].away+' · '+(g[0].quotes||[]).length+' prices'):'none listed yet')}`)}catch(e){L.push('❌ Football: '+esc(e.message))}
  L.push(`<span class="muted">Used ${moUse().n} of BetLab's ${MO_DAY_CAP} a day. Saved. Tap ↻ Scan to load the prices.</span>`);
  out.innerHTML=L.join('<br>');
}

/* ---------- Open in bet365 + Copy bet ----------
   bet365 has no link that puts a bet in your slip (MoviOdds says so too), so: open the exact match page
   (a MoviOdds link, when your key has matched the game), else bet365's page for that sport, and copy the legs to tick off. */
const B365_HOME={football:'https://www.bet365.com/#/AS/B1/',racing:'https://www.bet365.com/#/AS/B2/',nba:'https://www.bet365.com/#/AS/B18/'};
function b365Btn(link,sport,cls='sm ghost'){const u=link||B365_HOME[sport]||'https://www.bet365.com/';
  return `<a class="b365btn ${cls}" href="${esc(u)}" target="_blank" rel="noopener">${link?'Open in bet365 ↗':'bet365 ↗'}</a>`}
const copyStore={};let copyN=0;
function copyBtn(text,label='Copy bet'){const k='c'+(++copyN);copyStore[k]=text;return `<button class="sm ghost" onclick="copyBet('${k}')">📋 ${label}</button>`}
async function copyBet(k){const t=copyStore[k];if(!t)return;
  try{await navigator.clipboard.writeText(t)}catch{const a=document.createElement('textarea');a.value=t;a.style.cssText='position:fixed;opacity:0';document.body.appendChild(a);a.select();try{document.execCommand('copy')}catch{}a.remove()}
  toast('Copied: paste it in Notes, or tick the legs off in bet365')}
function betText(match,when,legs,price){return `${match}${when?' · '+when:''}\n${legs.map((l,i)=>`${legs.length>1?(i+1)+'. ':''}${l}`).join('\n')}${price?`\nBetLab price: about ${fracNice(price)}${legs.length>1?' (Bet Builder)':''}`:''}`}
