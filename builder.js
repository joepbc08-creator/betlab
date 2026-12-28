/* ============================== BUILDERS TAB ==============================
   Two parts:
   1. BetLab's builders: one box per match, built to a target bet365 price, with "Different legs" to get another version.
   2. Build your own: pick a match, then tap bets by category like bet365's Bet Builder. The price shown is
      what bet365 would roughly pay: 0.8 ÷ the chance that all the legs land together. */
let bMode=(()=>{try{return localStorage.getItem('bl_bmode')||'auto'}catch{return 'auto'}})();
let own=store.get('own',{fx:null,ids:[]}),ownCat='pop';
const setBMode=m=>{bMode=m;try{localStorage.setItem('bl_bmode',m)}catch{}renderBigBuilders();window.scrollTo(0,0)};
const fracNice=dec=>{if(!dec)return '-';const v=dec-1;
  if(v<1){const f=[[1,5],[1,4],[2,7],[1,3],[2,5],[4,9],[1,2],[8,15],[4,7],[8,13],[4,6],[8,11],[4,5],[5,6],[10,11],[1,1]];let b=f[0];for(const x of f)if(Math.abs(x[0]/x[1]-v)<Math.abs(b[0]/b[1]-v))b=x;return b[0]===b[1]?'Evens':b[0]+'/'+b[1]}
  if(v<10){const h=Math.round(v*2);return h%2?h+'/2':h/2+'/1'}return Math.round(v)+'/1'};
const oneIn=p=>p>0?`1 in ${Math.max(1,Math.round(1/p))}`:'-';
const segHTML=()=>`<div class="seg"><span class="${bMode==='auto'?'on':''}" onclick="setBMode('auto')">BetLab's builders</span><span class="${bMode==='own'?'on':''}" onclick="setBMode('own')">Build your own</span></div>`;

function renderBigBuilders(){
  const el=$('#s-big');
  if(!fixtures.length){el.innerHTML=`${segHTML()}<div class="card empty-state"><div class="big-ic">⚽</div><b>No matches loaded yet</b><div class="muted small">Tap <b>↻ Scan</b> at the top. BetLab pulls every team's last 8 games and simulates each match 10,000 times.</div><button onclick="$('#scanBtn').click()">↻ Scan matches</button></div>`;return}
  if(bMode==='own')return renderOwn(el);
  const list=fixtures.filter(f=>f.markets&&dayOK(f.ts)&&f.ts>Date.now()/1000-60&&(!bigLeague||f.lid===bigLeague)).sort((a,b)=>a.ts-b.ts);
  el.innerHTML=`${segHTML()}${filterBar()}
  <div class="chips" style="margin-bottom:8px">${[[17,'Premier League'],[0,'All leagues']].map(([k,n])=>`<span class="chip ${bigLeague===k?'on':''}" onclick="bigLeague=${k};renderBigBuilders()">${n}</span>`).join('')}</div>
  <div class="chips" style="margin-bottom:12px"><span class="small muted" style="align-self:center">Price about:</span>${[[4,'4/1'],[10,'10/1'],[20,'20/1'],[45,'45/1'],[100,'100/1']].map(([n,l])=>`<span class="chip ${bigT===n?'on':''}" onclick="bigT=${n};renderBigBuilders()">${l}</span>`).join('')}</div>
  <details class="howto"><summary>How the price is worked out</summary>bet365 prices a builder on how likely <b>all</b> the legs are to land together, then takes its cut. So BetLab's price is about 0.8 ÷ the chance of the whole builder in 10,000 simulations of the match. Every leg is in bet365's Bet Builder and landed in 4 of the last 5 games (3 of 5 when marked). Check the real price in the app before you bet: if bet365 pays more than BetLab's price, it's good value.</details>
  ${list.length?list.map(fx=>{const b=bigBuilder(fx,bigT);
    const head=`<div class="mtop"><span>${esc(fx.league)}</span><span>${fmtTime(fx.ts)}${fx.xi?' · <b class="pos">line-ups out</b>':''}</span></div><div class="mteams">${esc(fx.home)} <span class="muted">v</span> ${esc(fx.away)}</div>${typeof matchupHTML==='function'?matchupHTML(fx):''}`;
    if(!b.reached)return `<div class="card mbox">${head}<div class="muted small">Not enough strong bet365 builder legs to reach about ${bigT}/1 in this match. Try a lower price.</div></div>`;
    const val=b.est*b.joint;
    return `<div class="card mbox" id="big-${fx.id}">${head}
      <div class="pricebar"><div><div class="pbig">${fracNice(b.est)}</div><div class="small muted">BetLab's estimate of bet365's price</div></div>
        <div class="pstat"><b>${oneIn(b.joint)}</b><span>lands</span></div><div class="pstat"><b>${b.legs.length}</b><span>legs</span></div></div>
      <details class="legs"><summary>See the ${b.legs.length} legs${b.weak?` <span class="warn small">· ${b.weak} landed 3 of 5</span>`:''}</summary>
        ${b.legs.map(m=>{const o=legOdds(m);return `<div class="lrow"><div class="ll">${esc(m.label)}${m.player?'<span class="tag">PLAYER</span>':''}<div class="small muted">Last 5 ${h5HTML(m.h5,fx)} · chance ${pct(m.pm)} · ${legNote(m,fx)}</div></div><div class="lr"><b>${fracNice(o.v)}</b><div class="small muted">${o.real?'bet365':'est.'}</div></div></div>`}).join('')}
        ${legsNote(b.legs)}
      </details>
      <div class="btnrow" style="margin-bottom:6px">${b365Btn(fx.b365link,'football')}${copyBtn(betText(`${fx.home} v ${fx.away}`,fmtTime(fx.ts),b.legs.map(m=>m.label),b.est),'Copy builder')}</div><div class="btnrow"><button onclick="addBig(${fx.id})">Add to slip</button><button class="ghost" onclick="ownFromBig(${fx.id})">Edit</button><button class="ghost" onclick="bigAgain(${fx.id})">↻ Different legs</button></div></div>`}).join('')
  :'<div class="card muted">No matches for this filter.</div>'}`;
}
function ownFromBig(fxId){const fx=fixtures.find(f=>f.id===fxId);const b=fx&&bigBuilder(fx,bigT);if(!b)return;own={fx:fxId,ids:b.legs.map(l=>l.id)};store.set('own',own);ownCat='pop';setBMode('own')}

/* ---------- Build your own ---------- */
const OWN_CATS=[['pop','Popular'],['res','Result'],['goals','Goals'],['corners','Corners'],['cards','Cards'],['shots','Player shots'],['score','Scorers'],['pfoul','Player fouls & cards'],['most','Team stats']];
function ownCatOf(m){const p=m.id.split('|');
  if(p[0]==='RES'||p[0]==='DC'||p[0]==='BTTS')return 'res';
  if(p[0]==='PL')return p[2]==='g'?'score':p[2]==='sh'||p[2]==='sot'?'shots':'pfoul';
  if(p[0]==='MOST')return 'most';
  const st=p[0]==='TOT'?p[1]:p[2];return st==='g'?'goals':st==='corners'?'corners':st==='yc'?'cards':null}
function ownMarkets(fx){return (fx.markets||[]).filter(m=>onB365(m.id)&&m.pm>0.03&&m.pm<0.97&&!/^MOST\|.*\|x$/.test(m.id))}
// what the legs pay multiplied together, against the builder estimate: bet365 always pays less on a builder than this
function legsNote(legs){const mult=legs.reduce((a,m)=>a*legOdds(m).v,1),real=legs.filter(m=>legOdds(m).real).length;
  return `<div class="small muted" style="padding:8px 0 2px">Each leg's own price${real?` (${real} real bet365 price${real===1?'':'s'} from MoviOdds, the rest estimated)`:' (estimated)'}. Multiplied together they make ${fracNice(mult)}; bet365 always pays less than that on a builder, so BetLab's estimate is lower. No free feed gives bet365's real builder price, so check it in bet365 before you bet.</div>`}
function legOdds(m){return {v:legP(m),real:!!m.b365}}
function renderOwn(el){
  const fx=fixtures.find(f=>f.id===own.fx&&f.markets);
  if(!fx){const list=fixtures.filter(f=>f.markets&&f.ts>Date.now()/1000-60&&dayOK(f.ts)).sort((a,b)=>a.ts-b.ts);
    el.innerHTML=`${segHTML()}${filterBar()}<div class="small muted" style="margin:0 2px 10px">Pick a match to build your own bet.</div>
    <div class="mgrid">${list.map(f=>`<div class="card mbox tap" onclick="ownPick(${f.id})"><div class="mtop"><span>${esc(f.league)}</span><span>${fmtTime(f.ts)}</span></div><div class="mteams">${esc(f.home)} <span class="muted">v</span> ${esc(f.away)}</div></div>`).join('')||'<div class="card muted">No matches for this filter.</div>'}</div>`;return}
  const ms=ownMarkets(fx),sel=own.ids.map(id=>ms.find(m=>m.id===id)||fx.markets.find(m=>m.id===id)).filter(Boolean);
  let rows=ownCat==='pop'?ms.filter(m=>{const r=l5rate(m.h5);return r!=null&&r>=0.8&&m.pm>=0.45&&m.pm<=0.93&&!/\|[OU]\|0\.5$/.test(m.id)}).sort((a,b)=>b.pm-a.pm).slice(0,30):ms.filter(m=>ownCatOf(m)===ownCat);
  if(ownCat!=='pop')rows.sort((a,b)=>(a.fam<b.fam?-1:a.fam>b.fam?1:0)||((a.line||0)-(b.line||0))||(b.pm-a.pm));
  // group rows into boxes by market (e.g. "Total corners", or one player)
  const grpName=m=>{const p=m.id.split('|');if(p[0]==='PL')return p.slice(5).join(' ')+' · '+(p[4]==='h'?fx.home:fx.away);
    if(p[0]==='TOT')return 'Match '+({g:'goals',corners:'corners',yc:'cards'}[p[1]]||p[1]);if(p[0]==='TEAM')return (p[1]==='h'?fx.home:fx.away)+' '+({g:'goals',corners:'corners',yc:'cards'}[p[2]]||p[2]);
    if(p[0]==='MOST')return 'Most '+({sot:'shots on target',shots:'shots',corners:'corners',yc:'cards'}[p[1]]||p[1]);if(p[0]==='BTTS')return 'Both teams to score';if(p[0]==='DC')return 'Double chance';return 'Match result'};
  const groups=[];if(ownCat==='pop')groups.push(['Landed 4+ of the last 5, most likely first',rows]);else{const g=new Map();for(const m of rows){const k=grpName(m);if(!g.has(k))g.set(k,[]);g.get(k).push(m)}groups.push(...g)}
  const joint=sel.length&&fx.sims?jointProb(fx,sel.map(m=>m.id)):null,price=joint?b365BuilderPrice(joint,sel):null;
  el.innerHTML=`${segHTML()}
  <div class="card mbox"><div class="tapx" style="margin-bottom:8px" onclick="ownPick(null)">‹ All matches</div><div class="mtop"><span>${esc(fx.league)}</span><span>${fmtTime(fx.ts)}</span></div>
    <div class="mteams">${esc(fx.home)} <span class="muted">v</span> ${esc(fx.away)}</div>
    <div class="btnrow" style="margin-top:8px"><span class="small muted" style="align-self:center">Fill it for me at about</span>${[4,10,20,45].map(n=>`<button class="ghost sm" onclick="ownAuto(${n})">${n}/1</button>`).join('')}</div></div>
  <div class="cats">${OWN_CATS.map(([k,n])=>`<span class="chip ${ownCat===k?'on':''}" onclick="ownCat='${k}';renderBigBuilders()">${n}</span>`).join('')}</div>
  ${groups.map(([g,list])=>`<div class="card mk"><div class="mkh">${esc(g)}</div>${list.map(m=>{const on=own.ids.includes(m.id),o=legOdds(m);
    return `<div class="opt ${on?'on':''}" onclick="ownTog('${m.id.replace(/'/g,"\\'")}')"><div class="ol">${esc(m.label)}<div class="small muted">Last 5: ${h5HTML(m.h5,fx)} · chance ${pct(m.pm)}</div></div><div class="oo">${o.real?'':'<span class="small muted">est. </span>'}${fracNice(o.v)}</div></div>`}).join('')}</div>`).join('')||'<div class="card muted">Nothing in this section for this match.</div>'}
  <div style="height:${sel.length?130:20}px"></div>
  ${sel.length?`<div class="ownbar"><div class="obtop"><div><b>${sel.length} leg${sel.length>1?'s':''}</b> <span class="small muted">· lands ${oneIn(joint)}</span></div><div class="pbig">${fracNice(price)}</div></div>
    <div class="small muted one" style="margin:2px 0 8px">${sel.map(m=>esc(m.label)).join(' · ')}</div>
    <div class="btnrow" style="margin-bottom:6px">${b365Btn(fx.b365link,'football')}${copyBtn(betText(`${fx.home} v ${fx.away}`,fmtTime(fx.ts),sel.map(m=>m.label),price),'Copy builder')}</div>
    <div class="btnrow"><button onclick="ownTrack()">Track this bet</button><button class="ghost" onclick="ownToSlip()">Add to slip</button><button class="ghost" onclick="own.ids=[];store.set('own',own);renderBigBuilders()">Clear</button></div></div>`:''}`;
}
function ownPick(id){own={fx:id,ids:id===own.fx?own.ids:[]};store.set('own',own);ownCat='pop';renderBigBuilders();window.scrollTo(0,0)}
function ownTog(id){const fx=fixtures.find(f=>f.id===own.fx);if(!fx)return;const m=fx.markets.find(x=>x.id===id);if(!m)return;
  if(own.ids.includes(id))own.ids=own.ids.filter(x=>x!==id);
  else{own.ids=own.ids.filter(x=>{const o=fx.markets.find(y=>y.id===x);return !o||o.fam!==m.fam});own.ids.push(id)} // one choice per market, like bet365
  store.set('own',own);const y=window.scrollY;renderBigBuilders();window.scrollTo(0,y)}
function ownAuto(n){const fx=fixtures.find(f=>f.id===own.fx);if(!fx)return;const b=bigBuilder(fx,n);if(!b.legs.length){toast('Not enough strong legs in this match');return}
  own.ids=b.legs.map(l=>l.id);store.set('own',own);ownCat='pop';renderBigBuilders();toast(b.reached?`${b.legs.length} legs, about ${fracNice(b.est)}`:`Best it could do: about ${fracNice(b.est)}`)}
function ownLegs(fx){return own.ids.map(id=>fx.markets.find(m=>m.id===id)).filter(Boolean).map(m=>({eventId:fx.id,mid:m.id,label:m.label,names:{home:fx.home,away:fx.away},match:`${fx.home} v ${fx.away}`,ts:fx.ts,odds:null,p:m.pm}))}
function ownToSlip(){const fx=fixtures.find(f=>f.id===own.fx);if(!fx)return;slip=slip.filter(l=>l.eventId!==fx.id).concat(ownLegs(fx));store.set('slip',slip);renderSlip();toast('Added to the slip')}
function ownTrack(){const fx=fixtures.find(f=>f.id===own.fx);if(!fx||!own.ids.length)return;const j=jointProb(fx,own.ids),est=b365BuilderPrice(j,own.ids.map(id=>fx.markets.find(m=>m.id===id)).filter(Boolean));
  const o=+prompt(`What price does bet365 give? (decimal odds, BetLab thinks about ${est.toFixed(2)})`,est.toFixed(2));if(!o||o<=1)return;
  const st=+prompt('Stake (£)?',S.unit||5);if(!st)return;
  addBet({legs:ownLegs(fx),odds:o,stake:st,modelP:j,kind:'builder',source:'mine'});own.ids=[];store.set('own',own);renderBigBuilders();toast('Tracked. It updates live in My bets.')}

/* ---------- Today: BetLab's own bets for today, one box per match or race ---------- */
function todayLedgerHTML(){
  if(!ledger)return '';
  const k=new Date().toLocaleDateString('en-CA',{timeZone:'Europe/London'});
  const ps=ledger.picks.filter(p=>p.day===k);
  if(!ps.length)return `<div class="card"><h3>🤖 BetLab's bets today</h3><div class="muted small">BetLab picks its bets from 8am UK time. Nothing yet today.</div></div>`;
  const g=new Map();for(const p of ps.sort((a,b)=>a.ts-b.ts)){if(!g.has(p.match))g.set(p.match,[]);g.get(p.match).push(p)}
  const pill=p=>p.status==='won'?'<span class="st won">WON</span>':p.status==='lost'?'<span class="st lost">LOST</span>':p.status==='void'?'<span class="st">VOID</span>':'<span class="st wait">WAITING</span>';
  const pl=ps.reduce((a,p)=>a+(p.pl||0),0),open=ps.filter(p=>!['won','lost','void'].includes(p.status)).length;
  return `<div class="card"><h3 style="display:flex;gap:8px;align-items:center">🤖 BetLab's bets today <span class="grow"></span><span class="small ${pl>0?'pos':pl<0?'neg':'muted'}">${pl?(pl>0?'+':'−')+'£'+Math.abs(pl).toFixed(2):''}</span></h3>
    <div class="small muted" style="margin:-4px 0 8px">${ps.length} bets at £${ledger.stake||5} each · ${open} still to play</div>
    ${[...g].map(([m,list])=>`<div class="dbox"><div class="mtop"><span>${esc(list[0].sport==='racing'?'Racing':list[0].league||'')}</span><span>${fmtTime(list[0].ts)}</span></div><div class="mteams">${esc(m)}</div>
      ${list.map(p=>`<div class="lrow"><div class="ll"><b>${esc(p.bet)}</b><div class="small muted">${esc((p.why||[]).slice(0,2).join(' · '))}</div></div><div class="lr"><b>${fracNice(p.odds)}</b><div>${pill(p)}</div></div></div>`).join('')}</div>`).join('')}</div>`;
}

/* ---------- Model picks: every match in its own box, best bets first ---------- */
let picksMore=new Set();
function renderPicks(){
  const el=$('#s-picks');
  if(!fixtures.length){el.innerHTML=`<div class="card empty-state"><div class="big-ic">📊</div><b>No matches loaded yet</b><div class="muted small">Tap <b>↻ Scan</b> at the top. For every match, BetLab looks at each team's last ${S.formN} games, simulates the match ${S.sims.toLocaleString()} times and checks how often each bet landed in the last 5.</div><button onclick="$('#scanBtn').click()">↻ Scan matches</button></div>`;return}
  const now=Date.now()/1000,fxs=fixtures.filter(f=>f.markets&&dayOK(f.ts)&&f.ts>now-60).sort(byTime(f=>f.ts,f=>0));
  const ok5=h=>h&&(h.p?h.p[1]>=4&&h.p[0]/h.p[1]>=0.8:['h','a'].every(k=>!h[k]||(h[k][1]>=4&&h[k][0]/h[k][1]>=0.8)));
  el.innerHTML=`${filterBar()}<div class="small muted" style="margin:0 2px 10px">Each match's best bets: <b class="pos">value</b> = bet365's price is better than BetLab's chance says it should be; <b>🔥</b> = landed in 4+ of the last 5. Tap <b>+</b> to add to your slip.</div>
  ${fxs.length?fxs.map(fx=>{
    const val=fx.markets.filter(m=>m.odds&&m.edge>=S.minEdge&&m.odds<=S.maxOdds).sort((a,b)=>b.edge-a.edge);
    const seen=new Set(val.map(m=>m.fam));
    const hot=fx.markets.filter(m=>!seen.has(m.fam)&&ok5(m.h5)&&m.pm>=0.6&&m.pm<=0.95&&!/^(CS|HCP|DNB)/.test(m.id)&&!/\|[OU]\|0\.5$/.test(m.id)&&onB365(m.id))
      .sort((a,b)=>(b.h5.rate+b.pm)-(a.h5.rate+a.pm)).filter(m=>{if(seen.has(m.fam))return false;seen.add(m.fam);return true});
    const rows=[...val.map(m=>({m,t:'val'})),...hot.map(m=>({m,t:'hot'}))],n=picksMore.has(fx.id)?rows.length:4;
    return `<div class="card mbox"><div class="mtop"><span>${esc(fx.league)}</span><span>${fmtTime(fx.ts)}${fx.xi?' · <b class="pos">line-ups out</b>':''}</span></div>
      <div class="mteams">${esc(fx.home)} <span class="muted">v</span> ${esc(fx.away)}</div>
      ${rows.length?rows.slice(0,n).map(({m,t})=>`<div class="lrow"><div class="ll">${t==='val'?'<span class="tag" style="margin:0 6px 0 0;background:#2a3313;color:var(--acc)">VALUE</span>':'🔥 '}${esc(m.label)}
          <div class="small muted">Last 5: ${h5HTML(m.h5,fx)} · BetLab ${pct(t==='val'?m.p:m.pm)}${t==='val'?` · <span class="pos">+${(m.edge*100).toFixed(0)}% value</span>`:''}</div></div>
          <div class="lr lrb"><div><b>${m.odds?fracNice(m.odds):'<span class="small muted">est. </span>'+fracNice(0.92/m.pm)}</b>${m.odds&&m.book?`<div class="small muted">${esc(m.book)}</div>`:''}</div><button class="sm addb" onclick="addToSlip(${fx.id},'${m.id.replace(/'/g,"\\'")}')">+</button></div></div>`).join('')
        :'<div class="muted small">No bet here stands out.</div>'}
      <div class="btnrow">${b365Btn(fx.b365link,'football')}${rows.length>4?`<button class="ghost sm" onclick="picksMore.has(${fx.id})?picksMore.delete(${fx.id}):picksMore.add(${fx.id});renderPicks()">${picksMore.has(fx.id)?'Show fewer':`Show all ${rows.length}`}</button>`:''}
        <button class="ghost sm" onclick="own={fx:${fx.id},ids:[]};store.set('own',own);bMode='own';document.querySelector('[data-t=big]').click()">Build a bet on this match</button></div></div>`}).join('')
  :'<div class="card muted">No matches for this filter.</div>'}`;
}
