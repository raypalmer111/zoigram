'use strict';
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const {hash,random,transaction}=require('./store.cjs'),{act,fail,numeric,uuid}=require('./admin-actions.cjs');
const Metadata=require('./social-metadata.cjs');
const {previewInactive}=require('./inactive-preview.cjs');
const HOURS=4*3600000,PAGE=24;
function createAdmin({db,origin,secret,ownerSteamId='',ownerProfileId='',accounts,storageBytes,send,json,limit,onError,operations,announcements}){
 if(ownerSteamId&&!/^\d{17}$/.test(ownerSteamId))throw Error('OWNER_STEAM_ID must be one SteamID64');
 if(ownerProfileId&&!uuid(ownerProfileId))throw Error('OWNER_PROFILE_ID must be one profile UUID');
 const ownerId=()=>ownerProfileId||(ownerSteamId?db.prepare("SELECT id FROM profiles WHERE provider='steam' AND subject=?").get(ownerSteamId)?.id:null);
 const secure=new URL(origin).protocol==='https:',sessionName=secure?'__Host-zoigram_admin':'zg_admin';
 const cookie=(name,value,seconds)=>name+'='+value+'; Path=/; HttpOnly; SameSite=Lax; Max-Age='+seconds+(secure?'; Secure':'');
 const readCookie=(req,name)=>{const match=(req.headers.cookie||'').split(';').map(v=>v.trim()).filter(v=>v.startsWith(name+'='));return match.length===1&&/^[A-Za-z0-9_-]{43}$/.test(match[0].slice(name.length+1))?match[0].slice(name.length+1):null};
 const csrf=s=>crypto.createHmac('sha256',secret).update('zoigram-admin-csrf\0'+s.id).digest('base64url');
 function sameOrigin(req){if(req.headers.origin!==origin||req.headers['sec-fetch-site']==='cross-site')fail(403,'Запрос разрешён только со страницы панели.');}
 function authorize(req){
  const token=readCookie(req,sessionName);if(!token||!ownerId())return null;
  return db.prepare("SELECT s.id,s.profile_id,s.expires_at,p.username,p.display_name FROM admin_sessions s JOIN profiles p ON p.id=s.profile_id WHERE s.token_hash=? AND s.expires_at>? AND p.id=? AND p.banned=0").get(hash(token),Date.now(),ownerId())||null;
 }
 function protect(req,s){sameOrigin(req);const value=req.headers['x-csrf-token'];if(typeof value!=='string'||!/^[A-Za-z0-9_-]{43}$/.test(value)||!crypto.timingSafeEqual(Buffer.from(value),Buffer.from(csrf(s))))fail(403,'Сеанс страницы устарел. Обновите панель и повторите действие.');}
 async function protectedBody(req,s,max){const body=await json(req,max),current=authorize(req);if(!current||current.id!==s.id)fail(401,'Войдите в аккаунт владельца Zoigram.');return body}
  const summary=()=>({profiles:db.prepare('SELECT COUNT(*) n FROM profiles').get().n,posts:db.prepare('SELECT COUNT(*) n FROM posts').get().n,comments:db.prepare('SELECT COUNT(*) n FROM comments').get().n,reports:db.prepare('SELECT COUNT(*) n FROM reports WHERE resolved=0').get().n,banned:db.prepare('SELECT COUNT(*) n FROM profiles WHERE banned=1').get().n,bytes:db.prepare('SELECT (SELECT COALESCE(SUM(bytes),0) FROM posts)+(SELECT COALESCE(SUM(bytes),0) FROM stories)+(SELECT COALESCE(SUM(bytes),0) FROM avatars) n').get().n,storageBytes,newPosts:db.prepare('SELECT COUNT(*) n FROM posts WHERE created_at>?').get(Date.now()-86400000).n});
 const person=(p,owner=ownerId())=>p?{...Metadata.verification(db,p.id),...Metadata.creator(db,p.id,ownerProfileId),id:p.id,username:p.username,displayName:p.display_name,bio:p.bio||'',banned:!!p.banned,createdAt:p.created_at,isOwner:p.id===owner}:null;
 function profileRow(p,owner=ownerId()){return p?{...person(p,owner),canDeleteAccount:p.id!==owner&&!(ownerSteamId&&p.provider==='steam'&&p.subject===ownerSteamId),posts:p.posts_count??db.prepare('SELECT COUNT(*) n FROM posts WHERE profile_id=?').get(p.id).n,comments:db.prepare('SELECT COUNT(*) n FROM comments WHERE profile_id=?').get(p.id).n}:null}
 function profile(id){return profileRow(db.prepare('SELECT * FROM profiles WHERE id=?').get(id))}
 function post(p){const photos=[{position:0,width:p.width,height:p.height},...db.prepare('SELECT position,width,height FROM post_photos WHERE post_id=? ORDER BY position').all(p.id)].map(x=>({index:x.position,width:x.width,height:x.height,imageUrl:'/admin/api/media/'+p.id+'?photo='+x.position}));return {...p,photos,author:profile(p.profile_id),thumbnailUrl:'/admin/api/media/'+p.id+'?size=thumb',imageUrl:'/admin/api/media/'+p.id,...Metadata.likeCounts(db,p.id),comments:db.prepare('SELECT COUNT(*) n FROM comments WHERE post_id=?').get(p.id).n}}
 function comment(c){return {...c,author:profile(c.profile_id),postExists:!!db.prepare('SELECT 1 FROM posts WHERE id=?').get(c.post_id)}}
 const selectPost='SELECT id,profile_id,caption,created_at,width,height,bytes FROM posts';
  function target(kind,id){if(kind==='profile')return profile(id);if(!/^\d+$/.test(id))return null;if(kind==='story'){const row=db.prepare('SELECT id,profile_id,caption,created_at,expires_at,deleted_at,bytes FROM stories WHERE id=?').get(Number(id));return row?{...row,author:profile(row.profile_id),thumbnailUrl:row.bytes?'/admin/api/story-media/'+row.id+'?size=thumb':null,imageUrl:row.bytes?'/admin/api/story-media/'+row.id:null}:null}if(kind==='post'){const p=db.prepare(selectPost+' WHERE id=?').get(Number(id));return p?post(p):null}if(kind!=='comment')return null;const c=db.prepare('SELECT * FROM comments WHERE id=?').get(Number(id));return c?comment(c):null}
 function auditRow(r){const {sort_value,...row}=r;let details;try{details=JSON.parse(row.reason)}catch{}return {...row,reason:details?.reason||row.reason,details:details||{},actor:details?.actorId?profile(details.actorId):null}}
 const list=(rows,map=x=>x)=>({items:rows.slice(0,PAGE).map(map),nextCursor:rows.length>PAGE?String(rows[PAGE-1].id):null});
 const before=u=>u.searchParams.has('before')?numeric(u.searchParams.get('before')):Number.MAX_SAFE_INTEGER;
 const query=u=>{const q=(u.searchParams.get('q')||'').trim();if([...q].length>100)fail(400,'Поиск: не более 100 символов.');return q};
 const profileSorts={created:{expression:'p.created_at',kind:'number'},name:{expression:'zoigram_fold(p.display_name)',kind:'text'},status:{expression:'p.banned',kind:'number'},posts:{expression:'(SELECT COUNT(*) FROM posts WHERE profile_id=p.id)',kind:'number'}};
 const auditSorts={created:{expression:'m.created_at',kind:'number'},action:{expression:"CASE m.action WHEN 'announcement' THEN 'Объявление' WHEN 'set-verified' THEN 'Верификация' WHEN 'set-creator' THEN 'Статус Creator' WHEN 'set-like-bonus' THEN 'Изменение лайков' WHEN 'set-id' THEN 'Смена ID' WHEN 'ban' THEN 'Блокировка' WHEN 'unban' THEN 'Снятие блокировки' WHEN 'delete-post' THEN 'Удаление публикации' WHEN 'delete-story' THEN 'Удаление истории' WHEN 'delete-comment' THEN 'Удаление комментария' WHEN 'resolve' THEN 'Закрытие жалобы' WHEN 'reopen' THEN 'Возврат жалобы' ELSE m.action END",kind:'text'},reason:{expression:"CASE WHEN json_valid(m.reason) THEN COALESCE(NULLIF(CAST(json_extract(m.reason,'$.reason') AS TEXT),''),m.reason) ELSE m.reason END",kind:'text'},actor:{expression:"CASE WHEN actor.username IS NULL THEN 'Серверная команда' ELSE '@'||actor.username END",kind:'text'}};
 function sorting(u,sorts){const sort=u.searchParams.get('sort')||'created',direction=u.searchParams.get('direction')||(sort==='created'?'desc':'asc');if(!Object.hasOwn(sorts,sort)||!['asc','desc'].includes(direction))fail(400,'Неизвестный порядок сортировки.');return {sort,direction,spec:sorts[sort]}}
 function sortCursor(u,{sort,direction,spec},idKind){if(!u.searchParams.has('before'))return null;try{const raw=u.searchParams.get('before');if(!raw||raw.length>2048)throw Error();const [cursorSort,cursorDirection,value,id]=JSON.parse(Buffer.from(raw,'base64url').toString('utf8'));if(cursorSort!==sort||cursorDirection!==direction||(spec.kind==='number'?!Number.isSafeInteger(value):typeof value!=='string'))throw Error();if(idKind==='uuid'?!uuid(id):!Number.isSafeInteger(id)||id<0)throw Error();return {value,id}}catch{fail(400,'Неверная страница списка.')}}
 const encodeSortCursor=(sort,direction,row)=>Buffer.from(JSON.stringify([sort,direction,row.sort_value,row.id])).toString('base64url');
 const errorPage=message=>'<!doctype html><html lang="ru"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><link rel="stylesheet" href="/admin/app.css"><title>Zoigram · Модерация</title><main class="auth-shell"><section class="auth-card"><div class="brand-mark">Z</div><h1>Не удалось войти</h1><p>'+String(message).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]))+'</p><a class="primary button" href="/admin/">Вернуться в панель</a></section></main></html>';
 const assets=new Map([['/admin/',['index.html','text/html']],['/admin/operations.js',['operations.js','application/javascript']],['/admin/app.js',['app.js','application/javascript']],['/admin/app.css',['app.css','text/css']]].map(([url,[name,type]])=>[url,{type,body:fs.readFileSync(path.join(__dirname,'../admin',name),'utf8')} ]));
 async function handle(req,res,u,ip){
  if(u.pathname!=='/admin'&&!u.pathname.startsWith('/admin/'))return false;
  res.setHeader('Content-Security-Policy',"default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self'; connect-src 'self'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'; object-src 'none'");res.setHeader('X-Frame-Options','DENY');res.setHeader('Cross-Origin-Resource-Policy','same-origin');res.setHeader('X-Robots-Tag','noindex, nofollow');res.setHeader('Content-Language','ru');res.setHeader('Cache-Control','no-store');
  try{
   limit('admin-ip:'+ip,180);const p=u.pathname,m=req.method;
   if(req.headers['sec-fetch-site']==='cross-site'&&p.startsWith('/admin/api/'))fail(403,'Откройте панель на её основном адресе.');
   if(m==='GET'&&p==='/admin'){res.writeHead(303,{Location:'/admin/'});res.end();return true}
   if(m==='GET'&&assets.has(p)){const a=assets.get(p);send(res,200,a.body,a.type);return true}
   if(m==='GET'&&p==='/admin/api/session'){
    const s=authorize(req);send(res,200,s?{authenticated:true,csrfToken:csrf(s),expiresAt:s.expires_at,canManageCreators:!!ownerProfileId,owner:{id:s.profile_id,...Metadata.creator(db,s.profile_id,ownerProfileId),username:s.username,displayName:s.display_name}}:{authenticated:false,enabled:!!(ownerProfileId||ownerSteamId)});return true;
   }
   if(m==='POST'&&p==='/admin/auth/password'){
    if(!ownerId())fail(503,'Панель владельца ещё не настроена.');sameOrigin(req);limit('admin-login:'+ip,6,600000);
    const b=await json(req,4096),c=await accounts.authenticate(b.login,b.password,ip);
    if(c.profile_id!==ownerId())fail(403,'Эта панель доступна только владельцу Zoigram.');
    const current=accounts.credentials(c.profile_id);if(!current||current.password_hash!==c.password_hash)fail(401,'Войдите в аккаунт владельца Zoigram.');
    const token=random(),expiresAt=Date.now()+HOURS;db.prepare('INSERT INTO admin_sessions(id,token_hash,profile_id,expires_at) VALUES(?,?,?,?)').run(crypto.randomUUID(),hash(token),c.profile_id,expiresAt);
    res.setHeader('Set-Cookie',cookie(sessionName,token,HOURS/1000));send(res,200,{ok:true});return true;
   }
   const s=authorize(req);if(!s)fail(401,'Войдите в аккаунт владельца Zoigram.');
   if(m==='POST')protect(req,s);else if(m!=='GET')fail(405,'Метод не поддерживается.');
   if(m==='POST'&&p==='/admin/api/logout'){db.prepare('DELETE FROM admin_sessions WHERE id=?').run(s.id);res.setHeader('Set-Cookie',cookie(sessionName,'',0));send(res,200,{ok:true});return true}
   if(m==='POST'&&p==='/admin/api/actions'){limit('admin-action:'+s.profile_id,30);const body=await protectedBody(req,s,8192);send(res,200,act(db,body,{id:s.profile_id},ownerSteamId,ownerProfileId));return true}
   if(m==='GET'&&p==='/admin/api/operations'){send(res,200,operations.snapshot());return true}
   if(m==='GET'&&p==='/admin/api/errors'){send(res,200,operations.list(u.searchParams));return true}
   if(m==='GET'&&p==='/admin/api/announcements'){send(res,200,announcements.list());return true}
   if(m==='POST'&&p==='/admin/api/announcements'){limit('announcement:'+s.profile_id,20);send(res,200,announcements.save(await protectedBody(req,s,12288),s.profile_id));return true}
    if(m==='GET'&&p==='/admin/api/summary'){send(res,200,summary());return true}
    if(m==='GET'&&p==='/admin/api/inactive'){send(res,200,previewInactive(db,u.searchParams,{ownerId:ownerId(),fail,pageSize:PAGE}));return true}
    const storyMedia=p.match(/^\/admin\/api\/story-media\/(\d+)$/);if(m==='GET'&&storyMedia){const column=u.searchParams.get('size')==='thumb'?'thumbnail':'image',row=db.prepare('SELECT '+column+' image FROM stories WHERE id=? AND deleted_at IS NULL AND expires_at>?').get(numeric(storyMedia[1]),Date.now());if(!row?.image)fail(404,'Фото уже удалено.');res.writeHead(200,{'Content-Type':'image/jpeg','Content-Length':row.image.length});res.end(Buffer.from(row.image));return true}
    const story=p.match(/^\/admin\/api\/stories\/(\d+)$/);if(m==='GET'&&story){const value=target('story',story[1]);if(!value)fail(404,'Запись уже удалена или не найдена.');send(res,200,value);return true}
   const media=p.match(/^\/admin\/api\/media\/(\d+)$/);if(m==='GET'&&media){const id=numeric(media[1]),index=u.searchParams.get('photo')||'0';if(!/^[0-4]$/.test(index))fail(404,'Фото уже удалено.');const column=u.searchParams.get('size')==='thumb'?'thumbnail':'image',photo=index==='0'?db.prepare('SELECT '+column+' image FROM posts WHERE id=?').get(id):db.prepare('SELECT '+column+' image FROM post_photos WHERE post_id=? AND position=?').get(id,Number(index));if(!photo)fail(404,'Фото уже удалено.');res.writeHead(200,{'Content-Type':'image/jpeg','Content-Length':photo.image.length});res.end(Buffer.from(photo.image));return true}
   if(m==='GET'&&p==='/admin/api/profiles'){
    const q=query(u).replace(/^@/,''),status=u.searchParams.get('status')||'all',order=sorting(u,profileSorts);if(!['all','active','banned'].includes(status))fail(400,'Неизвестный фильтр игроков.');
    let rows,nextCursor;
    if(order.sort==='created'&&order.direction==='desc'){
     let stamp=Number.MAX_SAFE_INTEGER,id='~';if(u.searchParams.has('before')){try{[stamp,id]=JSON.parse(Buffer.from(u.searchParams.get('before'),'base64url').toString());if(!Number.isSafeInteger(stamp)||stamp<0||!uuid(id))throw Error()}catch{fail(400,'Неверная страница игроков.')}}
     rows=db.prepare("SELECT * FROM profiles WHERE (created_at<? OR (created_at=? AND id<?)) AND (?='all' OR banned=?) AND (?='' OR instr(lower(username),lower(?))>0 OR instr(lower(display_name),lower(?))>0 OR id=?) ORDER BY created_at DESC,id DESC LIMIT ?").all(stamp,stamp,id,status,status==='banned'?1:0,q,q,q,q,PAGE+1);
     nextCursor=rows.length>PAGE?Buffer.from(JSON.stringify([rows[PAGE-1].created_at,rows[PAGE-1].id])).toString('base64url'):null;
    }else{
     const cursor=sortCursor(u,order,'uuid'),comparison=order.direction==='asc'?'>':'<',direction=order.direction.toUpperCase();
     const sql=`WITH ranked AS (SELECT p.*,${order.spec.expression} AS sort_value FROM profiles p WHERE (?='all' OR p.banned=?) AND (?='' OR instr(lower(p.username),lower(?))>0 OR instr(lower(p.display_name),lower(?))>0 OR p.id=?)) SELECT * FROM ranked ${cursor?`WHERE (sort_value COLLATE NOCASE ${comparison} ? OR (sort_value COLLATE NOCASE = ? AND id ${comparison} ?))`:''} ORDER BY sort_value COLLATE NOCASE ${direction},id ${direction} LIMIT ?`;
     rows=db.prepare(sql).all(status,status==='banned'?1:0,q,q,q,q,...(cursor?[cursor.value,cursor.value,cursor.id]:[]),PAGE+1);
     nextCursor=rows.length>PAGE?encodeSortCursor(order.sort,order.direction,rows[PAGE-1]):null;
    }
    const owner=ownerId();send(res,200,{items:rows.slice(0,PAGE).map(row=>profileRow(order.sort==='posts'?{...row,posts_count:row.sort_value}:row,owner)),nextCursor});return true;
   }
   const user=p.match(/^\/admin\/api\/profiles\/([a-f0-9-]{36})$/);if(m==='GET'&&user){const value=profile(user[1]);if(!value)fail(404,'Игрок не найден.');send(res,200,value);return true}
   if(m==='GET'&&p==='/admin/api/posts'){
    const q=query(u),author=u.searchParams.get('profile')||'';if(author&&!uuid(author))fail(400,'Неверный профиль.');const rows=db.prepare(selectPost+" WHERE id<? AND (?='' OR profile_id=?) AND (?='' OR instr(lower(caption),lower(?))>0 OR CAST(id AS TEXT)=?) ORDER BY id DESC LIMIT ?").all(before(u),author,author,q,q,q,PAGE+1);send(res,200,list(rows,post));return true;
   }
   const singlePost=p.match(/^\/admin\/api\/posts\/(\d+)$/);if(m==='GET'&&singlePost){const value=target('post',singlePost[1]);if(!value)fail(404,'Публикация уже удалена.');send(res,200,value);return true}
   if(m==='GET'&&p==='/admin/api/comments'){
    const q=query(u),postId=u.searchParams.get('post')?numeric(u.searchParams.get('post')):0;const rows=db.prepare("SELECT * FROM comments WHERE id<? AND (?=0 OR post_id=?) AND (?='' OR instr(lower(text),lower(?))>0 OR CAST(id AS TEXT)=?) ORDER BY id DESC LIMIT ?").all(before(u),postId,postId,q,q,q,PAGE+1);send(res,200,list(rows,comment));return true;
   }
   if(m==='GET'&&p==='/admin/api/reports'){
    const status=u.searchParams.get('status')||'open';if(!['open','closed','all'].includes(status))fail(400,'Неизвестный фильтр жалоб.');const rows=db.prepare("SELECT * FROM reports WHERE id<? AND (?='all' OR resolved=?) ORDER BY id DESC LIMIT ?").all(before(u),status,status==='closed'?1:0,PAGE+1);send(res,200,list(rows,r=>({...r,reporter:profile(r.profile_id),target:target(r.kind,r.target_id)})));return true;
   }
   if(m==='GET'&&p==='/admin/api/audit'){
    const order=sorting(u,auditSorts);
    if(order.sort==='created'&&order.direction==='desc'){
     let stamp=Number.MAX_SAFE_INTEGER,id=Number.MAX_SAFE_INTEGER;
     if(u.searchParams.has('before')){id=before(u);const prior=db.prepare('SELECT created_at FROM moderation WHERE id=?').get(id);if(!prior)fail(400,'Неверная страница журнала.');stamp=prior.created_at}
     const rows=db.prepare('SELECT * FROM moderation WHERE (created_at<? OR (created_at=? AND id<?)) ORDER BY created_at DESC,id DESC LIMIT ?').all(stamp,stamp,id,PAGE+1);
     send(res,200,list(rows,auditRow));return true;
    }
    const cursor=sortCursor(u,order,'number'),comparison=order.direction==='asc'?'>':'<',direction=order.direction.toUpperCase();
    const sql=`WITH ranked AS (SELECT m.*,${order.spec.expression} AS sort_value FROM moderation m LEFT JOIN profiles actor ON actor.id=CASE WHEN json_valid(m.reason) THEN json_extract(m.reason,'$.actorId') ELSE NULL END) SELECT * FROM ranked ${cursor?`WHERE (sort_value COLLATE NOCASE ${comparison} ? OR (sort_value COLLATE NOCASE = ? AND id ${comparison} ?))`:''} ORDER BY sort_value COLLATE NOCASE ${direction},id ${direction} LIMIT ?`;
    const rows=db.prepare(sql).all(...(cursor?[cursor.value,cursor.value,cursor.id]:[]),PAGE+1);
    send(res,200,{items:rows.slice(0,PAGE).map(auditRow),nextCursor:rows.length>PAGE?encodeSortCursor(order.sort,order.direction,rows[PAGE-1]):null});return true;
   }
   fail(404,'Страница панели не найдена.');
  }catch(e){if(!e.status&&onError)onError(e);const status=e.status||500,message=e.status?e.message:'Ошибка панели. Попробуйте позже.';if(status===429)res.setHeader('Retry-After','60');if(!res.headersSent)send(res,status,u.pathname.startsWith('/admin/api/')||req.method==='POST'?{error:message}:errorPage(message),u.pathname.startsWith('/admin/api/')||req.method==='POST'?'application/json':'text/html');else res.end();}
  return true;
 }
 return {handle};
}
module.exports={createAdmin};
