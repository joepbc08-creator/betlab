'use strict';
/* BetLab extras: tipster picks, horse racing, bookmaker odds comparison and the Daily picks page.
   Loaded after the main script in index.html and uses its globals (S, fixtures, bets, mkt, jointProb, ...). */

/* ============================== DATA FEED (GitHub Actions → data branch) ============================== */
function dataBase(){
  if(S.dataBase)return S.dataBase.replace(/\/?$/,'/');
  if(location.hostname.endsWith('github.io')){const owner=location.hostname.split('.')[0],repo=location.pathname.split('/')[1]||'betlab';
    return `https://raw.githubusercontent.com/${owner}/${repo}/data/`}
  return 'https://raw.githubusercontent.com/joepbc08-creator/betlab/data/';
}
let feed={tips:null,racing:null,err:null,loading:null};
async function loadFeed(force){
  if(feed.loading)return feed.loading;
  if(!force&&feed.tips&&Date.now()-feed.at<10*60e3)return;
  feed.loading=(async()=>{
    try{
      const get=async f=>{const r=await fetch(dataBase()+f+'?t='+Math.floor(Date.now()/3e5),{cache:'no-store'});if(!r.ok)throw new Error('HTTP '+r.status+' '+f);return r.json()};
      const [t,r]=await Promise.all([get('tips.json'),get('racing.json')]);
      feed.tips=t;feed.racing=r;feed.err=null;feed.at=Date.now();analyseRacing();if(typeof moRefreshRacing==='function')moRefreshRacing();
    }catch(e){feed.err=String(e.message||e)}
    finally{feed.loading=null}
  })();
  return feed.loading;
}

/* ============================== DIFFICULTY ============================== */
const DIFF=[{k:'Easy',min:0.55,c:'won'},{k:'Medium',min:0.30,c:'pending'},{k:'Hard',min:0.12,c:'void'},{k:'Almost impossible',min:0,c:'lost'}];
const diffOf=p=>DIFF.find(d=>p>=d.min);
const diffPill=p=>{const d=diffOf(p);return `<span class="pill p-${d.c}" title="about ${pct(p)} chance">${d.k.toUpperCase()}</span>`};
// Bookmakers build in a margin (more for multiples and builders), so implied chance is shaded down.
const impliedP=(odds,legs=1)=>odds?Math.min(0.97,(1/odds)*Math.pow(0.95,Math.max(1,legs))):null;

/* ============================== NAME MATCHING ============================== */
const norm=s=>String(s||'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase()
  .replace(/(^|\s)1\.(?=\s)/g,' ').replace(/\b(fc|afc|cf|sc|ac|club|de|the|cd|ud|rc|sd|ss|as|calcio)\b/g,' ').replace(/[^a-z0-9]+/g,' ').trim();
const ALIAS={'inter milan':'internazionale','inter':'internazionale','man utd':'manchester united','man united':'manchester united','man city':'manchester city','spurs':'tottenham hotspur','wolves':'wolverhampton wanderers',
  'nottm forest':'nottingham forest','forest':'nottingham forest','newcastle':'newcastle united','west ham':'west ham united','brighton':'brighton hove albion',
  'la coruna':'deportivo','deportivo la coruna':'deportivo','athletic bilbao':'athletic','atletico madrid':'atletico','atleti':'atletico','inter':'internazionale',
  'psg':'paris saint germain','gladbach':'borussia monchengladbach','leverkusen':'bayer leverkusen','dortmund':'borussia dortmund','c palace':'crystal palace',
  'qpr':'queens park rangers','west brom':'west bromwich albion','sheff utd':'sheffield united','sheff wed':'sheffield wednesday','betis':'real betis'};
const teamKey=s=>{const n=norm(s).replace(/\butd\b/g,'united');return ALIAS[n]||ALIAS[norm(s)]||n};
// words too common in team names to identify a club on their own ("Man City" is not "Norwich City")
const GENERIC=new Set(['city','united','town','county','athletic','rovers','albion','wanderers','real','sporting','club','hotspur','west','north','south','east','park','rangers','dynamo','olympic','olympique','borussia','calcio','sport','saint','racing','union','queens','academy']);
function teamMatch(a,b){const x=teamKey(a),y=teamKey(b);if(!x||!y)return 0;if(x===y)return 3;
  const short=x.length<y.length?x:y,long=x.length<y.length?y:x;
  if(short.length>=4&&(' '+long+' ').includes(' '+short+' ')&&!GENERIC.has(short))return 2;
  const W=z=>z.split(' ').filter(w=>w.length>3&&!GENERIC.has(w)),G=z=>z.split(' ').filter(w=>GENERIC.has(w));
  const xs=W(x),ys=W(y);if(!xs.some(w=>ys.includes(w)))return 0;
  const gx=G(x),gy=G(y);if(gx.length&&gy.length&&!gx.some(w=>gy.includes(w)))return 0;          // Bristol City v Bristol Rovers, Man Utd v Man City
  const ex=xs.filter(w=>!ys.includes(w)),ey=ys.filter(w=>!xs.includes(w));
  if((ex.length&&(ey.length||gy.length))||(ey.length&&gx.length))return 0;                      // Sheffield Wednesday v Sheffield United
  return 1}
function sameTeam(a,b){return teamMatch(a,b)>0}
const fxNames=fx=>[fx.home,fx.away,fx.ht?.name,fx.at?.name];
function findFixture(home,away,eventName,start){
  if((!home||!away)&&eventName){const m=String(eventName).split(/\s+(?:v|vs|vs\.|-)\s+/i);if(m.length===2){home=m[0];away=m[1]}}
  if(!home||!away)return null;
  const t=start?Date.parse(start)/1000:null;let best=null,bs=0;
  for(const fx of fixtures){if(!fx.hp)continue;
    const h=Math.max(teamMatch(home,fx.home),teamMatch(home,fx.ht?.name)),a=Math.max(teamMatch(away,fx.away),teamMatch(away,fx.at?.name));
    if(!h||!a)continue;                        // both teams must match
    const sc=h+a-(t&&Math.abs(fx.ts-t)>6*3600?3:0);
    if(sc>bs){bs=sc;best=fx}}
  return bs>=2?best:null;
}
const surname=s=>norm(s).split(' ').filter(Boolean).pop()||'';
function findPlayer(fx,name){
  const sn=surname(name),full=norm(name);if(!sn)return null;
  for(const sd of ['h','a'])for(const pl of (sd==='h'?fx.hp:fx.ap)?.players||[]){
    const pn=norm(pl.name);if(pn===full||surname(pl.name)===sn||pn.includes(sn))return {pl,sd};}
  return null;
}

/* ============================== TIP → MODEL MARKETS ============================== */
// Returns a list of BetLab market ids for one tipster leg, or null when the bet isn't one the model prices.
function mapLeg(leg){
  const fx=findFixture(leg.home,leg.away,leg.event,leg.start);if(!fx)return null;
  const sel=String(leg.selection||'').replace(/\s*\+\s*$/,''),s=norm(sel),mk=String(leg.market||'').toUpperCase(),mn=norm(leg.marketName||leg.title||'');
  const sideOf=t=>sameTeam(t,fx.home)||sameTeam(t,fx.ht?.name)?'h':sameTeam(t,fx.away)||sameTeam(t,fx.at?.name)?'a':null;
  const line=(str,def)=>{const m=String(str).match(/(\d+(?:\.\d+)?)/);return m?+m[1]:def};
  const ou=/under/.test(s)?'U':'O';
  const ids=[];
  const player=(st,n,nameHint)=>{
    const f=(!nameHint&&leg.player&&findPlayer(fx,leg.player))||findPlayer(fx,(nameHint||sel).replace(/\b(to|have|commit|commits|be|fouled|shots?|on|target|or more|score|scores|anytime|scorer|goal|carded|booked|times|fouls?|\d+)\b|\+/gi,' '));
    if(!f)return null;fx.shares=fx.shares||{};const key=f.pl.id+'|'+st;fx.shares[key]=fx.shares[key]??f.pl.s[st];
    return `PL|${f.pl.id}|${st}|${n}|${f.sd}|${String(f.pl.name).replace(/[|'"\\<>]/g,' ')}`};
  const push=x=>{if(x)ids.push(x)};
  let m;
  if(mk){
    if(mk==='MATCH_ODDS'){const sd=/^draw$/i.test(sel)?'x':sideOf(sel);if(sd)ids.push('RES|'+sd)}
    else if(mk==='MATCH_ODDS_AND_BOTH_TEAMS_TO_SCORE'){const sd=sideOf(sel);if(sd)ids.push('RES|'+sd,'BTTS|Y')}
    else if(mk==='BOTH_TEAMS_TO_SCORE')ids.push(/^no/i.test(sel)?'BTTS|N':'BTTS|Y');
    else if((m=mk.match(/^OVER_UNDER_(\d)(\d)$/)))ids.push(`TOT|g|${ou}|${line(sel,+(m[1]+'.'+m[2]))}`);
    else if((m=mk.match(/^(HOME|AWAY)_TEAM_OVER\/UNDER_([\d.]+)_GOALS$/)))ids.push(`TEAM|${m[1]==='HOME'?'h':'a'}|g|${ou}|${line(sel.replace(/^\D+$/,''),+m[2])}`);
    else if((m=mk.match(/^TOTAL_CORNERS_([\d.]+)$/)))ids.push(`TOT|corners|${ou}|${line(sel,+m[1])}`);
    else if((m=mk.match(/^(HOME|AWAY)(?:_TEAM)?_TOTAL_CORNERS_([\d.]+)$/)))ids.push(`TEAM|${m[1]==='HOME'?'h':'a'}|corners|${ou}|${line(sel,+m[2])}`);
    else if((m=mk.match(/^(HOME|AWAY)_TEAM_TOTAL_CARDS_([\d.]+)$/)))ids.push(`TEAM|${m[1]==='HOME'?'h':'a'}|yc|${ou}|${line(sel,+m[2])}`);
    else if((m=mk.match(/^TOTAL_CARDS_([\d.]+)$/)))ids.push(`TOT|yc|${ou}|${line(sel,+m[1])}`);
    else if((m=mk.match(/^TEAM_TO_HAVE_(\d+)_OR_MORE_SHOTS_ON_TARGET$/))){const sd=sideOf(sel);if(sd)ids.push(`TEAM|${sd}|sot|O|${+m[1]-0.5}`)}
    else if((m=mk.match(/^PLAYER_TO_HAVE_(\d+)_OR_MORE_SHOTS_ON_TARGET$/)))push(player('sot',+m[1]));
    else if((m=mk.match(/^PLAYER_TO_HAVE_(\d+)_OR_MORE_SHOTS$/)))push(player('sh',+m[1]));
    else if((m=mk.match(/^PLAYER_TO_COMMIT_(\d+)_OR_MORE_FOULS$/)))push(player('fc',+m[1]));
    else if((m=mk.match(/^PLAYER_TO_(?:BE_FOULED|WIN)_(\d+)_OR_MORE_(?:TIMES|FOULS)$/)))push(player('fw',+m[1]));
    else if((m=mk.match(/^GOALKEEPER_TO_MAKE_(\d+)_OR_MORE_SAVES$/))){const sd=sideOf(sel.replace(/goalkeeper/i,''));if(sd)ids.push(`TEAM|${sd}|saves|O|${+m[1]-0.5}`)}
    else if((m=mk.match(/^OVER\/UNDER_([\d.]+)_CARDS$/)))ids.push(`TOT|yc|${ou}|${line(sel,+m[1])}`);
    else if(/^(TO_SCORE|ANYTIME_GOALSCORER|ANYTIME_SCORER)$/.test(mk))push(player('g',1));
    else if(/^(PLAYER_TO_BE_CARDED|PLAYER_TO_BE_BOOKED|TO_BE_CARDED|TO_BE_BOOKED)$/.test(mk))push(player('yc',1));
    else if(mk==='DOUBLE_CHANCE'){const sd=sideOf(sel.replace(/or draw|draw or/i,''));if(sd)ids.push(sd==='h'?'DC|1X':'DC|X2')}
    else if(mk==='DRAW_NO_BET'){const sd=sideOf(sel);if(sd)ids.push('DNB|'+sd)}
    else{const r=textIds(fx,sel,mn,player,sideOf);return r?{fx,ids:r}:null} // unknown code: try the words
    return ids.length?{fx,ids}:null;
  }
  // Andy's Bet Club sometimes packs two builder legs into one ("Pino 1+ Shots on Target + Ahoka 2+ Fouls Committed")
  const parts=leg.title&&/\s\+\s/.test(leg.title)?leg.title.split(/\s+\+\s+/):null;
  if(parts&&parts.length>1){for(const x of parts){const r=textIds(fx,x,'',player,sideOf);if(!r)return null;ids.push(...r)}return ids.length?{fx,ids}:null}
  const r=textIds(fx,sel,mn,player,sideOf);return r&&r.length?{fx,ids:r}:null;
}
// free-text selections (freesupertips, Andy's Bet Club). mn = the market name, when the selection is only a team or player name.
function textIds(fx,sel,mn,player,sideOf){
  sel=String(sel||'').replace(/\s*\+\s*$/,'').trim();const s=norm(sel),ids=[];let m;const push=x=>{if(x)ids.push(x)};
  const ou=/under/.test(s)?'U':'O',num=t=>+String(t).replace(' ','.');
  // the market name carries the bet and the selection is a player or a team
  if(mn){
    if((m=mn.match(/to have (\d+)(?: or more)? shots? on target/)))push(player('sot',+m[1],sel));
    else if((m=mn.match(/to have (\d+)(?: or more)? shots?$/)))push(player('sh',+m[1],sel));
    else if((m=mn.match(/to commit (\d+)(?: or more)? fouls?/)))push(player('fc',+m[1],sel));
    else if((m=mn.match(/to be fouled (\d+)(?: or more)? times?/)))push(player('fw',+m[1],sel));
    else if(/shown a card|to be carded|to be booked/.test(mn))push(player('yc',1,sel));
    else if(/^(to score|to score anytime|anytime goalscorer|goal scorer anytime)$/.test(mn)){const sd=sideOf(sel);push(sd?`TEAM|${sd}|g|O|0.5`:player('g',1,sel))}
    else if((m=mn.match(/^to win (?:and |& )?(over|under) (\d+(?: \d+)?) goals$/))){const sd=sideOf(sel);if(sd)ids.push('RES|'+sd,`TOT|g|${m[1]==='under'?'U':'O'}|${num(m[2])}`)}
    else if(/^to win (?:and |& )?(?:both teams to score|btts)$/.test(mn)){const sd=sideOf(sel);if(sd)ids.push('RES|'+sd,'BTTS|Y')}
    else if(/^to win$|^match odds$|^match result$/.test(mn)&&!/\d/.test(s)){const sd=/^draw$/.test(s)?'x':sideOf(sel);if(sd)ids.push('RES|'+sd)}
    else if(/^both teams to score$/.test(mn)&&/^(yes|no)$/.test(s))ids.push(s==='no'?'BTTS|N':'BTTS|Y');
    else if(/^(goals|total goals|match goals)$/.test(mn)&&(m=s.match(/^(over|under) (\d+(?: \d+)?)$/)))ids.push(`TOT|g|${ou}|${num(m[2])}`);
    else if(/^(cards|total cards|bookings)$/.test(mn)&&(m=s.match(/^(over|under) (\d+(?: \d+)?)$/)))ids.push(`TOT|yc|${ou}|${num(m[2])}`);
    else if(/^(corners|total corners)$/.test(mn)&&(m=s.match(/^(over|under) (\d+(?: \d+)?)$/)))ids.push(`TOT|corners|${ou}|${num(m[2])}`);
    else if(/^double chance$/.test(mn)&&(m=s.match(/^(.+?) (?:and|or) draw$/))){const sd=sideOf(m[1]);if(sd)ids.push(sd==='h'?'DC|1X':'DC|X2')}
    if(ids.length)return ids;
  }
  if((/correct score/.test(mn)||!mn)&&(m=sel.match(/^(.+?)\s+(\d+)\s*-\s*(\d+)$/))){const a=+m[2],b=+m[3];
    if(/^draw$/i.test(m[1].trim()))ids.push(`CS|${a}|${b}`);else{const sd=sideOf(m[1]);if(sd)ids.push(sd==='h'?`CS|${a}|${b}`:`CS|${b}|${a}`)}}
  else if((m=sel.match(/^(.+?)\s*([+-]\d+)$/))&&sideOf(m[1]))ids.push(`HCP|${sideOf(m[1])}|${+m[2]}`);
  else if((m=s.match(/^(.+?) draw no bet$/))){const sd=sideOf(m[1]);if(sd)ids.push('DNB|'+sd)}
  else if((m=s.match(/^(.+?) to win to nil$/))){const sd=sideOf(m[1]);if(sd)ids.push('RES|'+sd,`TEAM|${sd==='h'?'a':'h'}|g|U|0.5`)}
  else if((m=s.match(/^(.+?) (?:to win )?and both teams to score$/))||(m=s.match(/^(.+?) to win (?:and )?btts$/))){const sd=sideOf(m[1]);if(sd)ids.push('RES|'+sd,'BTTS|Y')}
  else if((m=s.match(/^(.+?) to win and (over|under) (\d+(?: \d+)?) (?:match )?goals$/))){const sd=sideOf(m[1]);if(sd)ids.push('RES|'+sd,`TOT|g|${m[2]==='under'?'U':'O'}|${num(m[3])}`)}
  else if((m=s.match(/^(.+?) to win$/))){const sd=sideOf(m[1]);if(sd)ids.push('RES|'+sd)}
  else if((m=s.match(/^(.+?) double chance/))||(m=s.match(/^(.+?) or draw$/))){const sd=sideOf(m[1]);if(sd)ids.push(sd==='h'?'DC|1X':'DC|X2')}
  else if(/^both teams to score( yes)?$/.test(s))ids.push('BTTS|Y');
  else if(/^both teams to score no$|^btts no$/.test(s))ids.push('BTTS|N');
  else if((m=s.match(/^(over|under) (\d+(?: \d+)?) (?:match |total )?goals$/)))ids.push(`TOT|g|${m[1]==='under'?'U':'O'}|${num(m[2])}`);
  else if((m=s.match(/^(.+?) (over|under) (\d+(?: \d+)?) (?:team )?goals$/))){const sd=sideOf(m[1]);if(sd)ids.push(`TEAM|${sd}|g|${m[2]==='under'?'U':'O'}|${num(m[3])}`)}
  else if((m=s.match(/^(over|under) (\d+(?: \d+)?) (?:match |total )?corners$/)))ids.push(`TOT|corners|${m[1]==='under'?'U':'O'}|${num(m[2])}`);
  else if((m=s.match(/^(over|under) (\d+(?: \d+)?) (?:match |total )?(?:cards|bookings)$/)))ids.push(`TOT|yc|${m[1]==='under'?'U':'O'}|${num(m[2])}`);
  // player props written out in the selection
  else if((m=sel.match(/^(.+?)\s+(\d+)\+?\s*shots?\s+on\s+target/i)))push(player('sot',+m[2],m[1]));
  else if((m=sel.match(/^(.+?)\s+(\d+)\+?\s*shots?\b/i)))push(player('sh',+m[2],m[1]));
  else if((m=sel.match(/^(.+?)\s+(\d+)\+?\s*fouls?\s*committed$/i)))push(player('fc',+m[2],m[1]));
  else if((m=sel.match(/^(.+?)\s+(\d+)\+?\s*(?:times fouled|fouls won)$/i)))push(player('fw',+m[2],m[1]));
  else if((m=s.match(/^(.+?) (?:to score anytime|anytime goalscorer|to score)$/))||/goal ?scorer/.test(mn)&&(m=[0,s.replace(/ ?(to score|anytime).*$/,'')]))push(player('g',1,m[1]));
  else if((m=s.match(/^(.+?) to be (?:carded|booked|shown a card)$/)))push(player('yc',1,m[1]));
  return ids.length?ids:null;
}
/* bet365 prices: bet365 has no public feed, so BetLab collects the bet365 prices tipsters quote for single selections. */
function collectB365(list){
  for(const fx of list)fx.b365={};
  let n=0;
  for(const t of feed.tips?.tips||[]){
    if(t.sport!=='football'||!/bet365/i.test(t.bookie||''))continue;
    for(const l of t.legs){
      const price=l.odds||(t.legs.length===1?t.odds:null);if(!price||price<=1)continue;
      const mp=mapLeg(l);if(!mp||mp.ids.length!==1||!list.includes(mp.fx))continue;
      const id=mp.ids[0];if(!mp.fx.b365[id]){n++;mp.fx.b365[id]={odds:+price,src:t.src+(t.kind?' · '+t.kind:''),at:feed.tips.updated}}
    }
  }
  return n;
}
// Model chance for a whole tip; legs on the same match are priced jointly so their correlation counts.
function modelTip(tip){
  const maps=tip.legs.map(mapLeg);const ok=maps.filter(Boolean);
  // why a leg could not be checked: its match is outside the leagues BetLab models, or the bet type is one it can't price
  const miss=tip.legs.filter((l,j)=>!maps[j]);
  const noMatch=miss.filter(l=>!findFixture(l.home||l.teams?.[0],l.away||l.teams?.[1],l.event,l.start||tip.start)).length;
  const why=!miss.length?'':noMatch===miss.length?'league BetLab doesn\'t model':noMatch?'league not modelled, bet type not priced':'bet type BetLab can\'t price';
  if(!ok.length)return {covered:0,of:tip.legs.length,p:null,why};
  const by=new Map();for(const m of ok){const a=by.get(m.fx)||[];a.push(...m.ids);by.set(m.fx,a)}
  let p=1;for(const [fx,ids] of by){const u=[...new Set(ids)];const jp=jointProb(fx,u);p*=jp??0}
  return {covered:ok.length,of:tip.legs.length,p,maps,why};
}

/* ============================== TIP RATING ============================== */
function rateTips(){
  const tips=(feed.tips?.tips||[]).filter(t=>t.sport==='football'&&(!t.start||Date.parse(t.start)>Date.now()-3*3600e3));
  // the same selection backed by more than one tipster counts as extra support
  const selKey=l=>norm(l.event)+'|'+norm(l.selection);const count=new Map();
  for(const t of tips)for(const k of new Set(t.legs.map(selKey)))count.set(k,(count.get(k)||0)+1);
  return tips.map(t=>{
    const nLegs=Math.max(1,t.legs.length);const imp=impliedP(t.odds,nLegs);
    const mt=fixtures.length?modelTip(t):{covered:0,of:t.legs.length,p:null};
    const full=mt.p!=null&&mt.covered===mt.of;
    const p=full?mt.p:imp;
    const edge=full&&t.odds?mt.p*t.odds-1:null;
    const backers=Math.max(...t.legs.map(l=>count.get(selKey(l))||1),1);
    // for partly modelled tips, compare the legs the model can price with those legs' own odds
    let partEdge=null;
    if(!full&&mt.p!=null&&mt.maps){const cov=t.legs.filter((l,j)=>mt.maps[j]);if(cov.length&&cov.every(l=>l.odds))partEdge=mt.p/cov.reduce((a,l)=>a*impliedP(l.odds),1)-1}
    // keep almost-impossible longshots only when there is a real case: model value or more than one tipster on it
    const keepLong=(edge!=null&&edge>0.05)||backers>1||(partEdge!=null&&partEdge>0.15);
    const score=(p??0.2)*(1+Math.max(-0.5,edge??0))*(backers>1?1.15:1)*(full?1.05:1);
    return {...t,p,imp,model:mt,full,edge,partEdge,backers,show:p==null||p>=0.12||keepLong,score};
  }).sort((a,b)=>b.score-a.score);
}
function tipHTML(t,i){
  const mt=t.model;
  const check=t.full?(t.edge>0.05?`<span class="pos">Model agrees: ${pct(t.model.p)} chance vs ${pct(t.imp)} implied (+${(t.edge*100).toFixed(0)}% value)</span>`
      :t.edge>-0.08?`<span class="muted">Model roughly agrees: ${pct(t.model.p)} vs ${pct(t.imp)} implied</span>`
      :`<span class="neg">Model is less keen: ${pct(t.model.p)} vs ${pct(t.imp)} implied</span>`)
    :mt.covered?`<span class="muted">Model checked ${mt.covered} of ${mt.of} legs${t.partEdge!=null?`: ${t.partEdge>0?'<span class="pos">likes them</span>':'less keen on them'} (${t.partEdge>0?'+':''}${(t.partEdge*100).toFixed(0)}%)`:''}</span>`:`<span class="muted">Not covered by the model (league or market not modelled)</span>`;
  const sum=t.legs.map(l=>l.selection).join(' + ');
  return `<details class="tiprow"><summary><div class="hd">${t.full?diffPill(t.model.p):`<span class="tag" title="The model could not check ${mt.covered?'every leg of ':''}this tip, so no chance is shown">NOT CHECKED${mt.why?' · '+esc(mt.why):''}</span>`}<b>${esc(t.title)}</b><span class="grow"></span>
    <b>${t.odds?odd(t.odds):''}</b>${t.bookie?`<span class="muted small">${esc(t.bookie)}</span>`:''}</div>
    <div class="small muted one">${t.start?fmtTime(Date.parse(t.start)/1000)+' · ':''}${t.legs.length>1?t.legs.length+' legs: ':''}${esc(sum)}${!t.legs.length||t.legs.length>1?'':' · '+esc(t.legs[0].event||'')}${t.full&&t.edge>0.05?' · <span class="pos">model likes it</span>':''}</div></summary>
    <div class="tipbody">
    <div class="small muted">${esc(t.src)}${t.expert?' · '+esc(t.expert):''} · ${esc(t.kind)}${t.start?' · '+fmtTime(Date.parse(t.start)/1000):''}${t.confidence?` · confidence ${t.confidence}/3`:''}${t.backers>1?` · <b class="pos">backed by ${t.backers} tipsters</b>`:''}</div>
    ${t.narrative?`<div class="small" style="margin:6px 0">${esc(t.narrative)}</div>`:''}
    ${t.legs.map((l,j)=>`<div class="leg" style="display:block"><div>✔ <b>${esc(l.selection)}</b> ${l.marketName&&!/^match odds$/i.test(l.marketName)?`<span class="muted">(${esc(l.marketName)})</span>`:''} <span class="muted small">· ${esc(l.event)}</span>${l.odds?` <span class="muted small">@ ${odd(l.odds)}</span>`:''}${mt.maps?.[j]?`<span class="tag">MODELLED</span> ${mt.maps[j].ids.map(id=>{const h=hit5(mt.maps[j].fx,mkt(id,mt.maps[j].fx));return h?`<span class="small" title="How often this landed in the last 5 games">last 5: ${h5HTML(h,mt.maps[j].fx)}</span>`:''}).join(' ')}`:''}</div>
      ${l.reason?`<div class="small muted" style="margin:2px 0 0 16px">${esc(l.reason)}</div>`:''}</div>`).join('')}
    <div class="small" style="margin-top:6px">${check}</div>
    <div style="margin-top:8px;display:flex;gap:6px;flex-wrap:wrap">${mt.maps&&mt.covered===mt.of?`<button class="sm" onclick="tipToSlip(${i})">Add to slip</button>`:''}
      <button class="sm ghost" onclick="trackTip(${i})">Track</button><a class="small" href="${esc(t.url)}" target="_blank" rel="noopener">Full write-up ↗</a></div></div></details>`;
}
let ratedTips=[];
function tipToSlip(i){const t=ratedTips[i];if(!t?.model?.maps)return;for(const m of t.model.maps)if(m)for(const id of m.ids)addToSlip(m.fx.id,id);toast('Added to the slip')}
function trackTip(i){
  const t=ratedTips[i];if(!t)return;
  const o=+prompt(`Odds you got for "${t.title}"?`,t.odds||'');if(!o)return;
  const legs=[];
  t.legs.forEach((l,j)=>{const m=t.model.maps?.[j];
    if(m)for(const id of m.ids){const x=mkt(id,m.fx);legs.push({eventId:m.fx.id,mid:id,label:x.label,names:{home:m.fx.home,away:m.fx.away},match:`${m.fx.home} v ${m.fx.away}`,ts:m.fx.ts})}
    else legs.push({kind:'text',label:l.selection+(l.marketName?` (${l.marketName})`:''),match:l.event,manual:'pending'})});
  addBet({legs,odds:o,stake:S.unit,modelP:t.full?t.model.p:null,kind:legs.length>1?'builder':'single',source:'tipster',tipSrc:t.src});
  toast(legs.some(l=>l.kind==='text')?'Tracked. Legs the model cannot check get Won/Lost buttons in My bets.':'Tracked');
}

/* ============================== HORSE RACING MODEL ============================== */
const fracDec=f=>{if(!f)return null;if(/^evens?$/i.test(f))return 2;const m=String(f).match(/^(\d+)\/(\d+)$/);return m?1+m[1]/m[2]:num(f)};
const normHorse=s=>norm(String(s).replace(/\((ire|fr|gb|usa|ger|nz|aus|ity|spa)\)/i,''));
function racingBackers(){
  const map=new Map();
  for(const t of feed.tips?.tips||[]){if(t.sport!=='racing')continue;
    for(const l of t.legs){const k=normHorse(l.selection);if(!k)continue;const a=map.get(k)||[];a.push(`${t.src}${t.kind?' ('+t.kind+')':''}`);map.set(k,a)}}
  return map;
}
function placeTerms(r){ // UK each-way terms
  const n=r.rides.filter(x=>x.status!=='NONRUNNER').length;
  if(n<5)return {places:1,frac:0};if(n<8)return {places:2,frac:1/4};
  if(r.handicap&&n>=16)return {places:4,frac:1/4};if(r.handicap&&n>=12)return {places:3,frac:1/4};return {places:3,frac:1/5};
}
// Words in Sporting Life's comment on each horse that point up or down.
const GOOD=/\b(won|winner|winning|scored|scoring|made all|improved|improving|progressive|on the up|promise|promising|well treated|respected|solid|consistent|unexposed|placed|ran well|good run|good effort|career best|career-best|c&d|course winner|bounced back|ahead of|fair (?:effort|run)|strong|potential|plenty to like|feared|should go well|leading claims|big chance)\b/gi;
const BAD=/\b(disappointing|disappointed|below par|below form|pulled up|well beaten|well held|needs to improve|quirks|quirky|reluctant|out of form|lesser effort|without a (?:win|victory)|struggled|weakened|tailed off|tame|lacklustre|hard to fancy|plenty to find|others preferred|looks held|soundness|fell|unseated|refused)\b/gi;
function formPoints(x){
  const runs=(x.recent||[]).slice(0,4);
  if(runs.length){let s=0,w=0;runs.forEach((p,i)=>{const wt=[0.4,0.3,0.2,0.1][i];w+=wt;
      s+=wt*(p.pos===1?1:p.pos===2?0.7:p.pos===3?0.5:p.pos===4?0.3:p.pos&&p.of&&p.pos<=p.of/2?0.15:p.pos?0:-0.25)});return s/w}
  const f=String(x.form||'').replace(/[^0-9PFURB]/g,'').slice(-4).split('').reverse();if(!f.length)return null; // form string, latest run last
  let s=0,w=0;f.forEach((c,i)=>{const wt=[0.4,0.3,0.2,0.1][i];w+=wt;s+=wt*(c==='1'?1:c==='2'?0.7:c==='3'?0.5:c==='4'?0.3:/[PFURB]/.test(c)?-0.25:0)});return s/w;
}
/* Ranking is driven by form and by what people say about the horse (tipsters, the Sporting Life verdict and comment, star rating,
   hot jockey or trainer, market support). The bookmaker price only counts for 30%, so the favourite is not automatically on top. */
function analyseRacing(){
  if(!feed.racing)return;const backers=racingBackers();
  for(const r of feed.racing.races){
    const run=r.rides.filter(x=>x.status!=='NONRUNNER'&&x.horse);
    const terms=r.b365terms||placeTerms(r);r.terms=terms;
    // bet365's own price (MoviOdds) when there is one, else the Sporting Life price
    let tot=0;for(const x of run){if(x.slOdds===undefined)x.slOdds=x.odds;x.odds=x.b365?(x.b365frac||x.b365.toFixed(2)):x.slOdds;x.book=x.b365?'bet365':'Sporting Life';x.dec=x.b365||fracDec(x.slOdds);x.open=fracDec(x.hist?.[0])||x.dec;if(x.dec)tot+=1/x.dec}
    const top=(r.verdictTop||[]).map(normHorse),verdict=norm(r.verdict||'');
    for(const x of run){
      const why=[],con=[];let s=0;x.q=x.dec&&tot?(1/x.dec)/tot:1/run.length;
      const fp=formPoints(x);
      if(fp!=null){s+=1.6*(fp-0.3);const rec=(x.recent||[]).slice(0,3).filter(p=>p.pos);
        if(fp>=0.55)why.push(`Good form${rec.length?': '+rec.map(p=>p.pos+'/'+p.of).join(', '):' ('+x.form+')'}`);else if(fp<0.1)con.push('Poor recent form')}
      const b=backers.get(normHorse(x.horse));if(b){const srcs=[...new Set(b.map(v=>v.split(' (')[0]))];s+=0.5*Math.min(2,srcs.length);
        why.push('Tipped by '+srcs.map(n=>{const k=b.filter(v=>v.startsWith(n)).length;return k>1?`${n} (in ${k} of their bets)`:n}).join(', '))}
      const ti=top.indexOf(normHorse(x.horse));
      if(ti>=0){s+=[0.8,0.45,0.3][ti]||0;why.push(`Sporting Life verdict pick #${ti+1}`)}
      else if(verdict.includes(normHorse(x.horse))){s+=0.15;why.push('Mentioned in the Sporting Life verdict')}
      const c=String(x.comment||''),g=(c.match(GOOD)||[]).length,bd=(c.match(BAD)||[]).length;
      if(c){s+=Math.max(-0.6,Math.min(0.6,0.15*g-0.2*bd));if(g>=2&&g>bd)why.push('Positive Sporting Life comment');else if(bd>g)con.push('Negative Sporting Life comment')}
      if(x.stars!=null){s+=0.2*(x.stars-3);if(x.stars>=4)why.push(`${x.stars}★ rating`)}
      if(x.insights?.includes('HOT_JOCKEY')){s+=0.15;why.push('Jockey in form')}
      if(x.insights?.includes('HOT_TRAINER')){s+=0.15;why.push('Trainer in form')}
      if(x.insights?.some(i=>/FIRST_TIME/.test(i)))s+=0.05;
      if(x.dec&&x.open&&x.open>x.dec*1.15){s+=0.25;why.push(`Backed: ${x.hist?.[0]} → ${x.odds}`)}
      else if(x.dec&&x.open&&x.dec>x.open*1.25){s-=0.2;con.push(`Drifting: ${x.hist?.[0]} → ${x.odds}`)}
      if(x.life&&x.life.runs>=4&&x.life.wins/x.life.runs>=0.25){s+=0.15;why.push(`Won ${x.life.wins} of ${x.life.runs}`)}
      if(x.lastRan!=null&&x.lastRan>150){s-=0.2;con.push(`Off ${x.lastRan} days`)}
      x.score=s;x.why=why;x.con=con;x.signals=why.length;
    }
    let tv=0;for(const x of run){x.v=Math.exp(1.3*x.score);tv+=x.v}
    for(const x of run){x.pView=x.v/tv;x.p=0.3*x.q+0.7*x.pView}
    // top-N chances: sample finishing orders in proportion to win chances
    const N=4000,pl=new Map(run.map(x=>[x,0]));
    for(let i=0;i<N;i++){let pool=run.slice(),w=pool.map(x=>x.p),tw=w.reduce((a,b)=>a+b,0);
      for(let k=0;k<Math.max(terms.places,3)&&pool.length;k++){let u=Math.random()*tw,j=0;while(j<pool.length-1&&(u-=w[j])>0)j++;
        if(k<terms.places)pl.set(pool[j],pl.get(pool[j])+1);tw-=w[j];pool.splice(j,1);w.splice(j,1)}}
    r.order=run.slice().sort((a,b)=>b.p-a.p);
    r.order.forEach((x,k)=>{x.rank=k+1;x.pp=pl.get(x)/N;x.value=x.dec?x.p*x.dec-1:null;
      x.placeDec=x.dec&&terms.frac?1+(x.dec-1)*terms.frac:null; // price of a top-N finish at each-way terms
      x.placeValue=x.placeDec?x.pp*x.placeDec-1:null;
      x.edge=x.p/x.q-1;
      x.rating=x.rank<=2&&x.edge>=0.15&&x.signals>=2?'A':x.rank<=3&&x.edge>=0.05&&x.signals>=1?'B':x.rank<=5&&x.signals>=1&&x.edge>0?'C':null;
      x.ew=x.dec>=6&&terms.places>=2&&x.pp>=0.3&&x.edge>0&&x.signals>=1;
      x.top=terms.places>=2&&x.placeDec&&x.pp>=0.45&&x.placeValue>=0.05&&x.signals>=2});
    r.done=r.rides.some(x=>x.pos);
  }
}
let raceFilter='upcoming';
function renderRacing(){
  const el=$('#s-racing');
  if(!feed.racing){el.innerHTML=`<div class="card">${feed.err?`<div class="banner">Couldn't load racecards: ${esc(feed.err)}.<br>The racing feed updates every 30 minutes from GitHub. If you just set it up, the first update may not have run yet.</div>`:'Loading racecards…'}</div>`;loadFeed().then(()=>feed.racing&&renderRacing());return}
  const now=Date.now();let races=feed.racing.races.slice().sort(sortF==='time'?(a,b)=>Date.parse(a.start)-Date.parse(b.start):(a,b)=>Math.max(0,...b.order.map(x=>x.edge))-Math.max(0,...a.order.map(x=>x.edge)));
  if(raceFilter==='upcoming')races=races.filter(r=>!r.done&&Date.parse(r.start)>now-15*60e3);else if(raceFilter==='results')races=races.filter(r=>r.done);
  el.innerHTML=`<div class="chips" style="margin-bottom:12px">${[['upcoming','Upcoming'],['all','All today'],['results','Results']].map(([k,n])=>`<span class="chip ${raceFilter===k?'on':''}" onclick="raceFilter='${k}';renderRacing()">${n}</span>`).join('')}
    <span class="grow"></span><span class="chip ${sortF==='time'?'on':''}" onclick="setSort('time')">⏱ Off time first</span><span class="chip ${sortF==='value'?'on':''}" onclick="setSort('value')">Best value first</span><span class="small muted">Racecards updated ${new Date(feed.racing.updated).toLocaleTimeString()}</span></div>
    ${races.length?races.map(raceHTML).join(''):'<div class="card muted">No races here right now. UK and Irish cards appear each morning.</div>'}
    <div class="card small muted">How BetLab ranks horses: mostly on recent form and what people are saying: tipsters (freesupertips, Andy's Bet Club), the Sporting Life verdict and its comment on each horse, the star rating, a jockey or trainer in form, and market support. The bookmaker price counts for only 30%, so the favourite is not automatically first. <b>Win</b> and <b>Top N</b> are BetLab's chances. The top-N price is what the place part of an each-way bet pays at these terms. <b>A</b> = BetLab's 1st or 2nd pick with at least two good signs and rated well above its price. <b>B</b> = top 3 with support. <b>C</b> = top 5 with support. <b>TOP N</b> = a good top-N finish bet at that price.</div>`;
}
function raceHTML(r){
  const ri=feed.racing.races.indexOf(r),N=r.terms.places,hq=h=>esc(h).replace(/'/g,'');
  const rows=r.order.map(x=>`<tr${r.done&&x.pos===1?' style="background:#123d26"':''}><td class="n">${r.done?`${x.pos||'-'}<div class="muted small">BL #${x.rank}</div>`:x.rank}</td>
    <td><b>${esc(x.horse)}</b>${x.rating?` <span class="tag">${x.rating}</span>`:''}${x.top?` <span class="tag">TOP ${N}</span>`:''}${x.ew?' <span class="tag">E/W</span>':''}<div class="muted small">${esc(x.jockey||'')} · ${esc(x.trainer||'')}${x.form?' · form '+esc(x.form):''}</div>
      ${x.why.length?`<div class="small" style="color:#9cc9ff">${esc(x.why.join(' · '))}</div>`:''}${x.con?.length?`<div class="small neg">${esc(x.con.join(' · '))}</div>`:''}</td>
    <td class="n"><b>${esc(x.odds||'-')}</b>${x.open&&x.dec&&x.open>x.dec*1.15?' <span class="pos">▼</span>':x.open&&x.dec&&x.dec>x.open*1.25?' <span class="neg">▲</span>':''}${x.placeDec&&N>=2?`<div class="muted small">top ${N}: ${x.placeDec.toFixed(2)}</div>`:''}</td>
    <td class="n">${pct(x.p)}</td><td class="n">${N>=2?pct(x.pp):'-'}</td>
    <td>${!r.done?`<button class="sm" onclick="trackHorse(${ri},'${hq(x.horse)}',false)">Win</button>${N>=2?` <button class="sm ghost" onclick="trackHorse(${ri},'${hq(x.horse)}','place')">Top ${N}</button> <button class="sm ghost" onclick="trackHorse(${ri},'${hq(x.horse)}',true)">E/W</button>`:''}`:''}</td></tr>`).join('');
  const t3=r.order.slice(0,3).map(x=>esc(x.horse)).join(' → ');
  return `<div class="card"><div class="fx" style="cursor:default"><span class="pill p-${r.done?'won':'pending'}">${esc(r.time)}</span><span class="t">${esc(r.course)}: ${esc(r.name)}</span>
    <span class="small muted">${esc(r.distance)} · ${esc(r.going||'')} · ${r.order.length} runners · ${N} place${N>1?'s':''}${r.terms.frac?' at 1/'+Math.round(1/r.terms.frac):''}</span></div>
    <div class="small" style="margin:6px 0">${r.done?`Result: <b>${r.rides.filter(x=>x.pos&&x.pos<=3).sort((a,b)=>a.pos-b.pos).map(x=>esc(x.horse)).join(' → ')}</b> · BetLab's predicted top 3 was ${t3}`:`BetLab's predicted top 3: <b>${t3}</b>`}</div>
    <div class="scroll"><table><tr><th class="n">${r.done?'Pos':'BetLab #'}</th><th>Horse</th><th class="n">Odds</th><th class="n">Win</th><th class="n">Top ${N>=2?N:3}</th><th></th></tr>${rows}</table></div>
    ${r.verdict?`<div class="small muted" style="margin-top:6px"><b>Sporting Life verdict:</b> ${esc(r.verdict)}</div>`:''}
    <div class="btnrow" style="margin-top:6px">${!r.done?b365Btn(null,'racing')+copyBtn(betText(`${r.time} ${r.course}`,'',r.order.slice(0,3).map((x,i)=>`${['BetLab #1','#2','#3'][i]}: ${x.horse} ${x.odds||''}`)),'Copy top 3'):''}<a class="sm ghost b365btn" href="${esc(r.url)}" target="_blank" rel="noopener">Full racecard ↗</a></div></div>`;
}
function trackHorse(ri,horse,mode){
  const r=feed.racing.races[ri];const x=r.rides.find(y=>y.horse.replace(/'/g,'')===horse);if(!x)return;
  const ew=mode===true,place=mode==='place',N=r.terms.places;
  const o=+prompt(`Odds for ${x.horse}${ew?' (each way)':place?` to finish top ${N}`:''}?`,place?(x.placeDec||x.dec||0).toFixed(2):x.dec?x.dec.toFixed(2):'');if(!o)return;
  const st=+prompt(ew?'Stake per part (an each-way bet costs twice this)':'Stake',S.unit);if(!st)return;
  addBet({legs:[{kind:'race',raceId:r.id,horse:x.horse,ewPlaces:ew?N:null,placeOnly:place?N:null,label:`${x.horse}${ew?' each way':place?` top ${N} finish`:' to win'}`,match:`${r.time} ${r.course}`,ts:Date.parse(r.start)/1000}],
    odds:o,stake:st,ew:ew?{places:N,frac:r.terms.frac}:null,modelP:ew?null:place?x.pp:x.p,kind:ew?'each way':'single',source:'mine'});
  toast('Horse bet tracked. It settles when the result comes in.');
}
// called by the main script's settlement code
function raceLegState(l){
  const r=feed.racing?.races.find(x=>x.id===l.raceId);if(!r)return 'pending';
  const x=r.rides.find(y=>normHorse(y.horse)===normHorse(l.horse));if(!x)return 'pending';
  if(x.status==='NONRUNNER')return 'void';if(!r.done)return 'pending';
  if(l.placeOnly)return x.pos&&x.pos<=l.placeOnly?'won':'lost';
  if(x.pos===1)return 'won';if(l.ewPlaces&&x.pos&&x.pos<=l.ewPlaces)return 'placed';return 'lost';
}

/* ============================== BOOKMAKER ODDS (The Odds API) ============================== */
const ODDS_SPORT={17:'soccer_epl',18:'soccer_efl_champ',8:'soccer_spain_la_liga',35:'soccer_germany_bundesliga',34:'soccer_france_ligue_one'};
const BOOK_NAMES={skybet:'Sky Bet',paddypower:'Paddy Power',betfair_sb_uk:'Betfair',betfair_ex_uk:'Betfair Exchange',williamhill:'William Hill',ladbrokes_uk:'Ladbrokes',coral:'Coral',
  betvictor:'BetVictor',betway:'Betway',boylesports:'BoyleSports',unibet_uk:'Unibet',sport888:'888sport',livescorebet:'LiveScore Bet',virginbet:'Virgin Bet',smarkets:'Smarkets',matchbook:'Matchbook',leovegas:'LeoVegas',casumo:'Casumo',grosvenor:'Grosvenor'};
let oddsQuota=store.get('oddsQuota',null);
async function loadBookOdds(list){
  if(!S.oddsKey)return;const lids=[...new Set(list.map(f=>f.lid))];
  for(const lid of lids){
    const ck='books_'+lid;let cached=store.get(ck,null);let data=cached&&Date.now()-cached.t<30*60e3?cached.v:null;
    if(!data){try{
      const r=await fetch(`https://api.the-odds-api.com/v4/sports/${ODDS_SPORT[lid]}/odds/?apiKey=${encodeURIComponent(S.oddsKey)}&regions=uk&markets=h2h,totals&oddsFormat=decimal`);
      const rem=r.headers.get('x-requests-remaining');if(rem!=null){oddsQuota={left:+rem,used:+r.headers.get('x-requests-used'),at:Date.now()};store.set('oddsQuota',oddsQuota)}
      if(!r.ok){toast('Odds API: HTTP '+r.status+(r.status===401?' (check your key)':''));continue}
      data=await r.json();store.set(ck,{t:Date.now(),v:data});
    }catch(e){console.warn('odds api',e);continue}}
    for(const ev of data){
      const fx=list.find(f=>f.lid===lid&&Math.abs(Date.parse(ev.commence_time)/1000-f.ts)<4*3600&&(sameTeam(ev.home_team,f.home)||sameTeam(ev.home_team,f.ht?.name))&&(sameTeam(ev.away_team,f.away)||sameTeam(ev.away_team,f.at?.name)));
      if(!fx)continue;fx.books={};
      for(const bk of ev.bookmakers||[])for(const m of bk.markets||[])for(const o of m.outcomes||[]){
        let id=null;
        if(m.key==='h2h')id=o.name==='Draw'?'RES|x':o.name===ev.home_team?'RES|h':o.name===ev.away_team?'RES|a':null;
        else if(m.key==='totals'&&o.point!=null&&Math.abs(o.point%1)===0.5)id=`TOT|g|${o.name==='Over'?'O':'U'}|${o.point}`;
        if(!id||!o.price)continue;(fx.books[id]=fx.books[id]||{})[BOOK_NAMES[bk.key]||bk.title||bk.key]=o.price;
      }
      // best price per market becomes the odds the model compares against
      fx.odds=fx.odds||{};fx.bestBook={};
      for(const id in fx.books){const e=Object.entries(fx.books[id]).filter(([n])=>n!=='Betfair Exchange'&&n!=='Smarkets'&&n!=='Matchbook').sort((a,b)=>b[1]-a[1])[0];
        if(e&&(!fx.odds[id]||e[1]>fx.odds[id])){fx.odds[id]=e[1];fx.bestBook[id]=e[0]}}
    }
  }
}
function booksHTML(fx){
  const b=Object.keys(fx.b365||{});let out='';
  if(b.length){out+=`<h3 style="margin-top:12px">bet365 prices <span class="muted small">quoted by tipsters, updated ${feed.tips?.updated?new Date(feed.tips.updated).toLocaleTimeString():''}</span></h3><table class="small"><tr><th>Market</th><th class="n">Last 5</th><th class="n">Model</th><th class="n">bet365</th><th class="n">Edge</th><th></th></tr>
    ${b.map(k=>{const m=fx.markets?.find(x=>x.id===k);if(!m)return '';const e=m.p*m.b365-1;
      return `<tr><td>${esc(m.label)}<div class="muted">${esc(fx.b365[k].src)}</div></td><td class="n">${h5HTML(m.h5,fx)}</td><td class="n">${pct(m.p)}</td><td class="n"><b>${odd(m.b365)}</b></td><td class="n ${e>0?'pos':'neg'}">${(e*100).toFixed(1)}%</td><td><button class="sm" onclick="addToSlip(${fx.id},'${k}')">+</button></td></tr>`}).join('')}</table>`}
  else out+=`<div class="small muted" style="margin-top:8px">No bet365 prices quoted for this match yet. Use the "bet at" prices: if bet365 offers that or more, it is value.</div>`;
  if(fx.books){
    const ids=['RES|h','RES|x','RES|a',...Object.keys(fx.books).filter(k=>k.startsWith('TOT|g|')).sort()].filter(k=>fx.books[k]);
    const names=[...new Set(ids.flatMap(k=>Object.keys(fx.books[k])))].sort();
    out+=`<details style="margin-top:8px"><summary class="small muted">Other bookmakers (reference only)</summary><div class="scroll"><table class="small"><tr><th>Market</th><th class="n">Model fair</th>${names.map(n=>`<th class="n">${esc(n)}</th>`).join('')}</tr>
    ${ids.map(k=>{const m=fx.markets?.find(x=>x.id===k)||mkt(k,fx);const best=Math.max(...Object.values(fx.books[k]));
      return `<tr><td>${esc(m.label)}</td><td class="n muted">${m.pm?(1/m.pm).toFixed(2):''}</td>${names.map(n=>{const v=fx.books[k][n];return `<td class="n${v===best?' pos':''}">${v?v.toFixed(2):''}</td>`}).join('')}</tr>`}).join('')}</table></div></details>`}
  return out;
}

/* ============================== BETLAB'S OWN BETS (record kept on GitHub) ============================== */
let ledger=null,ledgerErr=null,ledgerAt=0,recF='all';const recLive={};
async function loadLedger(){
  if(ledger&&Date.now()-ledgerAt<5*60e3)return;
  try{const r=await fetch(dataBase()+'ledger.json?t='+Math.floor(Date.now()/3e5),{cache:'no-store'});
    if(r.status===404){ledger={picks:[],days:{}};ledgerErr=null}else if(!r.ok)throw new Error('HTTP '+r.status);else{ledger=await r.json();ledgerErr=null}ledgerAt=Date.now()}
  catch(e){ledgerErr=String(e.message||e)}
}
// in-play state for today's open football picks (the record itself is settled on GitHub)
async function recLiveStates(open){
  const ids=[...new Set(open.filter(p=>p.sport==='football'&&p.ts<Date.now()/1000).map(p=>p.leg.eventId))];
  await Promise.all(ids.map(async id=>{try{const d=await matchDetail(id,true);if(d)liveInfo[id]={...d,t:d.ev.status?.type,o:actualOutcome(d.ev,d.st,d.ln),at:Date.now()}}catch(e){}}));
  for(const p of open)recLive[p.id]=p.sport==='racing'?raceLegState(p.leg):p.sport==='basketball'?'pending':legState(p.leg);
}
function copyPick(id){const p=ledger.picks.find(x=>x.id===id);if(!p)return;
  if(bets.some(b=>b.copyOf===id)){toast('Already in My bets');return}
  addBet({legs:[{...p.leg}],odds:p.odds,stake:p.stake||5,kind:'single',source:'copied',copyOf:id});toast('Copied to My bets at £'+(p.stake||5))}
function copyToday(){const t=(ledger?.picks||[]).filter(p=>p.status==='pending'&&p.ts>Date.now()/1000);let n=0;
  for(const p of t)if(!bets.some(b=>b.copyOf===p.id)){addBet({legs:[{...p.leg}],odds:p.odds,stake:p.stake||5,kind:'single',source:'copied',copyOf:p.id});n++}
  toast(n?`${n} bet${n>1?'s':''} copied to My bets`:'Nothing new to copy')}
async function renderRecord(){
  const el=$('#s-record');
  if(!ledger){el.innerHTML='<div class="card">Loading BetLab\'s bets…</div>';await loadLedger()}
  if(!ledger){el.innerHTML=`<div class="card banner">Couldn't load the record (${esc(ledgerErr||'')}). Try again in a minute.</div>`;return}
  const all=ledger.picks.filter(p=>recF==='all'||p.sport===recF).sort((a,b)=>a.ts-b.ts);
  const done=all.filter(p=>['won','lost'].includes(p.status)),won=done.filter(p=>p.status==='won').length,lost=done.length-won;
  const stake=ledger.stake||5,staked=done.length*stake,profit=done.reduce((s,p)=>s+(p.pl??0),0);
  const open=all.filter(p=>!['won','lost','void'].includes(p.status));
  const avgOdds=done.length?done.reduce((s,p)=>s+p.odds,0)/done.length:null;
  // streaks and the running total, in settle order
  let run=0,ys=[0],cur=0,curK='',best=0;for(const p of done){run+=p.pl;ys.push(run);if(p.status===curK)cur++;else{curK=p.status;cur=1}if(p.status==='won')best=Math.max(best,cur)}
  const W=700,Hh=150,mx=Math.max(...ys,1),mn=Math.min(...ys,-1),sx=i=>20+i*(W-30)/Math.max(1,ys.length-1),sy=v=>10+(mx-v)/(mx-mn)*(Hh-20);
  const chart=ys.length>2?`<svg viewBox="0 0 ${W} ${Hh}" style="width:100%;height:${Hh}px"><line x1="20" x2="${W-10}" y1="${sy(0)}" y2="${sy(0)}" stroke="#2a3342" stroke-dasharray="3 3"/>
    <polyline fill="none" stroke="${run>=0?'#2ecc71':'#ff5c5c'}" stroke-width="2" points="${ys.map((y,i)=>sx(i)+','+sy(y)).join(' ')}"/>
    <text x="22" y="${sy(mx)+10}">${money(mx)}</text><text x="22" y="${sy(mn)-2}">${money(mn)}</text><text x="${W-70}" y="${Hh-2}">${done.length} bets</text></svg>`:'';
  const days={};for(const p of all)(days[p.day]=days[p.day]||[]).push(p);
  for(const d in ledger.days||{})if(!days[d]&&recF==='all')days[d]=[];
  const dayList=Object.keys(days).sort().reverse();let cum=0;const cumBy={};for(const d of Object.keys(days).sort()){cum+=days[d].reduce((s,p)=>s+(['won','lost'].includes(p.status)?p.pl:0),0);cumBy[d]=cum}
  const todayK=new Date().toLocaleDateString('en-CA',{timeZone:'Europe/London'});
  const todays=(days[todayK]||[]);
  if(todays.some(p=>!['won','lost','void'].includes(p.status)))recLiveStates(todays.filter(p=>!['won','lost','void'].includes(p.status))).then(()=>{if($('#s-record').classList.contains('on'))paint()});
  const st=p=>['won','lost','void'].includes(p.status)?p.status:recLive[p.id]&&recLive[p.id]!=='pending'?recLive[p.id]:'pending';
  const row=p=>`<tr><td class="small muted">${new Date(p.ts*1000).toLocaleTimeString(undefined,{hour:'2-digit',minute:'2-digit'})}</td>
    <td>${p.sport==='racing'?'🐎 ':p.sport==='basketball'?'🏀 ':'⚽ '}<b>${esc(p.bet)}</b><div class="small muted">${esc(p.match)}${p.league&&p.sport==='football'?' · '+esc(p.league):''}${p.result?' · result '+esc(p.result):''}${p.pickedAt?' · picked '+new Date(p.pickedAt).toLocaleTimeString(undefined,{hour:'2-digit',minute:'2-digit'}):''}</div>
      ${p.why?.length?`<div class="small" style="color:#9cc9ff">${esc(p.why.join(' · '))}</div>`:''}</td>
    <td class="n"><b>${odd(p.odds)}</b><div class="small muted">${esc(p.book||'')}</div></td><td class="n">${money(p.stake||5)}</td>
    <td>${pillOf(st(p))}</td><td class="n ${p.pl>0?'pos':p.pl<0?'neg':''}">${p.pl!=null?(p.pl>0?'+':'')+money(p.pl):p.status==='pending'?'<span class="muted small">returns '+money((p.stake||5)*p.odds)+'</span>':''}</td>
    <td>${p.status==='pending'&&p.ts>Date.now()/1000?`<button class="sm" onclick="copyPick('${esc(p.id).replace(/'/g,'')}')">Copy</button>`:''}</td></tr>`;
  const paint=()=>{el.innerHTML=`
  <div class="chips" style="margin-bottom:12px">${[['all','All'],['football','Football'],['racing','Racing'],['basketball','NBA']].map(([k,n])=>`<span class="chip ${recF===k?'on':''}" onclick="recF='${k}';renderRecord()">${n}</span>`).join('')}
    <span class="grow"></span><span class="small muted">Record updated ${ledger.updated?new Date(ledger.updated).toLocaleString():'-'}</span></div>
  <div class="kpis">
    <div class="kpi"><div class="l">Profit at £${stake} a bet</div><div class="v ${profit>=0?'pos':'neg'}">${profit>=0?'+':''}${money(profit)}</div></div>
    <div class="kpi"><div class="l">Won – lost</div><div class="v">${won} – ${lost}</div></div>
    <div class="kpi"><div class="l">Win %</div><div class="v">${done.length?Math.round(won/done.length*100)+'%':'-'}</div></div>
    <div class="kpi"><div class="l">Return on stakes</div><div class="v ${profit>=0?'pos':'neg'}">${staked?(profit>=0?'+':'')+(profit/staked*100).toFixed(1)+'%':'-'}</div></div>
    <div class="kpi"><div class="l">Staked</div><div class="v">${money(staked)}</div></div>
    <div class="kpi"><div class="l">Average odds</div><div class="v">${avgOdds?avgOdds.toFixed(2):'-'}</div></div>
    <div class="kpi"><div class="l">Open bets</div><div class="v">${open.length}</div></div>
    <div class="kpi"><div class="l">Best winning run</div><div class="v">${best||'-'}</div></div>
  </div>
  ${chart?`<div class="card">${chart}</div>`:''}
  <div class="card"><h3>Today's bets <span class="muted small">${todayK}</span>${todays.some(p=>p.status==='pending'&&p.ts>Date.now()/1000)?' <button class="sm" style="float:right" onclick="copyToday()">Copy all to My bets</button>':''}</h3>
    ${todays.length?`<div class="scroll"><table><tr><th>Time</th><th>Bet</th><th class="n">Odds</th><th class="n">Stake</th><th>Status</th><th class="n">Profit</th><th></th></tr>${todays.map(row).join('')}</table></div>`
      :`<div class="muted">${ledger.days?.[todayK]?'No bet passed the rules today. No bet is better than a bad bet.':'Today\'s bets are picked automatically from 8am UK time.'}</div>`}</div>
  <div class="card"><h3>Every day so far</h3>${dayList.length?`<div class="scroll"><table><tr><th>Day</th><th class="n">Bets</th><th class="n">Won</th><th class="n">Lost</th><th class="n">Profit</th><th class="n">Running total</th></tr>
    ${dayList.map(d=>{const ps=days[d],w=ps.filter(p=>p.status==='won').length,l=ps.filter(p=>p.status==='lost').length,pr=ps.reduce((s,p)=>s+(['won','lost'].includes(p.status)?p.pl:0),0);
      return `<tr><td>${esc(d)}</td><td class="n">${ps.length}</td><td class="n">${w}</td><td class="n">${l}</td><td class="n ${pr>0?'pos':pr<0?'neg':''}">${pr>0?'+':''}${money(pr)}</td><td class="n ${cumBy[d]>=0?'pos':'neg'}">${money(cumBy[d])}</td></tr>`}).join('')}</table></div>`:'<div class="muted">The record starts with the first day of picks.</div>'}</div>
  <div class="card"><h3>All bets</h3>${all.length?`<div class="scroll"><table><tr><th>Time</th><th>Bet</th><th class="n">Odds</th><th class="n">Stake</th><th>Status</th><th class="n">Profit</th><th></th></tr>${all.slice().reverse().map(row).join('')}</table></div>`:'<div class="muted">No bets yet.</div>'}</div>
  <div class="card small muted"><h3>How BetLab picks its own bets</h3><ul>
    <li>Picked automatically every morning from 8am UK on GitHub, before kick-off, and saved with the time. A pick is never changed or deleted once made. Results are settled automatically from ESPN and Sporting Life.</li>
    <li><b>New rules from 30 December</b>, after the first 43 bets lost £81: racing win bets had won 2 of 14 and long-odds DraftKings wins in League One and Two 1 of 7, so both stopped. Fewer, shorter-priced bets now.</li>
    <li><b>Football "bankers" (from 30 December):</b> picked about an hour before kick-off, once the line-ups are out. Only short prices (1.40 to 1.85) in the top leagues, and only if ALL of these hold: it landed in 70%+ of this season's games (home side's home games, away side's away games), it landed in 4+ of the last 5 for every team involved, BetLab's own model gives it 60%+ and agrees with the price, and a side backed to win is higher on the table with no key attacker missing. Most matches fail, so some days have none. Up to 6 a day, one per match.</li>
    <li><b>Acca (from 1 January):</b> once a day, 3 favourites to win, about 3/1 to 8/1 with the real prices multiplied. Each must be 3+ places higher on the table, priced 1.30 to 2.10, close to what BetLab's model thinks, and have won 40%+ of its home (or away) games this season and 2+ of its last 5.</li>
    <li><b>Dominance builder (from 1 January):</b> once a day, a clear favourite to win AND have the most corners, shots on target and shots. These tend to happen together, so BetLab's simulations give it about 1 in 4 to 1 in 6. Its price is BetLab's estimate of bet365's builder price, so your real price may differ.</li>
    <li><b>Racing:</b> no win bets. Up to 4 "finish in the places" bets (the place part of each-way odds), only where the place terms are 1/5 of the odds.</li>
    <li><b>NBA:</b> up to 2 bets a day, one per game, at short prices (1.40 to 1.90) where BetLab's own model gives 60%+ and agrees with the price.</li>
    <li>£${stake} on every bet. Profit is after stakes. If a price has moved by the time you bet, your own result will differ.</li>
    <li>Judge it after 100+ bets, not one weekend. A short run can look great or terrible by luck alone.</li></ul></div>`};
  paint();
}

/* ============================== DAILY PICKS PAGE ============================== */
let dailyShowLong=false;
let recOff=0;
async function renderDaily(){
  const el=$('#s-daily');
  if(!feed.tips&&!feed.err){el.innerHTML='<div class="card">Loading today\'s tips and racecards…</div>';await loadFeed();}
  if(!fixtures.length&&!scanning){el.innerHTML='<div class="card">Running the model on today\'s fixtures so tips can be checked…</div>';scan().then(()=>renderDaily());return}
  ratedTips=rateTips();
  if(!tipRec&&!tipErr)loadTipRec().then(()=>{if($('#s-daily').classList.contains('on'))renderDaily()});
  const tts=t=>t.start?Date.parse(t.start)/1000:Infinity;
  const inDay=ratedTips.map((t,i)=>({t,i})).filter(x=>!x.t.start||dayOK(tts(x.t)));
  const shown=inDay.filter(x=>x.t.show||dailyShowLong).sort(byTime(x=>tts(x.t),x=>x.t.score)),hidden=inDay.filter(x=>!x.t.show).length;
  const vp=valuePicks().slice(0,6);
  const blds=fixtures.filter(f=>f.builders?.length&&dayOK(f.ts)&&f.ts>Date.now()/1000-3*3600).map(fx=>({fx,b:fx.builders[0],i:0})).sort((a,b)=>b.b.lift-a.b.lift).slice(0,6).sort(byTime(x=>x.fx.ts,x=>x.b.lift));
  const rts=r=>Date.parse(r.start)/1000;
  const horses=(feed.racing?.races||[]).filter(r=>!r.done&&Date.parse(r.start)>Date.now()&&dayOK(rts(r))).flatMap(r=>r.order.filter(x=>x.rating==='A'||x.rating==='B'||x.ew||x.top).map(x=>({r,x})))
    .sort((a,b)=>(a.x.rating||'Z').localeCompare(b.x.rating||'Z')||b.x.edge-a.x.edge).slice(0,10).sort(byTime(x=>rts(x.r),x=>x.x.edge));
  const top=[...vp.slice(0,8).map(v=>({ts:v.fx.ts,kind:'Model value',p:v.m.p,title:v.m.label,sub:`${v.fx.home} v ${v.fx.away} · ${fmtTime(v.fx.ts)}`,odds:v.m.odds,book:v.m.book,why:`Model ${pct(v.m.p)} vs bookmaker ${pct(1/v.m.odds)} (+${(v.m.edge*100).toFixed(0)}% value)`})),
    ...shown.map(x=>x.t).filter(t=>t.full&&t.edge>0).sort((a,b)=>b.edge-a.edge).slice(0,8).map(t=>({ts:tts(t),kind:t.src,p:t.p,title:t.title,sub:t.legs.map(l=>l.selection).join(' + '),odds:t.odds,book:t.bookie,why:`Tipster pick the model agrees with (+${(t.edge*100).toFixed(0)}% value)`})),
    ...horses.filter(h=>h.x.rating==='A').slice(0,6).map(({r,x})=>({ts:rts(r),kind:'Racing',p:x.ew?x.pp:x.p,title:`${x.horse}${x.ew?' (each way)':''}`,sub:`${r.time} ${r.course}`,odds:x.dec,why:x.why.join(' · ')}))];
  top.sort((a,b)=>b.p*(b.odds||1)-a.p*(a.odds||1));const nTop=top.length;if(recOff>=nTop)recOff=0;
  const topShow=top.slice(recOff,recOff+5);if(sortF==='time')topShow.sort((a,b)=>a.ts-b.ts);
  if(!ledger&&!ledgerErr)loadLedger().then(()=>{if($('#s-daily').classList.contains('on'))renderDaily()});
  el.innerHTML=`${heroHTML()}${filterBar((feed.racing?.races||[]).map(rts))}
  ${feed.err?`<div class="banner">Tipster and racing feed not available yet (${esc(feed.err)}). It updates every 30 minutes from GitHub. Model picks below still work.</div>`:''}
  ${dayF!=='all'&&dayF!==dayKey(Date.now()/1000)?dayBestHTML():todayLedgerHTML()}
  <div class="card"><h3 style="display:flex;align-items:center;gap:8px">⭐ Recommended bets <span class="grow"></span>${nTop>5?`<button class="sm ghost" onclick="recOff+=5;renderDaily()">↻ Show others</button>`:''}</h3>
    ${nTop>5?`<div class="small muted" style="margin:-4px 0 6px">${recOff+1}–${Math.min(nTop,recOff+5)} of ${nTop}, best first</div>`:''}
    ${topShow.length?topShow.map(x=>`<div class="leg" style="display:block;padding:8px 0">${diffPill(x.p)} <b>${esc(x.title)}</b> ${x.odds?`<b style="float:right">${odd(x.odds)}${x.book?` <span class="muted small">${esc(x.book)}</span>`:''}</b>`:''}
      <div class="small muted one">${esc(x.kind)} · ${esc(x.sub.replace(/ · [A-Z][a-z]{2}, .*$/,''))}${isFinite(x.ts)?' · '+fmtTime(x.ts):''}</div><div class="small">${esc(x.why)}</div></div>`).join('')
      :'<div class="muted">Nothing clears the bar yet today. That is fine: no bet is better than a bad bet.</div>'}
    <details class="small muted" style="margin-top:8px"><summary style="cursor:pointer">What Easy / Medium / Hard mean</summary>Difficulty: <b>Easy</b> = about 55%+ chance, <b>Medium</b> 30–55%, <b>Hard</b> 12–30%, <b>Almost impossible</b> under 12% (shown only with strong backing or model value).</details></div>
  ${tipGroupsHTML(shown,hidden)}
  <div class="card golinks"><div class="mi" onclick="document.querySelector('[data-t=big]').click()"><b>🧱 Bet builders</b><span>BetLab's builders for every match, or build your own</span></div>
    <div class="mi" onclick="document.querySelector('[data-t=racing]').click()"><b>🐎 Racing</b><span>${horses.length} rated runner${horses.length===1?'':'s'} today</span></div>
    <div class="mi" onclick="document.querySelector('[data-t=picks]').click()"><b>📊 Every match</b><span>The best bets in each match, in its own box</span></div></div>`;
}



// A day other than today: BetLab's best bets on that day's matches, in one box per match
function dayBestHTML(){
  const fxs=fixtures.filter(f=>f.markets&&dayOK(f.ts)&&f.ts>Date.now()/1000-60).sort((a,b)=>a.ts-b.ts);
  const lbl=dayLabel(dayF);
  if(!fxs.length)return `<div class="card"><h3>📅 ${esc(lbl)}</h3><div class="muted small">No matches in your leagues on this day. Add more leagues in Settings, or pick another day.</div></div>`;
  return `<div class="card"><h3>📅 Best bets: ${esc(lbl)}</h3><div class="small muted" style="margin:-4px 0 8px">For each match: 3 bets at sensible prices that this matchup suits (league positions, form, line-ups when out) and that landed often lately, then the price of all 3 together. VALUE = a real price BetLab beats.</div>
    ${fxs.map(fx=>{const {pick,joint,price}=matchBets(fx);const ids=pick.map(x=>x.m.id);return `<div class="dbox"><div class="mtop"><span>${esc(fx.league)}</span><span>${fmtTime(fx.ts)}</span></div><div class="mteams">${esc(fx.home)} <span class="muted">v</span> ${esc(fx.away)}</div>
      ${matchupHTML(fx)}
      ${pick.length?pick.map(({m,tag,why})=>{const o=m.odds?{v:m.odds,book:m.book}:legOdds(m);return `<div class="lrow"><div class="ll">${tag?'<span class="tag" style="margin:0 6px 0 0">VALUE</span>':''}${esc(m.label)}<div class="small muted">${why}</div></div><div class="lr lrb"><div><b>${fracNice(o.v)}</b><div class="small muted">${o.book?esc(o.book):o.real?'bet365':'est.'}</div></div><button class="sm addb" onclick="addToSlip(${fx.id},'${m.id.replace(/'/g,"\\'")}')">+</button></div></div>`}).join('')
        +(price?`<div class="lrow" style="border-top:1px solid var(--line)"><div class="ll"><b>All ${pick.length} together</b><div class="small muted">lands about 1 in ${Math.max(1,Math.round(1/joint))} · BetLab's estimate of bet365's builder price</div></div><div class="lr lrb"><div><b class="pos" style="font-size:1.15em">${fracNice(price)}</b><div class="small muted">est.</div></div><button class="sm" onclick='addMany(${fx.id},${JSON.stringify(ids).replace(/'/g,"&#39;")})'>Add all</button></div></div>`:'')
        +`<div class="btnrow" style="margin-top:6px">${b365Btn(fx.b365link,'football')}${copyBtn(betText(`${fx.home} v ${fx.away}`,fmtTime(fx.ts),pick.map(x=>x.m.label),price),pick.length>1?'Copy all '+pick.length:'Copy bet')}</div>`
        :'<div class="small muted">Nothing strong in this match.</div>'}</div>`}).join('')}</div>`;
}

// Today's top: BetLab's own record at a glance
function heroHTML(){
  const h=new Date().getHours(),hi=h<5?'Good night':h<12?'Good morning':h<18?'Good afternoon':'Good evening';
  if(!ledger)return `<div class="hero"><div class="hi">${hi}</div><div class="lbl">BetLab's bets</div><div class="big">…</div></div>`;
  const stake=ledger.stake||5,done=ledger.picks.filter(p=>p.status==='won'||p.status==='lost'),won=done.filter(p=>p.status==='won').length;
  const pl=done.reduce((a,p)=>a+(p.pl||0),0),roi=done.length?pl/(done.length*stake):0;
  const day=d=>d.toLocaleDateString('en-CA',{timeZone:'Europe/London'});
  const days=[...Array(7)].map((_,i)=>{const d=new Date(Date.now()-(6-i)*864e5);const k=day(d);const v=done.filter(p=>p.day===k).reduce((a,p)=>a+(p.pl||0),0);return {k,v,l:d.toLocaleDateString(undefined,{weekday:'narrow'})}});
  const wk=days.reduce((a,d)=>a+d.v,0),mx=Math.max(1,...days.map(d=>Math.abs(d.v)));
  const open=ledger.picks.filter(p=>p.status==='pending').length;
  const [whole,pence]=Math.abs(pl).toFixed(2).split('.');
  return `<div class="hero"><div class="hi">${hi} 👋</div><div class="lbl">BetLab's bets · profit at £${stake} a bet</div>
    <div class="big ${pl>=0?'':'neg'}">${pl<0?'−':'+'}£${Number(whole).toLocaleString()}<small>.${pence}</small></div>
    <span class="pill2" style="${wk<0?'background:#2c1714;color:var(--lose)':''}">${wk>=0?'+':'−'}£${Math.abs(wk).toFixed(2)} this week</span> <span class="small muted" style="margin-left:6px">${open} bet${open===1?'':'s'} waiting</span>
    <div class="wk">${days.map(d=>`<div><i class="${d.v>0?'p':d.v<0?'n':''}" style="height:${Math.max(6,Math.abs(d.v)/mx*62)}px"></i><span>${d.l}</span></div>`).join('')}</div></div>
  <div class="tiles">
    <div class="t1" onclick="document.querySelector('[data-t=record]').click()"><div class="l">Win rate</div><div class="v">${done.length?Math.round(won/done.length*100):0}%</div><div class="bar"><b style="width:${done.length?won/done.length*100:0}%"></b></div></div>
    <div class="t1" onclick="document.querySelector('[data-t=record]').click()"><div class="l">Bets settled</div><div class="v">${done.length}</div><div class="bar"><b style="width:${Math.min(100,done.length)}%"></b></div></div>
    <div class="t1" onclick="document.querySelector('[data-t=record]').click()"><div class="l">Return</div><div class="v ${roi>=0?'pos':'neg'}">${roi>=0?'+':''}${(roi*100).toFixed(0)}%</div><div class="bar"><b style="width:${Math.min(100,Math.abs(roi)*100)}%;${roi<0?'background:var(--lose)':''}"></b></div></div>
  </div>`;
}

// Daily tipster tips grouped by tipster, then by type of tip, best-earning type first (from the Tipster record)
const srcOf=t=>/andy/i.test(t.src||'')?'abc':'fst';
const TYPE_ORDER=['Accumulator','Bet builder','Boost','Correct score','Goalscorer','Bet of the day','Single'];
function typeRecord(src,type){return tipRec?tipStats(tipRec.tips.filter(t=>t.src===src&&tipType(t)===type)):null}
function recLine(S){if(!S)return '<span class="muted">record loading…</span>';if(!S.n)return '<span class="muted">no results yet</span>';
  return `<b>${S.w} of ${S.n} won (${Math.round(S.w/S.n*100)}%)</b> · <b class="${S.pl>=0?'pos':'neg'}">${S.pl>=0?'+':''}${money(S.pl)}</b> at £${tipRec?.stake||5} a tip · ROI <span class="${S.pl>=0?'pos':'neg'}">${S.roi>=0?'+':''}${(S.roi*100).toFixed(0)}%</span>`}
const tipGrpAll={};
function tipGroupsHTML(shown,hidden){
  const upd=feed.tips?.updated?` · tips updated ${new Date(feed.tips.updated).toLocaleTimeString()}`:'';
  const out=[];
  for(const src of ['fst','abc']){
    const mine=shown.filter(x=>srcOf(x.t)===src);
    const total=tipRec?tipStats(tipRec.tips.filter(t=>t.src===src)):null;
    const groups={};for(const x of mine)(groups[tipType(x.t)]=groups[tipType(x.t)]||[]).push(x);
    const keys=Object.keys(groups).sort((a,b)=>{const A=typeRecord(src,a),B=typeRecord(src,b);const pa=A?.n?A.pl:-1e-9,pb=B?.n?B.pl:-1e-9;return pb-pa||TYPE_ORDER.indexOf(a)-TYPE_ORDER.indexOf(b)});
    const bestK=keys.find(k=>{const R=typeRecord(src,k);return R?.n>=3&&R.pl>0});
    out.push(`<div class="card"><h3 style="margin-bottom:4px">🧠 ${TIPNAME[src]} today <span class="muted small">checked by the model${upd}</span></h3>
      <div class="small" style="margin-bottom:10px">Their record so far: ${recLine(total)} · <a href="#" onclick="tipSrc='${src}';document.querySelector('[data-t=tipsters]').click();return false">full record</a></div>
      ${keys.length?keys.map(k=>{const R=typeRecord(src,k);return `<details ${k===bestK?'open':''} style="border-top:1px solid #222b38;padding:8px 0">
        <summary style="cursor:pointer"><b>${esc(k)}</b> <span class="muted small">${groups[k].length} today</span>${k===bestK?' <span class="tag" style="background:#173d2a;color:#2ecc71">BEST EARNER SO FAR</span>':''}
          <div class="small" style="margin:2px 0 0 14px">Record: ${recLine(R)}</div></summary>
        ${groups[k].slice(0,tipGrpAll[src+k]?999:5).map(({t,i})=>tipHTML(t,i)).join('')}
        ${groups[k].length>5&&!tipGrpAll[src+k]?`<button class="sm" onclick="tipGrpAll['${src+k}']=1;renderDaily()">Show all ${groups[k].length}</button>`:''}</details>`}).join('')
        :'<div class="muted">No tips from them for this day yet.</div>'}
    </div>`);
  }
  if(hidden)out.push(`<div class="small muted" style="margin:-6px 0 14px 4px">${hidden} almost-impossible longshot${hidden>1?'s':''} hidden (no model value and no extra backing). <a href="#" onclick="dailyShowLong=!dailyShowLong;renderDaily();return false">${dailyShowLong?'Hide':'Show'} them</a></div>`);
  out.push(`<div class="small muted" style="margin:-6px 0 14px 4px">Types are sorted by how much they have made since the record started on 22 Dec. Small samples swing a lot, so give it a few weeks before trusting one type.</div>`);
  return out.join('');
}

// ---------- Tipster record: every freesupertips and Andy's Bet Club tip, saved before kick-off and settled from results ----------
let tipRec=null,tipErr=null,tipAt=0,tipSrc='all',tipBand=0,tipShow=30,tipTypeF='all';
const TIPNAME={fst:'freesupertips',abc:"Andy's Bet Club"};
async function loadTipRec(force){
  if(tipRec&&!force&&Date.now()-tipAt<5*60e3)return;
  try{const r=await fetch(dataBase()+'tipsters.json?t='+Math.floor(Date.now()/3e5),{cache:'no-store'});
    if(r.status===404){tipRec={tips:[]};tipErr=null}else if(!r.ok)throw new Error('HTTP '+r.status);else{tipRec=await r.json();tipErr=null}tipAt=Date.now()}
  catch(e){tipErr=String(e.message||e)}
}
function tipType(t){const x=(t.kind+' '+t.title).toLowerCase();
  return /correct score/.test(x)||t.legs.every(l=>/\b\d+-\d+$/.test(l.selection||''))?'Correct score':/bet builder|builder/.test(x)?'Bet builder':/boost/.test(x)?'Boost':/accumulator|acca|treble|\bdouble\b(?! chance)|four[- ]?fold/.test(x)||t.legs.length>1?'Accumulator':/score anytime|to score|goalscorer|scorer/.test(x)?'Goalscorer':/bet of the day|gem/.test(x)?'Bet of the day':'Single'}
function tipStats(list){const d=list.filter(t=>t.status==='won'||t.status==='lost'),w=d.filter(t=>t.status==='won');
  const pl=d.reduce((s,t)=>s+(t.pl||0),0),stake=(tipRec?.stake||5)*d.length;
  return{n:d.length,w:w.length,l:d.length-w.length,pl,roi:stake?pl/stake:null,avg:d.length?d.reduce((s,t)=>s+t.odds,0)/d.length:null,
    big:w.reduce((b,t)=>t.odds>(b?.odds||0)?t:b,null),open:list.filter(t=>t.status==='pending').length}}
async function renderTipsters(){
  const el=$('#s-tipsters');
  if(!tipRec){el.innerHTML='<div class="card">Loading the tipster record…</div>';await loadTipRec()}
  if(!tipRec){el.innerHTML=`<div class="card banner">Couldn't load the tipster record (${esc(tipErr||'')}). Try again in a minute.</div>`;return}
  const stake=tipRec.stake||5;
  const base=tipRec.tips.filter(t=>(tipSrc==='all'||t.src===tipSrc)&&t.odds>=(tipBand||1));
  // type filter: chips for every type, most profitable first
  const tlist={};for(const t of base)(tlist[tipType(t)]=tlist[tipType(t)]||[]).push(t);
  const tkeys=Object.keys(tlist).sort((a,b)=>tipStats(tlist[b]).pl-tipStats(tlist[a]).pl);
  if(tipTypeF!=='all'&&!tlist[tipTypeF])tipTypeF='all';
  const all=tipTypeF==='all'?base:tlist[tipTypeF];
  const tchip=k=>{const S=k==='all'?null:tipStats(tlist[k]);return `<span class="chip ${tipTypeF===k?'on':''}" onclick="tipTypeF='${k}';tipShow=30;renderTipsters()">${k==='all'?'All types':esc(k)}${S&&S.n?` <b class="${S.pl>=0?'pos':'neg'}">${S.pl>=0?'+':''}${money(S.pl)}</b>`:''}</span>`};
  const card=(k)=>{const S=tipStats(all.filter(t=>t.src===k));return `<div class="card"><h3 style="margin:0 0 8px">${TIPNAME[k]}${tipTypeF!=='all'?' · '+esc(tipTypeF):''}</h3>
    <div class="kpis">
      <div class="kpi"><div class="l">Profit at £${stake} a tip</div><div class="v ${S.pl>=0?'pos':'neg'}">${S.n?(S.pl>=0?'+':'')+money(S.pl):'-'}</div></div>
      <div class="kpi"><div class="l">Won – lost</div><div class="v">${S.w} – ${S.l}</div></div>
      <div class="kpi"><div class="l">Win %</div><div class="v">${S.n?Math.round(S.w/S.n*100)+'%':'-'}</div></div>
      <div class="kpi"><div class="l">Return on stakes</div><div class="v ${S.pl>=0?'pos':'neg'}">${S.roi!=null?(S.roi>=0?'+':'')+(S.roi*100).toFixed(1)+'%':'-'}</div></div>
      <div class="kpi"><div class="l">Average odds</div><div class="v">${S.avg?odd(S.avg):'-'}</div></div>
      <div class="kpi"><div class="l">Biggest winner</div><div class="v">${S.big?odd(S.big.odds):'-'}</div></div></div>
    <div class="small muted" style="margin-top:6px">${S.open} tip${S.open===1?'':'s'} waiting on results${S.big?` · biggest winner: ${esc(S.big.title)}`:''}</div></div>`};
  // by type and price band
  const types={};for(const t of base)(types[(tipSrc==='all'?(t.src==='fst'?'FST':'ABC')+' · ':'')+tipType(t)]=types[(tipSrc==='all'?(t.src==='fst'?'FST':'ABC')+' · ':'')+tipType(t)]||[]).push(t);
  const bands=[[1,2,'Under evens'],[2,5,'Evens to 4/1'],[5,11,'4/1 to 10/1'],[11,26,'10/1 to 25/1'],[26,1e9,'25/1 and bigger']];
  const tr=(name,list,click)=>{const S=tipStats(list);return S.n?`<tr${click?` style="cursor:pointer${click.on?';background:#1b2a3d':''}" onclick="${click.js}"`:''}><td>${esc(name)}${click?' <span class="muted small">›</span>':''}</td><td class="n">${S.n}</td><td class="n hm">${S.w}</td><td class="n">${Math.round(S.w/S.n*100)}%</td><td class="n hm">${odd(S.avg)}</td><td class="n ${S.pl>=0?'pos':'neg'}">${(S.pl>=0?'+':'')+money(S.pl)}</td><td class="n ${S.pl>=0?'pos':'neg'}">${(S.roi>=0?'+':'')+(S.roi*100).toFixed(0)}%</td></tr>`:''};
  const head='<tr><th></th><th class="n">Settled</th><th class="n hm">Won</th><th class="n">Win %</th><th class="n hm">Avg odds</th><th class="n">Profit</th><th class="n">ROI</th></tr>';
  const recent=all.slice().sort((a,b)=>Date.parse(b.start)-Date.parse(a.start));
  const legIc={won:'✅',lost:'❌',void:'➖',unchecked:'❔',pending:'⏳'};
  const row=t=>`<tr><td class="small muted hm">${new Date(t.start).toLocaleDateString(undefined,{day:'numeric',month:'short'})}<br>${new Date(t.start).toLocaleTimeString(undefined,{hour:'2-digit',minute:'2-digit'})}</td>
    <td><b>${esc(t.title)}</b> <span class="small muted">${new Date(t.start).toLocaleDateString(undefined,{day:'numeric',month:'short'})} ${new Date(t.start).toLocaleTimeString(undefined,{hour:'2-digit',minute:'2-digit'})} · ${TIPNAME[t.src]} · ${esc(tipType(t))}${t.bookie?' · '+esc(t.bookie):''}</span>
      <div class="small">${t.legs.map(l=>`${legIc[l.state]||''} ${esc(l.title&&!/\+$/.test(l.selection||'')&&l.title.length<70?l.title:l.selection)}${l.match?` <span class="muted">(${esc(l.match)})</span>`:` <span class="muted">(${esc(l.event||'')})</span>`}`).join('<br>')}</div></td>
    <td class="n"><b>${odd(t.odds)}</b></td><td>${pillOf(t.status==='unchecked'?'void':t.status)}</td>
    <td class="n ${t.pl>0?'pos':t.pl<0?'neg':''}">${t.pl!=null&&(t.status==='won'||t.status==='lost')?(t.pl>0?'+':'')+money(t.pl):t.status==='pending'?'<span class="muted small">returns '+money(stake*t.odds)+'</span>':'<span class="muted small">not counted</span>'}</td></tr>`;
  el.innerHTML=`
  <div class="chips" style="margin-bottom:8px">${[['all','Both'],['fst','freesupertips'],['abc',"Andy's Bet Club"]].map(([k,n])=>`<span class="chip ${tipSrc===k?'on':''}" onclick="tipSrc='${k}';renderTipsters()">${n}</span>`).join('')}
    <span class="grow"></span><span class="small muted">Odds:</span>${[[0,'All'],[6,'5/1+'],[11,'10/1+'],[21,'20/1+']].map(([k,n])=>`<span class="chip ${tipBand===k?'on':''}" onclick="tipBand=${k};renderTipsters()">${n}</span>`).join('')}</div>
  <div class="chips" style="margin-bottom:8px"><span class="small muted">Type:</span>${tchip('all')}${tkeys.map(tchip).join('')}</div>
  <div class="small muted" style="margin-bottom:12px">${tipTypeF!=='all'?`<b style="color:var(--tx)">Showing ${esc(tipTypeF)} tips only.</b> `:''}Every football tip both sites publish is saved before kick-off and settled from the real results, at £${stake} a tip at the odds they quoted. Tips with a leg that can't be checked (or a void leg) aren't counted. Record updated ${tipRec.updated?new Date(tipRec.updated).toLocaleString():'-'}.</div>
  ${tipSrc==='all'?card('fst')+card('abc'):card(tipSrc)}
  <div class="card"><h3 style="margin:0 0 4px">By type of tip</h3><div class="small muted" style="margin-bottom:6px">Tap a type to see only those tips.</div><div style="overflow-x:auto"><table class="t">${head}${Object.keys(types).sort((a,b)=>(tipSrc==='all'?b.slice(0,3).localeCompare(a.slice(0,3)):0)||tipStats(types[b]).pl-tipStats(types[a]).pl).map(k=>{const ty=k.replace(/^(FST|ABC) · /,''),sr=/^FST/.test(k)?'fst':/^ABC/.test(k)?'abc':tipSrc;return tr(k,types[k],{on:tipTypeF===ty&&(tipSrc===sr),js:`tipSrc='${sr}';tipTypeF='${ty}';tipShow=30;renderTipsters()`})}).join('')||'<tr><td class="muted" colspan="7">No settled tips yet.</td></tr>'}</table></div></div>
  <div class="card"><h3 style="margin:0 0 8px">By price${tipTypeF!=='all'?' · '+esc(tipTypeF):''}</h3><div style="overflow-x:auto"><table class="t">${head}${bands.map(([a,b,n])=>tr(n,all.filter(t=>t.odds>=a&&t.odds<b))).join('')||''}</table></div></div>
  <div class="card"><h3 style="margin:0 0 8px">${tipTypeF==='all'?'All tips':esc(tipTypeF)+' tips'} <span class="muted small">${recent.filter(t=>t.status==='pending').length} upcoming · ${recent.filter(t=>t.status==='won'||t.status==='lost').length} settled</span></h3><div style="overflow-x:auto"><table class="t tl"><tr><th class="hm">Kick-off</th><th>Tip</th><th class="n">Odds</th><th></th><th class="n">£${stake} returns</th></tr>${recent.slice(0,tipShow).map(row).join('')||'<tr><td colspan="5" class="muted">The first tips are saved on the next update (every 30 minutes).</td></tr>'}</table></div>
    ${recent.length>tipShow?`<button class="sm" style="margin-top:8px" onclick="tipShow+=50;renderTipsters()">Show more</button>`:''}</div>`;
}

// ---------- API-Football: test what the user's key and plan can reach ----------
const AF='https://v3.football.api-sports.io';
async function afGet(path,key){const r=await fetch(AF+path,{headers:{'x-apisports-key':key||S.afKey}});const j=await r.json();
  const err=j.errors&&(Array.isArray(j.errors)?j.errors.join(' '):Object.values(j.errors).join(' '));return {j,err:err||null}}
async function afTest(){
  const key=($('#afKeyIn')?.value||'').trim(),out=$('#afOut');if(!key){out.innerHTML='<span class="neg">Paste your key first.</span>';return}
  const lines=[];const say=(ok,t)=>{lines.push(`<div>${ok===true?'✅':ok===false?'❌':'•'} ${t}</div>`);out.innerHTML=lines.join('')};
  out.innerHTML='Testing… (uses about 6 of your 100 daily requests)';
  try{
    const st=await afGet('/status',key);if(st.err){say(false,'Key not accepted: '+esc(st.err));return}
    const a=st.j.response||{},sub=a.subscription||{},rq=a.requests||{};
    say(true,`Key works · plan <b>${esc(sub.plan||'?')}</b> · ${rq.current??'?'} of ${rq.limit_day??'?'} requests used today`);
    S.afKey=key;store.set('settings',S);
    const lg=await afGet('/leagues?id=39&current=true',key);const cur=lg.j.response?.[0]?.seasons?.[0]?.year;
    say(cur!=null,`Premier League current season: ${cur??'not found'}`);if(cur==null)return;
    const nx=await afGet(`/fixtures?league=39&season=${cur}&next=1`,key);
    if(nx.err){say(false,'Current season is <b>not</b> on your plan: '+esc(nx.err));return}
    const f=nx.j.response?.[0];say(!!f,f?`Current season works · next match ${esc(f.teams.home.name)} v ${esc(f.teams.away.name)}`:'No upcoming match found');
    if(f){const od=await afGet(`/odds?fixture=${f.fixture.id}`,key);const books=(od.j.response?.[0]?.bookmakers||[]);
      const b365=books.find(b=>/bet365/i.test(b.name));
      say(od.err?false:!!b365,od.err?'Odds: '+esc(od.err):b365?`bet365 odds available · ${b365.bets.length} markets (e.g. ${esc(b365.bets.slice(0,6).map(x=>x.name).join(', '))})`:`Odds from ${books.length} bookmakers, but not bet365${books.length?' ('+esc(books.slice(0,5).map(b=>b.name).join(', '))+')':''}`)}
    const ls=await afGet(`/fixtures?league=39&season=${cur}&last=1`,key);const g=ls.j.response?.[0];
    if(g){const sx=await afGet(`/fixtures/statistics?fixture=${g.fixture.id}`,key);const t=sx.j.response?.[0];const xg=t?.statistics?.find(x=>/expected_goals/i.test(x.type));
      say(sx.err?false:!!xg,sx.err?'Match stats: '+esc(sx.err):xg?`xG available · ${esc(g.teams.home.name)} v ${esc(g.teams.away.name)}: ${esc(t.team.name)} xG ${esc(xg.value)}`:'Match stats work, but no xG in them')}
    const rem=await afGet('/status',key);const r2=rem.j.response?.requests||{};say(null,`${r2.current??'?'} of ${r2.limit_day??'?'} requests used today. Key saved in this browser.`);
  }catch(e){say(false,'Could not reach API-Football: '+esc(String(e.message||e)))}
}
window.onTab=t=>{if(t==='tipsters')renderTipsters();if(t==='big')renderBigBuilders();if(t==='record')renderRecord();if(t==='daily')renderDaily();if(t==='racing')renderRacing()};
loadFeed().then(()=>{if($('#s-racing').classList.contains('on'))renderRacing();refreshBets()});
setInterval(()=>loadFeed(true).then(()=>{if($('#s-racing').classList.contains('on'))renderRacing();refreshBets()}),15*60e3);

// open the last tab used (Today the first time)
(()=>{const k=(()=>{try{return localStorage.getItem('bl_tab')}catch{return null}})()||'daily';(document.querySelector(`#tabs .tab[data-t="${k}"]`)||document.querySelector('#tabs .tab[data-t="daily"]')).click()})();
