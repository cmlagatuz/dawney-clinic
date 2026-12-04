import {isCanonicalAuditReceiptId,requireCanonicalAuditReceiptId} from './receipt-id.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import {assertBrowserAuthCorrelation,validateOriginalBrowserRpc,assertPacketAgainstRunner} from './fault-controller.mjs'
import {FAULT_IDS,acceptedConnectedFaultAdapter,verifyClinicalReceipt,verifyStaleBoundary,faultResultRows,clinicalUncertainBrowser,controlledLateBrowser} from './fault-acceptance.mjs'

const id=x=>x+'0000-0000-4000-8000-000000000000'.slice(x.length)
const known='123e4567-e89b-42d3-a456-426614174000'
test('both declared controls remain distinct and closed',()=>assert.deepEqual([...FAULT_IDS],['clinical-uncertain','controlled-late-response']))
test('without ASTRA reviewed binding neither browser scenario can start',async()=>{
 const hooks={u:{},adapter:null,signIn:()=>{throw Error('unexpected login')},clinical:()=>{throw Error('unexpected chart')},identity:{oldActor:'a',newActor:'b'},mark:()=>{},nonce:known}
 await assert.rejects(clinicalUncertainBrowser(hooks),e=>e.blocked===true)
 await assert.rejects(controlledLateBrowser(hooks),e=>e.blocked===true)
})
test('synthetic SQLite / response interception cannot qualify as connected',()=>{
 for(const v of [null,{}, {approval:'ASTRA-008-SOURCE-REVIEWED-OPERATOR-ONLY',evidenceClass:'sqlite-local-fault'}, {approval:'ASTRA-008-SOURCE-REVIEWED-OPERATOR-ONLY',evidenceClass:'real-isolated-connected-api',runtimeAttested:true,freshSessionCapable:true}])
  assert.throws(()=>acceptedConnectedFaultAdapter(v),e=>e.blocked===true)
})
test('receipt requires exactly one durable write and audit',()=>{
 const x={requestId:known,branchId:known,actorId:known,appointmentId:known,revision:2,writeCount:1,auditCount:1,persisted:true,receiptId:'42'}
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

test('invalid adapter identity and missing mandatory transport methods are BLOCKED',()=>{
 const methods=['armCommittedResponseLoss','verifyCommittedLoss','verifySingleClinicalWrite','armHeldResponse','beginHeldBrowserRead','awaitRealServerHold','transitionRealSession','releaseHeldResponse','verifyServerDenial','verifyCleanedControls']
 const valid=Object.fromEntries(methods.map(name=>[name,()=>{}]))
 const basic={approval:'ASTRA-008-SOURCE-REVIEWED-OPERATOR-ONLY',evidenceClass:'real-isolated-connected-api',runtimeAttested:true,freshSessionCapable:true,...valid}
 for(const key of ['approval','evidenceClass','runtimeAttested','freshSessionCapable']){
  const value={...basic,[key]:key.endsWith('Capable')||key.endsWith('Attested')?false:'wrong'}
  assert.throws(()=>acceptedConnectedFaultAdapter(value),e=>e.blocked===true,key)
 }
 for(const key of methods)assert.throws(()=>acceptedConnectedFaultAdapter({...basic,[key]:null}),e=>e.blocked===true,key)
 // This type-only predicate is NOT evidence that a caller-provided adapter is independently trusted.
})
test('clinical receipt refuses wrong actor, branch, appointment, nonce and revision',()=>{
 const a='123e4567-e89b-42d3-a456-426614174000',b='123e4567-e89b-42d3-a456-426614174001'
 const expected={nonce:a,actorId:a,branchId:a,visitId:a,revision:3}
 const receipt={requestId:a,actorId:a,branchId:a,appointmentId:a,revision:4,writeCount:1,auditCount:1,persisted:true,receiptId:'9223372036854775807'}
 assert.equal(verifyClinicalReceipt(receipt,expected),true)
 for(const [key,value] of [['actorId',b],['branchId',b],['appointmentId',b],['requestId',b],['revision',5],['persisted',false],['writeCount',0],['writeCount',2],['auditCount',0],['auditCount',2]]){
  assert.throws(()=>verifyClinicalReceipt({...receipt,[key]:value},expected),key)
 }
 assert.throws(()=>verifyClinicalReceipt(receipt,{...expected,branchId:'not-a-uuid'}))
 assert.throws(()=>verifyClinicalReceipt({},expected),'missing independent receipt')
})
test('stale account/branch denial must not preserve old rows or any capability',()=>{
 const a={oldActor:'actor-a',newActor:'actor-b',oldBranch:'branch-a',newBranch:'branch-b'}
 const value={serverHeld:true,wasReleased:true,authorizationDenied:true,oldScopeRowsAfter:0,oldScopeActionsAfter:0,newScopeCorrect:true,privilegedWriteCountAfter:0,independentAuditConfirmed:true}
 assert.equal(verifyStaleBoundary(value,a),true)
 for(const [key,bad] of [['oldScopeRowsAfter',1],['oldScopeActionsAfter',1],['privilegedWriteCountAfter',1],['authorizationDenied',false],['serverHeld',false],['independentAuditConfirmed',false]]){
  assert.throws(()=>verifyStaleBoundary({...value,[key]:bad},a),key)
 }
 assert.throws(()=>verifyStaleBoundary({},a),'missing independent denial receipt')
})
test('both mandatory IDs have explicit separate outcomes after BLOCKED or earlier FAIL',()=>{
 const [a,b]=FAULT_IDS
 assert.deepEqual(faultResultRows([{id:a,status:'BLOCKED'}]),[{id:a,status:'BLOCKED'},{id:b,status:'NOT_RUN'}])
 assert.deepEqual(faultResultRows([{id:a,status:'BLOCKED'},{id:b,status:'BLOCKED'}]),[{id:a,status:'BLOCKED'},{id:b,status:'BLOCKED'}])
 assert.deepEqual(faultResultRows([{id:'clinical',status:'FAIL'}]),[{id:a,status:'NOT_RUN'},{id:b,status:'NOT_RUN'}])
 assert.throws(()=>faultResultRows([{id:a,status:'BLOCKED'},{id:a,status:'PASS_BROWSER'}]))
})
test('both browser scenarios refuse missing independent runtime before UI action',async()=>{
 let actions=0
 const u={click:()=>{actions++},b:{value:()=>{actions++}},fillExpr:()=>{actions++}}
 const hooks={u,adapter:null,identity:{oldActor:'actor-a',newActor:'actor-b',oldScopeMarker:'Synthetic test',uiTransition:'branch-switch'},nonce:known,signIn:()=>{actions++},clinical:()=>{actions++},mark:()=>{actions++},freshSessionReadback:()=>{actions++}}
 await assert.rejects(clinicalUncertainBrowser(hooks),e=>e.blocked===true)
 await assert.rejects(controlledLateBrowser(hooks),e=>e.blocked===true)
 assert.equal(actions,0)
})

test('ASTRA008 packet binds exact frozen runtime and original signed UUIDs',()=>{
 const a='123e4567-e89b-42d3-a456-426614174000',b='123e4567-e89b-42d3-a456-426614174001'
 const p={runId:'synthetic-run-42',combinedSha:'a'.repeat(40),branchId:a,
  checkedInPetId:a,checkedInVisitId:a}
 const packet={contractVersion:'ASTRA-008-v1',runId:p.runId,sourceSha:p.combinedSha,
  syntheticOnly:true,identity:{actorId:a,sessionId:a,branchId:a,petId:a,
   appointmentId:a,requestId:b,beforeRevision:1}}
 assert.equal(assertPacketAgainstRunner(packet,p),true)
 for(const mutate of [
  {...packet,runId:'wrong-run'},
  {...packet,sourceSha:'b'.repeat(40)},
  {...packet,identity:{...packet.identity,branchId:b}},
  {...packet,identity:{...packet.identity,requestId:'not-uuid'}},
  {...packet,identity:{...packet.identity,beforeRevision:-1}}
 ])assert.throws(()=>assertPacketAgainstRunner(mutate,p),e=>e.blocked===true)
})
test('actual browser request body and JWT correlation cannot drift from operator ticket',()=>{
 const a='123e4567-e89b-42d3-a456-426614174000',b='123e4567-e89b-42d3-a456-426614174001'
 const identity={actorId:a,sessionId:a,branchId:a,petId:a,appointmentId:a,
  requestId:b,beforeRevision:1}
 assert.equal(validateOriginalBrowserRpc({p_branch:a,p_pet:a,p_appointment:a,
  p_request_id:b,p_expected_revision:1},identity,'save'),true)
 for(const k of ['p_branch','p_pet','p_appointment','p_request_id','p_expected_revision']){
  const good={p_branch:a,p_pet:a,p_appointment:a,p_request_id:b,p_expected_revision:1}
  assert.throws(()=>validateOriginalBrowserRpc({...good,[k]:'wrong'},identity,'save'),e=>e.blocked===true)
 }
 assert.equal(validateOriginalBrowserRpc({p_branch:a,p_pet:a,p_section:'drafts'},identity,'read'),true)
 assert.throws(()=>validateOriginalBrowserRpc({p_branch:a,p_pet:a,p_section:'invoices'},identity,'read'))
 assert.doesNotThrow(()=>assertBrowserAuthCorrelation({actorId:a,sessionId:a},identity))
 assert.throws(()=>assertBrowserAuthCorrelation({actorId:b,sessionId:a},identity),e=>e.blocked===true)
 assert.throws(()=>assertBrowserAuthCorrelation({actorId:a,sessionId:b},identity),e=>e.blocked===true)
})
test('ASTRA008 shipped source-only readiness is not accepted as connected',()=>{
 const callbacks=Object.fromEntries([
  'armCommittedResponseLoss','verifyCommittedLoss','verifySingleClinicalWrite','armHeldResponse',
  'beginHeldBrowserRead','awaitRealServerHold','transitionRealSession','releaseHeldResponse',
  'verifyServerDenial','verifyCleanedControls'].map(x=>[x,async()=>{}]))
 assert.throws(()=>acceptedConnectedFaultAdapter({
  approval:'ASTRA-008-SOURCE-REVIEWED-OPERATOR-ONLY',
  evidenceClass:'real-isolated-connected-api',
  runtimeAttested:false,freshSessionCapable:false,...callbacks
 }),e=>e.blocked===true)
})

test('PostgreSQL bigint audit receipt canonical decimal text accepts positive signed-64 range',()=>{
 for(const good of ['1','7','42','9007199254740993','9223372036854775807']){
  assert.equal(isCanonicalAuditReceiptId(good),true,good);
  assert.equal(requireCanonicalAuditReceiptId(good),good);
 }
 for(const bad of [null,undefined,0,1,42n,'','0','-1','+1','01','1.0',' 1','1 ','1e3','NaN','00042',
   '9223372036854775808','18446744073709551615','99999999999999999999',
   '123e4567-e89b-42d3-a456-426614174000']){
  assert.equal(isCanonicalAuditReceiptId(bad),false,String(bad));
  assert.throws(()=>requireCanonicalAuditReceiptId(bad),e=>e.blocked===true,String(bad));
 }
});
test('clinical receipt rejects malformed bigint and preserves UUID identity requirements',()=>{
 const id='123e4567-e89b-42d3-a456-426614174000';
 const receipt={receiptId:'17',requestId:id,branchId:id,actorId:id,appointmentId:id,revision:2,writeCount:1,auditCount:1,persisted:true};
 const expected={nonce:id,branchId:id,actorId:id,visitId:id,revision:1};
 assert.equal(verifyClinicalReceipt(receipt,expected),true);
 for(const bad of ['123e4567-e89b-42d3-a456-426614174000','0','-10','01','9223372036854775808',17]){
  assert.throws(()=>verifyClinicalReceipt({...receipt,receiptId:bad},expected),String(bad));
 }
 for(const key of ['requestId','branchId','actorId','appointmentId']){
  assert.throws(()=>verifyClinicalReceipt({...receipt,[key]:'17'},expected),key);
 }
});

test('offline clinical callback retains verified original nonce for teardown even when arm fails',async()=>{
 const actor=known,nonce='123e4567-e89b-42d3-a456-426614174001';
 const runId='synthetic-run-42';
 const identity={actorId:actor,sessionId:actor,branchId:actor,petId:actor,
  appointmentId:actor,beforeRevision:1,requestId:null,runId,draft:'Synthetic chart'};
 const original={p_branch:actor,p_pet:actor,p_appointment:actor,
  p_expected_revision:1,p_request_id:nonce};
 const steps=[],methods=['verifyCommittedLoss','verifySingleClinicalWrite','armHeldResponse',
  'beginHeldBrowserRead','awaitRealServerHold','transitionRealSession',
  'releaseHeldResponse','verifyServerDenial','verifyCleanedControls'];
 const adapter={approval:'ASTRA-009-SCOPE-PREAPPROVED',
  evidenceClass:'real-isolated-connected-api',
  runtimeAttested:true,freshSessionCapable:true,
  async armCommittedResponseLoss(){steps.push('arm');throw Error('synthetic arm failure')}};
 for(const name of methods)adapter[name]=async()=>{throw Error('not reached')};
 const ui={b:{async interceptOnce(path,observe,click){
  assert.equal(path,'save_staff_clinical_encounter_draft');
  await click();await observe(original);
 }},async fillExpr(){steps.push('fill')},async click(){steps.push('save click')}};
 let bound=null;
 await assert.rejects(clinicalUncertainBrowser({
  u:ui,adapter,identity,signIn:async()=>{},clinical:async()=>{},
  verifyBrowserActor:async()=>{},mark:()=>{},
  freshSessionReadback:async()=>{throw Error('not reached')},
  authorizeNonce:async(_adapter,payload)=>{
   assert.equal(payload,original);steps.push('signed binding');
   return {runId,approvalId:'123e4567-e89b-42d3-a456-426614174002',
    requestId:nonce,payloadSha256:'a'.repeat(64)}
  },
  onAuthorizedCleanup:scope=>{bound=scope;steps.push('cleanup custody')}
 }),/synthetic arm failure/);
 assert.equal(identity.requestId,null);
 assert.equal(bound.requestId,nonce);
 assert.equal(bound.runId,runId);
 assert.deepEqual(steps,['fill','save click','signed binding','cleanup custody','arm']);
});
test('offline clinical wrong signed nonce refuses arm and cleanup custody',async()=>{
 const actor=known,nonce='123e4567-e89b-42d3-a456-426614174001';
 const identity={actorId:actor,sessionId:actor,branchId:actor,petId:actor,
  appointmentId:actor,beforeRevision:1,requestId:null,runId:'synthetic-run-42',
  draft:'Synthetic chart'};
 const original={p_branch:actor,p_pet:actor,p_appointment:actor,
  p_expected_revision:1,p_request_id:nonce};
 let didArm=false,didCleanup=false;
 const methods=['armCommittedResponseLoss','verifyCommittedLoss','verifySingleClinicalWrite',
  'armHeldResponse','beginHeldBrowserRead','awaitRealServerHold','transitionRealSession',
  'releaseHeldResponse','verifyServerDenial','verifyCleanedControls'];
 const adapter={approval:'ASTRA-009-SCOPE-PREAPPROVED',evidenceClass:'real-isolated-connected-api',
  runtimeAttested:true,freshSessionCapable:true};
 for(const name of methods)adapter[name]=async()=>{didArm=true;throw Error('unreachable')};
 await assert.rejects(clinicalUncertainBrowser({
  u:{b:{async interceptOnce(_name,observe,click){await click();await observe(original)}},
   async click(){},async fillExpr(){}},
  adapter,identity,signIn:async()=>{},clinical:async()=>{},mark:()=>{},
  verifyBrowserActor:async()=>{},freshSessionReadback:async()=>{},
  authorizeNonce:async()=>({runId:identity.runId,requestId:actor,
   approvalId:'123e4567-e89b-42d3-a456-426614174002',payloadSha256:'a'.repeat(64)}),
  onAuthorizedCleanup:()=>{didCleanup=true}
 }),e=>e.blocked===true);
 assert.equal(didArm,false);assert.equal(didCleanup,false);
 assert.equal(identity.requestId,null);
});
