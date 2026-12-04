import test from 'node:test'
import assert from 'node:assert/strict'
import {assertBrowserAuthCorrelation,validateOriginalBrowserRpc,assertPacketAgainstRunner,loadFaultOperatorPacket,createFaultController,authorizeObservedBrowserNonce} from './fault-controller.mjs'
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

test('ASTRA009 two-stage scope preapproval requires requestId:null',()=>{
 const packet={...signed,contractVersion:'ASTRA-009-v1',identity:{...identity,requestId:null}};
 assert.equal(assertPacketAgainstRunner(packet,context),true);
 for(const v of [undefined,'random',identity.requestId]){
  const bad={...packet,identity:{...packet.identity,requestId:v}};
  assert.throws(()=>assertPacketAgainstRunner(bad,context),e=>e.blocked===true);
 }
});
test('no independently Ed25519-signed nonce binding => BLOCKED without controller action',async()=>{
 let actions=0;
 const controller={contractVersion:'ASTRA-009-v1',
  authorizeObservedBrowserNonce(){actions++;throw Error('unexpected authorizer call')},
  verifyIndependentReadiness(){actions++;throw Error('unexpected readiness call')}};
 await assert.rejects(authorizeObservedBrowserNonce(controller,{p_request_id:B},{
  bindingPath:'/nonexistent/dawney-cloud007-operator-binding',timeoutMs:1
 }),e=>e.blocked===true);
 assert.equal(actions,0);
 for(const bad of [null,{}, {p_request_id:'1'}, {p_request_id:1}]){
  await assert.rejects(authorizeObservedBrowserNonce(controller,bad,{
   bindingPath:'/nonexistent/dawney-cloud007-operator-binding',timeoutMs:1
  }),e=>e.blocked===true);
 }
 assert.equal(actions,0);
});
test('invalid nonce authorizer, source-only readiness, or absent signer never admit',async()=>{
 const original={p_request_id:B};
 for(const target of [null,{}, {contractVersion:'ASTRA-009-v1'},
  {contractVersion:'ASTRA-008-v1',authorizeObservedBrowserNonce(){},verifyIndependentReadiness(){}}]){
  await assert.rejects(authorizeObservedBrowserNonce(target,original,{
   bindingPath:'/nonexistent/dawney-cloud007-operator-binding',timeoutMs:1
  }),e=>e.blocked===true);
 }
});
