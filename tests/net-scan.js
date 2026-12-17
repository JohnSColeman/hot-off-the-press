// Scans a host's QR code through the camera: Chromium's fake camera plays a video of the QR code
// on screen, and the guest's "Scan the host's code" button must read it and produce a reply.
// (Builds the video itself in Y4M format, so no tools are needed.)
const {chromium}=require('playwright');
const fs=require('fs'), path=require('path'), os=require('os');
const qrcode=require('../qr/qrcode.js');
const URL='file://'+path.resolve(__dirname,'../game.html');

function y4m(text, file){
  const q=qrcode(0,'L'); q.addData(text,'Byte'); q.make();
  const n=q.getModuleCount(), W=640, H=480, cell=Math.floor((H-40)/(n+8)), size=cell*(n+8), x0=(W-size)>>1, y0=(H-size)>>1;
  const Y=Buffer.alloc(W*H, 200);   // a grey "room" round a white card
  for(let y=0;y<size;y++) for(let x=0;x<size;x++){
    const mx=Math.floor(x/cell)-4, my=Math.floor(y/cell)-4;
    const dark = mx>=0 && my>=0 && mx<n && my<n && q.isDark(my,mx);
    Y[(y0+y)*W + x0+x] = dark ? 16 : 235;
  }
  const UV=Buffer.alloc((W/2)*(H/2)*2, 128);
  const frames=[]; for(let i=0;i<10;i++) frames.push(Buffer.from('FRAME\n'), Y, UV);
  fs.writeFileSync(file, Buffer.concat([Buffer.from(`YUV4MPEG2 W${W} H${H} F10:1 Ip A1:1 C420jpeg\n`), ...frames]));
  return (n-17)/4;
}

(async()=>{
  const b1=await chromium.launch(); const host=await (await b1.newContext()).newPage();
  await host.goto(URL); await host.fill('#my-name','Host'); await host.click('#btn-host'); await host.click('#btn-add');
  await host.waitForSelector('#offer-text',{state:'attached'});
  const offer=await host.inputValue('#offer-text');
  const vid=path.join(os.tmpdir(), 'hotpress-qr.y4m'), ver=y4m(offer, vid);
  const b2=await chromium.launch({args:['--use-fake-ui-for-media-stream','--use-fake-device-for-media-stream','--use-file-for-fake-video-capture='+vid]});
  const ctx=await b2.newContext(); await ctx.grantPermissions(['camera']);
  const g=await ctx.newPage(); const errs=[]; g.on('pageerror',e=>errs.push(e.message));
  await g.goto(URL); await g.fill('#my-name','Guest'); await g.click('#btn-join');
  const t0=Date.now();
  await g.click('#btn-scan-offer');
  let ok=true;
  await g.waitForSelector('#answer-text',{state:'attached', timeout:20000}).catch(()=>{ ok=false; });
  const how=await g.evaluate(()=>'BarcodeDetector' in window ? 'BarcodeDetector' : (window.jsQR ? 'jsQR' : 'none'));
  console.log(`QR version ${ver}: ${ok?'read':'NOT read'} by the camera in ${Date.now()-t0} ms using ${how}; errors: ${errs.length?errs:'none'}`);
  // the camera stays on while the reply is made, so the reply carries this phone's real address
  if(ok){ const c=await g.evaluate(async t=>HotNet.candKinds((await HotNet.decode(t)).sdp), await g.inputValue('#answer-text'));
    console.log('reply addresses:', JSON.stringify(c)); if(!c.ip){ ok=false; console.log('the reply has no real address'); } }
  if(ok){ await host.fill('#reply-paste', await g.inputValue('#answer-text')); await host.click('#btn-use-reply');
    await host.waitForFunction(()=>document.querySelectorAll('#lobby-list .lob-row').length===2,null,{timeout:15000}).then(()=>console.log('connected after scanning'),()=>{ ok=false; console.log('did NOT connect'); }); }
  fs.unlinkSync(vid);
  await b1.close(); await b2.close();
  process.exitCode = ok && !errs.length ? 0 : 1;
})();
