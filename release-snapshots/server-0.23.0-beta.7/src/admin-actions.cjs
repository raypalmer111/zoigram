'use strict';
const {transaction}=require('./store.cjs'),{setPublicId}=require('./moderation.cjs'),Metadata=require('./social-metadata.cjs');
class AdminError extends Error{constructor(status,message){super(message);this.status=status}}
const fail=(status,message)=>{throw new AdminError(status,message)};
const uuid=value=>typeof value==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(value);
function numeric(value){const s=String(value);if(!/^[1-9]\d{0,14}$/.test(s))fail(400,'Неверный номер записи.');return Number(s)}
function reasonText(value){if(typeof value!=='string'||!value.trim()||[...value].length>1000||/[\x00-\x1f\x7f]/.test(value))fail(400,'Укажите причину: от 1 до 1000 символов в одной строке.');return value.trim()}
function audit(db,action,target,reason,actorId,details){db.prepare('INSERT INTO moderation(action,target_id,reason,created_at) VALUES(?,?,?,?)').run(action,String(target),JSON.stringify({reason,actorId,details}),Date.now())}
function deleteAccount(db, target, confirmation, reason, actorId, ownerSteamId, ownerProfileId) {
 const steamOwner = ownerSteamId && db.prepare("SELECT id FROM profiles WHERE provider='steam' AND subject=?").get(ownerSteamId)?.id;
 const owner = ownerProfileId || steamOwner;
 if (!owner || actorId !== owner) fail(403, 'Удалять аккаунты может только владелец панели.');
 if (target === actorId || target === ownerProfileId || target === steamOwner) fail(403, 'Нельзя удалить аккаунт владельца панели.');
 if (typeof confirmation !== 'string' || !confirmation.replace(/^@/, '').trim()) fail(400, 'Введите текущий публичный ID аккаунта.');
 const profile = db.prepare('SELECT username FROM profiles WHERE id=?').get(target);
 if (!profile) {
  if (db.prepare("SELECT 1 FROM moderation WHERE action='delete-account' AND target_id=? LIMIT 1").get(target)) {
   return {ok:true, changed:false};
  }
  fail(404, 'Игрок не найден.');
 }
 if (confirmation.replace(/^@/, '') !== profile.username) fail(409, 'Публичный ID не совпадает. Обновите профиль и введите текущий ID.');

 // Reports use a polymorphic target, so resolve them before removing their content.
 db.prepare(`DELETE FROM reports WHERE profile_id=? OR (kind='profile' AND target_id=?)
  OR (kind='post' AND target_id IN (SELECT id FROM posts WHERE profile_id=?))
  OR (kind='story' AND target_id IN (SELECT id FROM stories WHERE profile_id=?))
  OR (kind='comment' AND target_id IN (SELECT id FROM comments WHERE profile_id=?
      OR post_id IN (SELECT id FROM posts WHERE profile_id=?)))`).run(target,target,target,target,target,target);
 // Device approvals predate ON DELETE CASCADE. Diagnostics otherwise keep anonymous entries.
 db.prepare('DELETE FROM devices WHERE profile_id=?').run(target);
 db.prepare('DELETE FROM operational_errors WHERE profile_id=?').run(target);
 db.prepare('DELETE FROM profiles WHERE id=?').run(target);
 audit(db, 'delete-account', target, reason, actorId);
 return {ok:true, changed:true};
}
function act(db,input,actor,ownerSteamId,ownerProfileId=''){
 const {action}=input,target=String(input.targetId||''),reason=reasonText(input.reason);
 if(!['set-id','set-verified','set-creator','set-like-bonus','ban','unban','delete-account','delete-post','delete-comment','delete-story','resolve','reopen'].includes(action))fail(400,'Неизвестное действие модерации.');
 if(['set-id','set-verified','set-creator','ban','unban','delete-account'].includes(action)&&!uuid(target))fail(400,'Неверный UUID аккаунта.');
 if(action==='set-creator'&&(!uuid(ownerProfileId)||actor.id!==ownerProfileId))fail(403,'Статус Creator может менять только настроенный владелец Zoigram.');
 if(action==='set-id'){
  if(typeof input.expectedPublicId!=='string')fail(400,'Откройте актуальный профиль перед сменой ID.');
  try{return setPublicId(db,target,input.publicId,reason,{actorId:actor.id,expectedPublicId:input.expectedPublicId})}catch(e){if(e.status)throw e;fail(400,e.message)}
 }
 return transaction(db,()=>{
  if(action==='delete-account')return deleteAccount(db,target,input.confirmUsername,reason,actor.id,ownerSteamId,ownerProfileId);
  let details,changed=true;
  if(action==='set-verified'||action==='set-creator'||action==='set-like-bonus'){
   if(!Number.isSafeInteger(input.expectedRevision)||input.expectedRevision<0)fail(400,'Откройте актуальную запись перед изменением.');
   if(action==='set-creator'){
    if(typeof input.creator!=='boolean')fail(400,'Укажите статус Creator.');
    const p=db.prepare('SELECT username FROM profiles WHERE id=?').get(target);if(!p)fail(404,'Игрок не найден.');
    if(target===ownerProfileId)fail(403,'Статус Creator владельца закреплён за его аккаунтом.');
    const previous=Metadata.creator(db,target,ownerProfileId);if(previous.creatorRevision!==input.expectedRevision)fail(409,'Статус Creator уже изменился. Обновите профиль.');
    changed=previous.creator!==input.creator;details={publicId:p.username,previous:previous.creator,creator:input.creator,previousRevision:previous.creatorRevision,revision:previous.creatorRevision+(changed?1:0)};
    if(changed)db.prepare('INSERT INTO creator_grants(profile_id,creator,revision,updated_at) VALUES(?,?,?,?) ON CONFLICT(profile_id) DO UPDATE SET creator=excluded.creator,revision=excluded.revision,updated_at=excluded.updated_at').run(target,input.creator?1:0,previous.creatorRevision+1,Date.now());
   }else if(action==='set-verified'){
    if(typeof input.verified!=='boolean')fail(400,'Укажите статус верификации.');
    const p=db.prepare('SELECT username FROM profiles WHERE id=?').get(target);if(!p)fail(404,'Игрок не найден.');
    const previous=Metadata.verification(db,target);if(previous.verificationRevision!==input.expectedRevision)fail(409,'Верификация уже изменилась. Обновите профиль.');
    changed=previous.verified!==input.verified;details={publicId:p.username,previous:previous.verified,verified:input.verified};
    if(changed)db.prepare('INSERT INTO profile_verifications VALUES(?,?,?,?) ON CONFLICT(profile_id) DO UPDATE SET verified=excluded.verified,revision=excluded.revision,updated_at=excluded.updated_at').run(target,input.verified?1:0,previous.verificationRevision+1,Date.now());
   }else{
    const id=numeric(target);if(!Number.isSafeInteger(input.bonusLikes)||input.bonusLikes<0||input.bonusLikes>1000000)fail(400,'Количество добавленных лайков: целое число от 0 до 1000000.');
    if(!db.prepare('SELECT 1 FROM posts WHERE id=?').get(id))fail(404,'Публикация уже удалена.');
    const previous=Metadata.likeBonus(db,id);if(previous.likeBonusRevision!==input.expectedRevision)fail(409,'Количество лайков уже изменилось. Откройте публикацию заново.');
    changed=previous.bonusLikes!==input.bonusLikes;details={previous:previous.bonusLikes,bonusLikes:input.bonusLikes,delta:input.bonusLikes-previous.bonusLikes};
    if(changed)db.prepare('INSERT INTO post_like_bonuses VALUES(?,?,?,?) ON CONFLICT(post_id) DO UPDATE SET amount=excluded.amount,revision=excluded.revision,updated_at=excluded.updated_at').run(id,input.bonusLikes,previous.likeBonusRevision+1,Date.now());
   }
  }else if(action==='ban'||action==='unban'){
   const p=db.prepare('SELECT * FROM profiles WHERE id=?').get(target);if(!p)fail(404,'Игрок не найден.');
   if(action==='ban'&&(p.id===actor.id||(p.provider==='steam'&&p.subject===ownerSteamId)))fail(403,'Нельзя заблокировать владельца панели.');
   const banned=action==='ban'?1:0;changed=p.banned!==banned;details={publicId:p.username,name:p.display_name};
   if(changed)db.prepare('UPDATE profiles SET banned=? WHERE id=?').run(banned,target);if(banned){db.prepare('DELETE FROM sessions WHERE profile_id=?').run(target);db.prepare('DELETE FROM admin_sessions WHERE profile_id=?').run(target);db.prepare('DELETE FROM devices WHERE profile_id=?').run(target)}
  }else if(action==='delete-story'){
   const id=numeric(target),row=db.prepare('SELECT id,profile_id,caption,created_at,deleted_at FROM stories WHERE id=?').get(id);if(!row)fail(404,'Запись уже удалена или не найдена.');details={...row};
   if(input.reportId!==undefined){const rid=numeric(input.reportId),report=db.prepare('SELECT * FROM reports WHERE id=?').get(rid);if(!report||report.kind!=='story'||report.target_id!==target)fail(409,'Жалоба не относится к выбранной записи.');db.prepare('UPDATE reports SET resolved=1 WHERE id=?').run(rid);details.reportId=rid}
   changed=row.deleted_at===null;if(changed)db.prepare('UPDATE stories SET deleted_at=?,image=NULL,thumbnail=NULL,bytes=0 WHERE id=?').run(Date.now(),id);
  }else if(action==='delete-post'||action==='delete-comment'){
   const id=numeric(target),post=action==='delete-post';
   const row=post?db.prepare('SELECT p.id,p.profile_id,p.caption,p.bytes,a.username FROM posts p JOIN profiles a ON a.id=p.profile_id WHERE p.id=?').get(id):db.prepare('SELECT c.id,c.post_id,c.profile_id,c.text,a.username FROM comments c JOIN profiles a ON a.id=c.profile_id WHERE c.id=?').get(id);
   if(!row)fail(404,'Запись уже удалена или не найдена.');details={...row};
   if(input.reportId!==undefined){const rid=numeric(input.reportId),report=db.prepare('SELECT * FROM reports WHERE id=?').get(rid);if(!report||report.kind!==(post?'post':'comment')||report.target_id!==target)fail(409,'Жалоба не относится к выбранной записи.');db.prepare('UPDATE reports SET resolved=1 WHERE id=?').run(rid);details.reportId=rid}
   db.prepare(post?'DELETE FROM posts WHERE id=?':'DELETE FROM comments WHERE id=?').run(id);
  }else{
   const id=numeric(target),r=db.prepare('SELECT * FROM reports WHERE id=?').get(id);if(!r)fail(404,'Жалоба не найдена.');const resolved=action==='resolve'?1:0;changed=r.resolved!==resolved;details={kind:r.kind,targetId:r.target_id};if(changed)db.prepare('UPDATE reports SET resolved=? WHERE id=?').run(resolved,id);
  }
  if(changed)audit(db,action,target,reason,actor.id,details);return {ok:true,changed};
 });
}
module.exports={act,AdminError,fail,numeric,uuid};
