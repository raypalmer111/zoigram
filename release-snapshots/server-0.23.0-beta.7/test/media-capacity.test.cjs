'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),crypto=require('node:crypto'),sharp=require('sharp');
const {hasCapacity}=require('../src/media-capacity.cjs');
const {createApp}=require('../src/app.cjs'),{identity,session}=require('../src/store.cjs');

test('budget accounts for existing snapshots, rotation and the actual available filesystem(s)',()=>{
 const state={databaseBytes:100000,data:{dev:1,free:200000},backups:{dev:1,free:200000},retained:[100000,100000,100000]};
 assert.equal(hasCapacity(state,1000,0,3,20000),true);
 assert.equal(hasCapacity({...state,retained:[]},1000,0,3,20000),false);
 assert.equal(hasCapacity({...state,retained:[500000,80000,1000]},1000,0,3,20000),false);
 assert.equal(hasCapacity(state,1000,100000,3,20000),false);
 const split={...state,data:{dev:1,free:60000},backups:{dev:2,free:180000}};
 assert.equal(hasCapacity(split,1000,0,3,20000),true);
 assert.equal(hasCapacity({...split,backups:{dev:2,free:125000}},1000,0,3,20000),false);
 assert.equal(hasCapacity({...split,data:{dev:1,free:30000}},1000,0,3,20000),false);
});

test('disk pressure gates additive media and multipart writes but allows smaller edits, deletion and reads',async t=>{
 const directory=fs.mkdtempSync(path.join(os.tmpdir(),'zoigram-capacity-'));
 const options={database:path.join(directory,'zoigram.sqlite'),backupDirectory:path.join(directory,'future','snapshots'),origin:'http://127.0.0.1'};
 let app=createApp({...options,mediaCapacity:{reserve:0}}),base;
 const user=identity(app.db,'capacity','owner'),auth='Bearer '+session(app.db,user.id).token;
 async function listen(){await new Promise(r=>app.server.listen(0,'127.0.0.1',r));base='http://127.0.0.1:'+app.server.address().port;}
 async function call(method,url,body,access=auth){
  const res=await fetch(base+url,{method,headers:{'Content-Type':'application/json',Authorization:access},body:body===undefined?undefined:JSON.stringify(body)});
  return {status:res.status,body:await res.json()};
 }
 t.after(async()=>{await app.close();fs.rmSync(directory,{recursive:true});});
 await listen();
 const image=async n=>(await sharp(crypto.randomBytes(n*n*3),{raw:{width:n,height:n,channels:3}}).png().toBuffer()).toString('base64');
 const small=await image(64),large=await image(512),request=imageBase64=>({requestId:crypto.randomUUID(),caption:'Fixture',imageBase64});
 const original=await call('POST','/api/posts',request(small));assert.equal(original.status,201);
 const shrink=await call('POST','/api/posts',request(large));assert.equal(shrink.status,201);
 const staged=crypto.randomUUID();assert.equal((await call('POST','/api/uploads',{requestId:staged,count:1,caption:'staged'})).status,200);
 assert.equal((await call('PUT','/api/uploads/'+staged+'/0',{imageBase64:small})).status,200);
 await app.close();
 app=createApp({...options,ownerProfileId:user.id,mediaCapacity:{reserve:Number.MAX_SAFE_INTEGER}});
 await listen();
 for(const route of ['/api/posts','/api/stories'])assert.equal((await call('POST',route,request(small))).status,507,route);
 const part=crypto.randomUUID();assert.equal((await call('POST','/api/uploads',{requestId:part,count:1,caption:'part'})).status,200);
 assert.equal((await call('PUT','/api/uploads/'+part+'/0',{imageBase64:small})).status,507);
 assert.equal((await call('POST','/api/uploads/'+staged+'/complete',{})).status,507);
 assert.equal(app.db.prepare('select count(*) n from upload_parts').get().n,1);
 const ticket=async(url,params)=>{const r=await call('POST',url,params);assert.equal(r.status,201);return new URL(r.body.uploadUrl).hash.slice(1);};
 const avatar=await ticket('/api/me/avatar-upload',{});
 assert.equal((await call('PUT','/api/avatar-upload',{imageBase64:small},'Avatar '+avatar)).status,507);
 for(const [post,photo,want] of [[original,large,507],[shrink,small,200]]){
  const key=await ticket('/api/posts/'+post.body.post.id+'/photo-edit',{photoIndex:0,expectedVersion:0});
  assert.equal((await call('PUT','/api/photo-edit',{imageBase64:photo},'PhotoEdit '+key)).status,want);
 }
 assert.equal((await call('GET','/api/me')).status,200);
 assert.equal((await call('DELETE','/api/posts/'+original.body.post.id)).status,200);
});
