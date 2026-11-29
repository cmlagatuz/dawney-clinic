// Isolated performance evidence ONLY: actual frozen slot modules, synthetic
// select and full runtime policy. No Auth, HTTP API, database, mock receipts,
// connected runner, or appointment submission. Retains the driver's 15s limit.
import assert from 'node:assert/strict'
import {createServer} from 'node:http'
import {readFile} from 'node:fs/promises'
import {createHash} from 'node:crypto'
import {performance} from 'node:perf_hooks'
import {withChromium} from '../../scripts/browser/cdp.mjs'
const mode=process.argv[2]
assert.ok(['baseline','corrected'].includes(mode))
const root=new URL('../src/',import.meta.url)
const policy={timezone:'Asia/Manila',weekly_hours:Object.fromEntries(['sun','mon','tue','wed','thu','fri','sat'].map(d=>[d,[{open:'00:00',close:'23:59'}]])),holidays:[],lead_minutes:0,max_advance_days:90,slot_step_minutes:5}
const now=Date.parse('2026-11-28T20:40:05Z')
const html='<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><label>Service<select id="service"><option value="">Choose a service</option><option value="synthetic">Synthetic visit</option></select></label><label>Date<select id="date"></select></label><script type="module">'+
 'import {generateSlots} from "/public-site/slots.mjs";const policy='+JSON.stringify(policy)+';const now='+now+';const service=document.querySelector("#service");'+
 'service.addEventListener("change",()=>{const start=performance.now();const days=generateSlots(policy,30,now);const date=document.querySelector("#date");date.replaceChildren(...days.map(d=>new Option(d.date,d.date)));window.result={generationMs:performance.now()-start,days};});window.ready=true;</script>'
const modules=new Set(['/booking-contract.mjs','/public-site/slots.mjs'])
const server=createServer(async(req,res)=>{
 try{
  if(req.method!=='GET'){res.writeHead(405).end();return}
  res.setHeader('Content-Security-Policy',"default-src 'none'; script-src 'self' 'unsafe-inline'; connect-src 'none'; base-uri 'none'; form-action 'none'")
  if(req.url==='/'){res.setHeader('Content-Type','text/html; charset=utf-8');res.end(html);return}
  if(!modules.has(req.url)){res.writeHead(404).end();return}
  res.setHeader('Content-Type','text/javascript; charset=utf-8')
  res.end(await readFile(new URL(req.url.slice(1),root)))
 }catch{res.writeHead(500).end()}
})
const sleep=ms=>new Promise(r=>setTimeout(r,ms))
await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve)})
try{
 const origin='http://127.0.0.1:'+server.address().port
 await withChromium(async b=>{
  for(const [width,height] of mode==='baseline'?[[360,740]]:[[360,740],[768,900],[1440,900]]){
   await b.send('Emulation.setDeviceMetricsOverride',{width,height,deviceScaleFactor:1,mobile:false})
   await b.goto(origin)
   await b.until('window.ready===true&&innerWidth==='+width)
   const start=performance.now()
   let dispatchTimeout=false
   try{
    assert.equal(await b.value('(()=>{const e=document.querySelector("#service");Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,"value").set.call(e,"synthetic");e.dispatchEvent(new Event("input",{bubbles:true}));e.dispatchEvent(new Event("change",{bubbles:true}));return e.value==="synthetic"})()'),true)
   }catch(e){
    if(e?.message!=='Chromium command timed out')throw e
    dispatchTimeout=true
   }
   const dispatchMs=Math.round(performance.now()-start)
   console.log('BOOKING_PERF_DISPATCH',JSON.stringify({mode,width,height,dispatchMs,dispatchTimeout,commandLimitMs:15000}))
   // The baseline may block the renderer. Read-only polling only; never
   // dispatch again, never lengthen the existing CDP command deadline.
   let result
   const deadline=Date.now()+300000
   while(Date.now()<deadline){
    try{result=await b.value('window.result');if(result)break}catch(e){if(e?.message!=='Chromium command timed out')throw e}
    await sleep(200)
   }
   assert.ok(result,'full policy generation did not complete within bounded observation')
   const slots=result.days.reduce((n,d)=>n+d.slots.length,0)
   const digest=createHash('sha256').update(JSON.stringify(result.days)).digest('hex')
   assert.ok(result.days.length>=90&&slots>25000)
   assert.equal(await b.value('document.querySelector("#date").options.length'),result.days.length)
   console.log('BOOKING_PERF_COMPLETE',JSON.stringify({mode,width,height,generationMs:Math.round(result.generationMs),days:result.days.length,slots,digest}))
   if(mode==='corrected'){assert.equal(dispatchTimeout,false);assert.ok(dispatchMs<15000);assert.equal(result.days.length,91);assert.equal(slots,25380);assert.equal(digest,'2eae0b8263b3deb5f6b1a0b33fbd8f39004af0d4e12cd5d37caf42a986f1a7d0')}
  }
 })
}finally{await new Promise(r=>server.close(r))}
