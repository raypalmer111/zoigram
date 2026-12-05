'use strict';

const test=require('node:test'),assert=require('node:assert/strict'),crypto=require('node:crypto');
const {createApp}=require('../src/app.cjs');
const {identity,session,random,hash}=require('../src/store.cjs');

const ORIGIN='https://zoigram.example',OWNER='76561198000000001',DAY=86400000;

async function fixture(t){
 const app=createApp({database:':memory:',origin:ORIGIN,secret:Buffer.alloc(32,7),ownerSteamId:OWNER});
 await new Promise(resolve=>app.server.listen(0,'127.0.0.1',resolve));t.after(()=>app.close());
 const owner=identity(app.db,'steam',OWNER),token=random();
 app.db.prepare('INSERT INTO admin_sessions VALUES(?,?,?,?)').run(crypto.randomUUID(),hash(token),owner.id,Date.now()+3600000);
 const cookie='__Host-zoigram_admin='+token;
 async function get(route,headers={Cookie:cookie}){
  const response=await fetch('http://127.0.0.1:'+app.server.address().port+route,{headers});
  return {status:response.status,body:await response.json()};
 }
 function old(subject,days=40){const p=identity(app.db,'test',subject);app.db.prepare('UPDATE profiles SET created_at=? WHERE id=?').run(Date.now()-days*DAY,p.id);return p}
 return {app,owner,get,old};
}

test('inactive preview is owner-only and labels the uncertainty',async t=>{
 const f=await fixture(t),p=f.old('empty');
 const anonymous=await f.get('/admin/api/inactive',{Authorization:'Bearer '+session(f.app.db,p.id).token});
 assert.equal(anonymous.status,401);
 const result=await f.get('/admin/api/inactive');
 assert.equal(result.status,200);assert.equal(result.body.days,30);assert.equal(result.body.mode,'empty');
 assert.equal(result.body.total,0,'An account with an active session is not an empty-shell candidate');
 assert.match(result.body.warning,/не доказательство неактивности/);
 assert.equal(result.body.nextCursor,null);
});

test('empty shells exclude protected accounts and accounts with credentials or content',async t=>{
 const f=await fixture(t),db=f.app.db;
 const empty=f.old('empty'),banned=f.old('banned'),fresh=identity(db,'test','fresh');
 db.prepare('UPDATE profiles SET banned=1 WHERE id=?').run(banned.id);
 const creator=f.old('creator');db.prepare('INSERT INTO creator_grants VALUES(?,?,?,?)').run(creator.id,1,1,Date.now());
 const verified=f.old('verified');db.prepare('INSERT INTO profile_verifications VALUES(?,?,?,?)').run(verified.id,1,1,Date.now());
 const withSession=f.old('session');session(db,withSession.id);
 const withCredentials=f.old('credentials');db.prepare('INSERT INTO account_credentials VALUES(?,?,?,?,?,?)').run(withCredentials.id,'account_login','hash','recovery',Date.now()-40*DAY,Date.now()-40*DAY);
 const withPost=f.old('post');db.prepare('INSERT INTO posts(profile_id,request_id,payload_hash,caption,created_at,width,height,image,thumbnail,bytes) VALUES(?,?,?,?,?,?,?,?,?,?)').run(withPost.id,random(),'digest','old',Date.now()-39*DAY,1,1,Buffer.from('x'),Buffer.from('x'),2);
 const withLike=f.old('like');const postId=db.prepare('SELECT id FROM posts WHERE profile_id=?').get(withPost.id).id;db.prepare('INSERT INTO likes VALUES(?,?)').run(withLike.id,postId);
 const recentlySeen=f.old('recently-seen');db.prepare('UPDATE profiles SET last_seen_at=? WHERE id=?').run(Date.now()-DAY,recentlySeen.id);
 const rows=(await f.get('/admin/api/inactive')).body;
 assert.equal(rows.total,2);assert.deepEqual(new Set(rows.items.map(x=>x.id)),new Set([empty.id,banned.id]));
 assert(rows.items.every(x=>x.lastEvidenceAt===null&&x.createdAt<Date.now()-30*DAY));
 assert(!rows.items.some(x=>x.id===f.owner.id||x.id===fresh.id));
 const quiet=(await f.get('/admin/api/inactive?mode=quiet')).body;
 assert.equal(quiet.total,5);assert(quiet.items.some(x=>x.id===withCredentials.id&&x.hasCredentials));
 assert(quiet.items.some(x=>x.id===withPost.id&&x.postCount===1));
 assert(quiet.items.some(x=>x.id===withLike.id&&x.likeCount===1));
});

test('duration and cursor validation protect a stable read-only preview',async t=>{
 const f=await fixture(t),db=f.app.db;
 for(let i=0;i<30;i++)f.old('page-'+i,40);
 const before={profiles:db.prepare('SELECT COUNT(*) n FROM profiles').get().n,moderation:db.prepare('SELECT COUNT(*) n FROM moderation').get().n};
 const first=(await f.get('/admin/api/inactive')).body;assert.equal(first.total,30);assert.equal(first.items.length,24);assert(first.nextCursor);
 const second=(await f.get('/admin/api/inactive?before='+encodeURIComponent(first.nextCursor))).body;
 assert.equal(second.total,30);assert.equal(second.items.length,6);assert.equal(second.nextCursor,null);
 assert.equal(new Set([...first.items,...second.items].map(x=>x.id)).size,30);
 for(const query of ['days=31','days=030','mode=delete','before=bad','mode=quiet&before='+first.nextCursor])assert.equal((await f.get('/admin/api/inactive?'+query)).status,400,query);
 for(const days of [90,180,365]){const result=(await f.get('/admin/api/inactive?days='+days)).body;assert.equal(result.total,0)}
 assert.equal(db.prepare('SELECT COUNT(*) n FROM profiles').get().n,before.profiles);
 assert.equal(db.prepare('SELECT COUNT(*) n FROM moderation').get().n,before.moderation);
});
