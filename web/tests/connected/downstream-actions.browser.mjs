// Actual React routes; ONLY intercepted synthetic transport, no backend.
// Reuse the already reviewed lifecycle and release fixtures. Explicitly block
// external HTTPS/WSS. Existing fixture clock is isolated to fixture pages.
import test from 'node:test'
import assert from 'node:assert/strict'
import {createServer} from 'vite'
import {fileURLToPath} from 'node:url'
import {withChromium} from '../../../scripts/browser/cdp.mjs'
import {releaseClinicFixture} from '../fixtures/release-clinic-http.mjs'
import {staffLifecycleHttpFixture} from '../fixtures/staff-lifecycle-http.mjs'
import {performLifecycleAction,selectFutureBooking,assertFutureBooking,assertCommunicationsDisabled,FUTURE_MARGIN_MS,clinicDay} from './downstream-actions.mjs'
const root=fileURLToPath(new URL('../../',import.meta.url)),q=JSON.stringify
const uuid=n=>'40000000-0000-4000-8000-'+String(n).padStart(12,'0')
function fullPolicyFixture(){
 const base=window.fetch.bind(window)
 window.fetch=async(input,init)=>{
  const req=new Request(input,init),url=new URL(req.url)
  if(url.origin==='https://issue51-fixtures.supabase.co'&&url.pathname==='/rest/v1/branch_booking_policies'&&req.method==='GET'){
   return new Response(JSON.stringify({branch_id:'40000000-0000-4000-8000-000000000001',is_approved:true,timezone:'Asia/Manila',weekly_hours:Object.fromEntries(['sun','mon','tue','wed','thu','fri','sat'].map(d=>[d,[{open:'00:00',close:'23:59'}]])),holidays:[],lead_minutes:0,max_advance_days:90,slot_step_minutes:5,revision:1}),{headers:{'content-type':'application/json'}})
  }
  return base(input,init)
 }
}
async function withPage(fn){
 process.env.VITE_SUPABASE_URL='https://issue51-fixtures.supabase.co'
 process.env.VITE_SUPABASE_PUBLISHABLE_KEY='sb_publishable_issue51_offline'
 process.env.VITE_PHASE5A_OPS_UI='true'
 process.env.VITE_STAFF_APPOINTMENT_WRITES_ENABLED='true'
 const vite=await createServer({root,server:{host:'127.0.0.1',port:0,strictPort:false},logLevel:'error'})
 try{
  await vite.listen();const origin='http://127.0.0.1:'+vite.httpServer.address().port
  await withChromium(async b=>{
   await b.send('Network.enable');await b.send('Network.setBlockedURLs',{urls:['https://*','wss://*']})
   await b.send('Page.addScriptToEvaluateOnNewDocument',{source:'('+releaseClinicFixture.toString()+')();if(location.pathname==="/app/ops")('+staffLifecycleHttpFixture.toString()+')();if(location.pathname==="/app/appointments")('+fullPolicyFixture.toString()+')()'})
   await fn(ui(b),origin)
  })
 }finally{await vite.close()}
}
function ui(b){
 const wait=(expr,ms=20000)=>b.until(expr,ms)
 const one=(selector,label)=>'(Array.from(document.querySelectorAll('+q(selector)+')).filter(e=>e.getClientRects().length&&e.textContent.trim()==='+q(label)+'))[0]'
 const clickExpr=async expr=>{
  await wait('!!('+expr+')&&!('+expr+').disabled&&('+expr+').getClientRects().length>0')
  assert.equal(await b.value('(()=>{const e='+expr+';if(!e||e.disabled)return false;e.scrollIntoView({block:"center"});e.click();return true})()'),true)
 }
 const field=(label,scope='main')=>'Array.from(document.querySelectorAll('+q(scope+' label')+')).find(e=>e.textContent.trim().startsWith('+q(label)+'))?.querySelector("input,select,textarea")'
 const fill=async(label,value,scope)=>{
  const e=field(label,scope)
  await wait('!!('+e+')&&!('+e+').disabled&&Array.from(('+e+').options).some(o=>o.value==='+q(value)+'&&!o.disabled)')
  assert.equal(await b.value('(()=>{const e='+e+';Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,"value").set.call(e,'+q(value)+');e.dispatchEvent(new Event("input",{bubbles:true}));e.dispatchEvent(new Event("change",{bubbles:true}));return e.value})()'),value)
 }
 return {b,wait,one,field,fill,click:(label,scope='main')=>clickExpr(one(scope+' button',label)),clickSel:s=>clickExpr('document.querySelector('+q(s)+')'),has:(text,scope)=>wait('document.querySelector('+q(scope)+')?.innerText.includes('+q(text)+')'),
 // Fixture count is the intercepted actual RPC invocation, not a real DB.
 requests:()=>b.value('window.__staffLifecycle.get().calls.length')}
}
const db=u=>u.b.value('window.__staffLifecycle.get()')
async function openVisit(u,origin,mode,reset=true){
 await u.b.goto(origin+'/app/ops?actor=staff&case='+mode+(reset?'&reset=1':''))
 await u.wait('!!document.querySelector(".ops-visit button[aria-label]")||!!document.querySelector(".ops-closed summary")')
 if(await u.b.value('!document.querySelector(".ops-visit button[aria-label]")&&!!document.querySelector(".ops-closed summary")'))await u.clickSel('.ops-closed summary')
 await u.clickSel('.ops-visit button[aria-label]')
}
async function step(u,action,before,after,revision){
 const pre=await db(u)
 const result=await performLifecycleAction(u,action,before,after)
 assert.equal(result.revision,revision)
 const post=await db(u)
 assert.equal(post.calls.length,pre.calls.length+1)
 const call=post.calls.at(-1).body
 assert.equal(call.p_action,action)
 assert.equal(call.p_expected_revision,revision-1)
 assert.equal(call.p_branch,uuid(1));assert.equal(call.p_appointment,uuid(11))
 assert.match(call.p_request_id,/^[0-9a-f-]{36}$/i)
 assert.equal(post.receipts[call.p_request_id].result.revision,revision)
 assert.equal(Object.keys(post.receipts).length,Object.keys(pre.receipts).length+1)
 assert.equal(post.booking.lifecycle_revision,revision)
 assert.equal(await u.b.value('window.__cloudIntegrated.directWrites.length'),0)
}
test('shared corrected lifecycle helper: single confirm/check-in and explicit complete; fresh reload',{timeout:150000},async()=>withPage(async(u,origin)=>{
 await openVisit(u,origin,'encounter')
 await step(u,'confirm','Requested','Confirmed',2)
 await step(u,'check_in','Confirmed','Checked in',3)
 await step(u,'complete','Checked in','Completed',4)
 assert.deepEqual((await db(u)).calls.map(x=>x.body.p_action),['confirm','check_in','complete'])
 await openVisit(u,origin,'encounter',false)
 await u.wait('document.querySelector(".lifecycle-status .badge")?.textContent==="Completed"&&document.querySelector(".lifecycle-status strong")?.textContent==="4"')
 assert.equal((await db(u)).calls.length,3)
}))
test('shared corrected lifecycle helper: decline, no-show and cancel require Apply; one receipt each',{timeout:150000},async()=>withPage(async(u,origin)=>{
 await openVisit(u,origin,'receptionist')
 await step(u,'decline','Requested','Cancelled',2)
 await openVisit(u,origin,'no-show')
 await step(u,'confirm','Requested','Confirmed',2)
 await step(u,'no_show','Confirmed','No show',3)
 await openVisit(u,origin,'receptionist')
 await step(u,'confirm','Requested','Confirmed',2)
 await step(u,'cancel','Confirmed','Cancelled',3)
 assert.deepEqual((await db(u)).calls.map(x=>x.body.p_action),['confirm','cancel'])
}))
test('actual owner booking form: full 90-day 5-minute policy, later enabled radio and exact selected UTC',{timeout:90000},async()=>withPage(async(u,origin)=>{
 for(const width of [360,1440]){
  await u.b.send('Emulation.setDeviceMetricsOverride',{width,height:900,deviceScaleFactor:1,mobile:false})
  await u.b.goto(origin+'/app/appointments?actor=owner&reset=1')
  const form='form[aria-label="Appointment request"]'
  await u.wait('!!document.querySelector('+q(form)+')')
  await u.fill('Service',uuid(3),form)
  const selected=await selectFutureBooking(u,form)
  const now=await u.b.value('Date.now()')
  assert.ok(selected.day>clinicDay(now))
  assert.ok(Date.parse(selected.start)-now>=FUTURE_MARGIN_MS)
  assert.equal(Date.parse(selected.start)%300000,0)
  assert.ok(await u.b.value('('+u.field('Date',form)+').options.length>=90'))
  assert.equal(await u.b.value('document.querySelector('+q(form+' input[name=slot]:checked')+')?.value'),selected.start)
  await assertFutureBooking(u,selected.day,selected.start)
  assert.equal(await u.b.value('window.__cloudIntegrated.rpcs.length'),0)
  assert.equal(await u.b.value('document.documentElement.scrollWidth<=innerWidth'),true)
  console.log('DOWNSTREAM_FUTURE_SLOT_PASS',width,'marginMs='+String(Date.parse(selected.start)-now))
 }
}))
test('actual staff communications controls exist and disabled; disposable removal and enable negative checks',{timeout:90000},async()=>withPage(async(u,origin)=>{
 await u.b.goto(origin+'/app/communications?actor=staff&case=administrator')
 await u.has('Messaging unavailable','#main-content')
 await assertCommunicationsDisabled(u)
 await u.b.value('document.querySelector(".clinic-communications-blocked button").remove();true')
 await assert.rejects(()=>assertCommunicationsDisabled(u),/expected unavailable/)
 await u.b.goto(origin+'/app/communications?actor=staff&case=administrator')
 await u.has('Messaging unavailable','#main-content')
 await u.b.value('document.querySelector(".clinic-communications-blocked button").disabled=false;true')
 await assert.rejects(()=>assertCommunicationsDisabled(u),/expected unavailable/)
 assert.equal(await u.b.value('window.__cloudIntegrated.directWrites.length'),0)
 assert.equal(await u.b.value('window.__cloudIntegrated.rpcs.length'),0)
}))
