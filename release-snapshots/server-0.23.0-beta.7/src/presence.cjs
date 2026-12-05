'use strict';

const {SESSION_LIFETIME_MS}=require('./store.cjs');
const UUID=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
const ONLINE_MS=120000;
const WRITE_MS=60000;
const RENEW_IF_REMAINING_MS=SESSION_LIFETIME_MS-86400000;

function createPresence({db,clock=Date.now,fail,json,send,limit,blocked}){
 const sessionsByProfile=new Map();
 const own=db.prepare('SELECT presence_visible,last_seen_at FROM profiles WHERE id=?');
 const record=db.prepare('UPDATE profiles SET last_seen_at=? WHERE id=? AND (last_seen_at IS NULL OR last_seen_at<?)');
 const renew=db.prepare('UPDATE sessions SET expires_at=? WHERE id=? AND expires_at>? AND expires_at<=?');
 const liveSession=db.prepare('SELECT 1 FROM sessions WHERE id=? AND profile_id=? AND expires_at>?');
 const visibility=db.prepare('UPDATE profiles SET presence_visible=?,last_seen_at=CASE WHEN ?=1 THEN ? ELSE last_seen_at END WHERE id=?');

 function heartbeat(session){
  const at=clock();
  let expiresAt=session.expires_at;
  if(expiresAt<=at+RENEW_IF_REMAINING_MS){
   const next=at+SESSION_LIFETIME_MS;
   if(renew.run(next,session.id,at,at+RENEW_IF_REMAINING_MS).changes)expiresAt=next;
  }
  let sessions=sessionsByProfile.get(session.profile_id);
  if(!sessions){sessions=new Map();sessionsByProfile.set(session.profile_id,sessions);}
  sessions.set(session.id,at);
  // The WHERE clause bounds writes to one per account per minute, including
  // accounts with multiple open sessions. Hidden accounts remain private on lookup.
  record.run(at,session.profile_id,at-WRITE_MS);
  return {ok:true,serverTime:at,onlineForSeconds:ONLINE_MS/1000,expiresAt};
 }
 function clearSession(id,profileId){
  const sessions=sessionsByProfile.get(profileId);
  if(sessions && sessions.delete(id) && !sessions.size)sessionsByProfile.delete(profileId);
 }
 function clean(){
  const cutoff=clock()-ONLINE_MS;
  for(const [profileId,sessions] of sessionsByProfile){
   for(const [id,at] of sessions)if(at<=cutoff)sessions.delete(id);
   if(!sessions.size)sessionsByProfile.delete(profileId);
  }
 }
 function online(profileId,now){
  const sessions=sessionsByProfile.get(profileId);
  if(!sessions)return false;
  for(const [id,at] of sessions){
   if(at>now-ONLINE_MS && liveSession.get(id,profileId,now))return true;
   sessions.delete(id);
  }
  sessionsByProfile.delete(profileId);
  return false;
 }
 function self(id){const row=own.get(id);return {visible:row?.presence_visible!==0,lastSeenAt:row?.last_seen_at??null}}

 function lookup(viewer,ids){
  const unique=[...new Set(ids)];if(!unique.length)return {items:[]};
  const rows=db.prepare('SELECT id,banned,presence_visible,last_seen_at FROM profiles WHERE id IN ('+unique.map(()=>'?').join(',')+')').all(...unique);
  const byId=new Map(rows.map(row=>[row.id,row]));
  const at=clock();
  return {items:unique.map(id=>{
   const row=byId.get(id);
   if(!row||row.banned||row.presence_visible===0||blocked(viewer,id))return {id,online:false,lastSeenAt:null,visible:false};
   return {id,online:online(id,at),lastSeenAt:row.last_seen_at==null?null:Math.floor(row.last_seen_at/60000)*60000,visible:true};
  })};
 }

 async function handle(req,res,u,session){
  const p=u.pathname,m=req.method;
  if(p==='/api/presence/heartbeat'&&m==='POST'){
   limit('presence-heartbeat:'+session.id,12,60000);const body=await json(req,128);
   if(!body||typeof body!=='object'||Array.isArray(body)||Object.keys(body).length)fail(400,'Проверьте параметры запроса.');
   return send(res,200,heartbeat(session)),true;
  }
  if(p==='/api/presence'&&m==='DELETE'){
   limit('presence-close:'+session.id,20,60000);clearSession(session.id,session.profile_id);return send(res,200,{ok:true}),true;
  }
  if(p==='/api/presence'&&m==='GET'){
   limit('presence-lookup:'+session.profile_id,60,60000);
   const all=u.searchParams.getAll('ids');if(all.length>1)fail(400,'Проверьте параметры запроса.');
   const raw=all[0]||'';if(raw.length>2048)fail(400,'Проверьте параметры запроса.');
   const ids=raw?raw.split(','):[];
   if(ids.length>50||ids.some(id=>!UUID.test(id)))fail(400,'Проверьте параметры запроса.');
   return send(res,200,lookup(session.profile_id,ids)),true;
  }
  if(p==='/api/me/presence'&&m==='GET')return send(res,200,self(session.profile_id)),true;
  if(p==='/api/me/presence'&&m==='PUT'){
   limit('presence-setting:'+session.profile_id,20,3600000);
   const body=await json(req,256);
   if(!body||typeof body!=='object'||Array.isArray(body)||Object.keys(body).length!==1||typeof body.visible!=='boolean')fail(400,'Проверьте параметры запроса.');
   visibility.run(body.visible?1:0,body.visible?1:0,clock(),session.profile_id);
   return send(res,200,self(session.profile_id)),true;
  }
  return false;
 }
 return {handle,clearSession,clean,heartbeat,lookup,self};
}

module.exports={createPresence,ONLINE_MS,WRITE_MS};
