// Privacy checks on per-seat views: called by engine-fuzz.js after every move, for every seat
// and for the shared screen (-1). A view must never hold another editor's hand, the order of the
// draw pile or story piles, or a rival's story values (until the end, or while their copy is
// "turned over" for a bankruptcy sale). Rule checks the screen makes on a view must agree with G.
const E = require("../engine.js");

function walkIds(x, out){
  if(Array.isArray(x)) x.forEach(y=>walkIds(y,out));
  else if(x && typeof x==="object"){ if(typeof x.id==="string") out.add(x.id); for(const k in x) walkIds(x[k],out); }
  return out;
}
function checkViews(G, ctx){
  const shown = G.pending && (G.pending.kind==="bkBid" || G.pending.kind==="sellChoice") ? G.pending.seller : null;
  for(let seat=-1; seat<G.players.length; seat++){
    const V=E.viewFor(G, seat), where=`${ctx} view ${seat}`;
    const fail = m => { throw new Error(`${where}: ${m}`); };
    const ids=walkIds(V, new Set());
    // secret cards: other hands, the draw pile, the discard pile below its top card
    const secret=[...G.deck, ...G.discard.slice(0,-1)];
    G.players.forEach((p,i)=>{ if(i!==seat) secret.push(...p.hand); });
    for(const c of secret) if(ids.has(c.id)) fail(`holds hidden card ${c.id}`);
    if(typeof V.deck!=="number" || typeof V.discard!=="number") fail("piles are not counts");
    for(const k in V.stories) if(typeof V.stories[k]!=="number") fail("story pile is not a count");
    // values
    V.players.forEach((p,i)=>{
      if(i===seat) return;
      if(p.hand.length) fail(`rival ${i} hand shown`);
      if(p.handN!==G.players[i].hand.length) fail("wrong hand count");
      const open = G.over || i===shown;
      p.papers.forEach(pp=>{ for(const id in pp.slots){ const e=pp.slots[id];
        if(e && e.story && !open && "value" in e.story) fail(`rival ${i} value shown in ${id}`); } });
      if(!open && p.spares.length) fail(`rival ${i} spares shown`);
    });
    V.log.forEach(l=>{ for(const k in l.p) if(k.startsWith("story") && l.p[k] && "value" in l.p[k]) fail("value in log"); });
    if(V.pending && V.pending.kind==="bkBid")
      for(const id in V.pending.bids) if(V.pending.bids[id].some(s=>s!==seat)) fail("sees another's bid");
    // the screen's rule checks agree on the view
    if(seat>=0){
      const p=G.players[seat];
      if(E.canMakeSet(V,seat)!==E.canMakeSet(G,seat)) fail("canMakeSet differs");
      if(E.canBuy(V,seat)!==E.canBuy(G,seat)) fail("canBuy differs");
      if(JSON.stringify(E.totals(V,seat))!==JSON.stringify(E.totals(G,seat))) fail("totals differ");
      const ids3=[...p.hand, ...p.reserve[0]].slice(0,3).map(c=>c.id);
      if(JSON.stringify(E.analyseClaim(V,seat,ids3))!==JSON.stringify(E.analyseClaim(G,seat,ids3))) fail("analyseClaim differs");
      if(G.pending && G.pending.kind==="sellChoice" && seat===G.pending.seller &&
         JSON.stringify(E.offersFor(V,V.pending))!==JSON.stringify(E.offersFor(G,G.pending))) fail("offers differ");
    }
    if(G.over && seat>=0) G.players.forEach((_,i)=>{ if(E.totals(V,i).total!==E.totals(G,i).total) fail("final totals differ"); });
  }
}
module.exports = {checkViews};
