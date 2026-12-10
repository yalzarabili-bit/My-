'use strict';
/* ===== خادم لعبة المافيا: ليالي الظلّ — إعداد: ياسر الزرابيلي =====
 بروتوكول JSON (الإصدار 1)
 عميل ← خادم: create{name,token} | join{room,name,token} | ready | bot | kick{id} | set{night,day,vote,reveal}
              start | act{target} | vote{target|null} | skip | chat{text} | again | leave
 خادم ← عميل: state{...عرض مخصص لكل لاعب} | chat{ch,from,text} | info{text} | err{msg,code}
 الخادم هو المرجع الوحيد للحالة، ولا يُرسل دور أي لاعب إلا لصاحبه (والمافيا يرون بعضهم). */
const http=require('http'),fs=require('fs'),path=require('path'),os=require('os'),{WebSocketServer}=require('ws');
const PORT=+process.env.PORT||3000,PV=1,MAXP=16,MINP=5,AB='ABCDEFGHJKLMNPQRSTUVWXYZ23456789',rooms=new Map();
const FILES={'/':'index.html','/index.html':'index.html','/diwani.woff2':'diwani.woff2'};
const RN={mafia:'مافيا',citizen:'مواطن',doctor:'طبيب',detective:'محقق'};
const rnd=n=>Math.floor(Math.random()*n),pickOf=a=>a[rnd(a.length)],log=(...a)=>console.log(new Date().toTimeString().slice(0,8),...a);
const clean=s=>String(s||'').replace(/[<>&"'`\u0000-\u001f]/g,'').trim().slice(0,14);
const URLRE=/(https?:|www\.|\.(com|net|org|io|me|ly|gg|sa|tv|xyz)\b|t\.me|wa\.me)/i;
const send=(ws,o)=>{if(ws&&ws.readyState===1)ws.send(JSON.stringify(o))};
// ===== خادم الملفات =====
const srv=http.createServer((q,res)=>{const f=FILES[q.url.split('?')[0]];if(!f)return res.writeHead(404).end('404');
fs.readFile(path.join(__dirname,f),(e,d)=>{if(e)return res.writeHead(404).end('404');res.writeHead(200,{'Content-Type':f.endsWith('html')?'text/html; charset=utf-8':'font/woff2'});res.end(d)})});
const wss=new WebSocketServer({server:srv,maxPayload:2048});
// ===== الغرف واللاعبون =====
function code(){let c;do{c=Array.from({length:5},()=>AB[rnd(AB.length)]).join('')}while(rooms.has(c));return c}
function mkRoom(){const r={code:code(),n:0,host:null,players:[],phase:'lobby',day:0,deadline:0,timer:null,set:{night:25,day:60,vote:30,reveal:true},log:[],votes:{},acts:{},cands:null,skips:new Set(),winner:null,idle:null};rooms.set(r.code,r);log('غرفة جديدة',r.code);return r}
function addPlayer(r,o){const p={id:'p'+(++r.n),av:rnd(8),alive:true,spec:false,ready:false,role:null,dead:false,lastSelf:-9,connected:true,ws:null,...o};r.players.push(p);return p}
const alive=r=>r.players.filter(p=>p.alive&&!p.spec);
function ev(r,text){r.log.push(text);r.players.forEach(p=>send(p.ws,{t:'chat',ch:'sys',text}))}
// ===== العرض (ما يراه كل لاعب فقط) =====
function chanOf(r,p){if(r.phase==='lobby'||r.phase==='end')return'all';if(p.spec||!p.alive)return'dead';if(r.phase==='night')return p.role==='mafia'?'mafia':null;return'all'}
function actType(r,p){return r.phase==='night'&&p.alive&&!p.spec?({mafia:'kill',doctor:'save',detective:'check'}[p.role]||null):null}
function targetsOf(r,p){const al=alive(r);if(r.phase==='night'){const a=actType(r,p);if(a==='kill')return al.filter(x=>x.role!=='mafia');if(a==='check')return al.filter(x=>x!==p);if(a==='save')return al.filter(x=>!(x===p&&p.lastSelf===r.day-1));return[]}
if(r.phase==='vote'&&p.alive&&!p.spec)return al.filter(x=>x!==p&&(!r.cands||r.cands.includes(x.id)));return[]}
function view(r,v){const tally={};Object.values(r.votes).forEach(t=>{if(t)tally[t]=(tally[t]||0)+1});
const vis=p=>p===v||r.phase==='end'||(p.dead&&r.set.reveal)||(v.role==='mafia'&&p.role==='mafia');
return{pv:PV,code:r.code,phase:r.phase,day:r.day,left:Math.max(0,r.deadline-Date.now()),set:r.set,winner:r.winner,log:r.log.slice(-40),skips:r.skips.size,
players:r.players.map(p=>({id:p.id,name:p.name,av:p.av,alive:p.alive,spec:p.spec,ready:p.ready||p.bot,host:r.host===p,on:p.connected||p.bot,bot:!!p.bot,role:vis(p)?p.role:null,v:tally[p.id]||0})),
me:{id:v.id,role:v.role,alive:v.alive,spec:v.spec,host:r.host===v,act:actType(r,v),targets:targetsOf(r,v).map(x=>x.id),mine:r.acts[v.id]||null,vote:r.votes[v.id],ch:chanOf(r,v)}}}
function push(r){r.players.forEach(p=>{if(p.ws)send(p.ws,{t:'state',...view(r,p)})})}
// ===== آلة الحالات =====
function go(r,phase,secs,fn){clearTimeout(r.timer);r.phase=phase;r.deadline=Date.now()+secs*1000;r.timer=fn?setTimeout(fn,secs*1000):null;r.skips.clear();push(r)}
function startGame(r){const pl=r.players.filter(x=>!x.spec),n=pl.length,m=Math.floor((n+1)/4),roles=[...Array(m).fill('mafia'),'doctor','detective'];while(roles.length<n)roles.push('citizen');
roles.sort(()=>Math.random()-.5);pl.forEach((p,i)=>{p.role=roles[i];p.alive=true;p.dead=false;p.lastSelf=-9});r.day=0;r.log=[];r.winner=null;
ev(r,'بدأت اللعبة بـ '+n+' لاعباً ('+m+' مافيا)');go(r,'roles',6,()=>night(r));log('بدأت',r.code,n)}
function night(r){r.day++;r.acts={};r.votes={};r.cands=null;ev(r,'🌙 الليلة '+r.day);go(r,'night',r.set.night,()=>dawn(r));
alive(r).filter(p=>p.bot).forEach(b=>{if(actType(r,b))setTimeout(()=>{if(r.phase==='night'&&b.alive){const t=pickOf(targetsOf(r,b));if(t)r.acts[b.id]=t.id}},2000+rnd(8000))})}
function dawn(r){const k={};alive(r).forEach(p=>{const t=r.acts[p.id];if(p.role==='mafia'&&t)k[t]=(k[t]||0)+1});
const ks=Object.keys(k),mx=Math.max(0,...ks.map(x=>k[x])),top=ks.filter(x=>k[x]===mx),victim=top.length?pickOf(top):null;
const doc=alive(r).find(p=>p.role==='doctor'),sv=doc&&r.acts[doc.id];if(doc&&sv===doc.id)doc.lastSelf=r.day;let txt;
if(victim&&victim!==sv){const v=r.players.find(x=>x.id===victim);die(v);txt='☠ وُجد '+v.name+' مقتولاً'+(r.set.reveal?'، وكان '+RN[v.role]:'')+'.'}else txt=victim?'🩺 أنقذ الطبيب ضحية الليلة!':'مرّت الليلة بسلام.';
ev(r,'☀️ '+txt);if(!win(r))go(r,'dawn',5,()=>day(r))}
function die(p){p.alive=false;p.dead=true}
function day(r){ev(r,'💬 النقاش مفتوح');go(r,'day',r.set.day,()=>startVote(r))}
function startVote(r,c){r.votes={};r.cands=c||null;ev(r,c?'🔁 إعادة التصويت بين المتعادلين':'🗳 بدأ التصويت');go(r,'vote',r.set.vote,()=>tally(r));
alive(r).filter(p=>p.bot).forEach(b=>setTimeout(()=>{if(r.phase==='vote'&&b.alive&&!(b.id in r.votes)){const t=pickOf(targetsOf(r,b));if(t){r.votes[b.id]=t.id;push(r);chk(r)}}},2000+rnd(7000)))}
function chk(r){if(r.phase==='vote'&&alive(r).every(p=>p.id in r.votes)){clearTimeout(r.timer);r.deadline=Date.now()+1200;r.timer=setTimeout(()=>tally(r),1200)}}
function tally(r){const c={};Object.values(r.votes).forEach(t=>{if(t)c[t]=(c[t]||0)+1});const ks=Object.keys(c),mx=Math.max(0,...ks.map(x=>c[x])),top=ks.filter(x=>c[x]===mx);
if(top.length===1){const p=r.players.find(x=>x.id===top[0]);die(p);ev(r,'⚖ أُعدم '+p.name+(r.set.reveal?'، وكان '+RN[p.role]:'')+'.')}
else if(top.length>1&&!r.cands)return startVote(r,top);else ev(r,'⚖ لا إعدام اليوم.');
if(!win(r))go(r,'result',5,()=>night(r))}
function win(r){const al=alive(r),m=al.filter(p=>p.role==='mafia').length,o=al.length-m;let w=null;if(m===0)w='citizens';else if(m>=o)w='mafia';if(!w)return false;
r.winner=w;ev(r,'🏆 فاز '+(w==='mafia'?'المافيا':'المواطنون')+'!');clearTimeout(r.timer);r.phase='end';r.timer=null;r.deadline=0;push(r);log('انتهت',r.code,w);return true}
function again(r){clearTimeout(r.timer);r.players=r.players.filter(p=>p.connected||p.bot);r.players.forEach(p=>{p.role=null;p.alive=true;p.dead=false;p.spec=false;p.ready=!!p.bot});r.phase='lobby';r.log=[];r.winner=null;r.votes={};r.acts={};push(r)}
// ===== الانقطاع والتنظيف =====
function newHost(r){r.host=r.players.find(x=>x.connected&&!x.bot)||null}
function remove(r,p){r.players=r.players.filter(x=>x!==p);if(r.host===p)newHost(r);push(r)}
function onDrop(r,p){if(!r.players.some(x=>x.connected&&!x.bot))r.idle=Date.now();
p.dc=setTimeout(()=>{if(p.connected)return;if(r.phase==='lobby')remove(r,p);else if(r.host===p){newHost(r);push(r)}},90000);push(r)}
setInterval(()=>{for(const[c,r]of rooms)if(!r.players.length||(r.idle&&Date.now()-r.idle>300000)){clearTimeout(r.timer);rooms.delete(c);log('حُذفت',c)}},60000);
setInterval(()=>wss.clients.forEach(ws=>{if(!ws.alive)return ws.terminate();ws.alive=false;ws.ping()}),25000);
// ===== معالجة الرسائل =====
wss.on('connection',ws=>{ws.alive=true;ws.on('pong',()=>ws.alive=true);
ws.on('message',raw=>{const now=Date.now();ws.q=Math.min(15,(ws.q??15)+(now-(ws.lt||now))/100);ws.lt=now;if(ws.q<1)return;ws.q--;
let m;try{m=JSON.parse(raw)}catch(e){return}if(!m||typeof m.t!=='string')return;try{handle(ws,m)}catch(e){log('خطأ',e.message)}});
ws.on('close',()=>{const p=ws.p;if(p&&p.ws===ws){p.connected=false;p.ws=null;onDrop(ws.r,p)}})});
function handle(ws,m){
if(m.t==='create'||m.t==='join'){if(ws.p)return;const name=clean(m.name)||'لاعب',tok=String(m.token||'').slice(0,40);if(tok.length<8)return;let r,p;
if(m.t==='create'){if(rooms.size>=200)return send(ws,{t:'err',msg:'الخوادم ممتلئة'});r=mkRoom()}
else{r=rooms.get(String(m.room||'').toUpperCase());if(!r)return send(ws,{t:'err',code:'noroom',msg:'الغرفة غير موجودة'});p=r.players.find(x=>x.token===tok)}
if(p){if(p.ws&&p.ws!==ws)p.ws.close();p.ws=ws;p.connected=true;clearTimeout(p.dc);if(!r.host)r.host=p}
else{if(r.players.length>=MAXP)return send(ws,{t:'err',msg:'الغرفة ممتلئة'});p=addPlayer(r,{token:tok,name,ws});if(r.phase!=='lobby'){p.spec=true;p.alive=false}if(!r.host)r.host=p;ev(r,'انضم '+p.name+(p.spec?' (متفرج)':''))}
ws.p=p;ws.r=r;r.idle=null;return push(r)}
const p=ws.p,r=ws.r;if(!p||!r)return;const host=r.host===p;
switch(m.t){
case'ready':if(r.phase==='lobby'){p.ready=!p.ready;push(r)}break;
case'bot':if(host&&r.phase==='lobby'&&r.players.length<MAXP){addPlayer(r,{name:'بوت'+(r.n+1),bot:true,ready:true});push(r)}break;
case'kick':if(host&&r.phase==='lobby'){const t=r.players.find(x=>x.id===m.id);if(t&&t!==p){send(t.ws,{t:'err',code:'noroom',msg:'تم طردك من الغرفة'});if(t.ws)t.ws.p=null;remove(r,t)}}break;
case'set':if(host&&r.phase==='lobby'){const c=(v,a,b,d)=>Math.min(b,Math.max(a,+v||d));r.set={night:c(m.night,10,60,25),day:c(m.day,20,180,60),vote:c(m.vote,10,90,30),reveal:!!m.reveal};push(r)}break;
case'start':if(host&&r.phase==='lobby'){const pl=r.players.filter(x=>!x.spec);if(pl.length<MINP)return send(ws,{t:'err',msg:'نحتاج '+MINP+' لاعبين على الأقل'});
if(pl.some(x=>!x.ready&&x!==p&&!x.bot))return send(ws,{t:'err',msg:'ليس الجميع جاهزاً'});startGame(r)}break;
case'act':{const a=actType(r,p);if(!a)return;const t=targetsOf(r,p).find(x=>x.id===m.target);if(!t)return;r.acts[p.id]=t.id;
if(a==='check')send(ws,{t:'info',text:'🔍 '+t.name+(t.role==='mafia'?' مافيا!':' بريء.')});push(r);break}
case'vote':{if(r.phase!=='vote'||!p.alive||p.spec)return;if(m.target===null)r.votes[p.id]=null;else{const t=targetsOf(r,p).find(x=>x.id===m.target);if(!t)return;r.votes[p.id]=t.id}push(r);chk(r);break}
case'skip':if(r.phase==='day'&&p.alive&&!p.spec){r.skips.add(p.id);if(r.skips.size*2>alive(r).length)startVote(r);else push(r)}break;
case'chat':{const text=String(m.text||'').trim().slice(0,200),ch=chanOf(r,p),now=Date.now();if(!text||!ch)return;
if(URLRE.test(text))return send(ws,{t:'err',msg:'الروابط ممنوعة في الشات'});if(p.lt&&now-p.lt<700)return;if(text===p.last)return;p.lt=now;p.last=text;
r.players.forEach(x=>{if(ch==='all'||(ch==='mafia'&&x.role==='mafia')||(ch==='dead'&&(x.spec||!x.alive)))send(x.ws,{t:'chat',ch,from:p.name,text})});break}
case'again':if(host&&r.phase==='end')again(r);break;
case'leave':{ws.p=null;p.connected=false;p.ws=null;if(r.phase==='lobby')remove(r,p);else onDrop(r,p);break}}}
srv.listen(PORT,()=>{log('الخادم يعمل: http://localhost:'+PORT);Object.values(os.networkInterfaces()).flat().filter(i=>i.family==='IPv4'&&!i.internal).forEach(i=>log('من الجوال على نفس الشبكة: http://'+i.address+':'+PORT))});
