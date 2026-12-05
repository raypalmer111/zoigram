'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path'),crypto=require('node:crypto'),sharp=require('sharp');
const {createApp}=require('../src/app.cjs'),{openStore,identity,session,hash,random}=require('../src/store.cjs'),Passwords=require('../src/passwords.cjs');
const origin='https://zoigram.example';
const snapshot=(db,tables)=>Object.fromEntries(tables.map(table=>[table,db.prepare('SELECT * FROM '+table+' ORDER BY rowid').all()]));

async function listen(app){
 await new Promise(resolve=>app.server.listen(0,'127.0.0.1',resolve));
 const base='http://127.0.0.1:'+app.server.address().port;
 return (route,options={})=>fetch(base+route,{redirect:'manual',...options});
}

test('schema 11 upgrade preserves credentials, sessions, posts, social rows and legacy media grants across reopen',async t=>{
 const directory=fs.mkdtempSync(path.join(os.tmpdir(),'zoigram-community-upgrade-')),filename=path.join(directory,'fixture.sqlite');
 let db,app;
 t.after(async()=>{
  if(app)await app.close();if(db)db.close();
  const target=fs.realpathSync(directory);assert.equal(path.dirname(target),fs.realpathSync(os.tmpdir()));assert.match(path.basename(target),/^zoigram-community-upgrade-[A-Za-z0-9]+$/);
  fs.rmSync(target,{recursive:true,force:true,maxRetries:5,retryDelay:100});
 });
 db=openStore(filename);
 const owner=identity(db,'steam','76561198000000001'),reader=identity(db,'fixture','reader'),access=session(db,owner.id),at=Date.now();
 const password='Existing fixture password phrase 2026',encoded=await Passwords.encode(password),secret=Buffer.alloc(32,7);
 db.prepare('UPDATE profiles SET display_name=?,bio=? WHERE id=?').run('Existing name','Existing biography',owner.id);
 db.prepare('INSERT INTO account_credentials VALUES(?,?,?,?,?,?)').run(owner.id,'existing_login',encoded,hash('fixture-recovery'),at,at);
 const image=await sharp({create:{width:64,height:80,channels:3,background:'#9376cd'}}).jpeg().toBuffer();
 const postId=Number(db.prepare('INSERT INTO posts(profile_id,request_id,payload_hash,caption,created_at,width,height,image,thumbnail,bytes) VALUES(?,?,?,?,?,?,?,?,?,?)').run(owner.id,random(),'original-request-digest','Existing post #Café',at,64,80,image,image,image.length*2).lastInsertRowid);
 db.prepare('INSERT INTO likes VALUES(?,?)').run(reader.id,postId);
 db.prepare('INSERT INTO follows VALUES(?,?,?)').run(reader.id,owner.id,at);
 const commentId=Number(db.prepare('INSERT INTO comments(profile_id,post_id,request_id,text,created_at) VALUES(?,?,?,?,?)').run(reader.id,postId,random(),'Existing comment',at).lastInsertRowid);
 db.prepare('INSERT INTO notifications(profile_id,actor_id,kind,post_id,created_at,read_at,comment_id) VALUES(?,?,?,?,?,?,?)').run(owner.id,reader.id,'comment',postId,at,at,commentId);
 db.prepare('INSERT INTO bookmarks(profile_id,post_id,created_at) VALUES(?,?,?)').run(reader.id,postId,at);
 db.prepare('INSERT INTO pinned_posts VALUES(?,?)').run(postId,at);
 db.prepare('INSERT INTO creator_grants VALUES(?,?,?,?)').run(reader.id,1,1,at);
 db.prepare('INSERT INTO direct_messages(sender_id,recipient_id,request_id,text,created_at,read_at) VALUES(?,?,?,?,?,?)').run(reader.id,owner.id,random(),'Existing message',at,at);
 // Reconstruct the stable v11 shape in a synthetic database only.
 db.exec('DROP TABLE photo_edit_tokens; DROP TABLE post_media; DROP TABLE mood_claims; DROP TABLE creator_activations; DROP TABLE stories; DROP TABLE collection_posts; DROP TABLE collections; DROP TABLE post_hashtags; DROP TABLE post_locations; ALTER TABLE upload_sessions DROP COLUMN location_json; PRAGMA user_version=11');
 const tables=['profiles','account_credentials','sessions','posts','post_photos','likes','follows','comments','notifications','bookmarks','pinned_posts','creator_grants','direct_messages','public_id_aliases'];
 const before=snapshot(db,tables),sessionId=db.prepare('SELECT id FROM sessions WHERE token_hash=?').get(hash(access.token)).id;
 const payload=Buffer.from(JSON.stringify({p:postId,s:sessionId,e:at+600000})).toString('base64url');
 const legacyGrant=payload+'.'+crypto.createHmac('sha256',secret).update(payload).digest('base64url');
 db.close();db=null;
 const errors=[];
 app=createApp({database:filename,origin,secret,ownerProfileId:owner.id,onError:error=>errors.push(error)});
 const request=await listen(app),get=route=>request(route,{headers:{Authorization:'Bearer '+access.token}});
 assert.equal(app.db.prepare('PRAGMA user_version').get().user_version,14);
 assert.deepEqual(snapshot(app.db,tables),before);
 assert.deepEqual(app.db.prepare('PRAGMA foreign_key_check').all(),[]);
 assert.deepEqual(app.db.prepare('SELECT tag FROM post_hashtags WHERE post_id=?').all(postId).map(row=>row.tag),['café']);
 const me=await(await get('/api/me')).json();assert.equal(me.profile.id,owner.id);assert.equal(me.profile.username,owner.username);assert.equal(me.profile.accountConfigured,true);assert.equal(me.profile.postCount,1);
 const feed=await(await get('/api/feed')).json();assert.equal(feed.posts.length,1);assert.equal(feed.posts[0].id,postId);assert.equal(feed.posts[0].caption,'Existing post #Café');assert.equal(feed.posts[0].mediaVersion,0);assert.equal(feed.pinnedPosts,undefined);
 const oldImage=await request('/api/media/'+postId+'?grant='+legacyGrant);assert.equal(oldImage.status,200);assert.deepEqual(Buffer.from(await oldImage.arrayBuffer()),image);
 const info=await(await request('/api/info')).json();assert.equal(info.authentication,'password');assert.equal((await request('/auth/steam')).status,404);
 const device=await(await request('/api/auth/device',{method:'POST',headers:{'Content-Type':'application/json'},body:'{}'})).json();
 const page=await request('/connect?code='+device.userCode),html=await page.text();assert.equal(page.status,200);assert(!html.includes('steamcommunity.com'));
 const cookie=page.headers.getSetCookie()[0].split(';')[0],csrf=html.match(/name="csrf" value="([^"]+)"/)[1];
 const login=await request('/account/login?lang=en',{method:'POST',headers:{Origin:origin,Cookie:cookie,'Content-Type':'application/x-www-form-urlencoded'},body:new URLSearchParams({csrf,login:'existing_login',password})});
 assert.equal(login.status,200);await login.arrayBuffer();
 const result=await(await request('/api/auth/poll',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({deviceToken:device.deviceToken})})).json();assert.equal(result.status,'complete');assert.equal(result.profile.id,owner.id);
 assert.deepEqual(app.db.prepare('SELECT * FROM account_credentials').all(),before.account_credentials);
 const after=snapshot(app.db,tables);await app.close();app=null;
 db=openStore(filename);assert.deepEqual(snapshot(db,tables),after);assert.equal(db.prepare('PRAGMA user_version').get().user_version,14);assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(),[]);assert.deepEqual(errors,[]);
});

test('deleting a private collection removes only its memberships, preserving posts, bookmarks and social data',async t=>{
 const errors=[],app=createApp({database:':memory:',origin,secret:Buffer.alloc(32,8),onError:error=>errors.push(error)});
 t.after(async()=>{await app.close();assert.deepEqual(errors,[])});
 const owner=identity(app.db,'fixture','collector'),author=identity(app.db,'fixture','author'),access=session(app.db,owner.id),other=session(app.db,author.id),request=await listen(app);
 async function call(method,route,body,token=access.token){const response=await request(route,{method,headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},...(body===undefined?{}:{body:JSON.stringify(body)})});return {status:response.status,body:await response.json()};}
 const at=Date.now(),postId=Number(app.db.prepare('INSERT INTO posts(profile_id,request_id,payload_hash,caption,created_at,width,height,image,thumbnail,bytes) VALUES(?,?,?,?,?,?,?,?,?,?)').run(author.id,random(),'digest','Keep original post',at,64,64,Buffer.from('image'),Buffer.from('thumb'),10).lastInsertRowid);
 app.db.prepare('INSERT INTO likes VALUES(?,?)').run(owner.id,postId);
 app.db.prepare('INSERT INTO comments(profile_id,post_id,request_id,text,created_at) VALUES(?,?,?,?,?)').run(owner.id,postId,random(),'Keep comment',at);
 const first=(await call('POST','/api/collections',{name:'Delete this folder'})).body.collection,second=(await call('POST','/api/collections',{name:'Keep this folder'})).body.collection;
 for(const id of [first.id,second.id])assert.equal((await call('PUT','/api/collections/'+id+'/posts/'+postId,{})).status,200);
 const tables=['posts','likes','comments','bookmarks'],before=snapshot(app.db,tables);
 assert.equal((await call('DELETE','/api/collections/'+first.id,undefined,other.token)).status,404);
 assert.equal((await call('DELETE','/api/collections/'+first.id)).status,200);
 assert.equal(app.db.prepare('SELECT COUNT(*) n FROM collection_posts WHERE collection_id=?').get(first.id).n,0);
 assert.deepEqual(snapshot(app.db,tables),before);
 const remaining=await call('GET','/api/collections/'+second.id+'/posts');assert.equal(remaining.status,200);assert.equal(remaining.body.collection.postCount,1);assert.equal(remaining.body.posts[0].id,postId);assert.equal(remaining.body.posts[0].saved,true);
 assert.equal((await call('GET','/api/posts/'+postId)).status,200);assert.deepEqual(app.db.prepare('PRAGMA foreign_key_check').all(),[]);
});
