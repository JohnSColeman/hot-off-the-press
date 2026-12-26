// Targeted rule tests for the engine. Usage: node tests/engine-unit.js
const E = require("../engine.js");
let fails=0, passes=0;
const ok = (cond, msg) => { if(cond) passes++; else { fails++; console.log("FAIL:", msg); } };
const W0 = JSON.parse(JSON.stringify(E.OUTCOMES));
const force = k => { for(const o in E.OUTCOMES) E.OUTCOMES[o].w = o===k?1:0; };
const unforce = () => { for(const o in W0) E.OUTCOMES[o].w=W0[o].w; };

let n=1000;
const card = type => ({id:"t"+(n++), type, num:type==="TEL"?888:undefined});
const story = (kind, value) => ({id:"s"+(n++), kind, i:0, value});
// A fresh 3-player game with known hands; seat order 0,1,2 and seat 0 to play.
function game(opts){
  const G=E.newGame([{name:"A",lang:"en",papers:[0]},{name:"B",lang:"th",papers:[1]},{name:"C",lang:"en",papers:[2]}], Object.assign({linesDown:false},opts));
  G.order=[0,1,2]; G.turnIdx=0; G.played=false;
  G.players.forEach(p=>{ G.discard.push(...p.hand); p.hand=[]; });
  return G;
}
const give = (G, seat, types) => { const cs=types.map(card); G.players[seat].hand.push(...cs); return cs; };
const A = (G, seat, a) => E.apply(G, seat, a);
// keep exactly 54 cards in play: the given cards are extra, so take the same number out of the deck
const trim = G => { const total=()=>[...G.deck,...G.discard,...G.players.flatMap(p=>[...p.hand,...p.reserve[0],...p.reserve[1]])].length; while(total()>54 && G.deck.length) G.deck.pop(); };

// --- one play per turn; claim an advert into the tapped space
{ const G=game(); const cs=give(G,0,["ART","SS","AA"]); trim(G);
  const r=A(G,0,{type:"claim", ids:cs.map(c=>c.id), paper:0, slot:"a2"});
  ok(r.ok && G.players[0].papers[0].slots.a2 && !G.players[0].papers[0].slots.a1, "advert goes in the tapped space a2");
  ok(r.fx.some(f=>f.k==="sound"&&f.s==="FANFARE") && r.fx.some(f=>f.k==="story"), "fanfare and story card shown");
  ok(G.players[0].hand.length===3, "free refill after an advert");
  ok(!A(G,0,{type:"exchange", id:G.players[0].hand[0].id}).ok, "only one play per turn");
  ok(!A(G,1,{type:"pass"}).ok, "not your turn");
  ok(A(G,0,{type:"endTurn"}).ok && E.cur(G)===1 && !G.played, "turn passes to the next seat"); }

// --- telephone: OK, story into the tapped space; LIBEL: nothing, no refill
{ force("OK"); const G=game(); const cs=give(G,0,["GR","PH","TEL"]); trim(G);
  ok(A(G,0,{type:"claim", ids:cs.map(c=>c.id), paper:0, slot:"g2"}).ok && G.pending.kind==="dial", "a story needs a call");
  ok(!A(G,0,{type:"exchange", id:"x"}).ok, "nothing else while waiting for the call");
  const d=A(G,0,{type:"dial"}); ok(d.ok && d.fx[0].outcome==="OK" && G.pending.kind==="outcome", "dial gives an answer");
  ok(A(G,0,{type:"take", choice:"own"}).ok && G.players[0].papers[0].slots.g2 && G.played, "story printed in g2");
  force("LIBEL"); const H=game(); const hs=give(H,0,["CR","PH","TEL"]); trim(H);
  A(H,0,{type:"claim", ids:hs.map(c=>c.id), paper:0}); A(H,0,{type:"dial"});
  ok(H.pending.choices.join()==="hangup", "LIBEL: only hang up");
  A(H,0,{type:"take", choice:"hangup"}); ok(H.players[0].hand.length===0 && H.played, "no story, no free cards"); unforce(); }

// --- EXTRA collects £200 from each rival; SYND £500 (or what they have)
{ force("SYND"); const G=game(); G.players[2].money=300; const cs=give(G,0,["SR","PH","TEL"]); trim(G);
  A(G,0,{type:"claim", ids:cs.map(c=>c.id), paper:0}); A(G,0,{type:"dial"}); A(G,0,{type:"take", choice:"own"});
  ok(G.players[0].money===2500+500+300 && G.players[2].money===0, "SYND collects up to £500 from each"); unforce(); }

// --- PRESS: go to press at your discretion, no bonus
{ force("PRESS"); const G=game(); const cs=give(G,0,["GR","PH","TEL"]); trim(G);
  A(G,0,{type:"claim", ids:cs.map(c=>c.id), paper:0}); A(G,0,{type:"dial"});
  ok(G.pending.choices.join()==="own,press", "PRESS offers take or go to press");
  A(G,0,{type:"take", choice:"press"}); ok(G.over && G.pressBy===null && G.players[0].money===2500, "press ends the game, no bonus"); unforce(); }

// --- Triple Star: first compulsory at top; second optional across the Star column, displacing Stars for sale
{ force("TRIPLE"); const G=game(); const pp=G.players[0].papers[0];
  let cs=give(G,0,["GR","PH","TEL"]); trim(G); A(G,0,{type:"claim", ids:cs.map(c=>c.id), paper:0}); A(G,0,{type:"dial"});
  ok(G.pending.choices.join()==="triple", "first Triple Star is compulsory");
  A(G,0,{type:"take", choice:"triple"}); ok(pp.slots.t && pp.slots.t.story.kind==="triple", "Triple Star at top centre");
  A(G,0,{type:"endTurn"}); A(G,1,{type:"pass"}); A(G,1,{type:"endTurn"}); A(G,2,{type:"pass"}); A(G,2,{type:"endTurn"});
  const s1=story("star",1400), s2=story("star",2000); pp.slots.s1={story:s1}; pp.slots.s2={story:s2};
  G.stories.star=G.stories.star.filter(s=>s.id!==s1.id);
  G.players[1].money=100;            // B cannot afford either
  G.players[2].money=5000;           // C can, with free star spaces
  G.discard.push(...G.players[0].hand); G.players[0].hand=[];
  cs=give(G,0,["CR","PH","TEL"]); trim(G); A(G,0,{type:"claim", ids:cs.map(c=>c.id), paper:0}); A(G,0,{type:"dial"});
  ok(G.pending.choices.join()==="own,triple", "second Triple Star is optional");
  A(G,0,{type:"take", choice:"triple"});
  ok(pp.slots.s1 && pp.slots.s1.triple && pp.slots.s2.ref==="s1", "second Triple Star across the Star column");
  ok(G.pending && G.pending.kind==="starOffer" && G.pending.seat===2, "displaced Star offered to C (B skipped: cannot afford)");
  A(G,2,{type:"buyStar"});
  ok(G.players[2].papers[0].slots.s1 && G.players[2].money===5000-1400 && G.players[0].money===2500+1400, "C buys the first Star at its value");
  ok(G.pending && G.pending.kind==="starOffer" && G.pending.seat===2, "second Star offered to C");
  A(G,2,{type:"declineStar"});
  ok(!G.pending && G.players[0].spares.length===1 && G.played && G.players[0].hand.length===3, "unsold Star kept as a spare; play finishes with a refill");
  // a third Triple Star with two printed counts as a favourable answer
  A(G,0,{type:"endTurn"}); A(G,1,{type:"pass"}); A(G,1,{type:"endTurn"}); A(G,2,{type:"pass"}); A(G,2,{type:"endTurn"});
  G.discard.push(...G.players[0].hand); G.players[0].hand=[]; cs=give(G,0,["GR","PH","TEL"]); trim(G);
  A(G,0,{type:"claim", ids:cs.map(c=>c.id), paper:0}); A(G,0,{type:"dial"});
  ok(G.pending.choices.join()==="own", "with two Triple Stars, TRIPLE is a plain yes"); unforce(); }

// --- full page: +£2,500 bonus and the game ends
{ force("OK"); const G=game(); const pp=G.players[0].papers[0];
  ["g1","g2","c1","c2","a1","t","s1","s2"].forEach(id=>pp.slots[id]={story:story(E.SLOT_KIND[id],100)});
  const cs=give(G,0,["ART","SS","AA"]); trim(G); A(G,0,{type:"claim", ids:cs.map(c=>c.id), paper:0});
  ok(G.over && G.pressBy===0 && G.reason.k==="reason.full" && G.players[0].money===5000, "full page: bonus and game over"); unforce(); }

// --- substitution keeps the higher value; tapping a full space compares with that one
{ const G=game(); const pp=G.players[0].papers[0];
  pp.slots.a1={story:story("advert",100)}; pp.slots.a2={story:story("advert",50)};
  const cs=give(G,0,["ART","SS","AA"]); trim(G); A(G,0,{type:"claim", ids:cs.map(c=>c.id), paper:0, slot:"a1"});
  ok(pp.slots.a1.story.value===1000 && pp.slots.a2.story.value===50, "tapped full space a1 is substituted"); }

// --- Lines Down: only rivals with a full hand; a block discards the set and the blocker's hand
{ const G=game({linesDown:true}); give(G,1,["PH","PH","PH"]); give(G,2,["PH"]); const cs=give(G,0,["GR","PH","TEL"]); trim(G);
  A(G,0,{type:"claim", ids:cs.map(c=>c.id), paper:0});
  ok(G.pending.kind==="linesDown" && G.pending.seats.join()==="1", "only B (full hand) may block");
  ok(!A(G,2,{type:"block"}).ok, "C cannot block");
  const r=A(G,1,{type:"block"}); ok(r.ok && !G.pending && G.players[1].hand.length===0 && G.played, "B blocks: hand thrown in, call lost");
  const H=game({linesDown:true}); give(H,1,["PH","PH","PH"]); give(H,2,["PH","PH","PH"]); const hs=give(H,0,["GR","PH","TEL"]); trim(H);
  A(H,0,{type:"claim", ids:hs.map(c=>c.id), paper:0});
  A(H,1,{type:"noBlock"}); ok(H.pending.kind==="linesDown", "still waiting for C");
  A(H,2,{type:"noBlock"}); ok(H.pending.kind==="dial", "both let it through: dial");
  const I=game({linesDown:true}); give(I,1,["PH","PH","PH"]); const is=give(I,0,["GR","PH","TEL"]); trim(I);
  A(I,0,{type:"claim", ids:is.map(c=>c.id), paper:0}); ok(!A(I,0,{type:"ldTimeout"}).ok && A(I,-1,{type:"ldTimeout"}).ok && I.pending.kind==="dial", "the table's timeout lets the call through"); }

// --- SCOOP: capture from a rival's reserve
{ const G=game(); const [gr,sc]=give(G,0,["GR","SCOOP"]); const [ph,tel]=[card("PH"),card("TEL")]; G.players[1].reserve[0].push(ph,tel); trim(G);
  ok(!A(G,0,{type:"claim", ids:[gr.id,ph.id,tel.id], paper:0}).ok, "rival cards need a SCOOP");
  const r=A(G,0,{type:"claim", ids:[gr.id,ph.id,tel.id,sc.id], paper:0});
  ok(r.ok && G.players[1].reserve[0].length===0 && G.discard.some(c=>c.id===sc.id), "SCOOP captures and is discarded"); }

// --- reserve rules and buying (optional, 7-card limit)
{ const G=game(); const cs=give(G,0,["GR","PH","ART"]); trim(G);
  ok(!A(G,0,{type:"reserve", ids:[cs[0].id,cs[2].id], space:0}).ok, "reserve space must build one story");
  ok(A(G,0,{type:"reserve", ids:[cs[0].id,cs[1].id], space:0}).ok && G.players[0].hand.length===1, "reserve two; no free refill");
  ok(A(G,0,{type:"buy"}).ok && G.players[0].money===2400 && G.players[0].hand.length===2, "buy a card for £100");
  A(G,0,{type:"buy"}); ok(!A(G,0,{type:"buy"}).ok, "cannot hold more than 3 in hand"); }

// --- bankruptcy: offers, preference by turn order, seller chooses
{ const G=game(); const pp=G.players[0].papers[0];
  const g=story("gen",300), c=story("crime",500); pp.slots.g1={story:g}; pp.slots.c1={story:c};
  G.players[0].money=0; give(G,0,["PH"]); trim(G);
  A(G,0,{type:"buy"});
  ok(G.pending.kind==="bkBid" && G.pending.waiting.join()==="1,2", "both rivals invited to bid");
  ok(!A(G,0,{type:"pass"}).ok, "nothing else during the bidding");
  A(G,2,{type:"bid", story:c.id});       // C bids first, but B plays sooner
  A(G,1,{type:"bid", story:c.id});
  ok(G.pending.kind==="sellChoice", "seller chooses once all have answered");
  const offers=E.offersFor(G,G.pending); ok(offers.length===1 && offers[0].buyer===1 && offers[0].others.join()==="2", "B has preference (turn order)");
  A(G,0,{type:"sell", stories:[c.id]});
  ok(G.players[1].papers[0].slots.c1 && G.players[0].money===400 && G.players[0].hand.length===2, "sold to B, card bought");
  const H=game(); H.players[0].papers[0].slots.g1={story:story("gen",300)}; H.players[0].money=0; trim(H);
  A(H,0,{type:"buy"}); A(H,1,{type:"noBid"}); A(H,2,{type:"noBid"});
  ok(H.players[0].out && H.played, "no offers and no cards: out of the game");
  ok(H.log[0].k==="out" && !H.log[0].p.why, "out with no offers: logged as such");
  const D=game(); D.players[0].papers[0].slots.g1={story:story("gen",300)}; D.players[0].money=0; trim(D);
  A(D,0,{type:"buy"}); A(D,1,{type:"bid", story:D.players[0].papers[0].slots.g1.story.id}); A(D,2,{type:"noBid"});
  A(D,0,{type:"sell", stories:[]});
  ok(D.players[0].out && D.log[0].k==="out" && D.log[0].p.why==="declined" && D.players[1].money===2500, "offer declined with no cards: out, logged as declined, buyer not charged"); }

// --- the end of a turn with an editor who cannot carry on; last editor standing
{ const G=game(); G.players[1].money=0; trim(G);
  A(G,0,{type:"pass"}); A(G,0,{type:"endTurn"});
  ok(G.players[1].out && E.cur(G)===2, "a stuck editor drops out at the start of their turn");
  G.players[0].money=0; A(G,2,{type:"pass"}); A(G,2,{type:"endTurn"});
  ok(G.over && G.reason.k==="reason.last", "one editor left: the game ends"); }

// --- house rule: when nobody can afford a card, every paper goes to press at the end of the turn
{ const G=game(); G.players.forEach(p=>p.money=50); G.players[0].money=100; give(G,0,["PH"]); trim(G);
  ok(A(G,0,{type:"buy"}).ok && G.players[0].money===0 && !G.over, "the last £100 is spent: the turn carries on");
  A(G,0,{type:"exchange", id:G.players[0].hand[0].id});
  ok(!G.over, "still not over before the turn ends");
  const before=G.players.map(p=>p.money);
  A(G,0,{type:"endTurn"});
  ok(G.over && G.reason.k==="reason.broke" && G.pressBy===null, "nobody can afford a card: the game ends");
  ok(G.players.every((p,i)=>p.money===before[i]), "no bonus for anyone");
  ok(!A(G,1,{type:"pass"}).ok, "no moves after the end"); }
{ const G=game(); G.players.forEach(p=>p.money=0); G.players[2].money=100; trim(G);
  A(G,0,{type:"pass"}); A(G,0,{type:"endTurn"});
  ok(!G.over, "one editor can still afford a card: the game goes on"); }

// --- a raided rival is told which reserve cards a SCOOP took (and only they are told)
{ const G=game(); const own=give(G,0,["ART","SCOOP"]); const r1=card("SS"), r2=card("AA");
  G.players[1].reserve[0].push(r1); G.players[2].reserve[1].push(r2); trim(G);
  const r=A(G,0,{type:"claim", ids:[own[0].id, own[1].id, r1.id, r2.id], paper:0});
  const sc=r.fx.filter(f=>f.k==="scooped");
  ok(r.ok && sc.length===2 && sc.some(f=>f.seat===1 && f.types.join()==="SS") && sc.some(f=>f.seat===2 && f.types.join()==="AA"), "each raided rival gets a notice");
  ok(E.fxFor(r.fx,1).filter(f=>f.k==="scooped").length===1 && !E.fxFor(r.fx,0).some(f=>f.k==="scooped"), "only the raided rival sees it"); }

// --- Lines Down: first tap wins, a second tap is too late
{ const G=game({linesDown:true}); const cs=give(G,0,["GR","PH","TEL"]); give(G,1,["PH","PH","PH"]); give(G,2,["CR","CR","CR"]); trim(G);
  A(G,0,{type:"claim", ids:cs.map(c=>c.id), paper:0});
  ok(G.pending && G.pending.kind==="linesDown" && G.pending.seats.length===2, "both rivals with full hands may cut the line");
  ok(A(G,2,{type:"block"}).ok && !G.pending && G.players[2].hand.length===0, "the first tap cuts the line");
  const late=A(G,1,{type:"block"});
  ok(!late.ok && late.err==="err.ldTooLate" && G.players[1].hand.length===3, "the second tap is too late and costs nothing"); }

console.log(`${passes} passed, ${fails} failed`);
process.exit(fails?1:0);
