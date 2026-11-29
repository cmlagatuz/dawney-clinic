// Only the reviewed Node harness can invoke this private filesystem IPC.
// Never expose the bearer to stdout, files, page code beyond the existing session, or artifacts.
import {createConnection} from 'node:net'
import {lstatSync,realpathSync} from 'node:fs'
import {dirname,isAbsolute} from 'node:path'
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
export function checkpointPath(path){
 if(typeof path!=='string'||!isAbsolute(path)||Buffer.byteLength(path)>107||realpathSync(path)!==path)throw Error('pending checkpoint path refused')
 const p=lstatSync(path),d=lstatSync(dirname(path))
 if(!p.isSocket()||p.uid!==process.getuid()||(p.mode&0o777)!==0o600||!d.isDirectory()||d.uid!==process.getuid()||(d.mode&0o777)!==0o700)throw Error('pending checkpoint path refused')
 return path
}
export async function checkpoint(runId,session,path=process.env.DAWNEY_PENDING_CHECKPOINT_SOCKET){
 try{
  if(!/^[a-z0-9-]{8,32}$/.test(runId)||!UUID.test(session?.userId??'')||typeof session?.accessToken!=='string'||! /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(session.accessToken))throw Error('invalid')
  const frame=Buffer.from(JSON.stringify({version:1,runId,userId:session.userId,accessToken:session.accessToken})+'\n')
  if(frame.length>16384)throw Error('oversize')
  const socketPath=checkpointPath(path)
  await new Promise((resolve,reject)=>{
   const client=createConnection({path:socketPath,allowHalfOpen:true})
   let response=Buffer.alloc(0),settled=false
   const timer=setTimeout(()=>finish(false),90000)
   function finish(ok){if(settled)return;settled=true;clearTimeout(timer);client.destroy();frame.fill(0);ok?resolve():reject(Error('pending checkpoint refused'))}
   client.once('connect',()=>client.end(frame))
   client.on('data',chunk=>{response=Buffer.concat([response,chunk]);if(response.length>3)finish(false)})
   client.once('end',()=>finish(response.equals(Buffer.from('OK\n'))))
   client.once('error',()=>finish(false))
   client.once('close',()=>finish(false))
  })
 }catch{throw Error('pending checkpoint refused')}
}
