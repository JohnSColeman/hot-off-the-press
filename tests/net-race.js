// Own-phone decisions over real WebRTC (3 phones):
//  - Lines Down races: both rivals tap within milliseconds, exactly one cuts the line,
//    the other is told it was too late; every phone sees a countdown while the window is open
//  - nobody taps: the window closes after about 6 seconds and the call goes through
//  - the telephone call plays on every phone; only the caller gets the buttons
//  - a SCOOP tells the raided rival what was taken
// Usage: node tests/net-race.js [races=5]
const {chromium}=require('playwright');
const {lobby, synced}=require('./net-game.js');
const RACES=+(process.argv[2]||5);
let fails=0, passes=0;
const ok=(c,m)=>{ if(c) passes++; else { fails++; console.log('FAIL:', m); } };

// Give the editor whose turn it is a known hand (and rivals full hands), then send everyone the new views.
async function rig(host, callerTypes, extra){
  return host.evaluate(([types, extra])=>{
    const c=E.cur(G), take=ty=>{ for(const pile of [G.deck, G.discard]){ const i=pile.findIndex(x=>x.type===ty); if(i>=0) return pile.splice(i,1)[0]; } throw new Error('no '+ty); };
    G.pending=null; G.played=false; G.opts.linesDown=true;
    G.players.forEach((p,i)=>{ G.discard.push(...p.hand, ...p.reserve[0], ...p.reserve[1]); p.hand=[]; p.reserve=[[],[]]; });
    G.players[c].hand=types.map(take);
    G.players.forEach((p,i)=>{ if(i!==c) while(p.hand.length<3) p.hand.push(take(['PH','CR','GR','SR'][p.hand.length%4]) ); });
    if(extra && extra.rivalReserve){ const r=(c+1)%G.players.length; G.players[r].reserve[0]=[take(extra.rivalReserve)]; }
    net.rev++; hostSend([], null, null, null);
    return c;
  }, [callerTypes, extra||null]);
}
async function claimAll(page){
  await page.evaluate(()=>{ selected=new Set([...desk().hand, ...desk().reserve[0], ...desk().reserve[1]].map(c=>c.id)); render(); });
  await page.click('#actions .act-claim');
}
// pop-up messages are recorded (the test speeds up timers, so they vanish at once)
const shows=(page, re)=>page.waitForFunction(r=>window.__flashes.some(m=>new RegExp(r).test(m)), re.source, {timeout:4000}).then(()=>true, ()=>false);

(async()=>{
  const b=await chromium.launch();
  const {pages, errs}=await lobby(b, 3);
  const host=pages[0];
  for(const p of pages) await p.evaluate(()=>{ window.__flashes=[]; const f=window.flash; window.flash=m=>{ window.__flashes.push(String(m)); f(m); }; });
  const pageOf=seat=>pages[seat];   // seat i is the i-th phone to join (host = 0)

  // ---- races
  for(let r=0; r<RACES; r++){
    const c=await rig(host, ['GR','PH','TEL']);
    const rivals=[0,1,2].filter(s=>s!==c);
    await synced(pages, errs, 'race rig');
    await claimAll(pageOf(c));
    await Promise.all(rivals.map(s=>pageOf(s).waitForSelector('#modal-body [data-r]')));
    if(r===0){
      ok(/\d/.test(await pageOf(rivals[0]).textContent('#modal-body .ld-secs')), 'a rival sees the countdown');
      ok(/\d/.test(await pageOf(c).textContent('#net-status .ld-secs')), 'the caller sees the countdown in the status line');
    }
    // both tap at once: each phone arms its tap for the same moment (all the pages share one clock)
    const at=Date.now()+300;
    await Promise.all(rivals.map(s=>pageOf(s).evaluate(at=>new Promise(done=>{
      const go=()=>{ if(Date.now()<at-20) return setTimeout(go, 2); while(Date.now()<at){}   // spin the last moment: both land in the same millisecond
        const b=document.querySelector('#modal-body [data-r]'); if(b) b.click(); done(); };
      go(); }), at)));
    await synced(pages, errs, 'race');
    const res=await host.evaluate(rv=>({hands:rv.map(s=>G.players[s].hand.length), blocks:G.log.filter(l=>l.k==='block').length, pending:G.pending&&G.pending.kind}), rivals);
    ok(res.hands.filter(n=>n===0).length===1 && res.hands.filter(n=>n===3).length===1, `race ${r+1}: exactly one rival cut the line (hands ${res.hands})`);
    ok(!res.pending, `race ${r+1}: the call is over`);
    const loser=rivals[res.hands.indexOf(3)];
    ok(await shows(pageOf(loser), /Too late|ช้าไป/), `race ${r+1}: the slower rival is told it was too late`);
  }
  ok(await host.evaluate(n=>G.log.filter(l=>l.k==='block').length===n, RACES), 'one block logged per race');

  // ---- nobody taps: the window closes by itself and the call goes through
  { const c=await rig(host, ['CR','PH','TEL']);
    await synced(pages, errs, 'timeout rig');
    const t0=Date.now();
    await claimAll(pageOf(c));
    await host.waitForFunction(()=>G.pending && G.pending.kind==='dial', null, {timeout:10000});
    const ms=Date.now()-t0;
    ok(ms>5000 && ms<8000, `the window closed after ${ms} ms (6 s window)`);
    await pageOf(c).waitForSelector('#btn-dial');
    ok(true, 'the caller gets the telephone');
    await synced(pages, errs, 'dial');
    const others=[0,1,2].filter(s=>s!==c);
    for(const s of others) ok(await pageOf(s).evaluate(()=>document.querySelector('#modal').classList.contains('hidden')), 'rivals\' Lines Down dialogs are closed');

    // ---- the call on every phone
    await pageOf(c).click('#btn-dial');
    await pageOf(c).waitForSelector('#phone-btns [data-c]');
    const out=await host.evaluate(()=>G.pending.outcome);
    for(const s of others){
      const p=pageOf(s);
      await p.waitForSelector('#modal-body .watching #win', {timeout:5000}).catch(()=>{});
      await p.waitForFunction(()=>/\S/.test((document.querySelector('#win')||{}).textContent||''), null, {timeout:5000}).catch(()=>{});
      const w=await p.evaluate(()=>({watching:!!document.querySelector('#modal-body .watching'), buttons:document.querySelectorAll('#phone-btns [data-c]').length, note:(document.querySelector('.watch-note')||{}).textContent||'', hit:(document.querySelector('.legend .hit')||{dataset:{}}).dataset.k}));
      ok(w.watching && w.hit===out, `phone ${s} watches the call and sees the answer (${w.hit} = ${out})`);
      ok(w.buttons===0 && w.note.length>0, `phone ${s} has no buttons, just "waiting for the caller"`);
    }
    await pageOf(c).click('#phone-btns [data-c] >> nth=0');
    await synced(pages, errs, 'taken');
    for(const s of others) ok(await pageOf(s).waitForFunction(()=>document.querySelector('#modal').classList.contains('hidden') || !document.querySelector('#modal-body .watching'), null, {timeout:4000}).then(()=>true,()=>false), `phone ${s}'s telephone closes when the caller decides`);
  }

  // ---- SCOOP notice to the raided rival
  { const c=await rig(host, ['ART','SS','SCOOP'], {rivalReserve:'AA'});
    const victim=(c+1)%3;
    await synced(pages, errs, 'scoop rig');
    await pageOf(c).evaluate(()=>{ if(!$('#modal').classList.contains('hidden')) closeModal(true); });   // the last story card
    await pageOf(c).evaluate(()=>{ const ids=desk().hand.map(x=>x.id); const aa=V.players.flatMap(p=>p.reserve[0]).find(x=>x.type==='AA'); selected=new Set([...ids, aa.id]); render(); });
    await pageOf(c).click('#actions .act-claim');
    ok(await shows(pageOf(victim), /SCOOP!|สกู๊ป!/), 'the raided rival is told about the SCOOP');
    ok(!(await shows(pageOf(3-c-victim), /SCOOP!.*took your|สกู๊ป!.*ไปจากไพ่สำรองของคุณ/)), 'nobody else gets that notice');
  }
  console.log(`${passes} passed, ${fails} failed; page errors: ${errs.length?errs:'none'}`);
  await b.close();
  process.exitCode = fails||errs.length ? 1 : 0;
})();
