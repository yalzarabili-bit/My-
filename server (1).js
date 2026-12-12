'use strict';
const http=require('http'),fs=require('fs'),path=require('path');
const {WebSocketServer}=require('ws');
const PORT=process.env.PORT||3000,MAX=8,INDEX=path.join(__dirname,'public','index.html');
// weapon table (server side): damage, min interval ms, pellets, max range
const WT=[{d:22,r:95,n:1,g:110},{d:14,r:60,n:1,g:80},{d:11,r:850,n:8,g:45},{d:120,r:1100,n:1,g:260}];
const rooms=new Map();let nid=1;
const server=http.createServer((req,res)=>{
 if(req.url==='/healthz'){res.end('ok');return}
 fs.readFile(INDEX,(e,d)=>{
  if(e){res.statusCode=500;res.end('public/index.html missing');return}
  res.writeHead(200,{'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-cache'});res.end(d);
 });
});
const wss=new WebSocketServer({server,maxPayload:4096});
const A32='ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
function rcode(){let c;do{c='';for(let i=0;i<5;i++)c+=A32[Math.floor(Math.random()*A32.length)]}while(rooms.has(c));return c}
const clean=s=>String(s||'').replace(/[^\p{L}\p{N} _-]/gu,'').trim().slice(0,14);
const tx=(p,o)=>{if(p.ws.readyState===1)p.ws.send(JSON.stringify(o))};
function bc(r,o,except){const m=JSON.stringify(o);for(const p of r.players.values())if(p!==except&&p.ws.readyState===1)p.ws.send(m)}
const board=r=>[...r.players.values()].map(p=>[p.id,p.name,p.team,p.k,p.d]);
const pub=r=>({t:'room',code:r.code,mode:r.mode,state:r.state,host:r.host,limit:r.limit,players:[...r.players.values()].map(p=>({id:p.id,name:p.name,team:p.team,k:p.k,d:p.d}))});
const startMsg=r=>({t:'start',mode:r.mode,limit:r.limit,left:Math.max(0,r.endAt-Date.now())});
function mkRoom(mode,priv,auto){
 const r={code:rcode(),mode,state:'lobby',host:0,players:new Map(),limit:mode==='tdm'?25:15,endAt:0,ts:[0,0],priv:!!priv,auto:!!auto,timer:null};
 rooms.set(r.code,r);return r;
}
function spawn(p){
 p.hp=100;p.sh=50;p.dead=false;p.lh=0;p.free=true;p.lt=0;
 tx(p,{t:'spawn',k:Math.floor(Math.random()*1000),hp:100,sh:50});bc(p.room,{t:'rs',id:p.id},p);
}
function leave(p){
 const r=p.room;if(!r)return;
 r.players.delete(p.id);p.room=null;
 if(!r.players.size){clearTimeout(r.timer);rooms.delete(r.code);return}
 if(r.host===p.id)r.host=r.players.keys().next().value;
 bc(r,{t:'gone',id:p.id});bc(r,pub(r));
}
function join(p,r){
 if(p.room===r)return;
 if(r.players.size>=MAX){tx(p,{t:'err',m:'ROOM FULL'});return}
 leave(p);p.room=r;
 const c=[0,0];for(const q of r.players.values())if(q.team<2)c[q.team]++;
 p.team=r.mode==='tdm'?(c[0]<=c[1]?0:1):p.id;
 p.k=0;p.d=0;p.dead=false;r.players.set(p.id,p);
 if(!r.host)r.host=p.id;
 bc(r,pub(r));
 if(r.state==='play'){tx(p,startMsg(r));spawn(p)}
 else if(r.auto&&r.players.size>=2&&!r.timer){
  bc(r,{t:'msg',m:'MATCH STARTS IN 6s'});
  r.timer=setTimeout(()=>{r.timer=null;if(rooms.has(r.code)&&r.state==='lobby'&&r.players.size>=2)startMatch(r)},6000);
 }
}
function startMatch(r){
 r.state='play';r.endAt=Date.now()+300000;r.ts=[0,0];
 for(const p of r.players.values()){p.k=0;p.d=0}
 bc(r,pub(r));bc(r,startMsg(r));
 for(const p of r.players.values())spawn(p);
}
function endMatch(r){
 if(r.state!=='play')return;
 r.state='lobby';
 let win=-1;if(r.mode==='tdm'&&r.ts[0]!==r.ts[1])win=r.ts[0]>r.ts[1]?0:1;
 bc(r,{t:'end',win,s:board(r),ts:r.ts});
 for(const p of r.players.values())p.dead=false;
 bc(r,pub(r));
}
function dmg(r,a,v,d,w,hd){
 v.lh=Date.now();
 if(v.sh>0){const s=Math.min(v.sh,d);v.sh-=s;d-=s}
 v.hp-=d;
 bc(r,{t:'hit',v:v.id,by:a.id,hp:Math.max(0,Math.round(v.hp)),sh:Math.round(v.sh),hd:hd?1:0});
 if(v.hp<=0&&!v.dead){
  v.dead=true;v.hp=0;v.d++;a.k++;if(r.mode==='tdm')r.ts[a.team]++;v.rt=Date.now()+3000;
  bc(r,{t:'kill',v:v.id,by:a.id,w,hd:hd?1:0});bc(r,{t:'sc',s:board(r),ts:r.ts});
  if(r.mode==='tdm'?r.ts[a.team]>=r.limit:a.k>=r.limit)endMatch(r);
 }
}
wss.on('connection',ws=>{
 ws.alive=true;ws.on('pong',()=>{ws.alive=true});
 const p={id:nid++,ws,name:'PLAYER',room:null,team:0,k:0,d:0,hp:100,sh:50,dead:false,x:0,y:0,z:0,yw:0,pt:0,w:0,cr:0,ls:[0,0,0,0],lh:0,lt:0,free:true,rt:0,msgs:0};
 tx(p,{t:'hi',id:p.id});
 const rl=setInterval(()=>{p.msgs=0},1000);
 ws.on('message',buf=>{
  if(++p.msgs>90)return;
  let m;try{m=JSON.parse(buf)}catch(e){return}
  if(!m||typeof m.t!=='string')return;
  if(m.name)p.name=clean(m.name)||p.name;
  const r=p.room;
  switch(m.t){
   case 'quick':{
    let q=[...rooms.values()].find(x=>x.auto&&x.mode==='tdm'&&x.players.size<MAX);
    if(!q)q=mkRoom('tdm',false,true);
    join(p,q);break}
   case 'create':join(p,mkRoom(m.mode==='ffa'?'ffa':'tdm',m.priv,false));break;
   case 'join':{const q=rooms.get(String(m.code||'').toUpperCase());if(!q)tx(p,{t:'err',m:'ROOM NOT FOUND'});else join(p,q);break}
   case 'list':tx(p,{t:'rooms',l:[...rooms.values()].filter(x=>!x.priv).map(x=>({c:x.code,m:x.mode,n:x.players.size,s:x.state}))});break;
   case 'leave':leave(p);tx(p,{t:'left'});break;
   case 'start':if(r&&r.host===p.id&&r.state==='lobby')startMatch(r);break;
   case 'st':{
    if(!r||r.state!=='play'||p.dead)break;
    const n=Date.now(),dt=(n-p.lt)/1000,x=+m.x,y=+m.y,z=+m.z;p.lt=n;
    if(![x,y,z,+m.yw,+m.pt].every(Number.isFinite)||Math.abs(x)>60||Math.abs(z)>60||Math.abs(y)>20)break;
    if(!p.free&&p.lt&&Math.hypot(x-p.x,z-p.z)>Math.min(dt,1)*14+3)break;
    p.free=false;p.x=x;p.y=y;p.z=z;p.yw=+m.yw;p.pt=+m.pt;p.w=(m.w|0)&3;p.cr=m.cr?1:0;break}
   case 'shot':{
    if(!r||r.state!=='play'||p.dead)break;
    const w=m.w|0,W=WT[w];if(!W)break;
    const n=Date.now();if(n-p.ls[w]<W.r*.7)break;p.ls[w]=n;
    bc(r,{t:'shot',id:p.id,w},p);
    const hs=Array.isArray(m.h)?m.h.slice(0,W.n):[];
    for(const h of hs){
     if(!Array.isArray(h))continue;
     const v=r.players.get(h[0]|0);
     if(!v||v===p||v.dead)continue;
     if(r.mode==='tdm'&&v.team===p.team)continue;
     if(Math.hypot(v.x-p.x,v.z-p.z)>W.g)continue;
     dmg(r,p,v,W.d*(h[1]?2.5:1),w,!!h[1]);
    }
    break}
  }
 });
 ws.on('close',()=>{clearInterval(rl);leave(p)});
 ws.on('error',()=>{});
});
setInterval(()=>{
 const now=Date.now();
 for(const r of rooms.values()){
  if(r.state!=='play')continue;
  for(const p of r.players.values()){
   if(p.dead&&now>=p.rt)spawn(p);
   else if(!p.dead&&p.sh<50&&now-p.lh>4000)p.sh=Math.min(50,p.sh+1);
  }
  bc(r,{t:'snap',l:Math.max(0,r.endAt-now),p:[...r.players.values()].map(p=>[p.id,p.x,p.y,p.z,p.yw,p.pt,p.w,p.cr,Math.round(p.hp),Math.round(p.sh),p.dead?1:0])});
  if(now>=r.endAt)endMatch(r);
 }
},66);
setInterval(()=>{for(const ws of wss.clients){if(ws.alive===false){ws.terminate();continue}ws.alive=false;ws.ping()}},30000);
process.on('uncaughtException',e=>console.error(e));
server.listen(PORT,()=>console.log('FRONT-LINE online on http://localhost:'+PORT));
