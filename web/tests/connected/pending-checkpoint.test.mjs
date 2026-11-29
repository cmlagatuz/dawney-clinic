import test from 'node:test'
import assert from 'node:assert/strict'
import {createServer} from 'node:net'
import {mkdtemp,chmod,rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {checkpoint} from './pending-checkpoint.mjs'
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
