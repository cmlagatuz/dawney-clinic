// ASTRA-012 B1: independently pinned filesystem custody and offline GitHub evidence.
// No network use, provisioning, signing, or connected scenario execution.
import {constants as C,openSync,closeSync,fstatSync,lstatSync,readFileSync} from 'node:fs'
import {resolve,relative,isAbsolute,sep,dirname} from 'node:path'
import {createHash} from 'node:crypto'
const H=/^[0-9a-f]{40}$/,D=/^[0-9a-f]{64}$/
const deny=s=>{throw Error('ASTRA012_BLOCKED: '+s)}
const must=(v,s)=>{if(!v)deny(s)}
const keys=(obj,fields)=>must(obj&&typeof obj==='object'&&!Array.isArray(obj)&&Object.keys(obj).sort().join('|')===fields.sort().join('|'),'UNKNOWN_EVIDENCE_FIELDS')
export const digest=x=>createHash('sha256').update(x).digest('hex')
const equalStat=(a,b)=>a.dev===b.dev&&a.ino===b.ino&&a.uid===b.uid&&a.mode===b.mode
const rootDir=s=>must(s.isDirectory()&&s.uid===0&&(s.mode&0o022)===0,'UNTRUSTED_ANCESTOR_CUSTODY')
export function verifyRootAncestryStats(stats){
 must(Array.isArray(stats)&&stats.length>=2,'UNTRUSTED_ANCESTOR_CUSTODY')
 for(const x of stats)rootDir(x)
 return true
}
function outside(root,path){
 must(typeof path==='string'&&isAbsolute(path)&&path===resolve(path)&&!path.includes('\0'),'EXTERNAL_ABSOLUTE_PATH_REQUIRED')
 const base=resolve(root),rel=relative(base,path)
 must(rel!==''&&(rel.startsWith('..'+sep)||rel==='..'||isAbsolute(rel)),'EXTERNAL_PATH_INSIDE_CHECKOUT')
}
// Linux O_NOFOLLOW/openat via /proc/self/fd anchor; every component is opened from an
// already held parent descriptor, never followed through an attacker-chosen symlink.
// The pathname inode is rechecked before returning to reject concurrent rename/swap.
export function readAnchoredFile(root,path,{custody='private',maxBytes=16*1024*1024,afterDirectories}={}){
 outside(root,path)
 must(process.platform==='linux','LINUX_OPENAT_REQUIRED')
 const original=lstatSync(path)
 must(original.isFile()&&!original.isSymbolicLink(),'EXTERNAL_FILE_INVALID')
 const seg=path.split('/').filter(Boolean)
 must(seg.length>0&&seg.every(x=>x!=='.'&&x!=='..'),'EXTERNAL_ABSOLUTE_PATH_REQUIRED')
 const flags=C.O_RDONLY|C.O_DIRECTORY|C.O_NOFOLLOW
 const fds=[]
 const chain=[]
 let fileFd
 try{
  let dirFd=openSync('/',flags);fds.push(dirFd)
  let parentPath='/'
  let parentStat=fstatSync(dirFd)
  if(custody==='trust')rootDir(parentStat)
  chain.push([parentPath,parentStat])
  for(const component of seg.slice(0,-1)){
   dirFd=openSync('/proc/self/fd/'+dirFd+'/'+component,flags)
   fds.push(dirFd)
   parentPath=resolve(parentPath,component)
   parentStat=fstatSync(dirFd)
   must(parentStat.isDirectory(),'EXTERNAL_PATH_NOT_DIRECTORY')
   if(custody==='trust')rootDir(parentStat)
   chain.push([parentPath,parentStat])
  }
  if(typeof afterDirectories==='function')afterDirectories() // offline race fixture only
  fileFd=openSync('/proc/self/fd/'+dirFd+'/'+seg.at(-1),C.O_RDONLY|C.O_NOFOLLOW)
  const st=fstatSync(fileFd)
  must(st.isFile()&&st.size<=maxBytes&&equalStat(st,original),'EXTERNAL_FILE_REPLACED')
  if(custody==='trust')must(st.uid===0&&(st.mode&0o222)===0,'EXTERNAL_TRUST_NOT_PROTECTED')
  else {
   must(st.uid===process.getuid()&&(st.mode&0o777)===0o600,'PRIVATE_EVIDENCE_PERMISSIONS')
   must(parentStat.uid===process.getuid()&&(parentStat.mode&0o777)===0o700,'PRIVATE_EVIDENCE_PERMISSIONS')
  }
  for(const [p,s] of chain)must(equalStat(lstatSync(p),s),'EXTERNAL_ANCESTOR_REPLACED')
  must(equalStat(lstatSync(path),st),'EXTERNAL_FILE_REPLACED')
  const data=readFileSync(fileFd,{encoding:'utf8'})
  must(Buffer.byteLength(data)<=maxBytes,'EXTERNAL_FILE_TOO_LARGE')
  return data
 }catch(e){
  if(String(e?.message||'').startsWith('ASTRA012_BLOCKED:'))throw e
  deny('EXTERNAL_PATH_OPEN_OR_RACE_FAILED')
 }finally{
  if(fileFd!==undefined)closeSync(fileFd)
  for(const fd of fds.reverse())closeSync(fd)
 }
}
export function verifyRootManagedSocket(root,path){
 outside(root,path)
 must(process.platform==='linux','LINUX_SOCKET_REQUIRED')
 const ancestors=[]
 for(let p=dirname(path);;p=dirname(p)){
  const st=lstatSync(p);ancestors.push(st)
  if(p==='/')break
 }
 verifyRootAncestryStats(ancestors)
 const socket=lstatSync(path)
 must(socket.isSocket()&&socket.uid===0&&(socket.mode&0o002)===0,'UNTRUSTED_RESERVATION_SOCKET')
 return {dev:socket.dev,ino:socket.ino}
}
export function assertSocketUnchanged(path,original){
 const current=lstatSync(path)
 must(current.isSocket()&&current.uid===0&&current.dev===original.dev&&current.ino===original.ino,'RESERVATION_SOCKET_CHANGED')
}
const contexts=Object.freeze([
 ['current342',342,342,0,'candidate'],['release9',9,9,0,'candidate'],
 ['frozen314',314,314,0,'rc2'],['admission40',40,40,0,'candidate'],
 ['qualification31',31,31,0,'candidate'],['controller14',14,14,0,'candidate'],
 ['python62',62,62,0,'candidate'],['cloud37',37,37,0,'candidate'],['gate13',13,13,0,'candidate'],
 ['historical39',39,39,0,'diagnostic26'],
 ['current28',28,28,0,'candidate'],
 ['mixed39',39,38,1,'candidate'],['pg17recovery8',8,8,0,'candidate'],
 ['recovery8',8,8,0,'candidate'],
 ['b1-node10',10,10,0,'candidate'],['b1-reservation10',10,10,0,'candidate'],
 ['b1-collector6',6,6,0,'candidate']
])
export const REQUIRED_QUALIFICATION_CONTEXTS=Object.freeze(contexts.map(([id,tests,pass,fail,scope])=>Object.freeze({id,tests,pass,fail,scope})))
const historical=Object.freeze({
 rc2:'8bb23dd31a516c16bc3e6544a25ef0cf9bb7403b',
 diagnostic26:'b0b3c8a974694d7ca851fb5a71cfc6cc296f4df7'
})
const after=(date,now)=>{const t=Date.parse(date);return Number.isFinite(t)&&t<=now&&t>0}
export function validateQualificationPolicy(policy,expected){
 keys(policy,['kind','repository','sha','tree','runId','jobs'])
 must(policy.kind==='ASTRA012-EXTERNAL-QUALIFICATION-POLICY-v1'&&
  policy.repository==='cmlagatuz/dawney-clinic'&&policy.sha===expected.sha&&
  policy.tree===expected.tree&&policy.runId===expected.runId,'QUALIFICATION_POLICY_SCOPE')
 must(Array.isArray(policy.jobs)&&policy.jobs.length===contexts.length,'QUALIFICATION_POLICY_INCOMPLETE')
 for(let i=0;i<contexts.length;i++){
  const req=REQUIRED_QUALIFICATION_CONTEXTS[i],p=policy.jobs[i]
  keys(p,['context','sourceSha','sourceTree','workflowId','workflowPath','workflowName','jobName','stepName','runId','runAttempt','jobId','tests','pass','fail','skipped'])
  must(p.context===req.id&&p.sourceSha===(req.scope==='candidate'?expected.sha:historical[req.scope])&&
   p.sourceTree===(req.scope==='candidate'?expected.tree:req.scope==='rc2'?'672bd8dbb97bf92c6c4b74c41dbeba3bcb541fa7':'d47d26ed4fe9d0c6f1ada30c6e53df7e9cbd095f')&&p.tests===req.tests&&p.pass===req.pass&&p.fail===req.fail&&p.skipped===0,
   'QUALIFICATION_CONTEXT_OR_COUNTS')
  must(Number.isSafeInteger(p.workflowId)&&p.workflowId>0&&
   /^\.github\/workflows\/[a-z0-9-]+\.ya?ml$/.test(p.workflowPath)&&
   typeof p.workflowName==='string'&&p.workflowName.length>=5&&p.workflowName.length<150&&
   typeof p.jobName==='string'&&p.jobName.length>=3&&p.jobName.length<150&&
   typeof p.stepName==='string'&&p.stepName.length>=3&&p.stepName.length<150&&
   Number.isSafeInteger(p.runId)&&p.runId>0&&
   Number.isSafeInteger(p.runAttempt)&&p.runAttempt>0&&
   Number.isSafeInteger(p.jobId)&&p.jobId>0,'QUALIFICATION_JOB_PIN_REQUIRED')
 }
 const distinct=policy.jobs.map(p=>[p.sourceSha,p.workflowId,p.runId,p.jobId,p.stepName].join(':'))
 must(new Set(distinct).size===distinct.length,'QUALIFICATION_DUPLICATE_JOB_CONTEXT')
 return true
}
function tapSummary(log,expected){
 must(typeof log==='string'&&log.length>0&&Buffer.byteLength(log)<=8*1024*1024,'QUALIFICATION_LOG_MISSING')
 const line=log.split('\n').map(x=>x.replace(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d+Z\s+/,'').replace(/\x1b\[[0-9;]*m/g,''))
 if(['python62','b1-reservation10','b1-collector6'].includes(expected.context)){
  const count=expected.tests
  must(line.some(x=>new RegExp('^Ran '+count+' tests in [0-9.]+s$').test(x))&&line.some(x=>x==='OK'),
    'QUALIFICATION_PYTHON_UNITTEST_UNCORROBORATED')
  return
 }
 let found=false
 for(let i=0;i<line.length;i++){
  if(!/^# tests \d+$/.test(line[i]))continue
  const part=line.slice(i,i+12)
  const counts={}
  for(const l of part){const m=l.match(/^# (tests|pass|fail|skipped) (\d+)$/);if(m)counts[m[1]]=Number(m[2])}
  if(counts.tests===expected.tests&&counts.pass===expected.pass&&counts.fail===expected.fail&&counts.skipped===0)found=true
 }
 must(found,'QUALIFICATION_TAP_RESULT_UNCORROBORATED')
 if(expected.context==='mixed39')must(log.includes('28 !== 26')&&log.includes('not ok 33'),'HISTORICAL_DISCREPANCY_NOT_REPRODUCED')
}
export function validateAuthenticatedQualification(snapshot,policy,expected,now=Date.now()){
 validateQualificationPolicy(policy,expected)
 keys(snapshot,['kind','repository','sha','tree','runId','collectedAt','jobs'])
 must(snapshot.kind==='ASTRA012-GITHUB-API-EVIDENCE-v1'&&
  snapshot.repository===policy.repository&&snapshot.sha===expected.sha&&
  snapshot.tree===expected.tree&&snapshot.runId===expected.runId&&
  Number.isSafeInteger(snapshot.collectedAt)&&snapshot.collectedAt<=now&&
  now-snapshot.collectedAt<300000,'QUALIFICATION_SNAPSHOT_STALE_OR_UNRELATED')
 must(Array.isArray(snapshot.jobs)&&snapshot.jobs.length===policy.jobs.length,'QUALIFICATION_MISSING_JOB')
 for(let i=0;i<policy.jobs.length;i++){
  const p=policy.jobs[i],j=snapshot.jobs[i]
  keys(j,['context','run','job','commit','log','logSha256'])
  must(j.context===p.context&&D.test(j.logSha256)&&digest(j.log)===j.logSha256,'QUALIFICATION_CONTEXT_OR_LOG_DIGEST')
  keys(j.commit,['sha','tree'])
  must(j.commit.sha===p.sourceSha&&j.commit.tree===p.sourceTree,'QUALIFICATION_COMMIT_TREE_MISMATCH')
  const run=j.run,job=j.job
  keys(run,['id','workflow_id','path','name','head_sha','run_attempt','event','status','conclusion','created_at','updated_at'])
  keys(job,['id','run_id','head_sha','workflow_name','name','status','conclusion','steps'])
  must(run.id===p.runId&&run.workflow_id===p.workflowId&&run.name===p.workflowName&&
   typeof run.path==='string'&&run.path.includes('/'+p.workflowPath+'@')&&
   run.head_sha===expected.sha&&run.run_attempt===p.runAttempt&&
   ['pull_request','push','workflow_dispatch'].includes(run.event)&&
   run.status==='completed'&&run.conclusion==='success'&&
   after(run.created_at,now)&&after(run.updated_at,now)&&
   job.id===p.jobId&&job.run_id===p.runId&&job.head_sha===expected.sha&&
   job.workflow_name===p.workflowName&&job.name===p.jobName&&
   job.status==='completed'&&job.conclusion==='success'&&
   Array.isArray(job.steps)&&job.steps.some(s=>s.name===p.stepName&&s.status==='completed'&&s.conclusion==='success'),
   'QUALIFICATION_GITHUB_RUN_JOB_MISMATCH')
  if(p.sourceSha===expected.sha)must(now-Date.parse(run.updated_at)<86400000,'QUALIFICATION_CURRENT_RUN_STALE')
  // GitHub runs the historical frozen source from a detached worktree on the
  // current candidate workflow HEAD. Bind BOTH GitHub execution SHA and exact
  // historical source SHA/tree; they must never be conflated.
  if(p.sourceSha!==expected.sha)must(j.log.includes(
   'ASTRA012_IMMUTABLE_WORKTREE '+p.context+' '+p.sourceSha+' '+p.sourceTree),
   'QUALIFICATION_HISTORICAL_WORKTREE_UNBOUND')
  tapSummary(j.log,p)
 }
 return {independentlySignedGitHubEvidenceValidated:true,offline:true,connectedExecuted:false}
}

export function validateQualificationTrust(trust,expected,sourceTrust,now=Date.now()){
 keys(trust,['kind','sha','tree','runId','collectorKeyFp','collectorId','policySha256','snapshotSha256','expiresAt'])
 must(trust.kind==='ASTRA012-EXTERNAL-GITHUB-COLLECTOR-TRUST-v1'&&
  trust.sha===expected.sha&&trust.tree===expected.tree&&trust.runId===expected.runId&&
  D.test(trust.collectorKeyFp)&&D.test(trust.policySha256)&&D.test(trust.snapshotSha256)&&
  typeof trust.collectorId==='string'&&/^[a-z0-9-]{8,64}$/.test(trust.collectorId)&&
  ![sourceTrust.review,sourceTrust.runtime,sourceTrust.operator].includes(trust.collectorKeyFp),
  'QUALIFICATION_COLLECTOR_ENROLLMENT_INVALID')
 must(Number.isSafeInteger(trust.expiresAt)&&trust.expiresAt>now&&trust.expiresAt-now<=86400000,'QUALIFICATION_COLLECTOR_TRUST_EXPIRED')
 return trust
}
export function validateCollectorAttestation(attestation,trust,expected,now=Date.now()){
 keys(attestation,['kind','sha','tree','runId','collectorId','policySha256','snapshotSha256','issuedAt','expiresAt'])
 must(attestation.kind==='ASTRA012-GITHUB-COLLECTOR-ATTESTATION-v1'&&
  attestation.sha===expected.sha&&attestation.tree===expected.tree&&
  attestation.runId===expected.runId&&attestation.collectorId===trust.collectorId&&
  attestation.policySha256===trust.policySha256&&attestation.snapshotSha256===trust.snapshotSha256,
  'QUALIFICATION_COLLECTOR_SIGNATURE_SCOPE')
 must(Number.isSafeInteger(attestation.issuedAt)&&attestation.issuedAt<=now&&
  Number.isSafeInteger(attestation.expiresAt)&&attestation.expiresAt>now&&
  attestation.expiresAt-attestation.issuedAt<=1800000,'QUALIFICATION_COLLECTOR_SIGNATURE_STALE')
 return true
}

export function parseCanonicalEvidence(raw){
 must(typeof raw==='string'&&Buffer.byteLength(raw)<=16*1024*1024,'QUALIFICATION_EVIDENCE_TOO_LARGE')
 let data
 try{data=JSON.parse(raw)}catch{deny('QUALIFICATION_EVIDENCE_NOT_JSON')}
 must(JSON.stringify(data)===raw,'QUALIFICATION_EVIDENCE_NONCANONICAL')
 return data
}
