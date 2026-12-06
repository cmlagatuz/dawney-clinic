// ASTRA-011: fail-closed offline source + external runtime + operator admission.
// This does not launch connected scenarios or attest a real environment.
import {readFileSync,realpathSync,lstatSync,statSync,openSync,writeSync,fsyncSync,closeSync} from 'node:fs'
import {resolve,relative,isAbsolute,dirname,sep} from 'node:path'
import {createHash,createPublicKey,verify} from 'node:crypto'
import {execFileSync} from 'node:child_process'

export const FROZEN='c352ede2ad6e0d829f257cf1474aef504eebb963'
export const FROZEN_TREE='416c539a11bdfb1ba7a905e32b867740e4aecb2f'
export const ORIGIN='https://dawney-rc2-synthetic.supabase.co'
export const ADMISSION_FILES=Object.freeze([
 '.github/workflows/astra011-admission-offline.yml',
 'docs/ASTRA011_RUNTIME_ADMISSION_HANDOFF.md',
 'scripts/ci/connected_admission.mjs',
 'scripts/ci/connected_admission.test.mjs',
 'web/tests/connected/runtime-guard.mjs'
])
const SHA=/^[a-f0-9]{40}$/
const FP=/^[a-f0-9]{64}$/
const fail=(code)=>{throw Error('ASTRA011_BLOCKED: '+code)}
const need=(v,m)=>{if(!v)fail(m)}
const sorted=a=>[...a].sort().join('\n')
function exact(o,ks){need(o!==null&&typeof o==='object'&&!Array.isArray(o)&&sorted(Object.keys(o))===sorted(ks),'UNKNOWN_OR_MISSING_FIELDS')}
function git(root,...args){try{return execFileSync('git',['-c','protocol.allow=never','-c','core.hooksPath=/dev/null',...args],{cwd:root,encoding:'utf8',stdio:['ignore','pipe','pipe'],env:{...process.env,GIT_NO_LAZY_FETCH:'1',GIT_TERMINAL_PROMPT:'0'}}).trim()}catch{fail('GIT_IDENTITY_UNAVAILABLE')}}
export function verifySourceForAdmission(root,sha,tree,packet){
 need(SHA.test(sha)&&SHA.test(tree)&&packet.combinedSha===sha&&packet.webTree===git(root,'rev-parse','HEAD:web'),'PACKET_SOURCE_MISMATCH')
 need(git(root,'rev-parse','HEAD')===sha&&git(root,'rev-parse','HEAD^{tree}')===tree,'CHECKOUT_SOURCE_MISMATCH')
 need(git(root,'rev-parse',FROZEN+'^{tree}')===FROZEN_TREE,'FROZEN_IDENTITY_MISMATCH')
 need(git(root,'merge-base',FROZEN,'HEAD')===FROZEN,'FROZEN_ANCESTRY_MISMATCH')
 const diff=git(root,'diff','--name-only','--no-renames',FROZEN,'HEAD').split('\n').filter(Boolean)
 need(sorted(diff)===sorted(ADMISSION_FILES),'UNREVIEWED_CANDIDATE_PATHS')
 need(git(root,'status','--porcelain=v1','--untracked-files=all')==='','DIRTY_CHECKOUT')
 const unchanged=['web/src','web/package.json','web/package-lock.json','web/index.html','supabase/migrations','scripts/release','scripts/ci/final_identity','web/tests/connected/run.mjs']
 need(git(root,'diff','--name-only',FROZEN,'HEAD','--',...unchanged)==='','HISTORICAL_OR_APPLICATION_DRIFT')
 need(git(root,'ls-tree','-r','HEAD','supabase/migrations').split('\n').filter(Boolean).length===23,'MIGRATION_COUNT_DRIFT')
 for(const path of ADMISSION_FILES){
  const s=git(root,'ls-tree','HEAD','--',path)
  need(/^100644 blob [a-f0-9]{40}\t/.test(s),'ADMISSION_SOURCE_MODE_DRIFT')
 }
 // All parent source paths unchanged, including the original imported twenty.
 return {sha,tree,webTree:packet.webTree,migrations:23,sourceOnly:true}
}
export function parseCanonical(raw){
 need(typeof raw==='string'&&raw.length<=16384,'INVALID_CANONICAL_PACKET')
 let p;try{p=JSON.parse(raw)}catch{fail('INVALID_CANONICAL_PACKET')}
 need(JSON.stringify(p)===raw,'DUPLICATE_OR_NONCANONICAL_JSON')
 return p
}
export function verifyEnvelope(envelope,keyPem,trustedFingerprint){
 exact(envelope,['payload','signature'])
 need(typeof envelope.payload==='string'&&typeof envelope.signature==='string'&&/^[a-f0-9]{128}$/.test(envelope.signature),'MALFORMED_SIGNATURE')
 need(FP.test(trustedFingerprint||''),'UNTRUSTED_SIGNER')
 let key
 try{key=createPublicKey(keyPem)}catch{fail('INVALID_PUBLIC_KEY')}
 need(key.asymmetricKeyType==='ed25519'&&createHash('sha256').update(key.export({type:'spki',format:'der'})).digest('hex')===trustedFingerprint,'UNTRUSTED_SIGNER')
 need(verify(null,Buffer.from(envelope.payload),key,Buffer.from(envelope.signature,'hex')),'SIGNATURE_INVALID')
 return parseCanonical(envelope.payload)
}
function timeBound(p,now){
 need(Number.isSafeInteger(p.issuedAt)&&Number.isSafeInteger(p.expiresAt)&&p.issuedAt<=now&&p.expiresAt>now&&p.expiresAt-p.issuedAt<=1800000,'APPROVAL_STALE')
}
export function validateAdmission({review,runtime,operator},expected,now=Date.now()){
 exact(expected,['sha','tree','webTree','runId'])
 need(SHA.test(expected.sha)&&SHA.test(expected.tree)&&SHA.test(expected.webTree)&&/^[a-z0-9-]{8,32}$/.test(expected.runId),'EXPECTED_SCOPE_INVALID')
 exact(review,['kind','sha','tree','webTree','runId','issuedAt','expiresAt','reviewId','qualificationRun'])
 exact(runtime,['kind','sha','tree','webTree','runId','issuedAt','expiresAt','environmentId','observationDigest','components','networkEvidenceDigest'])
 exact(operator,['kind','sha','tree','webTree','runId','issuedAt','expiresAt','approvalId','environmentId','reviewId','runtimeDigest','allowedScenario','oneShot'])
 for(const p of [review,runtime,operator]){
  need(p.sha===expected.sha&&p.tree===expected.tree&&p.webTree===expected.webTree&&p.runId===expected.runId,'SCOPE_MISMATCH')
  timeBound(p,now)
 }
 need(review.kind==='ASTRA011-INDEPENDENT-SOURCE-v1'&&/^[a-f0-9-]{36}$/.test(review.reviewId)&&Number.isSafeInteger(review.qualificationRun)&&review.qualificationRun>0,'SOURCE_REVIEW_MISSING')
 need(runtime.kind==='ASTRA011-INDEPENDENT-RUNTIME-v1'&&/^[a-z0-9-]{8,64}$/.test(runtime.environmentId)&&FP.test(runtime.observationDigest)&&FP.test(runtime.networkEvidenceDigest),'RUNTIME_ATTESTATION_MISSING')
 exact(runtime.components,['postgres17','migrations23','gotrue','postgrest','storage','mailpit','tls','loopbackDns','denyEgress','chromium','independentCleanup'])
 need(Object.values(runtime.components).every(x=>x===true),'RUNTIME_COMPONENT_MISSING')
 need(operator.kind==='ASTRA011-OWNER-OPERATOR-v1'&&/^[a-f0-9-]{36}$/.test(operator.approvalId)&&operator.reviewId===review.reviewId&&operator.environmentId===runtime.environmentId&&operator.runtimeDigest===createHash('sha256').update(JSON.stringify(runtime)).digest('hex')&&operator.allowedScenario==='isolated-synthetic-28-cases'&&operator.oneShot===true,'OPERATOR_SCOPE_MISMATCH')
 need(review.expiresAt>=operator.issuedAt&&runtime.expiresAt>=operator.issuedAt&&operator.issuedAt>=review.issuedAt&&operator.issuedAt>=runtime.issuedAt,'AUTHORIZATION_ORDER_INVALID')
 // Valid envelopes are necessary but not proof of actual observations.
 return {sourceVerified:true,independentRuntimeClaimsVerified:true,ownerAuthorizedBySignature:true,physicalRuntimeVerified:false,connectedExecuted:false}
}
function privateRead(root,path){
 need(typeof path==='string'&&isAbsolute(path),'PRIVATE_EVIDENCE_PATH_REQUIRED')
 let actual
 try{actual=realpathSync(path)}catch{fail('EVIDENCE_MISSING')}
 const base=realpathSync(root),rel=relative(base,actual)
 need((rel.startsWith('..'+sep)||isAbsolute(rel))&&rel!==''&&actual===path,'EVIDENCE_MUST_BE_EXTERNAL')
 const s=lstatSync(actual),parent=statSync(dirname(actual))
 need(s.isFile()&&!s.isSymbolicLink()&&(s.mode&0o777)===0o600&&s.uid===process.getuid()&&parent.isDirectory()&&(parent.mode&0o077)===0&&parent.uid===process.getuid(),'PRIVATE_EVIDENCE_PERMISSIONS')
 return readFileSync(actual,'utf8')
}
export function validateIndependentObservations(o,expected,now=Date.now()){
 exact(o,['kind','sha','tree','webTree','runId','environmentId','observedAt','postgresMajor','migrationCount',
  'authHealth','postgrestHealth','storageHealth','mailpitHealth','tlsPeerSha256',
  'dnsAnswers','egressDenials','processIsolation','chromiumVersion','cleanupPlanSha256'])
 need(o.kind==='ASTRA011-ISOLATED-OBSERVATIONS-v1'&&o.sha===expected.sha&&
  o.tree===expected.tree&&o.webTree===expected.webTree&&o.runId===expected.runId&&o.environmentId===expected.environmentId,
  'OBSERVATION_SCOPE_MISMATCH')
 need(Number.isSafeInteger(o.observedAt)&&o.observedAt<=now&&now-o.observedAt<300000,
  'STALE_RUNTIME_OBSERVATION')
 need(o.postgresMajor===17&&o.migrationCount===23,'POSTGRES_MIGRATION_OBSERVATION_MISSING')
 for(const name of ['authHealth','postgrestHealth','storageHealth','mailpitHealth']){
  need(o[name]&&typeof o[name]==='object','COMPONENT_OBSERVATION_MISSING')
  exact(o[name],['status','localPort','observedAt'])
  need(o[name].status==='healthy'&&Number.isInteger(o[name].localPort)&&o[name].localPort>0&&
   o[name].localPort<65536&&Number.isSafeInteger(o[name].observedAt)&&
   o[name].observedAt<=now&&now-o[name].observedAt<300000,'COMPONENT_OBSERVATION_MISSING')
 }
 need(FP.test(o.tlsPeerSha256)&&FP.test(o.cleanupPlanSha256)&&
  Array.isArray(o.dnsAnswers)&&o.dnsAnswers.length>0&&
  o.dnsAnswers.every(x=>x==='127.0.0.1'||x==='::1'),
  'LOCAL_TLS_DNS_OBSERVATION_MISSING')
 exact(o.egressDenials,['ipv4','ipv6','dns','proxy','metadata'])
 need(Object.values(o.egressDenials).every(x=>x==='denied'),'EGRESS_DENIAL_NOT_OBSERVED')
 need(o.processIsolation==='dedicated-disposable-sandbox'&&
  typeof o.chromiumVersion==='string'&&/^Chromium [0-9]+/.test(o.chromiumVersion),
  'PROCESS_ISOLATION_NOT_OBSERVED')
 return {independentMeasurementsStructured:true,liveMeasurementsVerifiedHere:false}
}

export function validateIndependentNetworkEvidence(n,expected,now=Date.now()){
 exact(n,['kind','sha','tree','webTree','runId','environmentId','observedAt','dnsAlias',
  'ipv4Denied','ipv6Denied','dnsDenied','proxyDenied','metadataDenied',
  'firewallRulesSha256','isolatedNamespaceId'])
 need(n.kind==='ASTRA011-NETWORK-EGRESS-v1'&&n.sha===expected.sha&&
  n.tree===expected.tree&&n.webTree===expected.webTree&&n.runId===expected.runId&&
  n.environmentId===expected.environmentId,'NETWORK_SCOPE_MISMATCH')
 need(Number.isSafeInteger(n.observedAt)&&n.observedAt<=now&&now-n.observedAt<300000,
  'STALE_NETWORK_OBSERVATION')
 need(n.dnsAlias==='dawney-rc2-synthetic.supabase.co'&&
  [n.ipv4Denied,n.ipv6Denied,n.dnsDenied,n.proxyDenied,n.metadataDenied].every(v=>v===true)&&
  FP.test(n.firewallRulesSha256)&&/^[a-z0-9-]{8,64}$/.test(n.isolatedNamespaceId),
  'NETWORK_ISOLATION_EVIDENCE_MISSING')
 return {independentNetworkEvidenceStructured:true,liveNetworkVerifiedHere:false}
}

export function verifyAdmissionFromPrivateFiles(root,packet,paths,fingerprints,approvedEnvironmentId){
 exact(paths,['review','reviewKey','runtime','runtimeKey','operator','operatorKey','observations','network'])
 exact(fingerprints,['review','runtime','operator'])
 need(new Set(Object.values(fingerprints)).size===3,'INDEPENDENT_SIGNERS_REQUIRED')
 const evidence={}
 for(const name of ['review','runtime','operator']){
  const env=parseCanonical(privateRead(root,paths[name]))
  evidence[name]=verifyEnvelope(env,privateRead(root,paths[name+'Key']),fingerprints[name])
 }
 const expected={sha:packet.combinedSha,tree:git(root,'rev-parse','HEAD^{tree}'),webTree:packet.webTree,runId:packet.runId}
 const source=verifySourceForAdmission(root,expected.sha,expected.tree,packet)
 const proof=validateAdmission(evidence,expected)
 need(evidence.runtime.environmentId===approvedEnvironmentId,'UNAPPROVED_RUNTIME_ENVIRONMENT')
 const rawObservations=privateRead(root,paths.observations)
 need(createHash('sha256').update(rawObservations).digest('hex')===evidence.runtime.observationDigest,'RUNTIME_OBSERVATION_DIGEST_MISMATCH')
 validateIndependentObservations(parseCanonical(rawObservations),{...expected,environmentId:evidence.runtime.environmentId})
 const rawNetwork=privateRead(root,paths.network)
 need(createHash('sha256').update(rawNetwork).digest('hex')===evidence.runtime.networkEvidenceDigest,'NETWORK_EVIDENCE_DIGEST_MISMATCH')
 validateIndependentNetworkEvidence(parseCanonical(rawNetwork),{...expected,environmentId:evidence.runtime.environmentId})
 return {...proof,...source,operatorApprovalId:evidence.operator.approvalId,admissionBinding:'signed-scope-only',physicalRuntimeVerified:false}
}
export function validateExternalTrustRoot(trust,expected,now=Date.now()){
 exact(trust,['kind','candidateSha','candidateTree','runId','environmentId',
  'sourceKeyFp','runtimeKeyFp','operatorKeyFp','expiresAt'])
 need(trust.kind==='ASTRA011-EXTERNAL-TRUST-v1'&&trust.candidateSha===expected.sha&&
  trust.candidateTree===expected.tree&&trust.runId===expected.runId&&
  /^[a-z0-9-]{8,64}$/.test(trust.environmentId),'EXTERNAL_TRUST_SCOPE_MISMATCH')
 need(Number.isSafeInteger(trust.expiresAt)&&trust.expiresAt>now&&
  trust.expiresAt-now<=86400000,'EXTERNAL_TRUST_EXPIRED')
 const pins=[trust.sourceKeyFp,trust.runtimeKeyFp,trust.operatorKeyFp]
 need(pins.every(x=>FP.test(x))&&new Set(pins).size===3,'EXTERNAL_TRUST_SIGNERS_INVALID')
 return {review:trust.sourceKeyFp,runtime:trust.runtimeKeyFp,operator:trust.operatorKeyFp,
  environmentId:trust.environmentId}
}
export function loadExternallyInstalledTrust(root,path,expected){
 need(typeof process.getuid==='function'&&process.getuid()!==0,'RUNNER_MUST_BE_NONROOT')
 need(typeof path==='string'&&isAbsolute(path),'EXTERNAL_TRUST_ROOT_REQUIRED')
 let real
 try{real=realpathSync(path)}catch{fail('EXTERNAL_TRUST_ROOT_UNAVAILABLE')}
 const rel=relative(realpathSync(root),real)
 need(real===path&&(rel.startsWith('..'+sep)||isAbsolute(rel)),
  'EXTERNAL_TRUST_ROOT_MUST_BE_OUTSIDE_CHECKOUT')
 const st=lstatSync(real),parent=statSync(dirname(real))
 need(st.isFile()&&!st.isSymbolicLink()&&st.uid===0&&(st.mode&0o222)===0&&
  parent.isDirectory()&&parent.uid===0&&(parent.mode&0o022)===0,
  'EXTERNAL_TRUST_ROOT_NOT_OS_PROTECTED')
 return validateExternalTrustRoot(parseCanonical(readFileSync(real,'utf8')),expected)
}

export function consumeOneShotOperatorLease(root,leaseDir,approvalId,runId,candidateSha){
 need(/^[a-f0-9-]{36}$/.test(approvalId)&&/^[a-z0-9-]{8,32}$/.test(runId)&&SHA.test(candidateSha),
  'LEASE_SCOPE_INVALID')
 need(typeof leaseDir==='string'&&isAbsolute(leaseDir),'PRIVATE_LEASE_DIR_REQUIRED')
 let dir
 try{dir=realpathSync(leaseDir)}catch{fail('PRIVATE_LEASE_DIR_UNAVAILABLE')}
 const rel=relative(realpathSync(root),dir),st=lstatSync(dir)
 need(dir===leaseDir&&(rel.startsWith('..'+sep)||isAbsolute(rel))&&st.isDirectory()&&
  !st.isSymbolicLink()&&st.uid===process.getuid()&&(st.mode&0o777)===0o700,
  'PRIVATE_LEASE_DIR_NOT_ISOLATED')
 const leaseHash=createHash('sha256').update([approvalId,runId,candidateSha].join(':')).digest('hex')
 const file=resolve(dir,'admission-'+leaseHash+'.consumed')
 let fd
 try{fd=openSync(file,'wx',0o600)}catch{fail('OPERATOR_APPROVAL_ALREADY_CONSUMED')}
 try{
  writeSync(fd,JSON.stringify({approvalId,runId,candidateSha,consumedAt:Date.now()}))
  fsyncSync(fd)
 }finally{closeSync(fd)}
 return {oneShotReserved:true}
}

export function requireConnectedAdmission(root,packet){
 const loc={
  review:process.env.DAWNEY_ADMISSION_SOURCE_PACKET,
  reviewKey:process.env.DAWNEY_ADMISSION_SOURCE_KEY,
  runtime:process.env.DAWNEY_ADMISSION_RUNTIME_PACKET,
  runtimeKey:process.env.DAWNEY_ADMISSION_RUNTIME_KEY,
  operator:process.env.DAWNEY_ADMISSION_OPERATOR_PACKET,
  operatorKey:process.env.DAWNEY_ADMISSION_OPERATOR_KEY,
  observations:process.env.DAWNEY_ADMISSION_OBSERVATIONS,
  network:process.env.DAWNEY_ADMISSION_NETWORK_EVIDENCE
 }
 const expected={sha:packet.combinedSha,tree:git(root,'rev-parse','HEAD^{tree}'),
  runId:packet.runId}
 // Trust enrollment is done by a *different root operator* on a non-root
 // disposable runner. Environment variables cannot enroll or replace keys.
 const trust=loadExternallyInstalledTrust(root,process.env.DAWNEY_ADMISSION_TRUST_ROOT,expected)
 const proof=verifyAdmissionFromPrivateFiles(root,packet,loc,{
  review:trust.review,runtime:trust.runtime,operator:trust.operator
 },trust.environmentId)
 consumeOneShotOperatorLease(root,process.env.DAWNEY_ADMISSION_LEASE_DIR,
  proof.operatorApprovalId,packet.runId,packet.combinedSha)
 return {...proof,operatorApprovalId:undefined,oneShotReserved:true}
}
