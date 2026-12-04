import test from 'node:test'
import assert from 'node:assert/strict'
import {FAULT_IDS,acceptedConnectedFaultAdapter,verifyClinicalReceipt,verifyStaleBoundary,clinicalUncertainBrowser,controlledLateBrowser} from './fault-acceptance.mjs'

const id=x=>x+'0000-0000-4000-8000-000000000000'.slice(x.length)
const known='123e4567-e89b-42d3-a456-426614174000'
test('both declared controls remain distinct and closed',()=>assert.deepEqual([...FAULT_IDS],['clinical-uncertain','controlled-late-response']))
test('without ASTRA reviewed binding neither browser scenario can start',async()=>{
 const hooks={u:{},adapter:null,signIn:()=>{throw Error('unexpected login')},clinical:()=>{throw Error('unexpected chart')},identity:{oldActor:'a',newActor:'b'},mark:()=>{},nonce:known}
 await assert.rejects(clinicalUncertainBrowser(hooks),e=>e.blocked===true)
 await assert.rejects(controlledLateBrowser(hooks),e=>e.blocked===true)
})
test('synthetic SQLite / response interception cannot qualify as connected',()=>{
 for(const v of [null,{}, {approval:'ASTRA-006-CONNECTED-REVIEWED',evidenceClass:'sqlite-local-fault'}, {approval:'ASTRA-006-CONNECTED-REVIEWED',evidenceClass:'real-isolated-connected-api',runtimeAttested:true,freshSessionCapable:true}])
  assert.throws(()=>acceptedConnectedFaultAdapter(v),e=>e.blocked===true)
})
test('receipt requires exactly one durable write and audit',()=>{
 const x={requestId:known,branchId:known,actorId:known,appointmentId:known,revision:2,writeCount:1,auditCount:1,persisted:true}
 const expected={nonce:known,branchId:known,actorId:known,visitId:known,revision:1}
 assert.equal(verifyClinicalReceipt(x,expected),true)
 for(const key of ['writeCount','auditCount'])assert.throws(()=>verifyClinicalReceipt({...x,[key]:2},expected))
 assert.throws(()=>verifyClinicalReceipt({...x,revision:1},expected))
 assert.throws(()=>verifyClinicalReceipt({...x,requestId:'wrong'},expected))
})
test('stale boundary requires real denial, cleared UI, no privileges and independent audit',()=>{
 const ctx={oldActor:'owner-a',newActor:'owner-b',oldBranch:'naga',newBranch:'cavite'}
 const x={serverHeld:true,wasReleased:true,authorizationDenied:true,oldScopeRowsAfter:0,oldScopeActionsAfter:0,newScopeCorrect:true,privilegedWriteCountAfter:0,independentAuditConfirmed:true}
 assert.equal(verifyStaleBoundary(x,ctx),true)
 for(const key of Object.keys(x))assert.throws(()=>verifyStaleBoundary({...x,[key]:typeof x[key]==='boolean'?false:1},ctx))
 assert.throws(()=>verifyStaleBoundary(x,{...ctx,newActor:ctx.oldActor,newBranch:ctx.oldBranch}))
})
