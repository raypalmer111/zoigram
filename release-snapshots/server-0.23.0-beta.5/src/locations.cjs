'use strict';
const {hash}=require('./store.cjs');
function normalize(value,fail){
 if(value===undefined||value===null)return null;
 if(typeof value!=='object'||Array.isArray(value)||Object.keys(value).some(k=>!['mapId','siteId','name'].includes(k)))fail(400,'Проверьте игровую геометку.');
 const id=v=>typeof v==='string'&&v.length>=1&&v.length<=128&&/^[\p{L}\p{N}_.:/-]+$/u.test(v);
 if(!id(value.mapId)||!id(value.siteId)||typeof value.name!=='string')fail(400,'Проверьте игровую геометку.');
 const name=value.name.normalize('NFC').trim();
 if(!name||[...name].length>100||/[\x00-\x1f\x7f]/.test(name))fail(400,'Проверьте игровую геометку.');
 return {mapId:value.mapId,siteId:value.siteId,name};
}
function store(db,id,location){if(location)db.prepare('INSERT INTO post_locations(post_id,map_id,site_id,name) VALUES(?,?,?,?)').run(id,location.mapId,location.siteId,location.name)}
function read(db,id){const row=db.prepare('SELECT map_id,site_id,name FROM post_locations WHERE post_id=?').get(id);return row?{mapId:row.map_id,siteId:row.site_id,name:row.name}:null}
function digest(base,location){return location?hash(JSON.stringify({base,location})):base}
module.exports={normalize,store,read,digest};
