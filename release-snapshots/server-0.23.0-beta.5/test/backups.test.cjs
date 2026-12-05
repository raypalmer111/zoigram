'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),os=require('node:os'),crypto=require('node:crypto');
const {DatabaseSync}=require('node:sqlite');
const {openStore,identity,session,hash}=require('../src/store.cjs');
const {createBackup,verifyBackup,restoreBackup,pruneFailedArtifacts}=require('../src/backups.cjs');
function fixture(t){
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'zoigram-backup-')),data=path.join(root,'data'),copies=path.join(root,'backups');fs.mkdirSync(data);
 const db=openStore(path.join(data,'zoigram.sqlite'));fs.writeFileSync(path.join(data,'media.key'),crypto.randomBytes(32));
 const owner=identity(db,'test','backup-owner'),follower=identity(db,'test','backup-follower'),access=session(db,owner.id);
 db.prepare('INSERT INTO account_credentials VALUES(?,?,?,?,?,?)').run(owner.id,'backup_private_login','synthetic-hash','synthetic-recovery-hash',Date.now(),Date.now());
 const image=Buffer.from('image-data'),thumbnail=Buffer.from('thumbnail-data');
 db.prepare('INSERT INTO avatars VALUES(?,?,?,?,?)').run(owner.id,Buffer.from('avatar-data'),11,'backup-avatar-revision',Date.now());
 const post=Number(db.prepare('INSERT INTO posts(profile_id,request_id,payload_hash,caption,created_at,width,height,image,thumbnail,bytes) VALUES(?,?,?,?,?,?,?,?,?,?)').run(owner.id,'backup-request','hash','Кадр 🌆',Date.now(),64,64,image,thumbnail,image.length+thumbnail.length).lastInsertRowid);
 db.prepare('INSERT INTO profile_verifications VALUES(?,?,?,?)').run(owner.id,1,1,Date.now());db.prepare('INSERT INTO post_like_bonuses VALUES(?,?,?,?)').run(post,5,1,Date.now());
 db.prepare('INSERT INTO follows VALUES(?,?,?)').run(follower.id,owner.id,Date.now());db.prepare('INSERT INTO likes VALUES(?,?)').run(follower.id,post);
 db.prepare('INSERT INTO comments(profile_id,post_id,request_id,text,created_at) VALUES(?,?,?,?,?)').run(follower.id,post,'comment-request','Красиво',Date.now());
 t.after(()=>{db.close();assert(path.resolve(root).startsWith(path.resolve(os.tmpdir())+path.sep+'zoigram-backup-'));fs.rmSync(root,{recursive:true,force:true,maxRetries:5,retryDelay:100})});
 return {root,data,copies,db,owner,access,image,thumbnail,post};
}
test('a live WAL database restores IDs, media, sessions and relationships into a separate empty directory',async t=>{
 const f=fixture(t),made=await createBackup(f.data,f.copies),verified=await verifyBackup(made.directory);
 assert.equal(verified.database.counts.avatars,1);assert.equal(verified.database.counts.posts,1);assert.equal(verified.database.counts.likes,1);
 const target=path.join(f.root,'restored');await restoreBackup(made.directory,target);assert.deepEqual(fs.readFileSync(path.join(target,'media.key')),fs.readFileSync(path.join(f.data,'media.key')));
 const restored=new DatabaseSync(path.join(target,'zoigram.sqlite'));
 try{assert.deepEqual(restored.prepare('SELECT * FROM profiles WHERE id=?').get(f.owner.id),f.owner);assert.equal(restored.prepare('SELECT profile_id FROM sessions WHERE token_hash=?').get(hash(f.access.token)).profile_id,f.owner.id);const post=restored.prepare('SELECT * FROM posts WHERE id=?').get(f.post);const avatar=restored.prepare('SELECT * FROM avatars WHERE profile_id=?').get(f.owner.id);assert.equal(restored.prepare('SELECT verified FROM profile_verifications WHERE profile_id=?').get(f.owner.id).verified,1);assert.equal(restored.prepare('SELECT amount FROM post_like_bonuses WHERE post_id=?').get(f.post).amount,5);assert.equal(avatar.revision,'backup-avatar-revision');assert.equal(Buffer.from(avatar.image).toString(),'avatar-data');assert.equal(post.caption,'Кадр 🌆');assert.deepEqual(Buffer.from(post.image),f.image);assert.deepEqual(Buffer.from(post.thumbnail),f.thumbnail);assert.equal(restored.prepare('SELECT COUNT(*) n FROM comments').get().n,1);assert.equal(restored.prepare('SELECT COUNT(*) n FROM follows').get().n,1)}finally{restored.close()}
 const credentials=new DatabaseSync(path.join(target,'zoigram.sqlite'));try{assert.deepEqual(credentials.prepare('SELECT * FROM account_credentials WHERE profile_id=?').get(f.owner.id),f.db.prepare('SELECT * FROM account_credentials WHERE profile_id=?').get(f.owner.id))}finally{credentials.close()}
 assert.equal(f.db.prepare('SELECT COUNT(*) n FROM posts').get().n,1);
});
test('a pre-0.14 snapshot verifies and migrates without inventing tables in its signed manifest',async t=>{
 const f=fixture(t);f.db.exec('DROP TABLE profile_verifications; DROP TABLE post_like_bonuses; DROP TABLE account_credentials; DROP TABLE account_links; DROP TABLE account_flows; DROP TABLE avatars; DROP TABLE avatar_uploads; DROP TABLE notifications; DROP TABLE direct_messages; PRAGMA user_version=2');
 const made=await createBackup(f.data,f.copies),verified=await verifyBackup(made.directory);assert.equal(verified.database.schemaVersion,2);assert(!Object.hasOwn(verified.database.counts,'notifications'));assert(!Object.hasOwn(verified.database.counts,'direct_messages'));
 const target=path.join(f.root,'legacy-restored');await restoreBackup(made.directory,target);const migrated=openStore(path.join(target,'zoigram.sqlite'));try{assert.equal(migrated.prepare('PRAGMA user_version').get().user_version,13);assert.equal(migrated.prepare('SELECT COUNT(*) n FROM notifications').get().n,0);assert.equal(migrated.prepare('SELECT COUNT(*) n FROM direct_messages').get().n,0);assert.equal(migrated.prepare('SELECT COUNT(*) n FROM posts').get().n,1)}finally{migrated.close()}
});
test('corrupted files cannot restore and a nonempty destination is never overwritten',async t=>{
 const f=fixture(t),made=await createBackup(f.data,f.copies);await assert.rejects(()=>restoreBackup(made.directory,f.data),/empty directory/);
 const key=path.join(made.directory,'media.key');fs.writeFileSync(key,Buffer.alloc(32,1));await assert.rejects(()=>verifyBackup(made.directory),/checksum mismatch/);
 const target=path.join(f.root,'bad-restore');await assert.rejects(()=>restoreBackup(made.directory,target),/checksum mismatch/);assert(!fs.existsSync(target));
});
test('retention removes only complete known snapshots after a successful new backup',async t=>{
 const f=fixture(t);fs.mkdirSync(f.copies);fs.writeFileSync(path.join(f.copies,'old-manual.sqlite'),'preserve');fs.mkdirSync(path.join(f.copies,'.partial-interrupted'));fs.writeFileSync(path.join(f.copies,'.partial-interrupted','keep'),'preserve');
 const first=await createBackup(f.data,f.copies,{keep:2});await new Promise(r=>setTimeout(r,5));await createBackup(f.data,f.copies,{keep:2});await new Promise(r=>setTimeout(r,5));const last=await createBackup(f.data,f.copies,{keep:2});assert.equal(last.removed.length,1);assert(!fs.existsSync(first.directory));assert(fs.existsSync(path.join(f.copies,'old-manual.sqlite')));assert(fs.existsSync(path.join(f.copies,'.partial-interrupted','keep')));
 const before=fs.readdirSync(f.copies).sort();fs.unlinkSync(path.join(f.data,'media.key'));await assert.rejects(()=>createBackup(f.data,f.copies,{keep:2}));assert.deepEqual(fs.readdirSync(f.copies).sort(),before);
});
test('missing source database is refused without creating an empty replacement',async t=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'zoigram-backup-'));t.after(()=>{assert(path.resolve(root).startsWith(path.resolve(os.tmpdir())+path.sep+'zoigram-backup-'));fs.rmSync(root,{recursive:true,force:true,maxRetries:5,retryDelay:100})});
 await assert.rejects(()=>createBackup(path.join(root,'missing'),path.join(root,'backups')));assert(!fs.existsSync(path.join(root,'missing')));
});
test('caught incomplete backups are marked without replacing the original failure',async t=>{
 const f=fixture(t),write=fs.writeFileSync;
 const mocked=t.mock.method(fs,'writeFileSync',function(file,...args){
  if(path.basename(file)==='media.key'&&path.basename(path.dirname(file)).startsWith('.partial-'))throw Error('injected media copy failure');
  return write.call(fs,file,...args);
 });
 await assert.rejects(()=>createBackup(f.data,f.copies),/injected media copy failure/);
 mocked.mock.restore();
 const names=fs.readdirSync(f.copies).filter(name=>name.startsWith('.partial-'));assert.equal(names.length,1);
 const marker=JSON.parse(fs.readFileSync(path.join(f.copies,names[0],'.zoigram-failed.json'),'utf8'));
 assert.equal(marker.format,'zoigram-failed-artifact-v1');assert.equal(marker.kind,'backup');assert.equal(marker.name,names[0]);
 assert(!fs.existsSync(path.join(f.copies,names[0],'manifest.json')));
 const good=await createBackup(f.data,f.copies);await verifyBackup(good.directory);
 assert(fs.existsSync(path.join(f.copies,names[0])));
});
test('a failed diagnostic marker never masks the backup failure or makes its orphan disposable',async t=>{
 const f=fixture(t),write=fs.writeFileSync;
 const mocked=t.mock.method(fs,'writeFileSync',function(file,...args){
  if(path.basename(file)==='media.key'&&path.basename(path.dirname(file)).startsWith('.partial-'))throw Error('original backup failure');
  if(path.basename(file)==='.zoigram-failed.json')throw Error('diagnostic marker failure');
  return write.call(fs,file,...args);
 });
 await assert.rejects(()=>createBackup(f.data,f.copies),/original backup failure/);mocked.mock.restore();
 const names=fs.readdirSync(f.copies).filter(name=>name.startsWith('.partial-'));assert.equal(names.length,1);
 assert(!fs.existsSync(path.join(f.copies,names[0],'.zoigram-failed.json')));
 assert.deepEqual(pruneFailedArtifacts(f.copies,f.data),[]);assert(fs.existsSync(path.join(f.copies,names[0])));
});
test('caught post-manifest failures are bounded while the newest verified partial remains for diagnosis',async t=>{
 const f=fixture(t),rename=fs.renameSync;
 const mocked=t.mock.method(fs,'renameSync',function(source,destination){
  if(path.basename(source).startsWith('.partial-zoigram-')&&path.basename(destination).startsWith('zoigram-'))throw Error('injected final rename failure');
  return rename.call(fs,source,destination);
 });
 await assert.rejects(()=>createBackup(f.data,f.copies),/injected final rename failure/);
 await new Promise(resolve=>setTimeout(resolve,5));
 await assert.rejects(()=>createBackup(f.data,f.copies),/injected final rename failure/);mocked.mock.restore();
 const names=fs.readdirSync(f.copies).filter(name=>name.startsWith('.partial-')).sort();assert.equal(names.length,2);
 for(const name of names){const dir=path.join(f.copies,name);assert(fs.existsSync(path.join(dir,'manifest.json')));await verifyBackup(dir)}
 const removed=pruneFailedArtifacts(f.copies,f.data);assert.equal(removed.length,1);assert(fs.existsSync(path.join(f.copies,names.find(name=>name!==removed[0]))));
 assert.equal(f.db.prepare('SELECT COUNT(*) n FROM posts').get().n,1);
});
test('failed-artifact cleanup keeps the newest of each kind and never enters production data or unknown contents',async t=>{
 const f=fixture(t);fs.mkdirSync(f.copies);
 function failed(name,kind,createdAt,extra){
  const dir=path.join(f.copies,name);fs.mkdirSync(dir);
  fs.writeFileSync(path.join(dir,'.zoigram-failed.json'),JSON.stringify({format:'zoigram-failed-artifact-v1',kind,name,createdAt}));
  for(const [file,contents] of Object.entries(extra||{}))fs.writeFileSync(path.join(dir,file),contents);
  return dir;
 }
 const old=failed('.partial-zoigram-20260920T090526887Z-aaaa0001','backup',100,{ 'zoigram.sqlite':'incomplete' });
 const newest=failed('.partial-zoigram-20260921T090526887Z-aaaa0002','backup',200,{'zoigram.sqlite':'incomplete'});
 const unknown=failed('.partial-zoigram-20260919T090526887Z-aaaa0003','backup',50,{'keep.txt':'manual'});
 const manifestFailed=failed('.partial-zoigram-20260918T090526887Z-aaaa0004','backup',40,{'manifest.json':'written before a caught failure'});
 const restoredOld=failed('.restore-check-Abc123','restore',100,{'.restoring':'incomplete'});
 const restoredNew=failed('.restore-check-Def456','restore',200,{'.restoring':'incomplete'});
 const restoredComplete=failed('.restore-check-Ghi789','restore',50,{'zoigram.sqlite':'complete','media.key':'key'});
 const marker=path.join(f.data,'production-marker.txt');fs.writeFileSync(marker,'keep');
 assert.throws(()=>pruneFailedArtifacts(f.data,f.data),/overlaps/);
 const nested=path.join(f.data,'nested-backups');fs.mkdirSync(nested);assert.throws(()=>pruneFailedArtifacts(nested,f.data),/overlaps/);
 assert.deepEqual(pruneFailedArtifacts(f.copies,f.data).sort(),[path.basename(old),path.basename(manifestFailed),path.basename(restoredOld),path.basename(restoredComplete)].sort());
 for(const dir of [newest,unknown,restoredNew])assert(fs.existsSync(dir));
 for(const dir of [old,manifestFailed,restoredOld,restoredComplete])assert(!fs.existsSync(dir));
 assert.equal(fs.readFileSync(marker,'utf8'),'keep');
});
test('failed-artifact cleanup refuses forged markers and linked files',t=>{
 const f=fixture(t);fs.mkdirSync(f.copies);
 function dir(name,createdAt){const target=path.join(f.copies,name);fs.mkdirSync(target);fs.writeFileSync(path.join(target,'.zoigram-failed.json'),JSON.stringify({format:'zoigram-failed-artifact-v1',kind:'backup',name,createdAt}));return target}
 const newest=dir('.partial-zoigram-20260924T090526887Z-aaaa0001',400);
 const ordinary=dir('.partial-zoigram-20260923T090526887Z-aaaa0002',300);
 const linked=dir('.partial-zoigram-20260922T090526887Z-aaaa0003',200),source=path.join(f.root,'outside.txt');fs.writeFileSync(source,'preserve');fs.linkSync(source,path.join(linked,'zoigram.sqlite'));
 const forged=dir('.partial-zoigram-20260921T090526887Z-aaaa0004',100);fs.writeFileSync(path.join(forged,'.zoigram-failed.json'),'null');
 let symlink=null;try{symlink=dir('.partial-zoigram-20260920T090526887Z-aaaa0005',50);fs.symlinkSync(source,path.join(symlink,'media.key'),'file')}catch(error){if(error.code!=='EPERM'&&error.code!=='EACCES')throw error;fs.unlinkSync(path.join(symlink,'.zoigram-failed.json'));fs.rmdirSync(symlink);symlink=null}
 assert.deepEqual(pruneFailedArtifacts(f.copies,f.data),[path.basename(ordinary)]);
 for(const target of [newest,linked,forged,symlink].filter(Boolean))assert(fs.existsSync(target));
 assert.equal(fs.readFileSync(source,'utf8'),'preserve');
});
test('Community backup restores place indexes, private collections, stories and unchanged power deadlines',async t=>{
 const f=fixture(t),at=Date.now();
 f.db.prepare('INSERT INTO post_locations VALUES(?,?,?,?)').run(f.post,'Dowon','park-42','Central Park');
 f.db.prepare('INSERT INTO post_hashtags VALUES(?,?)').run(f.post,'travel');
 const cid=Number(f.db.prepare('INSERT INTO collections(profile_id,name,name_key,created_at) VALUES(?,?,?,?)').run(f.owner.id,'Places','places',at).lastInsertRowid);
 f.db.prepare('INSERT INTO collection_posts(collection_id,post_id,created_at) VALUES(?,?,?)').run(cid,f.post,at);
 f.db.prepare('INSERT INTO stories(profile_id,request_id,payload_hash,caption,created_at,expires_at,width,height,image,thumbnail,bytes) VALUES(?,?,?,?,?,?,?,?,?,?,?)').run(f.owner.id,'backup-story','hash','Moment',at,at+86400000,64,64,f.image,f.thumbnail,f.image.length+f.thumbnail.length);
 f.db.prepare('INSERT INTO creator_activations VALUES(?,?,?,?,?,?)').run(crypto.randomUUID(),f.owner.id,'backup-power',at,at+3600000,at+86400000);
 f.db.prepare('INSERT INTO mood_claims VALUES(?,?,?,?,?,?)').run(f.post,f.owner.id,'backup-mood',crypto.randomUUID(),at,at+120000);
 const tables=['post_locations','post_hashtags','collections','collection_posts','stories','creator_activations','mood_claims'],before=Object.fromEntries(tables.map(table=>[table,f.db.prepare('SELECT * FROM '+table).all()]));
 const made=await createBackup(f.data,f.copies);for(const table of tables)assert.equal(made.counts[table],1);const target=path.join(f.root,'community-restored');await restoreBackup(made.directory,target);const restored=openStore(path.join(target,'zoigram.sqlite'));
 try{assert.equal(restored.prepare('PRAGMA user_version').get().user_version,13);for(const table of tables)assert.deepEqual(restored.prepare('SELECT * FROM '+table).all(),before[table]);assert.deepEqual(restored.prepare('PRAGMA foreign_key_check').all(),[])}finally{restored.close()}
});
