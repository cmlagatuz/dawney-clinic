import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync,mkdirSync,writeFileSync,readFileSync,renameSync,symlinkSync,rmSync,chmodSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {generateKeyPairSync,sign,createHash} from 'node:crypto'
import {
 readAnchoredFile,verifyRootAncestryStats,verifyRootManagedSocket,assertSocketUnchanged,
 validateQualificationPolicy,validateAuthenticatedQualification,validateQualificationTrust,
 validateCollectorAttestation,parseCanonicalEvidence,REQUIRED_QUALIFICATION_CONTEXTS,digest
} from './admission_security.mjs'
import {verifyEnvelope,consumeOneShotOperatorLease} from './connected_admission.mjs'

const now=Date.now()
const expected={sha:'a'.repeat(40),tree:'b'.repeat(40),webTree:'c'.repeat(40),runId:'synthetic-b1-test'}
const {sha,tree,runId}=expected
const narrow={sha,tree,runId}
const sourceTrust={review:'d'.repeat(64),runtime:'e'.repeat(64),operator:'f'.repeat(64)}
const historical={
 rc2:['8bb23dd31a516c16bc3e6544a25ef0cf9bb7403b','672bd8dbb97bf92c6c4b74c41dbeba3bcb541fa7'],
 diagnostic26:['b0b3c8a974694d7ca851fb5a71cfc6cc296f4df7','d47d26ed4fe9d0c6f1ada30c6e53df7e9cbd095f']
}
const policy=()=>({kind:'ASTRA012-EXTERNAL-QUALIFICATION-POLICY-v1',
 repository:'cmlagatuz/dawney-clinic',sha:expected.sha,tree:expected.tree,runId:expected.runId,
 jobs:REQUIRED_QUALIFICATION_CONTEXTS.map((c,i)=>({
  context:c.id,sourceSha:c.scope==='candidate'?expected.sha:historical[c.scope][0],
  sourceTree:c.scope==='candidate'?expected.tree:historical[c.scope][1],
  workflowId:4000+i,workflowPath:'.github/workflows/synthetic-b1-ci.yml',
  workflowName:'synthetic security qualification',jobName:'synthetic test job',stepName:'Run exact native tests',
  runId:2000+i,runAttempt:1,jobId:3000+i,
  tests:c.tests??25,pass:c.pass??25,fail:c.fail,skipped:0
 }))})
const report=(p=policy())=>({
 kind:'ASTRA012-GITHUB-API-EVIDENCE-v1',repository:p.repository,sha:p.sha,tree:p.tree,runId:p.runId,
 collectedAt:now-1000,jobs:p.jobs.map(j=>{
 const stamp=new Date(now-3000).toISOString()
 const log=(['python62','b1-reservation10','b1-collector6'].includes(j.context)?`Ran ${j.tests} tests in 0.001s\nOK\n`:`# tests ${j.tests}\n# pass ${j.pass}\n# fail ${j.fail}\n# skipped 0\n`)+
  (j.context==='mixed39'?'not ok 33 - all callable scenarios have closed diagnostic stages and reject foreign stages\n    28 !== 26\n':'')+
  (['frozen314','historical39'].includes(j.context)?
   'ASTRA012_IMMUTABLE_WORKTREE '+j.context+' '+j.sourceSha+' '+j.sourceTree+'\n':'')
 return {context:j.context,commit:{sha:j.sourceSha,tree:j.sourceTree},
   log,logSha256:digest(log),
   run:{id:j.runId,workflow_id:j.workflowId,path:'cmlagatuz/dawney-clinic/'+j.workflowPath+'@refs/pull/999/head',
    name:j.workflowName,head_sha:expected.sha,run_attempt:j.runAttempt,event:'pull_request',
    status:'completed',conclusion:'success',created_at:stamp,updated_at:stamp},
   job:{id:j.jobId,run_id:j.runId,head_sha:expected.sha,
    workflow_name:j.workflowName,name:j.jobName,status:'completed',conclusion:'success',
    steps:[{name:j.stepName,status:'completed',conclusion:'success'}]}}
 })})
const validate=(p=policy(),e=report(p))=>validateAuthenticatedQualification(e,p,expected,now)
test('offline synthetic 17 exact qualification contexts including historical, current, mixed and PG17 are accepted structurally',()=>{
 const p=policy(),e=report(p)
 assert.equal(REQUIRED_QUALIFICATION_CONTEXTS.length,17)
 assert.equal(validate(p,e).connectedExecuted,false)
})
test('wrong candidate SHA, tree and unrelated job always BLOCK',()=>{
 for(const change of [
  x=>x.sha='f'.repeat(40),x=>x.jobs[0].commit.tree='f'.repeat(40),
  x=>x.jobs[1].job.id=3,x=>x.jobs[2].run.workflow_id=1,
  x=>x.jobs[3].run.head_sha='f'.repeat(40),
  x=>x.jobs[4].job.conclusion='skipped',x=>x.jobs[5].job.steps[0].conclusion='failure',
  x=>x.jobs[6].run.path='foreign/repo/.github/workflows/a.yml@refs/main',
 ]){
  const p=policy(),e=report(p);change(e)
  assert.throws(()=>validate(p,e),/ASTRA012_BLOCKED/)
 }
})
test('missing job, substitution, skipped test, wrong exact counts and altered log all STOP',()=>{
 for(const change of [
  e=>e.jobs.pop(),e=>e.jobs[0].context='other',
  e=>e.jobs[0].log='# pass 999\n',e=>e.jobs[1].logSha256='f'.repeat(64),
  e=>e.jobs[2].run.conclusion='failure',e=>e.jobs[3].job.status='queued',
  e=>e.jobs[4].run.run_attempt=3,e=>e.jobs[5].commit.sha='f'.repeat(40),
  e=>e.jobs.find(x=>x.context==='mixed39').log='# tests 39\n# pass 39\n# fail 0\n# skipped 0',
 ]){
  const p=policy(),e=report(p);change(e)
  assert.throws(()=>validate(p,e),/ASTRA012_BLOCKED/)
 }
})
test('stale evidence, duplicate job or missing historical context BLOCK',()=>{
 const p=policy(),e=report(p)
 e.collectedAt=now-600000
 assert.throws(()=>validate(p,e),/QUALIFICATION_SNAPSHOT_STALE/)
 e.collectedAt=now
 p.jobs[0].runId=p.jobs[1].runId
 assert.throws(()=>validate(p,e),/QUALIFICATION_GITHUB_RUN_JOB_MISMATCH/)
 p.jobs.splice(2,1)
 assert.throws(()=>validate(p,e),/QUALIFICATION_POLICY_INCOMPLETE/)
 // Same native negative suite: distinguish the GitHub execution SHA from
 // the immutable detached historical source SHA/tree without hiding either.
 const p2=policy(),e2=report(p2)
 const frozen=e2.jobs.find(x=>x.context==='frozen314')
 assert.equal(frozen.run.head_sha,expected.sha)
 assert.notEqual(frozen.commit.sha,expected.sha)
 assert.equal(validate(p2,e2).offline,true)
 frozen.run.head_sha=frozen.commit.sha
 assert.throws(()=>validate(p2,e2),/QUALIFICATION_GITHUB_RUN_JOB_MISMATCH/)
 frozen.run.head_sha=expected.sha
 frozen.log=frozen.log.replace('ASTRA012_IMMUTABLE_WORKTREE','MISSING_WORKTREE')
 frozen.logSha256=digest(frozen.log)
 assert.throws(()=>validate(p2,e2),/QUALIFICATION_HISTORICAL_WORKTREE_UNBOUND/)
})
test('role-enrolled collector key cannot be source reviewer runtime attestor or owner key',()=>{
 const trust={kind:'ASTRA012-EXTERNAL-GITHUB-COLLECTOR-TRUST-v1',
  ...narrow,collectorKeyFp:'1'.repeat(64),collectorId:'collector-b1',
  policySha256:'2'.repeat(64),snapshotSha256:'3'.repeat(64),expiresAt:now+600000}
 assert.equal(validateQualificationTrust(trust,expected,sourceTrust,now).collectorId,'collector-b1')
 for(const role of ['review','runtime','operator']){
  assert.throws(()=>validateQualificationTrust({...trust,collectorKeyFp:sourceTrust[role]},expected,sourceTrust,now),/QUALIFICATION_COLLECTOR_ENROLLMENT_INVALID/)
 }
 assert.throws(()=>validateQualificationTrust({...trust,tree:'a'.repeat(40)},expected,sourceTrust,now),/QUALIFICATION_COLLECTOR_ENROLLMENT_INVALID/)
})
test('offline pinned Ed25519 collector signature binds hashes and exact source, without a real operator signing',()=>{
 const {privateKey,publicKey}=generateKeyPairSync('ed25519')
 const fp=digest(publicKey.export({type:'spki',format:'der'}))
 const p=policy(),e=report(p)
 const trust={kind:'ASTRA012-EXTERNAL-GITHUB-COLLECTOR-TRUST-v1',
  ...narrow,collectorKeyFp:fp,collectorId:'collector-b1',
  policySha256:digest(JSON.stringify(p)),snapshotSha256:digest(JSON.stringify(e)),expiresAt:now+600000}
 const att={kind:'ASTRA012-GITHUB-COLLECTOR-ATTESTATION-v1',...narrow,
  collectorId:'collector-b1',policySha256:trust.policySha256,snapshotSha256:trust.snapshotSha256,
  issuedAt:now-2000,expiresAt:now+600000}
 const key=publicKey.export({type:'spki',format:'pem'})
 const envelope={payload:JSON.stringify(att),
   signature:sign(null,Buffer.from(JSON.stringify(att)),privateKey).toString('hex')}
 assert.equal(validateCollectorAttestation(verifyEnvelope(envelope,key,fp),trust,expected,now),true)
 assert.equal(validate(p,e).offline,true)
 assert.throws(()=>validateCollectorAttestation({...att,snapshotSha256:'f'.repeat(64)},trust,expected,now),/QUALIFICATION_COLLECTOR_SIGNATURE_SCOPE/)
 const corrupt={...envelope,signature:'f'.repeat(128)}
 assert.throws(()=>verifyEnvelope(corrupt,key,fp),/SIGNATURE_INVALID/)
})
test('canonical full transcript rejects duplicate keys or modified body',()=>{
 const doc=JSON.stringify(report())
 assert.deepEqual(parseCanonicalEvidence(doc),JSON.parse(doc))
 assert.throws(()=>parseCanonicalEvidence('{"a":1,"a":2}'),/QUALIFICATION_EVIDENCE_NONCANONICAL/)
})
test('OS trust ancestry denies writable ancestor and foreign owner by inspection',()=>{
 const valid={uid:0,mode:0o40755,isDirectory:()=>true}
 assert.equal(verifyRootAncestryStats([valid,valid]),true)
 assert.throws(()=>verifyRootAncestryStats([valid,{...valid,mode:0o40777}]),/UNTRUSTED_ANCESTOR_CUSTODY/)
 assert.throws(()=>verifyRootAncestryStats([valid,{...valid,uid:1000}]),/UNTRUSTED_ANCESTOR_CUSTODY/)
})
test('descriptor-anchored private file read rejects symlink, intermediate swap and leaf replacement',()=>{
 const tmp=mkdtempSync(join(tmpdir(),'astra012-b1-'))
 const source=join(tmp,'source'),secret=join(tmp,'secret')
 try{
  mkdirSync(source,{mode:0o700});mkdirSync(secret,{mode:0o700})
  const original=join(secret,'packet.json')
  writeFileSync(original,'{"kind":"offline"}',{mode:0o600})
  assert.equal(readAnchoredFile(source,original,{custody:'private'}),'{"kind":"offline"}')
  const alt=join(secret,'other.json')
  writeFileSync(alt,'{"kind":"substitute"}',{mode:0o600})
  assert.throws(()=>readAnchoredFile(source,original,{custody:'private',
   afterDirectories:()=>renameSync(alt,original)}),/EXTERNAL_FILE_REPLACED/)
  const alias=join(secret,'alias.json');symlinkSync(original,alias)
  assert.throws(()=>readAnchoredFile(source,alias,{custody:'private'}),/EXTERNAL_FILE_INVALID/)
  const nested=join(tmp,'aliasdir');symlinkSync(secret,nested,'dir')
  assert.throws(()=>readAnchoredFile(source,join(nested,'packet.json'),{custody:'private'}),/EXTERNAL_PATH_OPEN_OR_RACE_FAILED/)
  assert.throws(()=>readAnchoredFile(source,join(source,'missing'),{custody:'private'}),/EXTERNAL_PATH_INSIDE_CHECKOUT/)
  assert.throws(()=>readAnchoredFile(source,original,{custody:'trust'}),/UNTRUSTED_ANCESTOR_CUSTODY/)
 }finally{rmSync(tmp,{recursive:true,force:true})}
})
test('runner-owned lease and untrusted socket cannot authorize admission',()=>{
 assert.throws(()=>consumeOneShotOperatorLease(),/PRIVILEGED_RESERVATION_SERVICE_REQUIRED/)
 assert.throws(()=>verifyRootManagedSocket(process.cwd(),'/tmp/untrusted.sock'),/UNTRUSTED_ANCESTOR_CUSTODY/)
})
