// Actual React /app/ops with existing synthetic fixture; no hosted HTTP or DB.
// Historical mode asserts the reproduced defect, NEVER an integration pass.
import test from 'node:test'
import assert from 'node:assert/strict'
import {createServer} from 'vite'
import {fileURLToPath} from 'node:url'
import {withChromium} from '../../../scripts/browser/cdp.mjs'
import {releaseClinicFixture} from '../fixtures/release-clinic-http.mjs'
const root=fileURLToPath(new URL('../../',import.meta.url)),q=JSON.stringify
const legacy=process.env.CLOUD_NETWORK_EXPECT_LEGACY==='1'
const uuid=n=>'40000000-0000-4000-8000-'+String(n).padStart(12,'0')
const day='2026-11-21',today='2026-11-20',marker='Synthetic future recovery appointment'
const dateField='document.querySelector(".ops-toolbar input[type=date]")'
const branchField='document.querySelector(\'[aria-label="Branch selection"]\')'
const count='[...document.querySelectorAll(".ops-visit")].filter(e=>e.getClientRects().length&&e.innerText.includes('+q(marker)+')).length'
const denied='document.querySelector(".ops-failure h2")?.textContent==="Clinic staff access required"'
const network='document.querySelector(".ops-failure h2")?.textContent==="Cannot reach the clinic database"'
function recoveryFixture(){
 const uuid=n=>'40000000-0000-4000-8000-'+String(n).padStart(12,'0')
 const branch=uuid(1),other=uuid(2),A=uuid(6),B=uuid(7)
 const base=window.fetch.bind(window),remote='https://issue51-fixtures.supabase.co'
 // Capture native fetch BEFORE the fixture via injected closure argument.
 const native=window.__cloudRecoveryNative
 delete window.__cloudRecoveryNative
 const record={id:uuid(11),branch_id:branch,owner_id:uuid(8),pet_id:uuid(9),resource_id:uuid(4),service_id:uuid(3),
  starts_at:'2026-11-21T04:30:00Z',ends_at:'2026-11-21T05:00:00Z',status:'confirmed',concern:'Synthetic future recovery appointment',lifecycle_revision:2}
 localStorage.setItem('cloud.integrated.syntheticBooking',JSON.stringify(record))
 const initial=JSON.parse(localStorage.getItem('dawney.auth.v1'))
 const multi=new URL(location.href).searchParams.get('case')==='multi'
 let active=A,held=null
 const f=window.__networkRecovery={holdNextAuth(){let release;const promise=new Promise(r=>{release=r});held={promise,release,started:false}},releaseAuth(){held?.release()},authHeld:false,fault:'none',nativeFailures:0,authFailures:0,membershipFailures:0,authReads:0,membershipReads:0,branchChecks:0,queueReads:0,unexpected:0,writes:0,
  switchToken(){
   const p=initial.access_token.split('.')
   const encode=x=>btoa(JSON.stringify(x)).replace(/=/g,'').replace(/\+/g,'-').replace(/\//g,'_')
   return {access_token:p[0]+'.'+encode({...JSON.parse(atob(p[1].replace(/-/g,'+').replace(/_/g,'/'))),sub:B})+'.'+p[2],refresh_token:'synthetic-other'}
  }}
 const reply=(data,status=200)=>new Response(JSON.stringify(data),{status,headers:{'content-type':'application/json'}})
 const actor=req=>{try{return JSON.parse(atob(req.headers.get('authorization').split(' ')[1].split('.')[1].replace(/-/g,'+').replace(/_/g,'/'))).sub}catch{return null}}
 const readRpc=new Set(['assert_staff_branch','get_branch_dashboard_counts'])
 window.fetch=async(input,init)=>{
  const req=new Request(input,init),u=new URL(req.url)
  if(u.origin!==remote)return base(input,init)
  const path=u.pathname,id=actor(req),isAuth=path==='/auth/v1/user',isMembership=path==='/rest/v1/staff_memberships'
  if(req.method!=='GET'&&!(req.method==='POST'&&readRpc.has(path.split('/').at(-1)))){f.writes++;return reply({code:'42501',message:'Denied'},403)}
  if(isAuth){
   f.authReads++
   if(held&&!held.started){held.started=true;f.authHeld=true;await held.promise;f.authHeld=false}
  }
  if(isMembership)f.membershipReads++
  if(f.fault==='offline'||f.fault==='queue-offline'&&path==='/rest/v1/appointments'){
   try{const res=await native(location.origin+'/__cloud-network-probe',{cache:'no-store'});if(!res.ok)throw Error('Probe failed')}
   catch(error){f.nativeFailures++;if(isAuth)f.authFailures++;if(isMembership)f.membershipFailures++;throw error}
  }
  if(f.fault==='auth'&&isAuth){f.authFailures++;throw TypeError('Failed to fetch')}
  if(f.fault==='membership'&&isMembership){f.membershipFailures++;throw TypeError('Failed to fetch')}
  if(isAuth){
   if(id===B){active=B;return reply({...initial.user,id:B,email:'fixture-other@example.test'})}
   if(id!==A||f.fault==='auth-denial')return reply({message:'JWT expired'},401)
   return reply(initial.user)
  }
  if(isMembership)return reply(id===A&&active===A&&f.fault!=='revoked'?[{user_id:A,role:'receptionist',is_active:true}]:[])
  if(path==='/rest/v1/staff_branch_memberships')return reply(id===A&&active===A&&f.fault!=='revoked'?(multi?[branch,other]:[branch]).map(branch_id=>({user_id:A,branch_id,role:'receptionist',is_active:true})):[])
  if(path==='/rest/v1/rpc/assert_staff_branch'||path==='/rest/v1/rpc/get_branch_dashboard_counts'){
   const body=await req.json()
   if(id!==A||active!==A||f.fault==='revoked'||f.fault==='branch-denial'&&body.p_branch===branch||![branch,...(multi?[other]:[])].includes(body.p_branch))return reply({code:'42501',message:'Branch access not authorized'},403)
   if(path.endsWith('assert_staff_branch')){f.branchChecks++;return reply(body.p_branch)}
   return reply([{patients:body.p_branch===branch?1:0,requested_appointments:0,confirmed_appointments:body.p_branch===branch?1:0}])
  }
  if(path==='/rest/v1/appointments'){
   const selected=u.searchParams.get('branch_id')?.replace(/^eq\./,'')
   if(id!==A||active!==A||f.fault==='revoked'||![branch,...(multi?[other]:[])].includes(selected)){f.unexpected++;return reply({code:'42501',message:'Branch denied'},403)}
   const bounds=u.searchParams.getAll('starts_at'),from=bounds.find(x=>x.startsWith('gte.'))?.slice(4),to=bounds.find(x=>x.startsWith('lt.'))?.slice(3)
   if(!from||!to){f.unexpected++;return reply({code:'42501',message:'Window required'},403)}
   f.queueReads++
   return reply(selected===branch&&Date.parse(from)<=Date.parse(record.starts_at)&&Date.parse(to)>Date.parse(record.starts_at)?[record]:[])
  }
  return base(input,init)
 }
}
async function withPage(fn){
 process.env.VITE_SUPABASE_URL='https://issue51-fixtures.supabase.co'
 process.env.VITE_SUPABASE_PUBLISHABLE_KEY='sb_publishable_issue51_offline'
 process.env.VITE_PHASE5A_OPS_UI='true'
 const vite=await createServer({root,server:{host:'127.0.0.1',port:0,strictPort:false},logLevel:'error',plugins:[{name:'cloud-network-probe',configureServer(server){server.middlewares.use('/__cloud-network-probe',(_req,res)=>{res.statusCode=204;res.setHeader('Cache-Control','no-store');res.end()})}}]})
 try{
  await vite.listen();const origin='http://127.0.0.1:'+vite.httpServer.address().port
  await withChromium(async b=>{
   await b.send('Network.enable');await b.send('Network.setBlockedURLs',{urls:['https://*','wss://*']})
   await b.send('Page.addScriptToEvaluateOnNewDocument',{source:'window.__cloudRecoveryNative=window.fetch.bind(window);('+releaseClinicFixture.toString()+')();('+recoveryFixture.toString()+')()'})
   await fn(b,origin)
  })
 }finally{await vite.close()}
}
const wait=(b,e,ms=20000)=>b.until(e,ms)
const click=(b,s)=>b.value('(()=>{const e=document.querySelector('+q(s)+');if(!e||e.disabled)return false;e.click();return true})()').then(v=>assert.equal(v,true))
const refresh=b=>click(b,'button[aria-label="Refresh authorized branch appointments and counts"]')
const retry=b=>click(b,'.ops-failure button')
const recheck=async b=>{await wait(b,'[...document.querySelectorAll("button")].some(e=>e.textContent.trim()==="Recheck staff permissions")');assert.equal(await b.value('(()=>{const e=[...document.querySelectorAll("button")].find(e=>e.textContent.trim()==="Recheck staff permissions");if(!e||e.disabled)return false;e.click();return true})()'),true)}
const chooseBranch=(b,id)=>b.value('(()=>{const e='+branchField+'?.querySelector("select");if(!e)return false;Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,"value").set.call(e,'+q(id)+');e.dispatchEvent(new Event("input",{bubbles:true}));e.dispatchEvent(new Event("change",{bubbles:true}));return e.value==='+q(id)+'})()').then(v=>assert.equal(v,true))
const branchMatch='(()=>{const e='+branchField+';if(e?.dataset.selectedBranch!==undefined)return e.dataset.selectedBranch==='+q(uuid(1))+';const s=e?.querySelector("select");return s?s.value==='+q(uuid(1))+':e?.querySelector("strong")?.textContent==="Synthetic Naga"})()'
const context=b=>b.value('({route:location.pathname==="/app/ops"?"ops":location.pathname==="/auth/signin"?"signin":"other",branchMatch:!!('+branchMatch+'),dateMatch:'+dateField+'?.value==='+q(day)+',failure:'+denied+'?"denied":'+network+'?"network":document.querySelector(".ops-failure")?"other":"none",readStatus:document.querySelector(".ops-failure")?"failed":document.querySelector(".ops-visit")?"rows":document.querySelector("#main-content")?.innerText.includes("No appointments in this window")?"empty":"other",matchingRows:'+count+'})')
async function safeLog(b,stage){const data=await context(b);console.log('NETWORK_RECOVERY '+stage+' '+JSON.stringify(data));return data}
const stats=b=>b.value('(()=>{const f=window.__networkRecovery;return {auth:f.authReads,membership:f.membershipReads,branch:f.branchChecks,queue:f.queueReads,authFailures:f.authFailures,membershipFailures:f.membershipFailures,nativeFailures:f.nativeFailures,writes:f.writes,unexpected:f.unexpected+window.__cloudIntegrated.unexpected.length,directWrites:window.__cloudIntegrated.directWrites.length}})()')
async function noWrites(b){const s=await stats(b);assert.equal(s.writes+s.unexpected+s.directWrites,0)}
async function noPrivate(b){assert.equal(await b.value('!document.querySelector(".ops-visit")&&!document.body.innerText.includes('+q(marker)+')'),true)}
async function open(b,origin,width=1440,theme='light',multi=false){
 await b.send('Emulation.setDeviceMetricsOverride',{width,height:900,deviceScaleFactor:1,mobile:false})
 await b.goto(origin+'/app/ops?actor=staff&case='+(multi?'multi':'receptionist')+'&theme='+theme+'&reset=1')
 if(multi){await wait(b,'!!('+branchField+'?.querySelector("select"))');await chooseBranch(b,uuid(1))}
 await wait(b,'!!'+dateField)
 assert.equal(await b.value('(()=>{const e='+dateField+';Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,"value").set.call(e,'+q(day)+');e.dispatchEvent(new Event("input",{bubbles:true}));e.dispatchEvent(new Event("change",{bubbles:true}));return e.value})()'),day)
 await wait(b,count+'===1')
 assert.equal(await b.value('document.querySelector("#main-content").innerText.includes("Signed in as Receptionist")'),true)
 assert.equal((await context(b)).branchMatch,true)
 assert.equal((await context(b)).dateMatch,true)
 assert.equal(await b.value('document.documentElement.scrollWidth<=innerWidth'),true)
}
async function arm(b,fault){await b.value('window.__networkRecovery.fault='+q(fault)+';true')}
async function transport(b,offline){await b.send('Network.emulateNetworkConditions',{offline,latency:0,downloadThroughput:offline?0:-1,uploadThroughput:offline?0:-1})}
async function journey(b,origin,fault,width,theme,historical){
 await open(b,origin,width,theme)
 const before=await stats(b)
 await arm(b,fault)
 const offline=fault==='offline'||fault==='queue-offline'
 try{
  if(offline){await transport(b,true);await wait(b,'navigator.onLine===false')}
  await refresh(b)
  if(historical)await wait(b,denied+'&&[...document.querySelectorAll("button")].some(e=>e.textContent.trim()==="Recheck staff permissions")',30000)
  else await wait(b,network+'&&!!document.querySelector(".ops-failure button")',30000)
  await noPrivate(b);await safeLog(b,'failed')
  const failed=await stats(b)
  if(offline)assert.ok(failed.nativeFailures>before.nativeFailures)
  if(fault==='auth'||fault==='offline')assert.ok(failed.authFailures>before.authFailures)
  if(fault==='membership')assert.ok(failed.membershipFailures>before.membershipFailures)
 }finally{if(offline)await transport(b,false)}
 await arm(b,'none')
 if(offline)await wait(b,'navigator.onLine===true')
 // No navigation, clock change or date re-selection.
 const beforeRetry=await stats(b)
 await b.value('window.__networkRecovery.holdNextAuth();true')
 if(historical)await recheck(b);else await retry(b)
 await wait(b,'window.__networkRecovery.authHeld===true')
 await noPrivate(b)
 await b.value('window.__networkRecovery.releaseAuth();true')
 if(historical){
  await wait(b,dateField+'?.value==='+q(today)+'&&document.querySelector("#main-content")?.innerText.includes("No appointments in this window")')
  const state=await safeLog(b,'historical-recovery')
  assert.deepEqual(state,{route:'ops',branchMatch:true,dateMatch:false,failure:'none',readStatus:'empty',matchingRows:0})
 }else{
  await wait(b,count+'===1')
  const state=await safeLog(b,'corrected-recovery')
  assert.deepEqual(state,{route:'ops',branchMatch:true,dateMatch:true,failure:'none',readStatus:'rows',matchingRows:1})
  assert.equal(await b.value('document.documentElement.scrollWidth<=innerWidth'),true)
 }
 const after=await stats(b)
 assert.ok(after.auth>beforeRetry.auth&&after.membership>beforeRetry.membership&&after.branch>beforeRetry.branch&&after.queue>beforeRetry.queue,'fresh verified reads after explicit retry')
 await noWrites(b)
}
test('native Chromium offline refresh and future-date recovery at staff identity verification',{timeout:120000},()=>withPage((b,o)=>journey(b,o,'offline',360,'dark',legacy)))
test('returned Auth transport failure and explicit recovery',{timeout:120000},()=>withPage((b,o)=>journey(b,o,'auth',1440,'light',legacy)))
test('returned membership transport failure and explicit recovery',{timeout:120000},()=>withPage((b,o)=>journey(b,o,'membership',768,'dark',legacy)))
test('native Chromium offline queue read retains future-date intent after retry',{timeout:120000},()=>withPage((b,o)=>journey(b,o,'queue-offline',1440,'light',false)))
test('genuine revoked access and branch/account switch clear private rows and prior date intent',{timeout:120000},()=>withPage(async(b,o)=>{
 await open(b,o,360,'light',true)
 await chooseBranch(b,uuid(2))
 await wait(b,dateField+'?.value==='+q(today)+'&&document.querySelector("#main-content")?.innerText.includes("No appointments in this window")')
 await noPrivate(b)
 await chooseBranch(b,uuid(1));await wait(b,dateField+'?.value==='+q(today))
 await b.value('(()=>{const e='+dateField+';Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,"value").set.call(e,'+q(day)+');e.dispatchEvent(new Event("input",{bubbles:true}));e.dispatchEvent(new Event("change",{bubbles:true}));return true})()')
 await wait(b,count+'===1')
 await arm(b,'revoked');await refresh(b);await wait(b,denied);await noPrivate(b)
 assert.equal(await b.value('!!document.querySelector(".ops-failure button")'),false)
 const revoked=await safeLog(b,'revoked')
 assert.deepEqual(revoked,{route:'ops',branchMatch:false,dateMatch:false,failure:'denied',readStatus:'failed',matchingRows:0})
 await open(b,o,768,'dark',true)
 await arm(b,'branch-denial');await refresh(b)
 await wait(b,denied+'&&'+branchField+'?.querySelector("select")?.value===""')
 await noPrivate(b);assert.equal(await b.value('!!'+dateField),false)
 const branchDenied=await safeLog(b,'branch-denied')
 assert.deepEqual(branchDenied,{route:'ops',branchMatch:false,dateMatch:false,failure:'denied',readStatus:'failed',matchingRows:0})
 await chooseBranch(b,uuid(2));await wait(b,dateField+'?.value==='+q(today)+'&&document.querySelector("#main-content")?.innerText.includes("No appointments in this window")')
 await noPrivate(b);await noWrites(b)
 await open(b,o,1440,'dark')
 const switched=await b.value('(async()=>{const {supabase}=await import("/src/lib/supabase.ts");const {data,error}=await supabase.auth.setSession(window.__networkRecovery.switchToken());return !error&&data.user?.id==='+q(uuid(7))+'})()')
 assert.equal(switched,true)
 await wait(b,denied);await noPrivate(b)
 assert.deepEqual(await safeLog(b,'account-changed'),{route:'ops',branchMatch:false,dateMatch:false,failure:'denied',readStatus:'failed',matchingRows:0})
 await noWrites(b)
}))
