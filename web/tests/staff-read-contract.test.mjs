import test from 'node:test'
import assert from 'node:assert/strict'
import {createClient} from '@supabase/supabase-js'
import {classifyOpsError} from '../src/ops/ops-model.mjs'
import {inventoryError} from '../src/inventory/model.mjs'
import {
  STAFF_ROLES,verifyStaffFromRls,validateClinicUtcWindow,
  queryClinicQueue,queryClinicQueueWindow,queryClinicDashboardCounts
} from '../src/staff-read-contract.mjs'
const USER_A='11111111-1111-4111-8111-111111111111'
const USER_B='22222222-2222-4222-8222-222222222222'
const verified=id=>({id,is_anonymous:false,email_confirmed_at:'2026-11-14T00:00:00Z'})
function staffDb({authUser=verified(USER_A),authError=null,membership={user_id:USER_A,role:'receptionist',is_active:true},memberError=null}={}) {
  const calls=[]
  const db={calls,auth:{getUser:async()=>{calls.push('getUser');return {data:{user:authUser},error:authError}}},
    from:table=>{calls.push(table);assert.equal(table,'staff_memberships');return {
      select:fields=>{calls.push(fields);return {eq:(key,value)=>{
        calls.push([key,value]);return {maybeSingle:async()=>({data:membership,error:memberError})}
      }}}
    }}}
  return db
}
test('verified active staff roles are returned only from the server-authorized membership row',async()=>{
  for(const role of STAFF_ROLES){
    const db=staffDb({membership:{user_id:USER_A,role,is_active:true}})
    assert.deepEqual(await verifyStaffFromRls(db,USER_A),{userId:USER_A,role,isActive:true})
    assert.deepEqual(db.calls,['getUser','staff_memberships','user_id,role,is_active',['user_id',USER_A]])
  }
})
test('owner without staff, revoked staff and forged role all fail closed',async()=>{
  for(const membership of [null,{user_id:USER_A,role:'receptionist',is_active:false},
    {user_id:USER_A,role:'owner',is_active:true},{user_id:USER_B,role:'administrator',is_active:true}]){
    const db=staffDb({membership})
    await assert.rejects(verifyStaffFromRls(db,USER_A),/Clinic staff access is not approved/)
    assert.equal(db.calls.includes('appointments'),false)
  }
})
test('anonymous, unconfirmed, wrong-account and missing Auth identities cannot reach membership query',async()=>{
  for(const authUser of [null,{...verified(USER_A),is_anonymous:true},
    {...verified(USER_A),email_confirmed_at:null},verified(USER_B)]){
    const db=staffDb({authUser})
    await assert.rejects(verifyStaffFromRls(db,USER_A),/Verified staff session required/)
    assert.deepEqual(db.calls,['getUser'])
  }
})
test('Auth and staff query errors reject, never imply staff access',async()=>{
  const db=staffDb({authError:{code:'invalid_token'}})
  await assert.rejects(verifyStaffFromRls(db,USER_A),/Verified staff session required/)
  await assert.rejects(verifyStaffFromRls(staffDb({memberError:{code:'42501'}}),USER_A),/Clinic staff access is not approved/)
  await assert.rejects(verifyStaffFromRls(staffDb(),'not-a-uuid'),/Verified staff identity required/)
})
function queueDb({data=[],error=null,honorLimit=true}={}) {
  const calls=[]
  const db={calls,from:table=>{calls.push(['from',table]);return {
    select:fields=>{calls.push(['select',fields]);return {
      gte:(col,val)=>{calls.push(['gte',col,val]);return {
        lt:(col2,val2)=>{calls.push(['lt',col2,val2]);return {
          order:(field,sort)=>{calls.push(['order',field,sort]);return {
            order:(nextField,nextSort)=>{calls.push(['order',nextField,nextSort]);return {
              limit:async n=>{calls.push(['limit',n]);return {data:honorLimit&&Array.isArray(data)?data.slice(0,n):data,error}}
            }}
          }}
        }}
      }}
    }}
  }}}
  return db
}
const START='2032-01-02T00:00:00Z',END='2032-01-03T00:00:00Z'
const row={id:'visit1',pet_id:'pet1',owner_id:'owner1',resource_id:'room1',
  starts_at:START,ends_at:'2032-01-02T00:30:00Z',status:'confirmed',concern:'Synthetic followup'}
test('bounded UTC window is queried with a RLS-scoped SELECT and real rows',async()=>{
  const db=queueDb({data:[row]})
  assert.deepEqual(await queryClinicQueue(db,START,END),[row])
  assert.deepEqual(db.calls,[['from','appointments'],
    ['select','id,pet_id,owner_id,resource_id,starts_at,ends_at,status,concern'],
    ['gte','starts_at','2032-01-02T00:00:00.000Z'],
    ['lt','starts_at','2032-01-03T00:00:00.000Z'],
    ['order','starts_at',{ascending:true}],['order','id',{ascending:true}],['limit',251]])
})
test('0, 249 and 250 appointments are complete; 251+ report hasMore and display at most 250',async()=>{
  for(const size of [0,249,250,251,300]) {
    const data=Array.from({length:size},(_,i)=>({...row,id:`visit-${i}`}))
    const db=queueDb({data})
    const result=await queryClinicQueueWindow(db,START,END)
    assert.deepEqual(result.items,data.slice(0,250))
    assert.equal(result.items.length,Math.min(size,250))
    assert.equal(result.hasMore,size>250)
    assert.deepEqual(db.calls.at(-1),['limit',251])
    if(size>250) {
      await assert.rejects(queryClinicQueue(queueDb({data}),START,END),/Clinic queue exceeds 250 appointments/)
    } else {
      assert.deepEqual(await queryClinicQueue(queueDb({data}),START,END),data)
    }
  }
})
test('timezone guesses, malformed calendar dates and overlong windows are denied before reads',async()=>{
  for(const [from,to] of [
    ['2032-01-02T00:00:00+08:00',END],['2032-02-30T00:00:00Z',END],
    [START,START],[END,START],[START,'2032-01-04T00:00:00Z'],
    ['2032-01-02',END],['2032-01-02T00:00:00.0000Z',END]]) {
    const db=queueDb({data:[row]})
    await assert.rejects(queryClinicQueueWindow(db,from,to),/Valid UTC clinic queue window required/)
    assert.deepEqual(db.calls,[])
  }
  assert.deepEqual(validateClinicUtcWindow(START,END),{from:'2032-01-02T00:00:00.000Z',to:'2032-01-03T00:00:00.000Z'})
})
test('empty queue is real; denied/malformed responses never become fake emptiness',async()=>{
  assert.deepEqual(await queryClinicQueueWindow(queueDb(),START,END),{items:[],hasMore:false})
  const denied={code:'42501',message:'RLS denied'}
  await assert.rejects(queryClinicQueueWindow(queueDb({error:denied}),START,END),e=>e===denied)
  await assert.rejects(queryClinicQueue(queueDb({error:denied}),START,END),e=>e===denied)
  for(const data of [null,[{}],[{...row,status:'in_consult'}],
    [{...row,owner_id:null}],[{...row,resource_id:null}],
    [{...row,pet_id:null}],[{...row,ends_at:null}],
    [{...row,ends_at:'not-a-date'}],[{...row,ends_at:row.starts_at}],
    [{...row,starts_at:'not-a-date'}],[{...row,concern:''}],
    [{...row,concern:null}],[{...row,id:''}],
    [...Array.from({length:250},(_,i)=>({...row,id:`visit-${i}`})),{...row,status:'in_consult'}],
    Array.from({length:252},(_,i)=>({...row,id:`visit-${i}`}))]) {
    await assert.rejects(queryClinicQueueWindow(queueDb({data,honorLimit:false}),START,END),/Clinic queue response could not be verified/)
  }
})
function countsDb({counts=[0,2,3],errors=[null,null,null]}={}) {
  const calls=[];let appts=0
  return {calls,from:table=>{
    const index=table==='pets'?0:++appts
    calls.push([table,index]);return {select:(fields,opts)=>{
      assert.deepEqual(opts,{count:'exact',head:true});calls.push(['select',fields]);
      return {eq:async()=>({count:counts[index],error:errors[index]}),
        then(resolve){return Promise.resolve({count:counts[index],error:errors[index]}).then(resolve)}}
    }}
  }}
}
test('dashboard counts are real server counts and zero is valid',async()=>{
  const db=countsDb({counts:[0,2,3]})
  assert.deepEqual(await queryClinicDashboardCounts(db),{
    patients:0,requestedAppointments:2,confirmedAppointments:3
  })
  assert.equal(db.calls.filter(c=>c[0]==='pets').length,1)
})
test('unknown, malformed or denied counts fail closed, not zero',async()=>{
  for(const val of [null,undefined,-1,1.5,'7']) {
    await assert.rejects(queryClinicDashboardCounts(countsDb({counts:[val,2,3]})),/Clinic dashboard count unavailable/)
  }
  const denied={code:'42501',message:'permission denied'}
  await assert.rejects(queryClinicDashboardCounts(countsDb({errors:[null,denied,null]})),e=>e===denied)
})

const safeFailure=(kind,denial='Verified staff session required')=>error=>{
 const code={network:'STAFF_READ_TRANSIENT',denied:'42501',error:'STAFF_READ_UNVERIFIED'}[kind]
 const message={network:'Staff authorization network request failed; please retry',denied:denial,error:'Staff authorization could not be verified'}[kind]
 assert.ok(error instanceof Error);assert.equal(error.kind,kind);assert.equal(error.code,code)
 assert.equal(error.message,message);assert.equal(error.cause,undefined)
 assert.deepEqual(Object.keys(error).sort(),['code','kind'])
 assert.equal(classifyOpsError(error),kind);assert.equal(inventoryError(error),kind)
 return true
}
test('staff-read returned and thrown Auth transport failures are sanitized retryable failures before any membership read',async()=>{
 for(const error of [new TypeError('Failed to fetch'),{name:'AuthRetryableFetchError',status:0,message:'private fixture detail'},
  {status:503,message:'private fixture detail'},{message:'NetworkError when attempting to fetch resource.'},
  {name:'TimeoutError',message:'private fixture detail'}]){
  for(const thrown of [false,true]){
   const db=staffDb({authError:error})
   if(thrown)db.auth.getUser=async()=>{db.calls.push('getUser');throw error}
   await assert.rejects(verifyStaffFromRls(db,USER_A),safeFailure('network'))
   assert.deepEqual(db.calls,['getUser'])
  }
 }
})
test('staff-read returned and thrown membership transport failures never use successful Auth or stale membership as authority',async()=>{
 for(const error of [{code:'',message:'TypeError: Failed to fetch',details:'private fixture detail'},new TypeError('Load failed'),
  {status:504,message:'private fixture detail'}]){
  for(const thrown of [false,true]){
   const db=staffDb({memberError:error})
   if(thrown)db.from=()=>{throw error}
   await assert.rejects(verifyStaffFromRls(db,USER_A),safeFailure('network'))
  }
 }
})
test('staff-read explicit Auth and membership 401/403/42501 denial overrides misleading transport text',async()=>{
 for(const error of [{status:401,message:'Failed to fetch'},{status:'403',message:'offline'},
  {code:'42501',message:'network request failed'},{code:'PGRST301',message:'timeout'},
  {name:'AuthSessionMissingError'},{code:'invalid_token'}]){
  for(const stage of ['auth','membership']){
   const db=staffDb(stage==='auth'?{authError:error}:{memberError:error})
   const denial=stage==='auth'?'Verified staff session required':'Clinic staff access is not approved'
   await assert.rejects(verifyStaffFromRls(db,USER_A),safeFailure('denied',denial))
   if(stage==='auth')assert.deepEqual(db.calls,['getUser'])
  }
 }
 const db=staffDb();db.auth.getUser=async()=>({data:{user:verified(USER_A)},error:null,status:403})
 await assert.rejects(verifyStaffFromRls(db,USER_A),safeFailure('denied'))
})
test('staff-read unknown errors and malformed response envelopes remain unverified without raw diagnostic or access',async()=>{
 for(const error of [{code:'UNKNOWN',message:'Failed to fetch'},{message:'private JWT-shaped fixture detail'},
  {status:500,message:'Failed to fetch'},'Failed to fetch',false,[],{}]){
  await assert.rejects(verifyStaffFromRls(staffDb({authError:error}),USER_A),safeFailure('error'))
  await assert.rejects(verifyStaffFromRls(staffDb({memberError:error}),USER_A),safeFailure('error'))
 }
 for(const raw of [null,undefined,[],{}, {data:{user:verified(USER_A)}},
  {data:{user:verified(USER_A)},error:null,status:0},{data:{user:verified(USER_A)},error:null,status:'bogus'}]){
  const db=staffDb();db.auth.getUser=async()=>raw
  await assert.rejects(verifyStaffFromRls(db,USER_A),safeFailure('error'))
  assert.deepEqual(db.calls,[])
 }
})
test('staff-read wrong account anonymous malformed verification and inactive or forged membership still deny',async()=>{
 for(const authUser of [verified(USER_B),null,{...verified(USER_A),is_anonymous:true},
  {...verified(USER_A),is_anonymous:'false'},{...verified(USER_A),email_confirmed_at:true},
  {...verified(USER_A),email_confirmed_at:'invalid'}]){
  const db=staffDb({authUser})
  await assert.rejects(verifyStaffFromRls(db,USER_A),safeFailure('denied'))
  assert.deepEqual(db.calls,['getUser'])
 }
 for(const membership of [null,[],{user_id:USER_B,role:'administrator',is_active:true},
  {user_id:USER_A,role:'administrator',is_active:'true'},{user_id:USER_A,role:'receptionist',is_active:false},
  {user_id:USER_A,role:'accountant',is_active:true}]){
  await assert.rejects(verifyStaffFromRls(staffDb({membership}),USER_A),safeFailure('denied','Clinic staff access is not approved'))
 }
})
test('staff-read actual SDK fetch adapter returns Auth and membership failures separately and revalidates both after recovery',async()=>{
 // SDK request/response path, not a hosted connection: every HTTP request
 // intercepted by a closed fixture fetch, no real token/credentials.
 const calls=[];let authMode='ok',memberMode='ok',actor=USER_A,active=true
 const url='https://staff-read-fixture.invalid'
 const response=(body,status=200)=>new Response(JSON.stringify(body),{status,headers:{'content-type':'application/json'}})
 const sdk=createClient(url,'synthetic-fixture-key',{auth:{persistSession:false,autoRefreshToken:false,detectSessionInUrl:false},
  global:{fetch:async(input,init)=>{
   const request=new Request(input,init),u=new URL(request.url)
   assert.equal(u.origin,url);assert.equal(request.method,'GET')
   calls.push(u.pathname)
   if(u.pathname==='/auth/v1/user'){
    if(authMode==='network')throw new TypeError('Failed to fetch')
    if(authMode==='denied')return response({code:'bad_jwt',msg:'private fixture detail'},401)
    return response({...verified(actor),aud:'authenticated',role:'authenticated',app_metadata:{},user_metadata:{}})
   }
   if(u.pathname==='/rest/v1/staff_memberships'){
    assert.equal(u.searchParams.get('user_id'),'eq.'+USER_A)
    if(memberMode==='network')throw new TypeError('Failed to fetch')
    if(memberMode==='denied')return response({code:'42501',message:'private fixture detail',details:null,hint:null},403)
    return response({user_id:actor,role:'receptionist',is_active:active})
   }
   throw Error('Unexpected fixture request')
  }}})
 // Explicit synthetic token only for the real SDK getUser transport path.
 // It is never persisted or sent outside this injected fixture.
 const db={auth:{getUser:()=>sdk.auth.getUser('synthetic-fixture-token')},from:table=>sdk.from(table)}
 const verify=()=>verifyStaffFromRls(db,USER_A)
 assert.deepEqual(await verify(),{userId:USER_A,role:'receptionist',isActive:true})
 calls.length=0;authMode='network'
 await assert.rejects(verify(),safeFailure('network'));assert.deepEqual(calls,['/auth/v1/user'])
 authMode='denied';await assert.rejects(verify(),safeFailure('denied'))
 authMode='ok';memberMode='network';calls.length=0
 await assert.rejects(verify(),safeFailure('network'))
 // The pinned PostgREST SDK retries its scoped idempotent GET three times
 // (observed actual run 46299199317). No adapter retry or cached grant.
 assert.deepEqual(calls,['/auth/v1/user',...Array(4).fill('/rest/v1/staff_memberships')])
 memberMode='denied';await assert.rejects(verify(),safeFailure('denied','Clinic staff access is not approved'))
 memberMode='ok';active=false;await assert.rejects(verify(),safeFailure('denied','Clinic staff access is not approved'))
 active=true;actor=USER_B;calls.length=0
 await assert.rejects(verify(),safeFailure('denied'));assert.deepEqual(calls,['/auth/v1/user'])
 actor=USER_A;calls.length=0
 assert.deepEqual(await verify(),{userId:USER_A,role:'receptionist',isActive:true})
 assert.deepEqual(calls,['/auth/v1/user','/rest/v1/staff_memberships'])
})
