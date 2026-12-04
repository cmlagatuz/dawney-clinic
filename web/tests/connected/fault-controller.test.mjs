import test from 'node:test'
import assert from 'node:assert/strict'
import {assertBrowserAuthCorrelation,validateOriginalBrowserRpc,assertPacketAgainstRunner,loadFaultOperatorPacket,createFaultController} from './fault-controller.mjs'
const A='123e4567-e89b-42d3-a456-426614174000', B='123e4567-e89b-42d3-a456-426614174001'
const context={runId:'synthetic-test-run',combinedSha:'a'.repeat(40),branchId:A,checkedInPetId:A,checkedInVisitId:A}
const identity={actorId:A,sessionId:A,branchId:A,petId:A,appointmentId:A,requestId:B,beforeRevision:1}
const signed={contractVersion:'ASTRA-008-v1',runId:context.runId,sourceSha:context.combinedSha,syntheticOnly:true,identity}
test('exact packet identity and runtime SHA are required',()=>{
 assert.equal(assertPacketAgainstRunner(signed,context),true)
 for(const value of [{...signed,runId:'wrong'},{...signed,sourceSha:'b'.repeat(40)},{...signed,identity:{...identity,branchId:B}},{...signed,identity:{...identity,beforeRevision:-1}}])assert.throws(()=>assertPacketAgainstRunner(value,context),x=>x.blocked===true)
})
test('clinical payload exact nonce revision and branch are enforced',()=>{
 const payload={p_branch:A,p_pet:A,p_appointment:A,p_request_id:B,p_expected_revision:1}
 assert.equal(validateOriginalBrowserRpc(payload,identity,'save'),true)
 for(const k of Object.keys(payload))assert.throws(()=>validateOriginalBrowserRpc({...payload,[k]:'wrong'},identity,'save'),x=>x.blocked===true)
})
test('held clinical read scope and session correlation are enforced',()=>{
 assert.equal(validateOriginalBrowserRpc({p_branch:A,p_pet:A,p_section:'drafts'},identity,'read'),true)
 assert.throws(()=>validateOriginalBrowserRpc({p_branch:A,p_pet:A,p_section:'invoices'},identity,'read'))
 assert.doesNotThrow(()=>assertBrowserAuthCorrelation({actorId:A,sessionId:A},identity))
 assert.throws(()=>assertBrowserAuthCorrelation({actorId:B,sessionId:A},identity))
 assert.throws(()=>assertBrowserAuthCorrelation({actorId:A,sessionId:B},identity))
})
test('missing operator packet/ASTRA controller is BLOCKED before invocation',async()=>{
 await assert.rejects(loadFaultOperatorPacket(context,'clinical'),x=>x.blocked===true)
 await assert.rejects(loadFaultOperatorPacket(context,'late'),x=>x.blocked===true)
 assert.throws(()=>createFaultController(null),x=>x.blocked===true)
})
