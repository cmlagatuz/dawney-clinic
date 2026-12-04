// ASTRA-008 private Node-only operator control interface.
// Never import this into browser bundles. No credentials are delivered to DOM.
import {readFileSync, statSync, lstatSync} from 'node:fs'
import {createPublicKey, verify, createHash} from 'node:crypto'
import {resolve,dirname} from 'node:path'

const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
const SHA=/^[a-f0-9]{40}$/
const RUN=/^[a-z0-9-]{8,32}$/
const CONTROL=/^[a-f0-9]{32}$/
const AUDIT_DECIMAL=/^[1-9][0-9]{0,18}(?![\\s\\S])/
export const isAuditReceiptId=value=>typeof value==='string'&&AUDIT_DECIMAL.test(value)&&
 BigInt(value)<=9223372036854775807n
const fail=(message)=>{throw Error('ASTRA008_BLOCKED:'+message)}
const exact=(obj,keys)=>{
 if(!obj||Object.getPrototypeOf(obj)!==Object.prototype ||
    Object.keys(obj).sort().join(',')!==[...keys].sort().join(',')) fail('PACKET_SCHEMA')
}
const privateRead=(path)=>{
 if(typeof path!=='string'||!path.startsWith('/')||resolve(path)!==path)fail('ABSOLUTE_PATH_REQUIRED')
 const meta=lstatSync(path,{throwIfNoEntry:false})
 const parent=statSync(dirname(path),{throwIfNoEntry:false})
 if(!meta||meta.isSymbolicLink()||!meta.isFile()||(meta.mode&0o077)!==0||
    !parent||!parent.isDirectory()||(parent.mode&0o077)!==0)
   fail('PRIVATE_FILE_REQUIRED')
 return readFileSync(path)
}
const verifySigned=(envelope,verifyKeyPath)=>{
 exact(envelope,['body','ed25519Signature'])
 if(typeof envelope.body!=='string'||typeof envelope.ed25519Signature!=='string'||
    !/^[A-Za-z0-9+/]{86}==$/.test(envelope.ed25519Signature))
   fail('INVALID_SIGNATURE_ENVELOPE')
 const key=createPublicKey(privateRead(verifyKeyPath))
 if(key.asymmetricKeyType!=='ed25519')fail('VERIFICATION_KEY_TYPE')
 const signature=Buffer.from(envelope.ed25519Signature,'base64')
 if(signature.length!==64||
    !verify(null,Buffer.from(envelope.body,'utf8'),key,signature))
    fail('EVIDENCE_SIGNATURE')
 return JSON.parse(envelope.body)
}
export function readApprovedOperatorPacket(packetPath,verificationKeyPath){
 const envelope=JSON.parse(privateRead(packetPath).toString('utf8'))
 const p=verifySigned(envelope,verificationKeyPath)
 if(p.contractVersion==='ASTRA-009-v1'){
  exact(p,['contractVersion','approval','evidenceClass','runId','sourceSha','controllerUrl',
   'expiresAt','approvedAt','operatorId','syntheticOnly','identity','controlKeyPath',
   'cleanupReceiptPath','denialReceiptPath','approvalId','operationKind',
   'runtimeReceiptPath','freshSessionReceiptPath'])
  if(p.approval!=='ASTRA-009-SCOPE-PREAPPROVED'||
     !['postcommit-loss','held-read'].includes(p.operationKind)||!UUID.test(p.approvalId)||
     !Number.isSafeInteger(p.approvedAt)||p.approvedAt>Date.now()||
     p.expiresAt<=p.approvedAt||
     !(p.operationKind==='postcommit-loss'&&p.identity?.requestId===null ||
       p.operationKind==='held-read'&&UUID.test(p.identity?.requestId)))
     fail('SCOPE_PREAPPROVAL_INVALID')
  for(const path of [p.runtimeReceiptPath,p.freshSessionReceiptPath])
   if(typeof path!=='string'||!path.startsWith('/'))fail('ATTESTATION_PATH_REQUIRED')
 }else{
  exact(p,['contractVersion','approval','evidenceClass','runId','sourceSha','controllerUrl',
          'expiresAt','operatorId','syntheticOnly','identity','controlKeyPath',
          'cleanupReceiptPath','denialReceiptPath'])
 }
 if(!['ASTRA-008-v1','ASTRA-009-v1'].includes(p.contractVersion)||
    !['ASTRA-008-SOURCE-REVIEWED-OPERATOR-ONLY','ASTRA-009-SCOPE-PREAPPROVED'].includes(p.approval)||
    p.evidenceClass!=='isolated-real-stack-operator-packet'||
    p.syntheticOnly!==true||!RUN.test(p.runId)||!SHA.test(p.sourceSha)||
    p.controllerUrl===undefined||!/^http:\/\/127\.0\.0\.1:[1-9][0-9]{0,4}$/.test(p.controllerUrl)||
    Number(new URL(p.controllerUrl).port)>65535||!Number.isSafeInteger(p.expiresAt)||
    p.expiresAt<=Date.now()||p.expiresAt>Date.now()+15*60*1000||
    typeof p.operatorId!=='string'||!RUN.test(p.operatorId))fail('PACKET_VALIDATION')
 exact(p.identity,['actorId','sessionId','branchId','petId','appointmentId','requestId','beforeRevision'])
 if(!['actorId','sessionId','branchId','petId','appointmentId'].every(k=>UUID.test(p.identity[k]))||
    !(p.contractVersion==='ASTRA-009-v1'&&
      p.operationKind==='postcommit-loss'&&p.identity.requestId===null ||
      UUID.test(p.identity.requestId))||
    !Number.isSafeInteger(p.identity.beforeRevision)||p.identity.beforeRevision<0)fail('PACKET_IDENTITY')
 if(typeof p.cleanupReceiptPath!=='string'||!p.cleanupReceiptPath.startsWith('/')||
    typeof p.denialReceiptPath!=='string'||!p.denialReceiptPath.startsWith('/'))fail('EVIDENCE_PATHS')
 const secret=privateRead(p.controlKeyPath).toString('utf8').trim()
 if(secret.length<32)fail('CONTROL_KEY')
 // Cleanup/denial receipts do not exist at startup. They are independently
 // signed after the corresponding real operator verification completes.
 return Object.freeze({...p,identity:Object.freeze({...p.identity}),controlKey:secret,
                       verificationKeyPath})
}
function readSignedEvidence(path,verificationKeyPath){
 return verifySigned(JSON.parse(privateRead(path).toString('utf8')),
                     verificationKeyPath)
}
export function createFaultController(packet,fetchImpl=fetch){
 if(!packet||!['ASTRA-008-v1','ASTRA-009-v1'].includes(packet.contractVersion)||
    packet.syntheticOnly!==true)fail('PACKET_REQUIRED')
 const endpoint=new URL(packet.controllerUrl)
 if(endpoint.hostname!=='127.0.0.1'||endpoint.protocol!=='http:'||endpoint.pathname!=='/')fail('LOOPBACK_ONLY')
 let id=packet.identity
 let nonceBound=packet.contractVersion==='ASTRA-009-v1'&&
   packet.operationKind==='held-read'&&UUID.test(packet.identity.requestId)
 let verifiedRuntime=false, verifiedFresh=false
 const checkSignedScope=(proof)=>{
  for(const k of ['runId','sourceSha','actorId','sessionId','branchId','petId','appointmentId'])
   if(proof[k]!==((k in packet)?packet[k]:packet.identity[k]))
     fail('SIGNED_SCOPE_MISMATCH')
 }
 const request=async(route,data)=>{
  if(Date.now()>=packet.expiresAt)fail('PACKET_EXPIRED')
  if(!/^\/_astra007\/(arm|transition|release|state|receipt|cleanup)$/.test(route))fail('CONTROL_ROUTE')
  const res=await fetchImpl(packet.controllerUrl+route,{
   method:'POST',redirect:'manual',signal:AbortSignal.timeout(16000),
   headers:{'Content-Type':'application/json','X-Dawney-Run-Id':packet.runId,
            'X-Dawney-Control-Key':packet.controlKey},
   body:JSON.stringify(data)})
  if(!res||res.status!==200)fail('CONTROLLER_REFUSED_'+(res?.status??'NO_RESPONSE'))
  const value=await res.json()
  if(!value||typeof value!=='object')fail('CONTROLLER_RESPONSE')
  return value
 }
 const assertIdentity=(identity,nonce)=>{
  if(!identity||!Object.keys(id).every(k=>identity[k]===id[k])||
     (nonce!==undefined&&nonce!==id.requestId))fail('OPERATOR_SCOPE_MISMATCH')
 }
 let clinical=null,held=null
 const arm=async(kind)=>{
  const r=await request('/_astra007/arm',{kind,identity:id,ttlSeconds:15})
  if(!CONTROL.test(r.controlId)||r.runId!==packet.runId||
     r.requestId!==id.requestId)fail('CONTROL_RECEIPT_SCOPE')
  return r.controlId
 }
 return Object.freeze({
  contractVersion:packet.contractVersion,evidenceClass:'real-isolated-connected-api',
  approval:packet.approval,
  // Only independently signed, scope-bound evidence can set readiness.
  get runtimeAttested(){return verifiedRuntime},
  get freshSessionCapable(){return verifiedFresh},
  authorizeObservedBrowserNonce(originalPayload,bindingPath){
   if(packet.contractVersion!=='ASTRA-009-v1'||packet.operationKind!=='postcommit-loss'||
      nonceBound||clinical!==null)fail('NONCE_BINDING_NOT_PERMITTED')
   if(!originalPayload||Object.getPrototypeOf(originalPayload)!==Object.prototype)
      fail('ORIGINAL_BROWSER_PAYLOAD_REQUIRED')
   const original=originalPayload.p_request_id
   if(!UUID.test(original)||originalPayload.p_branch!==id.branchId||
      originalPayload.p_pet!==id.petId||
      originalPayload.p_appointment!==id.appointmentId||
      originalPayload.p_expected_revision!==id.beforeRevision)
      fail('ORIGINAL_BROWSER_SCOPE_MISMATCH')
   // Browser's original nonce and payload remain untouched; operator signer
   // must externally approve them while the authentic POST is still paused.
   const proof=readSignedEvidence(bindingPath,packet.verificationKeyPath)
   exact(proof,['kind','runId','sourceSha','approvalId','actorId','sessionId',
    'branchId','petId','appointmentId','beforeRevision','requestId',
    'payloadSha256','approvedAt','expiresAt'])
   checkSignedScope(proof)
   const digest=createHash('sha256').update(JSON.stringify(originalPayload)).digest('hex')
   if(proof.kind!=='original-browser-nonce-binding'||proof.approvalId!==packet.approvalId||
      proof.beforeRevision!==id.beforeRevision||proof.requestId!==original||
      proof.payloadSha256!==digest||proof.approvedAt<=packet.approvedAt||
      proof.approvedAt>Date.now()||proof.expiresAt>packet.expiresAt||
      proof.expiresAt<=Date.now())fail('INDEPENDENT_NONCE_AUTHORIZATION_REQUIRED')
   id=Object.freeze({...packet.identity,requestId:original})
   nonceBound=true
   return Object.freeze({runId:packet.runId,approvalId:packet.approvalId,
                          requestId:original,payloadSha256:digest})
  },
  verifyIndependentReadiness(){
   if(packet.contractVersion!=='ASTRA-009-v1')
      fail('SCOPE_RUNTIME_ATTESTATION_REQUIRED')
   const runtime=readSignedEvidence(packet.runtimeReceiptPath,packet.verificationKeyPath)
   exact(runtime,['kind','runId','sourceSha','approvalId','actorId','sessionId',
     'branchId','petId','appointmentId','requestId','pgMajor','migrationCount',
     'authLive','postgrestLive','storageLive','tlsAliasTrusted','denyAllEgress',
     'operatorApproved','sourceTreeVerified'])
   checkSignedScope(runtime)
   const scopeNonce=packet.operationKind==='held-read'?id.requestId:null
   if(runtime.kind!=='isolated-runtime-attestation'||runtime.approvalId!==packet.approvalId||
      runtime.requestId!==scopeNonce||runtime.pgMajor!==17||
      runtime.migrationCount!==23||!['authLive','postgrestLive','storageLive',
      'tlsAliasTrusted','denyAllEgress','operatorApproved','sourceTreeVerified']
        .every(k=>runtime[k]===true))fail('INDEPENDENT_RUNTIME_ATTESTATION_REQUIRED')
   const fresh=readSignedEvidence(packet.freshSessionReceiptPath,packet.verificationKeyPath)
   exact(fresh,['kind','runId','sourceSha','approvalId','actorId','sessionId',
     'branchId','petId','appointmentId','requestId','freshProfileCreated',
     'freshSignedIn','newAuthSession','independentReadback','noBlindRetry'])
   checkSignedScope(fresh)
   if(fresh.kind!=='fresh-session-readiness'||fresh.approvalId!==packet.approvalId||
     fresh.requestId!==scopeNonce||!['freshProfileCreated','freshSignedIn',
     'newAuthSession','independentReadback','noBlindRetry'].every(k=>fresh[k]===true))
      fail('INDEPENDENT_FRESH_SESSION_ATTESTATION_REQUIRED')
   verifiedRuntime=true;verifiedFresh=true
   return Object.freeze({runtimeAttested:true,freshSessionCapable:true})
  },
  async armCommittedResponseLoss(identity,nonce){
   assertIdentity(identity,nonce)
   if(packet.contractVersion!=='ASTRA-009-v1'||!nonceBound)
      fail('INDEPENDENT_NONCE_AUTHORIZATION_REQUIRED')
   if(!verifiedRuntime||!verifiedFresh)fail('INDEPENDENT_READINESS_REQUIRED')
   if(clinical!==null)fail('CLINICAL_CONTROL_REPLAY')
   clinical=await arm('postcommit-loss')
   return {controlId:clinical,nonce:id.requestId}
  },
  async verifyCommittedLoss(identity,nonce){
   assertIdentity(identity,nonce)
   if(!clinical)fail('CONTROL_NOT_ARMED')
   const s=await request('/_astra007/state',{controlId:clinical})
   if(s.state!=='consumed'||s.runId!==packet.runId)fail('FAULT_NOT_PROVEN')
   return s
  },
  async verifySingleClinicalWrite(identity,nonce){
   assertIdentity(identity,nonce)
   if(!clinical)fail('CONTROL_NOT_ARMED')
   const r=await request('/_astra007/receipt',{controlId:clinical})
   if(r.runId!==packet.runId||r.requestId!==id.requestId||
      r.actorId!==id.actorId||r.branchId!==id.branchId||
      r.appointmentId!==id.appointmentId||r.petId!==id.petId||
      r.revision!==id.beforeRevision+1||r.writeCount!==1||r.auditCount!==1||
      r.persisted!==true||!isAuditReceiptId(r.receiptId))fail('RECEIPT_NOT_INDEPENDENT')
   return r
  },
  async armHeldResponse(identity){
   assertIdentity(identity)
   if(packet.contractVersion!=='ASTRA-009-v1'||packet.operationKind!=='held-read')
      fail('HELD_SCOPE_PREAPPROVAL_REQUIRED')
   if(held)fail('HELD_CONTROL_REPLAY')
   if(!verifiedRuntime||!verifiedFresh)fail('INDEPENDENT_READINESS_REQUIRED')
   held=await arm('held-read')
   return {controlId:held}
  },
  async beginHeldBrowserRead(u,control,identity){
   assertIdentity(identity)
   if(!held||control?.controlId!==held)fail('HELD_CONTROL_SCOPE')
   if(typeof identity.nativeRead!=='function')fail('NATIVE_BROWSER_READ_REQUIRED')
   // CLOUD supplies a real UI interaction; this operator controller never
   // injects fetch/JS promises or invents a synthetic response.
   return identity.nativeRead(u)
  },
  async awaitRealServerHold(control){
   if(control?.controlId!==held)fail('HELD_CONTROL_SCOPE')
   const s=await request('/_astra007/state',{controlId:held})
   if(s.state!=='held'||s.runId!==packet.runId)fail('SERVER_HOLD_NOT_PROVEN')
   return s
  },
  async transitionRealSession(control,identity){
   assertIdentity(identity)
   if(control?.controlId!==held)fail('HELD_CONTROL_SCOPE')
   const action=identity.uiTransition==='branch-switch'?'branch-revoke':'revoke'
   const r=await request('/_astra007/transition',{controlId:held,action})
   if(r.transitionCommitted!==true||r.controlId!==held)fail('REAL_TRANSITION_UNVERIFIED')
   return r
  },
  async releaseHeldResponse(control){
   if(control?.controlId!==held)fail('HELD_CONTROL_SCOPE')
   const r=await request('/_astra007/release',{controlId:held})
   if(r.released!==true)fail('RELEASE_NOT_PROVEN')
   return r
  },
  async verifyServerDenial(control,identity){
   assertIdentity(identity)
   if(control?.controlId!==held)fail('HELD_CONTROL_SCOPE')
   const observed=await request('/_astra007/state',{controlId:held})
   if(observed.state!=='consumed'||observed.runId!==packet.runId)fail('DENIAL_CONTROL_STATE')
   const proof=readSignedEvidence(packet.denialReceiptPath,packet.verificationKeyPath)
   exact(proof,['kind','runId','sourceSha','actorId','sessionId','branchId',
                'appointmentId','requestId','controlId','serverHeld','wasReleased',
                'authorizationDenied','oldScopeRowsAfter','oldScopeActionsAfter',
                'newScopeCorrect','privilegedWriteCountAfter','independentAuditConfirmed'])
   if(proof.kind!=='held-denial'||proof.runId!==packet.runId||proof.sourceSha!==packet.sourceSha||
      proof.actorId!==id.actorId||proof.sessionId!==id.sessionId||
      proof.branchId!==id.branchId||proof.appointmentId!==id.appointmentId||
      proof.requestId!==id.requestId||proof.controlId!==held||
      proof.serverHeld!==true||proof.wasReleased!==true||
      proof.authorizationDenied!==true||proof.oldScopeRowsAfter!==0||
      proof.oldScopeActionsAfter!==0||proof.newScopeCorrect!==true||
      proof.privilegedWriteCountAfter!==0||proof.independentAuditConfirmed!==true)
     fail('SIGNED_DENIAL_EVIDENCE_INCOMPLETE')
   return proof
  },
  async verifyCleanedControls(identity){
   assertIdentity(identity)
   const r=await request('/_astra007/cleanup',{})
   if(r.requiresIndependentCleanup!==true||r.clinicalRowsDeleted!==false||
      r.authUsersDeleted!==false||r.storageObjectsDeleted!==false)
     fail('CLEANUP_RESPONSE_MALFORMED')
   const proof=readSignedEvidence(packet.cleanupReceiptPath,packet.verificationKeyPath)
   exact(proof,['kind','runId','sourceSha','actorId','sessionId','branchId',
                'appointmentId','requestId','dbResidual','authResidual',
                'storageResidual','mailpitResidual','profilesResidual','gatewayStopped',
                'operatorVerified'])
   if(proof.kind!=='fixture-disposition'||proof.runId!==packet.runId||
      proof.sourceSha!==packet.sourceSha||proof.actorId!==id.actorId||
      proof.sessionId!==id.sessionId||proof.branchId!==id.branchId||
      proof.appointmentId!==id.appointmentId||proof.requestId!==id.requestId||
      !['dbResidual','authResidual','storageResidual','mailpitResidual','profilesResidual']
         .every(k=>proof[k]===0)||
      proof.gatewayStopped!==true||proof.operatorVerified!==true)
     fail('INDEPENDENT_CLEANUP_NOT_ATTESTED')
   return proof
  }
 })
}
