'use strict';
// This migration is applied in the store's existing immediate transaction.
function migrate(db){
 db.exec(`
 CREATE TABLE IF NOT EXISTS post_locations(post_id INTEGER PRIMARY KEY REFERENCES posts(id) ON DELETE CASCADE,map_id TEXT NOT NULL,site_id TEXT NOT NULL,name TEXT NOT NULL);
 CREATE INDEX IF NOT EXISTS post_locations_place ON post_locations(map_id,site_id,post_id DESC);
 CREATE TABLE IF NOT EXISTS post_hashtags(post_id INTEGER NOT NULL REFERENCES posts(id) ON DELETE CASCADE,tag TEXT NOT NULL,PRIMARY KEY(post_id,tag));
 CREATE INDEX IF NOT EXISTS post_hashtags_tag ON post_hashtags(tag,post_id DESC);
 CREATE TABLE IF NOT EXISTS collections(id INTEGER PRIMARY KEY AUTOINCREMENT,profile_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,name TEXT NOT NULL,name_key TEXT NOT NULL,created_at INTEGER NOT NULL,UNIQUE(profile_id,name_key));
 CREATE TABLE IF NOT EXISTS collection_posts(id INTEGER PRIMARY KEY AUTOINCREMENT,collection_id INTEGER NOT NULL REFERENCES collections(id) ON DELETE CASCADE,post_id INTEGER NOT NULL REFERENCES posts(id) ON DELETE CASCADE,created_at INTEGER NOT NULL,UNIQUE(collection_id,post_id));
 CREATE INDEX IF NOT EXISTS collection_posts_page ON collection_posts(collection_id,id DESC);
 CREATE TABLE IF NOT EXISTS stories(id INTEGER PRIMARY KEY AUTOINCREMENT,profile_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,request_id TEXT NOT NULL,payload_hash TEXT NOT NULL,caption TEXT NOT NULL,created_at INTEGER NOT NULL,expires_at INTEGER NOT NULL,width INTEGER NOT NULL,height INTEGER NOT NULL,image BLOB,thumbnail BLOB,bytes INTEGER NOT NULL,deleted_at INTEGER,UNIQUE(profile_id,request_id));
 CREATE INDEX IF NOT EXISTS stories_expiry ON stories(expires_at);
 CREATE INDEX IF NOT EXISTS stories_author ON stories(profile_id,id DESC);
 CREATE TABLE IF NOT EXISTS creator_activations(id TEXT PRIMARY KEY,profile_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,request_id TEXT NOT NULL,created_at INTEGER NOT NULL,active_until INTEGER NOT NULL,next_available_at INTEGER NOT NULL,UNIQUE(profile_id,request_id));
 CREATE INDEX IF NOT EXISTS creator_activations_latest ON creator_activations(profile_id,created_at DESC);
 CREATE TABLE IF NOT EXISTS mood_claims(post_id INTEGER PRIMARY KEY REFERENCES posts(id) ON DELETE CASCADE,profile_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,request_id TEXT NOT NULL,activation_id TEXT NOT NULL UNIQUE,created_at INTEGER NOT NULL,grant_expires_at INTEGER NOT NULL,UNIQUE(profile_id,request_id));
 `);
 if(!db.prepare('PRAGMA table_info(upload_sessions)').all().some(c=>c.name==='location_json'))db.exec('ALTER TABLE upload_sessions ADD COLUMN location_json TEXT');
}
module.exports={migrate};
