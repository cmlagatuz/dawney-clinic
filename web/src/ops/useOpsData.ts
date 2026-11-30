import {useCallback, useEffect, useRef, useState} from 'react'
import type {OpsReadPort} from './read-port'
import {classifyOpsError, OPS_ROLES, rangeWindow, dayWindow, validateCounts, validateWindow, weekDates} from './ops-model.mjs'
import type {OpsCounts, OpsErrorKind, OpsRole, OpsWindow} from './ops-model.mjs'
import {OpsDataFailure} from './branch-read-boundary'

export type Read<T> =
  | {status: 'loading'}
  | {status: 'ok'; data: T}
  | {status: 'failed'; kind: OpsErrorKind}
export type SessionRead =
  | {status: 'verifying'}
  | {status: 'ok'; role: OpsRole; userId: string}
  | {status: 'failed'; kind: OpsErrorKind}
const loadingDay: Read<OpsWindow>={status:'loading'}
const loadingCounts: Read<OpsCounts>={status:'loading'}
type Generation={port:OpsReadPort|null;nonce:number;accountId:string;value:SessionRead}
const denied=()=>Object.assign(Error('Branch access not authorized'),{code:'42501'})

/** One authorization generation owns ALL protected siblings, including action
 * context. Invalidation advances the ref before any React state update; even
 * a later sibling rejection/success cannot settle against that generation.
 * Date/view changes cancel only their own successful payloads, never mask an
 * authorization rejection from a still-current account/branch generation. */
export function useOpsData(port: OpsReadPort | null, accountId:string, date: string, range: string, weekMode: boolean) {
  const [nonce,setNonce]=useState(0)
  const [verified,setVerified]=useState<Generation>({port,nonce,accountId,value:{status:'verifying'}})
  const session:SessionRead=verified.port===port&&verified.nonce===nonce&&verified.accountId===accountId
    ?verified.value:{status:'verifying'}
  const [day,setDay]=useState<Read<OpsWindow>>(loadingDay)
  const [counts,setCounts]=useState<Read<OpsCounts>>(loadingCounts)
  const [week,setWeek]=useState<Record<string,Read<OpsWindow>>>({})
  const generation=useRef(0)
  const token=useRef(0)
  const current=useRef({port,accountId,nonce});current.current={port,accountId,nonce}
  const authorityCurrent=(mine:number)=>generation.current===mine&&current.current.port===port&&
    current.current.accountId===accountId&&current.current.nonce===nonce
  const fail=(mine:number,error:unknown)=>{
    if(!authorityCurrent(mine))return
    generation.current++;token.current++
    setDay(loadingDay);setCounts(loadingCounts);setWeek({})
    setVerified({port,nonce,accountId,value:{status:'failed',kind:classifyOpsError(error)}})
  }
  // Only a genuine fresh same-account, same-branch role verification is
  // acceptable. Never publish data from a different role generation.
  const verify=async()=>{
    if(!port)throw Error('Staff read contract not integrated')
    const s=await port.verify()
    if(!s||s.userId!==accountId||!accountId||!OPS_ROLES.includes(s.role))throw denied()
    return s
  }
  useEffect(()=>{
    const mine=++generation.current
    token.current++
    setVerified({port,nonce,accountId,value:{status:'verifying'}})
    setDay(loadingDay);setCounts(loadingCounts);setWeek({})
    void verify().then(s=>{
      if(authorityCurrent(mine))setVerified({port,nonce,accountId,value:{status:'ok',...s}})
    },e=>fail(mine,e))
    return()=>{generation.current++;token.current++}
  },[port,accountId,nonce])
  const ok=session.status==='ok'
  // A transport failure tagged at the actual queue/count endpoint is NOT an
  // authorization result. Reverify fresh authority before isolating it.
  // Any other rejection (including unknown/untyped/malformed) invalidates
  // the entire generation. The accepted ASTRA closed codes remain intact.
  const protectedRead=async<T,>(mine:number,load:()=>Promise<T>,valid:()=>boolean,settle:(r:Read<T>)=>void)=>{
    if(session.status!=='ok'||!authorityCurrent(mine))return
    const expectedRole=session.role
    const check=async()=>{
      const fresh=await verify()
      if(fresh.role!==expectedRole)
        throw Object.assign(Error('Staff authorization could not be verified'),{kind:'error',code:'STAFF_READ_UNVERIFIED'})
    }
    try {
      let result:T
      try { result=await load() }
      catch(e) {
        if(!authorityCurrent(mine))return
        if(!(e instanceof OpsDataFailure)){fail(mine,e);return}
        await check()
        if(authorityCurrent(mine)&&valid())settle({status:'failed',kind:e.kind})
        return
      }
      if(!authorityCurrent(mine))return
      await check()
      if(authorityCurrent(mine)&&valid())settle({status:'ok',data:result})
    }catch(e){fail(mine,e)}
  }
  useEffect(()=>{
    if(!ok||!port)return
    const mine=generation.current,request=++token.current
    setDay(loadingDay)
    let w:{fromUtc:string;toUtc:string}
    try{w=rangeWindow(date,range)}catch{setDay({status:'failed',kind:'error'});return}
    void protectedRead(mine,async()=>validateWindow(await port.window(w.fromUtc,w.toUtc)),()=>token.current===request,setDay)
    return()=>{if(token.current===request)token.current++}
  },[ok,port,accountId,date,range,nonce])
  useEffect(()=>{
    if(!ok||!port)return
    let live=true
    const mine=generation.current
    setCounts(loadingCounts)
    void protectedRead(mine,async()=>validateCounts(await port.counts()),()=>live,setCounts)
    return()=>{live=false}
  },[ok,port,accountId,nonce])
  const weekKey=weekMode?weekDates(date).join():''
  useEffect(()=>{
    if(!ok||!port||!weekMode)return
    let live=true
    const mine=generation.current,days=weekKey.split(',')
    setWeek(Object.fromEntries(days.map(d=>[d,loadingDay])))
    for(const d of days){
      const w=dayWindow(d)
      void protectedRead(mine,async()=>validateWindow(await port.window(w.fromUtc,w.toUtc)),()=>live,
        result=>setWeek(p=>({...p,[d]:result})))
    }
    return()=>{live=false}
  },[ok,port,accountId,weekMode,weekKey,nonce])
  const renderedGeneration=generation.current
  const invalidate=(error:unknown)=>fail(renderedGeneration,error)
  const reload=useCallback(()=>{
    generation.current++;token.current++
    setDay(loadingDay);setCounts(loadingCounts);setWeek({})
    setNonce(n=>n+1)
  },[])
  const isCurrent=()=>ok&&authorityCurrent(renderedGeneration)
  return {session,day:ok?day:loadingDay,counts:ok?counts:loadingCounts,week:ok?week:{},reload,invalidate,isCurrent,generationId:renderedGeneration}
}
