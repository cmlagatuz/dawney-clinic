// ASTRA-008 private Node-only operator control interface.
// Never import this into browser bundles. No credentials are delivered to DOM.
import {readFileSync, statSync, lstatSync} from 'node:fs'
import {createHmac, timingSafeEqual} from 'node:crypto'
import {resolve,dirname} from 'node:path'

const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
const SHA=/^[a-f0-9]{40}$/
const RUN=/^[a-z0-9-]{8,32}$/
const CONTROL=/^[a-f0-9]{32}$/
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
const same=(a,b)=>{
 const aa=Buffer.from(a,'hex'),bb=Buffer.from(b,'hex')
 return aa.length===32&&bb.length===32&&timingSafeEqual(aa,bb)
}
export function readApprovedOperatorPacket(packetPath,signatureKeyPath){
 const key=privateRead(signatureKeyPath)
 if(key.length<32)fail('OPERATOR_SIGNING_KEY')
 const envelope=JSON.parse(privateRead(packetPath).toString('utf8'))
 exact(envelope,['body','hmacSha256'])
 if(typeof envelope.body!=='string'||typeof envelope.hmacSha256!=='string')fail('PACKET_ENVELOPE')
 const expected=createHmac('sha256',key).update(envelope.body).digest('hex')
 if(!same(expected,envelope.hmacSha256))fail('PACKET_SIGNATURE')
 const p=JSON.parse(envelope.body)
 exact(p,['contractVersion','approval','evidenceClass','runId','sourceSha','controllerUrl',
          'expiresAt','operatorId','syntheticOnly','identity','controlKeyPath','cleanupReceiptPath','denialReceiptPath'])
 if(p.contractVersion!=='ASTRA-008-v1'||
    p.approval!=='ASTRA-008-SOURCE-REVIEWED-OPERATOR-ONLY'||
    p.evidenceClass!=='isolated-real-stack-operator-packet'||
    p.syntheticOnly!==true||!RUN.test(p.runId)||!SHA.test(p.sourceSha)||
    p.controllerUrl===undefined||!/^http:\/\/127\.0\.0\.1:[1-9][0-9]{0,4}$/.test(p.controllerUrl)||
    Number(new URL(p.controllerUrl).port)>65535||!Number.isSafeInteger(p.expiresAt)||
    p.expiresAt<=Date.now()||p.expiresAt>Date.now()+15*60*1000||
    typeof p.operatorId!=='string'||!RUN.test(p.operatorId))fail('PACKET_VALIDATION')
 exact(p.identity,['actorId','sessionId','branchId','petId','appointmentId','requestId','beforeRevision'])
 if(!['actorId','sessionId','branchId','petId','appointmentId','requestId'].every(k=>UUID.test(p.identity[k]))||
    !Number.isSafeInteger(p.identity.beforeRevision)||p.identity.beforeRevision<0)fail('PACKET_IDENTITY')
 if(typeof p.cleanupReceiptPath!=='string'||!p.cleanupReceiptPath.startsWith('/')||
    typeof p.denialReceiptPath!=='string'||!p.denialReceiptPath.startsWith('/'))fail('EVIDENCE_PATHS')
 const secret=privateRead(p.controlKeyPath).toString('utf8').trim()
 if(secret.length<32)fail('CONTROL_KEY')
 // Cleanup/denial receipts do not exist at startup. They are independently
 // signed after the corresponding real operator verification completes.
 return Object.freeze({...p,identity:Object.freeze({...p.identity}),controlKey:secret,
                       signingKeyPath:signatureKeyPath})
}
function readSignedEvidence(path,keyPath){
 const key=privateRead(keyPath)
 const envelope=JSON.parse(privateRead(path).toString('utf8'))
 exact(envelope,['body','hmacSha256'])
 if(typeof envelope.body!=='string'||typeof envelope.hmacSha256!=='string')fail('EVIDENCE_ENVELOPE')
 if(!same(createHmac('sha256',key).update(envelope.body).digest('hex'),envelope.hmacSha256))
   fail('EVIDENCE_SIGNATURE')
 return JSON.parse(envelope.body)
}
export function createFaultController(packet,fetchImpl=fetch){
 if(!packet||packet.contractVersion!=='ASTRA-008-v1'||packet.syntheticOnly!==true)fail('PACKET_REQUIRED')
 const endpoint=new URL(packet.controllerUrl)
 if(endpoint.hostname!=='127.0.0.1'||endpoint.protocol!=='http:'||endpoint.pathname!=='/')fail('LOOPBACK_ONLY')
 const id=packet.identity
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
  contractVersion:'ASTRA-008-v1',evidenceClass:'real-isolated-connected-api',
  approval:'ASTRA-008-SOURCE-REVIEWED-OPERATOR-ONLY',
  // Readiness is separate; never claim browser/runtime admission from object shape.
  runtimeAttested:false,freshSessionCapable:false,
  async armCommittedResponseLoss(identity,nonce){
   assertIdentity(identity,nonce)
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
      r.persisted!==true||!UUID.test(r.receiptId))fail('RECEIPT_NOT_INDEPENDENT')
   return r
  },
  async armHeldResponse(identity){
   assertIdentity(identity)
   if(held)fail('HELD_CONTROL_REPLAY')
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
   const proof=readSignedEvidence(packet.denialReceiptPath,packet.signingKeyPath)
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
   const proof=readSignedEvidence(packet.cleanupReceiptPath,packet.signingKeyPath)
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
