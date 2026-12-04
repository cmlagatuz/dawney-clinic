import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync,writeFileSync,chmodSync,rmSync,symlinkSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {generateKeyPairSync,sign as signData,createHash} from 'node:crypto'
import {readApprovedOperatorPacket,createFaultController,isAuditReceiptId} from './node_controller.mjs'

const u=(prefix)=>prefix.repeat(8)+'-'+prefix.repeat(4)+'-4'+prefix.repeat(3)+'-8'+prefix.repeat(3)+'-'+prefix.repeat(12)
const ID={actorId:u('a'),sessionId:u('b'),branchId:u('c'),petId:u('d'),
 appointmentId:u('e'),requestId:u('f'),beforeRevision:0}
const sign=(body,key)=>{
 const raw=JSON.stringify(body)
 return {body:raw,ed25519Signature:signData(null,Buffer.from(raw,'utf8'),key).toString('base64')}
}
function fixture(){
 const root=mkdtempSync(join(tmpdir(),'astra008-node-'))
 chmodSync(root,0o700)
 const {publicKey,privateKey}=generateKeyPairSync('ed25519')
 const key=privateKey
 const paths={key:join(root,'sign.key'),control:join(root,'control.key'),
  packet:join(root,'packet.json'),cleanup:join(root,'cleanup.json'),
  denial:join(root,'denial.json'),binding:join(root,'binding.json'),
  runtime:join(root,'runtime.json'),fresh:join(root,'fresh.json')}
 function save(path,content){writeFileSync(path,content,{mode:0o600});chmodSync(path,0o600)}
 save(paths.key,publicKey.export({format:'pem',type:'spki'}))
 save(paths.control,'synthetic-control-only-very-long-0000000000')
 const body={contractVersion:'ASTRA-008-v1',
  approval:'ASTRA-008-SOURCE-REVIEWED-OPERATOR-ONLY',
  evidenceClass:'isolated-real-stack-operator-packet',runId:'astra008-node',
  sourceSha:'a'.repeat(40),controllerUrl:'http://127.0.0.1:49123',
  expiresAt:Date.now()+120000,operatorId:'synthetic-operator',syntheticOnly:true,
  identity:{...ID},controlKeyPath:paths.control,
  cleanupReceiptPath:paths.cleanup,denialReceiptPath:paths.denial}
 const emit=()=>save(paths.packet,JSON.stringify(sign(body,key)))
 emit()
 const evidence=(path,obj)=>save(path,JSON.stringify(sign(obj,key)))
 return {paths,body,key,emit,evidence,cleanup:()=>rmSync(root,{recursive:true,force:true})}
}
const makeStage9=(f,kind='postcommit-loss')=>{
 f.body.contractVersion='ASTRA-009-v1'
 f.body.approval='ASTRA-009-SCOPE-PREAPPROVED'
 f.body.approvalId=u('3')
 f.body.approvedAt=Date.now()-2000
 f.body.operationKind=kind
 f.body.runtimeReceiptPath=f.paths.runtime
 f.body.freshSessionReceiptPath=f.paths.fresh
 f.body.identity.requestId=kind==='postcommit-loss'?null:ID.requestId
 f.emit()
 return readApprovedOperatorPacket(f.paths.packet,f.paths.key)
}
const originalPayload=()=>({p_branch:ID.branchId,p_pet:ID.petId,
 p_appointment:ID.appointmentId,p_expected_revision:ID.beforeRevision,
 p_request_id:ID.requestId})
const bindAndAttest=(f,controller)=>{
 const source=f.body, payload=originalPayload()
 const common={runId:source.runId,sourceSha:source.sourceSha,
  approvalId:source.approvalId,actorId:ID.actorId,sessionId:ID.sessionId,
  branchId:ID.branchId,petId:ID.petId,appointmentId:ID.appointmentId,
  requestId:ID.requestId}
 if(source.operationKind==='postcommit-loss'){
  f.evidence(f.paths.binding,{kind:'original-browser-nonce-binding',...common,
   beforeRevision:ID.beforeRevision,
   payloadSha256:createHash('sha256').update(JSON.stringify(payload)).digest('hex'),
   approvedAt:Date.now()-1000,expiresAt:source.expiresAt})
  controller.authorizeObservedBrowserNonce(payload,f.paths.binding)
 }
 f.evidence(f.paths.runtime,{kind:'isolated-runtime-attestation',...common,
  requestId:source.operationKind==='held-read'?ID.requestId:null,pgMajor:17,migrationCount:23,authLive:true,postgrestLive:true,
  storageLive:true,tlsAliasTrusted:true,denyAllEgress:true,
  operatorApproved:true,sourceTreeVerified:true})
 f.evidence(f.paths.fresh,{kind:'fresh-session-readiness',...common,
  requestId:source.operationKind==='held-read'?ID.requestId:null,freshProfileCreated:true,freshSignedIn:true,newAuthSession:true,
  independentReadback:true,noBlindRetry:true})
 controller.verifyIndependentReadiness()
}
test('canonical positive signed bigint audit receipt ID',()=>{
 for(const value of ['1','10','9007199254740993','9223372036854775807'])
  assert.equal(isAuditReceiptId(value),true,value)
 for(const value of ['0','-1','+1','01','1.0','1e2',' 1','1 ',
  '9223372036854775808','1\n','1\r','1\u2028','1\u2029',
  ID.actorId,1,0,-1,null,true,{},[]])
  assert.equal(isAuditReceiptId(value),false,String(value))
})
test('two stage operator approval refuses unsigned original nonce',()=>{
 const f=fixture();try{
  const p=makeStage9(f),c=createFaultController(p,fakeFetch(()=>({})))
  assert.equal(c.runtimeAttested,false)
  assert.equal(c.freshSessionCapable,false)
  assert.rejects(c.armCommittedResponseLoss(ID,ID.requestId),/OPERATOR_SCOPE_MISMATCH|INDEPENDENT_NONCE/)
  assert.throws(()=>c.verifyIndependentReadiness(),/PRIVATE_FILE_REQUIRED|ENOENT/)
  const payload=originalPayload()
  assert.throws(()=>c.authorizeObservedBrowserNonce(payload,f.paths.binding))
  // A preapproval alone cannot send a clinical write.
 }finally{f.cleanup()}
})
test('stage-two signer cannot authorize rewritten browser nonce',()=>{
 const f=fixture();try{
  const p=makeStage9(f),c=createFaultController(p,fakeFetch(()=>({})))
  const payload=originalPayload()
  const common={runId:p.runId,sourceSha:p.sourceSha,approvalId:p.approvalId,
   actorId:ID.actorId,sessionId:ID.sessionId,branchId:ID.branchId,
   petId:ID.petId,appointmentId:ID.appointmentId,requestId:ID.requestId,
   beforeRevision:ID.beforeRevision}
  f.evidence(f.paths.binding,{kind:'original-browser-nonce-binding',...common,
   payloadSha256:'f'.repeat(64),approvedAt:Date.now()-1000,expiresAt:p.expiresAt})
  assert.throws(()=>c.authorizeObservedBrowserNonce(payload,f.paths.binding),/INDEPENDENT_NONCE_AUTHORIZATION_REQUIRED/)
 }finally{f.cleanup()}
})
test('stage one cannot retrospectively approve nonce',()=>{
 const f=fixture();try{
  const p=makeStage9(f),c=createFaultController(p,fakeFetch(()=>({})))
  f.body.approvedAt=Date.now()+10000;f.emit()
  assert.throws(()=>readApprovedOperatorPacket(f.paths.packet,f.paths.key),/SCOPE_PREAPPROVAL_INVALID/)
 }finally{f.cleanup()}
})

const fakeFetch=(reply)=>async(url,options)=>{
 assert.ok(url.startsWith('http://127.0.0.1:49123/_astra007/'))
 assert.equal(options.method,'POST')
 assert.equal(options.redirect,'manual')
 assert.equal(options.headers['X-Dawney-Run-Id'],'astra008-node')
 return {status:200,json:async()=>reply(url,JSON.parse(options.body))}
}
test('signed offline packet loads only from private files',()=>{
 const f=fixture();try{
  const p=readApprovedOperatorPacket(f.paths.packet,f.paths.key)
  assert.equal(p.identity.actorId,ID.actorId)
  assert.equal(p.sourceSha,'a'.repeat(40))
 }finally{f.cleanup()}
})
test('symbolic link packet and nonprivate parent are rejected',()=>{
 const f=fixture();try{
  const symlink=join(f.paths.packet,'..','packet-link.json')
  symlinkSync(f.paths.packet,symlink)
  assert.throws(()=>readApprovedOperatorPacket(symlink,f.paths.key),/PRIVATE_FILE_REQUIRED/)
  chmodSync(join(f.paths.packet,'..'),0o755)
  assert.throws(()=>readApprovedOperatorPacket(f.paths.packet,f.paths.key),/PRIVATE_FILE_REQUIRED/)
 }finally{f.cleanup()}
})
test('tampered packet is rejected',()=>{
 const f=fixture();try{
  f.body.identity.actorId=u('1');f.emit()
  writeFileSync(f.paths.packet,JSON.stringify({body:JSON.stringify(f.body),ed25519Signature:'A'.repeat(86)+'=='}))
  assert.throws(()=>readApprovedOperatorPacket(f.paths.packet,f.paths.key),/EVIDENCE_SIGNATURE/)
 }finally{f.cleanup()}
})
test('remote endpoint refused even when signed',()=>{
 const f=fixture();try{
  f.body.controllerUrl='https://remote.example:443';f.emit()
  assert.throws(()=>readApprovedOperatorPacket(f.paths.packet,f.paths.key),/PACKET_VALIDATION/)
 }finally{f.cleanup()}
})
test('expired signed packet rejected',()=>{
 const f=fixture();try{
  f.body.expiresAt=Date.now()-1;f.emit()
  assert.throws(()=>readApprovedOperatorPacket(f.paths.packet,f.paths.key),/PACKET_VALIDATION/)
 }finally{f.cleanup()}
})
test('clinical controller performs one-shot arm, real state and mapped receipt',async()=>{
 const f=fixture();try{
  const p=makeStage9(f)
  const id='0'.repeat(32)
  const controller=createFaultController(p,fakeFetch((url,body)=>{
   if(url.endsWith('/arm'))return {controlId:id,runId:p.runId,requestId:ID.requestId}
   if(url.endsWith('/state'))return {state:'consumed',runId:p.runId}
   if(url.endsWith('/receipt'))return {runId:p.runId,requestId:ID.requestId,
    actorId:ID.actorId,branchId:ID.branchId,appointmentId:ID.appointmentId,
    petId:ID.petId,receiptId:'2',revision:1,writeCount:1,auditCount:1,persisted:true}
   throw Error(url)
  }))
  bindAndAttest(f,controller)
  await controller.armCommittedResponseLoss(ID,ID.requestId)
  await assert.rejects(controller.armCommittedResponseLoss(ID,ID.requestId),/CLINICAL_CONTROL_REPLAY/)
  await controller.verifyCommittedLoss(ID,ID.requestId)
  const r=await controller.verifySingleClinicalWrite(ID,ID.requestId)
  assert.equal(r.writeCount,1)
 }finally{f.cleanup()}
})
test('receipt with wrong nonce rejected despite HTTP 200',async()=>{
 const f=fixture();try{
  const p=makeStage9(f)
  const controller=createFaultController(p,fakeFetch((url)=>{
   if(url.endsWith('/arm'))return {controlId:'0'.repeat(32),runId:p.runId,requestId:ID.requestId}
   return {runId:p.runId,requestId:u('a'),actorId:ID.actorId,branchId:ID.branchId,
           appointmentId:ID.appointmentId,petId:ID.petId,receiptId:'2',
           revision:1,writeCount:1,auditCount:1,persisted:true}
  }))
  bindAndAttest(f,controller)
  await controller.armCommittedResponseLoss(ID,ID.requestId)
  await assert.rejects(controller.verifySingleClinicalWrite(ID,ID.requestId),/RECEIPT_NOT_INDEPENDENT/)
 }finally{f.cleanup()}
})
test('missing independently signed cleanup is never PASS',async()=>{
 const f=fixture();try{
  const p=readApprovedOperatorPacket(f.paths.packet,f.paths.key)
  const controller=createFaultController(p,fakeFetch(()=>({
   requiresIndependentCleanup:true,clinicalRowsDeleted:false,
   authUsersDeleted:false,storageObjectsDeleted:false})))
  await assert.rejects(controller.verifyCleanedControls(ID))
 }finally{f.cleanup()}
})
test('valid independent signed zero residual cleanup accepted',async()=>{
 const f=fixture();try{
  const p=readApprovedOperatorPacket(f.paths.packet,f.paths.key)
  f.evidence(f.paths.cleanup,{kind:'fixture-disposition',runId:p.runId,
   sourceSha:p.sourceSha,actorId:ID.actorId,sessionId:ID.sessionId,
   branchId:ID.branchId,appointmentId:ID.appointmentId,requestId:ID.requestId,
   dbResidual:0,authResidual:0,storageResidual:0,mailpitResidual:0,
   profilesResidual:0,gatewayStopped:true,operatorVerified:true})
  const controller=createFaultController(p,fakeFetch(()=>({
   requiresIndependentCleanup:true,clinicalRowsDeleted:false,
   authUsersDeleted:false,storageObjectsDeleted:false})))
  const r=await controller.verifyCleanedControls(ID)
  assert.equal(r.storageResidual,0)
 }finally{f.cleanup()}
})
test('held denial requires independently signed evidence',async()=>{
 const f=fixture();try{
  const p=makeStage9(f,'held-read')
  const controlId='1'.repeat(32)
  const controller=createFaultController(p,fakeFetch((url)=>{
   if(url.endsWith('/arm'))return {controlId,runId:p.runId,requestId:ID.requestId}
   return {state:'consumed',runId:p.runId}
  }))
  bindAndAttest(f,controller)
  const held=await controller.armHeldResponse(ID)
  await assert.rejects(controller.verifyServerDenial(held,ID))
  f.evidence(f.paths.denial,{kind:'held-denial',runId:p.runId,
   sourceSha:p.sourceSha,actorId:ID.actorId,sessionId:ID.sessionId,
   branchId:ID.branchId,appointmentId:ID.appointmentId,requestId:ID.requestId,
   controlId,serverHeld:true,wasReleased:true,authorizationDenied:true,
   oldScopeRowsAfter:0,oldScopeActionsAfter:0,newScopeCorrect:true,
   privilegedWriteCountAfter:0,independentAuditConfirmed:true})
  const receipt=await controller.verifyServerDenial(held,ID)
  assert.equal(receipt.authorizationDenied,true)
 }finally{f.cleanup()}
})
