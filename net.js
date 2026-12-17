/* =====================================================================
   HOT OFF THE PRESS!  — own-phone networking
   Phones on the same Wi-Fi talk directly over WebRTC data channels.
   There is no server: the host phone and each guest swap two codes,
   shown as QR codes (or copied as text), to open a connection.

     host  "Add a player"  -> offer code  (QR A)  -> guest scans it
     guest                 -> answer code (QR B)  -> host scans it
     ... the data channel opens.

   - One public STUN server (Google's): each phone also learns its public address, so phones
     whose router stops them reaching each other directly can try through the router. Google sees
     each phone's public IP address; nothing about the game passes through it.
   - Optionally a relay (TURN) on Metered: when no direct route works (some routers keep Wi-Fi
     devices apart), the encrypted traffic goes through the relay. It cannot read the game; it sees
     the phones' IP addresses. The host types the relay login on their phone (it is never in this
     code), and the host's code carries it to each guest. Two entries keep the codes small: UDP on
     port 80, and TLS on 443, which gets through almost any network.
   - Non-trickle ICE: we wait for candidate gathering to finish (capped at
     5 s) so each side's code is complete and only two scans are needed.
   - Codes are JSON, deflated with CompressionStream where the browser has it,
     then base64url: "HP1." + data (compressed) or "HP0." + data (plain).
   - A Link wraps a data channel: JSON messages, a ping every 2 s, and
     onclose when the channel closes or nothing is heard for 6 s.
   Works in the browser as window.HotNet.
   ===================================================================== */
(function(root){
"use strict";
const N = {};
N.PROTOCOL = 1;          // bumped when host and guest messages change
const GATHER_MS = 5000;   // long enough for the relay to answer over TLS
const PING_MS = 2000, DEAD_MS = 6000;
const STUN = {urls:"stun:stun.l.google.com:19302"};
const RELAY_URLS = ["turn:global.relay.metered.ca:80", "turns:global.relay.metered.ca:443?transport=tcp"];
// relay: {u: username, c: password} or null
const rtcConfig = relay => ({iceServers: relay && relay.u && relay.c ? [STUN, {urls:RELAY_URLS, username:relay.u, credential:relay.c}] : [STUN]});

// ---------------------------------------------------------------- CODES
const b64url = bytes => { let s=""; for(let i=0;i<bytes.length;i+=0x8000) s+=String.fromCharCode.apply(null, bytes.subarray(i,i+0x8000));
  return btoa(s).replace(/\+/g,"-").replace(/\//g,"_").replace(/=+$/,""); };
const unb64url = str => { const s=atob(str.replace(/-/g,"+").replace(/_/g,"/")); const b=new Uint8Array(s.length); for(let i=0;i<s.length;i++) b[i]=s.charCodeAt(i); return b; };
async function pipe(bytes, stream){ return new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(stream)).arrayBuffer()); }
const canDeflate = () => typeof CompressionStream==="function" && typeof DecompressionStream==="function";

N.encode = async function(obj){
  const raw=new TextEncoder().encode(JSON.stringify(obj));
  if(canDeflate()){ try{ return "HP1."+b64url(await pipe(raw, new CompressionStream("deflate-raw"))); }catch(e){} }
  return "HP0."+b64url(raw);
};
// Throws Error("code") for anything that is not one of our codes.
N.decode = async function(code){
  const m=/^HP([01])\.([A-Za-z0-9_-]+)$/.exec(String(code||"").replace(/\s+/g,""));
  if(!m) throw new Error("code");
  try{
    let bytes=unb64url(m[2]);
    if(m[1]==="1") bytes=await pipe(bytes, new DecompressionStream("deflate-raw"));
    return JSON.parse(new TextDecoder().decode(bytes));
  }catch(e){ throw new Error("code"); }
};

// ---------------------------------------------------------------- WEBRTC
function gathered(pc){
  if(pc.iceGatheringState==="complete") return Promise.resolve();
  return new Promise(res=>{
    const done=()=>{ clearTimeout(timer); pc.removeEventListener("icegatheringstatechange", check); res(); };
    const check=()=>{ if(pc.iceGatheringState==="complete") done(); };
    const timer=setTimeout(done, GATHER_MS);
    pc.addEventListener("icegatheringstatechange", check);
  });
}
// The SDP lines a data channel needs; the rest (audio/video extras) is dropped to keep the QR small.
function trimSdp(sdp){
  return sdp.split(/\r?\n/).filter(l=>l && !/^a=(extmap|rtcp-fb|ssrc|msid)/.test(l))
    .map(l=>l.startsWith("a=candidate:") ? l.replace(/ raddr \S+ rport \d+/,"").replace(/ network-(id|cost) \d+/g,"") : l)   // optional extras
    .join("\r\n")+"\r\n";
}
// What a description offers the other phone: real addresses, or .local names (which the other
// phone has to look up on the Wi-Fi, and which some phones and routers cannot).
function candKinds(sdp){
  const c={ip:0, mdns:0, pub:0, relay:0, addrs:[]};
  String(sdp||"").split(/\r?\n/).forEach(l=>{ const m=/^a=candidate:\S+ \d+ \S+ \d+ (\S+) \d+ typ (\w+)/.exec(l); if(!m) return;
    if(m[2]==="srflx"||m[2]==="prflx") c.pub++; else if(m[2]!=="host") c.relay++; else if(/\.local$/i.test(m[1])) c.mdns++; else { c.ip++; if(!c.addrs.includes(m[1])) c.addrs.push(m[1]); } });
  return c;
}
N.candKinds = candKinds;
function diagOf(pc, theirSdp, checks){
  return {checks, mine:candKinds(pc.localDescription && pc.localDescription.sdp), theirs:theirSdp?candKinds(theirSdp):null,
    ice:pc.iceConnectionState, conn:pc.connectionState};
}
// How far the connection checks got (from the browser's own statistics): how many checks this phone
// sent and received, and replies to them. Checks received but no replies = traffic gets through one way.
// Browsers drop these figures once the attempt fails, so trackChecks samples them while it runs.
N.checkStats = async function(pc){
  const s={sent:0, got:0, repliesSent:0, repliesGot:0, pairs:0, inAddr:0};
  try{ (await pc.getStats()).forEach(r=>{
    if(r.type==="candidate-pair"){ s.pairs++; s.sent+=r.requestsSent||0; s.got+=r.requestsReceived||0; s.repliesSent+=r.responsesSent||0; s.repliesGot+=r.responsesReceived||0; }
    if(r.type==="remote-candidate" && r.candidateType==="prflx") s.inAddr++;   // an address learnt from an incoming check
  }); }catch(e){ return null; }
  return s;
};
function trackChecks(pc){
  const best={sent:0, got:0, repliesSent:0, repliesGot:0, pairs:0, inAddr:0};
  const timer=setInterval(async()=>{
    if(["connected","closed","failed"].includes(pc.connectionState) || ["failed","closed"].includes(pc.iceConnectionState)){ clearInterval(timer); return; }
    const s=await N.checkStats(pc); if(s) for(const k in best) best[k]=Math.max(best[k], s[k]);
  }, 1000);
  setTimeout(()=>clearInterval(timer), 180000);
  return best;
}
// The route an open connection took: "direct" (over the local network), "public" (through the
// routers' public addresses) or "relay" (through the relay server). null if the browser won't say.
N.route = async function(pc){
  try{
    const st=await pc.getStats(); let pair=null;
    st.forEach(r=>{ if(r.type==="transport" && r.selectedCandidatePairId) pair=st.get(r.selectedCandidatePairId); });
    if(!pair) st.forEach(r=>{ if(r.type==="candidate-pair" && r.state==="succeeded" && (r.nominated || !pair)) pair=r; });
    if(!pair) return null;
    const a=st.get(pair.localCandidateId), b=st.get(pair.remoteCandidateId), types=[a&&a.candidateType, b&&b.candidateType];
    return types.includes("relay") ? "relay" : types.includes("srflx") ? "public" : "direct";
  }catch(e){ return null; }
};
function openPromise(dc){
  return new Promise((res, rej)=>{
    if(dc.readyState==="open") return res();
    dc.addEventListener("open", ()=>res(), {once:true});
    dc.addEventListener("close", ()=>rej(new Error("closed")), {once:true});
  });
}

// Host: one call per guest. Returns {code, accept(answerCode), link: Promise<Link>, cancel()}.
// `extra` goes into the offer (game id, seat token…) for the guest to read.
// `relay` ({u, c}, optional) is the relay login: it goes into the offer, for the guest to use too.
N.hostOffer = async function(extra, relay){
  const useRelay = relay && relay.u && relay.c ? {u:relay.u, c:relay.c} : null;
  const pc=new RTCPeerConnection(rtcConfig(useRelay));
  const dc=pc.createDataChannel("game", {ordered:true});
  await pc.setLocalDescription(await pc.createOffer());
  await gathered(pc);
  const code=await N.encode(Object.assign({k:"o", p:N.PROTOCOL, sdp:trimSdp(pc.localDescription.sdp)}, extra||{}, useRelay?{r:useRelay}:{}));
  let opened=false, theirs=null; const checks=trackChecks(pc);
  const link=openPromise(dc).then(()=>{ opened=true; return new Link(pc, dc); });
  link.catch(()=>{});   // a pairing cancelled before it opens is not an error
  return {
    code, link, pc,
    diag: ()=>diagOf(pc, theirs, checks),
    accept: async function(answerCode){
      const a=await N.decode(answerCode);
      if(a.k!=="a") throw new Error("notAnswer");
      if(a.p!==N.PROTOCOL) throw new Error("version");
      await pc.setRemoteDescription({type:"answer", sdp:a.sdp});
      theirs=a.sdp;
      return a;
    },
    cancel: ()=>{ if(!opened) try{ pc.close(); }catch(e){} }
  };
};
// Guest: read the host's offer and make the answer. Returns {offer, code, link: Promise<Link>, cancel()}.
N.guestAnswer = async function(offerCode){
  const o=await N.decode(offerCode);
  if(o.k!=="o") throw new Error("notOffer");
  if(o.p!==N.PROTOCOL) throw new Error("version");
  const pc=new RTCPeerConnection(rtcConfig(o.r));   // the host's relay login, if it sent one
  const chan=new Promise(res=>pc.addEventListener("datachannel", e=>res(e.channel), {once:true}));
  await pc.setRemoteDescription({type:"offer", sdp:o.sdp});
  await pc.setLocalDescription(await pc.createAnswer());
  await gathered(pc);
  const code=await N.encode({k:"a", p:N.PROTOCOL, sdp:trimSdp(pc.localDescription.sdp)});
  let opened=false; const checks=trackChecks(pc);
  const link=chan.then(dc=>openPromise(dc).then(()=>{ opened=true; return new Link(pc, dc); }));
  link.catch(()=>{});   // a pairing cancelled before it opens is not an error
  return {offer:o, code, link, pc, diag: ()=>diagOf(pc, o.sdp, checks), cancel: ()=>{ if(!opened) try{ pc.close(); }catch(e){} }};
};

// ---------------------------------------------------------------- LINK
// JSON messages over an open data channel, with a heartbeat.
function Link(pc, dc){
  this.pc=pc; this.dc=dc; this.closed=false;
  this.onmessage=null; this.onclose=null;
  let heard=Date.now();
  dc.onmessage=e=>{
    heard=Date.now();
    let m; try{ m=JSON.parse(e.data); }catch(err){ return; }
    if(m.t==="ping"){ this.send({t:"pong"}); return; }
    if(m.t==="pong") return;
    if(this.onmessage) this.onmessage(m);
  };
  const lost=()=>this.close();
  dc.onclose=lost;
  pc.addEventListener("connectionstatechange", ()=>{ if(pc.connectionState==="failed" || pc.connectionState==="closed") lost(); });
  this.timer=setInterval(()=>{
    if(Date.now()-heard>DEAD_MS){ lost(); return; }
    this.send({t:"ping"});
  }, PING_MS);
}
Link.prototype.send=function(m){
  if(this.closed || this.dc.readyState!=="open") return false;
  try{ this.dc.send(JSON.stringify(m)); return true; }catch(e){ return false; }
};
Link.prototype.close=function(){
  if(this.closed) return;
  this.closed=true; clearInterval(this.timer);
  try{ this.dc.close(); }catch(e){} try{ this.pc.close(); }catch(e){}
  if(this.onclose) this.onclose();
};
N.Link = Link;

// ---------------------------------------------------------------- QR CODES
// Draw: an SVG string (qrcode-generator). Byte mode, low error correction:
// the codes are shown on a bright screen, so density matters more than damage.
N.qrSVG = function(text){
  const q=root.qrcode(0, "L"); q.addData(text, "Byte"); q.make();
  return q.createSvgTag({cellSize:4, margin:4, scalable:true});
};
N.qrVersion = function(text){ const q=root.qrcode(0, "L"); q.addData(text, "Byte"); q.make(); return (q.getModuleCount()-17)/4; };

// Scan with the camera into `video`. Uses the browser's BarcodeDetector where it reads QR codes,
// otherwise jsQR (loaded on first use). Calls onCode(text, release) once; returns {stop()}.
// With hold, the camera stays on after the code is read until release() is called: while a page
// is using the camera, browsers put the phone's real Wi-Fi address into WebRTC descriptions
// instead of a .local name, which some phones and routers cannot look up.
let jsQRLoading=null;
function loadJsQR(){
  if(root.jsQR) return Promise.resolve();
  if(!jsQRLoading) jsQRLoading=new Promise((res, rej)=>{ const s=document.createElement("script"); s.src="qr/jsQR.js"; s.onload=res; s.onerror=rej; document.head.appendChild(s); });
  return jsQRLoading;
}
N.canScan = () => !!(navigator.mediaDevices && navigator.mediaDevices.getUserMedia);
N.scan = async function(video, onCode, hold){
  let stopped=false, stream=null, timer=null;
  const stop=()=>{ stopped=true; clearTimeout(timer); if(stream) stream.getTracks().forEach(t=>t.stop()); video.srcObject=null; };
  // HD: the codes are dense (about 85 squares across), and the browser's default 640x480 leaves
  // each square only a few pixels wide. Asking for HD also tends to pick the main back camera.
  try{ stream=await navigator.mediaDevices.getUserMedia({video:{facingMode:"environment", width:{ideal:1920}, height:{ideal:1080}}, audio:false}); }
  catch(e){ stream=await navigator.mediaDevices.getUserMedia({video:{facingMode:"environment"}, audio:false}); }
  if(stopped){ stop(); return {stop}; }
  // Keep refocusing, and zoom in a little so the phone can be held further away (where its main
  // camera focuses), where the browser allows it.
  try{
    const track=stream.getVideoTracks()[0], caps=track.getCapabilities ? track.getCapabilities() : {}, adv={};
    if(caps.focusMode && caps.focusMode.includes("continuous")) adv.focusMode="continuous";
    if(caps.zoom && caps.zoom.max>=1.5) adv.zoom=Math.min(2, caps.zoom.max);
    if(Object.keys(adv).length) await track.applyConstraints({advanced:[adv]});
  }catch(e){}
  video.srcObject=stream; video.setAttribute("playsinline",""); video.muted=true;
  await video.play().catch(()=>{});
  let detect;
  if("BarcodeDetector" in root){
    try{ const formats=await root.BarcodeDetector.getSupportedFormats(); if(formats.includes("qr_code")){ const bd=new root.BarcodeDetector({formats:["qr_code"]});
      detect=async()=>{ const r=await bd.detect(video); return r.length ? r[0].rawValue : null; }; } }catch(e){}
  }
  if(!detect){
    await loadJsQR();
    const cv=document.createElement("canvas"), cx=cv.getContext("2d", {willReadFrequently:true});
    let turn=0;
    // Alternate between the middle of the picture at full detail (where people aim) and the
    // whole picture shrunk, in case the code is off to one side.
    detect=async()=>{
      const w=video.videoWidth, h=video.videoHeight; if(!w || !h) return null;
      let sx=0, sy=0, sw=w, sh=h;
      if(turn++%2===0){ const side=Math.round(Math.min(w,h)*0.85); sx=Math.round((w-side)/2); sy=Math.round((h-side)/2); sw=sh=side; }
      const s=Math.min(1, 1000/Math.max(sw,sh)); cv.width=Math.round(sw*s); cv.height=Math.round(sh*s);
      cx.drawImage(video, sx, sy, sw, sh, 0, 0, cv.width, cv.height);
      const img=cx.getImageData(0, 0, cv.width, cv.height);
      const r=root.jsQR(img.data, img.width, img.height, {inversionAttempts:"dontInvert"});
      return r ? r.data : null;
    };
  }
  const tick=async()=>{
    if(stopped) return;
    let txt=null; try{ txt=await detect(); }catch(e){}
    if(stopped) return;
    if(txt && /^HP[01]\./.test(txt)){
      if(hold){ stopped=true; clearTimeout(timer); onCode(txt, ()=>{ if(stream) stream.getTracks().forEach(t=>t.stop()); }); }
      else { stop(); onCode(txt, ()=>{}); }
      return;
    }
    timer=setTimeout(tick, 200);
  };
  tick();
  return {stop};
};

root.HotNet = N;
})(typeof window!=="undefined" ? window : this);
