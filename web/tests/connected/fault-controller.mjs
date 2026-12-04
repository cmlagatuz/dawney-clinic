// CLOUD-006 — Node-only operator controller for ASTRA007/008 local real-API bridge.
// Never import in a Vite application; private key and approved packet remain Node-only.
import assert from 'node:assert/strict'
import {readFile,realpath,stat} from 'node:fs/promises'
import {isAbsolute,dirname} from 'node:path'
import {createHash} from 'node:crypto'
import {BACKEND} from './runtime-guard.mjs'

const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
const HEX=/^[0-9a-f]{40}$/
const CONTROL=/^[0-9a-f]{32}$/
const blocked=()=>Object.assign(Error('BLOCKED: approved isolated real-stack controller evidence absent'),{blocked:true})
const check=x=>{if(!x)throw blocked()}
export const uuid=x=>typeof x==='string'&&UUID.test(x)
function validIdentity(i){
 check(i&&typeof i==='object')
 for(const f of ['actorId','sessionId','branchId','petId','appointmentId','requestId'])check(uuid(i[f]))
 check(Number.isSafeInteger(i.beforeRevision)&&i.beforeRevision>=0&&i.beforeRevision<2147483647)
 return {...i}
}
async function privateBytes(path){
 check(typeof path==='string'&&isAbsolute(path))
 const resolved=await realpath(path),parent=await realpath(dirname(path))
 check(path===resolved&&!path.startsWith('/mnt/data/')&&!path.includes('/web/'))
 const [file,folder]=await Promise.all([stat(resolved),stat(parent)])
 check(file.isFile()&&folder.isDirectory()&&(file.mode&0o777)===0o600&&
  (folder.mode&0o077)===0&&file.uid===process.getuid()&&folder.uid===process.getuid())
 return readFile(path)
}
export async function loadFaultOperatorPacket(p,{path=process.env.DAWNEY_FAULT_OPERATOR_PACKET,
 digest=process.env.DAWNEY_FAULT_OPERATOR_SHA256}={}){
 // Exact SHA-256 is provided independently by the PM/operator, not read from the packet.
 check(typeof digest==='string'&&/^[a-f0-9]{64}$/.test(digest))
 const raw=await privateBytes(path)
 check(createHash('sha256').update(raw).digest('hex')===digest&&raw.length<=8192)
 let config;try{config=JSON.parse(raw.toString('utf8'))}catch{throw blocked()}
 check(config?.version===1&&config?.runId===p.runId&&config?.combinedSha===p.combinedSha&&
  config?.webTree===p.webTree&&config?.runtimeEvidence===p.runtimeEvidence&&
  config?.sourceSha===p.combinedSha&&config?.approved===true&&
  config?.tlsVerified===true&&config?.egressDenied===true&&
  config?.host==='127.0.0.1'&&Number.isInteger(config.port)&&config.port>=1024&&config.port<=65535&&
  HEX.test(config.adapterSha)&&
  typeof config.reviewReceipt==='string'&&/^[A-Za-z0-9_.:/-]{16,180}$/.test(config.reviewReceipt))
 check(typeof config.validUntil==='string'&&Number.isFinite(Date.parse(config.validUntil))&&Date.parse(config.validUntil)>Date.now())
 check(config?.identities?.clinical&&config?.identities?.late)
 check(config?.noncePolicy==='observe-original-browser-rpc-before-forward')
 const clinical=validIdentity(config.identities.clinical),late=validIdentity(config.identities.late)
 for(const i of [clinical,late])check(i.branchId===p.branchId&&i.petId===p.checkedInPetId&&i.appointmentId===p.checkedInVisitId)
 check(clinical.actorId===late.actorId&&clinical.sessionId===late.sessionId&&
  clinical.requestId!==late.requestId)
 check(config?.cleanupEvidence?.status==='pending-independent-disposition')
 const secret=(await privateBytes(config.controlKeyPath)).toString('utf8').trim()
 check(secret.length>=32&&secret.length<=256&&/^[A-Za-z0-9_-]+$/.test(secret))
 return Object.freeze({config,clinical,late,secret})
}
export function verifyControllerReceipt(receipt,identity,runId){
 check(receipt?.runId===runId&&receipt?.requestId===identity.requestId&&
  receipt?.actorId===identity.actorId&&receipt?.branchId===identity.branchId&&
  receipt?.petId===identity.petId&&receipt?.appointmentId===identity.appointmentId&&
  uuid(receipt?.receiptId)&&receipt?.revision===identity.beforeRevision+1&&
  receipt?.writeCount===1&&receipt?.auditCount===1&&receipt?.persisted===true)
 return receipt
}
export function validateRpcPayload(data,identity,kind){
 check(data&&typeof data==='object'&&data.p_branch===identity.branchId&&data.p_pet===identity.petId)
 if(kind==='postcommit-loss'){
  check(data.p_appointment===identity.appointmentId&&data.p_request_id===identity.requestId&&
   data.p_expected_revision===identity.beforeRevision)
 }else{
  check(kind==='held-read'&&['drafts','appointments'].includes(data.p_section))
 }
 return true
}
export function assertBrowserAuthCorrelation(actor,identity){
 check(actor?.actorId===identity.actorId&&actor?.sessionId===identity.sessionId)
}
export function createFaultController(packet,{fetchImpl=fetch}={}){
 const {config,secret}=packet, controls=new Map()
 const post=async(path,body)=>{
  check(['arm','state','receipt','transition','release','cleanup'].includes(path))
  const res=await fetchImpl('http://127.0.0.1:'+config.port+'/_astra007/'+path,{
   method:'POST',redirect:'error',cache:'no-store',
   headers:{Host:'127.0.0.1:'+config.port,'X-Dawney-Run-Id':config.runId,
    'X-Dawney-Control-Key':secret,'Content-Type':'application/json'},
   body:JSON.stringify(body),signal:AbortSignal.timeout(5000)})
  check(res.status===200&&res.headers.get('content-type')?.startsWith('application/json'))
  const raw=await res.text();check(raw.length<=8192)
  let result;try{result=JSON.parse(raw)}catch{throw blocked()}
  return result
 }
 const arm=async(kind,identity)=>{
  validIdentity(identity)
  const result=await post('arm',{kind,ttlSeconds:15,identity})
  check(result.runId===config.runId&&CONTROL.test(result.controlId)&&
   Number.isInteger(result.lifetimeSeconds)&&result.lifetimeSeconds>0&&result.lifetimeSeconds<=15)
  controls.set(result.controlId,{kind,identity,state:'armed'})
  return result.controlId
 }
 const state=async(id,expected)=>{
  check(CONTROL.test(id)&&controls.has(id))
  const a=await post('state',{controlId:id})
  check(a.runId===config.runId&&a.controlId===id&&a.sourceSha===config.sourceSha&&a.state===expected)
  controls.get(id).state=expected
  return a
 }
 return Object.freeze({
  approval:'ASTRA-007-NODE-CONTROLLER',evidenceClass:'real-isolated-connected-api',
  runtimeAttested:true,freshSessionCapable:true,
  armCommittedResponseLoss:(identity)=>arm('postcommit-loss',identity),
  verifyCommittedLoss:async(identity,id)=>{
   check(controls.get(id)?.identity===identity)
   return state(id,'consumed')
  },
  verifySingleClinicalWrite:async(identity,id)=>{
   check(controls.get(id)?.identity===identity)
   const receipt=await post('receipt',{controlId:id})
   return verifyControllerReceipt(receipt,identity,config.runId)
  },
  armHeldResponse:identity=>arm('held-read',identity),
  beginHeldBrowserRead:async(u,id,identity)=>{
   check(controls.get(id)?.identity===identity)
   // Actual browser navigation refresh invokes the genuine chart RPC. No fetch override.
   await u.click('Reload authoritative history','.clinical-encounter-editor')
  },
  awaitRealServerHold:async id=>{
   const until=Date.now()+4500
   while(Date.now()<until){
    const s=await post('state',{controlId:id})
    check(s.runId===config.runId&&s.controlId===id&&s.sourceSha===config.sourceSha)
    if(s.state==='held'){controls.get(id).state='held';return s}
    check(s.state==='armed')
    await new Promise(done=>setTimeout(done,100))
   }
   throw blocked()
  },
  transitionRealSession:async(id,identity)=>{
   check(controls.get(id)?.identity===identity)
   const result=await post('transition',{controlId:id,action:identity.uiTransition==='account-switch'?'revoke':'branch-revoke'})
   check(result.controlId===id&&result.transitionCommitted===true)
   return result
  },
  releaseHeldResponse:async id=>{
   const a=await post('release',{controlId:id})
   check(a.released===true)
  },
  verifyServerDenial:async(id,identity)=>{
   check(controls.get(id)?.identity===identity)
   const s=await state(id,'consumed')
   // Actual endpoint only returns state today: do NOT forge denial/mutation fields.
   // ASTRA-008 must deliver a reviewed independent denial/cleanup receipt endpoint.
   check(s.independentDenial===true&&s.httpStatus===403&&s.privilegedWriteCountAfter===0&&
    s.authorizationDenied===true&&s.independentAuditConfirmed===true)
   return s
  },
  verifyCleanedControls:async()=>{
   const c=await post('cleanup',{})
   check(c.requiresIndependentCleanup===true&&c.clinicalRowsDeleted===false&&
    c.authUsersDeleted===false&&c.storageObjectsDeleted===false)
   // Never accept controller-local cleanup as an independent zero-residual proof.
   // Full independent operator residual inventory MUST be supplied after cleanup.
   // The current ASTRA-007 endpoint does not provide this, so remain BLOCKED.
   const digest=process.env.DAWNEY_FAULT_CLEANUP_SHA256
   check(typeof digest==='string'&&/^[a-f0-9]{64}$/.test(digest))
   const bytes=await privateBytes(config.cleanupReceiptPath)
   check(createHash('sha256').update(bytes).digest('hex')===digest)
   let proof;try{proof=JSON.parse(bytes.toString('utf8'))}catch{throw blocked()}
   check(proof?.runId===config.runId&&proof?.sourceSha===config.sourceSha&&
    proof?.status==='independently-verified'&&proof?.operatorSignatureVerified===true&&
    proof?.zeroResidual===true&&proof?.clinicalRows===0&&proof?.authRows===0&&
    proof?.storageRows===0&&proof?.mailMessages===0&&proof?.browserProfiles===0&&
    proof?.activeControls===0&&typeof proof.reviewerReceipt==='string'&&proof.reviewerReceipt.length>=16)
   return c
  }
 })
}
