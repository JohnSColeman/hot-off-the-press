// Plays many random games straight through the rules engine and checks the invariants after every move:
// all 54 cards accounted for, every story accounted for, money only moving as the rules allow,
// and every seat's view keeping hidden things hidden (view-privacy.js).
// Usage: node tests/engine-fuzz.js [games=2000] [seed=1]
const E = require("../engine.js");
const {checkViews} = require("./view-privacy.js");
const GAMES = +(process.argv[2]||2000);
let seed = +(process.argv[3]||1);
E.rng = () => { seed = (seed*1103515245+12345) % 2147483648; return seed/2147483648; };   // repeatable
const pick = a => a[Math.floor(E.rng()*a.length)];

function allCards(G){
  const c=[...G.deck, ...G.discard];
  G.players.forEach(p=>c.push(...p.hand, ...p.reserve[0], ...p.reserve[1]));
  if(G.pending && G.pending.set) c.push(...G.pending.set);
  return c;
}
function allStories(G){
  const s=[]; for(const k in G.stories) s.push(...G.stories[k]);
  G.players.forEach(p=>{ s.push(...p.spares); p.papers.forEach(pp=>{ for(const id in pp.slots){ const e=pp.slots[id]; if(e && !e.ref) s.push(e.story); } }); });
  if(G.pending && G.pending.stories) s.push(...G.pending.stories);
  return s;
}
const totalMoney = G => G.players.reduce((s,p)=>s+p.money,0);

function check(G, ctx){
  const cards=allCards(G), ids=new Set(cards.map(c=>c.id));
  if(cards.length!==54 || ids.size!==54) throw new Error(`${ctx}: ${cards.length} cards, ${ids.size} distinct`);
  const st=allStories(G).filter(s=>s.i>=0), sids=new Set(st.map(s=>s.id));
  const want=Object.values(E.STORY_COUNTS).reduce((a,b)=>a+b,0);
  if(st.length!==want || sids.size!==want) throw new Error(`${ctx}: ${st.length} stories, ${sids.size} distinct, want ${want}`);
  G.players.forEach(p=>{ if(p.money<0) throw new Error(`${ctx}: ${p.name} has ${p.money}`);
    if(p.hand.length>E.HAND_SIZE) throw new Error(`${ctx}: ${p.name} holds ${p.hand.length}`);
    if(p.hand.length+p.reserve[0].length+p.reserve[1].length>7) throw new Error(`${ctx}: ${p.name} over 7 cards`);
    p.reserve.forEach(r=>{ if(r.length>2) throw new Error(`${ctx}: reserve of ${r.length}`); });
    if(p.out && (p.hand.length || p.reserve[0].length || p.reserve[1].length)) throw new Error(`${ctx}: out player holds cards`);
  });
}

// Find a legal set of three for `seat`, with a SCOOP if needed
function findSet(G, seat){
  const p=G.players[seat];
  const own=[...p.hand, ...p.reserve[0], ...p.reserve[1]].filter(c=>c.type!=="SCOOP");
  const scoop=p.hand.find(c=>c.type==="SCOOP");
  const rival=G.players.flatMap((o,i)=>i===seat||o.out?[]:[...o.reserve[0],...o.reserve[1]]);
  for(const k of E.STORY_KINDS){
    const papers=p.papers.map((pp,i)=>i).filter(i=>E.canClaimOn(p.papers[i],k)); if(!papers.length) continue;
    const req=E.SLOT_DEFS[k].req, ids=[]; let captured=0;
    for(const ty of req){ const c=own.find(c=>c.type===ty && !ids.includes(c.id)); if(c){ ids.push(c.id); continue; }
      const r=scoop && rival.find(c=>c.type===ty && !ids.includes(c.id)); if(r){ ids.push(r.id); captured++; continue; } ids.length=0; break; }
    if(ids.length===3){ if(captured) ids.push(scoop.id); const pi=pick(papers); const sl=E.slotsFor(k,p.papers[pi]);
      return {ids, paper:pi, slot:E.rng()<.5?pick(sl):undefined}; }
  }
  return null;
}

function step(G){
  const pd=G.pending;
  if(pd){
    switch(pd.kind){
      case "linesDown": { const r=E.rng(); if(r<.15) return [pick(pd.seats), {type:"block"}]; if(r<.5) return [-1,{type:"ldTimeout"}]; return [pick(pd.seats.filter(s=>!pd.declined.includes(s))), {type:"noBlock"}]; }
      case "dial": return [pd.seat, {type:"dial"}];
      case "outcome": return [pd.seat, {type:"take", choice:pick(pd.choices)}];
      case "starOffer": return [pd.seat, {type:E.rng()<.5?"buyStar":"declineStar"}];
      case "bkBid": { const s=pick(pd.waiting); const items=E.placedItems(G,pd.seller).filter(it=>G.players[s].money>=it.story.value && E.freeSlotFor(G,s,it.story.kind));
        return E.rng()<.7 && items.length ? [s,{type:"bid", story:pick(items).story.id}] : [s,{type:"noBid"}]; }
      case "sellChoice": { const offers=E.offersFor(G,pd); return [pd.seller, {type:"sell", stories:offers.filter(()=>E.rng()<.7).map(o=>o.story.id)}]; }
    }
    throw new Error("unknown pending "+pd.kind);
  }
  const s=E.cur(G), p=G.players[s];
  if(p.out) return [s,{type:"endTurn"}];
  if(G.played){ if(E.canBuy(G,s) && E.rng()<.8) return [s,{type:"buy"}]; return [s,{type:"endTurn"}]; }
  if(E.canBuy(G,s) && E.rng()<.4) return [s,{type:"buy"}];
  const set=findSet(G,s);
  if(set && E.rng()<.85) return [s,Object.assign({type:"claim"},set)];
  if(!p.hand.length) return [s,{type:"pass"}];
  const r=E.rng();
  if(r<.4){ const space=pick([0,1]); const c=pick(p.hand); return [s,{type:"reserve", ids:[c.id], space}]; }
  return [s,{type:"exchange", id:pick(p.hand).id}];
}

const stats={games:0, moves:0, rejected:0, ends:{}, pend:{}, blocks:0, bankrupt:0, outs:0, stars:0, sold:0, maxTurn:0};
for(let g=0; g<GAMES; g++){
  const n=2+Math.floor(E.rng()*5), per=E.rng()<.3?2:1;
  const papers=[...Array(15).keys()].sort(()=>E.rng()-.5);
  const G=E.newGame([...Array(n)].map((_,i)=>({name:"E"+i, lang:i%2?"th":"en", papers:papers.slice(i*per,i*per+per)})), {linesDown:E.rng()<.8});
  check(G,"start"); checkViews(G,"start");
  let moves=0;
  while(!G.over && moves<4000){
    const before=JSON.stringify(G), mBefore=totalMoney(G);
    const [seat,a]=step(G);
    const r=E.apply(G,seat,a); moves++;
    if(!r.ok){ stats.rejected++; stats.why=stats.why||{}; const kk=a.type+":"+r.err; stats.why[kk]=(stats.why[kk]||0)+1; if(JSON.stringify(G)!==before) throw new Error(`rejected ${a.type} (${r.err}) changed the state`);
      // a rejected random move: try something always legal so the game moves on
      const s=E.cur(G); if(!G.pending){ const q=E.apply(G,s,G.played||G.players[s].out?{type:"endTurn"}:{type:"pass"}); if(!q.ok) throw new Error("stuck: "+q.err); }
      continue; }
    if(G.pending) stats.pend[G.pending.kind]=(stats.pend[G.pending.kind]||0)+1;
    if(a.type==="block") stats.blocks++;
    if(a.type==="buyStar") stats.stars++;
    if(a.type==="sell" && a.stories.length) stats.sold++;
    check(G, `game ${g} move ${moves} ${a.type}`); checkViews(G, `game ${g} move ${moves} ${a.type}`);
    const dm=totalMoney(G)-mBefore;
    // money only leaves through card purchases, and only arrives through the press bonus
    if(dm!==0 && !(dm===-E.CARD_PRICE && (a.type==="buy"||a.type==="sell")) && !(dm===E.PRESS_BONUS) && !(dm===E.PRESS_BONUS-E.CARD_PRICE))
      throw new Error(`game ${g} move ${moves} ${a.type}: money changed by ${dm}`);
  }
  if(!G.over) throw new Error(`game ${g} did not finish`);
  stats.games++; stats.moves+=moves; stats.maxTurn=Math.max(stats.maxTurn,G.turnNo);
  const rk=G.reason?G.reason.k:"none"; stats.ends[rk]=(stats.ends[rk]||0)+1;
  stats.outs+=G.players.filter(p=>p.out).length;
}
console.log(JSON.stringify(stats));
