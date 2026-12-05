// CLOUD-006 dedicated Chromium CDP transport. Fetch.requestPaused gates ONLY the
// genuine clinical RPC until Node has armed ASTRA's controller. The original
// browser HTTP request is resumed unchanged; no response or JWT is injected.
import {spawn} from 'node:child_process'
import {mkdtemp,readFile,rm} from 'node:fs/promises'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {discoverChromium} from '../../../scripts/browser/chromium-binary.mjs'
import {BACKEND} from './runtime-guard.mjs'
const sleep=ms=>new Promise(done=>setTimeout(done,ms))
const blocked=()=>Object.assign(Error('BLOCKED: real clinical browser transport unavailable'),{blocked:true})
export async function withFaultChromium(fn){
 const binary=(await discoverChromium())[0],profile=await mkdtemp(join(tmpdir(),'dawney-fault-cdp-'))
 let proc,socket,listener=null
 const outstanding=new Map();let seq=0
 const send=(method,params={})=>new Promise((resolve,reject)=>{
  if(!socket||socket.readyState!==WebSocket.OPEN)return reject(blocked())
  const id=++seq
  const timer=setTimeout(()=>{outstanding.delete(id);reject(blocked())},15000)
  outstanding.set(id,{resolve,reject,timer})
  socket.send(JSON.stringify({id,method,params}))
 })
 const browser={
  send,
  async value(expression){
   const result=await send('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true})
   if(result.exceptionDetails)throw blocked()
   return result.result?.value
  },
  async until(expression,ms=12000){
   const end=Date.now()+ms
   while(Date.now()<end){try{if(await this.value(expression))return}catch{}await sleep(125)}
   throw blocked()
  },
  async goto(url){
   await send('Page.navigate',{url});await this.until('document.readyState === "complete"')
  },
  async interceptOnce(endpoint,handle,action){
   if(listener||!['save_staff_clinical_encounter_draft','read_staff_patient_chart'].includes(endpoint)||
      typeof handle!=='function')throw blocked()
   const url=BACKEND+'/rest/v1/rpc/'+endpoint
   let used=false
   const completed=new Promise((resolve,reject)=>{
    listener=async event=>{
     if(event.method!=='Fetch.requestPaused')return
     const x=event.params,request=x?.request
     if(request?.url!==url||request?.method!=='POST'||used){
      try{await send('Fetch.failRequest',{requestId:x.requestId,errorReason:'BlockedByClient'})}catch{}
      reject(blocked());return
     }
     used=true
     try{
      // Fetch.requestPaused may omit postData. Ask Chrome for the authentic
      // paused request body; do not replace or replay the browser-generated UUID.
      const raw=typeof request.postData==='string'?request.postData:
       (await send('Fetch.getRequestPostData',{requestId:x.requestId})).postData
      if(typeof raw!=='string'||raw.length>8192)throw blocked()
      const payload=JSON.parse(raw)
      // Arm before the real request leaves Chromium; no application-side nonce override.
      await handle(payload,request)
      await send('Fetch.continueRequest',{requestId:x.requestId})
      resolve()
     }catch{
      try{await send('Fetch.failRequest',{requestId:x.requestId,errorReason:'BlockedByClient'})}catch{}
      reject(blocked())
     }finally{
      listener=null
      try{await send('Fetch.disable')}catch{}
     }
    }
   })
   await send('Fetch.enable',{patterns:[{urlPattern:url,requestStage:'Request'}]})
   try{await action();await completed}catch(e){try{await send('Fetch.disable')}catch{};listener=null;throw e}
  }
 }
 try{
  proc=spawn(binary,['--headless=new','--no-sandbox','--disable-dev-shm-usage',
   '--disable-gpu','--disable-extensions','--no-first-run','--no-default-browser-check',
   '--remote-debugging-port=0','--user-data-dir='+profile,'about:blank'],
   {stdio:['ignore','ignore','ignore']})
  let port=0
  for(let i=0;i<180;i++){
   if(proc.exitCode!==null||proc.signalCode!==null)throw blocked()
   try{const raw=await readFile(join(profile,'DevToolsActivePort'),'utf8');port=Number(raw.split('\n')[0]);if(Number.isInteger(port)&&port>0)break}catch{}
   await sleep(100)
  }
  if(!port)throw blocked()
  let tab
  for(let i=0;i<35;i++){
   try{const r=await fetch('http://127.0.0.1:'+port+'/json/list',{signal:AbortSignal.timeout(2000)})
    if(r.ok){tab=(await r.json()).find(x=>x.type==='page');if(tab?.webSocketDebuggerUrl)break}}catch{}
   await sleep(100)
  }
  if(!tab?.webSocketDebuggerUrl)throw blocked()
  socket=new WebSocket(tab.webSocketDebuggerUrl)
  await Promise.race([
   new Promise((resolve,reject)=>{socket.addEventListener('open',resolve,{once:true});socket.addEventListener('error',reject,{once:true})}),
   sleep(6000).then(()=>{throw blocked()})
  ])
  socket.addEventListener('message',ev=>{
   let m;try{m=JSON.parse(ev.data)}catch{return}
   if(m.id&&outstanding.has(m.id)){
    const job=outstanding.get(m.id);clearTimeout(job.timer);outstanding.delete(m.id)
    if(m.error)job.reject(blocked());else job.resolve(m.result??{})
   }else if(m.method&&listener){void listener(m)}
  })
  await send('Page.enable');await send('Runtime.enable')
  return await fn(browser)
 }finally{
  for(const j of outstanding.values()){clearTimeout(j.timer);j.reject(blocked())}
  try{socket?.close()}catch{}
  try{proc?.kill('SIGTERM')}catch{}
  await rm(profile,{recursive:true,force:true,maxRetries:8,retryDelay:100})
 }
}
