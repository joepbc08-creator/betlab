/* ============================== MATCHUP: LEAGUE TABLE + LINE-UPS ==============================
   The base model already plays each team's attack against the other's defence (last N games).
   On top of that:
   1. League table (ESPN standings): points and goal difference per game for both teams. The bigger the gap,
      the more the stronger side's shots, corners and goals are tilted up and the weaker side's tilted down
      (up to about 13% each way for 1st v 20th), and the weaker side commits a few more fouls and cards.
      Shrunk early in the season (fewer games = smaller effect).
   2. Line-ups: once the XI is confirmed, regulars who aren't starting take their share of the team's shots
      with them: e.g. a striker with 30% of the team's shots on target out = about 15% fewer for the team. */
const TAB={};
async function loadTables(list){
  const lids=[...new Set(list.map(f=>f.lid))];
  await Promise.all(lids.map(async lid=>{const slug=SLUG[lid];if(!slug)return;
    const c=store.get('tabc',{});if(c[lid]&&Date.now()-c[lid].t<6*36e5){TAB[lid]=c[lid].v;return}
    try{const r=await fetch(`https://site.api.espn.com/apis/v2/sports/soccer/${slug}/standings`);if(!r.ok)return;const js=await r.json();
      const v={};const groups=js.children?.length?js.children:[js];
      for(const g of groups)for(const e of g.standings?.entries||[]){const st=Object.fromEntries((e.stats||[]).map(s=>[s.name,s.value]));const n=st.gamesPlayed||0;
        v[+e.team.id]={rank:st.rank,pts:st.points,n,ppg:n?st.points/n:0,gd:n?(st.pointDifferential||0)/n:0}}
      const of=Object.keys(v).length;for(const k in v)v[k].of=of;
      TAB[lid]=v;c[lid]={t:Date.now(),v};try{store.set('tabc',c)}catch{}}catch(e){console.warn('table',lid,e)}}));
  for(const fx of list){const t=TAB[fx.lid];if(t)fx.tab={h:t[fx.ht?.id],a:t[fx.at?.id]}}
}
const ord=n=>n+(n%100>=11&&n%100<=13?'th':['th','st','nd','rd'][n%10]||'th');
// how much stronger the home side is on the table: about +1.5 for 1st v 20th, 0 for equals
function tableGap(fx){const h=fx.tab?.h,a=fx.tab?.a;if(!h||!a||h.n<4||a.n<4)return 0;
  const raw=0.6*(h.ppg-a.ppg)+0.4*(h.gd-a.gd),n=Math.min(h.n,a.n);return Math.max(-1.6,Math.min(1.6,raw*n/(n+6)))}
{const _project=project;project=function(fx){const P=_project(fx);fx.mu={gap:0,miss:{h:[],a:[]},adj:{h:1,a:1}};
  const g=tableGap(fx);fx.mu.gap=g;
  if(g){const dom=Math.exp(0.08*g);
    for(const s of ['sot','shots','corners','xg','g']){P.h[s]*=dom;P.a[s]/=dom}
    const dog=g>0?'a':'h';P[dog].fouls*=1+0.04*Math.abs(g);P[dog].yc*=1+0.05*Math.abs(g)}
  if(fx.xi)for(const sd of ['h','a']){const xi=fx.xi[sd],prof=sd==='h'?fx.hp:fx.ap,reg=(prof?.players||[]).filter(p=>p.regular);
    if(!xi||!reg.length||reg.filter(p=>xi.has(p.id)).length<4)continue; // ids don't line up: skip rather than guess
    const out=reg.filter(p=>!xi.has(p.id));const miss=Math.min(0.5,out.reduce((a,p)=>a+(p.s?.sot||0),0));
    const f=1-0.5*miss;fx.mu.adj[sd]=f;fx.mu.miss[sd]=out.filter(p=>(p.s?.sot||0)>=0.1).sort((a,b)=>b.s.sot-a.s.sot).map(p=>p.name);
    for(const s of ['sot','shots','xg','g'])P[sd][s]*=f}
  for(const sd of ['h','a']){const x=P[sd];x.gExp=x.conv*x.sot}
  return P}}
// one line for the match box: "Arsenal 1st (2.2 pts a game) v Ipswich 20th (0.8)" and what BetLab did about it
function matchupHTML(fx){const h=fx.tab?.h,a=fx.tab?.a,mu=fx.mu||{};const bits=[];
  if(h&&a)bits.push(`${esc(fx.home)} <b>${ord(h.rank)}</b> (${h.ppg.toFixed(1)} pts a game) v ${esc(fx.away)} <b>${ord(a.rank)}</b> (${a.ppg.toFixed(1)})`);
  const g=mu.gap||0;if(Math.abs(g)>=0.35){const fav=g>0?fx.home:fx.away,pc=Math.round((Math.exp(0.08*Math.abs(g))-1)*100);bits.push(`<span class="pos">${esc(fav)} ${Math.abs(g)>=0.9?"much ":""}stronger on the table: their shots, corners and goals +${pc}%, the other side's −${pc}%</span>`)}
  for(const sd of ['h','a'])if(mu.miss?.[sd]?.length)bits.push(`<span class="neg">${esc(sd==='h'?fx.home:fx.away)} without ${esc(mu.miss[sd].slice(0,3).join(', '))}: their shots −${Math.round((1-mu.adj[sd])*100)}%</span>`);
  if(fx.xi)bits.push('<span class="pos">line-ups confirmed</span>');
  return bits.length?`<div class="small muted" style="margin:-4px 0 8px;line-height:1.5">${bits.join(' · ')}</div>`:''}
// how much better (or worse) this match suits a bet than the team's usual games: +0.15 = 15% more of that stat expected
function liftOf(m,fx){const P=fx.P,p=m.id.split('|');if(!P)return 0;
  const ST={sot:'sot',sh:'shots',shots:'shots',g:'g',fc:'fouls',fouls:'fouls',yc:'yc',corners:'corners',fw:'fw'};
  const proj=(sd,s)=>s==='fw'?P[sd==='h'?'a':'h'].fouls:s==='g'?P[sd].gExp:P[sd][s];
  const us=(sd,s)=>{const pr=sd==='h'?fx.hp:fx.ap;return s==='fw'?pr.a.fouls:pr.f[s]};
  if(p[0]==='PL'){const s=ST[p[2]],u=us(p[4],s);return u?proj(p[4],s)/u-1:0}
  if(p[0]==='TEAM'){const s=ST[p[2]],u=us(p[1],s);return u?(proj(p[1],s)/u-1)*(p[3]==='U'?-1:1):0}
  if(p[0]==='TOT'){const s=ST[p[1]];if(!s||s==='fw')return 0;const u=(us('h',s)+us('a',s)+fx.hp.a[s]+fx.ap.a[s])/2;return u?((proj('h',s)+proj('a',s))/u-1)*(p[2]==='U'?-1:1):0}
  if(p[0]==='RES'||p[0]==='DC'){const g=fx.mu?.gap||0,sd=p[1];const w=sd==='h'||sd==='1X'?1:sd==='a'||sd==='X2'?-1:0;return 0.15*g*w}
  if(p[0]==='MOST'){const st=ST[p[1]]||p[1],sd=p[2];if(sd==='x'||!P.h[st])return 0;const o=sd==='h'?'a':'h';return (P[sd][st]/P[o][st]-1)*0.5}
  return 0}
// the 3 best bets for a match: real prices that beat bet365 first, then bets the matchup suits that landed often lately,
// at proper prices (about 4/9 to 6/4 each, so all 3 together pay about 3/1 to 6/1), different stats, then the price of all 3 together
function matchBets(fx,n=3){
  const ms=(fx.markets||[]).filter(m=>onB365(m.id)&&!/\|[OU]\|0\.5$/.test(m.id));
  const pick=[],fam=new Set(),add=(m,tag,why)=>{if(fam.has(m.fam)||pick.length>=n)return;if(m.player&&pick.filter(x=>x.m.player).length>=1)return;fam.add(m.fam);pick.push({m,tag,why})};
  ms.filter(m=>m.odds&&m.edge>=S.minEdge&&m.odds<=S.maxOdds&&m.odds>=1.3).sort((a,b)=>b.edge-a.edge).slice(0,2)
    .forEach(m=>add(m,'VALUE',`BetLab ${pct(m.p)} vs the price's ${pct(1/m.odds)}`));
  const score=m=>{const r=l5rate(m.h5)??0.5,l=liftOf(m,fx);return 1.5*Math.min(0.3,Math.max(-0.3,l))+0.45*(r-0.6)-0.6*Math.abs(m.pm-0.58)};
  ms.filter(m=>m.pm>=0.42&&m.pm<=0.70&&!/^DC\|/.test(m.id)&&(l5rate(m.h5)??0)>=0.6&&liftOf(m,fx)>=0).sort((a,b)=>score(b)-score(a))
    .forEach(m=>{const l=liftOf(m,fx),r=l5rate(m.h5);add(m,'',`${r!=null?`landed ${Math.round(r*5)} of the last 5 · `:''}chance ${pct(m.pm)}${l>=0.06?` · <span class="pos">matchup +${Math.round(l*100)}%</span>`:''}`)});
  const legs=pick.map(x=>x.m),joint=legs.length>1&&fx.sims?jointProb(fx,legs.map(m=>m.id)):null;
  return {pick,joint,price:joint?b365BuilderPrice(joint,legs):null};
}
function addMany(fxId,ids){for(const id of ids)addToSlip(fxId,id);toast(`${ids.length} legs added to your slip`)}
