/* ============================== API-FOOTBALL / API-BASKETBALL (api-sports.io) ==============================
   Real bet365 prices. The free plan only covers yesterday, today and tomorrow, and 100 requests a day per sport,
   so everything is cached in this browser and requests are counted. The key stays in this browser (Settings). */
const AFB={football:'https://v3.football.api-sports.io',basketball:'https://v1.basketball.api-sports.io'};
const AF_DAY_CAP=85; // leave some of the 100 a day for the Test key button and BetLab's own daily run
const afUse=()=>{const d=new Date().toISOString().slice(0,10),u=store.get('afuse',{});if(u.d!==d){u.d=d;u.football=0;u.basketball=0}return u};
function afLeft(sport){return AF_DAY_CAP-(afUse()[sport]||0)}
async function afCall(sport,path,ttl){
  const key=S.afKey;if(!key)throw new Error('no key');
  const ck='af:'+sport+path,c=store.get('afc',{});const hit=c[ck];
  if(hit&&Date.now()-hit.t<ttl)return hit.v;
  if(afLeft(sport)<=0)throw new Error('daily limit reached');
  const u=afUse();u[sport]=(u[sport]||0)+1;store.set('afuse',u);
  const r=await fetch(AFB[sport]+path,{headers:{'x-apisports-key':key}});const js=await r.json();
  const err=js.errors&&!Array.isArray(js.errors)&&Object.values(js.errors)[0];
  if(err){if(/limit|request|suspend|token|key/i.test(err)){u[sport]=AF_DAY_CAP;u.err=err;store.set('afuse',u)}throw new Error(err)} // stop for the day on a limit, a bad key or a suspended account
  // keep the cache small: drop entries older than a day
  for(const k in c)if(Date.now()-c[k].t>864e5)delete c[k];
  c[ck]={t:Date.now(),v:js};try{store.set('afc',c)}catch{store.set('afc',{[ck]:c[ck]})}
  return js;
}
const afDates=()=>{const d=[];for(let i=0;i<2;i++)d.push(new Date(Date.now()+i*864e5).toISOString().slice(0,10));return d};

/* ---------- football: bet365 prices onto BetLab's markets ---------- */
const afNameKey=s=>String(s||'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().replace(/[^a-z ]/g,' ').trim().split(/\s+/);
function afPlayer(fx,name,side){
  const w=afNameKey(name),last=w[w.length-1];let best=null,bs=0;
  for(const sd of side?[side]:['h','a'])for(const pl of ((sd==='h'?fx.hp:fx.ap)?.players||[])){
    const v=afNameKey(pl.name);let sc=0;
    if(v.join(' ')===w.join(' '))sc=3;else if(v[v.length-1]===last&&(v[0]?.[0]===w[0]?.[0]||w.length===1||v.length===1))sc=2;else if(v.includes(last)&&last.length>4)sc=1;
    if(sc>bs){bs=sc;best={pl,sd}}}
  return bs>=2?best:null;
}
function afMap(fx,bets){
  const out={},put=(id,o)=>{o=+o;if(o>1)out[id]=o};
  const ou=v=>{const m=String(v).match(/^(Over|Under)\s+([\d.]+)/i);return m?[m[1][0].toUpperCase(),+m[2]]:null};
  for(const b of bets){const n=b.name;
    for(const v of b.values){const val=String(v.value).trim(),o=v.odd;let m;
      if(n==='Match Winner')put({Home:'RES|h',Draw:'RES|x',Away:'RES|a'}[val],o);
      else if(n==='Home/Away')put({Home:'DNB|h',Away:'DNB|a'}[val],o);
      else if(n==='Double Chance')put({'Home/Draw':'DC|1X','Draw/Away':'DC|X2','Home/Away':'DC|12'}[val],o);
      else if(n==='Both Teams Score')put({Yes:'BTTS|Y',No:'BTTS|N'}[val],o);
      else if(n==='Goals Over/Under'&&(m=ou(val)))put(`TOT|g|${m[0]}|${m[1]}`,o);
      else if((n==='Total - Home'||n==='Total - Away')&&(m=ou(val)))put(`TEAM|${n.endsWith('Home')?'h':'a'}|g|${m[0]}|${m[1]}`,o);
      else if(n==='Corners Over Under'&&(m=ou(val)))put(`TOT|corners|${m[0]}|${m[1]}`,o);
      else if((n==='Home Corners Over/Under'||n==='Away Corners Over/Under')&&(m=ou(val)))put(`TEAM|${n.startsWith('Home')?'h':'a'}|corners|${m[0]}|${m[1]}`,o);
      else if(/^Cards Over\/Under$/i.test(n)&&(m=ou(val)))put(`TOT|yc|${m[0]}|${m[1]}`,o);
      else if(/^(Home|Away)? ?Anytime Goal Scorer$/.test(n)||n==='Anytime Goal Scorer'){const sd=/^Home/.test(n)?'h':/^Away/.test(n)?'a':null;const p=afPlayer(fx,val,sd);if(p)put(`PL|${p.pl.id}|g|1|${p.sd}|${String(p.pl.name).replace(/[|'"\\<>]/g,' ')}`,o)}
      else if((m=n.match(/^(Home|Away) Player Shots( On Target Total)?$/))){const q=val.match(/^(.+?)\s*-\s*(\d+)$/);if(!q)continue;const sd=m[1]==='Home'?'h':'a',p=afPlayer(fx,q[1],sd);
        if(p)put(`PL|${p.pl.id}|${m[2]?'sot':'sh'}|${q[2]}|${sd}|${String(p.pl.name).replace(/[|'"\\<>]/g,' ')}`,o)}
    }}
  return out;
}
async function loadAfFootball(list){
  if(!S.afKey)return 0;let n=0;
  const LG={17:39,18:40,8:140,35:78,34:61,36:179,24:41,25:42}; // BetLab league -> API-Football league
  for(const day of afDates()){
    const ours=list.filter(fx=>new Date(fx.ts*1000).toISOString().slice(0,10)===day&&fx.hp);if(!ours.length)continue;
    let fl;try{fl=await afCall('football',`/fixtures?date=${day}`,6*36e5)}catch(e){console.warn('API-Football',e.message);continue}
    const want=new Set(Object.values(LG));
    const afx=(fl.response||[]).filter(f=>want.has(f.league.id)&&f.fixture.status.short==='NS');
    const idOf=new Map();
    for(const fx of ours){const f=afx.find(f=>Math.abs(f.fixture.timestamp-fx.ts)<3*3600&&teamMatch(f.teams.home.name,fx.home)+teamMatch(f.teams.home.name,fx.ht?.name||'')>0&&teamMatch(f.teams.away.name,fx.away)+teamMatch(f.teams.away.name,fx.at?.name||'')>0);
      if(f)idOf.set(f.fixture.id,fx)}
    if(!idOf.size)continue;
    const apply=(fx,o)=>{const bk=o.bookmakers?.find(b=>b.id===8)||o.bookmakers?.[0];if(!bk)return;const mp=afMap(fx,bk.bets);fx.b365=fx.b365||{};fx.afUpdated=o.update;
      for(const [id,v] of Object.entries(mp)){fx.b365[id]={odds:v,src:'bet365 (API-Football)',at:o.update};n++}};
    if(idOf.size<=8){
      // few matches: one odds request per match (cached 3 hours)
      for(const [aid,fx] of idOf){let js;try{js=await afCall('football',`/odds?fixture=${aid}&bookmaker=8`,3*36e5)}catch(e){console.warn('API-Football odds',e.message);if(/limit/.test(e.message))return n;continue}
        if(js.response?.[0])apply(fx,js.response[0])}
    }else{
      // a busy day: read the day's bet365 odds page by page (10 matches a page), stop once every match is found
      const left=new Map(idOf);
      for(let pg=1;pg<=30&&left.size;pg++){let js;try{js=await afCall('football',`/odds?date=${day}&bookmaker=8&page=${pg}`,3*36e5)}catch(e){console.warn('API-Football odds',e.message);break}
        for(const o of js.response||[]){const fx=left.get(o.fixture.id);if(fx){apply(fx,o);left.delete(o.fixture.id)}}
        if(pg>=(js.paging?.total||1))break}
    }
  }
  return n;
}
