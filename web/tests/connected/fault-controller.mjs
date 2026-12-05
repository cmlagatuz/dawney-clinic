// CLOUD-006: ASTRA-008 authoritative Node-only controller binding.
// Do NOT copy/modify ASTRA controller logic or put its key in Chromium/Vite.
// ASTRA's reviewed code must be present on the eventual combined exact tree.
import {readFileSync,statSync} from 'node:fs'
import {resolve} from 'node:path'
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
const blocked=()=>Object.assign(Error('BLOCKED: ASTRA008 reviewed operator packet/runtime missing'),{blocked:true})
const check=x=>{if(!x)throw blocked()}
export function assertBrowserAuthCorrelation(actor,identity){
 check(actor?.actorId===identity?.actorId&&actor?.sessionId===identity?.sessionId&&
  uuid.test(actor.actorId)&&uuid.test(actor.sessionId))
}
export function validateOriginalBrowserRpc(payload,identity,kind){
 check(payload&&identity&&payload.p_branch===identity.branchId&&payload.p_pet===identity.petId)
 if(kind==='save'){
  check(payload.p_appointment===identity.appointmentId&&payload.p_request_id===identity.requestId&&
   payload.p_expected_revision===identity.beforeRevision)
 }else check(kind==='read'&&['drafts','appointments'].includes(payload.p_section))
 return true
}
export function assertPacketAgainstRunner(packet,p,which){
 check(packet&&p&&['ASTRA-008-v1','ASTRA-009-v1'].includes(packet.contractVersion)&&packet.runId===p.runId&&
  packet.sourceSha===p.combinedSha&&packet.syntheticOnly===true&&
  packet.identity?.branchId===p.branchId&&packet.identity?.petId===p.checkedInPetId&&
  packet.identity?.appointmentId===p.checkedInVisitId&&
  ['actorId','sessionId','branchId','petId','appointmentId'].every(k=>uuid.test(packet.identity[k]))&&
  (packet.contractVersion==='ASTRA-009-v1' ?
    (packet.operationKind==='postcommit-loss'&&packet.identity.requestId===null ||
     packet.operationKind==='held-read'&&uuid.test(packet.identity.requestId) ||
     which===undefined&&packet.operationKind===undefined&&packet.identity.requestId===null)
    : uuid.test(packet.identity.requestId))&&
  (which===undefined || packet.contractVersion==='ASTRA-009-v1'&&
    (which==='clinical'&&packet.operationKind==='postcommit-loss' ||
     which==='late'&&packet.operationKind==='held-read'))&&
  Number.isSafeInteger(packet.identity.beforeRevision)&&packet.identity.beforeRevision>=0)
 return true
}
export async function loadFaultOperatorPacket(p,which){
 check(['clinical','late'].includes(which))
 // These are references to private 0600 independently Ed25519-signed operator
 // packets, NOT credentials or a trusted execution claim in repository code.
 const packetPath=process.env['DAWNEY_FAULT_'+which.toUpperCase()+'_PACKET']
 const verificationKeyPath=process.env.DAWNEY_FAULT_VERIFICATION_KEY
 check(typeof packetPath==='string'&&packetPath.startsWith('/')&&
   typeof verificationKeyPath==='string'&&verificationKeyPath.startsWith('/'))
 let module
 try{module=await import('../../../scripts/ci/connected_fault/node_controller.mjs')}
 catch{throw blocked()}
 check(typeof module.readApprovedOperatorPacket==='function'&&
  typeof module.createFaultController==='function')
 let packet
 try{packet=module.readApprovedOperatorPacket(packetPath,verificationKeyPath)}
 catch{throw blocked()}
 assertPacketAgainstRunner(packet,p,which)
 return Object.freeze({packet,module,identity:packet.identity})
}
export function createFaultController(trusted){
 check(trusted&&typeof trusted.module?.createFaultController==='function')
 // Readiness starts false; only ASTRA's independently Ed25519-verified
 // evidence can change the controller's internal read-only getters.
 return trusted.module.createFaultController(trusted.packet)
}

/** Consume independent Ed25519 operator's signed original browser nonce.
 * Called only for the real paused HTTP request; never sign locally or
 * write/modulate crypto.randomUUID, request body, JWT or browser storage.
 * The separately signed packet starts with requestId:null; the signer must
 * later approve the observed raw POST digest and exact actor/session scope.
 */
export async function authorizeObservedBrowserNonce(controller,payload,{
 bindingPath=process.env.DAWNEY_FAULT_NONCE_BINDING,
 timeoutMs=12000
}={}){
 check(controller?.contractVersion==='ASTRA-009-v1' &&
   typeof controller.authorizeObservedBrowserNonce==='function'&&
   typeof controller.verifyIndependentReadiness==='function');
 check(typeof bindingPath==='string'&&bindingPath.startsWith('/') &&
  Number.isInteger(timeoutMs)&&timeoutMs>0&&timeoutMs<=12000);
 const nonce=payload?.p_request_id;
 check(uuid.test(nonce));
 const end=Date.now()+timeoutMs;
 // Wait only for external *file creation*, not for a rejected signature or
 // failed attestation. ASTRA owns verifying Ed25519 and the exact payload hash.
 let present=false;
 while(Date.now()<end){
  try{const {statSync}=await import('node:fs');present=statSync(bindingPath,{throwIfNoEntry:false})?.isFile()===true}catch{throw blocked()}
  if(present)break;
  await new Promise(resolve=>setTimeout(resolve,100));
 }
 check(present);
 let receipt;
 try{
  receipt=controller.authorizeObservedBrowserNonce(payload,bindingPath);
  const ready=controller.verifyIndependentReadiness();
  check(ready?.runtimeAttested===true&&ready?.freshSessionCapable===true &&
   controller.runtimeAttested===true&&controller.freshSessionCapable===true&&
   receipt?.requestId===nonce);
 }catch{throw blocked()}
 return receipt;
}

/** Admission of a held-read controller is gated on ASTRA's independently
 * Ed25519-verified runtime and fresh-session receipts, before browser actions.
 * No flags are assigned, no mock adapter substituted, and a verifier exception
 * is always a BLOCKED prerequisite rather than a false browser FAIL. */
export function verifySignedHeldReadiness(controller){
 check(controller?.contractVersion==='ASTRA-009-v1' &&
  controller?.approval==='ASTRA-009-SCOPE-PREAPPROVED'&&
  controller?.evidenceClass==='real-isolated-connected-api'&&
  typeof controller.verifyIndependentReadiness==='function');
 let proof;
 try{proof=controller.verifyIndependentReadiness()}catch{throw blocked()}
 check(proof?.runtimeAttested===true&&proof?.freshSessionCapable===true&&
   controller.runtimeAttested===true&&controller.freshSessionCapable===true);
 return controller;
}

/** Construct cleanup scope only from the stage-two original browser nonce.
 * This function does NOT attest a signature: callers must invoke it only after
 * ASTRA's verified authorizeObservedBrowserNonce and original-POST matching. */
export function bindClinicalCleanupRequest(identity,authorized,observedNonce){
 check(identity&&identity.requestId===null&&uuid.test(observedNonce)&&
  authorized?.requestId===observedNonce&&
  authorized?.runId===identity.runId&&uuid.test(authorized?.approvalId)&&
  typeof authorized?.payloadSha256==='string'&&
  /^[a-f0-9]{64}$/.test(authorized.payloadSha256)&&
  uuid.test(identity.actorId)&&uuid.test(identity.sessionId)&&
  uuid.test(identity.branchId)&&uuid.test(identity.petId)&&
  uuid.test(identity.appointmentId));
 return Object.freeze({...identity,requestId:observedNonce});
}
