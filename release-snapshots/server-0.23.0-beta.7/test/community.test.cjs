'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),crypto=require('node:crypto'),sharp=require('sharp');
const {createApp}=require('../src/app.cjs'),{identity,session,hash}=require('../src/store.cjs'),{act}=require('../src/admin-actions.cjs');
async function fixture(t,options={}){
 let at=Date.now();const errors=[],app=createApp({database:':memory:',origin:'http://127.0.0.1',clock:()=>at,onError:e=>errors.push(e),...options});
 const users=['alice','bob','carol'].map(name=>{const p=identity(app.db,'community-test',name);return {...p,...session(app.db,p.id)}});await new Promise(r=>app.server.listen(0,'127.0.0.1',r));t.after(async()=>{await app.close();assert.deepEqual(errors,[])});const base='http://127.0.0.1:'+app.server.address().port;
 async function call(method,path,body,user=users[0]){const r=await fetch(base+path,{method,headers:{'Content-Type':'application/json',...(user?{Authorization:'Bearer '+user.token}:{})},body:body===undefined?undefined:JSON.stringify(body)});return {status:r.status,headers:r.headers,body:(r.headers.get('content-type')||'').includes('json')?await r.json():Buffer.from(await r.arrayBuffer())}}
 const encoded=(await sharp({create:{width:96,height:128,channels:3,background:'#965acb'}}).png().toBuffer()).toString('base64'),photo=(caption='Photo #여행 #été')=>({requestId:crypto.randomUUID(),caption,imageBase64:encoded});
 const advance=ms=>{at+=ms;return at};return {app,db:app.db,users,call,photo,advance,now:()=>at};
}
const pathOf=url=>new URL(url).pathname+new URL(url).search;
test('geotags use stable map/site keys, are validated and bind direct retry identity',async t=>{
 const f=await fixture(t),location={mapId:'Dowon',siteId:'park-42',name:'Центральный парк'},body={...f.photo(),location},post=(await f.call('POST','/api/posts',body)).body.post;
 assert.deepEqual(post.location,location);assert.equal((await f.call('POST','/api/posts',body)).body.post.id,post.id);assert.equal((await f.call('POST','/api/posts',{...body,location:{...location,siteId:'other'}})).status,409);
 assert.equal((await f.call('POST','/api/posts',{...f.photo(),location:{...location,name:'\u0000'}})).status,400);assert.equal((await f.call('POST','/api/posts',{...f.photo(),location:{...location,mapId:{}}})).status,400);
 await f.call('POST','/api/posts',{...f.photo(),location:{...location,name:'Central Park'}});
 assert.equal((await f.call('GET','/api/locations/posts?mapId=Dowon&siteId=park-42')).body.posts.length,2);
 assert.equal((await f.call('GET','/api/locations')).body.locations.length,1);
 await f.call('PUT','/api/profiles/'+f.users[0].id+'/block',{},f.users[1]);assert.equal((await f.call('GET','/api/locations',undefined,f.users[1])).body.locations.length,0);assert.equal((await f.call('GET','/api/locations/posts?mapId=Dowon&siteId=park-42',undefined,f.users[1])).body.posts.length,0);
});
test('resumable geotags survive restart status and cannot be replaced by a retried start',async t=>{
 const f=await fixture(t),requestId=crypto.randomUUID(),location={mapId:'map',siteId:'site',name:'Café'},start={requestId,caption:'#Café',count:1,location};
 assert.equal((await f.call('POST','/api/uploads',start)).status,200);assert.equal((await f.call('POST','/api/uploads',{...start,location:null})).status,409);
 assert.equal((await f.call('PUT','/api/uploads/'+requestId+'/0',{imageBase64:f.photo().imageBase64})).status,200);
 const done=await f.call('POST','/api/uploads/'+requestId+'/complete',{});assert.equal(done.status,200);assert.deepEqual(done.body.post.location,location);assert.equal((await f.call('GET','/api/posts/search?q=%23caf%C3%A9')).body.posts[0].id,done.body.post.id);
});
test('caption and exact Unicode hashtag search update on edits and hide blocked/banned posts before pagination',async t=>{
 const f=await fixture(t),post=(await f.call('POST','/api/posts',f.photo('Привет! #여행 #ÉTÉ #summerhouse'))).body.post;
 for(const q of ['ПРИВЕТ','#여행','#été'])assert.equal((await f.call('GET','/api/posts/search?q='+encodeURIComponent(q))).body.posts[0].id,post.id);
 assert.equal((await f.call('GET','/api/posts/search?q=%23summer')).body.posts.length,0);
 await f.call('PATCH','/api/posts/'+post.id,{caption:'Changed #บ้าน',expectedCaption:post.caption});assert.equal((await f.call('GET','/api/posts/search?q=%23%C3%A9t%C3%A9')).body.posts.length,0);assert.equal((await f.call('GET','/api/posts/search?q='+encodeURIComponent('#บ้าน'))).body.posts.length,1);
 f.db.prepare('UPDATE profiles SET banned=1 WHERE id=?').run(f.users[0].id);assert.equal((await f.call('GET','/api/posts/search?q=changed',undefined,f.users[1])).body.posts.length,0);
});
test('collections are private references, normalize duplicate names and cascade with posts and unsaving',async t=>{
 const f=await fixture(t),post=(await f.call('POST','/api/posts',f.photo())).body.post,created=(await f.call('POST','/api/collections',{name:'Looks'})).body.collection;
 assert.equal((await f.call('POST','/api/collections',{name:'LOOKS'})).body.collection.id,created.id);assert.equal((await f.call('GET','/api/collections',undefined,f.users[1])).body.collections.length,0);
 for(const method of ['GET','PUT','DELETE'])assert.equal((await f.call(method,'/api/collections/'+created.id+'/posts/'+post.id,method==='GET'?undefined:{},f.users[1])).status,404);
 assert.equal((await f.call('PUT','/api/collections/'+created.id+'/posts/'+post.id,{})).status,200);await f.call('PUT','/api/collections/'+created.id+'/posts/'+post.id,{});
 assert.equal(f.db.prepare('SELECT COUNT(*) n FROM collection_posts').get().n,1);assert.equal((await f.call('GET','/api/collections/'+created.id+'/posts')).body.posts[0].saved,true);
 await f.call('DELETE','/api/posts/'+post.id+'/save');assert.equal((await f.call('GET','/api/collections/'+created.id+'/posts')).body.posts.length,0);
 await f.call('PUT','/api/collections/'+created.id+'/posts/'+post.id,{});await f.call('DELETE','/api/posts/'+post.id);assert.equal(f.db.prepare('SELECT COUNT(*) n FROM collection_posts').get().n,0);assert.equal((await f.call('PATCH','/api/collections/'+created.id,{name:'Houses'})).body.collection.name,'Houses');await f.call('DELETE','/api/collections/'+created.id);assert.equal((await f.call('GET','/api/collections')).body.collections.length,0);
});
test('collection pagination excludes hidden authors and does not leak their counts',async t=>{
 const f=await fixture(t),c=(await f.call('POST','/api/collections',{name:'Private'})).body.collection;
 const insert=f.db.prepare('INSERT INTO posts(profile_id,request_id,payload_hash,caption,created_at,width,height,image,thumbnail,bytes) VALUES(?,?,?,?,?,?,?,?,?,?)');for(let i=0;i<15;i++){const pid=Number(insert.run(f.users[i<3?1:2].id,crypto.randomUUID(),'digest','Searchable',f.now(),64,64,Buffer.from('x'),Buffer.from('x'),2).lastInsertRowid);await f.call('PUT','/api/collections/'+c.id+'/posts/'+pid,{})}
 await f.call('PUT','/api/profiles/'+f.users[1].id+'/block',{});const first=(await f.call('GET','/api/collections/'+c.id+'/posts')).body;assert.equal(first.collection.postCount,12);assert.equal(first.posts.length,10);const second=(await f.call('GET','/api/collections/'+c.id+'/posts?before='+first.nextCursor)).body;assert.equal(second.posts.length,2);assert.equal(second.nextCursor,null);
});
test('stories convert images, bind retries, expire after 24 real hours and cannot be resurrected',async t=>{
 const f=await fixture(t),body=f.photo('A 24h moment'),[one,two]=await Promise.all([f.call('POST','/api/stories',body),f.call('POST','/api/stories',body)]);assert.equal(one.status,201);assert.equal(one.body.story.id,two.body.story.id);const story=one.body.story;assert.equal(story.expiresAt-f.now(),86400000);assert.equal((await f.call('POST','/api/stories',{...body,caption:'different'})).status,409);
 const media=await f.call('GET',pathOf(story.imageUrl),undefined,null);assert.equal(media.status,200);assert.equal((await sharp(media.body).metadata()).format,'jpeg');assert.equal((await f.call('GET','/api/stories')).body.stories.length,1);
 f.advance(24*3600000);assert.equal((await f.call('GET','/api/stories')).body.stories.length,0);assert.equal((await f.call('GET','/api/stories/'+story.id)).status,404);assert.equal((await f.call('GET',pathOf(story.imageUrl),undefined,null)).status,403);assert.equal((await f.call('POST','/api/stories',body)).status,410);
 // The next conversion reclaims expired bytes inside the same storage transaction.
 await f.call('POST','/api/stories',f.photo());assert.equal(f.db.prepare('SELECT bytes FROM stories WHERE id=?').get(story.id).bytes,0);
});
test('stories allow four per rolling day, keep retries idempotent and report the real reset time',async t=>{
 const f=await fixture(t),first=f.photo('First'),created=[];
 for(const body of [first,f.photo('Second'),f.photo('Third'),f.photo('Fourth')]){
  const result=await f.call('POST','/api/stories',body);assert.equal(result.status,201);created.push(result.body.story.id);
 }
 const retry=await f.call('POST','/api/stories',first);assert.equal(retry.status,200);assert.equal(retry.body.story.id,created[0]);
 const denied=await f.call('POST','/api/stories',f.photo('Fifth'));assert.equal(denied.status,429);assert.equal(denied.body.code,'daily_stories_limit');assert.equal(denied.body.retryAfter,86400);assert.equal(Number(denied.headers.get('retry-after')),86400);
 await f.call('DELETE','/api/stories/'+created[0]);assert.equal((await f.call('POST','/api/stories',f.photo('After deletion'))).status,429);
 f.advance(1000);assert.equal((await f.call('POST','/api/stories',f.photo('Too early'))).body.retryAfter,86399);
 f.advance(86400000-1000);assert.equal((await f.call('POST','/api/stories',f.photo('New day'))).status,201);
 assert.equal((await f.call('GET','/api/info')).body.limits.storiesPerDay,4);
});
test('story grants are namespace-bound and respect block, owner ban, viewer session and own deletion',async t=>{
 const f=await fixture(t),story=(await f.call('POST','/api/stories',f.photo())).body.story;
 assert.equal((await f.call('GET','/api/story-media/'+story.id,undefined,null)).status,403);const viewer=(await f.call('GET','/api/stories/'+story.id,undefined,f.users[1])).body.story;
 assert.equal((await f.call('DELETE','/api/stories/'+story.id,undefined,f.users[1])).status,403);await f.call('PUT','/api/profiles/'+f.users[0].id+'/block',{},f.users[1]);assert.equal((await f.call('GET',pathOf(viewer.imageUrl),undefined,null)).status,404);await f.call('DELETE','/api/profiles/'+f.users[0].id+'/block',undefined,f.users[1]);
 f.db.prepare('DELETE FROM sessions WHERE token_hash=?').run(hash(f.users[1].token));assert.equal((await f.call('GET',pathOf(viewer.imageUrl),undefined,null)).status,403);
 f.db.prepare('UPDATE profiles SET banned=1 WHERE id=?').run(f.users[0].id);assert.equal((await f.call('GET','/api/stories',undefined,f.users[2])).body.stories.length,0);f.db.prepare('UPDATE profiles SET banned=0 WHERE id=?').run(f.users[0].id);
 await f.call('DELETE','/api/stories/'+story.id);assert.equal((await f.call('GET',pathOf(story.imageUrl),undefined,null)).status,404);assert.equal(f.db.prepare('SELECT bytes FROM stories WHERE id=?').get(story.id).bytes,0);
});
test('stories share photo storage quota and can be reported and removed through moderation',async t=>{
 const f=await fixture(t),story=(await f.call('POST','/api/stories',f.photo())).body.story;
 assert.equal((await f.call('POST','/api/reports',{kind:'story',targetId:story.id,reason:'Spam'},f.users[1])).status,201);const report=f.db.prepare("SELECT * FROM reports WHERE kind='story'").get();assert.equal(report.target_id,String(story.id));
 act(f.db,{action:'delete-story',targetId:String(story.id),reason:'Reviewed report',reportId:report.id},{id:f.users[0].id},'',f.users[0].id);assert.equal(f.db.prepare('SELECT resolved FROM reports WHERE id=?').get(report.id).resolved,1);assert.equal((await f.call('GET','/api/stories')).body.stories.length,0);
 const tiny=await fixture(t,{storageBytes:100});assert.equal((await tiny.call('POST','/api/stories',tiny.photo())).status,507);assert.equal(tiny.db.prepare('SELECT COUNT(*) n FROM stories').get().n,0);
});
test('mood claim is fixed, owner-bound, timely and idempotent for a committed post',async t=>{
 const f=await fixture(t),post=(await f.call('POST','/api/posts',f.photo())).body.post,route='/api/posts/'+post.id+'/mood-bonus',requestId=crypto.randomUUID();
 assert.equal((await f.call('POST',route,{requestId},f.users[1])).status,403);const grant=(await f.call('POST',route,{requestId})).body;assert.equal(grant.durationGameMinutes,120);assert.equal(grant.moodDelta,1);assert.equal(grant.profileId,f.users[0].id);assert.equal(grant.issuedAt,f.now());assert.equal(grant.grantExpiresAt-grant.issuedAt,120000);
 f.advance(1000);const retry=(await f.call('POST',route,{requestId:crypto.randomUUID()})).body;assert.equal(retry.activationId,grant.activationId);assert.equal(retry.issuedAt,grant.issuedAt);assert.equal(retry.grantExpiresAt,grant.grantExpiresAt);
 const post2=(await f.call('POST','/api/posts',f.photo())).body.post;assert.equal((await f.call('POST','/api/posts/'+post2.id+'/mood-bonus',{requestId})).status,409);f.advance(11*60000);assert.equal((await f.call('POST','/api/posts/'+post2.id+'/mood-bonus',{requestId:crypto.randomUUID()})).status,410);assert.equal((await f.call('POST',route,{requestId,ability:'money'})).status,400);
});
test('caption search and story pagination filter inaccessible content before deriving cursors',async t=>{
 const f=await fixture(t),postInsert=f.db.prepare('INSERT INTO posts(profile_id,request_id,payload_hash,caption,created_at,width,height,image,thumbnail,bytes) VALUES(?,?,?,?,?,?,?,?,?,?)'),storyInsert=f.db.prepare('INSERT INTO stories(profile_id,request_id,payload_hash,caption,created_at,expires_at,width,height,image,thumbnail,bytes) VALUES(?,?,?,?,?,?,?,?,?,?,?)');
 for(let i=0;i<48;i++){const author=f.users[i%2?1:2].id;postInsert.run(author,crypto.randomUUID(),'digest','Springtime #春天',f.now(),64,64,Buffer.from('x'),Buffer.from('x'),2);storyInsert.run(author,crypto.randomUUID(),'digest','A moment',f.now(),f.now()+86400000,64,64,Buffer.from('x'),Buffer.from('x'),2)}
 await f.call('PUT','/api/profiles/'+f.users[1].id+'/block',{});
 const ids=new Set();let cursor=null;do{const r=(await f.call('GET','/api/posts/search?q=springtime'+(cursor?'&before='+cursor:''))).body;for(const p of r.posts){assert.equal(p.author.id,f.users[2].id);assert(!ids.has(p.id));ids.add(p.id)}cursor=r.nextCursor}while(cursor);assert.equal(ids.size,24);
 const first=(await f.call('GET','/api/stories')).body;assert.equal(first.stories.length,20);assert(first.stories.every(s=>s.author.id===f.users[2].id));const second=(await f.call('GET','/api/stories?before='+first.nextCursor)).body;assert.equal(second.stories.length,4);assert.equal(second.nextCursor,null);
});
test('story moderation preview requires the owner cookie, never a game bearer or anonymous grant',async t=>{
 const ownerProfileId=crypto.randomUUID(),f=await fixture(t,{ownerProfileId});f.db.prepare('INSERT INTO profiles(id,provider,subject,username,display_name,created_at) VALUES(?,?,?,?,?,?)').run(ownerProfileId,'test','story-admin','story_admin','Owner',Date.now());const token=crypto.randomBytes(32).toString('base64url');f.db.prepare('INSERT INTO admin_sessions VALUES(?,?,?,?)').run(crypto.randomUUID(),hash(token),ownerProfileId,Date.now()+60000);
 const story=(await f.call('POST','/api/stories',f.photo())).body.story;assert.equal((await f.call('GET','/admin/api/stories/'+story.id)).status,401);assert.equal((await f.call('GET','/admin/api/story-media/'+story.id,undefined,null)).status,401);
 const base='http://127.0.0.1:'+f.app.server.address().port,headers={Cookie:'zg_admin='+token};const r=await fetch(base+'/admin/api/stories/'+story.id,{headers}),detail=await r.json();assert.equal(r.status,200);assert.equal(detail.id,story.id);assert.equal((await fetch(base+detail.imageUrl,{headers})).status,200);
});
test('story reports reject malformed numeric IDs without an internal server error',async t=>{
 const f=await fixture(t);for(const targetId of ['Infinity','1e999','NaN','abc',-1,0,1.5,'9999999999999999999999'])assert.equal((await f.call('POST','/api/reports',{kind:'story',targetId,reason:'Test'})).status,400);
});
