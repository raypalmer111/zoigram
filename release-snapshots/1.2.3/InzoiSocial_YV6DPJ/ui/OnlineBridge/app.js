/* Cohtml transport only. The app itself uses native UMG inside the Zoi phone. */
(function(){
 'use strict';
 var MOD='InzoiSocial_YV6DPJ',busy=false,lastId='',access=null,accessGeneration=0,ready=false;
 var EXPERIMENTAL_MOOD=false;
 function hex(value){var bytes=unescape(encodeURIComponent(JSON.stringify(value))),out=[];for(var i=0;i<bytes.length;i++)out.push(('0'+bytes.charCodeAt(i).toString(16)).slice(-2));return out.join('');}
 function unhex(value){if(typeof value!=='string'||value.length>3000000||value.length%2||/[^0-9a-f]/i.test(value))throw Error('Invalid local message');var bytes=value.replace(/../g,function(h){return String.fromCharCode(parseInt(h,16));});return JSON.parse(decodeURIComponent(escape(bytes)));}
 async function cli(name,args){var result=await window.inzoi.cli.execute(name,args);if(result===false||result&&result.success===false)throw Error(result&&result.message||'Game bridge failed');return result&&result.data!==undefined?result.data:result;}
 async function read(key){try{var r=await cli('uimod.cfg_load',{mod_id:MOD,section:'online',key:key});return r&&r.value?unhex(r.value):null;}catch(e){return null;}}
 var sessionLoaded=false,sessionWrites=Promise.resolve();
 function saveSession(){
  var snapshot=access ? Object.assign({},access) : {};
  sessionWrites=sessionWrites.catch(function(){}).then(function(){return write('session',snapshot);});
  return sessionWrites;
 }
 async function restoreSession(){
  var response;
  try{response=await cli('uimod.cfg_load',{mod_id:MOD,section:'online',key:'session'});}
  catch(error){
   if(!/key not found|missing key|unknown key/i.test(String(error&&error.message)))return false;
  }
  try{access=response && response.value ? unhex(response.value) : null;}
  catch(invalidValue){return false;}
  sessionLoaded=true;return true;
 }
 function write(key,value){return cli('uimod.cfg_save',{mod_id:MOD,section:'online',key:key,value:hex(value)});}
 // These four definitions are built into the mod. No response field becomes a
 // CLI command, table selector, JSON patch, character target or effect amount.
 function creatorRows(){
  var modifier='Zoigram_Creator_Filming_Learning',add='Zoigram_Creator_Filming_Add',remove='Zoigram_Creator_Filming_Remove',buff='Zoigram_Creator_Filming_Focus';
  function script(id,command){return {iD:id,scripts:[{ifType:'If',conditions:[],executes:[{baseObject:'Self',command:command,s1:modifier,s2:'None',f1:0,f2:0,prob:1}]}]};}
  function patchScript(id,command){return {ID:id,Scripts:[{IfType:'If',Conditions:[],Executes:[{BaseObject:'Self',Command:command,S1:modifier,S2:'None',F1:0,F2:0,Prob:1}]}]};}
  return [
   {table:'Modifier',id:modifier,value:{iD:modifier,modifierList:[{modifierType:'SkillExp',modifierKey:'Filming',modifierCalcType:'Multiply',value:1.1}]},patchValue:{ID:modifier,ModifierList:[{ModifierType:'SkillExp',ModifierKey:'Filming',ModifierCalcType:'Multiply',Value:1.1}]}},
   {table:'Script',id:add,value:script(add,'AddModifier'),patchValue:patchScript(add,'AddModifier')},
   {table:'Script',id:remove,value:script(remove,'RemoveModifier'),patchValue:patchScript(remove,'RemoveModifier')},
   {table:'Buff',id:buff,value:{iD:buff,buffBasicInfo:{isEssential:false,duration:60,expireTime:{afterDay:-1,targetHour:-1,targetMinute:-1},tickInterval:0,scriptInterval:0,emotionId:'None',emotionValue:0,emotionReasonPriority:'Invalid',tags:[],tagIconId:'Skill_Icon_Filming'},buffDisplayInfo:{displayTextId:'',reasonTextId:'',iconId:'None',emotionColorId1:'None',emotionColorId2:'None',hiddenFromUI:true,alarmIconMaterialId:'None',isHighlight:false,emotionReasonTitleTextId:'',emotionReasonDescTextId:''},addScriptIdList:[add],cancelScriptIdList:[remove],finishScriptIdList:[remove],tickScriptIdList:[],intervalScriptIdList:[]},patchValue:{ID:buff,BuffBasicInfo:{IsEssential:false,duration:60,ExpireTime:{AfterDay:-1,TargetHour:-1,TargetMinute:-1},TickInterval:0,ScriptInterval:0,EmotionId:'None',EmotionValue:0,EmotionReasonPriority:'Invalid',Tags:[],TagIconId:'Skill_Icon_Filming'},BuffDisplayInfo:{DisplayTextId:'',ReasonTextId:'',IconId:'None',EmotionColorId1:'None',EmotionColorId2:'None',HiddenFromUI:true,AlarmIconMaterialId:'None',IsHighlight:false,EmotionReasonTitleTextId:'',EmotionReasonDescTextId:''},AddScriptIdList:[add],CancelScriptIdList:[remove],FinishScriptIdList:[remove],TickScriptIdList:[],IntervalScriptIdList:[]}}
  ];
 }
 function creatorMatch(actual,expected){
  if(typeof expected==='number')return typeof actual==='number'&&isFinite(actual)&&Math.abs(actual-expected)<0.00001;
  if(expected===null||typeof expected!=='object')return actual===expected;
  if(!actual||typeof actual!=='object'||Array.isArray(actual)!==Array.isArray(expected))return false;
  if(Array.isArray(expected)&&actual.length!==expected.length)return false;
  return Object.keys(expected).every(function(key){return Object.prototype.hasOwnProperty.call(actual,key)&&creatorMatch(actual[key],expected[key]);});
 }
 function moodRows(){
  var row=creatorRows()[3];row.id='Zoigram_Shared_Moment';row.value.iD=row.id;row.patchValue.ID=row.id;
  row.value.buffBasicInfo.duration=120;row.value.buffBasicInfo.emotionId='Curious';row.value.buffBasicInfo.emotionValue=1;
  row.patchValue.BuffBasicInfo.duration=120;row.patchValue.BuffBasicInfo.EmotionId='Curious';row.patchValue.BuffBasicInfo.EmotionValue=1;
  row.value.addScriptIdList=[];row.value.cancelScriptIdList=[];row.value.finishScriptIdList=[];
  row.patchValue.AddScriptIdList=[];row.patchValue.CancelScriptIdList=[];row.patchValue.FinishScriptIdList=[];return [row];
 }
 async function prepareSavedMoodDefinition(){
  if(!EXPERIMENTAL_MOOD)return;
  // A saved native lease may outlive runtime table rows. This only restores
  // our fixed definition; it never creates a grant or applies a gameplay buff.
  var deadline=Date.now()+10000,cancelled=false,row=moodRows()[0];
  async function bounded(name,args){
   if(cancelled||Date.now()>=deadline)throw Error('mood_definition_timeout');
   var timer;try{
    var value=await Promise.race([Promise.resolve().then(function(){if(cancelled||Date.now()>=deadline)throw Error('mood_definition_timeout');return cli(name,args);}),new Promise(function(resolve,reject){timer=setTimeout(function(){cancelled=true;reject(Error('mood_definition_timeout'));},Math.min(4000,deadline-Date.now()));})]);
    if(cancelled||Date.now()>=deadline)throw Error('mood_definition_timeout');
    if(value===false||value&&value.ok===false)throw Error('mood_definition_failed');
    if(typeof value==='string'){try{value=JSON.parse(value);}catch(e){throw Error('mood_definition_failed');}}
    return value;
   }finally{clearTimeout(timer);}
  }
  await bounded('uimod.cfg_save',{mod_id:MOD,section:'gameplay',key:'mood_definitions',value:'pending_v1'});
  var names=await bounded('data.list_rows',{Alias:'Buff'});
  if(!Array.isArray(names)||names.some(function(name){return typeof name!=='string';}))throw Error('mood_definition_failed');
  if(names.indexOf(row.id)<0)await bounded('data.patch',{Method:'Insert',Query:'Buff[Id='+row.id+']',Value:JSON.stringify(row.patchValue)});
  if(!creatorMatch(await bounded('data.table_get',{Alias:'Buff',Row:row.id}),row.value))throw Error('mood_definition_mismatch');
  await bounded('uimod.cfg_save',{mod_id:MOD,section:'gameplay',key:'mood_definitions',value:'ready_v1'});
 }
 function moodGrant(g){return g&&g.ability==='shared_moment'&&g.moodDelta===1&&g.durationGameMinutes===120&&Number.isSafeInteger(g.postId)&&g.postId>0&&typeof g.profileId==='string'&&/^[a-f0-9-]{36}$/.test(g.profileId)&&typeof g.activationId==='string'&&/^[a-zA-Z0-9_-]{8,100}$/.test(g.activationId)&&Number.isSafeInteger(g.issuedAt)&&Number.isSafeInteger(g.serverTime)&&Number.isSafeInteger(g.grantExpiresAt)&&g.issuedAt<=g.serverTime&&g.grantExpiresAt>g.serverTime&&g.grantExpiresAt-g.issuedAt===120000;}
 function creatorGrant(grant){return grant&&typeof grant==='object'&&!Array.isArray(grant)&&grant.active===true&&grant.ready===false&&grant.ability==='filming_learning'&&grant.multiplier===1.1&&grant.durationRealSeconds===3600&&typeof grant.activationId==='string'&&/^[a-zA-Z0-9_-]{8,100}$/.test(grant.activationId)&&Number.isFinite(grant.serverTime)&&Number.isFinite(grant.activeUntil)&&grant.activeUntil>grant.serverTime&&grant.activeUntil-grant.serverTime<=3600000&&Number.isFinite(grant.nextAvailableAt)&&grant.nextAvailableAt>=grant.activeUntil&&typeof grant.profileId==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(grant.profileId);}
 async function registerCreator(job,base,token,generation,grant,mood){
  if(mood?(!EXPERIMENTAL_MOOD||!moodGrant(grant)||job.path!=='/api/posts/'+grant.postId+'/mood-bonus'):(!creatorGrant(grant)||typeof grant.requestId!=='string'||!/^[a-zA-Z0-9_-]{8,100}$/.test(grant.requestId)||job.method==='POST'&&(!job.body||grant.requestId!==job.body.requestId)))throw Error('Суперспособность пока недоступна.');
  var receivedAt=Date.now(),requestStartedAt=receivedAt;
  if(mood){if(!Number.isFinite(job.createdAt)||job.createdAt<0||job.createdAt*1000>receivedAt)throw Error('Суперспособность пока недоступна.');requestStartedAt=job.createdAt*1000;}
  var deadline=mood?Math.min(Date.now()+10000,requestStartedAt+grant.grantExpiresAt-grant.serverTime):Date.now()+10000,cancelled=false;
  function timely(){if(cancelled||Date.now()>=deadline)throw Error('Суперспособность пока недоступна.');}
  async function bounded(work){
   timely();var timer;
   try{var value=await Promise.race([Promise.resolve().then(function(){timely();return work();}),new Promise(function(resolve,reject){timer=setTimeout(function(){cancelled=true;reject(Error('Суперспособность пока недоступна.'));},Math.min(4000,deadline-Date.now()));})]);timely();return value;}
   finally{clearTimeout(timer);}
  }
  async function current(){
   timely();
   if(generation!==accessGeneration||!access||access.server!==base||access.token!==token||access.expiresAt<=Date.now())throw Error('Суперспособность пока недоступна.');
   var stored=await bounded(function(){return read('session');}),latest=await bounded(function(){return read('request');});
   if(!stored||stored.server!==base||stored.token!==token||stored.expiresAt<=Date.now()||!latest||latest.id!==job.id||latest.path!==job.path||latest.method!==job.method||latest.server!==job.server||generation!==accessGeneration)throw Error('Суперспособность пока недоступна.');
  }
  async function data(name,args){await current();var value=await bounded(function(){return cli(name,args);});await current();if(value===false||value&&value.success===false||value&&value.ok===false)throw Error('Суперспособность пока недоступна.');if(typeof value==='string'){try{value=JSON.parse(value);}catch(e){throw Error('Суперспособность пока недоступна.');}}return value;}
  var rows=mood?moodRows():creatorRows(),tables={},missing=[];
  // Verify every existing row before making any insertion. An unrelated row
  // with a matching name must never be overwritten, even if later rows match.
  for(var i=0;i<rows.length;i++){
   var row=rows[i];if(!tables[row.table]){var names=await data('data.list_rows',{Alias:row.table});if(!Array.isArray(names)||names.some(function(name){return typeof name!=='string';}))throw Error('Суперспособность пока недоступна.');tables[row.table]=new Set(names);}
   if(tables[row.table].has(row.id)){if(!creatorMatch(await data('data.table_get',{Alias:row.table,Row:row.id}),row.value))throw Error('Суперспособность пока недоступна.');}
   else missing.push(row);
  }
  for(var j=0;j<missing.length;j++){
   var next=missing[j];await current();var patched=await bounded(function(){return cli('data.patch',{Method:'Insert',Query:next.table+'[Id='+next.id+']',Value:JSON.stringify(next.patchValue)});});await current();
   if(patched===false||patched&&patched.success===false||patched&&patched.ok===false||!creatorMatch(await data('data.table_get',{Alias:next.table,Row:next.id}),next.value))throw Error('Суперспособность пока недоступна.');
  }
  await current();var currentServerTime=grant.serverTime+Math.max(0,Date.now()-receivedAt);
  if(mood){if(currentServerTime>=grant.grantExpiresAt)throw Error('Суперспособность пока недоступна.');return {ability:'shared_moment',profileId:grant.profileId,postId:grant.postId,moodDelta:1,durationGameMinutes:120,activationId:grant.activationId,issuedAt:grant.issuedAt,grantExpiresAt:grant.grantExpiresAt,serverTime:currentServerTime,definitionsReady:true};}
  if(currentServerTime>=grant.activeUntil)throw Error('Суперспособность пока недоступна.');
  return {ability:'filming_learning',profileId:grant.profileId,multiplier:1.1,durationRealSeconds:3600,activationId:grant.activationId,requestId:grant.requestId,serverTime:currentServerTime,activeUntil:grant.activeUntil,nextAvailableAt:grant.nextAvailableAt,ready:false,active:true,definitionsReady:true};
 }
 function server(value){if(typeof value!=='string'||value.length>240)throw Error('Укажите адрес сервера.');value=value.replace(/\/+$/,'');if(!/^https:\/\/[a-z0-9.-]+(?::\d{1,5})?$/i.test(value)&&!/^http:\/\/(127\.0\.0\.1|localhost)(?::\d{1,5})?$/i.test(value))throw Error('Нужен HTTPS-адрес сервера без пути.');return value;}
 function allowed(path){return typeof path==='string'&&path.length<1500&&/^\/api\/(info|media\/refresh|uploads\/[a-zA-Z0-9_-]{8,100}|me(?:\/(avatar|avatar-upload|account-access|creator-power|presence))?|session|saved(?:\?before=\d+)?|activity|stories(?:\/\d+)?(?:\?[^#\\]*)?|collections(?:\/\d+(?:\/posts(?:\/\d+)?)?)?(?:\?before=\d+)?|locations(?:\/posts)?(?:\?[^#\\]*)?|notifications(?:\/read)?(?:\?before=\d+)?|conversations(?:\?filter=(?:all|unread)(?:&before=\d+)?|\?before=\d+)?|conversations\/[a-f0-9-]{36}\/(messages|read)(?:\?before=\d+)?|feed(?:\?[^#\\]*)?|auth\/(device|poll)|blocks|reports|posts\/\d+\/photo-edit|posts(?:\/search|\/request\/[a-zA-Z0-9_-]{8,100}|\/\d+(?:\/(like|comments|save|pin|mood-bonus))?)?(?:\?[^#\\]*)?|comments\/\d+|profiles\/search(?:\?q=[^#\\]*)?|profiles\/[a-f0-9-]{36}(?:\/(follow|block|following))?(?:\?[^#\\]*)?)$/.test(path);}
 function cohtmlRequestUrl(url,raw){
  // Cohtml decodes percent escapes once before HTTP dispatch. Protect only
  // already-encoded API query values so Unicode and +, &, #, % reach the server
  // intact. Local photo files, URL paths and media URLs keep their original form.
  if(raw||!/^https?:\/\/[^/?#]+\/api\/[^?#]*\?/i.test(url))return url;
  var query=url.indexOf('?');return url.slice(0,query+1)+url.slice(query+1).replace(/%/g,'%25');
 }
 function photoReadError(stage,httpStatus){
  var failure=Error('Не удалось прочитать снимок.');failure.local=true;failure.photoCode='photo_read';failure.photoStage=stage;
  if(stage==='read_http'&&Number.isInteger(httpStatus)&&httpStatus>=100&&httpStatus<=599)failure.photoHttpStatus=httpStatus;
  return failure;
 }
 function photoDiagnostic(error){
  var stage=error&&error.photoStage,slot=error&&error.photoSlot;
  if(!error||error.photoCode!=='photo_read'||['read_http','read_timeout','read_empty','read_network'].indexOf(stage)<0||!Number.isInteger(slot)||slot<1||slot>5)return null;
  var result={code:'photo_read',stage:stage,slot:slot};
  if(stage==='read_http'&&Number.isInteger(error.photoHttpStatus)&&error.photoHttpStatus>=100&&error.photoHttpStatus<=599)result.httpStatus=error.photoHttpStatus;
  return result;
 }
   function request(method,url,body,token,raw,language,onProgress){return new Promise(function(resolve,reject){
   var x=new XMLHttpRequest(),done=false,timeout=raw?25000:(onProgress?120000:25000);
   function finish(error,value){if(done)return;done=true;clearTimeout(timer);if(error)reject(error);else resolve(value);}
   var timer=setTimeout(function(){finish(raw?photoReadError('read_timeout'):Error('Сервер не ответил вовремя. Попробуйте снова.'));try{x.abort();}catch(e){}},timeout);
   x.open(method,cohtmlRequestUrl(url,raw),true);x.timeout=timeout;if(raw)x.responseType='arraybuffer';else if(body!==undefined)x.setRequestHeader('Content-Type','application/json');
   if(!raw)x.setRequestHeader('X-Zoigram-Version','1.2.3');
   if(token)x.setRequestHeader('Authorization','Bearer '+token);if(!raw){x.setRequestHeader('Accept-Language',language||'en');x.setRequestHeader('X-Zoigram-Features','comment-notifications,mention-notifications,pinned-posts');}
   if(onProgress&&x.upload)x.upload.onprogress=function(e){if(!done&&e.lengthComputable&&e.total>0)onProgress(Math.min(100,Math.floor(100*e.loaded/e.total)));};
   x.onload=function(){
    if(raw){if(x.status!==200&&x.status!==0)return finish(photoReadError('read_http',x.status));if(!x.response||!x.response.byteLength)return finish(photoReadError('read_empty'));return finish(null,{status:200,body:x.response});}
    if(x.status===0&&!x.responseText)return x.onerror();
    var data;try{data=JSON.parse(x.responseText);if(!data||typeof data!=='object'||Array.isArray(data))throw Error();}catch(e){
     var key=x.status===413?(method==='PUT'&&/\/api\/uploads\/[A-Za-z0-9_-]{8,100}\/[0-4]$/.test(url)?'Фото должно быть не больше 25 МБ.':'Фото должно быть не больше 8 МБ.'):x.status===429?'Слишком много запросов. Подождите немного.':x.status>=500?'Сервер временно недоступен. Повторите отправку.':x.status===0||x.status===404?'Нет связи с сервером. Проверьте интернет и повторите.':'Сервер вернул непонятный ответ.';
     return finish(null,{status:x.status===401?502:x.status>=400?x.status:0,body:{error:key,messageKey:key}});
    }
    finish(null,{status:x.status,body:data});
   };
   x.onerror=function(){finish(raw?photoReadError('read_network'):Error('Нет связи с сервером. Проверьте интернет и повторите.'));};
   x.ontimeout=function(){finish(raw?photoReadError('read_timeout'):Error('Сервер не ответил вовремя. Попробуйте снова.'));};
   x.send(body===undefined?null:JSON.stringify(body));
  });}
 async function localPhoto(file){
  try{return (await request('GET','uploads/'+file,undefined,null,true)).body;}
  catch(e){e.photoSlot=Number(file.charAt(9));throw e;}
 }
function base64(buffer){var bytes=new Uint8Array(buffer),alphabet='ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/',chunks=[],chunk='';for(var i=0;i<bytes.length;i+=3){var n=(bytes[i]<<16)|((bytes[i+1]||0)<<8)|(bytes[i+2]||0);chunk+=alphabet[(n>>>18)&63]+alphabet[(n>>>12)&63]+(i+1<bytes.length?alphabet[(n>>>6)&63]:'=')+(i+2<bytes.length?alphabet[n&63]:'=');if(chunk.length>=16384){chunks.push(chunk);chunk='';}}chunks.push(chunk);return chunks.join('');}
 async function perform(job){
  var progressChain=Promise.resolve(),lastProgress=0;async function progress(key,bytes,percent,photo,total){var catalogs=window.ZoigramCatalog||{},lang=String(job.language||'ru').toLowerCase().split(/[-_]/)[0],messages=catalogs[lang]||catalogs.en||{};progressChain=progressChain.catch(function(){}).then(function(){return write('progress',{id:job.id,stage:messages[key]||key,messageKey:key,bytes:bytes,percent:percent,photo:photo,total:total});});return progressChain;}
  var base=server(job.server);if(!allowed(job.path)||['GET','POST','PUT','PATCH','DELETE'].indexOf(job.method)<0)throw Error('Неизвестное сетевое действие.');
  var authenticated=job.path!=='/api/info'&&job.path.indexOf('/api/auth/')!==0;
  if(authenticated && !sessionLoaded && !await restoreSession())return {status:503,body:{error:'Не удалось связаться с сетевым модулем.'}};
  // The server is authoritative when a previous renewal reached it but the
  // local expiry write did not finish before shutdown.
  var token=access&&access.server===base?access.token:null;
  if(authenticated&&!token)return {status:401,body:{error:'Войдите в Zoigram.'}};
  var body=job.body,generation=accessGeneration;
     var submitted=false,result;
   try{
    if(job.upload){
     var files=typeof job.upload==='string'?[job.upload]:job.upload;
     if((job.path!=='/api/posts'&&job.path!=='/api/stories')||job.method!=='POST'||!Array.isArray(files)||files.length<1||files.length>(job.path==='/api/stories'?1:5)||files.some(function(f){return typeof f!=='string'||!/^outgoing_[1-5]\.png$/.test(f);})||new Set(files).size!==files.length)throw Error('Неверный снимок.');
     if(job.path==='/api/posts'&&body.resumable&&window.ZoigramPhotos){
      submitted=true;result=await window.ZoigramPhotos.upload(job,files,function(method,path,payload,onProgress){return request(method,base+path,payload,token,false,job.language,onProgress||function(){});},localPhoto,progress);
     }else{
     var images=[];for(var i=0;i<files.length;i++){
      await progress('Чтение снимка…',undefined,undefined,i+1,files.length);
      var local={body:await localPhoto(files[i])};
      var prepared=window.ZoigramPhotos?await window.ZoigramPhotos.prepare(local.body,8*1024*1024):{buffer:local.body};local.body=prepared.buffer;
      if(!local.body||!local.body.byteLength||local.body.byteLength>8*1024*1024)throw Error('Фото должно быть не больше 8 МБ.');
      await progress('Подготовка снимка…',local.body.byteLength,undefined,i+1,files.length);images.push(base64(local.body));
     }
     body={requestId:body.requestId,caption:body.caption,...(job.path==='/api/posts'&&body.location?{location:body.location}:{})};if(images.length===1)body.imageBase64=images[0];else body.imagesBase64=images;
     }
    }
    if(!result){await progress(job.upload?'Отправка фотографии…':'Загрузка…');submitted=true;
    result=await request(job.method,base+job.path,body,token,false,job.language,job.upload?function(percent){var time=Date.now();if(percent===100||time-lastProgress>=300){lastProgress=time;progress(percent===100?'Обработка фотографий…':'Отправка фотографии…',undefined,percent).catch(function(){});}}:undefined);}
    await progressChain.catch(function(){});
    if(job.path==='/api/me/creator-power'&&result.status>=200&&result.status<300&&(job.method==='POST'||result.body.active===true)){try{result.body=await registerCreator(job,base,token,generation,result.body);}catch(powerError){return {status:0,body:{error:'Суперспособность пока недоступна.',messageKey:'Суперспособность пока недоступна.'}};}}
    if(job.method==='POST'&&/^\/api\/posts\/\d+\/mood-bonus$/.test(job.path)&&result.status>=200&&result.status<300){
     if(!EXPERIMENTAL_MOOD){result.body.definitionsReady=false;}else try{result.body=await registerCreator(job,base,token,generation,result.body,true);}catch(moodError){return {status:0,body:{error:'Суперспособность пока недоступна.',messageKey:'Суперспособность пока недоступна.'}};}
    }
    }catch(e){await progressChain.catch(function(){});
    var photo=photoDiagnostic(e);if(job.upload&&photo)try{await write('uploadDiagnostic',photo);}catch(ignore){}
    if(job.upload&&token&&(photo||job.path==='/api/posts'&&body&&body.resumable)){try{var diagnostic=new XMLHttpRequest();diagnostic.open('POST',base+'/api/diagnostics',true);diagnostic.timeout=3000;diagnostic.setRequestHeader('Content-Type','application/json');diagnostic.setRequestHeader('Authorization','Bearer '+token);diagnostic.setRequestHeader('X-Zoigram-Version','1.2.3');diagnostic.send(JSON.stringify({code:e.photoCode||'network',imageBytes:e.imageBytes,...(photo||{})}));}catch(ignore){}}
    return {status:0,body:{error:String(e.message||e),submitted:e.local?false:submitted,...(photo?{photoStage:photo.stage,photoSlot:photo.slot,...(photo.httpStatus?{photoHttpStatus:photo.httpStatus}:{})}:{})}};
   }
if(job.path==='/api/auth/poll'&&result.status===200&&result.body.status==='complete'){
   sessionLoaded=true;accessGeneration++;access={server:base,token:result.body.token,expiresAt:result.body.expiresAt,account:result.body.profile&&result.body.profile.id};await saveSession();delete result.body.token;
  }
  if(job.path==='/api/me' && result.status===200 && access && accessGeneration===generation && result.body.profile && access.account!==result.body.profile.id){
   access.account=result.body.profile.id;await saveSession();
  }
  if(authenticated && generation===accessGeneration && access && token && access.token===token && access.server===base &&
     ((job.method==='DELETE' && job.path==='/api/session' && result.status===200) || result.status===401)){accessGeneration++;access=null;await saveSession();}
  return result;
 }
 // Separate presence polling keeps uploads, typing and navigation independent.
 var presenceLease=null,presenceRunning=false,initialPresence=null;
 async function presenceTick(){
  if(!ready||presenceRunning)return;
  presenceRunning=true;
  try{
   var view=await read('presenceView'),now=Date.now(),session=access;
   if(initialPresence && view && view.id===initialPresence.id && view.at===initialPresence.at)return;
   initialPresence=null;
   var active=view && view.open===true && typeof view.at==='number' && Math.abs(now/1000-view.at)<=30 && session && session.token && session.account && view.account===session.account && view.server===session.server;
   if(presenceLease && (!active || presenceLease.id!==view.id || presenceLease.session!==session)){
    var previous=presenceLease;presenceLease=null;
    if(previous.session===session && session && session.token)
     await request('DELETE',session.server+'/api/presence',undefined,session.token);
    return;
   }
   if(!active)return;
   if(!presenceLease)presenceLease={id:view.id,session:session,beat:0,lookup:0,preference:0,visible:null,query:null};
   var lease=presenceLease,base=server(session.server),token=session.token;
   if(now>=lease.preference){
    lease.preference=now+10000;
    var pref=await request('GET',base+'/api/me/presence',undefined,token);
    if(pref.status!==200 || typeof pref.body.visible!=='boolean')return;
    lease.visible=pref.body.visible;lease.preference=now+60000;
   }
   if(lease.visible!==null && now>=lease.beat){
    lease.beat=now+10000;
    var beat=await request('POST',base+'/api/presence/heartbeat',{},token);
    if(beat.status>=200 && beat.status<300){
     lease.beat=now+60000;
     var expiry=beat.body.expiresAt;
     if(access===session && typeof expiry==='number' && isFinite(expiry) && expiry>now && expiry>session.expiresAt){
      session.expiresAt=expiry;await saveSession();
     }
    }
   }
   var ids=Array.isArray(view.ids)?view.ids.slice(0,50).filter(function(id){return typeof id==='string' && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(id);}):[];
   var query=ids.join(',');
   if(!query || lease.visible===null || (lease.query===query && now<lease.lookup))return;
   lease.query=query;lease.lookup=now+10000;
   var reply=await request('GET',base+'/api/presence?ids='+query,undefined,token);
   if(reply.status!==200 || !Array.isArray(reply.body.items) || access!==session)return;
   var latest=await read('presenceView');
   if(!latest || latest.id!==lease.id || !latest.open)return;
   await write('presenceState',{id:lease.id,at:Date.now()/1000,visible:lease.visible,items:reply.body.items.filter(function(item){return item && ids.indexOf(item.id)>=0;}).slice(0,50)});
   lease.lookup=now+60000;
  }catch(unavailable){/* Optional status can expire without interrupting the app. */}
  finally{presenceRunning=false;}
 }
 var pendingReply=null;
 async function deliverReply(){
  await write('response',pendingReply);
  lastId=pendingReply.id;
  pendingReply=null;
 }
 async function tick(){if(busy||!ready)return;busy=true;var job;try{
  // Repeat only mailbox delivery after an HTTP action has finished.
  if(pendingReply){await deliverReply();return;}
  job=await read('request');if(!job||!job.id||job.id===lastId||typeof job.createdAt!=='number')return;
  lastId=job.id;var result;
  if(Date.now()/1000-job.createdAt>60||job.createdAt>Date.now()/1000+15){
   // A reloaded worker cannot know whether its predecessor submitted this job.
   // Reply without replaying HTTP, keeping upload drafts locked to their retry
   // identity until a fresh user retry resolves the server's stored result.
   result={status:0,body:{error:'Сервер не ответил вовремя. Попробуйте снова.',messageKey:'Сервер не ответил вовремя. Попробуйте снова.',...(job.upload?{submitted:true}:{})}};
  }else try{result=await perform(job);}catch(e){result={status:0,body:{error:String(e.message||e)}};}
  var lang=String(job.language||'ru').toLowerCase().split(/[-_]/)[0],catalog=window.ZoigramCatalog||{},messages=catalog[lang]||catalog.en||{};
  if(result.body&&result.body.error){var key=result.body.messageKey||result.body.error;if(messages[key]){result.body.messageKey=key;result.body.error=messages[key];}}
  pendingReply={id:job.id,status:result.status,body:result.body,finishedAt:Math.floor(Date.now()/1000)};
  await deliverReply();
 }catch(e){if(!pendingReply&&job&&job.id)lastId='';}finally{busy=false;}}
 engine.on('Ready',async function(){
  accessGeneration++;
  await restoreSession();
  initialPresence=await read('presenceView');
  var previous=await read('response');
  lastId=previous&&previous.id||'';
  try{await prepareSavedMoodDefinition();}catch(moodStartupError){}
  ready=true;
  setInterval(presenceTick,2000);
  setInterval(tick,250);
  tick();
  try {
   await write('worker',{ready:true,startedAt:Math.floor(Date.now()/1000),version:'1.2.3'});
  } catch (unavailable) {
   // The worker status is diagnostic; network requests can still run.
  }
 });
})();
