-- Component/Modifier binding. One real-time lease controls the fixed modifier;
-- game speed, pause and serialized buff duration cannot extend it.
local M={}
local BUFF='Zoigram_Creator_Filming_Focus'
local MODIFIER='Zoigram_Creator_Filming_Learning'
local REQUEST='Zoigram.CreatorPower.Inspect'
local RESPONSE='Zoigram.CreatorPower.State'
local APPLY='Zoigram.CreatorPower.Apply'
local CANCEL='Zoigram.CreatorPower.Cancel'
local operations={}
local function finite(v)return type(v)=='number'and v==v and math.abs(v)<1000000000000000000 end
local function ownerKey(owner)local v=tonumber(owner:GetOwnerEntityId().Value);assert(v and v>0 and v%1==0,'no_character');return string.format('%.0f',v)end
local function components(owner)
 local character=INZOI.FB2EntityManager.Get():FindCharacter(owner:GetOwnerEntityId())
 assert(character and not character:IsInvalid(),'no_character')
 return character:GetComponent(INZOI.EB2ComponentType.Buff),character:GetComponent(INZOI.EB2ComponentType.Skill)
end
local function removeOwnEffect(owner)
 -- Remove legacy game-minute buffs as well as our exact modifier, independently.
 pcall(function()local buff=components(owner);if INZOI.FB2BuffComponent.HasBuff(buff,BUFF)then INZOI.FB2BuffComponent.RemoveBuff(buff,BUFF,true)end end)
 pcall(function()if owner.ModifierIds:Contains(MODIFIER)then owner:RemoveModifier(MODIFIER)end end)
end
local function recordFor(owner)local key=ownerKey(owner);local r=operations[key]or{};operations[key]=r;return r end
local function expire(owner,record)
 local now=os.time();local lease=record.lease
 if lease and(now<lease.started or now<(record.lastNow or now)or now>=lease.deadline)then
  lease.expired=true;removeOwnEffect(owner)
 end
 record.lastNow=now
 return lease and not lease.expired and now<lease.deadline
end
local function snapshot(owner)
 local record=recordFor(owner);local live=expire(owner,record)
 local buff,skill=components(owner);assert(buff and skill,'components_unavailable')
 assert(not INZOI.FB2BuffComponent.HasBuff(buff,BUFF),'legacy_cleanup_pending')
 local present=owner.ModifierIds:Contains(MODIFIER)
 if present and not live then owner:RemoveModifier(MODIFIER);present=owner.ModifierIds:Contains(MODIFIER);assert(not present,'orphan_cleanup_failed')end
 local kind=INZOI.EB1ModifierType.SkillExp;assert(kind~=nil,'skill_modifier_unavailable')
 local filming=owner:CalculateModifierValue(kind,'Filming',1,false)
 local logic=owner:CalculateModifierValue(kind,'Logic',1,false)
 local learned=INZOI.FB2SkillComponent.FindSkill(skill,'Filming');local experience=0;if learned then experience=tonumber(learned.Experience)end
 local level=INZOI.FB2SkillComponent.GetSkillLevel(skill,'Filming')
 assert(finite(filming)and finite(logic)and finite(experience)and finite(level),'native_read_failed')
 return{active=live and present or false,present=present,filming=filming,logic=logic,experience=experience,level=level,
  remaining=live and math.max(0,record.lease.deadline-os.time())or 0,activation=record.lease and record.lease.activationId or'',activeUntil=record.lease and record.lease.activeUntil or 0}
end
local function nonce(value)
 local t,n=value:match('^(%d+)_(%d+)$');t,n=tonumber(t),tonumber(n)
 if not t or not n or t<=0 or n<=0 or t>10000000000 or n>1000000000 then return end;return t,n
end
local function advance(r,t,n)if r.seconds and(t<r.seconds or(t==r.seconds and n<=r.sequence))then return false end;r.seconds,r.sequence=t,n;return true end
local function reply(owner,value,reason)
 local ok,s=pcall(snapshot,owner);local raw
 if ok and not reason then
  raw=string.format('{"protocolVersion":2,"nonce":"%s","available":true,"active":%s,"modifierPresent":%s,"filmingMultiplier":%.8f,"otherMultiplier":%.8f,"experience":%.8f,"level":%d,"remainingRealSeconds":%d,"activationId":"%s","activeUntil":%.0f}',value,tostring(s.active),tostring(s.present),s.filming,s.logic,s.experience,s.level,s.remaining,s.activation,s.activeUntil)
 else raw=string.format('{"protocolVersion":2,"nonce":"%s","available":false,"reason":"%s"}',value,reason or'game_api_unavailable')end
 inzoi.message.send_to_client(owner:GetOwnerEntityId(),RESPONSE,raw)
end
function M.on_begin(self,owner)removeOwnEffect(owner);operations[ownerKey(owner)]=nil end
function M.on_tick(self,owner,dt)local record=operations[ownerKey(owner)];if record then expire(owner,record)end end
function M.on_lua_message(self,owner,kind,content)
 if type(content)~='string'or #content>250 then return end
 if kind==REQUEST then if content:match('^[%w_]+$')and #content<=64 then return reply(owner,content)end;return end
 if kind~=APPLY and kind~=CANCEL then return end
 local operation,activation,deadline,untilMs
 if kind==APPLY then operation,activation,deadline,untilMs=content:match('^([%d_]+)|([%w_%-]+)|(%d+)|(%d+)$')
 else operation,activation=content:match('^([%d_]+)|([%w_%-]+)$')end
 if not operation or not activation or #activation<8 or #activation>80 then return end
 local seconds,sequence=nonce(operation);if not seconds then return end
 local record=recordFor(owner);expire(owner,record)
 if kind==CANCEL then
  advance(record,seconds,sequence)
  if record.applied==operation and record.lease and record.lease.activationId==activation then record.applied=nil;removeOwnEffect(owner)end
  return
 end
 local now=os.time();deadline,untilMs=tonumber(deadline),tonumber(untilMs)
 if seconds<now-15 or seconds>now+2 or not finite(deadline)or deadline<=now or deadline>now+3600 or not finite(untilMs)or untilMs<=0 then return reply(owner,operation,'operation_cancelled')end
 if not advance(record,seconds,sequence)then
  if record.applied==operation then return reply(owner,operation)end
  return reply(owner,operation,'operation_cancelled')
 end
 if record.lease and record.lease.activationId==activation then
  if record.lease.expired or record.lease.activeUntil~=untilMs then return reply(owner,operation,'operation_cancelled')end
  deadline=math.min(deadline,record.lease.deadline)
 elseif record.lease and not record.lease.expired and owner.ModifierIds:Contains(MODIFIER)then return reply(owner,operation,'operation_cancelled')end
 local readable,before=pcall(snapshot,owner);if not readable then return reply(owner,operation,'game_api_unavailable')end
 if before.active and before.present then return reply(owner,operation)end
 record.lease={activationId=activation,deadline=deadline,activeUntil=untilMs,started=now};record.applied=operation
 -- This typed native API is exported in FB2ModifierComponent. Only our fixed
 -- row is added; a server payload never selects a modifier or a multiplier.
 local called=pcall(owner.AddModifier,owner,MODIFIER,true)
 if not called and not owner.ModifierIds:Contains(MODIFIER)then return reply(owner,operation,'game_command_failed')end
 return reply(owner,operation)
end
function M.on_end(self,owner)removeOwnEffect(owner);local ok,key=pcall(ownerKey,owner);if ok then operations[key]=nil end end
return M
