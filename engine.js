/* =====================================================================
   HOT OFF THE PRESS!  — rules engine
   Everything about the rules and nothing about the screen, so the same
   engine can drive one shared device or a host phone serving others.

   - The game state G is plain JSON (players are referred to by index, "seat").
   - Every move goes through apply(G, seat, action) -> {ok, fx} or {ok:false, err, p}.
   - Wherever the game waits for someone, G.pending says who and for what.
   - Random draws use E.rng (Math.random by default; tests may replace it).
   Works in the browser (window.HotEngine) and in Node (require).
   ===================================================================== */
(function(root){
"use strict";
const E = {};

// ---------------------------------------------------------------- RULES DATA (Waddington's rules)
E.START_MONEY=2500; E.HAND_SIZE=3; E.CARD_PRICE=100; E.PRESS_BONUS=2500;
E.EXTRA_FEE=200; E.SYND_FEE=500;
// 54 cards: 51 staff & telephone cards + 3 special SCOOP cards
E.DECK_MAKEUP = {TEL:8, PH:13, GR:6, CR:6, SR:5, ART:5, SS:4, AA:4, SCOOP:3};
E.TEL_NUMBERS = [888,229,634,581,402,395,231,146];   // as on the Waddington telephone dial
E.SLOT_DEFS = {
  gen:    {req:["GR","PH","TEL"], base:400},
  crime:  {req:["CR","PH","TEL"], base:500},
  star:   {req:["SR","PH","TEL"], base:1000},
  advert: {req:["ART","SS","AA"], base:300},
  triple: {req:[],                base:2500}
};
E.SLOT_IDS=["g1","t","g2","c1","s1","c2","a1","s2","a2"];
E.SLOT_KIND={g1:"gen",g2:"gen",c1:"crime",c2:"crime",a1:"advert",a2:"advert",s1:"star",s2:"star",t:"triple"};
E.STORY_KINDS=["gen","crime","star","advert"];          // what a set of three cards can make
// The Editor's answers (w = chance in percent; they add up to 100). "No story" is 25% in all,
// shared in proportion between its three answers; the other five share the remaining 75 in
// proportion to their earlier weights, rounded to whole numbers by largest remainder.
E.OUTCOMES = {
  TRIPLE:{w:12, good:true}, EXTRA:{w:12, good:true}, PRESS:{w:10, good:true}, SYND:{w:8, good:true},
  OK:{w:33, good:true}, SCRAP:{w:9}, LIBEL:{w:8}, SEE:{w:8}
};
// Printed values of each story card, and how many cards each story pile holds
E.VALUES = {
  gen:   [100,200,300,400,500,200,300,100,400,300,500,200,300,400],
  crime: [300,400,500,600,400,300,500,600,400,500,300,600],
  star:  [1400,1600,2000,1400,1800,1600,2000,1400,1600,1800],
  triple:[5000],
  advert:[1000]
};
E.STORY_COUNTS = {gen:14, crime:12, star:10, triple:6, advert:12};

// ---------------------------------------------------------------- HELPERS
E.rng = Math.random;
const shuffle = a => { for(let i=a.length-1;i>0;i--){ const j=Math.floor(E.rng()*(i+1)); [a[i],a[j]]=[a[j],a[i]]; } return a; };
const weighted = obj => { const keys=Object.keys(obj); const tot=keys.reduce((s,k)=>s+obj[k].w,0); let r=E.rng()*tot; for(const k of keys){ r-=obj[k].w; if(r<0) return k; } return keys[0]; };
E.weighted = weighted;
const fail = (err, p) => ({ok:false, err, p:p||{}});
const OK = fx => ({ok:true, fx:fx||[]});

function addLog(G, k, p){ G.log.unshift({k, p:p||{}}); if(G.log.length>250) G.log.pop(); }
E.addLog = addLog;
const cur = G => G.order[G.turnIdx];                   // seat whose turn it is
E.cur = cur;
const P = (G, seat) => G.players[seat];
function rivalsInOrder(G, seat){                        // active rivals, starting with the one who plays next
  const at=G.order.indexOf(seat), out=[];
  for(let k=1;k<G.order.length;k++){ const s=G.order[(at+k)%G.order.length]; if(!G.players[s].out) out.push(s); }
  return out;
}
E.rivalsInOrder = rivalsInOrder;
function newPending(G, obj){ G.pid=(G.pid||0)+1; G.pending=Object.assign({id:G.pid}, obj); return G.pending; }

// ---------------------------------------------------------------- BUILD
function buildDeck(G){
  const d=[]; let tn=0;
  for(const type in E.DECK_MAKEUP) for(let i=0;i<E.DECK_MAKEUP[type];i++){
    const c={type}; if(type==="TEL") c.num=E.TEL_NUMBERS[(tn++)%E.TEL_NUMBERS.length]; d.push(c);
  }
  // ids are given after shuffling, so a card's id says nothing about what it is
  return shuffle(d).map(c=>Object.assign({id:"c"+(G.uid++)}, c));
}
function buildStories(){
  const decks={};
  for(const k in E.STORY_COUNTS){
    // values are dealt to the headlines at random, so a headline (which rivals see) never gives away its value
    const n=E.STORY_COUNTS[k], vals=shuffle(Array.from({length:n},(_,i)=>E.VALUES[k][i%E.VALUES[k].length]));
    const a=[]; for(let i=0;i<n;i++) a.push({id:k+i, kind:k, i, value:vals[i]}); decks[k]=shuffle(a);
  }
  return decks;
}
function emptySlots(){ const s={}; E.SLOT_IDS.forEach(id=>s[id]=null); return s; }

// players: [{name, lang, papers:[newspaper index, ...]}], opts: {linesDown}
E.newGame = function(players, opts){
  const G={
    v:1, uid:1, pid:0,
    players: players.map(p=>({name:p.name, lang:p.lang, money:E.START_MONEY, hand:[], reserve:[[],[]], spares:[], out:false,
      papers:p.papers.map(np=>({np, slots:emptySlots()}))})),
    order:[], turnIdx:0, turnNo:1, opts:Object.assign({linesDown:true}, opts||{}),
    deck:null, discard:[], stories:buildStories(),
    played:false, pending:null, log:[], over:false, pressBy:null, reason:null
  };
  G.deck=buildDeck(G);
  G.order = shuffle(G.players.map((_,i)=>i));   // seats round the table
  // Waddington rule 2: everyone telephones; the first to get a Triple Star deals
  // (ties dial again). Play starts with the editor on the dealer's left.
  let callers=[...G.order], dealer=null, calls=0;
  while(dealer===null && calls<500){
    const hits=callers.filter(()=>{ calls++; return weighted(E.OUTCOMES)==="TRIPLE"; });
    if(hits.length===1) dealer=hits[0]; else if(hits.length>1) callers=hits;
  }
  if(dealer===null) dealer=G.order[0];
  const ds=G.order.indexOf(dealer);
  G.order=[...G.order.slice(ds+1), ...G.order.slice(0, ds+1)];   // dealer's left first, dealer last
  for(let r=0;r<E.HAND_SIZE;r++) for(const s of G.order) G.players[s].hand.push(drawCard(G));
  addLog(G,"dealer",{name:G.players[dealer].name});
  addLog(G,"order",{order:G.order.map(i=>G.players[i].name)});
  return G;
};
function drawCard(G){
  if(!G.deck.length){
    if(!G.discard.length) return null;
    G.deck=shuffle(G.discard); G.discard=[];
    addLog(G,"reshuffle");
  }
  return G.deck.pop();
}
function drawStory(G, kind){
  return G.stories[kind].pop() || {id:kind+"x"+(G.uid++), kind, i:-1, value:Math.round(E.SLOT_DEFS[kind].base/2)};
}
function returnStory(G, s){ G.stories[s.kind].unshift(s); }   // to the bottom of its pile

// ---------------------------------------------------------------- CARD LOOKUP & RULE CHECKS
function findCard(G, id){
  for(let s=0;s<G.players.length;s++){ const p=G.players[s];
    let c=p.hand.find(c=>c.id===id); if(c) return {card:c, loc:"hand", owner:s};
    for(let r=0;r<2;r++){ c=p.reserve[r].find(c=>c.id===id); if(c) return {card:c, loc:"res", owner:s, space:r}; }
  }
  return null;
}
E.findCard = findCard;
function removeCard(G, info){
  const o=G.players[info.owner];
  if(info.loc==="hand") o.hand=o.hand.filter(c=>c.id!==info.card.id);
  else o.reserve[info.space]=o.reserve[info.space].filter(c=>c.id!==info.card.id);
}
function isSubset(types, req){ const need={}; req.forEach(r=>need[r]=(need[r]||0)+1); for(const ty of types){ if(!need[ty]) return false; need[ty]--; } return true; }
function matchKind(types){
  if(types.length!==3) return null;
  for(const k of E.STORY_KINDS) if(isSubset(types, E.SLOT_DEFS[k].req)) return k;
  return null;
}
E.matchKind = matchKind;
// Analyse a selection of card ids for a claim by `seat`: {kind, scoop, captured, set} or {error, p}
E.analyseClaim = function(G, seat, ids){
  const sel=(ids||[]).map(id=>findCard(G,id)).filter(Boolean); if(!sel.length) return {error:""};
  const scoops=sel.filter(s=>s.card.type==="SCOOP");
  const others=sel.filter(s=>s.card.type!=="SCOOP");
  const captured=others.filter(s=>s.owner!==seat);
  if(scoops.some(s=>s.owner!==seat || s.loc!=="hand")) return {error:"err.needScoop"};
  if(captured.some(s=>s.loc!=="res" || G.players[s.owner].out)) return {error:"err.needScoop"};
  if(scoops.length>1) return {error:"err.oneScoop"};
  if(captured.length && !scoops.length) return {error:"err.needScoop"};
  if(scoops.length && !captured.length) return {error:"err.scoopNotStory"};
  const kind=matchKind(others.map(s=>s.card.type));
  if(!kind) return {error: others.length===3 ? "err.noMatch" : "err.needThree", p:{n:others.length}};
  return {kind, scoop:scoops[0]||null, captured, set:others};
};
function slotsFor(kind, pp){
  if(kind==="star"){ const c=pp.slots.s1; if(c && c.triple) return []; return ["s1","s2"]; }
  return {gen:["g1","g2"], crime:["c1","c2"], advert:["a1","a2"]}[kind]||[];
}
E.slotsFor = slotsFor;
const canClaimOn = (pp, kind) => slotsFor(kind,pp).length>0;
E.canClaimOn = canClaimOn;
// May a story of `kind` be tapped into space `id`? (empty, or every space of that kind is full: substitution)
E.validSpace = (pp, kind, id) => slotsFor(kind,pp).includes(id) && (!pp.slots[id] || slotsFor(kind,pp).every(x=>pp.slots[x]));
// Can `seat` complete a story or advert right now, on a paper with room for it?
// (1) from their own hand + own reserve, or (2) holding a SCOOP, by adding rivals' reserve cards.
E.canMakeSet = function(G, seat){
  const p=P(G,seat);
  const has=(cards,ty)=>cards.some(c=>c.type===ty);
  const own=[...p.hand, ...p.reserve[0], ...p.reserve[1]];
  const rival=G.players.filter((o,i)=>i!==seat && !o.out).flatMap(o=>[...o.reserve[0], ...o.reserve[1]]);
  const scoop=has(p.hand,"SCOOP");
  return E.STORY_KINDS.some(k=>{
    if(!p.papers.some(pp=>canClaimOn(pp,k))) return false;
    const req=E.SLOT_DEFS[k].req;
    if(req.every(ty=>has(own,ty))) return true;
    return scoop && req.every(ty=>has(own,ty)||has(rival,ty));
  });
};
function pageFull(pp){
  const s=pp.slots;
  return ["g1","g2","c1","c2","a1","a2","t"].every(id=>s[id]) && s.s1 && s.s2;
}
E.pageFull = pageFull;
function reserveOk(space, newCards){
  const types=[...space, ...newCards].map(c=>c.type);
  if(types.length>2 || types.includes("SCOOP")) return false;
  return E.STORY_KINDS.some(k=>isSubset(types, E.SLOT_DEFS[k].req));
}
E.reserveOk = reserveOk;
// A pile is an array in G and a count in a seat's view
const pileN = x => typeof x==="number" ? x : x.length;
E.pileN = pileN;
E.canBuy = (G, seat) => P(G,seat).hand.length<E.HAND_SIZE && (pileN(G.deck)+pileN(G.discard))>0;
function placedItems(G, seat){
  const items=[];
  P(G,seat).papers.forEach((pp,pi)=>{ for(const id in pp.slots){ const e=pp.slots[id]; if(e && !e.ref) items.push({pi,id,story:e.story}); } });
  return items;
}
E.placedItems = placedItems;
// An editor with no cards, no money for a card and nothing left to sell cannot carry on.
const stuck = (G, seat) => { const p=P(G,seat); return !p.out && p.hand.length===0 && p.money<E.CARD_PRICE && placedItems(G,seat).length===0; };
function freeSlotFor(G, buyer, kind){
  const papers=P(G,buyer).papers;
  for(let pi=0;pi<papers.length;pi++){ const pp=papers[pi];
    if(kind==="triple"){ if(!pp.slots.t) return {pi,id:"t"}; if(!pp.slots.s1 && !pp.slots.s2) return {pi,id:"col"}; continue; }
    for(const id of slotsFor(kind,pp)) if(!pp.slots[id]) return {pi,id};
  }
  return null;
}
E.freeSlotFor = freeSlotFor;
function putIn(pp, id, story){
  if(id==="col"){ pp.slots.s1={story, triple:true}; pp.slots.s2={ref:"s1"}; }
  else pp.slots[id]={story};
}
function clearSlot(pp, id){ const e=pp.slots[id]; if(e && e.triple && id==="s1"){ pp.slots.s1=null; pp.slots.s2=null; } else pp.slots[id]=null; }
E.totals = function(G, seat){
  const p=P(G,seat);
  const stories=placedItems(G,seat).reduce((s,it)=>s+it.story.value,0);
  const spares=p.spares.reduce((s,st)=>s+Math.floor(st.value/2),0);
  return {stories, spares, total:p.money+stories+spares};
};

// ---------------------------------------------------------------- MONEY
function collectFromAll(G, seat, amt, why){
  const p=P(G,seat); let tot=0;
  G.players.forEach((o,i)=>{ if(i!==seat && !o.out){ const a=Math.min(o.money,amt); o.money-=a; p.money+=a; tot+=a; } });
  addLog(G,"collect",{name:p.name, amt:tot, why});
}
function refillFree(G, seat){
  const p=P(G,seat), need=Math.max(0, E.HAND_SIZE-p.hand.length);
  for(let i=0;i<need;i++){ const c=drawCard(G); if(c) p.hand.push(c); }
}
function eliminate(G, seat, why){
  const p=P(G,seat);
  p.out=true;
  placedItems(G,seat).forEach(it=>{ clearSlot(p.papers[it.pi],it.id); returnStory(G,it.story); });
  p.spares.forEach(s=>returnStory(G,s)); p.spares=[];
  G.discard.push(...p.hand, ...p.reserve[0], ...p.reserve[1]); p.hand=[]; p.reserve=[[],[]];
  addLog(G,"out",why ? {name:p.name, why} : {name:p.name});
}

// ---------------------------------------------------------------- TURN FLOW
// A play has been made this turn. A full page sends the paper to press straight away.
function markPlayed(G){
  G.played=true;
  if(G.over) return;
  const s=cur(G), p=P(G,s);
  if(!p.out){ const full=p.papers.find(pageFull); if(full) goToPress(G, s, {k:"reason.full", p:{name:p.name, paper:full.np}}); }
}
function goToPress(G, seat, reason){
  if(G.over) return;
  G.over=true; G.pending=null; G.pressBy=seat; G.reason=reason;
  // Only the editor who fills a page ("Gone to press") earns the bonus.
  if(seat!=null && reason && reason.k==="reason.full"){ const p=P(G,seat); p.money+=E.PRESS_BONUS; addLog(G,"press",{name:p.name, amt:E.PRESS_BONUS}); }
  else G.pressBy=null;
}
function endTurn(G){
  const active=G.players.filter(p=>!p.out);
  if(active.length<2){ goToPress(G, active.length?G.players.indexOf(active[0]):null, {k:"reason.last"}); return; }
  // House rule: once no editor can afford a card, nobody can buy their way to a new set and nobody
  // can pay for a story, so the game could never end: every paper goes to press (no bonus).
  if(active.every(p=>p.money<E.CARD_PRICE)){ goToPress(G, null, {k:"reason.broke"}); return; }
  do {
    do { G.turnIdx=(G.turnIdx+1)%G.order.length; } while(P(G,cur(G)).out);
    if(stuck(G,cur(G))) eliminate(G,cur(G));
    const left=G.players.filter(p=>!p.out);
    if(left.length<2){ goToPress(G, left.length?G.players.indexOf(left[0]):null, {k:"reason.last"}); return; }
  } while(P(G,cur(G)).out);
  G.turnNo++;
  G.played=false;
}

// ---------------------------------------------------------------- PLACING STORIES
// `want` is the gold space the editor tapped, if any: the story goes there (or, when that
// space is already filled, is weighed against the story in that space for substitution).
function placeStory(G, seat, paperIdx, story, want){
  const p=P(G,seat), pp=p.papers[paperIdx];
  let ids=slotsFor(story.kind, pp);
  if(want && ids.includes(want) && (!pp.slots[want] || ids.every(id=>pp.slots[id]))) ids=[want];
  const free=ids.find(id=>!pp.slots[id]);
  if(free){ pp.slots[free]={story}; addLog(G, story.kind==="advert"?"advert":"print",{name:p.name, story, paper:pp.np}); return; }
  const low=ids.reduce((m,id)=>pp.slots[id].story.value<pp.slots[m].story.value?id:m, ids[0]);
  if(pp.slots[low].story.value < story.value){
    const old=pp.slots[low].story; pp.slots[low]={story}; returnStory(G,old);
    addLog(G,"subst",{name:p.name, story, amt:story.value, story2:old, amt2:old.value});
  } else { returnStory(G,story); addLog(G,"substLow",{name:p.name}); }
}
// Returns the Star stories displaced by a second Triple Star (to be offered for sale), if any.
function placeTriple(G, seat, paperIdx, story){
  const p=P(G,seat), pp=p.papers[paperIdx], s=pp.slots;
  if(!s.t){ s.t={story}; addLog(G,"tPrint",{name:p.name, story, paper:pp.np}); return []; }
  if(!s.s1 && !s.s2){ putIn(pp,"col",story); addLog(G,"tCol",{name:p.name, paper:pp.np}); return []; }
  if(s.s1 && s.s1.triple){
    const cands=[["t",s.t.story],["s1",s.s1.story]]; cands.sort((a,b)=>a[1].value-b[1].value);
    if(cands[0][1].value<story.value){ const id=cands[0][0]; returnStory(G,cands[0][1]); if(id==="t") s.t={story}; else putIn(pp,"col",story); addLog(G,"tSubst",{name:p.name}); }
    else { returnStory(G,story); addLog(G,"tLow",{name:p.name}); }
    return [];
  }
  const removed=[s.s1,s.s2].filter(Boolean).map(e=>e.story); s.s1=null; s.s2=null; putIn(pp,"col",story);
  addLog(G,"tClear",{name:p.name, paper:pp.np});
  return removed;
}
// After a story or advert goes on the page: free refill, the play is made, show the story.
function finishTake(G, seat, story, note){
  refillFree(G, seat);
  markPlayed(G);
  return G.over ? [] : [{k:"story", seat, story, note}];
}

// ---------------------------------------------------------------- DISPLACED STAR STORIES
// Offered round the table for one round only, in turn order; unsold ones are kept at half value.
function nextStarBuyer(G, pd){
  const st=pd.stories[0];
  while(pd.ask.length){ const r=pd.ask[0]; if(P(G,r).money>=st.value && freeSlotFor(G,r,"star")) return r; pd.ask.shift(); }
  return null;
}
function advanceStarOffer(G){
  const pd=G.pending, fx=[];
  for(;;){
    if(!pd.stories.length){ G.pending=null; return fx.concat(finishTake(G, pd.seller, pd.story, pd.note)); }
    if(pd.ask==null) pd.ask=rivalsInOrder(G, pd.seller);
    const r=nextStarBuyer(G, pd);
    if(r!=null){ pd.seat=r; G.pid++; pd.id=G.pid; return fx; }
    const st=pd.stories.shift(); P(G,pd.seller).spares.push(st); addLog(G,"kept",{story:st, name:P(G,pd.seller).name}); pd.ask=null;
  }
}

// ---------------------------------------------------------------- BANKRUPTCY (Waddington rule 7)
// The bankrupt editor's copy is turned over and any editor may offer for ONE of the stories at its
// printed value. If two editors offer for the same story, the one whose turn would come soonest after
// the present player has preference. The bankrupt editor then chooses which offers to accept.
const canTake = (G, buyer, story) => P(G,buyer).money>=story.value && !!freeSlotFor(G, buyer, story.kind);
function startBankruptcy(G, seat, cost){
  const items=placedItems(G,seat);
  const bidders=rivalsInOrder(G,seat).filter(r=>items.some(it=>canTake(G,r,it.story)));
  if(!bidders.length) return noSale(G, seat, true);
  newPending(G, {kind:"bkBid", seller:seat, cost, waiting:bidders, bidders:[...bidders], bids:{}});
  return [];
}
// Nothing (more) sold: the card cannot be bought. With no cards left to play,
// the editor has no means of carrying on and drops out.
function noSale(G, seat, noOffers){
  G.pending=null;
  const p=P(G,seat);
  if(!p.hand.length){ eliminate(G, seat, noOffers?undefined:"declined"); markPlayed(G); return []; }
  addLog(G, noOffers?"bkNoOffers":"bkKept",{name:p.name});
  return [{k:"flash", seat, key:noOffers?"bk.noOffersFlash":"bk.keptFlash"}];
}
function payCard(G, seat){
  const p=P(G,seat); p.money-=E.CARD_PRICE;
  const c=drawCard(G);
  if(c){ p.hand.push(c); addLog(G,"buy",{name:p.name, n:1, amt:E.CARD_PRICE}); } else p.money+=E.CARD_PRICE;
}
// The offers for the seller to choose from: each story with a bid goes to the bidder who plays soonest.
E.offersFor = function(G, pd){
  const items=placedItems(G, pd.seller), order=pd.bidders;
  return items.filter(it=>pd.bids[it.story.id]).map(it=>{
    const who=[...pd.bids[it.story.id]].sort((a,b)=>order.indexOf(a)-order.indexOf(b));
    return {story:it.story, buyer:who[0], others:who.slice(1)};
  });
};

// ---------------------------------------------------------------- TELEPHONE
function startCall(G, seat, call){
  // Blocking: any rival with a full hand may throw it in to stop the call ("Lines Down").
  if(G.opts.linesDown){
    const rivals=rivalsInOrder(G,seat).filter(r=>P(G,r).hand.length>=E.HAND_SIZE);
    if(rivals.length){ newPending(G, Object.assign({kind:"linesDown", seat, seats:rivals, declined:[]}, call)); return; }
  }
  newPending(G, Object.assign({kind:"dial"}, call, {seat}));
}
// What the caller may do with the Editor's answer
function outcomeChoices(G, pd){
  const out=pd.outcome;
  if(out==="TRIPLE"){
    // Waddington rule 9: the first Triple Star is compulsory (top centre); a second is optional,
    // across the Star spaces; with both already printed it counts as a favourable answer.
    const sl=P(G,pd.seat).papers[pd.paper].slots;
    if(!sl.t) return ["triple"];
    if(!(sl.s1 && sl.s1.triple)) return ["own","triple"];
    return ["own"];
  }
  if(out==="PRESS") return ["own","press"];
  return E.OUTCOMES[out].good ? ["own"] : ["hangup"];
}

// ---------------------------------------------------------------- ACTIONS
// seat: the player making the move; -1 is the table itself (timers, the shared screen's "nobody blocks").
E.apply = function(G, seat, a){
  if(!a || !a.type) return fail("err.bad");
  if(a.type==="setLang"){ if(!G.players[seat] || !a.lang) return fail("err.bad"); G.players[seat].lang=a.lang; return OK(); }
  if(G.over) return fail("err.over");
  const pd=G.pending;
  // first tap wins: a block (or a let-through) arriving once the line has closed is simply too late
  if((a.type==="block" || a.type==="noBlock") && (!pd || pd.kind!=="linesDown")) return fail("err.ldTooLate");
  if(pd) return answerPending(G, seat, a, pd);

  const me=cur(G), p=P(G,me);
  if(seat!==me) return fail("err.notYourTurn");
  switch(a.type){
    case "claim": {
      if(G.played) return fail("err.alreadyPlayed");
      const an=E.analyseClaim(G, me, a.ids);
      if(an.error!==undefined) return fail(an.error||"err.selectFirst", an.p);
      const pp=p.papers[a.paper];
      if(!pp) return fail("err.bad");
      if(!canClaimOn(pp, an.kind)) return fail("err.noSpace");
      const want = a.slot && E.validSpace(pp, an.kind, a.slot) ? a.slot : undefined;
      const set=an.set.map(s=>s.card);
      an.set.forEach(s=>removeCard(G,s));
      const told=[];   // each rival whose reserve was raided is told which cards went
      if(an.scoop){ removeCard(G,an.scoop); G.discard.push(an.scoop.card);
        addLog(G,"scoop",{name:p.name, n:an.captured.length, list:[...new Set(an.captured.map(c=>P(G,c.owner).name))]});
        for(const o of new Set(an.captured.map(c=>c.owner)))
          told.push({k:"scooped", seat:o, by:me, types:an.captured.filter(c=>c.owner===o).map(c=>c.card.type)}); }
      G.played=true;
      if(an.kind==="advert"){
        G.discard.push(...set);
        const story=drawStory(G,"advert");
        placeStory(G, me, a.paper, story, want);
        const fx=told.concat([{k:"sound", s:"FANFARE"}]);   // fanfare as the advert goes on the page
        return OK(fx.concat(finishTake(G, me, story, {key:"note.advert", p:{paper:pp.np}})));
      }
      const tel=set.find(c=>c.type==="TEL").num;
      startCall(G, me, {paper:a.paper, slot:want||null, storyKind:an.kind, tel, set});
      return OK(told);
    }
    case "reserve": {
      if(G.played) return fail("err.alreadyPlayed");
      const sel=(a.ids||[]).map(id=>findCard(G,id)).filter(Boolean);
      if(!sel.length || sel.length>2 || sel.some(s=>s.loc!=="hand"||s.owner!==me) || (a.space!==0 && a.space!==1)) return fail("err.reserveSel");
      const cards=sel.map(s=>s.card);
      if(!reserveOk(p.reserve[a.space], cards)) return fail("err.reserveRule");
      cards.forEach(c=>{ p.hand=p.hand.filter(h=>h.id!==c.id); p.reserve[a.space].push(c); });
      addLog(G,"reserve",{name:p.name, n:cards.length});
      markPlayed(G);   // replacements are bought at will (Buy button)
      return OK();
    }
    case "exchange": {
      if(G.played) return fail("err.alreadyPlayed");
      const s=findCard(G,a.id);
      if(!s || s.loc!=="hand" || s.owner!==me) return fail("err.exchangeSel");
      p.hand=p.hand.filter(c=>c.id!==s.card.id); G.discard.push(s.card);
      const c=drawCard(G); if(c) p.hand.push(c);
      addLog(G,"exchange",{name:p.name});
      markPlayed(G);
      return OK();
    }
    case "pass": {
      if(G.played) return fail("err.alreadyPlayed");
      addLog(G,"pass",{name:p.name}); markPlayed(G); return OK();
    }
    case "buy": {
      if(p.out || !E.canBuy(G,me)) return fail("err.cannotBuy");
      if(p.money>=E.CARD_PRICE){ payCard(G,me); return OK(); }
      return OK(startBankruptcy(G, me, E.CARD_PRICE));
    }
    case "endTurn": {
      if(!G.played && !p.out) return fail("err.playFirst");
      endTurn(G); return OK([{k:"turn"}]);
    }
  }
  return fail("err.bad");
};

function answerPending(G, seat, a, pd){
  switch(pd.kind){
    case "linesDown": {
      const caller=pd.seat;
      if(a.type==="block"){
        if(!pd.seats.includes(seat) || pd.declined.includes(seat)) return fail("err.notYours");
        const r=P(G,seat);
        if(r.hand.length<E.HAND_SIZE) return fail("err.notYours");
        addLog(G,"block",{blocker:r.name, caller:P(G,caller).name});
        G.discard.push(...pd.set, ...r.hand); r.hand=[];
        G.pending=null; markPlayed(G);   // both make up their hands by buying, at will
        return OK([{k:"blocked", seat, caller}]);
      }
      if(a.type==="noBlock"){            // one rival lets the call through
        if(!pd.seats.includes(seat)) return fail("err.notYours");
        if(!pd.declined.includes(seat)) pd.declined.push(seat);
        if(pd.declined.length<pd.seats.length) return OK();
      } else if(a.type==="ldTimeout"){   // the table: nobody blocked in time
        if(seat!==-1) return fail("err.notYours");
      } else return fail("err.waiting");
      newPending(G, {kind:"dial", seat:caller, paper:pd.paper, slot:pd.slot, storyKind:pd.storyKind, tel:pd.tel, set:pd.set});
      return OK();
    }
    case "dial": {
      if(a.type!=="dial" || seat!==pd.seat) return fail("err.waiting");
      const out=weighted(E.OUTCOMES);
      G.discard.push(...pd.set);
      const o={kind:"outcome", seat:pd.seat, paper:pd.paper, slot:pd.slot, storyKind:pd.storyKind, tel:pd.tel, outcome:out};
      o.choices=outcomeChoices(G,o);
      newPending(G, o);
      return OK([{k:"dialled", seat:pd.seat, tel:pd.tel, outcome:out}]);
    }
    case "outcome": {
      if(a.type!=="take" || seat!==pd.seat || !pd.choices.includes(a.choice)) return fail("err.waiting");
      const p=P(G,seat), out=pd.outcome, note={key:"out."+out};
      G.pending=null;
      if(a.choice==="hangup"){ addLog(G,"call",{name:p.name, outcome:out}); markPlayed(G); return OK(); }
      if(a.choice==="press"){ goToPress(G, seat, {k:"reason.press", p:{name:p.name}}); return OK(); }
      const kind = a.choice==="triple" ? "triple" : pd.storyKind;
      const story=drawStory(G, kind);
      if(kind==="triple"){
        const removed=placeTriple(G, seat, pd.paper, story);
        if(removed.length){
          newPending(G, {kind:"starOffer", seller:seat, seat:null, stories:removed, ask:null, story, note});
          return OK(advanceStarOffer(G));
        }
      } else {
        placeStory(G, seat, pd.paper, story, pd.slot);
        if(out==="EXTRA") collectFromAll(G, seat, E.EXTRA_FEE, "extra");
        if(out==="SYND") collectFromAll(G, seat, E.SYND_FEE, "synd");
      }
      return OK(finishTake(G, seat, story, note));
    }
    case "starOffer": {
      if(seat!==pd.seat) return fail("err.waiting");
      const st=pd.stories[0], seller=P(G,pd.seller);
      if(a.type==="buyStar"){
        const spot=freeSlotFor(G,seat,"star");
        if(!spot || P(G,seat).money<st.value) return fail("err.cannotBuy");
        P(G,seat).money-=st.value; seller.money+=st.value; putIn(P(G,seat).papers[spot.pi], spot.id, st);
        addLog(G,"soldStar",{buyer:P(G,seat).name, story:st, seller:seller.name, amt:st.value});
        pd.stories.shift(); pd.ask=null;
      } else if(a.type==="declineStar") pd.ask.shift();
      else return fail("err.waiting");
      return OK(advanceStarOffer(G));
    }
    case "bkBid": {
      if(!pd.waiting.includes(seat)) return fail("err.waiting");
      if(a.type==="bid"){
        const it=placedItems(G,pd.seller).find(i=>i.story.id===a.story);
        if(!it || !canTake(G,seat,it.story)) return fail("err.cannotBuy");
        (pd.bids[a.story]=pd.bids[a.story]||[]).push(seat);
      } else if(a.type!=="noBid") return fail("err.waiting");
      pd.waiting=pd.waiting.filter(s=>s!==seat);
      if(pd.waiting.length) return OK();
      const offers=E.offersFor(G,pd);
      if(!offers.length) return OK(noSale(G, pd.seller, true));
      newPending(G, {kind:"sellChoice", seat:pd.seller, seller:pd.seller, cost:pd.cost, bidders:pd.bidders, bids:pd.bids});
      return OK();
    }
    case "sellChoice": {
      if(a.type!=="sell" || seat!==pd.seller) return fail("err.waiting");
      const offers=E.offersFor(G,pd), p=P(G,seat);
      const chosen=offers.filter(o=>(a.stories||[]).includes(o.story.id));
      if(!chosen.length) return OK(noSale(G, seat, false));
      chosen.forEach(o=>{
        const it=placedItems(G,seat).find(i=>i.story.id===o.story.id);
        const spot=freeSlotFor(G, o.buyer, o.story.kind);
        if(!it || !spot || P(G,o.buyer).money<o.story.value) return;   // no longer possible: skip
        P(G,o.buyer).money-=o.story.value; p.money+=o.story.value;
        clearSlot(p.papers[it.pi], it.id); putIn(P(G,o.buyer).papers[spot.pi], spot.id, o.story);
        addLog(G,"sold",{buyer:P(G,o.buyer).name, story:o.story, seller:p.name, amt:o.story.value});
      });
      G.pending=null;
      if(p.money>=pd.cost){ payCard(G,seat); return OK(); }
      if(placedItems(G,seat).length) return OK(startBankruptcy(G, seat, pd.cost));   // still short: invite offers again
      return OK(noSale(G, seat, true));
    }
  }
  return fail("err.waiting");
}

// ---------------------------------------------------------------- PER-SEAT VIEWS
// What one seat may see. Same shape as G, so the screen and the rule checks it uses
// (analyseClaim, canMakeSet, canBuy, validSpace, offersFor, totals) work on a view.
//   own:    hand, reserve, papers with values, spares, cash
//   rivals: name, cash, hand COUNT (handN), reserve (public), papers without values
//   table:  pile counts, discard top, story-pile counts, log, turn, the pending decision
// Rival values open up at the end of the game, and a bankrupt editor's copy is
// "turned over" (Waddington rule 7) while offers are made for it.
// seat -1 is the shared screen with nobody's hand showing.
const copy = x => x==null ? x : JSON.parse(JSON.stringify(x));
const noValue = s => { if(!s) return s; const c=Object.assign({}, s); delete c.value; return c; };
function slotView(e, open){
  if(!e) return null;
  if(e.ref) return {ref:e.ref};
  const o={story: open ? copy(e.story) : noValue(e.story)}; if(e.triple) o.triple=true; return o;
}
function pendingView(G, seat){
  const pd=G.pending; if(!pd) return null;
  const v=copy(pd);
  if(pd.kind==="bkBid"){   // offers are made blind: a bidder sees only their own
    v.bids={}; for(const id in pd.bids) if(pd.bids[id].includes(seat)) v.bids[id]=[seat];
  }
  return v;
}
E.viewFor = function(G, seat){
  const pd=G.pending;
  const shown = pd && (pd.kind==="bkBid" || pd.kind==="sellChoice") ? pd.seller : null;
  const logP = p => { const o={}; for(const k in p) o[k] = k.startsWith("story") ? noValue(p[k]) : copy(p[k]); return o; };
  return {
    view:true, v:G.v, seat,
    players: G.players.map((p,i)=>{
      const mine=i===seat, open=mine || G.over || i===shown;
      return {name:p.name, lang:p.lang, money:p.money, out:p.out,
        handN:p.hand.length, hand: mine ? copy(p.hand) : [],
        reserve: copy(p.reserve),
        papers: p.papers.map(pp=>{ const slots={}; for(const id in pp.slots) slots[id]=slotView(pp.slots[id], open); return {np:pp.np, slots}; }),
        sparesN:p.spares.length, spares: open ? copy(p.spares) : []};
    }),
    order:[...G.order], turnIdx:G.turnIdx, turnNo:G.turnNo, opts:copy(G.opts),
    deck:G.deck.length, discard:G.discard.length, discardTop:copy(G.discard[G.discard.length-1]||null),
    stories: Object.fromEntries(Object.keys(G.stories).map(k=>[k, G.stories[k].length])),
    played:G.played, over:G.over, pressBy:G.pressBy, reason:copy(G.reason),
    pending: pendingView(G, seat),
    log: G.log.map(l=>({k:l.k, p:logP(l.p)}))
  };
};
// Which of a move's effects reach a seat: a story card (with its value) and a
// private message go only to the editor concerned; the others see the story without its value.
E.fxFor = function(fx, seat){
  return (fx||[]).filter(f=>(f.k!=="flash" && f.k!=="scooped") || f.seat===seat).map(f=>
    f.k==="story" && f.seat!==seat ? Object.assign({}, f, {story:noValue(f.story)}) : f);
};

if(typeof module!=="undefined" && module.exports) module.exports=E; else root.HotEngine=E;
})(typeof window!=="undefined" ? window : this);
