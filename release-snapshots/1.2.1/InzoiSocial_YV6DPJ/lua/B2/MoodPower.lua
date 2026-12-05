-- Experimental native path; enable only in an explicit acceptance-test package.
local M={enabled=false}
local BUFF='Zoigram_Shared_Moment'
local APPLY='Zoigram.MoodPower.Apply'
local CANCEL='Zoigram.MoodPower.Cancel'
local RESPONSE='Zoigram.MoodPower.State'
local DIAGNOSTIC='Zoigram.MoodPower.Diagnostic'
local records={}
local MINUTE=600000000.0
local MAXIMUM=120*MINUTE
local function tickNumber(v)return type(v)=='number'and v==v and v>=0 and v<1000000000000000000 end
local function gameTicks()local v=tonumber(INZOI.FB2TimeManager.StaticGetCurrentTicks());assert(tickNumber(v),'game_clock_unavailable');return v end
local function key(owner)local n=tonumber(owner:GetOwnerEntityId().Value);assert(n and n>0 and n%1==0,'no_character');return string.format('%.0f',n)end
local function parts(owner)
 local c=INZOI.FB2EntityManager.Get():FindCharacter(owner:GetOwnerEntityId());assert(c and not c:IsInvalid(),'no_character')
 return c:GetComponent(INZOI.EB2ComponentType.Buff),c:GetComponent(INZOI.EB2ComponentType.Emotion)
end
local function moodValue(emotion)
 if not INZOI.FB2EmotionComponent.HasEmotion(emotion,'Curious')then return 0 end
 local info=INZOI.FB2EmotionComponent.GetEmotionInfo(emotion,'Curious');local value=info and tonumber(info.Value)
 assert(value and value==value and math.abs(value)<100000,'emotion_read_failed');return value
end
local function updateEmotion(owner)local buff=parts(owner);INZOI.FB2BuffComponent.UpdateCurrentEmotionComponent(buff)end
local function snapshot(owner)
 local buff=parts(owner);if not INZOI.FB2BuffComponent.HasBuff(buff,BUFF)then return{present=false,active=false,remaining=0}end
 local info=INZOI.FB2BuffComponent.GetBuff(buff,BUFF)
 assert(info and tostring(info.EmotionId)=='Curious'and tonumber(info.EmotionValue)==1,'emotion_definition_mismatch')
 local duration,start,reduction=tonumber(info.Duration),tonumber(info.StartTime),tonumber(info.ReduceTick)
 local ticks=gameTicks()
 assert(tickNumber(duration)and tickNumber(start)and tickNumber(reduction)and duration>0 and duration<=MAXIMUM and reduction<=duration,'duration_read_failed')
 local deadline=start+duration-reduction;local removing=info.ShouldRemove==true
 return{present=true,removing=removing,active=not removing and ticks>=start and ticks<deadline,remaining=removing and 0 or math.max(0,(deadline-ticks)/MINUTE),start=start,deadline=deadline,ticks=ticks}
end
local function diagnostic(owner,r,stage,reason)
 reason=reason or'none';local signature=stage..':'..reason
 if r.lastDiagnostic==signature then return end;r.lastDiagnostic=signature
 local raw=string.format('{"version":1,"stage":"%s","reason":"%s","entityId":"%s","wallSeconds":%.0f}',stage,reason,key(owner),os.time())
 pcall(inzoi.message.send_to_client,owner:GetOwnerEntityId(),DIAGNOSTIC,raw)
end
local function reply(owner,nonce,reason)
 if not nonce then return end
 local ok,s=pcall(snapshot,owner);local r=records[key(owner)]
 if ok and r and r.confirmed and r.lease then
  s.remaining=math.min(s.remaining,math.max(0,(r.lease.deadlineTick-gameTicks())/MINUTE));s.active=s.active and s.remaining>0
 else reason=reason or'game_readback_failed'end
 local raw
 if ok and not reason then raw=string.format('{"nonce":"%s","available":true,"active":%s,"moodDelta":1,"remainingGameMinutes":%.4f}',nonce,tostring(s.active),s.remaining)
 else raw=string.format('{"nonce":"%s","available":false,"reason":"%s"}',nonce,reason or'game_api_unavailable')end
 inzoi.message.send_to_client(owner:GetOwnerEntityId(),RESPONSE,raw)
end
local function validLease(s,id)
 return type(s)=='table'and s.version==1 and s.entityId==id and type(s.activationId)=='string'and #s.activationId>=8 and #s.activationId<=80 and s.activationId:match('^[%w_%-]+$')
  and tickNumber(s.startTick)and tickNumber(s.deadlineTick)and tickNumber(s.savedAtTick)and tickNumber(s.remainingTicks)
  and s.deadlineTick>s.startTick and s.deadlineTick-s.startTick<=MAXIMUM and s.savedAtTick>=s.startTick and s.savedAtTick<s.deadlineTick
  and s.remainingTicks>0 and s.remainingTicks<=s.deadlineTick-s.savedAtTick
end
local function savedLease(r,id)
 local s=r and r.lease;if not validLease(s,id)or r.pending or r.cleaning then return end
 local now=gameTicks();if now<s.savedAtTick or now>=s.deadlineTick then return end
 if not r.restoring and not r.restorePending then
  local native=snapshot(r.owner);if not native.active or not r.confirmed then return end
  s.deadlineTick=math.min(s.deadlineTick,native.deadline)
 end
 if now>=s.deadlineTick then return end
 return{version=1,entityId=id,activationId=s.activationId,startTick=s.startTick,deadlineTick=s.deadlineTick,savedAtTick=now,remainingTicks=math.min(s.remainingTicks,s.deadlineTick-now)}
end
local function definitionsReady()
 local called,ok,_,raw=pcall(inzoi.cli.execute,'uimod.cfg_load mod_id=InzoiSocial_YV6DPJ section=gameplay key=mood_definitions')
 if not(called and ok==true and type(raw)=='string'and #raw<=2048 and raw:match('"value"%s*:%s*"ready_v1"'))then return false end
 local read,exists,_,row=pcall(inzoi.cli.execute,'data.table_get alias=Buff row='..BUFF)
 return read and exists==true and type(row)=='string'and #row<16000
  and row:match('"iD"%s*:%s*"Zoigram_Shared_Moment"')~=nil
  and row:match('"emotionId"%s*:%s*"Curious"')~=nil and row:match('"emotionValue"%s*:%s*1%s*[,}]')~=nil
end
local function cleanupTick(owner,r)
 local c=r.cleaning;if not c or os.time()<(c.nextAt or 0)then return end;c.nextAt=os.time()+1
 local ok,present=pcall(function()
  local buff=parts(owner);local has=INZOI.FB2BuffComponent.HasBuff(buff,BUFF)
  if has then c.seen=true;INZOI.FB2BuffComponent.RemoveBuff(buff,BUFF,true);updateEmotion(owner)end
  return INZOI.FB2BuffComponent.HasBuff(buff,BUFF)
 end)
 -- Advancing simulation time does not prove that a queued add was drained.
 -- A deferred resume must actually appear and disappear, or reach teardown.
 if ok and not present and(not c.deferred or c.seen)then
  r.cleaning=nil;if c.seen or c.deferred or c.report then diagnostic(owner,r,'cleanup_verified',c.reason)end
 else diagnostic(owner,r,'cleanup_pending',c.reason)end
end
local function cleanup(owner,r,reason)
 local p=r.pending
 r.cleaning=r.cleaning or{reason=reason or'operation_cancelled',deferred=p and p.deferred==true,dispatchedAt=p and p.dispatchedAt or 0,seen=p and p.seen==true,report=r.lease~=nil or p~=nil or r.activation~=nil}
 r.pending=nil;r.lease=nil;r.confirmed=false;r.restoring=false;r.restorePending=false
 cleanupTick(owner,r)
end
local function fail(owner,r,reason,nonce)
 local p=r.pending;diagnostic(owner,r,'apply_failed',reason);cleanup(owner,r,reason);reply(owner,nonce or p and p.nonce,reason)
end
local function verify(owner,r)
 local p=r.pending;if not p then return end
 local clock,ticks=pcall(gameTicks)
 if not clock or ticks<p.dispatchedAt or r.lease and ticks>=r.lease.deadlineTick then return fail(owner,r,'game_readback_failed')end
 if os.time()>=p.untilAt then return fail(owner,r,'emotion_delta_unverified')end
 if os.time()<(p.nextCheckAt or 0)then return end;p.nextCheckAt=os.time()+1
 local ok,s,value=pcall(function()
  updateEmotion(owner);local snap=snapshot(owner);local _,emotion=parts(owner)
  return snap,moodValue(emotion)
 end)
 if ok and s.present then p.seen=true end
 if ok and s.removing then return fail(owner,r,'buff_removing')end
 local matches=ok and s.active and(p.retained and value>=1 or not p.retained and value==p.previous+1)
 if matches then
  if r.lease then
   r.lease.deadlineTick=math.min(r.lease.deadlineTick,s.deadline)
   r.lease.remainingTicks=math.min(r.lease.remainingTicks,r.lease.deadlineTick-ticks)
  else r.lease={version=1,entityId=key(owner),activationId=p.activation,startTick=s.start,deadlineTick=s.deadline,savedAtTick=s.ticks,remainingTicks=s.deadline-s.ticks}end
  r.confirmed=true;r.pending=nil;r.restorePending=false;r.restoring=false
  diagnostic(owner,r,p.resume and'resume_verified'or'apply_verified');return reply(owner,p.nonce)
 end
end
local function startPending(owner,r,nonce,activation,resume,retained)
 local _,emotion=parts(owner)
 r.pending={nonce=nonce,activation=activation,previous=moodValue(emotion),untilAt=os.time()+4,dispatchedAt=gameTicks(),resume=resume==true,retained=retained==true}
 r.confirmed=false;r.restoring=false
 diagnostic(owner,r,resume and'resume_started'or'apply_started')
end
local function expire(owner,r)
 if r.cleaning then cleanupTick(owner,r);return end
 local s=r.lease;if not s then return end
 local ok,now=pcall(gameTicks);if not ok then return end
 if now<s.savedAtTick or now>=s.deadlineTick then cleanup(owner,r,'lease_expired');return end
 if r.confirmed then
  local read,native=pcall(snapshot,owner)
  if read and not native.active then cleanup(owner,r,'buff_removed')
  elseif read then s.deadlineTick=math.min(s.deadlineTick,native.deadline)end
 end
end
local function resume(owner,r)
 if not r.restoring or not r.lease or os.time()<(r.nextRestoreAt or 0)then return end
 r.nextRestoreAt=os.time()+2
 if os.time()>r.restoreUntil then r.restoring=false;diagnostic(owner,r,'resume_wait_expired','definitions_unavailable');return end
 local ok,now=pcall(gameTicks);if not ok or now<r.lease.savedAtTick then return end
 expire(owner,r);if not r.lease then return end
 local read,before=pcall(snapshot,owner);if not read then return end
 if before.removing then cleanup(owner,r,'buff_removing');return end
 if not before.active and not definitionsReady()then return end
 local minutes=math.ceil((r.lease.deadlineTick-now)/MINUTE)
 if minutes<1 or minutes>120 then cleanup(owner,r,'lease_expired');return end
 local started=pcall(startPending,owner,r,nil,r.lease.activationId,true,before.active)
 if not started then cleanup(owner,r,'game_api_unavailable');return end
 if not before.active then
  -- Integer remaining minutes only. The saved game-tick deadline still wins.
  r.pending.deferred=true
  local called,accepted=pcall(inzoi.cli.execute,'buff.add entity_id='..key(owner)..' buff_id='..BUFF..' duration_minutes='..minutes)
  if not called or accepted~=true then return fail(owner,r,'game_command_failed')end
 end
 verify(owner,r)
end
function M.on_begin(self,owner)
 local id=key(owner);local r=records[id]
 if not r or not r.loaded then r={owner=owner};records[id]=r end
 if not M.enabled then cleanup(owner,r,'game_validation_required')end
end
function M.on_loadgame(self,owner,data)
 local id=key(owner);local r={loaded=true,owner=owner};records[id]=r
 if not M.enabled then cleanup(owner,r,'game_validation_required');return end
 local s=type(data)=='table'and data.moodLease
 if not validLease(s,id)then cleanup(owner,r,'invalid_saved_lease');return end
 r.lease={version=1,entityId=id,activationId=s.activationId,startTick=s.startTick,deadlineTick=math.min(s.deadlineTick,s.savedAtTick+s.remainingTicks),savedAtTick=s.savedAtTick,remainingTicks=s.remainingTicks}
 r.restoring=true;r.restorePending=true;r.restoreUntil=os.time()+60;resume(owner,r)
end
function M.on_savegame(self,owner)
 local id=key(owner);local ok,s=pcall(savedLease,records[id],id)
 return ok and s and{moodLease=s}or{}
end
function M.on_tick(self,owner,dt)
 local r=records[key(owner)];if not r then return end
 if not M.enabled then if r.cleaning then cleanupTick(owner,r)elseif r.pending or r.lease then cleanup(owner,r,'game_validation_required')end;return end
 if r.cleaning then cleanupTick(owner,r)elseif r.pending then verify(owner,r)elseif r.restoring then resume(owner,r)else expire(owner,r)end
end
function M.on_end(self,owner)
 local ok,id=pcall(key,owner);if not ok then return end
 local r=records[id]or{owner=owner}
 -- Never persist an unconfirmed operation; confirmed timing survives teardown.
 if not M.enabled or not r.confirmed and not r.restorePending or r.pending or r.cleaning then cleanup(owner,r,'game_session_ended')end
 records[id]=nil
end
function M.on_lua_message(self,owner,kind,content)
 if(kind~=APPLY and kind~=CANCEL)or type(content)~='string'or #content>160 then return end
 local nonce,activation=content:match('^([%d_]+)|([%w_%-]+)$');if not nonce or #activation<8 or #activation>80 then return end
 local seconds,sequence=nonce:match('^(%d+)_(%d+)$');seconds,sequence=tonumber(seconds),tonumber(sequence)
 if not seconds or not sequence or sequence<=0 or sequence>1000000000 then return end
 local id=key(owner);local r=records[id]or{owner=owner};records[id]=r
 local newer=not r.seconds or seconds>r.seconds or(seconds==r.seconds and sequence>r.sequence)
 if kind==CANCEL then
  if newer then r.seconds,r.sequence=seconds,sequence end
  if r.applied==nonce and r.activation==activation then r.applied=nil;cleanup(owner,r,'operation_cancelled')end;return
 end
 if not M.enabled then return reply(owner,nonce,'game_validation_required')end
 if seconds<os.time()-15 or seconds>os.time()+2 then return reply(owner,nonce,'operation_cancelled')end
 if not newer then
  if r.applied==nonce and not r.pending and r.confirmed then return reply(owner,nonce)end
  if r.applied==nonce and r.pending then return end
  return reply(owner,nonce,'operation_cancelled')
 end
 r.seconds,r.sequence=seconds,sequence
 if r.pending or r.cleaning then return reply(owner,nonce,'operation_cancelled')end
 local checked,current=pcall(snapshot,owner)
 if checked and current.removing then cleanup(owner,r,'buff_removing');return reply(owner,nonce,'buff_removing')end
 if r.restoring then resume(owner,r)else expire(owner,r)end
 if r.pending or r.cleaning then return reply(owner,nonce,'operation_cancelled')end
 local read,before=pcall(snapshot,owner);if not read then return reply(owner,nonce,'game_api_unavailable')end
 if before.present then
  if before.active and r.confirmed and r.lease then return reply(owner,nonce)end
  diagnostic(owner,r,'orphan_rejected','unverified_existing_buff');cleanup(owner,r,'unverified_existing_buff');return reply(owner,nonce,'unverified_existing_buff')
 end
 if r.lease then return reply(owner,nonce,'operation_cancelled')end
 r.applied,r.activation=nonce,activation
 local ok=pcall(function()
  startPending(owner,r,nonce,activation,false,false)
  local buff=parts(owner)
  -- CLI/AddBuff defer insertion; an early RemoveBuff can miss that queued work.
  INZOI.FB2BuffComponent.AddBuffImmediately(buff,BUFF)
 end)
 if not ok then return fail(owner,r,'game_command_failed',nonce)end
 verify(owner,r)
end
return M
