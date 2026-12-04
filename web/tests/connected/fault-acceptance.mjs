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
 if(!value || value.approval!=='ASTRA-006-CONNECTED-REVIEWED' ||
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
 * Actual Chromium UI journey. Binding deliberately not constructed here:
 * ASTRA must disclose exact client/server handoff without loosening guards.
 * A disconnected local SQLite test cannot call this an acceptance PASS.
 */
export async function clinicalUncertainBrowser({u,adapter,signIn,clinical,identity,mark,nonce,freshSessionReadback}){
 const fault=acceptedConnectedFaultAdapter(adapter)
 if(!identity || !uuid.test(nonce) || typeof freshSessionReadback!=='function')throw blocked('verified clinical fixture/nonce and fresh-browser readback absent')
 await fault.armCommittedResponseLoss(identity,nonce)
 try{
  await signIn(u,'veterinarian')
  await clinical(u,'veterinarian')
  mark('clinical-uncertain-submit')
  await u.fillExpr('document.querySelector(".clinical-encounter-editor textarea")',identity.draft)
  await u.click('Save encounter DRAFT','.clinical-encounter-editor')
  await u.has('Save was not verified. Check the original request receipt; do not resubmit.','.clinical-encounter-editor')
  await u.has('Save locked — check receipt','.clinical-encounter-editor')
  mark('clinical-uncertain-ack-lost')
  await fault.verifyCommittedLoss(identity,nonce)
  await u.click('Check original request receipt','.clinical-encounter-editor')
  await u.has('Exact original request committed.','.clinical-encounter-editor')
  // No second Save. Server receipt and independent audit must both attest one write.
  const receipt=await fault.verifySingleClinicalWrite(identity,nonce)
  verifyClinicalReceipt(receipt,{nonce,branchId:identity.branchId,actorId:identity.actorId,visitId:identity.visitId,revision:identity.beforeRevision})
  mark('clinical-uncertain-receipt')
  // A completely new Chromium profile must recover persisted draft and own receipt.
  // An in-place React rerender is insufficient evidence of fresh-session persistence.
  const fresh=await freshSessionReadback({identity,nonce})
  assert.equal(fresh?.draftVisible,true)
  assert.equal(fresh?.originalReceiptFound,true)
  assert.equal(fresh?.revision,identity.beforeRevision+1)
  assert.equal(fresh?.newSaveRequests,0)
  mark('clinical-uncertain-fresh-session')
  return receipt
 }finally{await fault.verifyCleanedControls(identity)}
}
export async function controlledLateBrowser({u,adapter,signIn,clinical,identity,mark}){
 const fault=acceptedConnectedFaultAdapter(adapter)
 if(!identity || !identity.oldActor || !identity.newActor || typeof identity.oldScopeMarker!=='string' || !identity.oldScopeMarker.startsWith('Synthetic ') || !['branch-switch','account-switch'].includes(identity.uiTransition))throw blocked('approved independent identities, synthetic old-scope marker and native transition absent')
 // This MUST hold a real server response, not alter CDP/fetch/Promise timing.
 const held=await fault.armHeldResponse(identity)
 try{
  await signIn(u,'veterinarian')
  await clinical(u,'veterinarian')
  await u.has(identity.oldScopeMarker,'.clinical-chart')
  // Trigger a genuine clinical API read from the rendered browser; ASTRA must
  // attest its request/control ID at the server before calling it held.
  await fault.beginHeldBrowserRead(u,held,identity)
  mark('late-response-request')
  await fault.awaitRealServerHold(held)
  // Requires ASTRA's genuine session revocation or server-enforced branch switch,
  // followed by native UI account or branch change. No storage/JWT injection.
  await fault.transitionRealSession(held,identity)
  if(identity.uiTransition==='branch-switch'){
   if(!uuid.test(identity.newBranchId))throw blocked('new verified branch ID absent')
   await u.select('#clinical-branch',identity.newBranchId)
  }else{
   // Actual native sign-out and fresh account login; never set localStorage/JWT.
   if(typeof identity.nativeSwitchAccount!=='function')throw blocked('approved native account switch driver absent')
   await identity.nativeSwitchAccount(u,signIn)
  }
  mark('late-response-context-change')
  // Old privileged rows/capabilities must already be absent before release.
  assert.equal(await u.b.value('!document.body.innerText.includes('+JSON.stringify(identity.oldScopeMarker)+')'),true)
  assert.equal(await u.b.value('!Array.from(document.querySelectorAll(".clinical-encounter-editor button")).some(e=>!e.disabled&&e.textContent.includes("Save encounter DRAFT"))'),true)
  mark('late-response-stale-ui-clear')
  await fault.releaseHeldResponse(held)
  const receipt=await fault.verifyServerDenial(held,identity)
  verifyStaleBoundary(receipt,identity)
  // Unreleased or late server success must never rehydrate the old patient/chart.
  assert.equal(await u.b.value('!document.body.innerText.includes('+JSON.stringify(identity.oldScopeMarker)+')'),true)
  mark('late-response-denied')
  return receipt
 }finally{await fault.verifyCleanedControls(identity)}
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
