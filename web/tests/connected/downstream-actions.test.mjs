import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {eligibleDates,futureSlot,clinicDay,FUTURE_MARGIN_MS,RECHECK_MARGIN_MS,assertFutureBooking,performLifecycleAction,disabledCommunications,COMMUNICATIONS_LABELS,assertCommunicationsDisabled,selectFutureBooking} from './downstream-actions.mjs'
import {ACTION_COPY,STATUS_AFTER} from '../../src/appointments/lifecycle.mjs'
const options=(...v)=>v.map(value=>({value,disabled:false}))
const now=Date.parse('2026-11-29T15:55:01Z') // Manila 23:55; tomorrow midnight is too close.
test('prefer later enabled clinic date, not first date; disabled/invalid/past ignored',()=>{
 assert.equal(clinicDay(now),'2026-11-29')
 assert.deepEqual(eligibleDates([...options('','2026-11-28','2026-11-29','2026-12-02','2026-11-30'),{value:'2026-12-01',disabled:true}],now),['2026-11-30','2026-12-02','2026-11-29'])
})
test('actual enabled UTC grid and date, inclusive margin, reject stale/disabled/off-grid',()=>{
 const start='2026-11-29T18:00:00Z'
 assert.equal(futureSlot([...options('2026-11-29T16:00:00Z','2026-11-29T17:55:00Z','2026-11-29T17:56:00Z',start),{value:'2026-11-29T18:05:00Z',disabled:true}],'2026-11-30',now),start)
 assert.equal(futureSlot(options(start),'2026-11-30',Date.parse(start)-FUTURE_MARGIN_MS),start)
 assert.equal(futureSlot(options(start),'2026-11-30',Date.parse(start)-FUTURE_MARGIN_MS+1),null)
 assert.equal(futureSlot(options(start),'2026-11-29',now),null)
 assert.equal(futureSlot(options('2026-11-29T18:00:00+00:00'),'2026-11-30',now),null)
})
test('recheck preserves a two-hour boundary selection across elapsed journey time',async()=>{
 const start='2026-11-29T18:00:00Z',instant=Date.parse(start),day='2026-11-30'
 const clock=ms=>({b:{value:async expr=>{assert.equal(expr,'Date.now()');return ms}}})
 assert.equal(futureSlot(options(start),day,instant-FUTURE_MARGIN_MS),start)
 await assertFutureBooking(clock(instant-FUTURE_MARGIN_MS+1),day,start)
 await assertFutureBooking(clock(instant-FUTURE_MARGIN_MS+15*60000),day,start)
 await assertFutureBooking(clock(instant-RECHECK_MARGIN_MS),day,start)
 await assert.rejects(()=>assertFutureBooking(clock(instant-RECHECK_MARGIN_MS+1),day,start),/one-hour/)
 await assert.rejects(()=>assertFutureBooking(clock(instant+1),day,start),/one-hour/)
 assert.throws(()=>futureSlot(options(start),day,now,0),/boundary/)
})
test('six actions match actual panel severity and do not mutate before explicit apply',async()=>{
 for(const action of Object.keys(ACTION_COPY)){
  const severe=['decline','no_show','cancel','complete'].includes(action)
  const label=ACTION_COPY[action],before='Before',after='After'
  let clicks=[],calls=0,apply=false
  const u={wait:async()=>{},has:async text=>assert.equal(text,'Server confirmed '+STATUS_AFTER[action].replaceAll('_',' ')+' at revision 8.'),
   b:{value:async exp=>exp.includes('strong')?String(calls?8:7):exp.includes('.badge')?before:apply},
   requests:async()=>calls,one:()=> 'fixtureApply',
   click:async text=>{clicks.push(text);if(severe&&text===label){apply=true;return}calls++;apply=false}}
  assert.equal((await performLifecycleAction(u,action,before,after)).revision,8)
  assert.deepEqual(clicks,severe?[label,'Apply '+label]:[label])
  assert.equal(calls,1)
 }
})
test('unexpected action, premature mutation and duplicate mutation fail closed',async()=>{
 for(const [action,delta] of [['decline',1],['confirm',2]]){
  let calls=0
  const u={wait:async()=>{},has:async()=>{},b:{value:async()=> '1'},requests:async()=>calls,one:()=> 'apply',click:async()=>{calls+=delta}}
  await assert.rejects(()=>performLifecycleAction(u,action,'Before','After'),/transition|severe/)
 }
 await assert.rejects(()=>performLifecycleAction({},'invented','Before','After'),/unrecognized/)
})
test('communications cannot pass empty, absent, hidden, duplicate or enabled controls',async()=>{
 const good=COMMUNICATIONS_LABELS.map(label=>({label,visible:true,disabled:true}))
 assert.equal(disabledCommunications(good),true)
 for(const bad of [[],good.slice(1),[...good,good[0]],good.map((r,i)=>i? r:{...r,visible:false}),good.map((r,i)=>i?r:{...r,disabled:false})])assert.equal(disabledCommunications(bad),false)
 await assert.rejects(()=>assertCommunicationsDisabled({wait:async()=>{},b:{value:async()=>[]}}),/expected unavailable/)
})
test('runner invokes shared corrected sequence without changing case order or staff checkpoint anchors',()=>{
 const s=readFileSync(new URL('./run.mjs',import.meta.url),'utf8')
 assert.ok(s.includes("performLifecycleAction(u,'confirm','Requested','Confirmed'"))
 assert.ok(s.includes('performLifecycleAction(u,action,before,after'))
 assert.ok(!s.includes("u.click('Apply Confirm request'"))
 assert.ok(s.includes("await u.go('/app/staff-management');await u.has('Administrator approval required')"))
 const ids=JSON.parse(s.match(/const cases=(\[[^\n]+\])/)[1].replaceAll("'",'"'))
 assert.equal(ids.length,28);assert.equal(new Set(ids).size,28)
 assert.ok(s.includes("assert.equal(Date.parse(await u.b.value(row+'.querySelector(\"time\").dateTime')),Date.parse(bookingStart))"))
})
