// ASTRA-012: offline current vocabulary qualification. Never import run.mjs.
import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {CASE_STEPS,createCaseDiagnostic} from './case-diagnostics.mjs'

const ids=Object.freeze([
 'public','owner-register','private-attachment','attachment-owner-isolation',
 'owner-persistence','owner-isolation','email-callback','staff-request','admin-review',
 'staff-persistence','operations','owner-status','clinical','clinical-admin',
 'clinical-role-denial','inventory','pharmacy','inventory-edit','accountant-denial',
 'session-transition','network-retry','owner-cancel','finance-unavailable',
 'accessibility-mobile','email-recovery','additional-lifecycle',
 'clinical-uncertain','controlled-late-response'
])
const faultStages={
 'clinical-uncertain':{
  'clinical-uncertain-submit':'write','clinical-uncertain-ack-lost':'network',
  'clinical-uncertain-receipt':'backend-read','clinical-uncertain-fresh-session':'backend-read'
 },
 'controlled-late-response':{
  'late-response-request':'backend-read','late-response-context-change':'auth',
  'late-response-stale-ui-clear':'denial','late-response-denied':'denial'
 }
}
const runner=readFileSync(new URL('./run.mjs',import.meta.url),'utf8')
const callIds=Array.from(runner.matchAll(/await\s+run\(\s*'([^']+)'/g),m=>m[1])
assert.deepEqual(callIds,ids,'exact ordered literal scenario calls in current frozen runner')
assert.deepEqual(Object.keys(CASE_STEPS).sort(),[...ids].sort(),'exact diagnostic IDs, no extra or missing')
assert.equal(new Set(callIds).size,28)
assert.throws(()=>createCaseDiagnostic('unknown'),/Unrecognized/)

for(const id of ids)test('current closed diagnostic: '+id,async()=>{
 const stages=CASE_STEPS[id]
 assert.ok(Object.keys(stages).length>20)
 assert.ok(Object.isFrozen(stages))
 const d=createCaseDiagnostic(id)
 assert.throws(()=>d.mark('https://private.test/raw'),/Unrecognized/)
 assert.throws(()=>d.mark('__proto__'),/Unrecognized/)
 assert.throws(()=>d.setViewport(999,1),/Unrecognized/)
 assert.throws(()=>d.setTheme('private'),/Unrecognized/)
 // Each allowed stage produces only the approved vocabulary, never raw error text.
 for(const [stage,category] of Object.entries(stages)){
  const probe=createCaseDiagnostic(id)
  probe.target(360,740,'dark')
  probe.mark(stage)
  const err=Error('PRIVATE RAW ERROR - must not appear')
  const first=probe.failure(err)
  assert.deepEqual(first,{version:1,step:stage,category,viewport:'360x740',theme:'dark',errorClass:'OTHER'})
  probe.mark(Object.keys(stages)[0])
  assert.strictEqual(probe.failure(Error('Chromium command timed out')),first)
 }
 // Foreign case-specific stages cannot leak into another diagnostic.
 for(const [other,foreign] of Object.entries(faultStages)){
  for(const [stage,category] of Object.entries(foreign)){
   if(other===id){
    assert.equal(stages[stage],category)
    const probe=createCaseDiagnostic(id)
    const err=Error('Chromium command timed out')
    await assert.rejects(probe.step(stage,async()=>{throw err}),e=>e===err)
    assert.equal(probe.failure(Error()).step,stage)
    assert.equal(probe.failure(Error()).errorClass,'CDP_TIMEOUT')
   }else assert.throws(()=>d.mark(stage),/Unrecognized/)
  }
 }
})
