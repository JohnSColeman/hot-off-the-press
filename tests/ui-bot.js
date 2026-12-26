// Plays a whole game through the screen (clicking buttons), with bots for every editor.
// Usage: node tests/ui-bot.js [players=4] [2 = two papers each]
const {chromium}=require('playwright');
const path=require('path');
const URL='file://'+path.resolve(__dirname,'../game.html')+'?local';
(async()=>{
 const b=await chromium.launch(); const p=await b.newPage({viewport:{width:1400,height:1000}});
 const errs=[]; p.on('pageerror',e=>errs.push(e.message)); p.on('console',m=>{if(m.type()==='error'||/Missing text/.test(m.text()))errs.push(m.text())});
 await p.goto(URL);
 const N=+(process.argv[2]||4);
 await p.click(`#count-row button:nth-child(${N-1})`);
 if(process.argv[3]==='2') await p.selectOption('#papers-per','2');
 await p.selectOption('#plang1','th'); if(N>3) await p.selectOption('#plang3','th');
 await p.click('#btn-start');
 await p.evaluate(()=>{ const st=window.setTimeout; window.setTimeout=(f,ms)=>st(f,Math.min(ms,30)); });
 const stats={claims:0,res:0,ex:0,scoop:0,lines:0,sales:0,bids:0};
 let shots=0;
 for(let step=0;step<4000;step++){
   const st=await p.evaluate(()=>({over:G.over, ho:!document.querySelector('#handover').classList.contains('hidden'), modal:!document.querySelector('#modal').classList.contains('hidden'), played:G.played}));
   if(st.over) break;
   // a value missing from a view must never reach the screen as text
   const bad=await p.evaluate(()=>{ const m=document.body.innerText.match(/.{0,40}\b(undefined|NaN)\b.{0,20}/); return m&&m[0]; });
   if(bad && !errs.includes('shown: '+bad)) errs.push('shown: '+bad);
   if(st.ho){ await p.waitForSelector('#btn-reveal:not([disabled])'); await p.click('#btn-reveal'); continue; }
   if(st.modal){
     const ids=await p.evaluate(()=>[...document.querySelectorAll('#modal-body button')].map(b=>b.id||b.dataset.i||b.dataset.r||b.textContent));
     if(await p.$('#btn-dial')){ await p.click('#btn-dial'); await p.waitForSelector('#phone-btns button:not(#btn-dial)'); continue; }
     if(await p.$('#ld-no')){ if(Math.random()<0.25){ stats.lines++; await p.click('#modal-body [data-r] >> nth=0'); } else await p.click('#ld-no'); continue; }
     if(await p.$('#sale-yes')){ if(Math.random()<0.5){stats.sales++; await p.click('#sale-yes');} else await p.click('#sale-no'); continue; }
     if(await p.$('#b-tri')){ await p.click((Math.random()<.7 || !(await p.$('#b-own')))?'#b-tri':'#b-own'); continue; }
     if(await p.$('#b-go')){ await p.click(Math.random()<0?'#b-go':'#b-own'); continue; }
     if(await p.$('#modal-body [data-i]')){ stats.bids++; await p.click('#modal-body [data-i] >> nth=0'); continue; }
     if(await p.$('#bk-drop:visible')){ await p.click('#bk-drop'); continue; }   // confirm dropping out
     if(await p.$('#bk-sell')){ const bx=await p.$$('#modal-body [data-o]'); let n=0; for(const x of bx) if(Math.random()<.7){ await x.check(); n++; }
       await p.click(n ? '#bk-sell' : '#bk-none'); continue; }
     const bt=await p.$('#modal-body .primary'); if(bt){ if(await p.$('#bk-ok')) stats.bk=(stats.bk||0)+1; await bt.click(); continue; }
     console.log('stuck modal',ids); break;
   }
   if(await p.$('#act-buy') && await p.evaluate(()=>cur().money>=100 || cur().hand.length===0 || Math.random()<0.3)){ stats.buy=(stats.buy||0)+1; await p.click('#act-buy'); continue; }
   if(st.played){ try{ await p.click('#act-end',{timeout:3000}); }catch(e){ console.log('STUCK', JSON.stringify(await p.evaluate(()=>({cur:cur().name,out:cur().out,played:G.played,over:G.over,players:G.players.map(x=>[x.name,x.money,x.out]),log:G.log.slice(0,6)})))); break; } continue; }
   // choose play
   const plan=await p.evaluate(()=>{
     const pl=cur(); const pool=[...pl.hand,...pl.reserve[0],...pl.reserve[1]];
     const kinds=['gen','crime','star','advert'];
     for(const k of kinds){ if(!pl.papers.some(pp=>E.canClaimOn(pp,k))) continue;
       const pick=[]; const used=new Set();
       for(const r of SLOT_DEFS[k].req){ const c=pool.find(c=>c.type===r&&!used.has(c.id)); if(c){pick.push(c);used.add(c.id);} }
       if(pick.length===3){ selected=new Set(pick.map(c=>c.id)); render(); return {t:'claim'}; }
       // scoop capture
       const sc=pl.hand.find(c=>c.type==='SCOOP');
       if(sc){ for(const o of G.players){ if(o===pl||o.out) continue; for(const s of [0,1]) for(const c of o.reserve[s]){
           const p2=[...pick]; const u2=new Set(used);
           if(SLOT_DEFS[k].req.includes(c.type)){ const need=[...SLOT_DEFS[k].req]; pick.forEach(x=>need.splice(need.indexOf(x.type),1)); if(need.length===1&&need[0]===c.type){ selected=new Set([...pick.map(c=>c.id),c.id,sc.id]); render(); return {t:'scoop'}; } }
       }}}
     }
     // reserve if a hand card fits a reserve space
     if(Math.random()<0.5){ for(const c of pl.hand){ for(const s of [0,1]) if(E.reserveOk(pl.reserve[s],[c]) && pl.money>300){ selected=new Set([c.id]); render(); return {t:'res',s}; } } }
     // exchange a card at random (now and then a SCOOP): always the same one can swap back and forth for ever
     if(pl.hand.length){ const ns=pl.hand.filter(c=>c.type!=='SCOOP'), from=ns.length&&Math.random()<0.8?ns:pl.hand, c=from[Math.floor(Math.random()*from.length)]; selected=new Set([c.id]); render(); return {t:'ex'}; }
     return {t:'pass'};
   });
   if(plan.t==='claim'||plan.t==='scoop'){ stats[plan.t==='scoop'?'scoop':'claims']++; await p.click('#actions .act-claim'); }
   else if(plan.t==='res'){ stats.res++; await p.click(`#my-abeyance [data-res="${plan.s}"]`); }
   else if(plan.t==='ex'){ stats.ex++; await p.click('#act-exchange'); }
   else await p.click('#act-pass');
   if(shots<1 && stats.res>6 && stats.claims>4){ shots++;  }
 }
 const fin=await p.evaluate(()=>({over:G.over,turn:G.turnNo,players:G.players.map(x=>({n:x.name,m:x.money,out:x.out,filled:x.papers.map(pp=>SLOT_IDS.filter(i=>pp.slots[i]).length),cards:x.hand.length+x.reserve[0].length+x.reserve[1].length})),deck:G.deck.length,disc:G.discard.length,pend:G.pending&&G.pending.set?G.pending.set.length:0,reason:G.reason&&G.reason.k}));
 const total=fin.players.reduce((s,x)=>s+x.cards,0)+fin.deck+fin.disc+fin.pend;
 console.log(JSON.stringify(fin),'\ncards in play',total,'stats',JSON.stringify(stats),'errs',errs);
 if(!fin.over) console.log('FAIL: the game did not end before the turn cap');
 if(!fin.over || total!==54 || errs.length) process.exitCode=1;
 await b.close();
})();
