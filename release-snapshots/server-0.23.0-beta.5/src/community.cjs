'use strict';
const crypto=require('node:crypto');
const {transaction}=require('./store.cjs'),Albums=require('./albums.cjs'),Metadata=require('./social-metadata.cjs'),Locations=require('./locations.cjs');
const DAY=86400000,HOUR=3600000;
const visibility=`a.banned=0 AND NOT EXISTS(SELECT 1 FROM blocks b WHERE (b.blocker_id=? AND b.blocked_id=p.profile_id) OR (b.blocker_id=p.profile_id AND b.blocked_id=?))`;
const postFields='p.id,p.profile_id,p.caption,p.created_at,p.width,p.height';
const storyFields='p.id,p.profile_id,p.request_id,p.payload_hash,p.caption,p.created_at,p.expires_at,p.width,p.height,p.bytes,p.deleted_at';
const fold=value=>value.normalize('NFKC').toLowerCase().normalize('NFC');
function hashtags(caption){return [...new Set(Array.from(fold(caption).matchAll(/(?:^|[^\p{L}\p{M}\p{N}_])#([\p{L}\p{N}_][\p{L}\p{M}\p{N}_]{0,63})(?![\p{L}\p{M}\p{N}_])/gu),m=>m[1]))].slice(0,50)}
function syncHashtags(db,id,caption){db.prepare('DELETE FROM post_hashtags WHERE post_id=?').run(id);const insert=db.prepare('INSERT INTO post_hashtags(post_id,tag) VALUES(?,?)');for(const tag of hashtags(caption))insert.run(id,tag)}
function usedBytes(db){return db.prepare('SELECT (SELECT COALESCE(SUM(bytes),0) FROM posts)+(SELECT COALESCE(SUM(bytes),0) FROM stories)+(SELECT COALESCE(SUM(bytes),0) FROM avatars)+(SELECT COALESCE(SUM(bytes),0) FROM upload_parts) n').get().n}
function createCommunity({db,origin,secret,budget,fail,text,key,json,send,authorize,limit,transport,profile,blocked,postDto,visiblePost,ownerProfileId,clock=Date.now}){
 const before=u=>{const v=u.searchParams.get('before');if(v&&!/^[1-9]\d{0,14}$/.test(v))fail(400,'Неверная страница.');return v?Number(v):Number.MAX_SAFE_INTEGER};
 const id=value=>{if(!/^[1-9]\d{0,14}$/.test(String(value)))fail(400,'Неверный идентификатор.');return Number(value)};
 const page=(rows,s,field='id')=>({posts:rows.slice(0,10).map(p=>postDto(p,s)),nextCursor:rows.length>10?String(rows[9][field]):null});
 function clean(){db.prepare('UPDATE stories SET image=NULL,thumbnail=NULL,bytes=0 WHERE expires_at<=? AND bytes>0').run(clock())}
 function storyRow(storyId,uid){if(!Number.isSafeInteger(storyId)||storyId<1)fail(400,'Неверный идентификатор.');const row=db.prepare('SELECT '+storyFields+' FROM stories p JOIN profiles a ON a.id=p.profile_id WHERE p.id=? AND p.deleted_at IS NULL AND p.expires_at>? AND '+visibility).get(storyId,clock(),uid,uid);if(!row)fail(404,'История недоступна.');return row}
 const sign=value=>crypto.createHmac('sha256',secret).update('story:'+value).digest('base64url');
 function storyDto(row,s){const mediaExpiresAt=Math.min(clock()+15*60000,row.expires_at,s.expires_at),payload=Buffer.from(JSON.stringify({p:row.id,s:s.id,e:mediaExpiresAt})).toString('base64url'),grant=payload+'.'+sign(payload),base=origin+'/api/story-media/'+row.id+'?grant='+grant;return {id:row.id,author:profile(row.profile_id,s.profile_id),caption:row.caption,createdAt:row.created_at,expiresAt:row.expires_at,width:row.width,height:row.height,mediaExpiresAt,imageUrl:base,thumbnailUrl:base+'&size=thumb'}}
 async function media(req,res,u){const match=u.pathname.match(/^\/api\/story-media\/([1-9]\d{0,14})$/);if(!match||req.method!=='GET')return false;
  const grant=u.searchParams.get('grant')||'',bad=()=>fail(403,'Ссылка истекла. Обновите историю.',{code:'media_invalid'});if(grant.length>1000)bad();const [payload,sig,...extra]=grant.split('.'),expected=sign(payload||'');if(extra.length||!/^[A-Za-z0-9_-]{43}$/.test(sig||'')||!crypto.timingSafeEqual(Buffer.from(sig),Buffer.from(expected)))bad();let g;try{g=JSON.parse(Buffer.from(payload,'base64url').toString('utf8'))}catch{bad()}
  if(!g||g.p!==Number(match[1])||typeof g.s!=='string'||!Number.isFinite(g.e))bad();if(g.e<=clock())fail(403,'Ссылка истекла. Обновите историю.',{code:'media_expired'});
  const s=db.prepare('SELECT s.* FROM sessions s JOIN profiles a ON a.id=s.profile_id WHERE s.id=? AND s.expires_at>? AND a.banned=0').get(g.s,clock());if(!s)fail(403,'Войдите заново.',{code:'media_session_ended'});res.zoigramSession=s;storyRow(g.p,s.profile_id);const column=u.searchParams.get('size')==='thumb'?'thumbnail':'image',image=db.prepare('SELECT '+column+' image FROM stories WHERE id=?').get(g.p)?.image;if(!image)fail(404,'История недоступна.');res.writeHead(200,{'Content-Type':'image/jpeg','Content-Length':image.length,'Cache-Control':'private, no-store'});res.end(Buffer.from(image));return true;
 }
 function collection(cid,uid){const row=db.prepare('SELECT * FROM collections WHERE id=? AND profile_id=?').get(cid,uid);if(!row)fail(404,'Коллекция недоступна.');return row}
 function collectionDto(row,uid){const count=db.prepare('SELECT COUNT(*) n FROM collection_posts c JOIN posts p ON p.id=c.post_id JOIN profiles a ON a.id=p.profile_id WHERE c.collection_id=? AND '+visibility).get(row.id,uid,uid).n;return {id:row.id,name:row.name,createdAt:row.created_at,postCount:count}}
 function creatorState(uid,row){const at=clock();return {ability:'filming_learning',profileId:uid,multiplier:1.1,durationRealSeconds:3600,serverTime:at,requestId:row?.request_id||null,activationId:row?.id||null,activeUntil:row?.active_until||null,nextAvailableAt:row?.next_available_at||null,active:!!row&&row.active_until>at,ready:!row||row.next_available_at<=at}}
 const latest=uid=>db.prepare('SELECT * FROM creator_activations WHERE profile_id=? ORDER BY created_at DESC,id DESC LIMIT 1').get(uid);
 function requireCreator(uid){if(!Metadata.creator(db,uid,ownerProfileId).creator)fail(403,'Суперспособность доступна только креаторам.')}
 async function handle(req,res,u,s){const p=u.pathname,m=req.method,uid=s.profile_id;
  if(p==='/api/me/creator-power'&&['GET','POST'].includes(m)){
   requireCreator(uid);if(u.search)fail(400,'Проверьте параметры запроса.');if(m==='GET'){send(res,200,creatorState(uid,latest(uid)));return true}
   limit('creator-power:'+uid,20,3600000);const b=await json(req,2048);if(Object.keys(b).some(k=>k!=='requestId'))fail(400,'Проверьте параметры запроса.');const requestId=key(b.requestId);
   const result=transaction(db,()=>{requireCreator(uid);const existing=db.prepare('SELECT * FROM creator_activations WHERE profile_id=? AND request_id=?').get(uid,requestId);if(existing)return {...creatorState(uid,existing),repeated:true,ready:creatorState(uid,latest(uid)).ready};const last=latest(uid),at=clock();if(last&&last.next_available_at>at)fail(409,'Суперспособность перезаряжается.',{code:'creator_cooldown',retryAfter:Math.max(1,Math.ceil((last.next_available_at-at)/1000))});const row={id:crypto.randomUUID(),request_id:requestId,active_until:at+HOUR,next_available_at:at+DAY};db.prepare('INSERT INTO creator_activations(id,profile_id,request_id,created_at,active_until,next_available_at) VALUES(?,?,?,?,?,?)').run(row.id,uid,requestId,at,row.active_until,row.next_available_at);return creatorState(uid,row)});send(res,result.repeated?200:201,result);return true;
  }
  const mood=p.match(/^\/api\/posts\/([1-9]\d{0,14})\/mood-bonus$/);
  if(mood&&m==='POST'){
   limit('mood-claim:'+uid,60,3600000);const b=await json(req,2048);if(Object.keys(b).some(k=>k!=='requestId'))fail(400,'Проверьте параметры запроса.');const requestId=key(b.requestId),postId=id(mood[1]);
   const row=transaction(db,()=>{const post=visiblePost(postId,uid);if(post.profile_id!==uid)fail(403,'Бонус настроения доступен только за свою новую публикацию.');const existing=db.prepare('SELECT * FROM mood_claims WHERE post_id=?').get(postId);if(existing)return existing;const reused=db.prepare('SELECT 1 FROM mood_claims WHERE profile_id=? AND request_id=?').get(uid,requestId);if(reused)fail(409,'Идентификатор запроса уже использован.');const at=clock();if(post.created_at<at-10*60000||post.created_at>at)fail(410,'Время получения бонуса за эту публикацию истекло.');db.prepare('INSERT INTO mood_claims(post_id,profile_id,request_id,activation_id,created_at,grant_expires_at) VALUES(?,?,?,?,?,?)').run(postId,uid,requestId,crypto.randomUUID(),at,at+120000);return db.prepare('SELECT * FROM mood_claims WHERE post_id=?').get(postId)});
   send(res,200,{activationId:row.activation_id,postId:row.post_id,profileId:uid,ability:'shared_moment',durationGameMinutes:120,moodDelta:1,issuedAt:row.created_at,serverTime:clock(),grantExpiresAt:row.grant_expires_at});return true;
  }
  if(m==='GET'&&p==='/api/posts/search'){
   const query=text(u.searchParams.get('q')||'',100,true),cursor=before(u),folded=fold(query),tag=folded.startsWith('#');let term=folded;
   if(tag){term=folded.slice(1);if(!/^[\p{L}\p{N}_][\p{L}\p{M}\p{N}_]{0,63}$/u.test(term))fail(400,'Проверьте хештег.');}
   const rows=db.prepare('SELECT '+postFields+' FROM posts p JOIN profiles a ON a.id=p.profile_id WHERE p.id<? AND '+visibility+' AND '+(tag?'EXISTS(SELECT 1 FROM post_hashtags h WHERE h.post_id=p.id AND h.tag=?)':'instr(zoigram_fold(p.caption),?)>0')+' ORDER BY p.id DESC LIMIT 11').all(cursor,uid,uid,term);send(res,200,page(rows,s));return true;
  }
  if(m==='GET'&&p==='/api/locations'){
   const mapId=u.searchParams.get('mapId');if(mapId!==null)Locations.normalize({mapId,siteId:'catalog',name:'catalog'},fail);
   const rows=db.prepare('SELECT l.map_id,l.site_id,MAX(l.post_id) last_post,COUNT(*) post_count FROM post_locations l JOIN posts p ON p.id=l.post_id JOIN profiles a ON a.id=p.profile_id WHERE '+visibility+' AND (? IS NULL OR l.map_id=?) GROUP BY l.map_id,l.site_id ORDER BY last_post DESC LIMIT 100').all(uid,uid,mapId,mapId);
   send(res,200,{locations:rows.map(row=>({...Locations.read(db,row.last_post),postCount:row.post_count}))});return true;
  }
  if(m==='GET'&&p==='/api/locations/posts'){
   const location=Locations.normalize({mapId:u.searchParams.get('mapId'),siteId:u.searchParams.get('siteId'),name:'query'},fail),rows=db.prepare('SELECT '+postFields+' FROM post_locations l JOIN posts p ON p.id=l.post_id JOIN profiles a ON a.id=p.profile_id WHERE l.map_id=? AND l.site_id=? AND p.id<? AND '+visibility+' ORDER BY p.id DESC LIMIT 11').all(location.mapId,location.siteId,before(u),uid,uid);send(res,200,page(rows,s));return true;
  }
  if(p==='/api/collections'&&m==='GET'){const rows=db.prepare('SELECT * FROM collections WHERE profile_id=? ORDER BY id DESC').all(uid);send(res,200,{collections:rows.map(row=>collectionDto(row,uid))});return true}
  if(p==='/api/collections'&&m==='POST'){
   limit('collection-edit:'+uid,60,3600000);const b=await json(req,2048),name=text(b.name,40,true),nameKey=fold(name);
   const cid=transaction(db,()=>{const existing=db.prepare('SELECT id FROM collections WHERE profile_id=? AND name_key=?').get(uid,nameKey);if(existing)return existing.id;if(db.prepare('SELECT COUNT(*) n FROM collections WHERE profile_id=?').get(uid).n>=30)fail(409,'Можно создать не больше 30 коллекций.');return Number(db.prepare('INSERT INTO collections(profile_id,name,name_key,created_at) VALUES(?,?,?,?)').run(uid,name,nameKey,clock()).lastInsertRowid)});send(res,201,{collection:collectionDto(collection(cid,uid),uid)});return true;
  }
  const col=p.match(/^\/api\/collections\/([1-9]\d{0,14})(?:\/(posts)(?:\/([1-9]\d{0,14}))?)?$/);
  if(col){const cid=id(col[1]),row=collection(cid,uid),postId=col[3]?id(col[3]):null;
   if(!col[2]&&m==='PATCH'){limit('collection-edit:'+uid,60,3600000);const b=await json(req,2048),name=text(b.name,40,true),nameKey=fold(name);collection(cid,uid);const duplicate=db.prepare('SELECT id FROM collections WHERE profile_id=? AND name_key=? AND id<>?').get(uid,nameKey,cid);if(duplicate)fail(409,'Коллекция с таким названием уже существует.');db.prepare('UPDATE collections SET name=?,name_key=? WHERE id=?').run(name,nameKey,cid);send(res,200,{collection:collectionDto(collection(cid,uid),uid)});return true}
   if(!col[2]&&m==='DELETE'){db.prepare('DELETE FROM collections WHERE id=?').run(cid);send(res,200,{ok:true});return true}
   if(col[2]&&!postId&&m==='GET'){const rows=db.prepare('SELECT '+postFields+',c.id collection_post_id FROM collection_posts c JOIN posts p ON p.id=c.post_id JOIN profiles a ON a.id=p.profile_id WHERE c.collection_id=? AND c.id<? AND '+visibility+' ORDER BY c.id DESC LIMIT 11').all(cid,before(u),uid,uid);send(res,200,{collection:collectionDto(row,uid),...page(rows,s,'collection_post_id')});return true}
   if(postId&&['PUT','DELETE'].includes(m)){if(m==='PUT'){visiblePost(postId,uid);transaction(db,()=>{db.prepare('INSERT OR IGNORE INTO bookmarks(profile_id,post_id,created_at) VALUES(?,?,?)').run(uid,postId,clock());db.prepare('INSERT OR IGNORE INTO collection_posts(collection_id,post_id,created_at) VALUES(?,?,?)').run(cid,postId,clock())})}else db.prepare('DELETE FROM collection_posts WHERE collection_id=? AND post_id=?').run(cid,postId);send(res,200,{ok:true,collection:collectionDto(row,uid)});return true}
  }
  if(p==='/api/stories'&&m==='GET'){
   const author=u.searchParams.get('profile');if(author){profile(author,uid);if(blocked(uid,author))fail(404,'Профиль недоступен.');}
   const rows=db.prepare('SELECT '+storyFields+' FROM stories p JOIN profiles a ON a.id=p.profile_id WHERE p.id<? AND p.expires_at>? AND p.deleted_at IS NULL AND (? IS NULL OR p.profile_id=?) AND '+visibility+' ORDER BY p.id DESC LIMIT 21').all(before(u),clock(),author,author,uid,uid);send(res,200,{stories:rows.slice(0,20).map(row=>storyDto(row,s)),nextCursor:rows.length>20?String(rows[19].id):null,serverTime:clock()});return true;
  }
  if(p==='/api/stories'&&m==='POST'){
   limit('story-upload:'+uid,30,3600000);const lease=transport.admit(req,res);try{
    const b=await json(req,12*1024*1024),requestId=key(b.requestId),caption=text(b.caption||'',500);if(Object.hasOwn(b,'imagesBase64'))fail(400,'История содержит одну фотографию.');const {inputs,digest}=Albums.decode(b,caption,fail);req.zoigramImageBytes=inputs[0].length;delete b.imageBase64;
    function previous(){const row=db.prepare('SELECT '+storyFields+' FROM stories p WHERE profile_id=? AND request_id=?').get(uid,requestId);if(row&&row.payload_hash!==digest)fail(409,'Идентификатор запроса уже использован.');if(row&&(row.deleted_at!==null||row.expires_at<=clock()))fail(410,'Эта история истекла или была удалена.');return row}
    let row=previous();if(row){send(res,200,{story:storyDto(row,s),repeated:true});return true}
    function daily(){const recent=db.prepare('SELECT COUNT(*) n,MIN(created_at) oldest FROM stories WHERE profile_id=? AND created_at>?').get(uid,clock()-DAY);if(recent.n>=4)fail(429,'Можно опубликовать не больше 4 историй в сутки.',{code:'daily_stories_limit',retryAfter:Math.max(1,Math.ceil((recent.oldest+DAY-clock())/1000))})}
    daily();await lease.process();authorize(req);const [photo]=await Albums.convert(inputs,fail);lease.check();authorize(req);
    row=transaction(db,()=>{const prior=previous();if(prior)return prior;daily();clean();if(usedBytes(db)+photo.bytes>budget)fail(507,'Хранилище заполнено. Владелец сервера уже может освободить место.');const at=clock(),sid=Number(db.prepare('INSERT INTO stories(profile_id,request_id,payload_hash,caption,created_at,expires_at,width,height,image,thumbnail,bytes) VALUES(?,?,?,?,?,?,?,?,?,?,?)').run(uid,requestId,digest,caption,at,at+DAY,photo.width,photo.height,photo.image,photo.thumbnail,photo.bytes).lastInsertRowid);return db.prepare('SELECT '+storyFields+' FROM stories p WHERE id=?').get(sid)});send(res,201,{story:storyDto(row,s)});return true;
   }finally{lease.release()}
  }
  const story=p.match(/^\/api\/stories\/([1-9]\d{0,14})$/);
  if(story&&['GET','DELETE'].includes(m)){const row=storyRow(id(story[1]),uid);if(m==='GET')send(res,200,{story:storyDto(row,s)});else{if(row.profile_id!==uid)fail(403,'Можно удалить только свою историю.');db.prepare('UPDATE stories SET deleted_at=?,image=NULL,thumbnail=NULL,bytes=0 WHERE id=?').run(clock(),row.id);send(res,200,{ok:true})}return true}
  return false;
 }
 return {handle,media,clean,storyRow};
}
module.exports={createCommunity,syncHashtags,hashtags,usedBytes};
