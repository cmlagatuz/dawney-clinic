import test from 'node:test'
import assert from 'node:assert/strict'
import {createServer} from 'node:net'
import {mkdtemp,chmod,rm,readFile} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {checkpoint,createApplicantCheckpoint} from './pending-checkpoint.mjs'
const session={userId:'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',accessToken:'a.b.c'}
async function fixture(reply,fn){
 const dir=await mkdtemp(join(tmpdir(),'dawney-ipc-'));await chmod(dir,0o700)
 const path=join(dir,'staff.sock')
 let received
 const server=createServer({allowHalfOpen:true},s=>{let data='';s.on('data',c=>data+=c);s.on('end',()=>{received=data;s.end(reply)})})
 try{
  await new Promise((ok,fail)=>{server.once('error',fail);server.listen(path,ok)})
  await chmod(path,0o600);await fn(path,()=>received)
 }finally{await new Promise(ok=>server.close(ok));await rm(dir,{recursive:true,force:true})}
}
test('private Node checkpoint sends exact one-shot frame and requires exact ACK',async()=>fixture('OK\n',async(path,read)=>{
 await checkpoint('run-test-01',session,path)
 assert.deepEqual(JSON.parse(read()),{version:1,runId:'run-test-01',...session})
 assert.equal(read().split('\n').length,2)
}))
test('private Node checkpoint rejects empty, malformed or excessive ACK',async()=>{
 for(const reply of ['','OK','OK\nextra','NO\n'])await fixture(reply,async path=>assert.rejects(checkpoint('run-test-01',session,path),/pending checkpoint refused/))
})
test('private Node checkpoint refuses unsafe socket, identity and frame',async()=>fixture('OK\n',async(path,read)=>{
 await assert.rejects(checkpoint('bad',session,path));await assert.rejects(checkpoint('run-test-01',{...session,userId:'wrong'},path))
 await assert.rejects(checkpoint('run-test-01',{...session,accessToken:'a.'+'x'.repeat(16384)+'.c'},path))
 await chmod(path,0o666);await assert.rejects(checkpoint('run-test-01',session,path));assert.equal(read(),undefined)
}))

test('exact runner checkpoint placement: owner isolation untouched; applicant pending readback and denial before single observation and admin',async()=>{
 const s=await readFile(new URL('./run.mjs',import.meta.url),'utf8')
 const owner=s.slice(s.indexOf("await run('owner-isolation'"),s.indexOf("if(p.authLinks)",s.indexOf("await run('owner-isolation'")))
 const staff=s.slice(s.indexOf("await run('staff-request'"),s.indexOf("await run('admin-review'"))
 const admin=s.slice(s.indexOf("await run('admin-review'"),s.indexOf("await run('staff-persistence'"))
 assert.ok(owner.includes("signIn(u,'ownerOther')")&&owner.includes("patient-isolation")&&owner.includes("booking-isolation")&&owner.includes("owner-staff-denial"))
 assert.ok(!owner.includes('pendingGate.')&&!owner.includes('checkpoint('))
 const anchors=["signup(u,'applicant')","pendingGate.bind(activeCase,applicantIdentity)","staff-request-submit","staff-pending-receipt","staff-pending-readback","pending-admin-denial","await u.has('Administrator approval required')","await pendingGate.observe(activeCase"]
 let prev=-1
 for(const anchor of anchors){const i=staff.indexOf(anchor);assert.ok(i>prev,anchor);prev=i}
 assert.equal([...s.matchAll(/pendingGate\.observe\(/g)].length,1)
 assert.ok(admin.indexOf('pendingGate.requireObserved()')<admin.indexOf("signIn(u,'administrator')")&&admin.includes('pendingGate.requireObserved()'))
 assert.ok(s.includes('if(failed||blocked)return'))
})
test('bound applicant identity and one attempt are required before admin gate',async()=>{
 const actor={...session,email:'applicant-run-test-01@example.test'}
 const calls=[]
 const gate=createApplicantCheckpoint('run-test-01',actor.email,async(...args)=>{calls.push(args)})
 assert.throws(()=>gate.requireObserved())
 assert.throws(()=>gate.bind('owner-isolation',actor))
 gate.bind('staff-request',actor)
 await gate.observe('staff-request',actor)
 gate.requireObserved()
 await assert.rejects(gate.observe('staff-request',actor))
 assert.deepEqual(calls,[['run-test-01',session]])
})
test('wrong case or actor and missing or malformed ACK cannot open admin gate',async()=>{
 const actor={...session,email:'applicant-run-test-01@example.test'}
 for(const [caseId,other] of [['owner-isolation',actor],['staff-request',{...actor,email:'other@example.test'}],['staff-request',{...actor,userId:'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'}]]){
  let count=0;const gate=createApplicantCheckpoint('run-test-01',actor.email,async()=>{count++})
  gate.bind('staff-request',actor)
  await assert.rejects(gate.observe(caseId,other))
  assert.throws(()=>gate.requireObserved());assert.equal(count,0)
  await assert.rejects(gate.observe('staff-request',actor))
 }
 for(const reply of ['', 'NO\n','OK\nextra'])await fixture(reply,async path=>{
  const gate=createApplicantCheckpoint('run-test-01',actor.email,(id,s)=>checkpoint(id,s,path))
  gate.bind('staff-request',actor)
  await assert.rejects(gate.observe('staff-request',actor))
  assert.throws(()=>gate.requireObserved())
 })
})
