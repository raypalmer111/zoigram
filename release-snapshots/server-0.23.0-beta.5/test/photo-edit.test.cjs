'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),crypto=require('node:crypto'),http=require('node:http'),sharp=require('sharp'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {createApp}=require('../src/app.cjs'),{identity,session,hash,openStore}=require('../src/store.cjs'),Albums=require('../src/albums.cjs'),{usedBytes}=require('../src/community.cjs');
const {createBackup,restoreBackup}=require('../src/backups.cjs');
const barrier=()=>{let resolve;const promise=new Promise(r=>resolve=r);return {promise,resolve};};
async function until(predicate){const deadline=Date.now()+3000;while(!predicate()){assert(Date.now()<deadline,'Request did not reach the expected phase');await new Promise(r=>setTimeout(r,5));}}
async function fixture(t,options={}){
 let at=Date.now();const ownerId=crypto.randomUUID(),errors=[],secret=Buffer.alloc(32,6),app=createApp({database:':memory:',origin:'http://127.0.0.1',secret,ownerProfileId:ownerId,clock:()=>at,onError:error=>errors.push(error),...options}),clients=[];
 app.db.prepare('INSERT INTO profiles(id,provider,subject,username,display_name,created_at) VALUES(?,?,?,?,?,?)').run(ownerId,'photo-edit-test',ownerId,'owner_'+ownerId.replaceAll('-','').slice(0,12),'Owner',at);
 const owner=app.db.prepare('SELECT * FROM profiles WHERE id=?').get(ownerId),reader=identity(app.db,'photo-edit-test','reader'),users=[owner,reader].map(p=>({...p,...session(app.db,p.id)}));
 await new Promise(r=>app.server.listen(0,'127.0.0.1',r));const port=app.server.address().port,base='http://127.0.0.1:'+port;
 t.after(async()=>{clients.forEach(c=>c.destroy());app.server.closeAllConnections();await app.close();assert.deepEqual(errors,[]);});
 const images=await Promise.all(['#fa2040','#3060f8','#48ce88'].map((background,i)=>sharp({create:{width:128+i*32,height:96+i*16,channels:3,background}}).png().toBuffer().then(b=>b.toString('base64'))));
 async function call(method,route,body,auth='Bearer '+users[0].token){const u=new URL(route,base),r=await fetch(base+u.pathname+u.search,{method,headers:{'Content-Type':'application/json',...(auth?{Authorization:auth}:{})},body:body===undefined?undefined:JSON.stringify(body)});return {status:r.status,headers:r.headers,body:r.headers.get('content-type')?.includes('json')?await r.json():Buffer.from(await r.arrayBuffer())};}
 async function post(count=1){const r=await call('POST','/api/posts',{requestId:crypto.randomUUID(),caption:'Original #moment',imagesBase64:images.slice(0,count),location:{mapId:'Dowon',siteId:'park',name:'Park'}});assert.equal(r.status,201);return r.body.post;}
 async function ticket(postId,photoIndex=0,expectedVersion=0){const r=await call('POST','/api/posts/'+postId+'/photo-edit',{photoIndex,expectedVersion});assert.equal(r.status,201);return {...r.body,token:new URL(r.body.uploadUrl).hash.slice(1),auth:'PhotoEdit '+new URL(r.body.uploadUrl).hash.slice(1)};}
 function stream(method,route,body,auth,claimedLength){const received=barrier(),done=barrier(),id=crypto.randomUUID(),bytes=Buffer.from(JSON.stringify(body));
  const listener=req=>{if(req.headers['x-test-request']===id){app.server.off('request',listener);received.resolve(req);}};app.server.on('request',listener);
  const client=http.request({hostname:'127.0.0.1',port,path:route,method,headers:{Authorization:auth,'Content-Type':'application/json','Content-Length':claimedLength||bytes.length,'X-Test-Request':id}},res=>{const chunks=[];res.on('data',x=>chunks.push(x));res.on('end',()=>done.resolve({status:res.statusCode,body:JSON.parse(Buffer.concat(chunks).toString())}));res.on('error',error=>done.resolve({error}));});
  client.on('error',error=>done.resolve({error}));client.setTimeout(5000,()=>client.destroy(Error('Request timed out')));clients.push(client);client.write(bytes.subarray(0,1));return {client,bytes,incoming:received.promise,outcome:done.promise};
 }
 return {app,db:app.db,users,images,call,post,ticket,stream,secret,advance:ms=>at+=ms,now:()=>at};
}

test('photo replacement keeps the post, all social relationships and original creation identity',async t=>{
 const f=await fixture(t),post=await f.post(3),other='Bearer '+f.users[1].token;
 assert.equal(post.mediaVersion,0);assert.equal((await f.call('GET','/api/info')).body.features.photoReplacement,true);
 await f.call('PUT','/api/posts/'+post.id+'/like',{},other);await f.call('POST','/api/posts/'+post.id+'/comments',{requestId:crypto.randomUUID(),text:'Keep this comment'},other);
 await f.call('PUT','/api/posts/'+post.id+'/save',{},other);await f.call('PUT','/api/posts/'+post.id+'/pin',{});
 const collection=(await f.call('POST','/api/collections',{name:'Keep'})).body.collection;await f.call('PUT','/api/collections/'+collection.id+'/posts/'+post.id,{});
 const tables=['likes','comments','bookmarks','pinned_posts','collection_posts','notifications','mood_claims','post_locations','post_hashtags'];
 const before=Object.fromEntries(tables.map(table=>[table,f.db.prepare('SELECT * FROM '+table).all()])),original=f.db.prepare('SELECT * FROM posts WHERE id=?').get(post.id),unchanged=f.db.prepare('SELECT * FROM post_photos WHERE post_id=? AND position=2').get(post.id);
 const link=await f.ticket(post.id,1),response=await f.call('PUT','/api/photo-edit',{imageBase64:f.images[2]},link.auth);
 assert.equal(response.status,200);assert.equal(response.body.mediaVersion,1);const changed=response.body.post;
 for(const field of ['id','caption','createdAt','location','width','height'])assert.deepEqual(changed[field],post[field]);
 assert.equal(changed.likes,1);assert.equal(changed.comments,1);assert.equal(changed.pinned,true);assert.equal(changed.saved,true);assert.equal(changed.photos.length,3);assert.equal(changed.photos[1].width,192);
 for(const table of tables)assert.deepEqual(f.db.prepare('SELECT * FROM '+table).all(),before[table]);
 assert.deepEqual(f.db.prepare('SELECT * FROM post_photos WHERE post_id=? AND position=2').get(post.id),unchanged);
 const row=f.db.prepare('SELECT * FROM posts WHERE id=?').get(post.id),extras=f.db.prepare('SELECT SUM(bytes) n FROM post_photos WHERE post_id=?').get(post.id).n;
 assert.equal(row.bytes,row.image.length+row.thumbnail.length+extras);assert.equal(row.payload_hash,original.payload_hash);assert.deepEqual(row.image,original.image);
 const coverLink=await f.ticket(post.id,0,1),cover=(await f.call('PUT','/api/photo-edit',{imageBase64:f.images[1]},coverLink.auth)).body.post;
 assert.equal(cover.mediaVersion,2);assert.equal(cover.width,160);assert.equal(cover.height,112);assert.equal((await sharp((await f.call('GET',cover.imageUrl,undefined,null)).body).metadata()).width,160);
 assert.equal(f.db.prepare('SELECT COUNT(*) n FROM posts').get().n,1);assert.deepEqual(f.db.prepare('PRAGMA foreign_key_check').all(),[]);
});

test('only the owner may issue a narrowly scoped token with a valid photo index and revision',async t=>{
 const f=await fixture(t),post=await f.post(),route='/api/posts/'+post.id+'/photo-edit';
 assert.equal((await f.call('POST',route,{photoIndex:0,expectedVersion:0},null)).status,401);
 assert.equal((await f.call('POST',route,{photoIndex:0,expectedVersion:0},'Bearer '+f.users[1].token)).status,403);
 for(const body of [{photoIndex:1,expectedVersion:0},{photoIndex:-1,expectedVersion:0},{photoIndex:'0',expectedVersion:0},{photoIndex:0,expectedVersion:'0'},{photoIndex:0,expectedVersion:0,caption:'change'},{}])assert.equal((await f.call('POST',route,body)).status,400);
 assert.equal((await f.call('POST',route,{photoIndex:0,expectedVersion:1})).body.code,'photo_edit_conflict');
 const link=await f.ticket(post.id);assert.match(link.token,/^[A-Za-z0-9_-]{43}$/);assert.equal(link.serverTime,f.now());assert.equal(link.expiresAt-link.serverTime,600000);
 const stored=f.db.prepare('SELECT * FROM photo_edit_tokens').get();assert.equal(stored.token_hash,hash(link.token));assert(!JSON.stringify(stored).includes(link.token));
 assert.equal((await f.call('GET','/api/me',undefined,link.auth)).status,401);assert.equal((await f.call('GET','/api/photo-edit')).status,403);
 f.advance(1000);
 const info=await f.call('GET','/api/photo-edit',undefined,link.auth);assert.equal(info.status,200);assert.equal(info.body.serverTime,f.now());assert.equal(info.body.expiresAt,link.expiresAt);assert.equal(info.body.expiresAt-info.body.serverTime,599000);assert.equal(info.body.completed,false);assert.equal(info.body.photoIndex,0);assert.deepEqual(info.body.limits,{imageBytes:8388608,sourceBytes:67108864});
 const denied=f.stream('PUT','/api/photo-edit',{imageBase64:f.images[0]},'PhotoEdit '+'x'.repeat(43),90*1024*1024);
 assert.equal((await denied.outcome).status,403,'must reject the scope before waiting for a huge body');
});

test('photo-edit server time bounds a short-lived session without relying on the client clock',async t=>{
 const f=await fixture(t),post=await f.post();f.db.prepare('UPDATE sessions SET expires_at=? WHERE profile_id=?').run(f.now()+45000,f.users[0].id);
 const link=await f.ticket(post.id);assert.equal(link.serverTime,f.now());assert.equal(link.expiresAt-link.serverTime,45000);
 f.advance(10000);const metadata=await f.call('GET','/api/photo-edit',undefined,link.auth);
 assert.equal(metadata.status,200);assert.equal(metadata.body.serverTime,f.now());assert.equal(metadata.body.expiresAt,link.expiresAt);assert.equal(metadata.body.expiresAt-metadata.body.serverTime,35000);
});

test('configured owner permission is server-derived; ordinary and Creator users cannot replace even their own photos',async t=>{
 const f=await fixture(t),ownerPost=await f.post(),readerAuth='Bearer '+f.users[1].token;
 const readerPost=(await f.call('POST','/api/posts',{requestId:crypto.randomUUID(),caption:'Reader photo',imageBase64:f.images[0]},readerAuth)).body.post;
 assert.equal((await f.call('GET','/api/me')).body.profile.canReplacePhotos,true);
 const edited=await f.call('PATCH','/api/me',{displayName:'Owner renamed',bio:'Same account'});assert.equal(edited.body.profile.canReplacePhotos,true);
 const device=(await f.call('POST','/api/auth/device',{},null)).body;f.db.prepare('UPDATE devices SET profile_id=? WHERE secret_hash=?').run(f.users[0].id,hash(device.deviceToken));
 const login=await f.call('POST','/api/auth/poll',{deviceToken:device.deviceToken},null);assert.equal(login.body.status,'complete');assert.equal(login.body.profile.canReplacePhotos,true);
 assert.equal((await f.call('GET','/api/me',undefined,readerAuth)).body.profile.canReplacePhotos,false);
 assert.equal((await f.call('GET','/api/profiles/'+f.users[0].id,undefined,readerAuth)).body.profile.canReplacePhotos,false);
 assert.equal(ownerPost.author.canReplacePhotos,true);assert.equal(readerPost.author.canReplacePhotos,false);
 for(const body of [{photoIndex:0,expectedVersion:0},{photoIndex:0,expectedVersion:0,canReplacePhotos:true,ownerProfileId:f.users[1].id,creator:true}]){
  const response=await f.call('POST','/api/posts/'+readerPost.id+'/photo-edit',body,readerAuth);assert.equal(response.status,403);assert.equal(response.body.code,'photo_edit_forbidden');
 }
 f.db.prepare('INSERT INTO creator_grants VALUES(?,?,?,?)').run(f.users[1].id,1,1,f.now());
 f.db.prepare('INSERT INTO profile_verifications VALUES(?,?,?,?)').run(f.users[1].id,1,1,f.now());
 f.db.prepare('UPDATE profiles SET display_name=? WHERE id=?').run('Owner',f.users[1].id);
 const creator=(await f.call('GET','/api/me',undefined,readerAuth)).body.profile;assert.equal(creator.creator,true);assert.equal(creator.verified,true);assert.equal(creator.canReplacePhotos,false);
 assert.equal((await f.call('POST','/api/posts/'+readerPost.id+'/photo-edit',{photoIndex:0,expectedVersion:0},readerAuth)).body.code,'photo_edit_forbidden');
 assert.equal((await f.call('POST','/api/posts/'+readerPost.id+'/photo-edit',{photoIndex:0,expectedVersion:0})).status,403,'configured owner still cannot replace someone else\'s photo');
 const held=f.stream('POST','/api/posts/'+readerPost.id+'/photo-edit',{photoIndex:0,expectedVersion:0},readerAuth,90*1024*1024);
 assert.equal((await held.outcome).status,403,'owner authorization runs before reading an oversized body');
 assert.equal(f.db.prepare('SELECT COUNT(*) n FROM photo_edit_tokens').get().n,0);
});

test('without a configured Zoigram owner nobody receives photo replacement permission',async t=>{
 const f=await fixture(t,{ownerProfileId:''}),post=await f.post();
 assert.equal((await f.call('GET','/api/me')).body.profile.canReplacePhotos,false);
 assert.equal((await f.call('GET','/api/info')).body.features.photoReplacement,true,'feature support is distinct from account permission');
 const response=await f.call('POST','/api/posts/'+post.id+'/photo-edit',{photoIndex:0,expectedVersion:0});assert.equal(response.status,403);assert.equal(response.body.code,'photo_edit_forbidden');
});

test('changing configured owner invalidates already-issued capabilities, including completed links',async t=>{
 const db=openStore(':memory:'),f=await fixture(t,{db}),post=await f.post(),pending=await f.ticket(post.id),completed=await f.ticket(post.id);
 await f.call('PUT','/api/photo-edit',{imageBase64:f.images[1]},completed.auth);await f.app.close();
 const options={db,origin:'http://127.0.0.1',ownerProfileId:f.users[1].id,clock:f.now},app=createApp(options);
 // The app captures the trusted option value, rather than retaining mutable config.
 options.ownerProfileId=f.users[0].id;
 await new Promise(r=>app.server.listen(0,'127.0.0.1',r));const base='http://127.0.0.1:'+app.server.address().port;
 try{
  for(const link of [pending,completed])for(const method of ['GET','PUT']){
   const response=await fetch(base+'/api/photo-edit',{method,headers:{Authorization:link.auth,'Content-Type':'application/json'},...(method==='PUT'?{body:JSON.stringify({imageBase64:f.images[1]})}:{})});
   assert.equal(response.status,403);assert.equal((await response.json()).code,'photo_edit_forbidden');
  }
  for(const [user,allowed] of [[f.users[0],false],[f.users[1],true]]){const response=await fetch(base+'/api/me',{headers:{Authorization:'Bearer '+user.token}});assert.equal((await response.json()).profile.canReplacePhotos,allowed);}
  assert.equal(db.prepare('SELECT revision FROM post_media').get().revision,1);
 }finally{await app.close();db.close();}
});

test('same-token retries are idempotent, changed content conflicts, and old retry cannot undo a later edit',async t=>{
 const f=await fixture(t),post=await f.post(),link=await f.ticket(post.id),body={imageBase64:f.images[1]};
 const results=await Promise.all([f.call('PUT','/api/photo-edit',body,link.auth),f.call('PUT','/api/photo-edit',body,link.auth)]);
 assert.deepEqual(results.map(r=>r.status),[200,200]);assert.deepEqual(results.map(r=>r.body.mediaVersion),[1,1]);assert.equal(f.db.prepare('SELECT revision FROM post_media').get().revision,1);
 assert.equal((await f.call('GET','/api/photo-edit',undefined,link.auth)).body.completed,true);
 assert.equal((await f.call('PUT','/api/photo-edit',{imageBase64:f.images[2]},link.auth)).body.code,'photo_edit_reused');
 const second=await f.ticket(post.id,0,1);assert.equal((await f.call('PUT','/api/photo-edit',{imageBase64:f.images[2]},second.auth)).body.mediaVersion,2);
 const current=Buffer.from(f.db.prepare('SELECT image FROM posts WHERE id=?').get(post.id).image),replay=await f.call('PUT','/api/photo-edit',body,link.auth);
 assert.equal(replay.status,200);assert.equal(replay.body.repeated,true);assert.equal(replay.body.mediaVersion,2);assert.deepEqual(Buffer.from(f.db.prepare('SELECT image FROM posts WHERE id=?').get(post.id).image),current);
});

test('concurrent capabilities can commit only one edit of an expected revision',async t=>{
 const f=await fixture(t),post=await f.post(2),a=await f.ticket(post.id,0),b=await f.ticket(post.id,1);
 const results=await Promise.all([f.call('PUT','/api/photo-edit',{imageBase64:f.images[1]},a.auth),f.call('PUT','/api/photo-edit',{imageBase64:f.images[2]},b.auth)]);
 assert.deepEqual(results.map(r=>r.status).sort(),[200,409]);assert.equal(f.db.prepare('SELECT revision FROM post_media').get().revision,1);
 const unused=results[0].status===409?a:b;assert.equal((await f.call('GET','/api/photo-edit',undefined,unused.auth)).body.code,'photo_edit_conflict');
 assert.equal((await f.call('POST','/api/posts/'+post.id+'/photo-edit',{photoIndex:0,expectedVersion:0})).status,409);
});

test('replacement invalidates every old album media grant and revisionless legacy grants',async t=>{
 const f=await fixture(t),post=await f.post(2),grant=new URL(post.imageUrl).searchParams.get('grant'),g=JSON.parse(Buffer.from(grant.split('.')[0],'base64url').toString());delete g.r;
 const payload=Buffer.from(JSON.stringify(g)).toString('base64url'),legacy='/api/media/'+post.id+'?grant='+payload+'.'+crypto.createHmac('sha256',f.secret).update(payload).digest('base64url');
 assert.equal((await f.call('GET',legacy,undefined,null)).status,200);
 const link=await f.ticket(post.id,1);await f.call('PUT','/api/photo-edit',{imageBase64:f.images[2]},link.auth);
 for(const url of [legacy,post.imageUrl,...post.photos.map(p=>p.thumbnailUrl)]){const r=await f.call('GET',url,undefined,null);assert.equal(r.status,403);assert.equal(r.body.code,'media_expired');}
 const fresh=(await f.call('POST','/api/media/refresh',{postIds:[post.id]})).body.posts[0];assert.equal(fresh.mediaVersion,1);assert.equal((await f.call('GET',fresh.photos[1].imageUrl,undefined,null)).status,200);
});

for(const change of ['logout','ban','delete','token-expiry','session-expiry'])test('photo-edit capability rejects '+change,async t=>{
 const f=await fixture(t),post=await f.post(),link=await f.ticket(post.id);
 if(change==='logout')await f.call('DELETE','/api/session');
 if(change==='ban')f.db.prepare('UPDATE profiles SET banned=1 WHERE id=?').run(f.users[0].id);
 if(change==='delete')await f.call('DELETE','/api/posts/'+post.id);
 if(change==='token-expiry')f.advance(600000);
 if(change==='session-expiry')f.db.prepare('UPDATE sessions SET expires_at=? WHERE profile_id=?').run(f.now(),f.users[0].id);
 assert.equal((await f.call('GET','/api/photo-edit',undefined,link.auth)).body.code,'photo_edit_expired');
 assert.equal((await f.call('PUT','/api/photo-edit',{imageBase64:f.images[1]},link.auth)).status,403);assert.equal(f.db.prepare('SELECT COUNT(*) n FROM post_media').get().n,0);
});

test('unknown fields, malformed images and oversized prepared input preserve the original media',async t=>{
 const f=await fixture(t),post=await f.post(),link=await f.ticket(post.id),original=f.db.prepare('SELECT * FROM posts WHERE id=?').get(post.id);
 for(const body of [{imageBase64:f.images[1],postId:999},{imagesBase64:[f.images[1]]},{imageBase64:'not-base64'},{imageBase64:Buffer.alloc(100).toString('base64')}])assert.equal((await f.call('PUT','/api/photo-edit',body,link.auth)).status,400);
 assert.equal((await f.call('PUT','/api/photo-edit',{imageBase64:Buffer.alloc(8388609).toString('base64')},link.auth)).status,413);
 assert.deepEqual(f.db.prepare('SELECT * FROM posts WHERE id=?').get(post.id),original);assert.equal(f.db.prepare('SELECT completed_digest FROM photo_edit_tokens').get().completed_digest,null);
});

test('a replacement respects storage delta for the selected image, including other stored and staged media',async t=>{
 const encoded=await sharp({create:{width:128,height:96,channels:3,background:'#fa2040'}}).png().toBuffer();
 const [converted]=await Albums.convert([encoded],(status,message)=>{throw Object.assign(Error(message),{status});});
 const f=await fixture(t,{storageBytes:converted.bytes+500}),post=await f.post(),link=await f.ticket(post.id);
 assert.equal(usedBytes(f.db),converted.bytes);assert.equal((await f.call('PUT','/api/photo-edit',{imageBase64:f.images[0]},link.auth)).status,200,'full quota permits replacing with equal-size data');
 const next=await f.ticket(post.id,0,1),noise=await sharp(crypto.randomBytes(256*256*3),{raw:{width:256,height:256,channels:3}}).png().toBuffer();
 f.db.prepare('INSERT INTO avatars VALUES(?,?,?,?,?)').run(f.users[0].id,Buffer.alloc(100),100,'quota-avatar',f.now());
 f.db.prepare('INSERT INTO upload_sessions(profile_id,request_id,caption,photo_count,created_at,expires_at) VALUES(?,?,?,?,?,?)').run(f.users[0].id,'quota-upload','',1,f.now(),f.now()+60000);
 f.db.prepare('INSERT INTO upload_parts(profile_id,request_id,position,digest,input_bytes,width,height,image,thumbnail,bytes) VALUES(?,?,?,?,?,?,?,?,?,?)').run(f.users[0].id,'quota-upload',0,'hash',300,64,64,Buffer.alloc(300),Buffer.alloc(101),401);
 assert.equal(usedBytes(f.db),converted.bytes+501);assert.equal((await f.call('PUT','/api/photo-edit',{imageBase64:f.images[0]},next.auth)).status,507,'quota includes both avatars and staged parts');
 f.db.exec('DELETE FROM avatars; DELETE FROM upload_sessions');
 const before=f.db.prepare('SELECT * FROM posts').get();assert.equal((await f.call('PUT','/api/photo-edit',{imageBase64:noise.toString('base64')},next.auth)).status,507);
 assert.deepEqual(f.db.prepare('SELECT * FROM posts').get(),before);assert.equal(f.db.prepare('SELECT revision FROM post_media').get().revision,1);assert.equal(usedBytes(f.db),converted.bytes);
});

test('session revocation during body reception or conversion prevents replacement',async t=>{
 for(const phase of ['body','conversion']){
  const f=await fixture(t),post=await f.post(),link=await f.ticket(post.id),original=Albums.convert,started=barrier(),release=barrier();let pending;
  try{
   if(phase==='conversion')Albums.convert=async(...args)=>{started.resolve();await release.promise;return original(...args);};
   const held=f.stream('PUT','/api/photo-edit',{imageBase64:f.images[1]},link.auth),incoming=await held.incoming;
   if(phase==='body')await until(()=>incoming.zoigramUpload);
   else{held.client.end(held.bytes.subarray(1));await started.promise;}
   pending=held.outcome;f.db.prepare('DELETE FROM sessions WHERE profile_id=?').run(f.users[0].id);
   if(phase==='body')held.client.end(held.bytes.subarray(1));else release.resolve();
   assert.equal((await pending).status,403);assert.equal(f.db.prepare('SELECT COUNT(*) n FROM post_media').get().n,0);assert.equal(f.db.prepare('SELECT width FROM posts').get().width,128);
  }finally{release.resolve();if(pending)await pending;Albums.convert=original;}
 }
});

test('replacement uses the same bounded receiving gate as ordinary posts',async t=>{
 const f=await fixture(t,{uploadTransport:{maxInFlight:1}}),post=await f.post(),link=await f.ticket(post.id);
 const held=f.stream('POST','/api/posts',{requestId:crypto.randomUUID(),caption:'held',imageBase64:f.images[0]},'Bearer '+f.users[1].token),incoming=await held.incoming;await until(()=>incoming.zoigramUpload);
 const result=await f.call('PUT','/api/photo-edit',{imageBase64:f.images[1]},link.auth);assert.equal(result.status,503);assert.equal(result.headers.get('retry-after'),'5');assert.equal(f.db.prepare('SELECT COUNT(*) n FROM post_media').get().n,0);
 held.client.destroy();await until(()=>incoming.destroyed);await new Promise(r=>setImmediate(r));assert.equal((await f.call('PUT','/api/photo-edit',{imageBase64:f.images[1]},link.auth)).status,200);
});

test('schema 12 migration and backup restore media revisions, capabilities and photos without changing IDs',async t=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'zoigram-photo-edit-')),data=path.join(root,'data');fs.mkdirSync(data);const filename=path.join(data,'zoigram.sqlite');
 t.after(()=>{assert(path.resolve(root).startsWith(path.resolve(os.tmpdir())+path.sep+'zoigram-photo-edit-'));fs.rmSync(root,{recursive:true,force:true,maxRetries:5,retryDelay:100});});
 let db=openStore(filename);const owner=identity(db,'migration-test','owner');db.exec('DROP TABLE photo_edit_tokens; DROP TABLE post_media; PRAGMA user_version=12');db.close();
 const f=await fixture(t,{database:filename});assert.equal(f.db.prepare('PRAGMA user_version').get().user_version,13);assert.equal(f.db.prepare('SELECT id FROM profiles WHERE id=?').get(owner.id).id,owner.id);
 const post=await f.post(3),link=await f.ticket(post.id,2);await f.call('PUT','/api/photo-edit',{imageBase64:f.images[1]},link.auth);
 fs.writeFileSync(path.join(data,'media.key'),f.secret);const copy=await createBackup(data,path.join(root,'backups'));assert.equal(copy.counts.post_media,1);assert.equal(copy.counts.photo_edit_tokens,1);
 const target=path.join(root,'restored');await restoreBackup(copy.directory,target);db=openStore(path.join(target,'zoigram.sqlite'));
 try{for(const table of ['posts','post_photos','post_media','photo_edit_tokens'])assert.deepEqual(db.prepare('SELECT * FROM '+table).all(),f.db.prepare('SELECT * FROM '+table).all());assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(),[]);}finally{db.close();await f.app.close();}
});
