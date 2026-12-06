import test from 'node:test'
import assert from 'node:assert/strict'
import {generateKeyPairSync,sign,createHash} from 'node:crypto'
import {validateAdmission,validateIndependentObservations,verifyEnvelope,parseCanonical,ADMISSION_FILES,verifySourceForAdmission,validateExternalTrustRoot,loadExternallyInstalledTrust,validateIndependentNetworkEvidence,consumeOneShotOperatorLease} from './connected_admission.mjs'
import {verifySource} from '../../web/tests/connected/runtime-guard.mjs'
import {execFileSync} from 'node:child_process'
import {dirname,resolve} from 'node:path'
import {fileURLToPath} from 'node:url'
import {mkdtempSync,mkdirSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
const H=x=>x.repeat(40),D=x=>x.repeat(64)
const sha=H('a'),tree=H('b'),webTree=H('c'),runId='synthetic-run-011'
const now=Date.now(),reviewId='11111111-1111-4111-8111-111111111111',approvalId='22222222-2222-4222-8222-222222222222'
const environmentId='isolated-run-011'
const expected={sha,tree,webTree,runId}
const review=()=>({kind:'ASTRA011-INDEPENDENT-SOURCE-v1',...expected,issuedAt:now-60000,expiresAt:now+600000,reviewId,qualificationRun:12345})
const runtime=()=>({kind:'ASTRA011-INDEPENDENT-RUNTIME-v1',...expected,issuedAt:now-50000,expiresAt:now+500000,environmentId,observationDigest:D('d'),networkEvidenceDigest:D('e'),
 components:{postgres17:true,migrations23:true,gotrue:true,postgrest:true,storage:true,mailpit:true,tls:true,loopbackDns:true,denyEgress:true,chromium:true,independentCleanup:true}})
const owner=(r=runtime())=>({kind:'ASTRA011-OWNER-OPERATOR-v1',...expected,issuedAt:now-10000,expiresAt:now+300000,approvalId,environmentId,reviewId,runtimeDigest:createHash('sha256').update(JSON.stringify(r)).digest('hex'),allowedScenario:'isolated-synthetic-28-cases',oneShot:true})
const complete=()=>{const r=runtime();return {review:review(),runtime:r,operator:owner(r)}}
const reject=(name,change,err)=>test(name,()=>{const s=complete();change(s);assert.throws(()=>validateAdmission(s,expected,now),new RegExp(err))})
test('three scoped independently signed claim types are required and never imply scenario execution',()=>{
 const r=validateAdmission(complete(),expected,now)
 assert.equal(r.connectedExecuted,false)
 assert.equal(r.physicalRuntimeVerified,false)
 assert.equal(ADMISSION_FILES.length,5)
})
reject('source SHA substitution',p=>p.review.sha=H('f'),'SCOPE_MISMATCH')
reject('candidate tree substitution',p=>p.operator.tree=H('f'),'SCOPE_MISMATCH')
reject('different synthetic run',p=>p.runtime.runId='other-run-011','SCOPE_MISMATCH')
reject('stale source signoff',p=>p.review.expiresAt=now-1,'APPROVAL_STALE')
reject('expired runtime',p=>p.runtime.expiresAt=now-1,'APPROVAL_STALE')
reject('missing GoTrue',p=>p.runtime.components.gotrue=false,'RUNTIME_COMPONENT_MISSING')
reject('missing egress isolation',p=>p.runtime.components.denyEgress=false,'RUNTIME_COMPONENT_MISSING')
reject('unknown runtime field',p=>p.runtime.ambientCredentials=true,'UNKNOWN_OR_MISSING_FIELDS')
reject('wrong owner environment',p=>p.operator.environmentId='another-env-011','OPERATOR_SCOPE_MISMATCH')
reject('retrospective owner approval',p=>p.operator.issuedAt=p.review.issuedAt-1,'AUTHORIZATION_ORDER_INVALID')
reject('owner unbound to measured runtime',p=>p.operator.runtimeDigest=D('f'),'OPERATOR_SCOPE_MISMATCH')
reject('owner false one-shot flag',p=>p.operator.oneShot=false,'OPERATOR_SCOPE_MISMATCH')
reject('invalid scope mode',p=>p.operator.allowedScenario='production','OPERATOR_SCOPE_MISMATCH')
const makeObservations=()=>({kind:'ASTRA011-ISOLATED-OBSERVATIONS-v1',...expected,environmentId,observedAt:now-2000,postgresMajor:17,migrationCount:23,
 authHealth:{status:'healthy',localPort:54321,observedAt:now-2000},
 postgrestHealth:{status:'healthy',localPort:54322,observedAt:now-2000},
 storageHealth:{status:'healthy',localPort:54323,observedAt:now-2000},
 mailpitHealth:{status:'healthy',localPort:54324,observedAt:now-2000},
 tlsPeerSha256:D('c'),dnsAnswers:['127.0.0.1','::1'],
 egressDenials:{ipv4:'denied',ipv6:'denied',dns:'denied',proxy:'denied',metadata:'denied'},
 processIsolation:'dedicated-disposable-sandbox',chromiumVersion:'Chromium 130',cleanupPlanSha256:D('d')})
test('independently hash-bound recent observation shapes can be checked without launching stack',()=>{
 assert.equal(validateIndependentObservations(makeObservations(),{...expected,environmentId},now).liveMeasurementsVerifiedHere,false)
})
const obsReject=(name,change,msg)=>test(name,()=>{const o=makeObservations();change(o);assert.throws(()=>validateIndependentObservations(o,{...expected,environmentId},now),new RegExp(msg))})
obsReject('old fabricated observation',o=>o.observedAt=now-1000000,'STALE_RUNTIME_OBSERVATION')
obsReject('wrong PG version',o=>o.postgresMajor=16,'POSTGRES_MIGRATION_OBSERVATION_MISSING')
obsReject('migration partial',o=>o.migrationCount=22,'POSTGRES_MIGRATION_OBSERVATION_MISSING')
obsReject('non-local DNS response',o=>o.dnsAnswers=['1.2.3.4'],'LOCAL_TLS_DNS_OBSERVATION_MISSING')
obsReject('egress not blocked',o=>o.egressDenials.metadata='allowed','EGRESS_DENIAL_NOT_OBSERVED')
obsReject('unchecked component',o=>o.storageHealth.status='unknown','COMPONENT_OBSERVATION_MISSING')
obsReject('unknown network observation field',o=>o.extra=true,'UNKNOWN_OR_MISSING_FIELDS')
obsReject('wrong environment observation',o=>o.environmentId='other-env','OBSERVATION_SCOPE_MISMATCH')
const {privateKey,publicKey}=generateKeyPairSync('ed25519')
const fingerprint=createHash('sha256').update(publicKey.export({type:'spki',format:'der'})).digest('hex')
const envelope=payload=>({payload,signature:sign(null,Buffer.from(payload),privateKey).toString('hex')})
test('ephemeral unit signing demonstrates exact independent pinned Ed25519 verifier only',()=>{
 const data={sample:'offline-only'},s=JSON.stringify(data)
 assert.deepEqual(verifyEnvelope(envelope(s),publicKey.export({type:'spki',format:'pem'}),fingerprint),data)
})
test('missing trusted fingerprint refuses self-generated signature',()=>assert.throws(()=>verifyEnvelope(envelope('{}'),publicKey.export({type:'spki',format:'pem'}),''),/UNTRUSTED_SIGNER/))
test('replaced signature refuses',()=>{const x=envelope('{}');x.signature='a'.repeat(128);assert.throws(()=>verifyEnvelope(x,publicKey.export({type:'spki',format:'pem'}),fingerprint),/SIGNATURE_INVALID/)})
test('forged canonical duplicate key refused even if signed by offline fixture',()=>{const raw='{"a":1,"a":2}';assert.throws(()=>parseCanonical(raw),/DUPLICATE_OR_NONCANONICAL_JSON/)})
test('unsigned key substitution refuses',()=>{const other=generateKeyPairSync('ed25519');assert.throws(()=>verifyEnvelope(envelope('{}'),other.publicKey.export({type:'spki',format:'pem'}),fingerprint),/UNTRUSTED_SIGNER/)})

test('actual clean candidate Git checkout passes only candidate-specific SHA/tree source inspection',()=>{
 const root=resolve(dirname(fileURLToPath(import.meta.url)),'../..')
 const git=(...a)=>execFileSync('git',a,{cwd:root,encoding:'utf8'}).trim()
 const head=git('rev-parse','HEAD'),tree=git('rev-parse','HEAD^{tree}'),web=git('rev-parse','HEAD:web')
 const p={combinedSha:head,webTree:web}
 assert.equal(verifySourceForAdmission(root,head,tree,p).migrations,23)
 assert.throws(()=>verifySourceForAdmission(root,head,'f'.repeat(40),p),/CHECKOUT_SOURCE_MISMATCH/)
 assert.throws(()=>verifySourceForAdmission(root,head,tree,{...p,webTree:'f'.repeat(40)}),/PACKET_SOURCE_MISMATCH/)
 const originalSource=process.env.DAWNEY_ADMISSION_SOURCE_PACKET
 try{
  delete process.env.DAWNEY_ADMISSION_SOURCE_PACKET
  assert.throws(()=>verifySource(root,p),/BLOCKED: unauthorized source delta/)
 }finally{
  if(originalSource!==undefined)process.env.DAWNEY_ADMISSION_SOURCE_PACKET=originalSource
 }
})

const trust=()=>({kind:'ASTRA011-EXTERNAL-TRUST-v1',candidateSha:sha,candidateTree:tree,runId,
 environmentId,sourceKeyFp:D('a'),runtimeKeyFp:D('b'),operatorKeyFp:D('c'),expiresAt:now+600000})
test('independently installed root trust exact candidate and three nonmatching signer fingerprints qualify structure only',()=>{
 assert.equal(validateExternalTrustRoot(trust(),expected,now).environmentId,environmentId)
})
test('attacker-selected replacement public-key fingerprint is rejected if duplicated',()=>{
 const x=trust();x.operatorKeyFp=x.sourceKeyFp
 assert.throws(()=>validateExternalTrustRoot(x,expected,now),/EXTERNAL_TRUST_SIGNERS_INVALID/)
})
test('root trust cannot authorize another reviewed Git tree',()=>{
 const x=trust();x.candidateTree=H('f')
 assert.throws(()=>validateExternalTrustRoot(x,expected,now),/EXTERNAL_TRUST_SCOPE_MISMATCH/)
})
test('root trust cannot authorize another run ID or runtime environment',()=>{
 const x=trust();x.runId='other-run-011'
 assert.throws(()=>validateExternalTrustRoot(x,expected,now),/EXTERNAL_TRUST_SCOPE_MISMATCH/)
})
test('expired root trust is refused',()=>{
 const x=trust();x.expiresAt=now-1
 assert.throws(()=>validateExternalTrustRoot(x,expected,now),/EXTERNAL_TRUST_EXPIRED/)
})
test('trust-root location absent is a STOP, not self-approval from environment',()=>{
 assert.throws(()=>loadExternallyInstalledTrust(process.cwd(),undefined,expected),/RUNNER_MUST_BE_NONROOT|EXTERNAL_TRUST_ROOT_REQUIRED/)
})

const networkEvidence=()=>({kind:'ASTRA011-NETWORK-EGRESS-v1',...expected,environmentId,
 observedAt:now-1000,dnsAlias:'dawney-rc2-synthetic.supabase.co',ipv4Denied:true,ipv6Denied:true,
 dnsDenied:true,proxyDenied:true,metadataDenied:true,firewallRulesSha256:D('f'),
 isolatedNamespaceId:'isolated-namespace-011'})
test('independently scoped network evidence shape is accepted offline only',()=>{
 assert.equal(validateIndependentNetworkEvidence(networkEvidence(),{...expected,environmentId},now).liveNetworkVerifiedHere,false)
})
test('external network egress not denied is STOP',()=>{
 const p=networkEvidence();p.ipv6Denied=false
 assert.throws(()=>validateIndependentNetworkEvidence(p,{...expected,environmentId},now),/NETWORK_ISOLATION_EVIDENCE_MISSING/)
})
test('external network evidence from unrelated candidate tree is STOP',()=>{
 const p=networkEvidence();p.tree=H('f')
 assert.throws(()=>validateIndependentNetworkEvidence(p,{...expected,environmentId},now),/NETWORK_SCOPE_MISMATCH/)
})
test('network observation replay is STOP',()=>{
 const p=networkEvidence();p.observedAt=now-1000000
 assert.throws(()=>validateIndependentNetworkEvidence(p,{...expected,environmentId},now),/STALE_NETWORK_OBSERVATION/)
})

test('private exclusive operator lease can be consumed exactly once; concurrent/replay refusal',()=>{
 const tmp=mkdtempSync(join(tmpdir(),'astra011-lease-'))
 const root=join(tmp,'source'),privateDir=join(tmp,'private')
 try{
  mkdirSync(root,{mode:0o700});mkdirSync(privateDir,{mode:0o700})
  const first=consumeOneShotOperatorLease(root,privateDir,approvalId,runId,sha)
  assert.equal(first.oneShotReserved,true)
  assert.throws(()=>consumeOneShotOperatorLease(root,privateDir,approvalId,runId,sha),/OPERATOR_APPROVAL_ALREADY_CONSUMED/)
  assert.throws(()=>consumeOneShotOperatorLease(root,root,approvalId,runId,sha),/PRIVATE_LEASE_DIR_NOT_ISOLATED/)
 }finally{rmSync(tmp,{recursive:true,force:true})}
})
