import type {User} from '@supabase/supabase-js'
import {supabase} from '../lib/supabase'
import {assertStaffBranch,listOwnBranchMemberships} from '../lib/staff-branch'
import {verifiedStaffSession} from '../lib/staff-clinic'
import {actionsFor,isUuid,verifyAppointmentDetail,verifyTransitionReply,transitionError} from './lifecycle.mjs'
import type {AppointmentAction,AppointmentAck,AppointmentDetail,AppointmentRole} from './lifecycle.mjs'
import type {OpsRow} from '../ops/ops-model.mjs'

/** PR130's documented source-only RPC; no unreviewed #21 SQL or backend lib copied. */
export const APPOINTMENT_WRITES_ENABLED=import.meta.env.VITE_STAFF_APPOINTMENT_WRITES_ENABLED==='true'
const denied=()=>Object.assign(Error('Current branch and staff permission required'),{code:'42501'})
const missing=()=>Object.assign(Error('Appointment transition service is not enabled'),{code:'PGRST202'})
export interface AppointmentLifecyclePort {
 read(row:OpsRow):Promise<AppointmentDetail>
 linkedEncounter(detail:AppointmentDetail):Promise<boolean>
 transition(detail:AppointmentDetail,action:AppointmentAction,requestId:string):Promise<AppointmentAck>
}
function database(){if(!supabase)throw missing();return supabase}
// Tag every authorization-stage rejection independently of its raw shape.
export class LifecycleAuthorizationFailure extends Error {
 readonly code:string
 readonly kind:'network'|'denied'|'error'
 constructor(error:unknown){
  const e=error!==null&&typeof error==='object'?error as {code?:unknown;status?:unknown;kind?:unknown}:null
  const code=typeof e?.code==='string'?e.code:''
  // Frozen legacy adapter uses these exact Error messages for denied
  // membership/session. Keep that historical behavior separate from the
  // accepted ASTRA closed-code adapter (not integrated by this child).
  const legacyDenied=error instanceof Error&&['Verified staff identity required',
    'Verified staff session required','Clinic staff access is not approved'].includes(error.message)
  const denied=legacyDenied||transitionError(error)==='denied'||['PGRST302','42501'].includes(code)||[401,403,'401','403'].includes(e?.status as number|string)
  const network=!denied&&(code==='STAFF_READ_TRANSIENT'&&e?.kind==='network'||
    (!code||code==='08006')&&(transitionError(error)==='uncertain'||[502,503,504,'502','503','504'].includes(e?.status as number|string)))
  super(denied?'Staff access not authorized':network?'Staff authorization network verification failed':'Staff authorization could not be verified')
  this.kind=denied?'denied':network?'network':'error'
  this.code=denied?'42501':network?'STAFF_READ_TRANSIENT':'STAFF_READ_UNVERIFIED'
 }
}
export function createAppointmentLifecyclePort(user:User,branchId:string,expectedRole:AppointmentRole,isCurrent:()=>boolean):AppointmentLifecyclePort{
 async function access():Promise<AppointmentRole>{
  try{
  if(!APPOINTMENT_WRITES_ENABLED)throw missing()
  if(!isUuid(branchId)||!isUuid(user.id))throw denied()
  const db=database()
  const {data,error}=await db.auth.getUser()
  if(error)throw error
  if(!data.user||data.user.id!==user.id||!data.user.email_confirmed_at||data.user.is_anonymous)
   throw denied()
  const member=await verifiedStaffSession(user)
  if(member.userId!==user.id||member.isActive!==true)throw denied()
  if(await assertStaffBranch(user,branchId)!==branchId)throw denied()
  const membership=await listOwnBranchMemberships(user)
  const active=membership.filter(m=>m.user_id===user.id&&m.branch_id===branchId&&m.is_active)
  if(active.length!==1||active[0]?.role!==member.role||member.role!==expectedRole||
    !['administrator','veterinarian','receptionist'].includes(member.role))throw denied()
  const fresh=await verifiedStaffSession(user)
  if(fresh.userId!==user.id||fresh.isActive!==true||fresh.role!==member.role)throw denied()
  return member.role
  }catch(error){throw new LifecycleAuthorizationFailure(error)}
 }
 // Even ordinary endpoint errors require a fresh same-role authorization.
 async function dataStage<T>(load:()=>Promise<T>):Promise<T>{
  let result:T
  try{result=await load()}catch(error){await access();throw error}
  await access()
  return result
 }
 async function read(row:OpsRow):Promise<AppointmentDetail>{
  await access()
  if(!isUuid(row.id))throw denied()
  const data=await dataStage(async()=>{
   const {data,error}=await database().from('appointments')
    .select('id,branch_id,pet_id,owner_id,resource_id,starts_at,ends_at,status,lifecycle_revision')
    .eq('branch_id',branchId).eq('id',row.id).maybeSingle()
   if(error)throw error
   return data
  })
  if(!data)throw denied()
  return verifyAppointmentDetail(data,row,branchId)
 }
 async function linkedEncounter(detail:AppointmentDetail):Promise<boolean>{
  const role=await access()
  if(!['administrator','veterinarian'].includes(role)||detail.branchId!==branchId)throw denied()
  const data=await dataStage(async()=>{
   const {data,error}=await database().from('branch_encounters').select('id')
    .eq('branch_id',branchId).eq('appointment_id',detail.id).eq('pet_id',detail.petId).limit(2)
   if(error)throw error
   return data
  })
  if(!Array.isArray(data)||data.length>2||data.some(r=>!r||!isUuid(r.id)))
   throw Error('Encounter linkage could not be verified')
  return data.length>0
 }
 async function transition(detail:AppointmentDetail,action:AppointmentAction,requestId:string):Promise<AppointmentAck>{
  const role=await access()
  if(detail.branchId!==branchId||!isUuid(detail.id)||!isUuid(requestId)||
   !Number.isSafeInteger(detail.revision)||detail.revision<1||
   !actionsFor(detail.status,role,true,detail.startsAt).includes(action))throw denied()
  // A generation invalidated during the preflight cannot start a write.
  if(!isCurrent())throw new LifecycleAuthorizationFailure(Error('Authorization generation changed'))
  const data=await dataStage(async()=>{
   const {data,error}=await database().rpc('transition_staff_appointment',{
    p_appointment:detail.id,p_branch:branchId,p_action:action,
    p_expected_revision:detail.revision,p_request_id:requestId
   })
   if(error)throw error
   return data
  })
  return verifyTransitionReply(data,detail,action)
 }
 return {read,linkedEncounter,transition}
}
