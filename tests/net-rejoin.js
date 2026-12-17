// M5: a dropped phone pauses the game on every phone until it rejoins with a code from the host.
// Covers a guest whose connection drops, a guest whose page reloads, the host's page reloading
// (it resumes from its save and every guest rejoins), moves refused while paused, the Lines Down
// window shut while paused, and phones with different versions of the game refusing to pair.
// Usage: node tests/net-rejoin.js
const {chromium}=require('playwright');
const fs=require('fs'), path=require('path'), http=require('http');
const {lobby, synced, play}=require('./net-game.js');
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
let pass=0, fail=0;
const ok=(c, msg)=>{ if(c) pass++; else { fail++; console.log('FAIL', msg); } };
const fast=p=>p.evaluate(()=>{ const st=window.setTimeout; window.setTimeout=(f,ms)=>st(f, ms===6000?ms:Math.min(ms,30));
  window.__flashes=[]; const f=window.flash; window.flash=m=>{ window.__flashes.push(String(m)); f(m); }; });
const paused=p=>p.evaluate(()=>!document.querySelector('#pause').classList.contains('hidden'));
const waitPause=(p, on)=>p.waitForFunction(on=>document.querySelector('#pause').classList.contains('hidden')!==on, on, {timeout:15000}).then(()=>true, ()=>false);
const flashed=(p, re)=>p.waitForFunction(r=>(window.__flashes||[]).some(m=>new RegExp(r).test(m)), re.source, {timeout:6000}).then(()=>true, ()=>false);

// The host shows the rejoin code for a seat; the guest page reads it in `box` (#pause-rejoin or #join-box).
async function rejoin(host, guest, seat, box){
  await host.click(`#pause-btns [data-rj="${seat}"]`);
  await host.waitForSelector('#pause-rejoin #offer-text', {state:'attached'});
  const offer=await host.inputValue('#pause-rejoin #offer-text');
  await guest.waitForSelector(`${box} #offer-paste`, {state:'attached'});
  await guest.fill(`${box} #offer-paste`, offer); await guest.click(`${box} #btn-use-offer`);
  await guest.waitForSelector(`${box} #answer-text`, {state:'attached'});
  const answer=await guest.inputValue(`${box} #answer-text`);
  await host.fill('#pause-rejoin #reply-paste', answer); await host.click('#pause-rejoin #btn-use-reply');
  await guest.waitForFunction(s=>mySeat===s && net.link && net.rev>0, seat, {timeout:15000}).catch(()=>{});
}

// Serves the game, and a copy that claims another version (optionally without the guest's own check).
function server(){
  const root=path.resolve(__dirname,'..');
  const srv=http.createServer((req,res)=>{
    const u=new URL(req.url, 'http://x');
    let f=u.pathname==='/old.html'||u.pathname==='/old-nocheck.html' ? 'game.html' : u.pathname.slice(1);
    const file=path.join(root, f);
    if(!file.startsWith(root) || !fs.existsSync(file)){ res.writeHead(404); res.end(); return; }
    let body=fs.readFileSync(file);
    if(f==='game.html' && u.pathname!=='/game.html'){
      let s=body.toString().replace(/const APP_VERSION = "[^"]+"/, 'const APP_VERSION = "p2p-old"');
      if(u.pathname==='/old-nocheck.html') s=s.replace('if(ans.offer.v!==APP_VERSION)', 'if(false)');
      body=s;
    }
    const type={'.html':'text/html','.js':'text/javascript','.json':'application/json'}[path.extname(f)]||'application/octet-stream';
    res.writeHead(200, {'content-type':type+'; charset=utf-8'}); res.end(body);
  });
  return new Promise(r=>srv.listen(0, '127.0.0.1', ()=>r(srv)));
}

(async()=>{
  const b=await chromium.launch();
  const {pages, errs}=await lobby(b, 3);
  const [host, g1, g2]=pages;
  for(const p of pages) await fast(p);
  await play(pages, errs, 15);
  ok(await synced(pages, errs, 'before drops'), 'views in sync before any drop');

  // ---- 1. a guest's connection drops
  await g1.evaluate(()=>net.link.close());
  ok(await waitPause(host, true), 'host pauses when guest 1 drops');
  ok(await waitPause(g2, true), 'the other guest pauses too');
  ok(await waitPause(g1, true), 'the dropped guest shows the pause screen');
  ok(/Guest 1/.test(await g2.innerText('#pause-msg')), 'the other guest is told who is missing');
  ok(!!(await g1.$('#pause-rejoin #btn-scan-offer')), 'the dropped guest is offered the rejoin scanner');
  ok(!!(await host.$('#pause-btns [data-rj="1"]')), 'the host has a rejoin code button for seat 1');
  const r=await host.evaluate(()=>hostApply(E.cur(G), {type:'pass'}).err);
  ok(r==='net.err.paused', 'moves are refused while paused: '+r);
  await g2.evaluate(()=>{ window.__flashes=[]; net.seq++; net.link.send({t:'action', seq:net.seq, a:{type:'pass'}}); });
  ok(await flashed(g2, /paused/), 'a guest move while paused gets the paused message');
  ok(await host.evaluate(()=>net.ldFor===null), 'no Lines Down window runs while paused');
  await rejoin(host, g1, 1, '#pause-rejoin');
  ok(await waitPause(host, false), 'host resumes after guest 1 rejoins');
  ok(await waitPause(g1, false) && await waitPause(g2, false), 'every guest resumes');
  ok(await synced(pages, errs, 'after rejoin'), 'views in sync after the rejoin');
  await play(pages, errs, 10);

  // ---- 2. a guest's page reloads: it joins again with the rejoin code
  await g2.reload(); await g2.waitForFunction(()=>window.__booted);
  ok(await g2.isVisible('#guest-hint'), 'a reloaded guest sees the rejoin hint');
  ok(await waitPause(host, true), 'host pauses when guest 2 reloads');
  await fast(g2);
  await g2.click('#btn-join');
  await rejoin(host, g2, 2, '#join-box');
  ok(await waitPause(host, false), 'host resumes after guest 2 rejoins from a fresh page');
  ok(await g2.isVisible('#game'), 'the reloaded guest is back in the game');
  ok(await synced(pages, errs, 'after reload rejoin'), 'views in sync after the reload rejoin');
  await play(pages, errs, 10);

  // ---- 3. the host's page reloads: it resumes, every guest rejoins
  const before=await host.evaluate(()=>JSON.stringify(G));
  await host.reload(); await host.waitForFunction(()=>window.__booted);
  ok(await host.isVisible('#host-resume'), 'the host is offered to resume hosting');
  ok(await waitPause(g1, true) && await waitPause(g2, true), 'guests pause when the host goes');
  ok(!!(await g1.$('#pause-rejoin #btn-scan-offer')), 'a guest that lost the host gets the rejoin scanner');
  await fast(host);
  await host.click('#btn-host-resume');
  ok(await host.evaluate(()=>JSON.stringify(G))===before, 'the host resumes the exact game');
  ok(await waitPause(host, true), 'the resumed host waits for everyone');
  ok((await host.$$('#pause-btns [data-rj]')).length===2, 'rejoin codes for both guests');
  await rejoin(host, g1, 1, '#pause-rejoin');
  ok(await paused(host), 'still paused with one guest back');
  ok(/Hostess 2/.test(await g1.innerText('#pause-msg')), 'the rejoined guest waits for the other');
  await rejoin(host, g2, 2, '#pause-rejoin');
  ok(await waitPause(host, false) && await waitPause(g1, false) && await waitPause(g2, false), 'everyone resumes after the host restore');
  ok(await synced(pages, errs, 'after host restore'), 'views in sync after the host restore');
  const {steps}=await play(pages, errs, 3000);
  const fin=await host.evaluate(()=>({over:G.over, reason:G.reason&&G.reason.k}));
  ok(fin.over, `the game plays on to the end (${steps} more steps, ${fin.reason})`);
  if(!fin.over) console.log(JSON.stringify(await host.evaluate(()=>({turn:G.turnNo, deck:E.pileN?E.pileN(G):null, cur:E.cur(G),
    players:G.players.map(p=>({m:p.money, out:p.out, hand:p.hand.map(c=>c.type), res:p.reserve.map(r=>r.map(c=>c.type)), papers:p.papers.map(pp=>Object.values(pp.slots).filter(Boolean).length)})),
    log:G.log.slice(-12)}))));
  ok(await host.evaluate(()=>!!store.get(HOST_KEY)), 'the host keeps its save until it leaves');
  for(const p of pages) await p.context().close();

  // ---- 4. different versions refuse to pair (the guest's check, then the host's)
  const srv=await server(), base=`http://127.0.0.1:${srv.address().port}`;
  for(const old of ['old.html', 'old-nocheck.html']){
    const h=await (await b.newContext()).newPage(); await h.goto(base+'/game.html');
    const g=await (await b.newContext()).newPage(); await g.goto(base+'/'+old);
    for(const p of [h,g]) await fast(p);
    await h.fill('#my-name','Host'); await h.click('#btn-host');
    await g.fill('#my-name','Old'); await g.click('#btn-join');
    await h.click('#btn-add'); await h.waitForSelector('#offer-text', {state:'attached'});
    await g.fill('#offer-paste', await h.inputValue('#offer-text')); await g.click('#btn-use-offer');
    if(old==='old.html'){
      ok(await flashed(g, /different versions/), 'the guest refuses a host with another version');
    } else {
      await g.waitForSelector('#answer-text', {state:'attached'});
      await h.fill('#reply-paste', await g.inputValue('#answer-text')); await h.click('#btn-use-reply');
      ok(await flashed(g, /different versions/), 'the host refuses a guest with another version');
      await sleep(800);
      ok(await h.evaluate(()=>net.lobby.length===1), 'the refused guest is not in the lobby');
    }
    await h.context().close(); await g.context().close();
  }
  srv.close();

  await b.close();
  console.log(`${pass} passed, ${fail} failed`);
  console.log('page errors', errs.length?errs:'none');
  process.exitCode=(fail||errs.length)?1:0;
})();
