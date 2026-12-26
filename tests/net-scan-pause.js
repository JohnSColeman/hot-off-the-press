// The camera while a game is paused: the "Scan their reply" button on the host and the dropped
// guest's rejoin scanner both open the camera above the pause screen (they once opened it
// underneath, out of sight). Then a replacement phone takes the missing seat by scanning the
// host's rejoin code through Chromium's fake camera, which plays a video of the QR code.
// Usage: node tests/net-scan-pause.js
const {chromium}=require('playwright');
const fs=require('fs'), path=require('path'), os=require('os');
const qrcode=require('../qr/qrcode.js');
const {lobby, play}=require('./net-game.js');
const URL='file://'+path.resolve(__dirname,'../game.html');
const CAM=['--use-fake-ui-for-media-stream','--use-fake-device-for-media-stream'];
let pass=0, fail=0;
const ok=(c, msg)=>{ if(c) pass++; else { fail++; console.log('FAIL', msg); } };

// A Y4M video of `text` as a QR code (as in net-scan.js)
function y4m(text, file){
  const q=qrcode(0,'L'); q.addData(text,'Byte'); q.make();
  const n=q.getModuleCount(), W=640, H=480, cell=Math.floor((H-40)/(n+8)), size=cell*(n+8), x0=(W-size)>>1, y0=(H-size)>>1;
  const Y=Buffer.alloc(W*H, 200);
  for(let y=0;y<size;y++) for(let x=0;x<size;x++){
    const mx=Math.floor(x/cell)-4, my=Math.floor(y/cell)-4;
    Y[(y0+y)*W + x0+x] = mx>=0 && my>=0 && mx<n && my<n && q.isDark(my,mx) ? 16 : 235;
  }
  const UV=Buffer.alloc((W/2)*(H/2)*2, 128), frames=[];
  for(let i=0;i<10;i++) frames.push(Buffer.from('FRAME\n'), Y, UV);
  fs.writeFileSync(file, Buffer.concat([Buffer.from(`YUV4MPEG2 W${W} H${H} F10:1 Ip A1:1 C420jpeg\n`), ...frames]));
}

// Is the camera dialog open, playing, and the topmost thing on the screen where the video is?
const camera=p=>p.waitForFunction(()=>{
  const v=document.querySelector('#scan-video');
  return v && v.srcObject && v.videoWidth>0 && !document.querySelector('#modal').classList.contains('hidden');
}, null, {timeout:10000}).then(()=>p.evaluate(()=>{
  const v=document.querySelector('#scan-video'), r=v.getBoundingClientRect();
  const top=document.elementFromPoint(r.x+r.width/2, r.y+r.height/2);
  return {seen: top===v || v.contains(top), top: top && (top.id||top.className||top.tagName)};
}), ()=>({seen:false, top:'no camera dialog'}));
// Tap Cancel on the camera (it cannot be tapped when the pause screen covers it)
const cancel=p=>p.click('#scan-cancel', {timeout:3000}).then(()=>true, ()=>false);
const pauseShown=p=>p.evaluate(()=>!document.querySelector('#pause').classList.contains('hidden'));
const cameraClosed=p=>p.evaluate(()=>!document.querySelector('#scan-video') && document.querySelector('#modal').classList.contains('hidden')
  && !document.querySelector('#modal').classList.contains('scanning'));

(async()=>{
  const b=await chromium.launch({args:CAM});
  const {pages, errs}=await lobby(b, 3);
  const [host, g1, g2]=pages;
  for(const p of pages) await p.context().grantPermissions(['camera']);
  await play(pages, errs, 5);

  // ---- guest 1 drops: everyone pauses
  await g1.evaluate(()=>net.link.close());
  for(const p of pages) await p.waitForFunction(()=>!document.querySelector('#pause').classList.contains('hidden'), null, {timeout:15000});

  // ---- the host: "Scan their reply" shows the camera above the pause screen
  await host.click('#pause-btns [data-rj="1"]');
  await host.waitForSelector('#pause-rejoin #btn-scan-reply');
  const offer=await host.inputValue('#pause-rejoin #offer-text');
  await host.click('#pause-rejoin #btn-scan-reply');
  let c=await camera(host);
  ok(c.seen, 'host: the camera is in sight above the pause screen (topmost: '+c.top+')');
  ok(await cancel(host), 'host: the camera\'s Cancel button can be tapped');
  ok(await cameraClosed(host), 'host: Cancel closes the camera');
  ok(await pauseShown(host), 'host: the pause screen is back after Cancel');
  ok(!!(await host.$('#pause-rejoin #btn-scan-reply')), 'host: the rejoin code is still there to scan again');

  // ---- the dropped guest: its rejoin scanner shows the camera too
  await g1.waitForSelector('#pause-rejoin #btn-scan-offer');
  await g1.click('#pause-rejoin #btn-scan-offer');
  c=await camera(g1);
  ok(c.seen, 'dropped guest: the camera is in sight above the pause screen (topmost: '+c.top+')');
  ok(await cancel(g1), 'dropped guest: the camera\'s Cancel button can be tapped');
  ok(await cameraClosed(g1), 'dropped guest: Cancel closes the camera');
  ok(await pauseShown(g1), 'dropped guest: the pause screen is back after Cancel');

  // ---- an ordinary dialog opened after scanning is not lifted above the pause screen
  ok(await host.evaluate(()=>{ openModal('<p>x</p>'); const up=document.querySelector('#modal').classList.contains('scanning'); closeModal(true); return !up; }),
    'other dialogs stay below the pause screen');

  // ---- a replacement phone scans the rejoin code through its camera and takes seat 1
  const vid=path.join(os.tmpdir(), 'hotpress-rejoin-qr.y4m'); y4m(offer, vid);
  const b2=await chromium.launch({args:[...CAM, '--use-file-for-fake-video-capture='+vid]});
  const ctx=await b2.newContext({viewport:{width:900,height:1000}}); await ctx.grantPermissions(['camera']);
  const r=await ctx.newPage(); r.on('pageerror',e=>errs.push('replacement: '+e.message));
  await r.goto(URL); await r.fill('#my-name','Stand-in'); await r.click('#btn-join');
  await r.click('#btn-scan-offer');
  const read=await r.waitForSelector('#answer-text', {state:'attached', timeout:20000}).then(()=>true, ()=>false);
  ok(read, 'replacement: the camera read the rejoin code');
  if(read){
    await host.fill('#pause-rejoin #reply-paste', await r.inputValue('#answer-text'));
    await host.click('#pause-rejoin #btn-use-reply');
    ok(await r.waitForFunction(()=>mySeat===1 && net.link && net.rev>0, null, {timeout:15000}).then(()=>true, ()=>false), 'replacement: takes seat 1');
    ok(await host.waitForFunction(()=>document.querySelector('#pause').classList.contains('hidden'), null, {timeout:15000}).then(()=>true, ()=>false),
      'host: the game carries on once the seat is filled');
    ok(await g2.waitForFunction(()=>document.querySelector('#pause').classList.contains('hidden'), null, {timeout:15000}).then(()=>true, ()=>false),
      'the other guest carries on too');
  }

  ok(!errs.length, 'no page errors: '+errs.join(' | '));
  await b.close(); await b2.close();
  fs.rmSync(vid, {force:true});
  console.log(`${pass} passed, ${fail} failed`);
  process.exitCode = fail ? 1 : 0;
})();
