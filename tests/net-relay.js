// The optional relay login: typed on the host's phone, kept there, and carried to each guest inside
// the host's pairing code, so the guest's connection can use the relay too. Without a login, codes
// carry none and the phones use only Google's STUN server. (The relay itself cannot be reached from
// the test machine, so the phones connect directly here.)
// Usage: node tests/net-relay.js
const {chromium}=require('playwright');
const path=require('path');
const URL='file://'+path.resolve(__dirname,'../game.html');
let pass=0, fail=0;
const ok=(c, msg)=>{ if(c){ pass++; console.log('ok  ', msg); } else { fail++; console.log('FAIL', msg); } };
const turnOf=cfg=>cfg.iceServers.find(s=>[].concat(s.urls).some(u=>/^turns?:/.test(u)));

(async()=>{
  const b=await chromium.launch(), errs=[];
  const ctxH=await b.newContext(), ctxG=await b.newContext();
  const h=await ctxH.newPage(), g=await ctxG.newPage();
  for(const [n,p] of [['host',h],['guest',g]]) p.on('pageerror',e=>errs.push(n+': '+e.message));
  await h.goto(URL); await g.goto(URL);
  await h.fill('#my-name','Host'); await h.click('#btn-host');
  ok(await h.isVisible('#relay-box'), 'the host sees the relay section');
  ok(/off/.test(await h.innerText('#relay-state')), 'the relay starts off');

  // ---- no login: no relay anywhere
  await h.click('#btn-add'); await h.waitForSelector('#offer-text',{state:'attached'});
  let offer=await h.evaluate(async t=>HotNet.decode(t), await h.inputValue('#offer-text'));
  ok(!offer.r, 'without a login the code carries no relay');
  ok(!turnOf(await h.evaluate(()=>net.pairing.pc.getConfiguration())), 'without a login the host uses no relay');
  await h.click('#btn-pair-cancel');

  // ---- with a login
  await h.click('#relay-box summary');
  await h.fill('#relay-user','test-user'); await h.fill('#relay-pass','test-pass');
  await h.dispatchEvent('#relay-pass','change');
  ok(/on/.test(await h.innerText('#relay-state')), 'the relay shows as on once both are filled in');
  ok(await h.evaluate(()=>JSON.stringify(getRelay()))==='{"u":"test-user","c":"test-pass"}', 'the login is saved on the host');
  await g.fill('#my-name','Guest'); await g.click('#btn-join');
  await h.click('#btn-add'); await h.waitForSelector('#offer-text',{state:'attached'});
  const code=await h.inputValue('#offer-text');
  offer=await h.evaluate(async t=>HotNet.decode(t), code);
  ok(offer.r && offer.r.u==='test-user' && offer.r.c==='test-pass', 'the code carries the login to the guest');
  const ht=turnOf(await h.evaluate(()=>net.pairing.pc.getConfiguration()));
  ok(ht && ht.username==='test-user', 'the host uses the relay');
  const ver=await h.evaluate(c=>HotNet.qrVersion(c), code);
  ok(ver<=20, `the QR code stays scannable (version ${ver}, ${code.length} characters)`);
  await g.fill('#offer-paste', code); await g.click('#btn-use-offer');
  await g.waitForSelector('#answer-text',{state:'attached'});
  const gt=turnOf(await g.evaluate(()=>net.joining.pc.getConfiguration()));
  ok(gt && gt.username==='test-user' && gt.credential==='test-pass', 'the guest uses the host\'s relay login');
  ok(await g.evaluate(()=>!localStorage.getItem('hotpress-p2p-relay')), 'the guest does not keep the login');
  await h.fill('#reply-paste', await g.inputValue('#answer-text')); await h.click('#btn-use-reply');
  ok(await h.waitForFunction(()=>document.querySelectorAll('#lobby-list .lob-row').length===2,null,{timeout:15000}).then(()=>true,()=>false), 'the phones still connect');

  // ---- kept after a reload; cleared when emptied
  await h.reload(); await h.fill('#my-name','Host'); await h.click('#btn-host');
  ok(await h.inputValue('#relay-user')==='test-user' && /on/.test(await h.innerText('#relay-state')), 'the login is still there after a reload');
  await h.click('#relay-box summary');
  await h.fill('#relay-pass',''); await h.dispatchEvent('#relay-pass','change');
  ok(await h.evaluate(()=>getRelay()===null) && /off/.test(await h.innerText('#relay-state')), 'emptying a field turns the relay off');

  await b.close();
  console.log(`${pass} passed, ${fail} failed; page errors: ${errs.length?errs:'none'}`);
  process.exitCode=(fail||errs.length)?1:0;
})();
