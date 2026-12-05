'use strict';

const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {createApp}=require('../src/app.cjs');
const {openStore,identity,session}=require('../src/store.cjs');

async function fixture(t){
 let at=Date.now();
 const app=createApp({database:':memory:',origin:'http://127.0.0.1',clock:()=>at});
 await new Promise(resolve=>app.server.listen(0,'127.0.0.1',resolve));
 t.after(()=>app.close());
 const users=['one','two','three'].map(name=>{const p=identity(app.db,'presence',name);return {...p,...session(app.db,p.id)}});
 const base='http://127.0.0.1:'+app.server.address().port;
 async function call(method,route,token=users[0].token,body){
  const response=await fetch(base+route,{method,headers:{...(token?{Authorization:'Bearer '+token}:{}),...(body===undefined?{}:{'Content-Type':'application/json'})},body:body===undefined?undefined:JSON.stringify(body)});
  return {status:response.status,body:await response.json()};
 }
 return {app,users,call,advance:ms=>{at+=ms},time:()=>at};
}

test('presence is session-scoped, expires after two minutes and writes last seen at most once per minute',async t=>{
 const f=await fixture(t),[one,two]=f.users,second=session(f.app.db,one.id);
 assert.equal((await f.call('GET','/api/info',null)).body.features.presence,true);
 assert.equal((await f.call('GET','/api/presence?ids='+one.id,null)).status,401);
 assert.equal((await f.call('POST','/api/presence/heartbeat',one.token,{})).status,200);
 const first=f.app.db.prepare('SELECT last_seen_at FROM profiles WHERE id=?').get(one.id).last_seen_at;
 assert.equal(first,f.time());
 let row=(await f.call('GET','/api/presence?ids='+one.id+','+two.id)).body.items;
 assert.equal(row[0].online,true);assert.equal(row[0].visible,true);assert.equal(row[0].lastSeenAt,Math.floor(first/60000)*60000);
 assert.equal(row[1].online,false);assert.equal(row[1].lastSeenAt,null);
 f.advance(30000);
 assert.equal((await f.call('POST','/api/presence/heartbeat',second.token,{})).status,200);
 assert.equal(f.app.db.prepare('SELECT last_seen_at FROM profiles WHERE id=?').get(one.id).last_seen_at,first);
 assert.equal((await f.call('DELETE','/api/presence',one.token)).status,200);
 assert.equal((await f.call('GET','/api/presence?ids='+one.id)).body.items[0].online,true,'Other open session remains online');
 f.advance(31000);
 assert.equal((await f.call('POST','/api/presence/heartbeat',second.token,{})).status,200);
 const updated=f.app.db.prepare('SELECT last_seen_at FROM profiles WHERE id=?').get(one.id).last_seen_at;
 assert.equal(updated,f.time());
 assert.equal((await f.call('DELETE','/api/session',second.token)).status,200);
 assert.equal((await f.call('GET','/api/presence?ids='+one.id)).body.items[0].online,false);
 assert.equal((await f.call('POST','/api/presence/heartbeat',one.token,{})).status,200);
 f.advance(120000);
 assert.equal((await f.call('GET','/api/presence?ids='+one.id)).body.items[0].online,false);
});

test('visibility opt-out hides status and last seen; blocked, banned and missing IDs look equally unavailable',async t=>{
 const f=await fixture(t),[one,two,three]=f.users,missing='00000000-0000-0000-0000-000000000000';
 await f.call('POST','/api/presence/heartbeat',one.token,{});
 await f.call('POST','/api/presence/heartbeat',two.token,{});
 assert.deepEqual((await f.call('GET','/api/me/presence',one.token)).body,{visible:true,lastSeenAt:f.time()});
 assert.equal((await f.call('PUT','/api/me/presence',one.token,{visible:false})).body.visible,false);
 f.advance(61000);
 await f.call('POST','/api/presence/heartbeat',one.token,{});
 const privateRow=(await f.call('GET','/api/presence?ids='+one.id,two.token)).body.items[0];
 assert.deepEqual(privateRow,{id:one.id,online:false,lastSeenAt:null,visible:false});
 assert.equal((await f.call('GET','/api/me/presence',one.token)).body.lastSeenAt,f.time(),'Owner retains internal last seen');
 f.app.db.prepare('INSERT INTO blocks(blocker_id,blocked_id) VALUES(?,?)').run(one.id,three.id);
 f.app.db.prepare('UPDATE profiles SET banned=1 WHERE id=?').run(two.id);
 const unavailable=(await f.call('GET','/api/presence?ids='+two.id+','+three.id+','+missing,one.token)).body.items;
 for(const row of unavailable)assert.deepEqual({...row,id:missing},{id:missing,online:false,lastSeenAt:null,visible:false});
 const enabled=(await f.call('PUT','/api/me/presence',one.token,{visible:true})).body;
 assert.equal(enabled.visible,true);assert.equal(enabled.lastSeenAt,f.time());
 assert.equal((await f.call('GET','/api/presence?ids='+one.id,one.token)).body.items[0].online,true);
});

test('looking up one profile does not validate unrelated online sessions',t=>{
 const db=openStore(':memory:');t.after(()=>db.close());
 const people=['viewer','shown','unrelated'].map(name=>identity(db,'presence-query',name));
 for(const p of people)session(db,p.id);
 const live=db.prepare('SELECT * FROM sessions').all();
 const reads=[];
 const observed={prepare(sql){
  const statement=db.prepare(sql);
  return {
   run:(...args)=>statement.run(...args),
   all:(...args)=>{reads.push(args);return statement.all(...args);},
   get:(...args)=>{reads.push(args);return statement.get(...args);}
  };
 }};
 const presence=require('../src/presence.cjs').createPresence({db:observed,blocked:()=>false});
 for(const s of live)presence.heartbeat(s);
 reads.length=0;
 assert.equal(presence.lookup(people[0].id,[people[1].id]).items[0].online,true);
 const unrelated=live.find(s=>s.profile_id===people[2].id);
 assert(!reads.flat().includes(unrelated.id),'lookup read a session for an unrelated profile');
});

test('presence validates bounded batch and visibility input without changing the account',async t=>{
 const f=await fixture(t),[one]=f.users;
 assert.equal((await f.call('GET','/api/presence?ids='+one.id+',bad')).status,400);
 assert.equal((await f.call('GET','/api/presence?ids='+Array(51).fill(one.id).join(','))).status,400);
 assert.equal((await f.call('PUT','/api/me/presence',one.token,{visible:'false'})).status,400);
 assert.equal((await f.call('POST','/api/presence/heartbeat',one.token,{ip:'1.2.3.4'})).status,400);
 assert.equal((await f.call('GET','/api/me/presence',one.token)).body.visible,true);
 assert.equal(f.app.db.prepare('SELECT last_seen_at FROM profiles WHERE id=?').get(one.id).last_seen_at,null);
});

test('heartbeat renews a live legacy session to thirty days at most once per day and never revives expiry',async t=>{
 const f=await fixture(t),[one]=f.users;
 f.app.db.prepare('UPDATE sessions SET expires_at=? WHERE profile_id=?').run(f.time()+7*86400000,one.id);
 const first=await f.call('POST','/api/presence/heartbeat',one.token,{});
 assert.equal(first.status,200);assert.equal(first.body.expiresAt,f.time()+30*86400000);
 f.advance(3600000);
 const withinDay=await f.call('POST','/api/presence/heartbeat',one.token,{});
 assert.equal(withinDay.body.expiresAt,first.body.expiresAt);
 f.advance(23*3600000+1);
 const nextDay=await f.call('POST','/api/presence/heartbeat',one.token,{});
 assert.equal(nextDay.body.expiresAt,f.time()+30*86400000);
 f.app.db.prepare('UPDATE sessions SET expires_at=? WHERE profile_id=?').run(f.time()-1,one.id);
 assert.equal((await f.call('POST','/api/presence/heartbeat',one.token,{})).status,401);
 assert.equal(f.app.db.prepare('SELECT expires_at FROM sessions WHERE profile_id=?').get(one.id).expires_at,f.time()-1);
});

test('schema 13 upgrades presence columns in place and preserves existing profiles',t=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'zoigram-presence-upgrade-'));
 t.after(()=>{const target=path.resolve(root),prefix=path.resolve(os.tmpdir())+path.sep+'zoigram-presence-upgrade-';assert(target.startsWith(prefix));fs.rmSync(target,{recursive:true,force:true})});
 const file=path.join(root,'data.sqlite');let db=openStore(file);
 const p=identity(db,'presence-upgrade','old');
 db.exec('ALTER TABLE profiles DROP COLUMN last_seen_at; ALTER TABLE profiles DROP COLUMN presence_visible; PRAGMA user_version=13');db.close();
 db=openStore(file);try{const row=db.prepare('SELECT id,presence_visible,last_seen_at FROM profiles WHERE id=?').get(p.id);assert.equal(row.id,p.id);assert.equal(row.presence_visible,1);assert.equal(row.last_seen_at,null);assert.equal(db.prepare('PRAGMA user_version').get().user_version,14);assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(),[])}finally{db.close()}
});
