// The bankrupt editor's sale dialog, on one device: "Sell the ticked stories" needs an offer ticked;
// a ticked offer is paid for; with no cards left, selling nothing asks before the editor drops out,
// and the message then says the offers were turned down (not that nobody would buy).
// Usage: node tests/ui-bankrupt.js
const {chromium}=require('playwright');
const path=require('path');
const URL='file://'+path.resolve(__dirname,'../game.html')+'?local';
let pass=0, fail=0;
const ok=(c, msg)=>{ if(c) pass++; else { fail++; console.log('FAIL', msg); } };

// A 3-editor game where the editor to play has £0 and no cards, one £300 story on the page,
// and has just tried to buy a card; each rival offers for the story. Leaves the sale dialog open.
async function setUp(b, errs){
  const p=await b.newPage({viewport:{width:1200,height:1000}});
  p.on('pageerror',e=>errs.push(e.message));
  await p.goto(URL); await p.click('#count-row button:nth-child(2)'); await p.click('#btn-start');
  await p.waitForSelector('#btn-reveal:not([disabled])'); await p.click('#btn-reveal');
  await p.evaluate(()=>{
    const s=E.cur(G), me=G.players[s];
    G.discard.push(...me.hand); me.hand=[]; me.money=0;
    const st=G.stories.gen.pop(); st.value=300; me.papers[0].slots.g1={story:st};
    G.played=false; render(); act(s, {type:'buy'});
  });
  for(let i=0;i<2;i++){ await p.waitForSelector('#modal-body [data-i], #bk-sell'); const bid=await p.$('#modal-body [data-i]'); if(!bid) break; await bid.click(); }
  await p.waitForSelector('#bk-sell');
  const seller=await p.evaluate(()=>G.pending.seller);
  return {p, seller};
}
const state=(p, s)=>p.evaluate(s=>({money:G.players[s].money, out:G.players[s].out, hand:G.players[s].hand.length,
  cash:G.players.map(x=>x.money), modal:document.querySelector('#modal').classList.contains('hidden')?'':document.querySelector('#modal-body').innerText}), s);

(async()=>{
  const b=await chromium.launch(), errs=[];

  // ---- the main button with nothing ticked, then a ticked sale
  { const {p, seller}=await setUp(b, errs);
    ok(await p.isDisabled('#bk-sell'), '"Sell the ticked stories" is greyed out with nothing ticked');
    await p.check('#modal-body [data-o]');
    ok(!(await p.isDisabled('#bk-sell')), 'it can be tapped once an offer is ticked');
    await p.uncheck('#modal-body [data-o]');
    ok(await p.isDisabled('#bk-sell'), 'greyed out again when the tick is removed');
    await p.check('#modal-body [data-o]');
    await p.click('#bk-sell');
    const s=await state(p, seller);
    ok(!s.out && s.money===200 && s.hand===1, 'a ticked sale: the seller gets £300, pays £100 for the card and stays in ('+JSON.stringify(s)+')');
    ok(s.cash.includes(2200), 'the buyer paid £300');
    await p.close(); }

  // ---- "Sell nothing" with no cards: asked first; Go back returns to the offers
  { const {p, seller}=await setUp(b, errs);
    await p.click('#bk-none');
    ok(await p.isVisible('#bk-drop'), 'selling nothing with no cards asks before dropping out');
    ok(/drop out/i.test(await p.innerText('#bk-confirm')), 'the warning says the editor drops out');
    let s=await state(p, seller);
    ok(!s.out && s.money===0, 'nothing has happened yet');
    await p.click('#bk-back');
    ok(await p.isVisible('#bk-sell') && !(await p.isVisible('#bk-drop')), 'Go back returns to the offers');
    ok(!(await p.isDisabled('#modal-body [data-o]')), 'the offers can be ticked again');
    // ---- then drop out after all
    await p.click('#bk-none'); await p.click('#bk-drop');
    s=await state(p, seller);
    ok(s.out, 'Drop out: the editor is out of the game');
    ok(s.cash.filter(m=>m===2500).length===2, 'nobody was charged');
    ok(/did not sell enough/.test(s.modal) && !/no other editor would buy/.test(s.modal), 'the message says the offers were turned down: '+s.modal.split('\n')[2]);
    await p.close(); }

  // ---- no offers at all: the message still says nobody would buy
  { const p=await b.newPage(); p.on('pageerror',e=>errs.push(e.message));
    await p.goto(URL); await p.click('#count-row button:nth-child(2)'); await p.click('#btn-start');
    await p.waitForSelector('#btn-reveal:not([disabled])'); await p.click('#btn-reveal');
    await p.evaluate(()=>{ const s=E.cur(G), me=G.players[s]; G.discard.push(...me.hand); me.hand=[]; me.money=0;
      const st=G.stories.gen.pop(); st.value=300; me.papers[0].slots.g1={story:st}; G.played=false; render(); act(s, {type:'buy'}); });
    for(let i=0;i<2;i++){ await p.waitForSelector('#bk-pass'); await p.click('#bk-pass'); }
    await p.waitForSelector('#bk-ok');
    ok(/no other editor would buy/.test(await p.innerText('#modal-body')), 'with no offers the message says nobody would buy');
    await p.close(); }

  ok(!errs.length, 'no page errors: '+errs.join(' | '));
  await b.close();
  console.log(`${pass} passed, ${fail} failed`);
  process.exitCode = fail ? 1 : 0;
})();
