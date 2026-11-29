import type {SupabaseClient,User} from '@supabase/supabase-js'
import {supabase} from '../lib/supabase'
import {queryBranchQueueWindow,queryBranchDashboardCounts} from '../staff-branch-read-contract.mjs'
import {classifyOpsError,type OpsErrorKind} from './ops-model.mjs'

// Only the explicit queue/count transport boundary can emit this marker.
// Auth, staff membership, branch guard and malformed contract errors do not.
// The shared readers retain every original pre/post RLS check and validator.
export class OpsDataFailure extends Error {
  constructor(readonly kind: OpsErrorKind) { super('Protected data request failed') }
}
function dataFailure(error: unknown, status?: number): never {
  const e=error && typeof error==='object' ? error : {}
  const kind=classifyOpsError({...e,message:error instanceof Error?error.message:('message' in e?e.message:''),status:'status' in e&&[401,403,'401','403'].includes(e.status as number|string)?e.status:status??('status' in e?e.status:undefined)})
  if(kind==='denied')throw Object.assign(Error('Branch access not authorized'),{code:'42501'})
  throw new OpsDataFailure(kind)
}
type Reply={data:unknown;error:unknown;status?:number}
async function dataReply(request: PromiseLike<Reply>): Promise<Reply> {
  let reply: Reply
  try { reply=await request } catch(error) { return dataFailure(error) }
  if(reply?.error) dataFailure(reply.error,reply.status)
  return reply
}
// Narrow thenable facade for the reviewed appointment SELECT chain. No
// arbitrary RPC/table/method, no client credential or query construction here.
// The shared reader still owns all filters, projection, bound and validation.
function queueChain(builder: object): object {
  return new Proxy(builder,{
    get(target,key) {
      if(key==='then') return (resolve: (v: Reply)=>unknown,reject: (e:unknown)=>unknown)=>
        dataReply(target as PromiseLike<Reply>).then(resolve,reject)
      if(typeof key!=='string'||!['select','eq','gte','lt','order','limit'].includes(key))
        throw Error('Unexpected Operations read method')
      const fn=Reflect.get(target,key,target)
      return (...args: unknown[])=>queueChain(Reflect.apply(fn,target,args) as object)
    }
  })
}
function reader(): SupabaseClient {
  const db=supabase
  if(!db)throw Error('Clinic database is not configured')
  // The shared read contract takes SupabaseClient but uses only these three
  // capabilities. Restrict the facade to that exact read-only subset.
  return {
    auth:db.auth,
    from(table: string) {
      if(table==='staff_memberships')return db.from(table)
      if(table==='appointments')return queueChain(db.from(table))
      throw Error('Unexpected Operations read table')
    },
    rpc(name:string,args:Record<string,unknown>) {
      if(name==='assert_staff_branch')return db.rpc(name,args)
      if(name==='get_branch_dashboard_counts')return dataReply(db.rpc(name,args))
      throw Error('Unexpected Operations read RPC')
    }
  } as unknown as SupabaseClient
}
export function listBranchQueueWindow(user:User,branchId:string,fromUtc:string,toUtc:string) {
  return queryBranchQueueWindow(reader(),user.id,branchId,fromUtc,toUtc)
}
export function getBranchDashboardCounts(user:User,branchId:string) {
  return queryBranchDashboardCounts(reader(),user.id,branchId)
}
