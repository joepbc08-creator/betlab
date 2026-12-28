/* ============================== BASKETBALL (NBA) ==============================
   Data: ESPN's free NBA feed (every team's results). Prices: bet365 from MoviOdds when a key is set, else DraftKings from ESPN.
   Model: each team's points scored and allowed over its last 30 games (recent games count more), adjusted for the
   strength of the teams it played, pulled 25% toward the league average. Home court +1.4 points each way,
   -1.8 for a team on the second night of a back-to-back. The final margin is spread with SD 12.5 points and the total with SD 17.5.
   The chance shown blends the model 30% with the price's margin-free chance 70%: NBA prices are sharp. */
const NBA='https://site.api.espn.com/apis/site/v2/sports/basketball/nba';
let nba={games:[],teams:{},at:0,loading:null,err:null},nbaOff=0;
const Phi=x=>{const t=1/(1+0.2316419*Math.abs(x)),d=0.3989423*Math.exp(-x*x/2),p=d*t*(0.3193815+t*(-0.3565638+t*(1.781478+t*(-1.821256+t*1.330274))));return x>0?1-p:p};
const nbaYmd=d=>d.toLocaleDateString('en-CA',{timeZone:'America/New_York'}).replace(/-/g,'');
async function nbaGet(url,ttl){const ck='nba:'+url,c=store.get('nbac',{});if(c[ck]&&Date.now()-c[ck].t<ttl)return c[ck].v;
  const r=await fetch(url);if(!r.ok)throw new Error('ESPN NBA HTTP '+r.status);const js=await r.json();return js}
// team results, kept small and cached for 6 hours
async function nbaTeamGames(id){
  const c=store.get('nbat',{});if(c[id]&&Date.now()-c[id].t<6*36e5)return c[id].g;
  const js=await nbaGet(`${NBA}/teams/${id}/schedule`,0);
  const g=(js.events||[]).filter(e=>e.competitions?.[0]?.status?.type?.state==='post').map(e=>{const c=e.competitions[0],me=c.competitors.find(x=>x.team.id==id),op=c.competitors.find(x=>x.team.id!=id);
    return {d:e.date,home:me.homeAway==='home',pf:+(me.score?.value??me.score),pa:+(op.score?.value??op.score),opp:op.team.id}}).filter(x=>x.pf>0&&x.pa>0).slice(-30);
  c[id]={t:Date.now(),g};try{store.set('nbat',c)}catch{}return g;
}
function nbaRatings(teams){
  const all=Object.values(teams).flatMap(t=>t.g.slice(-30)),L=all.length?all.reduce((a,x)=>a+x.pf,0)/all.length:114;
  const raw={};for(const [id,t] of Object.entries(teams)){const g=t.g.slice(-30);let w=0,o=0,d=0;g.forEach((x,i)=>{const k=Math.pow(0.95,g.length-1-i);w+=k;o+=k*x.pf;d+=k*x.pa});raw[id]={o:w?o/w:L,d:w?d/w:L}}
  const adj={};for(const [id,t] of Object.entries(teams)){const g=t.g.slice(-30);let w=0,o=0,d=0;
    g.forEach((x,i)=>{const k=Math.pow(0.95,g.length-1-i),op=raw[x.opp]||{o:L,d:L};w+=k;o+=k*(x.pf-(op.d-L)-(x.home?0.7:-0.7));d+=k*(x.pa-(op.o-L)+(x.home?0.7:-0.7))});
    const n=g.length,sh=0.25+0.5*Math.max(0,(10-n)/10); // fewer games = pulled harder to the average
    adj[id]={o:L+(1-sh)*((w?o/w:L)-L),d:L+(1-sh)*((w?d/w:L)-L),n}}
  return {L,r:adj};
}
async function nbaLoad(force){
  if(nba.loading)return nba.loading;if(!force&&nba.games.length&&Date.now()-nba.at<15*60e3)return;
  nba.loading=(async()=>{try{
    const days=[-1,0,1].map(k=>nbaYmd(new Date(Date.now()+k*864e5)));
    const boards=await Promise.all(days.map(d=>nbaGet(`${NBA}/scoreboard?dates=${d}`,0).catch(()=>({events:[]}))));
    const evs=[...new Map(boards.flatMap(b=>b.events||[]).map(e=>[e.id,e])).values()];
    const ids=[...Array(30)].map((_,i)=>String(i+1)); // ESPN's 30 NBA team ids (its team list can't be read from a browser)
    const teams={};await Promise.all(ids.map(async id=>{try{teams[id]={g:await nbaTeamGames(id)}}catch{}}));
    const R=nbaRatings(teams);
    let mo=null;if(S.moKey&&typeof moCall==='function'){try{mo=await moCall('/odds?site=com&links=1&league=NBA',15*60e3)}catch(e){moStatus.nba='❌ '+e.message}}
    nba.games=evs.map(e=>nbaGame(e,teams,R,mo)).filter(Boolean).sort((a,b)=>a.ts-b.ts);nba.teams=teams;nba.at=Date.now();nba.err=null;
    if(mo)moStatus.nba=`✅ bet365 prices on ${nba.games.filter(g=>g.book==='bet365').length} games`;
  }catch(e){nba.err=String(e.message||e)}finally{nba.loading=null}})();
  return nba.loading;
}
function nbaGame(e,teams,R,mo){
  const c=e.competitions?.[0];if(!c)return null;const H=c.competitors.find(x=>x.homeAway==='home'),A=c.competitors.find(x=>x.homeAway==='away');if(!H||!A)return null;
  const st=c.status?.type?.state,ts=Date.parse(e.date)/1000;
  const g={id:e.id,ts,state:st,home:H.team.shortDisplayName||H.team.displayName,away:A.team.shortDisplayName||A.team.displayName,hn:H.team.displayName,an:A.team.displayName,
    hab:H.team.abbreviation,aab:A.team.abbreviation,hid:H.team.id,aid:A.team.id,hrec:H.records?.[0]?.summary,arec:A.records?.[0]?.summary,hs:+(H.score||0),as:+(A.score||0),detail:c.status?.type?.shortDetail};
  const rh=R.r[g.hid],ra=R.r[g.aid];if(!rh||!ra)return g;
  const b2b=id=>{const last=(teams[id]?.g||[]).slice(-1)[0];return last&&ts*1000-Date.parse(last.d)<30*36e5};
  g.b2b={h:b2b(g.hid),a:b2b(g.aid)};
  g.ph=R.L+(rh.o-R.L)+(ra.d-R.L)+1.4-(g.b2b.h?0.9:0)+(g.b2b.a?0.9:0);
  g.pa=R.L+(ra.o-R.L)+(rh.d-R.L)-1.4+(g.b2b.h?0.9:0)-(g.b2b.a?0.9:0);
  const mu=g.ph-g.pa,tot=g.ph+g.pa;g.mu=mu;g.tot=tot;
  const l5=id=>(teams[id]?.g||[]).slice(-5);g.l5={h:l5(g.hid),a:l5(g.aid)};
  // prices: bet365 (MoviOdds) first, else DraftKings from ESPN's scoreboard
  const pr={};let book=null;
  const mm=mo&&(mo.matches||[]).find(m=>!m.in_play&&Math.abs(Date.parse(m.kickoff_utc)/1000-ts)<4*3600&&teamMatch(m.home,g.hn)>0&&teamMatch(m.away,g.an)>0);
  if(mm){book='bet365';g.b365link=mm.links?.prematch||mm.links?.match;for(const q of mm.quotes||[]){if(q.suspended||!(q.odds_dec>1))continue;const sd=teamMatch(q.side,g.hn)>0?'h':teamMatch(q.side,g.an)>0?'a':null,ln=String(q.line||''),lab=String(q.label||'').trim();
    if(/to win/i.test(ln)&&sd)pr['ML|'+sd]=q.odds_dec;
    else if(/^line$/i.test(ln)&&sd&&isFinite(parseFloat(lab)))pr[`SP|${sd}|${parseFloat(lab)}`]=q.odds_dec;
    else if(/total/i.test(ln)){const m=lab.match(/^(O|U|Over|Under)\s*([\d.]+)$/i);if(m)pr[`OU|${m[1][0].toUpperCase()}|${+m[2]}`]=q.odds_dec}}}
  if(!Object.keys(pr).length){const o=c.odds?.[0];if(o){book=(o.provider?.name||'DraftKings');
    const ml=x=>x!=null&&typeof amer==='function'?amer(x):null,cl=x=>ml(x?.close?.odds??x?.open?.odds);
    const mh=ml(o.homeTeamOdds?.moneyLine)||cl(o.moneyline?.home),ma=ml(o.awayTeamOdds?.moneyLine)||cl(o.moneyline?.away);if(mh)pr['ML|h']=mh;if(ma)pr['ML|a']=ma;
    const m=String(o.details||'').match(/^([A-Z]+)\s+([-+]?[\d.]+)$/);if(m){const v=+m[2],hl=m[1]===g.hab?v:-v;pr[`SP|h|${hl}`]=ml(o.homeTeamOdds?.spreadOdds)||cl(o.pointSpread?.home)||1.91;pr[`SP|a|${-hl}`]=ml(o.awayTeamOdds?.spreadOdds)||cl(o.pointSpread?.away)||1.91}
    const ou=+o.overUnder;if(ou){pr[`OU|O|${ou}`]=ml(o.overOdds)||cl(o.total?.over)||1.91;pr[`OU|U|${ou}`]=ml(o.underOdds)||cl(o.total?.under)||1.91}}}
  g.book=book;
  // what the price itself expects: the handicap line and the total line
  {const sp=Object.keys(pr).filter(k=>k.startsWith('SP|h|')).map(k=>+k.split('|')[2]);if(sp.length){const l=sp.sort((a,b)=>Math.abs(pr['SP|h|'+a]-1.91)-Math.abs(pr['SP|h|'+b]-1.91))[0];g.mkMu=-l}
   const ou=Object.keys(pr).filter(k=>k.startsWith('OU|O|')).map(k=>+k.split('|')[2]);if(ou.length)g.mkTot=ou.sort((a,b)=>Math.abs(pr['OU|O|'+a]-1.91)-Math.abs(pr['OU|O|'+b]-1.91))[0]}
  // when BetLab is miles away from the price, the price probably knows something (injuries, rest): don't call it value
  g.trust={side:g.mkMu==null||Math.abs(mu-g.mkMu)<=6,tot:g.mkTot==null||Math.abs(tot-g.mkTot)<=8};
  // markets: model chance, margin-free price chance, blend, value
  const pm=id=>{const p=id.split('|');if(p[0]==='ML')return p[1]==='h'?Phi(mu/12.5):1-Phi(mu/12.5);
    if(p[0]==='SP'){const l=+p[2];return p[1]==='h'?Phi((mu+l)/12.5):Phi((-mu+l)/12.5)}
    if(p[0]==='OU'){const l=+p[2];return p[1]==='O'?Phi((tot-l)/17.5):1-Phi((tot-l)/17.5)}};
  const pair=id=>{const p=id.split('|');return p[0]==='ML'?'ML|'+(p[1]==='h'?'a':'h'):p[0]==='SP'?`SP|${p[1]==='h'?'a':'h'}|${-p[2]}`:`OU|${p[1]==='O'?'U':'O'}|${p[2]}`};
  const lab=id=>{const p=id.split('|'),n=s=>s==='h'?g.home:g.away;return p[0]==='ML'?`${n(p[1])} to win`:p[0]==='SP'?`${n(p[1])} ${+p[2]>0?'+':''}${p[2]}`:`${p[1]==='O'?'Over':'Under'} ${p[2]} points`};
  const hit=id=>{const p=id.split('|');const f=(gs,fn)=>[gs.filter(fn).length,gs.length];
    if(p[0]==='ML'){const s=p[1];return {[s]:f(g.l5[s],x=>x.pf>x.pa)}}
    if(p[0]==='SP'){const s=p[1],l=+p[2];return {[s]:f(g.l5[s],x=>x.pf-x.pa+l>0)}}
    const l=+p[2],o=p[1]==='O';return {h:f(g.l5.h,x=>o?x.pf+x.pa>l:x.pf+x.pa<l),a:f(g.l5.a,x=>o?x.pf+x.pa>l:x.pf+x.pa<l)}};
  g.markets=Object.entries(pr).map(([id,odds])=>{const a=pm(id),o2=pr[pair(id)],mk=o2?(1/odds)/((1/odds)+(1/o2)):1/odds/1.045;const p=0.3*a+0.7*mk;
    const ok=id.startsWith('OU')?g.trust.tot:g.trust.side;return {id,label:lab(id),odds,book,pm:a,mk,p,edge:p*odds-1,ok,h5:hit(id)}}).sort((x,y)=>x.id<y.id?-1:1);
  return g;
}
const nbaH5=h=>Object.entries(h||{}).map(([k,v])=>`<span class="h5 ${v[0]/v[1]>=0.8?'pos':v[0]/v[1]<0.4?'neg':''}">${k==='h'?'H':'A'} ${v[0]}/${v[1]}</span>`).join(' ');
function nbaValue(){return nba.games.filter(g=>g.state==='pre'&&g.ts>Date.now()/1000+300).flatMap(g=>(g.markets||[]).filter(m=>m.ok&&m.edge>=0.03&&m.odds>=1.4&&m.odds<=4).map(m=>({g,m}))).sort((a,b)=>b.m.edge-a.m.edge)}
async function renderNba(){
  const el=$('#s-nba');if(!el)return;
  if(!nba.games.length){el.innerHTML='<div class="card">Loading NBA games and every team\'s recent results…</div>';await nbaLoad();}
  if(nba.err&&!nba.games.length){el.innerHTML=`<div class="card">Couldn't load the NBA (${esc(nba.err)}). <button class="sm" onclick="nbaLoad(true).then(renderNba)">Try again</button></div>`;return}
  const now=Date.now()/1000,list=nba.games.filter(g=>g.state!=='post'||now-g.ts<12*3600),val=nbaValue();if(nbaOff>=val.length)nbaOff=0;const vs=val.slice(nbaOff,nbaOff+5);
  const rec=s=>s?`<span class="small muted">${esc(s)}</span>`:'';
  el.innerHTML=`<div class="card"><h3 style="display:flex;align-items:center;gap:8px">🏀 Best NBA bets <span class="grow"></span>${val.length>5?`<button class="sm ghost" onclick="nbaOff+=5;renderNba()">↻ Show others</button>`:''}</h3>
    <div class="small muted" style="margin:-4px 0 6px">${S.moKey?'bet365 prices from MoviOdds where listed.':'DraftKings prices from ESPN. Add a free MoviOdds key in Settings for bet365\'s own prices.'} BetLab's chance (30% its model, 70% the price) must beat the price by 3%+. When BetLab's expected score is far from the price's, the price probably knows about injuries or rest, so those aren't counted.</div>
    ${vs.length?vs.map(({g,m})=>`<div class="lrow"><div class="ll"><b>${esc(m.label)}</b><div class="small muted">${esc(g.away)} @ ${esc(g.home)} · ${fmtTime(g.ts)} · BetLab ${pct(m.p)} · last 5 ${nbaH5(m.h5)}</div></div><div class="lr"><b>${fracNice(m.odds)}</b><div class="small muted">${esc(m.book)}</div><div class="small pos">+${(m.edge*100).toFixed(0)}%</div></div></div>`).join('')
      :'<div class="muted small">Nothing beats the price by enough right now. NBA prices are hard to beat, so this is often empty.</div>'}</div>
  ${list.map(g=>`<div class="card mbox"><div class="mtop"><span>NBA</span><span>${g.state==='pre'?fmtTime(g.ts):`<b class="${g.state==='in'?'pos':''}">${esc(g.detail||'')}</b>`}</span></div>
    <div class="mteams">${esc(g.away)} ${rec(g.arec)} <span class="muted">@</span> ${esc(g.home)} ${rec(g.hrec)}</div>
    ${g.state!=='pre'?`<div class="pricebar"><div class="pbig">${g.as} – ${g.hs}</div></div>`:''}
    ${g.ph?`<div class="small" style="margin:-4px 0 8px">BetLab expects <b>${esc(g.away)} ${Math.round(g.pa)} – ${Math.round(g.ph)} ${esc(g.home)}</b> · ${esc(g.mu>0?g.home:g.away)} by ${Math.abs(g.mu).toFixed(1)}, total ${g.tot.toFixed(0)}${g.mkMu!=null?` · the price expects ${esc(g.mkMu>0?g.home:g.away)} by ${Math.abs(g.mkMu)}${g.trust.side?'':' <span class="warn">(far from BetLab: probably team news)</span>'}`:''}${g.b2b?.h?` · <span class="warn">${esc(g.home)} played last night</span>`:''}${g.b2b?.a?` · <span class="warn">${esc(g.away)} played last night</span>`:''}</div>`:''}
    ${g.state==='pre'?`<div class="btnrow" style="margin:0 0 6px">${b365Btn(g.b365link,'nba')}</div>`:''}
    ${g.state==='pre'?((g.markets||[]).length?g.markets.map(m=>`<div class="lrow"><div class="ll">${m.ok&&m.edge>=0.03?'<span class="tag" style="margin:0 6px 0 0;background:#2a3313;color:var(--acc)">VALUE</span>':''}${esc(m.label)}<div class="small muted">BetLab ${pct(m.p)} · price says ${pct(m.mk)} · last 5 ${nbaH5(m.h5)}</div></div><div class="lr lrb"><div><b>${fracNice(m.odds)}</b><div class="small muted">${esc(m.book)}</div></div><button class="sm ghost" onclick="nbaTrack('${g.id}','${m.id}')">Track</button></div></div>`).join('')
      :`<div class="small muted">No prices yet. BetLab's chances: ${esc(g.home)} ${g.mu!=null?pct(Phi(g.mu/12.5)):'-'} to win.</div>`):''}
  </div>`).join('')||'<div class="card muted">No NBA games in the next day.</div>'}
  <div class="small muted" style="margin:6px 4px 14px">Last 5 = how often it would have landed in each team's last 5 games. The model doesn't know about injuries or rested stars: check team news before you bet.</div>`;
}
// settle an NBA leg from ESPN (used by My bets and BetLab's own record)
async function nbaResult(id){const js=await nbaGet(`${NBA}/summary?event=${id}`,0);const c=js.header?.competitions?.[0];if(!c)return null;
  const H=c.competitors.find(x=>x.homeAway==='home'),A=c.competitors.find(x=>x.homeAway==='away');return {state:c.status?.type?.state,done:!!c.status?.type?.completed,hs:+H.score,as:+A.score}}
function nbaJudge(mid,r){if(!r||!r.done)return null;const p=mid.split('|'),m=r.hs-r.as,t=r.hs+r.as;
  if(p[0]==='ML')return (p[1]==='h'?m>0:m<0)?'won':'lost';
  if(p[0]==='SP'){const v=(p[1]==='h'?m:-m)+(+p[2]);return v>0?'won':v<0?'lost':'void'}
  if(p[0]==='OU'){const l=+p[2];return t===l?'void':(p[1]==='O'?t>l:t<l)?'won':'lost'}return null}
{const _ot=window.onTab;window.onTab=t=>{_ot&&_ot(t);if(t==='nba')renderNba()}}
// My bets: NBA legs settle from ESPN
{const _ls=legState;legState=function(l){if(l&&l.kind==='nba'){const r=nbaRes[l.id];if(!r)return 'pending';return nbaJudge(l.mid,r)||(r.state==='in'?'live':'pending')}return _ls(l)};
 const _rb=refreshBets;refreshBets=async function(){const ids=[...new Set(bets.filter(b=>!['won','lost','void'].includes(b.status)).flatMap(b=>b.legs).filter(l=>l.kind==='nba').map(l=>l.id))];
   await Promise.all(ids.map(async id=>{try{nbaRes[id]=await nbaResult(id)}catch{}}));return _rb.apply(this,arguments)}}
var nbaRes={};
function nbaTrack(gid,mid){const g=nba.games.find(x=>x.id===gid),m=g?.markets.find(x=>x.id===mid);if(!m)return;
  const o=+prompt(`Price you got for ${m.label}?`,m.odds.toFixed(2));if(!o||o<=1)return;
  addBet({legs:[{kind:'nba',id:gid,mid,label:m.label,match:`${g.away} @ ${g.home}`,ts:g.ts,p:m.p}],odds:o,stake:S.unit,modelP:m.p,kind:'single',source:'mine'});toast('Tracked in My bets')}
if($('#s-nba')?.classList.contains('on'))renderNba();
