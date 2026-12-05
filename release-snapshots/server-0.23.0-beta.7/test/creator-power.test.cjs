'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),crypto=require('node:crypto');
const {createApp}=require('../src/app.cjs'),{openStore,identity,session,hash}=require('../src/store.cjs'),{act}=require('../src/admin-actions.cjs');
test('capabilities disable the incompatible 1.0 grant while keeping daily activation available',async t=>{
 const f=await fixture(t);
 for(const version of ['1.0.0','1.1.0-beta.1']){const response=await fetch(f.base+'/api/info',{headers:{'X-Zoigram-Version':version}});assert.equal(response.status,200);const info=await response.json();assert.equal(info.features.creatorPower,false,'The released 1.0 button must not request an incompatible GET grant');assert.equal(info.features.creatorPowerDaily,true,'The 1.1 controller negotiates the daily protocol independently');assert.equal(info.features.creatorGrants,true)}
 f.grant(true);assert.equal((await f.call('GET')).body.activationId,null);assert.equal(f.db.prepare('SELECT COUNT(*) n FROM creator_activations').get().n,0);
 const activation=await f.call('POST',{requestId:crypto.randomUUID()});assert.equal(activation.status,201);assert.equal(activation.body.durationRealSeconds,3600);assert.equal(activation.body.durationGameMinutes,undefined);assert.equal(activation.body.active,true);
});
async function fixture(t){
 let at=Date.now();const db=openStore(':memory:'),[owner,creator,player]=['owner','creator','player'].map(name=>{const p=identity(db,'local','creator-power-'+name);return {...p,...session(db,p.id)}}),errors=[];
 const app=createApp({db,origin:'https://zoigram.example',clock:()=>at,ownerProfileId:owner.id,onError:e=>errors.push(e)});await new Promise(r=>app.server.listen(0,'127.0.0.1',r));t.after(async()=>{await app.close();db.close();assert.deepEqual(errors,[])});const base='http://127.0.0.1:'+app.server.address().port;
 async function call(method='GET',body,user=creator,query=''){const r=await fetch(base+'/api/me/creator-power'+query,{method,headers:{...(user?{Authorization:'Bearer '+user.token}:{}),'Content-Type':'application/json'},body:body===undefined?undefined:JSON.stringify(body)});return {status:r.status,body:await r.json(),headers:r.headers}}
 function grant(value,expectedRevision=0){return act(db,{action:'set-creator',targetId:creator.id,creator:value,expectedRevision,reason:'Creator permission test'},{id:owner.id},'',owner.id)}return {db,owner,creator,player,call,grant,base,now:()=>at,advance:ms=>{at+=ms}};
}
test('Creator status is read-only and deliberately cannot satisfy the old unlimited grant contract',async t=>{
 const f=await fixture(t);assert.equal((await f.call()).status,403);f.grant(true);for(const user of [f.creator,f.owner]){const r=await f.call('GET',undefined,user);assert.equal(r.status,200);assert.equal(r.body.ready,true);assert.equal(r.body.activationId,null);assert.equal(r.body.active,false);assert.equal(r.body.profileId,user.id);assert.equal(r.body.durationRealSeconds,3600);assert.equal(r.body.durationGameMinutes,undefined);assert.equal(r.headers.get('cache-control'),'no-store')}
 assert.equal(f.db.prepare('SELECT COUNT(*) n FROM creator_activations').get().n,0);assert.equal((await f.call('GET',undefined,f.player)).status,403);
});
test('Creator activation is atomic, idempotent and persists one real hour with a 24 hour cooldown',async t=>{
 const f=await fixture(t);f.grant(true);const requestId=crypto.randomUUID(),[a,b]=await Promise.all([f.call('POST',{requestId}),f.call('POST',{requestId})]);assert.equal(a.body.activationId,b.body.activationId);assert.equal(a.body.activeUntil,f.now()+3600000);assert.equal(a.body.nextAvailableAt,f.now()+86400000);assert.equal(a.body.active,true);assert.equal(a.body.ready,false);assert.equal(f.db.prepare('SELECT COUNT(*) n FROM creator_activations').get().n,1);
 const cooldown=await f.call('POST',{requestId:crypto.randomUUID()});assert.equal(cooldown.status,409);assert.equal(cooldown.body.code,'creator_cooldown');assert.equal(cooldown.body.retryAfter,86400);assert.equal(f.db.prepare('SELECT COUNT(*) n FROM operational_errors').get().n,0);
 f.advance(3600000);assert.equal((await f.call()).body.active,false);const repeat=await f.call('POST',{requestId});assert.equal(repeat.body.activeUntil,a.body.activeUntil);assert.equal(repeat.body.nextAvailableAt,a.body.nextAvailableAt);assert.equal(repeat.body.active,false);assert.equal(repeat.body.ready,false);
 f.advance(23*3600000);assert.equal((await f.call()).body.ready,true);const again=await f.call('POST',{requestId:crypto.randomUUID()});assert.equal(again.status,201);assert.notEqual(again.body.activationId,a.body.activationId);assert.equal(again.body.activeUntil,f.now()+3600000);assert.equal((await f.call('POST',{requestId})).body.activeUntil,a.body.activeUntil);
});
test('competing different requests across sessions can consume only one daily activation',async t=>{
 const f=await fixture(t);f.grant(true);const otherSession={...f.creator,...session(f.db,f.creator.id)},results=await Promise.all([f.call('POST',{requestId:crypto.randomUUID()}),f.call('POST',{requestId:crypto.randomUUID()},otherSession)]);assert.deepEqual(results.map(r=>r.status).sort(),[201,409]);assert.equal(f.db.prepare('SELECT COUNT(*) n FROM creator_activations').get().n,1);
});
test('revoked Creator, expired sessions, forged input and another account cannot obtain a grant',async t=>{
 const f=await fixture(t);f.grant(true);const requestId=crypto.randomUUID();assert.equal((await f.call('POST',{requestId})).status,201);f.grant(false,1);assert.equal((await f.call('POST',{requestId})).status,403);assert.equal((await f.call()).status,403);f.grant(true,2);
 for(const extra of [{ability:'money'},{multiplier:100},{profileId:f.player.id},{durationRealSeconds:99999}])assert.equal((await f.call('POST',{requestId,...extra})).status,400);assert.equal((await f.call('GET',undefined,f.creator,'?ability=money')).status,400);assert.equal((await f.call('POST',{requestId},f.player)).status,403);
 f.db.prepare('UPDATE sessions SET expires_at=1 WHERE token_hash=?').run(hash(f.creator.token));assert.equal((await f.call('POST',{requestId})).status,401);assert.equal((await f.call('GET',undefined,null)).status,401);
});
test('Creator GET recovers the last own request ID after a lost reply without consuming or extending it',async t=>{
 const f=await fixture(t);f.grant(true);const requestId=crypto.randomUUID(),activation=(await f.call('POST',{requestId})).body;assert.equal(activation.requestId,requestId);
 f.advance(60000);const status=(await f.call()).body;assert.equal(status.requestId,requestId);assert.equal(status.activationId,activation.activationId);assert.equal(status.activeUntil,activation.activeUntil);assert.equal(status.nextAvailableAt,activation.nextAvailableAt);assert.equal(f.db.prepare('SELECT COUNT(*) n FROM creator_activations').get().n,1);
 const ownerStatus=(await f.call('GET',undefined,f.owner)).body;assert.equal(ownerStatus.requestId,null);assert.equal(ownerStatus.activationId,null);
 const retry=(await f.call('POST',{requestId})).body;assert.equal(retry.requestId,requestId);assert.equal(retry.activeUntil,status.activeUntil);
});
