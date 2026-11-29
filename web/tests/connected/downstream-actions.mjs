// Harness-only UI contract. No RPC invocation, clock modification, policy
// mutation, retry or authorization. The host collector remains authoritative.
import assert from 'node:assert/strict'
import {ACTION_COPY,STATUS_AFTER} from '../../src/appointments/lifecycle.mjs'
const q=JSON.stringify
const severe=new Set(['decline','no_show','cancel','complete'])
const transition='/rest/v1/rpc/transition_staff_appointment'
const scope='.appointment-lifecycle'
export const FUTURE_MARGIN_MS=2*60*60*1000
export const RECHECK_MARGIN_MS=60*60*1000
export function clinicDay(ms){
 assert.ok(Number.isFinite(ms),'invalid clock')
 const parts=Object.fromEntries(new Intl.DateTimeFormat('en-US',{timeZone:'Asia/Manila',year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(ms).map(p=>[p.type,p.value]))
 return parts.year+'-'+parts.month+'-'+parts.day
}
export function eligibleDates(options,now){
 const today=clinicDay(now)
 const days=[...new Set(options.filter(o=>!o.disabled&&/^\d{4}-\d{2}-\d{2}$/.test(o.value)&&o.value>=today).map(o=>o.value))].sort()
 return [...days.filter(d=>d>today),...days.filter(d=>d===today)]
}
export function futureSlot(options,day,now,margin=FUTURE_MARGIN_MS){
 assert.ok(Number.isFinite(now)&&[FUTURE_MARGIN_MS,RECHECK_MARGIN_MS].includes(margin),'invalid slot selection boundary')
 const eligible=options.filter(o=>{
  const ms=Date.parse(o.value)
  return !o.disabled&&/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.000)?Z$/.test(o.value)&&Number.isFinite(ms)&&
   ms>=now+margin&&clinicDay(ms)===day&&ms%300000===0
 }).sort((a,b)=>Date.parse(a.value)-Date.parse(b.value))
 return eligible[0]?.value??null
}
export async function selectFutureBooking(u,form,{dateReady=()=>{},slotReady=()=>{}}={}){
 const field=u.field('Date',form)
 dateReady()
 await u.wait('!!('+field+')&&('+field+').options.length>1&&!('+field+').disabled')
 const options=await u.b.value('Array.from(('+field+').options,e=>({value:e.value,disabled:e.disabled}))')
 const dates=eligibleDates(options,await u.b.value('Date.now()'))
 assert.ok(dates.length,'no enabled clinic date')
 const radios=form+' input[name=slot]'
 for(const day of dates){
  dateReady()
  await u.fill('Date',day,form)
  assert.equal(await u.b.value('('+field+').value'),day)
  slotReady()
  await u.wait('!!document.querySelector('+q(radios+':not(:disabled)')+')')
  const slots=await u.b.value('Array.from(document.querySelectorAll('+q(radios)+'),e=>({value:e.value,disabled:e.disabled}))')
  const start=futureSlot(slots,day,await u.b.value('Date.now()'))
  if(!start)continue
  const selector=radios+'[value="'+start+'"]:not(:disabled)'
  await u.clickSel(selector)
  assert.equal(await u.b.value('document.querySelector('+q(radios+':checked')+')?.value'),start)
  assert.equal(await u.b.value('('+field+').value'),day)
  await assertFutureBooking(u,day,start)
  return {day,start}
 }
 throw Error('No enabled sufficiently future appointment slot')
}
export async function assertFutureBooking(u,day,start){
 const now=await u.b.value('Date.now()')
 // The initial two-hour margin intentionally reserves time for the journey.
 // Requiring two hours again after a click would reject a valid boundary slot.
 assert.equal(futureSlot([{value:start,disabled:false}],day,now,RECHECK_MARGIN_MS),start,'selected appointment must retain one-hour future margin')
}
// Resource timing is a browser-side completed-request count, not server
// mutation proof. The separate runtime collector must still verify the exact
// audited action, nonce, actor, branch and revision and no duplicate mutation.
export async function performLifecycleAction(u,action,before,after,{receiptReady=()=>{}}={}){
 assert.ok(Object.hasOwn(ACTION_COPY,action),'unrecognized lifecycle action')
 const label=ACTION_COPY[action]
 const badge='document.querySelector(".lifecycle-status .badge")?.textContent'
 const revision='document.querySelector(".lifecycle-status strong")?.textContent'
 await u.wait(badge+'==='+q(before)+'&&/^\\d+$/.test('+revision+'??"")')
 const previous=Number(await u.b.value(revision))
 assert.ok(Number.isSafeInteger(previous)&&previous>0&&previous<2147483647)
 const calls=await u.requests(transition)
 assert.ok(Number.isSafeInteger(calls)&&calls>=0)
 await u.click(label,scope)
 if(severe.has(action)){
  const apply=u.one(scope+' button','Apply '+label)
  await u.wait('!!('+apply+')&&!('+apply+').disabled&&!!document.querySelector(\'[aria-label="Confirm appointment action"]\')')
  assert.equal(await u.requests(transition),calls,'severe action must not dispatch before explicit Apply')
  assert.equal(await u.b.value(badge),before)
  assert.equal(Number(await u.b.value(revision)),previous)
  await u.click('Apply '+label,scope)
 }
 receiptReady()
 // A real verified acknowledgement plus separate detail readback must agree.
 // The existing queue/fresh-session assertions follow in the runner.
 const receipt='Server confirmed '+STATUS_AFTER[action].replaceAll('_',' ')+' at revision '+(previous+1)+'.'
 await u.has(receipt,scope)
 await u.wait(badge+'==='+q(after)+'&&'+revision+'==='+q(String(previous+1)))
 assert.equal(await u.requests(transition),calls+1,'exactly one completed intended transition request')
 assert.equal(await u.b.value('!!document.querySelector(\'[aria-label="Confirm appointment action"]\')'),false)
 return {revision:previous+1}
}
export const COMMUNICATIONS_LABELS=Object.freeze(['Open inbox · unavailable','Send message · unavailable','Schedule reminder · unavailable'])
export function disabledCommunications(rows){
 return Array.isArray(rows)&&COMMUNICATIONS_LABELS.every(label=>{
  const matches=rows.filter(r=>r.label===label)
  return matches.length===1&&matches[0].visible===true&&matches[0].disabled===true
 })&&rows.filter(r=>/Send message|Schedule reminder|Open inbox/.test(r.label)).every(r=>r.disabled===true)
}
export async function assertCommunicationsDisabled(u){
 const selector='.clinic-communications-blocked button'
 await u.wait('document.querySelectorAll('+q(selector)+').length>0')
 const rows=await u.b.value('Array.from(document.querySelectorAll('+q(selector)+'),e=>({label:e.textContent.trim(),visible:e.getClientRects().length>0,disabled:e.disabled}))')
 assert.equal(disabledCommunications(rows),true,'expected unavailable communications controls must exist and be disabled')
 // Preserve the prior whole-page denial assertion, in addition to exact presence.
 assert.equal(await u.b.value('Array.from(document.querySelectorAll("button")).filter(e=>/Send message|Schedule reminder/.test(e.textContent)).every(e=>e.disabled)'),true)
}
