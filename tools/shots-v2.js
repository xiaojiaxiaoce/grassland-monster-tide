'use strict';
const { spawn } = require('child_process'); const fs=require('fs'),os=require('os'),path=require('path'),http=require('http');
const PORT=3461,DBG=9336,SHOTS='/data/home/survivor-game/shots';
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
function req(m,p){return new Promise((res,rej)=>{const r=http.request({host:'127.0.0.1',port:DBG,path:p,method:m},x=>{const c=[];x.on('data',d=>c.push(d));x.on('end',()=>res(Buffer.concat(c).toString()))});r.on('error',rej);r.end()})}
class Tab{constructor(u){this.url=u;this.id=0;this.pending=new Map()}
 async open(){this.target=JSON.parse(await req('PUT','/json/new?'+encodeURIComponent(this.url)));const ws=this.ws=new WebSocket(this.target.webSocketDebuggerUrl);await new Promise((res,rej)=>{ws.onopen=res;ws.onerror=()=>rej(new Error('cdp'))});ws.onmessage=e=>{const m=JSON.parse(e.data);if(m.id&&this.pending.has(m.id)){const p=this.pending.get(m.id);this.pending.delete(m.id);m.error?p.rej(new Error(m.error.message)):p.res(m.result)}};await this.send('Runtime.enable');await this.send('Page.enable');await this.send('Emulation.setDeviceMetricsOverride',{width:412,height:915,deviceScaleFactor:2,mobile:true})}
 send(method,params){const id=++this.id;return new Promise((res,rej)=>{this.pending.set(id,{res,rej});this.ws.send(JSON.stringify({id,method,params:params||{}}))})}
 async eval(x){const r=await this.send('Runtime.evaluate',{expression:x,awaitPromise:true,returnByValue:true});if(r.exceptionDetails)throw new Error(JSON.stringify(r.exceptionDetails));return r.result.value}
 async wait(x,ms){const t0=Date.now();for(;;){let v=false;try{v=await this.eval(x)}catch(e){}if(v)return true;if(Date.now()-t0>(ms||20000))return false;await sleep(200)}}
 async shot(n){const r=await this.send('Page.captureScreenshot',{format:'jpeg',quality:82});fs.writeFileSync(path.join(SHOTS,n+'.jpg'),Buffer.from(r.data,'base64'));console.log('shot',n)}}
(async()=>{const srv=spawn(process.execPath,['/data/home/survivor-game/server.js'],{env:{...process.env,PORT:String(PORT)},stdio:'ignore'});
 const chrome=spawn('/usr/bin/chromium',['--headless=new','--no-sandbox','--disable-dev-shm-usage','--use-angle=swiftshader','--enable-unsafe-swiftshader','--ignore-gpu-blocklist','--mute-audio','--hide-scrollbars','--remote-debugging-port='+DBG,'--user-data-dir='+path.join(os.tmpdir(),'grass-shots-'+process.pid),'about:blank'],{stdio:'ignore'});
 try{await sleep(2500);const A=new Tab('http://127.0.0.1:'+PORT+'/?quality=ultra');await A.open();
  console.log('ready',await A.wait('!!(window.__nt&&window.__nt.ready)',40000));
  console.log('quality',JSON.stringify(await A.eval('window.__quality()')));
  await sleep(1200);await A.shot('01-menu-v2');
  await A.eval(`document.getElementById('bSolo').click()`);await A.eval(`document.querySelector('#cgrid .ch[data-i="4"]').click()`);await sleep(800);await A.shot('02-charsel-v2');
  await A.eval(`document.getElementById('cgo').click()`);await A.wait(`__nt.state==='playing'`,8000);await sleep(3500);await A.shot('03-solo-early-v2');
  await A.eval(`__nt.warp(300,false,true)`);await sleep(2500);await A.shot('04-solo-5min-v2');
  console.log('state',JSON.stringify(await A.eval(`({t:Math.round(__nt.sim.time),lv:__nt.sim.level,e:__nt.sim.enemies.length,fps:Math.round(__nt.fps),q:window.__quality()})`)));
  await A.eval(`__nt.warp(20,true,true)`);await sleep(600);await A.shot('05-cards-v2');
  await A.eval(`document.querySelector('#crow .card').click()`);await sleep(400);await A.eval(`document.getElementById('pausebtn').click()`);await sleep(400);await A.shot('06-pause-v2');
 }finally{chrome.kill();srv.kill()}
})().catch(e=>{console.error(e);process.exit(1)});
