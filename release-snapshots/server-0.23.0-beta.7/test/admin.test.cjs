'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),crypto=require('node:crypto'),fs=require('node:fs'),vm=require('node:vm');
const {createApp}=require('../src/app.cjs'),{identity,session,random,hash}=require('../src/store.cjs');
const OWNER='76561198000000001',OTHER='76561198000000002',origin='https://zoigram.example';
async function fixture(t,options={}){
 const app=createApp({database:':memory:',origin,secret:Buffer.alloc(32,7),ownerSteamId:OWNER,...options});await new Promise(r=>app.server.listen(0,'127.0.0.1',r));t.after(()=>app.close());
 const owner=identity(app.db,'steam',OWNER),other=identity(app.db,'steam',OTHER),token=random(),adminId=crypto.randomUUID();app.db.prepare('INSERT INTO admin_sessions VALUES(?,?,?,?)').run(adminId,hash(token),owner.id,Date.now()+3600000);const cookie='__Host-zoigram_admin='+token;
 const request=(p,options={})=>fetch('http://127.0.0.1:'+app.server.address().port+p,{redirect:'manual',...options});const bootstrap=await(await request('/admin/api/session',{headers:{Cookie:cookie}})).json();
 async function call(p,{body,headers={},method=body?'POST':'GET'}={}){const r=await request(p,{method,headers:{Cookie:cookie,Origin:origin,'Content-Type':'application/json','X-CSRF-Token':bootstrap.csrfToken||'',...headers},body:body?JSON.stringify(body):undefined});const data=(r.headers.get('content-type')||'').includes('application/json')?await r.json():await r.text();return {status:r.status,data,headers:r.headers}}
 function post(p=other){return Number(app.db.prepare('INSERT INTO posts(profile_id,request_id,payload_hash,caption,created_at,width,height,image,thumbnail,bytes) VALUES(?,?,?,?,?,?,?,?,?,?)').run(p.id,random(),'digest','<script>alert(1)</script> 🌆',Date.now(),64,64,Buffer.from('photo'),Buffer.from('thumbnail'),14).lastInsertRowid)}
 return {app,owner,other,cookie,request,call,post,adminId};
}
test('delete-account requires owner CSRF, a reason and the exact current public ID',async t=>{
 const f=await fixture(t),db=f.app.db;
 const body={action:'delete-account',targetId:f.other.id,confirmUsername:f.other.username,reason:'Player request'};
 const send=(changes={},headers={})=>f.call('/admin/api/actions',{body:{...body,...changes},headers});
 assert.equal((await send({}, {Cookie:''})).status,401);
 assert.equal((await send({}, {'X-CSRF-Token':''})).status,403);
 assert.equal((await send({reason:''})).status,400);
 assert.equal((await send({confirmUsername:''})).status,400);
 db.prepare('UPDATE profiles SET username=? WHERE id=?').run('новое_имя',f.other.id);
 assert.equal((await send()).status,409);
 assert.equal((await send({confirmUsername:'НОВОЕ_ИМЯ'})).status,409);
 assert.equal((await send({targetId:f.owner.id,confirmUsername:f.owner.username})).status,403);
 assert.equal((await send({targetId:crypto.randomUUID()})).status,404);
 assert.equal(db.prepare('SELECT COUNT(*) n FROM profiles').get().n,2);
 assert.equal(db.prepare('SELECT COUNT(*) n FROM moderation').get().n,0);
 assert.equal((await send({confirmUsername:'@новое_имя'})).status,200);
});

test('a configured profile owner cannot delete the separately configured Steam owner',async t=>{
 const id=crypto.randomUUID(),f=await fixture(t,{ownerProfileId:id}),db=f.app.db;
 db.prepare('INSERT INTO profiles(id,provider,subject,username,display_name,created_at) VALUES(?,?,?,?,?,?)').run(id,'local','panel-owner','panel_owner','Panel Owner',Date.now());
 const token=random(),cookie='__Host-zoigram_admin='+token;
 db.prepare('INSERT INTO admin_sessions VALUES(?,?,?,?)').run(crypto.randomUUID(),hash(token),id,Date.now()+3600000);
 const session=await f.call('/admin/api/session',{headers:{Cookie:cookie}});
 for(const [targetId,confirmUsername] of [[id,'panel_owner'],[f.owner.id,f.owner.username]]){
  const body={action:'delete-account',targetId,confirmUsername,reason:'Guard test'};
  assert.equal((await f.call('/admin/api/actions',{body,headers:{Cookie:cookie,'X-CSRF-Token':session.data.csrfToken}})).status,403);
 }
 assert.equal(db.prepare('SELECT COUNT(*) n FROM profiles').get().n,3);
});

test('deleting one account removes its media, sessions and matching reports atomically; retry is harmless',async t=>{
 const f=await fixture(t),db=f.app.db,uid=f.other.id,other=f.owner.id;
 const post=f.post(),keepPost=f.post(f.owner),at=Date.now();
 const insert=(sql,...args)=>Number(db.prepare(sql).run(...args).lastInsertRowid);
 const one=(sql,...args)=>db.prepare(sql).get(...args);
 const upload='draft_1234',image=Buffer.from('fixture-image');
 const sessionToken=session(db,uid).token;
 const sid=one('SELECT id FROM sessions WHERE token_hash=?',hash(sessionToken)).id;
 const until=at+86400000;
 insert('INSERT INTO post_photos VALUES(?,?,?,?,?,?,?)',post,1,16,16,image,image,22);
 insert('INSERT INTO stories(profile_id,request_id,payload_hash,caption,created_at,expires_at,width,height,image,thumbnail,bytes) VALUES(?,?,?,?,?,?,?,?,?,?,?)',uid,random(),'hash','story caption',at,until,16,16,image,image,22);
 const story=one('SELECT id FROM stories WHERE profile_id=?',uid).id;
 insert('INSERT INTO avatars VALUES(?,?,?,?,?)',uid,image,11,'avatar-revision',at);
 insert('INSERT INTO upload_sessions(profile_id,request_id,caption,photo_count,created_at,expires_at) VALUES(?,?,?,?,?,?)',uid,upload,'draft caption',1,at,until);
 insert('INSERT INTO upload_parts VALUES(?,?,?,?,?,?,?,?,?,?)',uid,upload,0,'digest',11,16,16,image,image,22);
 insert('INSERT INTO devices VALUES(?,?,?,?,?)','device-hash','1234567890',until,uid,0);
 insert('INSERT INTO account_credentials VALUES(?,?,?,?,?,?)',uid,'private_login','password-marker','recovery-marker',at,at);
 insert('INSERT INTO avatar_uploads VALUES(?,?,?)','upload-token',sid,until);
 insert('INSERT INTO direct_messages(sender_id,recipient_id,request_id,text,created_at) VALUES(?,?,?,?,?)',other,uid,random(),'direct message',at);
 const comment=(author,pid)=>insert('INSERT INTO comments(profile_id,post_id,request_id,text,created_at) VALUES(?,?,?,?,?)',author,pid,random(),'comment body',at);
 const ownComment=comment(uid,keepPost),onRemovedPost=comment(other,post),survivor=comment(other,keepPost);
 const report=(kind,target,reporter=other)=>insert('INSERT INTO reports(profile_id,kind,target_id,reason,created_at) VALUES(?,?,?,?,?)',reporter,kind,String(target),'report reason',at);
 report('post',post);report('story',story);report('comment',ownComment);report('comment',onRemovedPost);report('profile',uid);report('post',keepPost,uid);
 const keepReport=report('comment',survivor);
 const body={action:'delete-account',targetId:uid,confirmUsername:f.other.username,reason:'Player request'};
 db.exec("CREATE TEMP TRIGGER fail_account_audit BEFORE INSERT ON moderation WHEN NEW.action='delete-account' BEGIN SELECT RAISE(ABORT,'test rollback'); END");
 assert.equal((await f.call('/admin/api/actions',{body})).status,500);
 assert(one('SELECT 1 FROM profiles WHERE id=?',uid));assert(one('SELECT 1 FROM devices WHERE profile_id=?',uid));assert.equal(one('SELECT COUNT(*) n FROM reports').n,7);
 db.exec('DROP TRIGGER fail_account_audit');
 const result=await f.call('/admin/api/actions',{body});
 assert.equal(result.status,200);assert.deepEqual(result.data,{ok:true,changed:true});
 assert.equal(one('SELECT COUNT(*) n FROM profiles').n,1);
 assert.equal(one('SELECT id FROM profiles').id,other);
 assert.equal(one('SELECT id FROM posts').id,keepPost);
 assert.equal(one('SELECT id FROM comments').id,survivor);
 assert.equal(one('SELECT id FROM reports').id,keepReport);
 assert.equal(one('SELECT COUNT(*) n FROM reports').n,1);
 for(const table of ['post_photos','stories','avatars','upload_parts','upload_sessions','devices','account_credentials','avatar_uploads','sessions','direct_messages']){
  assert.equal(one('SELECT COUNT(*) n FROM '+table).n,0,table);
 }
 const access=await f.request('/api/me',{headers:{Authorization:'Bearer '+sessionToken}});assert.equal(access.status,401);
 assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(),[]);
 const retry=await f.call('/admin/api/actions',{body});assert.deepEqual(retry.data,{ok:true,changed:false});
 const log=db.prepare("SELECT target_id,reason FROM moderation WHERE action='delete-account'").all();
 assert.equal(log.length,1);assert.equal(log[0].target_id,uid);
 assert.deepEqual(JSON.parse(log[0].reason),{actorId:other,reason:body.reason});
});

test('private data never accepts anonymous, game Bearer tokens or other accounts',async t=>{
 const f=await fixture(t),id=f.post(),game=session(f.app.db,f.owner.id);for(const p of ['/admin/api/summary','/admin/api/profiles','/admin/api/posts','/admin/api/comments','/admin/api/reports','/admin/api/audit','/admin/api/media/'+id]){const r=await f.request(p,{headers:{Authorization:'Bearer '+game.token}});assert.equal(r.status,401,p);assert.equal(r.headers.get('access-control-allow-origin'),null);assert(!(await r.text()).includes(f.other.username))}
 const wrong=random();f.app.db.prepare('INSERT INTO admin_sessions VALUES(?,?,?,?)').run(random(),hash(wrong),f.other.id,Date.now()+3600000);assert.equal((await f.call('/admin/api/summary',{headers:{Cookie:'__Host-zoigram_admin='+wrong}})).status,401);
 f.app.db.prepare('UPDATE admin_sessions SET expires_at=1 WHERE id=?').run(f.adminId);assert.equal((await f.call('/admin/api/summary')).status,401);
});
test('owner access is explicit, checked on every request and disabled by default',async t=>{
 const f=await fixture(t,{ownerSteamId:''});assert.equal((await f.call('/admin/api/summary')).status,401);assert.equal((await f.request('/admin/auth/password',{method:'POST',headers:{Origin:origin}})).status,503);
 const g=await fixture(t);g.app.db.prepare('UPDATE profiles SET banned=1 WHERE id=?').run(g.owner.id);assert.equal((await g.call('/admin/api/summary')).status,401);
 const h=await fixture(t);h.app.db.prepare('UPDATE profiles SET subject=? WHERE id=?').run('76561198000000009',h.owner.id);assert.equal((await h.call('/admin/api/summary')).status,401);
});
test('CSRF and cross-origin checks prevent mutations and logout does not end the game session',async t=>{
 const f=await fixture(t),game=session(f.app.db,f.owner.id),body={action:'ban',targetId:f.other.id,reason:'Spam'};
 for(const headers of [{'X-CSRF-Token':''},{'X-CSRF-Token':random()},{Origin:'https://evil.example'},{Origin:''},{'Sec-Fetch-Site':'cross-site'}])assert.equal((await f.call('/admin/api/actions',{body,headers})).status,403);
 assert.equal(f.app.db.prepare('SELECT banned FROM profiles WHERE id=?').get(f.other.id).banned,0);assert.equal(f.app.db.prepare('SELECT COUNT(*) n FROM moderation').get().n,0);
 assert.equal((await f.request('/admin/auth/password',{method:'POST',headers:{Origin:'https://evil.example'}})).status,403);
 const out=await f.call('/admin/api/logout',{method:'POST'});assert.equal(out.status,200);assert.equal((await f.call('/admin/api/summary')).status,401);assert(f.app.db.prepare('SELECT 1 FROM sessions WHERE token_hash=?').get(hash(game.token)));
});
test('rename preserves identity and sessions, records the owner, and rejects stale changes',async t=>{
 const f=await fixture(t),game=session(f.app.db,f.other.id),body={action:'set-id',targetId:f.other.id,expectedPublicId:f.other.username,publicId:'new_public_id',reason:'Requested by player',actorId:'forged'};const changed=await f.call('/admin/api/actions',{body});assert.equal(changed.status,200);assert.equal(changed.data.publicId,'new_public_id');assert(f.app.db.prepare('SELECT 1 FROM sessions WHERE token_hash=?').get(hash(game.token)));const audit=(await f.call('/admin/api/audit')).data.items[0];assert.equal(audit.actor.id,f.owner.id);assert.equal(audit.details.previousId,f.other.username);assert.equal(audit.reason,body.reason);
 assert.equal((await f.call('/admin/api/actions',{body:{...body,publicId:'another'}})).status,409);assert.equal((await f.call('/admin/api/actions',{body:{...body,expectedPublicId:'new_public_id',publicId:'✨ ♥'}})).status,400);assert.equal(f.app.db.prepare('SELECT COUNT(*) n FROM moderation').get().n,1);
 assert.equal((await f.call('/admin/api/actions',{body:{action:'ban',targetId:f.owner.id,reason:'Mistake'}})).status,403);
});
test('ban revokes game access and unban restores visibility; unchanged actions do not duplicate audit',async t=>{
 const f=await fixture(t),game=session(f.app.db,f.other.id);f.post();const body={action:'ban',targetId:f.other.id,reason:'Repeated spam'};assert.equal((await f.call('/admin/api/actions',{body})).status,200);assert.equal(f.app.db.prepare('SELECT COUNT(*) n FROM sessions WHERE profile_id=?').get(f.other.id).n,0);assert.equal((await f.call('/admin/api/actions',{body})).data.changed,false);assert.equal((await f.request('/api/me',{headers:{Authorization:'Bearer '+game.token}})).status,401);
 assert.equal((await f.call('/admin/api/profiles?status=banned')).data.items.length,1);assert.equal((await f.call('/admin/api/actions',{body:{...body,action:'unban'}})).status,200);assert.equal((await f.call('/admin/api/profiles?status=banned')).data.items.length,0);assert.equal(f.app.db.prepare('SELECT COUNT(*) n FROM moderation').get().n,2);
});
test('deleting reported content is atomic, removes media and reactions, and retains audit context',async t=>{
 const f=await fixture(t),id=f.post(),otherPost=f.post();const db=f.app.db;const cid=Number(db.prepare('INSERT INTO comments(profile_id,post_id,request_id,text,created_at) VALUES(?,?,?,?,?)').run(f.owner.id,id,random(),'A comment',Date.now()).lastInsertRowid);db.prepare('INSERT INTO likes VALUES(?,?)').run(f.owner.id,id);const rid=Number(db.prepare('INSERT INTO reports(profile_id,kind,target_id,reason,created_at) VALUES(?,?,?,?,?)').run(f.owner.id,'post',String(id),'Spam',Date.now()).lastInsertRowid);const body={action:'delete-post',targetId:id,reportId:rid,reason:'Spam confirmed'};
 assert.equal((await f.call('/admin/api/actions',{body:{...body,targetId:otherPost}})).status,409);assert(db.prepare('SELECT 1 FROM posts WHERE id=?').get(otherPost));assert.equal(db.prepare('SELECT COUNT(*) n FROM moderation').get().n,0);
 assert.equal((await f.call('/admin/api/actions',{body})).status,200);assert(!db.prepare('SELECT 1 FROM posts WHERE id=?').get(id));assert(!db.prepare('SELECT 1 FROM comments WHERE id=?').get(cid));assert.equal(db.prepare('SELECT COUNT(*) n FROM likes').get().n,0);assert.equal(db.prepare('SELECT resolved FROM reports WHERE id=?').get(rid).resolved,1);assert.equal((await f.call('/admin/api/media/'+id)).status,404);
 const report=(await f.call('/admin/api/reports?status=closed')).data.items[0];assert.equal(report.target,null);const audit=(await f.call('/admin/api/audit')).data.items[0];assert.equal(audit.details.details.reportId,rid);assert.equal(audit.details.details.profile_id,f.other.id);assert.equal(audit.actor.id,f.owner.id);
 for(const reason of ['', ' ', 'x'.repeat(1001),'two\nlines'])assert.equal((await f.call('/admin/api/actions',{body:{action:'delete-post',targetId:otherPost,reason}})).status,400);assert(db.prepare('SELECT 1 FROM posts WHERE id=?').get(otherPost));
});
test('reports can close and reopen, and lists paginate without dropping equal timestamps',async t=>{
 const f=await fixture(t);for(let i=0;i<28;i++){const p=identity(f.app.db,'test','profile-'+i);f.app.db.prepare('UPDATE profiles SET created_at=1000 WHERE id=?').run(p.id)}const first=(await f.call('/admin/api/profiles')).data;assert.equal(first.items.length,24);assert(first.nextCursor);const second=(await f.call('/admin/api/profiles?before='+first.nextCursor)).data;assert.equal(second.items.length,6);assert.equal(new Set([...first.items,...second.items].map(p=>p.id)).size,30);assert.equal((await f.call('/admin/api/profiles?before=bad')).status,400);
 assert.equal((await f.call('/admin/api/profiles?q='+encodeURIComponent("' OR 1=1 --"))).data.items.length,0);
 const rid=Number(f.app.db.prepare('INSERT INTO reports(profile_id,kind,target_id,reason,created_at) VALUES(?,?,?,?,?)').run(f.owner.id,'profile',f.other.id,'Check account',Date.now()).lastInsertRowid);const body={action:'resolve',targetId:rid,reason:'No violation'};assert.equal((await f.call('/admin/api/actions',{body})).status,200);assert.equal((await f.call('/admin/api/actions',{body})).data.changed,false);assert.equal((await f.call('/admin/api/reports')).data.items.length,0);assert.equal((await f.call('/admin/api/actions',{body:{...body,action:'reopen',reason:'Review again'}})).status,200);assert.equal((await f.call('/admin/api/reports')).data.items.length,1);
});
test('player table sorts all matching pages without losing tied rows',async t=>{
 const f=await fixture(t),db=f.app.db;
 for(let i=0;i<31;i++){
  const p=identity(db,'sort-test','profile-'+i);
  db.prepare('UPDATE profiles SET display_name=?,created_at=?,banned=? WHERE id=?').run(['Анна','анна','Борис','борис','Ёж'][i%5],1000+i%3,i%4===0?1:0,p.id);
  for(let n=0;n<i%3;n++)db.prepare('INSERT INTO posts(profile_id,request_id,payload_hash,caption,created_at,width,height,image,thumbnail,bytes) VALUES(?,?,?,?,?,?,?,?,?,?)').run(p.id,random(),'digest','Sort test',1000,1,1,Buffer.from('x'),Buffer.from('x'),2);
 }
 async function all(sort,direction,status='all'){
  const items=[];let cursor=null,pages=0;
  do{const params=new URLSearchParams({sort,direction,status});if(cursor)params.set('before',cursor);const result=await f.call('/admin/api/profiles?'+params);assert.equal(result.status,200);items.push(...result.data.items);cursor=result.data.nextCursor;pages++;assert(pages<10)}while(cursor);
  assert.equal(new Set(items.map(p=>p.id)).size,items.length);return items;
 }
 const expected={name:'zoigram_fold(display_name) COLLATE NOCASE',status:'banned',posts:'(SELECT COUNT(*) FROM posts WHERE profile_id=profiles.id)',created:'created_at'};
 for(const sort of Object.keys(expected))for(const direction of ['asc','desc']){
  const actual=await all(sort,direction),ids=db.prepare(`SELECT id FROM profiles ORDER BY ${expected[sort]} ${direction.toUpperCase()},id ${direction.toUpperCase()}`).all().map(row=>row.id);
  assert.deepEqual(actual.map(p=>p.id),ids,sort+' '+direction);
  assert(actual.every(p=>Number.isInteger(p.posts)&&Number.isInteger(p.comments)&&typeof p.isOwner==='boolean'));
 }
 const active=await all('posts','desc','active');assert(active.every(p=>!p.banned));
 const first=(await f.call('/admin/api/profiles?sort=name&direction=asc')).data;
 assert.equal((await f.call('/admin/api/profiles?sort=posts&direction=asc&before='+encodeURIComponent(first.nextCursor))).status,400);
 for(const params of ['sort=unknown','sort=name&direction=sideways','sort=name&before=bad'])assert.equal((await f.call('/admin/api/profiles?'+params)).status,400);
});
test('audit table sorts by displayed columns with stable pages and rejects foreign cursors',async t=>{
 const f=await fixture(t),db=f.app.db,actions=['ban','unban','delete-post','set-id'],reasons=['Alpha','Beta','Gamma'];
 for(let i=0;i<33;i++)db.prepare('INSERT INTO moderation(action,target_id,reason,created_at) VALUES(?,?,?,?)').run(actions[i%actions.length],f.other.id,JSON.stringify({reason:reasons[i%reasons.length],actorId:i%2?f.owner.id:null}),1000+i%4);
 async function all(sort,direction){const items=[];let cursor=null,pages=0;do{const params=new URLSearchParams({sort,direction});if(cursor)params.set('before',cursor);const result=await f.call('/admin/api/audit?'+params);assert.equal(result.status,200);items.push(...result.data.items);cursor=result.data.nextCursor;pages++;assert(pages<10)}while(cursor);assert.equal(new Set(items.map(a=>a.id)).size,items.length);return items}
 for(const direction of ['asc','desc']){
  const actual=await all('created',direction),expected=db.prepare(`SELECT id FROM moderation ORDER BY created_at ${direction.toUpperCase()},id ${direction.toUpperCase()}`).all().map(row=>row.id);
  assert.deepEqual(actual.map(a=>a.id),expected);
 }
 for(const sort of ['action','reason','actor'])for(const direction of ['asc','desc']){
  const rows=await all(sort,direction);assert.equal(rows.length,33);assert(rows.every(row=>typeof row.reason==='string'&&!Object.hasOwn(row,'sort_value')));
  const values=rows.map(row=>sort==='action'?({ban:'Блокировка',unban:'Снятие блокировки','delete-post':'Удаление публикации','set-id':'Смена ID'}[row.action]):sort==='reason'?row.reason:row.actor?'@'+row.actor.username:'Серверная команда');
  for(let i=1;i<values.length;i++){const difference=values[i-1].localeCompare(values[i],'ru');assert(direction==='asc'?difference<=0:difference>=0,sort+' '+direction+' at '+i)}
 }
 const cursor=(await f.call('/admin/api/audit?sort=reason&direction=asc')).data.nextCursor;
 assert.equal((await f.call('/admin/api/audit?sort=actor&direction=asc&before='+encodeURIComponent(cursor))).status,400);
 for(const params of ['sort=unknown','sort=action&direction=sideways','sort=action&before=bad'])assert.equal((await f.call('/admin/api/audit?'+params)).status,400);
});
test('web assets have restrictive CSP and community strings are rendered as text',async t=>{
 const f=await fixture(t);const page=await f.request('/admin/');assert.equal(page.status,200);assert.equal(page.headers.get('x-frame-options'),'DENY');assert(page.headers.get('content-security-policy').includes("script-src 'self'"));assert.equal(page.headers.get('access-control-allow-origin'),null);const source=fs.readFileSync(require('node:path').join(__dirname,'../admin/app.js'),'utf8');new vm.Script(source);assert(!/innerHTML|outerHTML|insertAdjacentHTML|localStorage|document\.cookie|eval\(/.test(source));assert(source.includes('document.createTextNode'));assert(source.includes('node.textContent'));
});
test('Creator save updates an already loaded player without losing list state',()=>{
 const source=fs.readFileSync(require('node:path').join(__dirname,'../admin/app.js'),'utf8');
 const start=source.indexOf('function applyUpdatedItem('),end=source.indexOf('async function reloadListPreservingView(',start);assert(start>=0&&end>start,'The admin list needs an in-place update path');const update=source.slice(start,end);
 const items=Array.from({length:60},(_,i)=>({id:'player-'+i,creator:false})),filter={status:'active',sort:'name',direction:'asc'},state={session:{},route:'profiles',filter,items,cursor:'third-page'};
 let redraws=0;vm.runInNewContext(update+'\napplyUpdatedItem("profile",changed)',{state,changed:{id:'player-50',creator:true},redrawListPreservingView:()=>redraws++});
 assert.equal(state.items.length,60);assert.equal(state.items[50].creator,true);assert.equal(state.items[49].creator,false);assert.equal(state.cursor,'third-page');assert.equal(state.filter,filter);assert.equal(redraws,1);
 const metadata=source.slice(source.indexOf('function editMetadata('),source.indexOf('function confirmAction('));assert.match(metadata,/applyUpdatedItem\(profileAction\?'profile':'post',updated\)/);assert.doesNotMatch(metadata,/await load\(\)/);
 assert.match(source,/await reloadListPreservingView\(\)/,'Other moderation actions must retain the visible pages too');
});


for(const route of ['/admin/api/actions','/admin/api/announcements']){
 test('a buffered '+route+' request cannot mutate after the moderator session was revoked',async t=>{
  const http=require('node:http'),f=await fixture(t),state=await(await f.request('/admin/api/session',{headers:{Cookie:f.cookie}})).json();
  const data=Buffer.from(JSON.stringify(route.endsWith('/actions')?{action:'ban',targetId:f.other.id,reason:'Stale request'}:{title:'Stale notice',body:'Must not be saved',kind:'info',active:true}));
  let client,entered;const incoming=new Promise(resolve=>entered=resolve),listener=req=>{if(req.url===route){f.app.server.off('request',listener);entered(req)}};f.app.server.on('request',listener);
  const response=new Promise((resolve,reject)=>{client=http.request({host:'127.0.0.1',port:f.app.server.address().port,path:route,method:'POST',headers:{Cookie:f.cookie,Origin:origin,'Content-Type':'application/json','Content-Length':data.length,'X-CSRF-Token':state.csrfToken}},res=>{res.resume();res.on('end',()=>resolve(res.statusCode));res.on('error',reject)});client.on('error',reject);client.setTimeout(4000,()=>client.destroy(Error('Admin stale-body test timeout')));client.write(data.subarray(0,data.length-1))});
  try{const old=await incoming;assert.equal(old.complete,false);assert.equal((await f.call('/admin/api/logout',{method:'POST'})).status,200);client.end(data.subarray(data.length-1));assert.equal(await response,401);
   assert.equal(f.app.db.prepare('SELECT banned FROM profiles WHERE id=?').get(f.other.id).banned,0);assert.equal(f.app.db.prepare('SELECT COUNT(*) n FROM moderation').get().n,0);assert.equal(f.app.db.prepare('SELECT COUNT(*) n FROM announcements').get().n,0);
  }finally{f.app.server.off('request',listener);client.destroy();await response.catch(()=>{})}
 });
}
test('banning a player revokes approved device logins as well as existing sessions',async t=>{
 const f=await fixture(t),deviceToken=random(),deviceHash=hash(deviceToken),flowToken=random();
 f.app.db.prepare('INSERT INTO devices(secret_hash,user_code,expires_at,profile_id,consumed) VALUES(?,?,?,?,0)').run(deviceHash,'A12345B678',Date.now()+60000,f.other.id);
 f.app.db.prepare('INSERT INTO account_flows VALUES(?,?,?,?,?)').run(hash(flowToken),'device',deviceHash,null,Date.now()+60000);
 const body={action:'ban',targetId:f.other.id,reason:'Revoke all sign-in permissions'};assert.equal((await f.call('/admin/api/actions',{body})).status,200);
 assert.equal((await f.call('/admin/api/actions',{body:{...body,action:'unban'}})).status,200);
 const poll=await f.request('/api/auth/poll',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({deviceToken})});assert.equal(poll.status,410);await poll.arrayBuffer();
 assert.equal(f.app.db.prepare('SELECT COUNT(*) n FROM devices WHERE secret_hash=?').get(deviceHash).n,0);assert.equal(f.app.db.prepare('SELECT COUNT(*) n FROM account_flows WHERE token_hash=?').get(hash(flowToken)).n,0);assert.equal(f.app.db.prepare('SELECT COUNT(*) n FROM sessions WHERE profile_id=?').get(f.other.id).n,0);
});
