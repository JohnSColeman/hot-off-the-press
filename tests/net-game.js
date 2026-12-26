// Plays whole games on separate "phones": one browser context per editor, joined over real WebRTC
// through the lobby (the QR step replaced by passing the text codes), with bots clicking every screen.
// Checks after every change that each guest's screen holds exactly the view the host's engine gives
// that seat, that nothing reads "undefined"/"NaN", and that a dropped phone is noticed.
// Usage: node tests/net-game.js [players=3] [games=1]
const {chromium}=require('playwright');
const path=require('path');
const URL='file://'+path.resolve(__dirname,'../game.html');
let N=+(process.argv[2]||3); const GAMES=+(process.argv[3]||1);
const sleep=ms=>new Promise(r=>setTimeout(r,ms));

async function lobby(b, n){
  if(n) N=n;
  const pages=[], errs=[];
  for(let i=0;i<N;i++){
    const ctx=await b.newContext({viewport:{width:900,height:1000}}); const p=await ctx.newPage();
    p.on('pageerror',e=>errs.push(`p${i}: ${e.message}`));
    p.on('console',m=>{ if(m.type()==='error'||/Missing text/.test(m.text())) errs.push(`p${i}: ${m.text()}`); });
    await p.goto(URL); pages.push(p);
  }
  const host=pages[0];
  await host.fill('#my-name','Hostess');
  await host.click('#btn-host');
  for(let i=1;i<N;i++){
    const g=pages[i];
    if(i%2) await g.selectOption('#setup-lang','th');
    await g.fill('#my-name', i===2 ? 'Hostess' : 'Guest '+i);   // a clashing name gets a number
    await g.click('#btn-join');
    await host.click('#btn-add');
    await host.waitForSelector('#offer-text', {state:'attached'});
    const offer=await host.inputValue('#offer-text');
    await g.fill('#offer-paste', offer); await g.click('#btn-use-offer');
    await g.waitForSelector('#answer-text', {state:'attached'});
    const answer=await g.inputValue('#answer-text');
    await host.fill('#reply-paste', answer); await host.click('#btn-use-reply');
    await host.waitForFunction(n=>document.querySelectorAll('#lobby-list .lob-row').length===n, i+1);
    await g.waitForFunction(n=>document.querySelectorAll('#lobby-list .lob-row').length===n, i+1);
  }
  const names=await host.evaluate(()=>net.lobby.map(p=>p.name));
  await host.click('#btn-host-start');
  for(const p of pages) await p.waitForSelector('#game:not(.hidden)');
  // speed up animations, but leave the 6-second Lines Down window and the link heartbeat alone
  for(const p of pages) await p.evaluate(()=>{ const st=window.setTimeout; window.setTimeout=(f,ms)=>st(f, ms===6000?ms:Math.min(ms,30)); });
  return {pages, errs, names};
}

// Every guest's view must be exactly what the host's engine gives that seat. The host's revision and
// views are read together; if the game moves on while the guests catch up (the Lines Down timer can
// fire at any moment), the check starts again.
async function synced(pages, errs, label){
  const host=pages[0];
  let diff=-1;
  for(let attempt=0; attempt<20; attempt++){
    const snap=await host.evaluate(n=>({rev:net.rev, want:Array.from({length:n},(_,i)=>JSON.stringify(E.viewFor(G,i)))}), pages.length);
    let revs=[];
    for(let tries=0; tries<100; tries++){
      revs=await Promise.all(pages.slice(1).map(p=>p.evaluate(()=>net.rev)));
      if(revs.every(r=>r>=snap.rev)) break;
      await sleep(20);
    }
    if(revs.some(r=>r>snap.rev)) continue;   // the game moved on: look again
    const got=await Promise.all(pages.slice(1).map(p=>p.evaluate(()=>JSON.stringify(lastView))));
    diff=got.findIndex((v,i)=>v!==snap.want[i+1]);
    if(diff<0) return true;
    if(await host.evaluate(()=>net.rev)===snap.rev) break;   // the host has not moved: a real difference
  }
  errs.push(`${label}: guest ${diff+1} view differs from the host's`);
  return false;
}

async function play(pages, errs, max=3000){
  const stats={claims:0,scoop:0,res:0,ex:0,pass:0,buy:0,lines:0,letThrough:0,bids:0,sales:0,stars:0,dials:0};
  let steps=0;
  for(; steps<max; steps++){
    if(!(await synced(pages, errs, `step ${steps}`))) break;
    const st=await Promise.all(pages.map(p=>p.evaluate(()=>({over:V.over, modal:!document.querySelector('#modal').classList.contains('hidden') && !document.querySelector('#modal-body .watching'), mine:E.cur(V)===mySeat, played:V.played, pending:!!V.pending}))));
    if(st[0].over) break;
    if(steps%25===0) for(const [i,p] of pages.entries()){
      const bad=await p.evaluate(()=>{ const m=document.body.innerText.match(/.{0,40}\b(undefined|NaN)\b.{0,20}/); return m&&m[0]; });
      if(bad) errs.push(`p${i} shows: ${bad}`);
    }
    // a phone with a dialog open answers it first
    let i=st.findIndex(s=>s.modal);
    if(i>=0){
      const p=pages[i];
      if(await p.$('#btn-dial')){ stats.dials++; await p.click('#btn-dial'); await p.waitForSelector('#phone-btns button:not(#btn-dial)', {timeout:8000}).catch(()=>{}); continue; }
      if(await p.$('#ld-no')){ if(Math.random()<0.3){ stats.lines++; await p.click('#modal-body [data-r] >> nth=0'); } else { stats.letThrough++; await p.click('#ld-no'); } continue; }
      if(await p.$('#sale-yes')){ if(Math.random()<0.5){ stats.stars++; await p.click('#sale-yes'); } else await p.click('#sale-no'); continue; }
      if(await p.$('#b-tri')){ await p.click((Math.random()<.7 || !(await p.$('#b-own')))?'#b-tri':'#b-own'); continue; }
      if(await p.$('#b-go')){ await p.click('#b-own'); continue; }
      if(await p.$('#modal-body [data-i]')){ stats.bids++; await p.click('#modal-body [data-i] >> nth=0'); continue; }
      if(await p.$('#bk-drop:visible')){ await p.click('#bk-drop'); continue; }   // confirm dropping out
     if(await p.$('#bk-sell')){ stats.sales++; const bx=await p.$$('#modal-body [data-o]'); let n=0; for(const x of bx) if(Math.random()<.7){ await x.check(); n++; }
       await p.click(n ? '#bk-sell' : '#bk-none'); continue; }
      const bt=await p.$('#modal-body .primary'); if(bt){ await bt.click(); continue; }
      errs.push('stuck dialog on p'+i); break;
    }
    if(st.some(s=>s.pending)){ await sleep(30); continue; }   // e.g. the Lines Down window running on the host
    i=st.findIndex(s=>s.mine);
    if(i<0){ errs.push('nobody to play'); break; }
    const p=pages[i];
    if(await p.$('#act-buy') && await p.evaluate(()=>desk().money>=100 || desk().hand.length===0 || Math.random()<0.3)){ stats.buy++; await p.click('#act-buy'); continue; }
    if(st[i].played){ await p.click('#act-end', {timeout:3000}).catch(()=>errs.push('no End turn on p'+i)); continue; }
    const plan=await p.evaluate(()=>{
      const pl=desk(), pool=[...pl.hand,...pl.reserve[0],...pl.reserve[1]];
      for(const k of ['gen','crime','star','advert']){ if(!pl.papers.some(pp=>E.canClaimOn(pp,k))) continue;
        const pick=[], used=new Set();
        for(const r of SLOT_DEFS[k].req){ const c=pool.find(c=>c.type===r&&!used.has(c.id)); if(c){ pick.push(c); used.add(c.id); } }
        if(pick.length===3){ selected=new Set(pick.map(c=>c.id)); render(); return 'claim'; }
        const sc=pl.hand.find(c=>c.type==='SCOOP');
        if(sc) for(const o of V.players){ if(o===pl||o.out) continue; for(const s of [0,1]) for(const c of o.reserve[s]){
          const need=[...SLOT_DEFS[k].req]; pick.forEach(x=>need.splice(need.indexOf(x.type),1));
          if(need.length===1&&need[0]===c.type){ selected=new Set([...pick.map(c=>c.id),c.id,sc.id]); render(); return 'scoop'; } } }
      }
      if(Math.random()<0.5) for(const c of pl.hand) for(const s of [0,1]) if(E.reserveOk(pl.reserve[s],[c]) && pl.money>300){ selected=new Set([c.id]); render(); return 'res'+s; }
      // exchange a card at random (now and then a SCOOP): always the same one can swap back and forth for ever
      if(pl.hand.length){ const ns=pl.hand.filter(c=>c.type!=='SCOOP'), from=ns.length&&Math.random()<0.8?ns:pl.hand, c=from[Math.floor(Math.random()*from.length)]; selected=new Set([c.id]); render(); return 'ex'; }
      return 'pass';
    });
    if(plan==='claim'||plan==='scoop'){ stats[plan==='scoop'?'scoop':'claims']++; await p.click('#actions .act-claim'); }
    else if(plan.startsWith('res')){ stats.res++; await p.click(`#my-abeyance [data-res="${plan[3]}"]`); }
    else if(plan==='ex'){ stats.ex++; await p.click('#act-exchange'); }
    else { stats.pass++; await p.click('#act-pass'); }
  }
  return {stats, steps};
}

module.exports={lobby, synced, play};
if(require.main===module) (async()=>{
  const b=await chromium.launch();
  let failed=false;
  for(let g=0; g<GAMES; g++){
    const {pages, errs, names}=await lobby(b);
    const {stats, steps}=await play(pages, errs);
    const fin=await pages[0].evaluate(()=>({over:G.over, turn:G.turnNo, reason:G.reason&&G.reason.k, players:G.players.map(p=>({n:p.name,lang:p.lang,m:p.money,out:p.out}))}));
    // results on every phone, in its own language
    const finals=await Promise.all(pages.map(p=>p.evaluate(()=>!!document.querySelector('#modal-body table.score') && document.documentElement.lang)));
    if(fin.over && finals.some(f=>!f)) errs.push('a phone is not showing the results: '+JSON.stringify(finals));
    // a phone that drops off is noticed by the host
    await pages[N-1].context().close();
    await pages[0].waitForFunction(()=>net.lobby.some((p,i)=>i && p.link && p.link.closed), null, {timeout:15000}).catch(()=>errs.push('host did not notice the dropped phone'));
    console.log(`game ${g+1}: ${N} phones, names ${JSON.stringify(names)}, ${steps} steps, ${fin.over?'ended: '+fin.reason:'NOT OVER (turn '+fin.turn+')'}, results langs ${JSON.stringify(finals)}`);
    console.log('  stats', JSON.stringify(stats));
    console.log('  errors', errs.length?errs:'none');
    if(!fin.over) errs.push('the game did not end before the step cap');
    if(errs.length) failed=true;
    for(const p of pages.slice(0,-1)) await p.context().close();
  }
  await b.close();
  process.exitCode=failed?1:0;
})();
