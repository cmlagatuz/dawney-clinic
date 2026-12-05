import {bindClinicalCleanupRequest} from './fault-controller.mjs'
import {requireCanonicalAuditReceiptId} from './receipt-id.mjs'
// CLOUD-004 bounded browser acceptance pending ASTRA-006 exact connected handoff.
// No HTTP injection, local fake API, session mutation, or simulated response.
// This module deliberately BLOCKS until a reviewed runtime adapter is supplied.
import assert from 'node:assert/strict'

export const FAULT_IDS=Object.freeze(['clinical-uncertain','controlled-late-response'])
const blocked=reason=>Object.assign(new Error('BLOCKED: '+reason),{blocked:true})
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i

/**
 * This is a BOUNDED INTEGRATION REQUEST, not ASTRA's approved fault-control API.
 * Implement this binding only after the exact ASTRA-006 handoff is published and
 * independently reviewed. Do not supply an adapter from an intercepted fetch,
 * a fabricated promise, a developer console, or the independent SQLite sample.
 *
 * Required: isolated actual Auth/PostgREST/browser runtime, immutable reviewed
 * packet, run-scoped fault arm / observe / release with no service keys in DOM,
 * independent DB and Auth readback, one-shot cleanup, no production routes.
 */
export function acceptedConnectedFaultAdapter(value){
 if(!value || !['ASTRA-008-SOURCE-REVIEWED-OPERATOR-ONLY','ASTRA-009-SCOPE-PREAPPROVED'].includes(value.approval) ||
    value.evidenceClass!=='real-isolated-connected-api' ||
    !value.runtimeAttested || !value.freshSessionCapable)
   throw blocked('ASTRA-006 reviewed REAL connected fault/runtime contract absent')
 for(const method of [
  'armCommittedResponseLoss','verifyCommittedLoss','verifySingleClinicalWrite',
  'armHeldResponse','beginHeldBrowserRead','awaitRealServerHold','transitionRealSession',
  'releaseHeldResponse','verifyServerDenial','verifyCleanedControls'
 ])if(typeof value[method]!=='function')throw blocked('required fault method absent: '+method)
 return value
}
export function verifyClinicalReceipt(receipt,{nonce,branchId,actorId,visitId,revision}){
 assert.ok(uuid.test(nonce)&&uuid.test(branchId)&&uuid.test(actorId)&&uuid.test(visitId))
 assert.equal(receipt?.requestId,nonce)
 assert.equal(receipt?.branchId,branchId)
 assert.equal(receipt?.actorId,actorId)
 assert.equal(receipt?.appointmentId,visitId)
 assert.equal(receipt?.revision,revision+1)
 assert.equal(receipt?.writeCount,1)
 assert.equal(receipt?.auditCount,1)
 assert.equal(receipt?.persisted,true)
 requireCanonicalAuditReceiptId(receipt?.receiptId)
 return true
}
export function verifyStaleBoundary(receipt,{oldActor,oldBranch,newActor,newBranch}){
 assert.ok(oldActor!==newActor || oldBranch!==newBranch)
 assert.equal(receipt?.serverHeld,true)
 assert.equal(receipt?.wasReleased,true)
 assert.equal(receipt?.authorizationDenied,true)
 assert.equal(receipt?.oldScopeRowsAfter,0)
 assert.equal(receipt?.oldScopeActionsAfter,0)
 assert.equal(receipt?.newScopeCorrect,true)
 assert.equal(receipt?.privilegedWriteCountAfter,0)
 assert.equal(receipt?.independentAuditConfirmed,true)
 return true
}
/**
 * Actual Chromium UI journey. ASTRA008 signed operator binding is loaded only
 * after independent runtime approval; an offline controller is NOT admission.
 */
export async function clinicalUncertainBrowser({u,adapter,signIn,clinical,identity,mark,freshSessionReadback,verifyBrowserActor,authorizeNonce,onAuthorizedCleanup}){
 if(typeof authorizeNonce!=='function'||typeof onAuthorizedCleanup!=='function')
  throw blocked('independent signed-nonce binding or cleanup custody absent')
 let fault=null
 if(!identity||typeof freshSessionReadback!=='function'||typeof verifyBrowserActor!=='function'||
    typeof u?.b?.interceptOnce!=='function')throw blocked('no authenticated Chromium fault transport')
 await signIn(u,'veterinarian')
 await verifyBrowserActor(u,identity)
 await clinical(u,'veterinarian')
 const scoped={...identity};let control=null
  mark('clinical-uncertain-submit')
  await u.fillExpr('document.querySelector(".clinical-encounter-editor textarea")',identity.draft)
  await u.b.interceptOnce('save_staff_clinical_encounter_draft',
   async payload=>{
    // Observed ORIGINAL browser-generated nonce. Pause before dispatch, arm once,
    // then continue unchanged. Never replace crypto.randomUUID or fake a response.
    const nonce=payload?.p_request_id
    if(!uuid.test(nonce)||scoped.requestId!==null)throw blocked('unsigned original browser nonce or replay')
    if(payload.p_branch!==scoped.branchId||payload.p_pet!==scoped.petId||
       payload.p_appointment!==scoped.appointmentId||
       payload.p_expected_revision!==scoped.beforeRevision)throw blocked('clinical request scope mismatch')
    // Independent signer attests the exact original POST, then ASTRA verifies
    // run, SHA, actor/session/pet/branch/visit, nonce, TLS and fresh session.
    const signed=await authorizeNonce(adapter,payload)
    if(signed?.requestId!==nonce)throw blocked('signed nonce not identical to original browser request')
    const authorizedCleanup=bindClinicalCleanupRequest(identity,signed,nonce)
    scoped.requestId=authorizedCleanup.requestId
    // Preserve exact independently authorized nonce for Node-only teardown,
    // even if a later browser/receipt assertion blocks the scenario.
    onAuthorizedCleanup(authorizedCleanup)
    fault=acceptedConnectedFaultAdapter(adapter)
    control=await fault.armCommittedResponseLoss(scoped,nonce)
   },
   ()=>u.click('Save encounter DRAFT','.clinical-encounter-editor'))
  await u.has('Save was not verified. Check the original request receipt; do not resubmit.','.clinical-encounter-editor')
  await u.has('Save locked — check receipt','.clinical-encounter-editor')
  mark('clinical-uncertain-ack-lost')
  if(!control||!fault)throw blocked('real controller was not armed')
  await fault.verifyCommittedLoss(scoped,scoped.requestId)
  await u.click('Check original request receipt','.clinical-encounter-editor')
  await u.has('Exact original request committed.','.clinical-encounter-editor')
  const receipt=await fault.verifySingleClinicalWrite(scoped,scoped.requestId)
  verifyClinicalReceipt(receipt,{nonce:scoped.requestId,branchId:scoped.branchId,
   actorId:scoped.actorId,visitId:scoped.appointmentId,revision:scoped.beforeRevision})
  if(receipt.runId!==scoped.runId||receipt.petId!==scoped.petId||requireCanonicalAuditReceiptId(receipt.receiptId)!==receipt.receiptId)
   throw blocked('receipt custody or pet identity unverified')
  mark('clinical-uncertain-receipt')
  const fresh=await freshSessionReadback({identity:scoped,nonce:scoped.requestId})
  assert.equal(fresh?.draftVisible,true)
  assert.equal(fresh?.originalReceiptFound,true)
  assert.equal(fresh?.revision,scoped.beforeRevision+1)
  assert.equal(fresh?.newSaveRequests,0)
  mark('clinical-uncertain-fresh-session')
  return receipt
}
export async function controlledLateBrowser({u,adapter,signIn,clinical,identity,mark,verifyBrowserActor}){
 const fault=acceptedConnectedFaultAdapter(adapter)
 if(!identity||typeof identity.oldScopeMarker!=='string'||
   !identity.oldScopeMarker.startsWith('Synthetic ')||
   !['branch-switch','account-switch'].includes(identity.uiTransition)||
   typeof verifyBrowserActor!=='function'||typeof u?.b?.interceptOnce!=='function')
  throw blocked('no verified native context transition')
 await signIn(u,'veterinarian')
 await verifyBrowserActor(u,identity)
 await clinical(u,'veterinarian')
 await u.has(identity.oldScopeMarker,'.clinical-chart')
 const held=await fault.armHeldResponse(identity)
  // Actual reload triggers the existing React reader; CDP observes and resumes
  // ONLY the original request, then the real isolated gateway holds its bytes.
  identity.nativeRead=()=>u.b.interceptOnce('read_staff_patient_chart',async payload=>{
   if(payload.p_branch!==identity.branchId||payload.p_pet!==identity.petId||
      !['drafts','appointments'].includes(payload.p_section))
    throw blocked('held browser read scope mismatch')
  },()=>u.click('Reload authoritative history','.clinical-encounter-editor'))
  await fault.beginHeldBrowserRead(u,held,identity)
  mark('late-response-request')
  await fault.awaitRealServerHold(held)
  await fault.transitionRealSession(held,identity)
  if(identity.uiTransition==='branch-switch'){
   if(!uuid.test(identity.newBranchId)||identity.newBranchId===identity.branchId)throw blocked('verified alternate branch absent')
   await u.select('#clinical-branch',identity.newBranchId)
  }else{
   if(typeof identity.nativeSwitchAccount!=='function')throw blocked('native actor swap missing')
   await identity.nativeSwitchAccount(u,signIn)
  }
  mark('late-response-context-change')
  const noOld=()=>u.b.value('!document.body.innerText.includes('+JSON.stringify(identity.oldScopeMarker)+')')
  const noWrite=()=>u.b.value('!Array.from(document.querySelectorAll(".clinical-encounter-editor button")).some(e=>!e.disabled&&e.textContent.includes("Save encounter DRAFT"))')
  assert.equal(await noOld(),true);assert.equal(await noWrite(),true)
  mark('late-response-stale-ui-clear')
  await fault.releaseHeldResponse(held)
  const receipt=await fault.verifyServerDenial(held,identity)
  verifyStaleBoundary(receipt,identity)
  assert.equal(await noOld(),true);assert.equal(await noWrite(),true)
  mark('late-response-denied')
  return receipt
}

/** Preserve both mandatory terminal rows, including after an earlier blocking
 * case or a fatal predecessor. This never upgrades NOT_RUN/BLOCKED to PASS. */
export function faultResultRows(rows){
 const seen=new Set()
 for(const row of rows){
  assert.ok(row&&typeof row.id==='string'&&!seen.has(row.id),'duplicate or invalid scenario result')
  seen.add(row.id)
 }
 return FAULT_IDS.map(id=>rows.find(row=>row.id===id)??{id,status:'NOT_RUN'})
}
