'use strict';
const fs=require('node:fs'),path=require('node:path');
const {hash,random,transaction}=require('./store.cjs'),Albums=require('./albums.cjs'),{usedBytes}=require('./community.cjs');
const LIFETIME=10*60000,SOURCE_BYTES=64*1024*1024;

function migrate(db){
 db.exec(`
 CREATE TABLE IF NOT EXISTS post_media(post_id INTEGER PRIMARY KEY REFERENCES posts(id) ON DELETE CASCADE,revision INTEGER NOT NULL CHECK(revision>0),updated_at INTEGER NOT NULL);
 CREATE TABLE IF NOT EXISTS photo_edit_tokens(token_hash TEXT PRIMARY KEY,session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,profile_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,post_id INTEGER NOT NULL REFERENCES posts(id) ON DELETE CASCADE,photo_index INTEGER NOT NULL CHECK(photo_index BETWEEN 0 AND 4),expected_version INTEGER NOT NULL CHECK(expected_version>=0),created_at INTEGER NOT NULL,expires_at INTEGER NOT NULL,completed_digest TEXT,completed_version INTEGER,CHECK((completed_digest IS NULL AND completed_version IS NULL) OR (completed_digest IS NOT NULL AND completed_version>expected_version)));
 CREATE INDEX IF NOT EXISTS photo_edit_tokens_expiry ON photo_edit_tokens(expires_at);
 `);
}
const mediaVersion=(db,id)=>db.prepare('SELECT revision FROM post_media WHERE post_id=?').get(id)?.revision||0;

function createPhotoEdit({db,origin,budget,fail,limit,json,send,authorize,transport,postDto,visiblePost,ownerProfileId='',clock=Date.now}){
 const clean=()=>db.prepare('DELETE FROM photo_edit_tokens WHERE expires_at<=?').run(clock());
 const conflict=()=>fail(409,'Фотография уже изменена. Откройте публикацию заново.',{code:'photo_edit_conflict'});
 const expired=req=>{req.zoigramCloseConnection=!req.complete;fail(403,'Ссылка для замены фото истекла. Откройте новую из публикации.',{code:'photo_edit_expired'});};
 function requireOwner(req,profileId){if(!ownerProfileId||profileId!==ownerProfileId){req.zoigramCloseConnection=!req.complete;fail(403,'Замена фотографий доступна только владельцу Zoigram.',{code:'photo_edit_forbidden'});}}
 function owned(postId,s){const post=visiblePost(postId,s.profile_id);if(post.profile_id!==s.profile_id)fail(403,'Можно изменить только свою публикацию.');return post;}
 function indexExists(postId,index){if(!Number.isInteger(index)||index<0||index>=Albums.MAX_PHOTOS||index>0&&!db.prepare('SELECT 1 FROM post_photos WHERE post_id=? AND position=?').get(postId,index))fail(400,'Проверьте параметры запроса.');}
 function ticket(req){
  const token=(req.headers.authorization||'').match(/^PhotoEdit ([A-Za-z0-9_-]{43})$/)?.[1];if(!token)expired(req);
  const row=db.prepare(`SELECT t.*,s.expires_at session_expires_at FROM photo_edit_tokens t
   JOIN sessions s ON s.id=t.session_id AND s.profile_id=t.profile_id
   JOIN profiles a ON a.id=t.profile_id AND a.banned=0
   JOIN posts p ON p.id=t.post_id AND p.profile_id=t.profile_id
   WHERE t.token_hash=? AND t.expires_at>? AND s.expires_at>?`).get(hash(token),clock(),clock());
  if(!row)expired(req);
  requireOwner(req,row.profile_id);
  const s={id:row.session_id,profile_id:row.profile_id,expires_at:row.session_expires_at},post=owned(row.post_id,s),version=mediaVersion(db,row.post_id);
  if(row.completed_digest===null&&row.expected_version!==version)conflict();
  indexExists(row.post_id,row.photo_index);return {row,s,post,version};
 }
 function result(active,repeated=false){const post=postDto(visiblePost(active.row.post_id,active.s.profile_id),active.s);return {ok:true,post,mediaVersion:post.mediaVersion,...(repeated?{repeated:true}:{})};}
 function replay(active,digest){
  if(active.row.completed_digest===null)return null;
  if(active.row.completed_digest!==digest)fail(409,'Эта ссылка уже использована для другой фотографии.',{code:'photo_edit_reused'});
  return result(active,true);
 }
 async function handle(req,res,u){
  const p=u.pathname,m=req.method;
  const assets={'/photo-edit':['index.html','text/html'],'/photo-edit/app.js':['app.js','application/javascript'],'/photo-edit/app.css':['app.css','text/css'],'/photo-edit/photos.js':['photos.js','application/javascript']};
  if(m==='GET'&&Object.hasOwn(assets,p)){
   res.setHeader('Content-Security-Policy',"default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' blob: data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'");
   res.setHeader('Referrer-Policy','no-referrer');res.setHeader('X-Robots-Tag','noindex, nofollow');
   const [file,type]=assets[p];send(res,200,fs.readFileSync(path.join(__dirname,'../photo-edit',file),'utf8'),type);return true;
  }
  const start=p.match(/^\/api\/posts\/([1-9]\d{0,14})\/photo-edit$/);
  if(start&&m==='POST'){
   const s=authorize(req),postId=Number(start[1]);requireOwner(req,s.profile_id);owned(postId,s);req.zoigramSession=s;res.zoigramSession=s;
   limit('photo-edit-ticket:'+s.profile_id,30,LIFETIME);
   const body=await json(req,2048);
   if(Object.keys(body).some(k=>!['photoIndex','expectedVersion'].includes(k))||!Number.isSafeInteger(body.expectedVersion)||body.expectedVersion<0||body.expectedVersion>=Number.MAX_SAFE_INTEGER)fail(400,'Проверьте параметры запроса.');
   const token=random(),expiresAt=Math.min(clock()+LIFETIME,s.expires_at);
   transaction(db,()=>{
    authorize(req);requireOwner(req,s.profile_id);owned(postId,s);indexExists(postId,body.photoIndex);
    if(mediaVersion(db,postId)!==body.expectedVersion)conflict();clean();
    db.prepare('INSERT INTO photo_edit_tokens(token_hash,session_id,profile_id,post_id,photo_index,expected_version,created_at,expires_at) VALUES(?,?,?,?,?,?,?,?)').run(hash(token),s.id,s.profile_id,postId,body.photoIndex,body.expectedVersion,clock(),expiresAt);
   });
   send(res,201,{uploadUrl:origin+'/photo-edit?lang='+String(res.getHeader('Content-Language')||'en')+'#'+token,expiresAt,serverTime:clock(),postId,photoIndex:body.photoIndex,mediaVersion:body.expectedVersion});return true;
  }
  if(p==='/api/photo-edit'&&['GET','PUT'].includes(m)){
   let active=ticket(req);res.zoigramSession=active.s;
   if(m==='GET'){send(res,200,{post:postDto(active.post,active.s),photoIndex:active.row.photo_index,expiresAt:active.row.expires_at,serverTime:clock(),completed:active.row.completed_digest!==null,limits:{imageBytes:Albums.MAX_IMAGE,sourceBytes:SOURCE_BYTES}});return true;}
   limit('photo-edit-upload:'+active.s.profile_id,60,3600000);
   const lease=transport.admit(req,res);
   try{
    // The capability is intentionally not req.zoigramSession: json() would try
    // to reauthorize it as a full account Bearer. Recheck its own scope instead.
    const body=await json(req,12*1024*1024);active=ticket(req);
    if(Object.keys(body).length!==1||!Object.hasOwn(body,'imageBase64'))fail(400,'Проверьте параметры запроса.');
    const {inputs}=Albums.decode(body,'',fail),digest=hash(inputs[0]);req.zoigramImageBytes=inputs[0].length;delete body.imageBase64;
    let repeated=replay(active,digest);if(repeated){send(res,200,repeated);return true;}
    await lease.process();active=ticket(req);repeated=replay(active,digest);if(repeated){send(res,200,repeated);return true;}
    const [photo]=await Albums.convert(inputs,fail);lease.check();
    const response=transaction(db,()=>{
     active=ticket(req);const previous=replay(active,digest);if(previous)return previous;
     const {row}=active,old=row.photo_index===0?db.prepare('SELECT length(image)+length(thumbnail) bytes FROM posts WHERE id=?').get(row.post_id):db.prepare('SELECT bytes FROM post_photos WHERE post_id=? AND position=?').get(row.post_id,row.photo_index);
     if(usedBytes(db)-old.bytes+photo.bytes>budget)fail(507,'Хранилище заполнено. Владелец сервера уже может освободить место.');
     if(row.photo_index===0)db.prepare('UPDATE posts SET width=?,height=?,image=?,thumbnail=?,bytes=bytes-?+? WHERE id=?').run(photo.width,photo.height,photo.image,photo.thumbnail,old.bytes,photo.bytes,row.post_id);
     else{
      db.prepare('UPDATE post_photos SET width=?,height=?,image=?,thumbnail=?,bytes=? WHERE post_id=? AND position=?').run(photo.width,photo.height,photo.image,photo.thumbnail,photo.bytes,row.post_id,row.photo_index);
      db.prepare('UPDATE posts SET bytes=bytes-?+? WHERE id=?').run(old.bytes,photo.bytes,row.post_id);
     }
     const version=active.version+1;
     db.prepare('INSERT INTO post_media(post_id,revision,updated_at) VALUES(?,?,?) ON CONFLICT(post_id) DO UPDATE SET revision=excluded.revision,updated_at=excluded.updated_at').run(row.post_id,version,clock());
     db.prepare('UPDATE photo_edit_tokens SET completed_digest=?,completed_version=? WHERE token_hash=?').run(digest,version,row.token_hash);
     return result(active);
    });
    send(res,200,response);return true;
   }finally{lease.release();}
  }
  return false;
 }
 return {handle,clean};
}
module.exports={createPhotoEdit,migrate,mediaVersion,LIFETIME};
