import test from 'node:test'
import assert from 'node:assert/strict'
import {runHeldWithSignedCleanup} from './held-cleanup.mjs'

const actor='123e4567-e89b-42d3-a456-426614174000'
const request='123e4567-e89b-42d3-a456-426614174001'
const identity=Object.freeze({
 runId:'synthetic-held-009',actorId:actor,sessionId:actor,branchId:actor,
 appointmentId:actor,requestId:request
})
const proof=()=>({
 kind:'fixture-disposition',runId:identity.runId,requestId:identity.requestId,
 actorId:identity.actorId,sessionId:identity.sessionId,
 branchId:identity.branchId,appointmentId:identity.appointmentId,
 dbResidual:0,authResidual:0,storageResidual:0,mailpitResidual:0,
 profilesResidual:0,gatewayStopped:true,operatorVerified:true
})
test('success: verify signed cleanup after completed Chromium teardown',async()=>{
 const order=[]
 const result=await runHeldWithSignedCleanup({
  identity,journey:async()=>{order.push('browser journey');order.push('chromium closed')},
  verifyCleanup:async scope=>{
   assert.equal(scope,identity);order.push('independent signed cleanup');return proof()
  }
 })
 assert.deepEqual(order,['browser journey','chromium closed','independent signed cleanup'])
 assert.equal(result.cleanupStatus,'VERIFIED')
})
test('browser assertion failure still attempts signed cleanup and retains original FAIL',async()=>{
 const original=new Error('synthetic stale row assertion')
 const order=[]
 await assert.rejects(runHeldWithSignedCleanup({
  identity,journey:async()=>{order.push('browser closed');throw original},
  verifyCleanup:async()=>{order.push('cleanup');return proof()}
 }),error=>error===original)
 assert.deepEqual(order,['browser closed','cleanup'])
})
test('session transition failure triggers cleanup after teardown',async()=>{
 const original=new Error('synthetic session transition failed')
 let called=0
 await assert.rejects(runHeldWithSignedCleanup({
  identity,journey:async()=>{throw original},
  verifyCleanup:async()=>{called++;return proof()}
 }),error=>error===original)
 assert.equal(called,1)
})
test('cleanup throws after successful held journey => explicit BLOCKED STOP',async()=>{
 let called=0
 await assert.rejects(runHeldWithSignedCleanup({
  identity,journey:async()=>{},
  verifyCleanup:async()=>{called++;throw new Error('synthetic signature rejected')}
 }),e=>e.blocked===true&&e.cleanupStatus==='BLOCKED'&&e.originalStatus===null)
 assert.equal(called,1)
})
test('missing signed cleanup receipt does not count as verified',async()=>{
 for(const invalid of [undefined,null,{}, {...proof(),kind:'other'},
  {...proof(),operatorVerified:false},{...proof(),profilesResidual:1},
  {...proof(),gatewayStopped:false},{...proof(),requestId:actor},
  {...proof(),runId:'other-run'},{...proof(),actorId:request}]){
  await assert.rejects(runHeldWithSignedCleanup({
   identity,journey:async()=>{},verifyCleanup:async()=>invalid
  }),e=>e.blocked===true&&e.cleanupStatus==='BLOCKED'&&e.originalStatus===null)
 }
})
test('original FAIL and missing cleanup proof remain distinct, no PASS upgrade',async()=>{
 const original=new Error('synthetic genuine browser FAIL')
 await assert.rejects(runHeldWithSignedCleanup({
  identity,journey:async()=>{throw original},
  verifyCleanup:async()=>{throw Error('synthetic independent cleanup unavailable')}
 }),e=>e.blocked===false&&e.cleanupStatus==='BLOCKED'&&
   e.originalStatus==='FAIL'&&e.cause===original)
})
test('original BLOCKED and failed cleanup retain both BLOCKED outcomes',async()=>{
 const original=Object.assign(Error('synthetic missing transition'),{blocked:true})
 await assert.rejects(runHeldWithSignedCleanup({
  identity,journey:async()=>{throw original},
  verifyCleanup:async()=>null
 }),e=>e.blocked===true&&e.cleanupStatus==='BLOCKED'&&
   e.originalStatus==='BLOCKED'&&e.cause===original)
})
test('invalid or absent independently scoped identity fails closed before browser action',async()=>{
 let calls=0
 for(const bad of [null,{}, {...identity,requestId:null},{...identity,requestId:'wrong'}]){
  await assert.rejects(runHeldWithSignedCleanup({
   identity:bad,journey:async()=>{calls++},verifyCleanup:async()=>{calls++}
  }),e=>e.blocked===true)
 }
 assert.equal(calls,0)
})
