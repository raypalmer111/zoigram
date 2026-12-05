'use strict';
// Exercise the shipped entry point across real process exits. No shared game
// sandbox, production data, in-memory store or injected account sessions.
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),net=require('node:net'),crypto=require('node:crypto');
const {spawn}=require('node:child_process'),{once}=require('node:events');
const entry=path.resolve(__dirname,'../src/main.cjs');
const delay=ms=>new Promise(resolve=>setTimeout(resolve,ms));
const secret=()=>crypto.randomBytes(24).toString('base64url');

async function fixture(t){
 const directory=fs.mkdtempSync(path.join(os.tmpdir(),'zoigram-auth-restart-'));
 const reservation=net.createServer();await new Promise(resolve=>reservation.listen(0,'127.0.0.1',resolve));
 const port=reservation.address().port;assert.notEqual(port,43911);await new Promise(resolve=>reservation.close(resolve));
 const origin='http://127.0.0.1:'+port;let child=null,ownerProfileId='',restarts=0;
 const logs=[];
 const request=(route,options={})=>{assert(route.startsWith('/')&&!route.startsWith('//'));return fetch(origin+route,{redirect:'manual',signal:AbortSignal.timeout(8000),...options})};
 const json=(route,body={},headers={})=>request(route,{method:'POST',headers:{'Content-Type':'application/json',...headers},body:JSON.stringify(body)});
 async function stop(){
  if(!child)return;const process=child;child=null;
  if(process.exitCode===null&&process.signalCode===null){const ended=once(process,'exit');process.kill();await ended}
 }
 async function start(){
  const stderr=[];child=spawn(process.execPath,[entry],{cwd:path.dirname(entry),windowsHide:true,stdio:['ignore','pipe','pipe'],env:{...process.env,HOST:'127.0.0.1',PORT:String(port),PUBLIC_ORIGIN:origin,DATA_DIR:directory,BACKUP_DIR:path.join(directory,'backups'),OWNER_PROFILE_ID:ownerProfileId,OWNER_STEAM_ID:'',TRUST_PROXY:''}});
  child.stdout.on('data',()=>{});child.stderr.on('data',b=>stderr.push(String(b)));logs.push(stderr);
  const until=Date.now()+15000;
  while(Date.now()<until){
   assert(child.exitCode===null&&child.signalCode===null,'The isolated server process must remain running');
   try{const response=await request('/health');if(response.status===200){const body=await response.json();assert.equal(body.version,require('../package.json').version);return}}catch(error){if(error.code==='ERR_ASSERTION')throw error}
   await delay(40);
  }
  throw Error('The isolated server did not start within 15 seconds');
 }
 const restart=async()=>{await stop();restarts++;await start()};
 t.after(async()=>{
  await stop();
  const target=fs.realpathSync(directory);assert.equal(path.dirname(target),fs.realpathSync(os.tmpdir()));assert.match(path.basename(target),/^zoigram-auth-restart-[A-Za-z0-9]+$/);
  fs.rmSync(target,{recursive:true,force:true,maxRetries:5,retryDelay:100});
  assert(!logs.flat().some(line=>line.includes('[Zoigram]')),'No unhandled application error may be logged');
 });
 await start();
 async function browser(mode='login'){
  const response=await json('/api/auth/device');assert.equal(response.status,201);const device=await response.json();
  assert.equal(new URL(device.verificationUrl).origin,origin);
  const page=await request('/connect?code='+device.userCode+'&mode='+mode),html=await page.text();assert.equal(page.status,200);assert.equal(page.headers.get('content-language'),'en');
  const match=html.match(/name="csrf" value="([^"]+)"/);assert(match,'An account form must contain a CSRF token');
  return {device,cookie:page.headers.getSetCookie()[0].split(';')[0],csrf:match[1]};
 }
 const submit=(flow,action,values)=>request('/account/'+action,{method:'POST',headers:{Origin:origin,Cookie:flow.cookie,'Content-Type':'application/x-www-form-urlencoded'},body:new URLSearchParams({csrf:flow.csrf,...values})});
 const poll=flow=>json('/api/auth/poll',{deviceToken:flow.device.deviceToken});
 async function access(flow){const response=await poll(flow);assert.equal(response.status,200);const value=await response.json();assert.equal(value.status,'complete');assert.equal(typeof value.profile.id,'string');return value}
 async function me(token,status=200){const response=await request('/api/me',{headers:{Authorization:'Bearer '+token}});assert.equal(response.status,status);return response.json()}
 const recovery=html=>{const result=html.match(/class="recovery">([a-f0-9-]+)</);assert(result,'A successful credential change must issue a recovery code');return result[1]};
 async function register(){
  const login='qa_'+crypto.randomBytes(8).toString('hex'),password=secret(),flow=await browser('register');
  const response=await submit(flow,'register',{login,password});assert.equal(response.status,200);const code=recovery(await response.text());
  return {login,password,recovery:code,flow,access:await access(flow)};
 }
 return {origin,request,json,browser,submit,poll,access,me,recovery,register,restart,setOwner:id=>{ownerProfileId=id},get restarts(){return restarts}};
}

test('registration, an open browser form and an approved device login survive separate server process restarts',async t=>{
 const f=await fixture(t),account=await f.register(),id=account.access.profile.id;
 const waiting=await f.browser();assert.equal((await(await f.poll(waiting)).json()).status,'pending');
 await f.restart();assert.equal((await f.me(account.access.token)).profile.id,id);
 assert.equal((await f.submit(waiting,'login',{login:account.login.toUpperCase(),password:account.password})).status,200);
 await f.restart();const next=await f.access(waiting);
 assert.equal(next.profile.id,id);assert.notEqual(next.token,account.access.token);
 assert.equal((await f.me(next.token)).profile.id,id);assert.equal((await f.poll(waiting)).status,410);
 await f.restart();assert.equal((await f.me(next.token)).profile.id,id);assert.equal((await f.me(account.access.token)).profile.id,id);
 assert.equal(f.restarts,3);
});

test('recovery after process restart rotates credentials and persistently revokes game, moderator and approved device access',async t=>{
 const f=await fixture(t),account=await f.register(),id=account.access.profile.id,nextPassword=secret();
 f.setOwner(id);await f.restart();
 const admin=await f.json('/admin/auth/password',{login:account.login,password:account.password},{Origin:f.origin});
 assert.equal(admin.status,200);const adminCookie=admin.headers.getSetCookie()[0].split(';')[0];
 const adminState=()=>f.request('/admin/api/session',{headers:{Cookie:adminCookie}}).then(response=>response.json());assert.equal((await adminState()).authenticated,true);
 const secondary=await f.browser();assert.equal((await f.submit(secondary,'login',{login:account.login,password:account.password})).status,200);const second=await f.access(secondary);
 const approved=await f.browser();assert.equal((await f.submit(approved,'login',{login:account.login,password:account.password})).status,200);
 const ticketResponse=await f.json('/api/me/account-access',{}, {Authorization:'Bearer '+account.access.token});assert.equal(ticketResponse.status,201);const ticket=new URL((await ticketResponse.json()).url);
 const restore=await f.browser('recover');await f.restart();
 const reset=await f.submit(restore,'recover',{login:account.login,password:nextPassword,recovery:account.recovery});assert.equal(reset.status,200);const nextCode=f.recovery(await reset.text());assert.notEqual(nextCode,account.recovery);
 await f.me(account.access.token,401);await f.me(second.token,401);assert.equal((await adminState()).authenticated,false);assert.equal((await f.poll(approved)).status,410);
 assert.equal((await f.request('/account/ticket',{method:'POST',headers:{Origin:ticket.origin,Authorization:'Account '+ticket.hash.slice(1)}})).status,410);
 await f.restart();const restored=await f.access(restore);assert.equal(restored.profile.id,id);assert.equal((await f.me(restored.token)).profile.id,id);
 await f.me(account.access.token,401);await f.me(second.token,401);assert.equal((await adminState()).authenticated,false);
 const login=await f.browser();assert.equal((await f.submit(login,'login',{login:account.login,password:account.password})).status,401);assert.equal((await f.submit(login,'login',{login:account.login,password:nextPassword})).status,200);
 const latest=await f.access(login);assert.equal(latest.profile.id,id);
 const oldCode=await f.browser('recover');assert.equal((await f.submit(oldCode,'recover',{login:account.login,password:secret(),recovery:account.recovery})).status,401);
 const again=await f.submit(oldCode,'recover',{login:account.login,password:secret(),recovery:nextCode.toUpperCase().replace(/-/g,' ')});assert.equal(again.status,200);
 const final=await f.access(oldCode);assert.equal(final.profile.id,id);await f.me(restored.token,401);await f.me(latest.token,401);
 assert.equal(f.restarts,3);
});
