'use strict';

const {uuid}=require('./admin-actions.cjs');

const DAYS=new Set([30,90,180,365]);
const MODES=new Set(['empty','quiet']);
const WARNING='Нет записанных действий — не доказательство неактивности: просмотры ленты и время лайков не фиксируются.';

// This preview intentionally does not write to the database or decide that an
// account may be deleted. In particular, browsing an existing feed is invisible
// without a heartbeat (including legacy clients), and expired sessions are
// removed by normal maintenance.
function previewInactive(db,params,{ownerId,fail,pageSize=24,clock=Date.now}){
 const daysText=params.get('days')||'30',mode=params.get('mode')||'empty';
 if(!/^(30|90|180|365)$/.test(daysText)||!DAYS.has(Number(daysText)))fail(400,'Выберите период 30, 90, 180 или 365 дней.');
 if(!MODES.has(mode))fail(400,'Неизвестный режим проверки аккаунтов.');
 const days=Number(daysText),now=clock(),cutoffAt=now-days*86400000;
 let cursorAt=-1,cursorId='';
 if(params.has('before')){
  try{
   const raw=params.get('before');
   if(!raw||raw.length>256||!/^[A-Za-z0-9_-]+$/.test(raw))throw Error();
   const decoded=Buffer.from(raw,'base64url');
   if(decoded.toString('base64url')!==raw)throw Error();
   const value=JSON.parse(decoded.toString('utf8'));
   if(!Array.isArray(value)||value.length!==4||value[0]!==days||value[1]!==mode||!Number.isSafeInteger(value[2])||value[2]<0||!uuid(value[3]))throw Error();
   [, ,cursorAt,cursorId]=value;
  }catch{fail(400,'Неверная страница проверки аккаунтов.')}
 }
 const common=`WITH events AS (
   SELECT profile_id,created_at at FROM posts
   UNION ALL SELECT profile_id,created_at FROM stories
   UNION ALL SELECT profile_id,created_at FROM comments
   UNION ALL SELECT sender_id,created_at FROM direct_messages
   UNION ALL SELECT follower_id,created_at FROM follows
   UNION ALL SELECT profile_id,created_at FROM bookmarks
   UNION ALL SELECT profile_id,created_at FROM collections
   UNION ALL SELECT profile_id,created_at FROM upload_sessions
   UNION ALL SELECT profile_id,updated_at FROM avatars
   UNION ALL SELECT profile_id,updated_at FROM account_credentials
   UNION ALL SELECT profile_id,expires_at FROM sessions
   UNION ALL SELECT id,last_seen_at FROM profiles WHERE last_seen_at IS NOT NULL
   UNION ALL SELECT profile_id,created_at FROM reports WHERE profile_id IS NOT NULL
   UNION ALL SELECT profile_id,created_at FROM operational_errors WHERE profile_id IS NOT NULL
   UNION ALL SELECT actor_id,created_at FROM notifications
  ), latest AS (SELECT profile_id,MAX(at) last_at FROM events GROUP BY profile_id),
  base AS (SELECT p.id,p.username,p.display_name,p.created_at,p.banned,l.last_at last_event_at,
   MAX(p.created_at,COALESCE(l.last_at,p.created_at)) last_evidence_at,
   EXISTS(SELECT 1 FROM account_credentials c WHERE c.profile_id=p.id) has_credentials,
   (SELECT COUNT(*) FROM posts x WHERE x.profile_id=p.id) post_count,
   (SELECT COUNT(*) FROM stories x WHERE x.profile_id=p.id) story_count,
   (SELECT COUNT(*) FROM comments x WHERE x.profile_id=p.id) comment_count,
   (SELECT COUNT(*) FROM direct_messages x WHERE x.sender_id=p.id) message_count,
   (SELECT COUNT(*) FROM likes x WHERE x.profile_id=p.id) like_count,
   EXISTS(SELECT 1 FROM follows x WHERE x.follower_id=p.id OR x.following_id=p.id)
    OR EXISTS(SELECT 1 FROM blocks x WHERE x.blocker_id=p.id OR x.blocked_id=p.id)
    OR EXISTS(SELECT 1 FROM bookmarks x WHERE x.profile_id=p.id)
    OR EXISTS(SELECT 1 FROM collections x WHERE x.profile_id=p.id)
    OR EXISTS(SELECT 1 FROM collection_posts x JOIN collections c ON c.id=x.collection_id WHERE c.profile_id=p.id)
    OR EXISTS(SELECT 1 FROM direct_messages x WHERE x.recipient_id=p.id)
    OR EXISTS(SELECT 1 FROM avatars x WHERE x.profile_id=p.id)
    OR EXISTS(SELECT 1 FROM reports x WHERE x.profile_id=p.id)
    OR EXISTS(SELECT 1 FROM notifications x WHERE x.profile_id=p.id OR x.actor_id=p.id)
    OR EXISTS(SELECT 1 FROM upload_sessions x WHERE x.profile_id=p.id)
    OR EXISTS(SELECT 1 FROM devices x WHERE x.profile_id=p.id AND x.expires_at>?)
    OR EXISTS(SELECT 1 FROM moderation x WHERE x.target_id=p.id) has_other_links
   FROM profiles p LEFT JOIN latest l ON l.profile_id=p.id
   WHERE p.id<>?
    AND NOT EXISTS(SELECT 1 FROM sessions s WHERE s.profile_id=p.id AND s.expires_at>?)
    AND NOT EXISTS(SELECT 1 FROM admin_sessions a WHERE a.profile_id=p.id)
    AND NOT EXISTS(SELECT 1 FROM creator_grants g WHERE g.profile_id=p.id)
    AND NOT EXISTS(SELECT 1 FROM creator_activations a WHERE a.profile_id=p.id)
    AND NOT EXISTS(SELECT 1 FROM profile_verifications v WHERE v.profile_id=p.id AND v.verified=1)
  ), eligible AS (SELECT * FROM base WHERE last_evidence_at<?
   AND (?='quiet' OR (has_credentials=0 AND post_count=0 AND story_count=0 AND comment_count=0 AND message_count=0 AND like_count=0 AND has_other_links=0)))`;
 const args=[now,ownerId,now,cutoffAt,mode];
 const total=db.prepare(common+' SELECT COUNT(*) n FROM eligible').get(...args).n;
 const rows=db.prepare(common+' SELECT * FROM eligible WHERE last_evidence_at>? OR (last_evidence_at=? AND id>?) ORDER BY last_evidence_at,id LIMIT ?').all(...args,cursorAt,cursorAt,cursorId,pageSize+1);
 const items=rows.slice(0,pageSize).map(row=>({id:row.id,username:row.username,displayName:row.display_name,createdAt:row.created_at,lastEvidenceAt:row.last_event_at,banned:!!row.banned,hasCredentials:!!row.has_credentials,postCount:row.post_count,storyCount:row.story_count,commentCount:row.comment_count,messageCount:row.message_count,likeCount:row.like_count}));
 const last=rows[pageSize-1],nextCursor=rows.length>pageSize?Buffer.from(JSON.stringify([days,mode,last.last_evidence_at,last.id])).toString('base64url'):null;
 return {days,mode,cutoffAt,total,items,nextCursor,warning:WARNING};
}

module.exports={previewInactive,WARNING};
