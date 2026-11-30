// Actual /app/ops React route, disposable synthetic transport. No provider.
// The optional boundary fault injection tests the accepted ASTRA interface
// independently of the frozen parent's historical shared staff adapter.
import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {mkdtemp,rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {createServer} from 'vite'
import {fileURLToPath} from 'node:url'
import {withChromium} from '../../scripts/browser/cdp.mjs'
import {releaseClinicFixture} from './fixtures/release-clinic-http.mjs'
const root=fileURLToPath(new URL('../',import.meta.url)),q=JSON.stringify
const legacy=!readFileSync(new URL('../src/staff-read-contract.mjs',import.meta.url),'utf8').includes('STAFF_READ_TRANSIENT')
const uuid=n=>'40000000-0000-4000-8000-'+String(n).padStart(12,'0')
const day='2026-11-21',marker='Synthetic authorization generation A',markerB='Synthetic authorization generation B'
const field='document.querySelector(".ops-toolbar input[type=date]")'
const branch='document.querySelector(\'[aria-label="Branch selection"]\')?.dataset.selectedBranch'
const main='document.querySelector("#main-content")'
const privateState='!!'+main+'?.querySelector(".ops-visit,.ops-kpis,.ops-week,.ops-resources,.lifecycle-status,.lifecycle-confirm,.lifecycle-buttons button,.ops-board")'
const failure='document.querySelector(".ops-failure h2")?.textContent'
const network=failure+'==="Cannot reach the clinic database"'
const denied=failure+'==="Clinic staff access required"'
const unverified=failure+'==="The clinic data could not be loaded"'
function securityFixture(){
 const uuid=n=>'40000000-0000-4000-8000-'+String(n).padStart(12,'0')
 const branch=uuid(1),A=uuid(6),B=uuid(7),remote='https://issue51-fixtures.supabase.co'
 const base=window.fetch.bind(window),initial=JSON.parse(localStorage.getItem('dawney.auth.v1'))
 const qs=new URL(location.href).searchParams
 const row={id:uuid(11),branch_id:branch,owner_id:uuid(8),pet_id:uuid(9),resource_id:uuid(4),
  service_id:uuid(3),starts_at:'2026-11-21T04:30:00Z',ends_at:'2026-11-21T05:00:00Z',
  status:'checked_in',concern:'Synthetic authorization generation A',lifecycle_revision:3}
 const rowB={...row,id:uuid(21),pet_id:uuid(22),owner_id:uuid(23),concern:'Synthetic authorization generation B'}
 const fixture=window.__opsSecurity={role:qs.get('initial-role')||'administrator',fault:'none',hold:false,holds:[],closedFault:null,lifecycleHold:'none',skipFault:0,lifecycleFaultHits:0,
  closedHits:0,authReads:0,memberReads:0,branchReads:0,assertReads:0,queueReads:0,countReads:0,detailReads:0,encounterReads:0,
  authFailures:0,memberFailures:0,writes:0,unexpected:0,revoked:false,active:A,marker:row.concern,
  release(id){const h=this.holds.find(x=>x.id===id);if(!h||h.released)throw Error('Invalid synthetic barrier');h.released=true;h.resolve()},
  releaseAll(){for(const h of this.holds)if(!h.released)this.release(h.id)},
  pending(){return this.holds.filter(h=>!h.released).map(({id,kind,from,actor})=>({id,kind,from,actor}))},
  switchToken(){
   const p=initial.access_token.split('.')
   const encode=x=>btoa(JSON.stringify(x)).replace(/=/g,'').replace(/\+/g,'-').replace(/\//g,'_')
   const payload=JSON.parse(atob(p[1].replace(/-/g,'+').replace(/_/g,'/')))
   return {access_token:p[0]+'.'+encode({...payload,sub:B})+'.'+p[2],refresh_token:'synthetic-other'}
  },
  takeClosedFault(){
   const fault=this.closedFault
   if(!fault)return null
   this.closedFault=null;this.closedHits++
   return fault
  }
 }
 const reply=(data,status=200)=>new Response(JSON.stringify(data),{status,headers:{'content-type':'application/json'}})
 const actor=req=>{try{return JSON.parse(atob(req.headers.get('authorization').split(' ')[1].split('.')[1].replace(/-/g,'+').replace(/_/g,'/'))).sub}catch{return null}}
 const role=id=>id===B?'receptionist':fixture.role
 async function held(kind,id,from,data){
  if(fixture.hold&&['queue','counts'].includes(kind)||fixture.lifecycleHold===kind){
   let resolve
   const gate=new Promise(r=>{resolve=r})
   fixture.holds.push({id:fixture.holds.length+1,kind,actor:id,from,resolve,released:false})
   await gate
  }
  return reply(data)
 }
 function authorizationFault(stage){
  const f=fixture.fault
  if(!f.startsWith(stage+':'))return null
  if(fixture.skipFault>0){fixture.skipFault--;return null}
  if(stage==='assert'||stage==='branch')fixture.lifecycleFaultHits++
  if(stage==='auth')fixture.authFailures++;else fixture.memberFailures++
  const mode=f.slice(stage.length+1)
  if(mode==='throw')throw TypeError('Failed to fetch')
  if(mode==='return')return reply({message:'Failed to fetch'},503)
  if(mode==='401'||mode==='403')return reply({code:mode,message:'Failed to fetch'},Number(mode))
  if(mode==='42501')return reply({code:'42501',message:'Failed to fetch'},403)
  if(mode==='unknown')return reply({code:'UNRECOGNIZED_AUTH_FAILURE',message:'Unknown synthetic failure'},400)
  if(mode==='malformed')return reply(stage==='auth'?{id:42,email_confirmed_at:null}:{unexpected:true})
  throw Error('Unknown fixture fault')
 }
 window.fetch=async(input,init)=>{
  const req=new Request(input,init),u=new URL(req.url)
  if(u.origin!==remote)return base(input,init)
  const id=actor(req),path=u.pathname
  if(req.method!=='GET'&&!(req.method==='POST'&&['assert_staff_branch','get_branch_dashboard_counts'].includes(path.split('/').at(-1)))){
   fixture.writes++;return reply({code:'42501',message:'Denied'},403)
  }
  if(path==='/auth/v1/user'){
   fixture.authReads++
   const fail=authorizationFault('auth');if(fail)return fail
   if(id===B){fixture.active=B;return reply({...initial.user,id:B,email:'fixture-other@example.test'})}
   if(id!==A)return reply({message:'JWT expired'},401)
   return reply(initial.user)
  }
  if(path==='/rest/v1/staff_memberships'){
   fixture.memberReads++
   const fail=authorizationFault('member');if(fail)return fail
   const uid=u.searchParams.get('user_id')?.replace(/^eq\./,'')
   return reply(uid===id&&[A,B].includes(id)&&!(fixture.revoked&&id===A)?[{user_id:id,role:role(id),is_active:true}]:[])
  }
  if(path==='/rest/v1/staff_branch_memberships'){
   fixture.branchReads++
   const fail=authorizationFault('branch');if(fail)return fail
   const uid=u.searchParams.get('user_id')?.replace(/^eq\./,'')
   return reply(uid===id&&[A,B].includes(id)&&!(fixture.revoked&&id===A)?[{user_id:id,branch_id:branch,role:role(id),is_active:true}]:[])
  }
  if(path==='/rest/v1/rpc/assert_staff_branch'||path==='/rest/v1/rpc/get_branch_dashboard_counts'){
   const body=await req.json()
   if(body.p_branch!==branch||![A,B].includes(id)||fixture.revoked&&id===A)return reply({code:'42501',message:'Branch denied'},403)
   if(path.endsWith('assert_staff_branch')){
    fixture.assertReads++
    if(fixture.fault==='assert:network')return reply({message:'Failed to fetch'},503)
    const fail=authorizationFault('assert');if(fail)return fail
    return reply(branch)
   }
   fixture.countReads++
   return held('counts',id,'',[{patients:id===B?2:1,requested_appointments:0,confirmed_appointments:0}])
  }
  if(path==='/rest/v1/appointments'){
   const selected=u.searchParams.get('branch_id')?.replace(/^eq\./,'')
   if(selected!==branch||![A,B].includes(id)||fixture.revoked&&id===A){fixture.unexpected++;return reply({code:'42501',message:'Branch denied'},403)}
   const record=id===B?rowB:{...row,concern:fixture.marker}
   if((u.searchParams.get('select')||'').includes('lifecycle_revision')){
    fixture.detailReads++
    if(fixture.fault==='detail:network')return reply({message:'Failed to fetch'},503)
    return held('detail',id,'',u.searchParams.get('id')==='eq.'+record.id?record:null)
   }
   const bounds=u.searchParams.getAll('starts_at'),from=bounds.find(x=>x.startsWith('gte.'))?.slice(4),to=bounds.find(x=>x.startsWith('lt.'))?.slice(3)
   if(!from||!to){fixture.unexpected++;return reply({code:'42501',message:'Window required'},403)}
   fixture.queueReads++
   if(fixture.fault==='queue:network')throw TypeError('Failed to fetch')
   return held('queue',id,from,Date.parse(from)<=Date.parse(record.starts_at)&&Date.parse(to)>Date.parse(record.starts_at)?[record]:[])
  }
  if(path==='/rest/v1/branch_encounters'){
   fixture.encounterReads++
   if(fixture.fault==='encounter:network')return reply({message:'Failed to fetch'},503)
   return held('encounter',id,'',role(id)==='receptionist'?[]:[{id:uuid(30)}])
  }
  return base(input,init)
 }
}
function closedBoundaryFixture(){
 return {name:'cloud-operations-closed-auth-interface-fixture',enforce:'pre',transform(source,id){
  if(!id.endsWith('/src/staff-read-contract.mjs'))return
  const signature='export async function verifyStaffFromRls(db, userId) {'
  if(!source.includes(signature))throw Error('Staff reader signature changed; reconcile fixture explicitly')
  // No normal success is fabricated. All unarmed reads use the exact source
  // from this checkout. Inject only a rejection at the accepted interface.
  return source.replace(signature,'async function originalVerifyStaffFromRls(db, userId) {')+
   '\nexport async function verifyStaffFromRls(db,userId){const f=window.__opsSecurity?.takeClosedFault();if(f){throw Object.assign(Error(f.message||"Synthetic authorization rejected"),f)}return originalVerifyStaffFromRls(db,userId)}\n'
 }}
}
async function withPage(fn){
 process.env.VITE_SUPABASE_URL='https://issue51-fixtures.supabase.co'
 process.env.VITE_SUPABASE_PUBLISHABLE_KEY='sb_publishable_issue51_offline'
 process.env.VITE_PHASE5A_OPS_UI='true'
 process.env.VITE_STAFF_APPOINTMENT_WRITES_ENABLED='true'
 // Each fixture owns its optimizer cache; parallel frontend suites must not
 // invalidate its Vite module graph or trigger a synthetic session reload.
 const cacheDir=await mkdtemp(join(tmpdir(),'cloud-ops-vite-'))
 let vite
 try{
  vite=await createServer({root,cacheDir,server:{host:'127.0.0.1',port:0,strictPort:false},logLevel:'error',plugins:[closedBoundaryFixture()]})
  await vite.listen()
  await withChromium(async b=>{
   await b.send('Network.enable');await b.send('Network.setBlockedURLs',{urls:['https://*','wss://*']})
   await b.send('Page.addScriptToEvaluateOnNewDocument',{source:'('+releaseClinicFixture.toString()+')();('+securityFixture.toString()+')()'})
   await fn(b,'http://127.0.0.1:'+vite.httpServer.address().port)
  })
 }finally{
  try{await vite?.close()}finally{await rm(cacheDir,{recursive:true,force:true})}
  for(const k of ['VITE_SUPABASE_URL','VITE_SUPABASE_PUBLISHABLE_KEY','VITE_PHASE5A_OPS_UI','VITE_STAFF_APPOINTMENT_WRITES_ENABLED'])delete process.env[k]
 }
}
const wait=(b,e,ms=20000)=>b.until(e,ms)
const run=(b,code)=>b.value(code+';true')
const set=(b,k,v)=>run(b,'window.__opsSecurity['+q(k)+']='+q(v))
const count=(b,k)=>b.value('window.__opsSecurity['+q(k)+']')
const click=async(b,selector)=>assert.equal(await b.value('(()=>{const e=document.querySelector('+q(selector)+');if(!e||e.disabled)return false;e.click();return true})()'),true)
const label=async(b,text)=>assert.equal(await b.value('(()=>{const e=[...document.querySelectorAll("#main-content button")].find(x=>x.textContent.trim()==='+q(text)+'&&!x.disabled);if(!e)return false;e.click();return true})()'),true)
const refresh=b=>click(b,'button[aria-label="Refresh authorized branch appointments and counts"]')
const retry=b=>click(b,'.ops-failure button')
const noPrivate=async b=>{
 assert.equal(await b.value(privateState),false,'all protected rows, counts, week and action controls must be absent')
 assert.equal(await b.value(main+'?.innerText.includes('+q(marker)+')||'+main+'?.innerText.includes('+q(markerB)+')'),false)
}
const noWrites=async b=>assert.equal(await b.value('window.__opsSecurity.writes+window.__opsSecurity.unexpected+window.__cloudIntegrated.directWrites.length+window.__cloudIntegrated.rpcs.length'),0)
const row=mark=>'[...document.querySelectorAll(".ops-visit")].filter(e=>e.innerText.includes('+q(mark)+')).length===1'
const role=role=>main+'?.innerText.includes('+q('Signed in as '+role)+')'
const complete='[...document.querySelectorAll(".appointment-lifecycle button")].some(e=>e.textContent.trim()==="Complete visit"&&!e.disabled)'
const noComplete='![...document.querySelectorAll(".appointment-lifecycle button")].some(e=>e.textContent.trim().includes("Complete visit"))'
async function pickDate(b,date=day){
 try{await wait(b,'!!'+field)}catch(e){
  const state=await b.value('({path:location.pathname,rootReady:!!document.querySelector("#root")?.childElementCount,mainReady:!!document.querySelector("#main-content"),failure:!!document.querySelector(".ops-failure"),fixtureReady:!!window.__opsSecurity,auth:window.__opsSecurity?.authReads,member:window.__opsSecurity?.memberReads,branch:window.__opsSecurity?.branchReads,assert:window.__opsSecurity?.assertReads,queue:window.__opsSecurity?.queueReads})').catch(()=>null)
  console.log('OPERATIONS_AUTH_STARTUP_DIAGNOSTIC '+JSON.stringify(state));throw e
 }
 assert.equal(await b.value('(()=>{const e='+field+';Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,"value").set.call(e,'+q(date)+');e.dispatchEvent(new Event("input",{bubbles:true}));e.dispatchEvent(new Event("change",{bubbles:true}));return e.value})()'),date)
}
async function open(b,o,initialRole='administrator',width=1440,theme='light'){
 await b.send('Emulation.setDeviceMetricsOverride',{width,height:900,deviceScaleFactor:1,mobile:false})
 await b.goto(o+'/app/ops?actor=staff&case=administrator&reset=1&initial-role='+initialRole+'&theme='+theme)
 await pickDate(b)
 await wait(b,row(marker)+'&&!!document.querySelector(".ops-kpis")')
 await wait(b,'!document.querySelector(".ops-kpis .skeleton")')
 assert.equal(await b.value(branch),uuid(1))
 assert.equal(await b.value(field+'?.value'),day)
 assert.equal(await b.value('document.documentElement.scrollWidth<=innerWidth'),true)
}
async function select(b){
 await click(b,'.ops-visit button[aria-label]')
 await wait(b,complete)
}
async function pending(b,n){
 await wait(b,'window.__opsSecurity.pending().length>='+n)
 return b.value('window.__opsSecurity.pending()')
}
const release=(b,h)=>run(b,'window.__opsSecurity.release('+h.id+')')
const all=(b)=>run(b,'window.__opsSecurity.releaseAll()')
const closed=(b,kind,code)=>set(b,'closedFault',{kind,code})
async function recovered(b,expectedRole='Receptionist',mark=marker){
 await wait(b,row(mark)+'&&'+role(expectedRole)+'&&!document.querySelector(".ops-kpis .skeleton")')
 assert.equal(await b.value(branch),uuid(1))
 assert.equal(await b.value(field+'?.value'),day)
 assert.equal(await b.value('document.documentElement.scrollWidth<=innerWidth'),true)
}
test('CLOUD Operations fresh same-branch role after transport interruption removes obsolete encounter completion controls',{timeout:120000},()=>withPage(async(b,o)=>{
 for(const [initial,width,theme] of [['administrator',360,'dark'],['veterinarian',1440,'light']]){
  await open(b,o,initial,width,theme);await select(b)
  await label(b,'Complete visit')
  await wait(b,'!!document.querySelector(".lifecycle-confirm")')
  await set(b,'fault','assert:network');await refresh(b)
  await wait(b,network);await noPrivate(b)
  const oldReads=await count(b,'encounterReads'),before=await count(b,'memberReads')
  await set(b,'role','receptionist');await set(b,'fault','none')
  await retry(b);await recovered(b)
  await wait(b,'!!document.querySelector(".lifecycle-status")')
  assert.equal(await b.value(noComplete),true)
  assert.equal(await b.value('!!document.querySelector(".lifecycle-confirm")'),false)
  assert.equal(await count(b,'encounterReads'),oldReads)
  assert.ok(await count(b,'memberReads')>before)
  await noWrites(b)
 }
}))
test('CLOUD Operations authorization rejection clears successful sibling and suppresses late generation after explicit retry',{timeout:120000},()=>withPage(async(b,o)=>{
 await open(b,o);await select(b)
 await set(b,'hold',true);await refresh(b)
 const held=await pending(b,2),dayRead=held.find(h=>h.kind==='queue'),counts=held.find(h=>h.kind==='counts')
 assert.ok(dayRead&&counts)
 await release(b,dayRead)
 await wait(b,row(marker)+'&&'+complete)
 await closed(b,'network','STAFF_READ_TRANSIENT')
 await release(b,counts)
 await wait(b,network);await noPrivate(b)
 assert.equal(await count(b,'closedHits'),1)
 // A second generation fails first while the day response is still held.
 await retry(b)
 const again=await pending(b,2),oldDay=again.find(h=>h.kind==='queue'),badCounts=again.find(h=>h.kind==='counts')
 assert.ok(oldDay&&badCounts)
 await closed(b,'error','STAFF_READ_UNVERIFIED');await release(b,badCounts)
 await wait(b,unverified);await noPrivate(b)
 await set(b,'hold',false);await set(b,'marker','Synthetic fresh retry row')
 await retry(b);await recovered(b,'Administrator','Synthetic fresh retry row')
 await release(b,oldDay)
 await wait(b,'window.__opsSecurity.pending().length===0')
 // Allow a full old response + post-check to settle; no navigation/retry.
 await b.value('new Promise(r=>setTimeout(()=>r(true),500))')
 assert.equal(await b.value(row(marker)),false)
 assert.equal(await b.value(row('Synthetic fresh retry row')),true)
 assert.equal(await count(b,'closedHits'),2)
 await noWrites(b)
}))
test('CLOUD Operations whole-generation week invalidation rejects unknown authorization and old-account siblings',{timeout:120000},()=>withPage(async(b,o)=>{
 await open(b,o,'administrator',768,'dark')
 await label(b,'Schedule');await label(b,'Week')
 await wait(b,'!!document.querySelector(".ops-week .ops-mini")')
 await set(b,'hold',true);await refresh(b)
 const held=await pending(b,9)
 const counts=held.find(h=>h.kind==='counts'),matching=held.filter(h=>h.kind==='queue'&&h.from.startsWith('2026-11-20'))
 assert.ok(counts&&matching.length===2)
 for(const h of matching)await release(b,h)
 await wait(b,'!!document.querySelector(".ops-week .ops-mini")')
 const next=held.find(h=>h.kind==='queue'&&!matching.some(m=>m.id===h.id))
 await closed(b,'error','UNKNOWN_AUTH_RESULT');await release(b,next)
 await wait(b,unverified);await noPrivate(b)
 await all(b)
 await b.value('new Promise(r=>setTimeout(()=>r(true),500))');await noPrivate(b)
 await set(b,'hold',false);await retry(b)
 await wait(b,'!!document.querySelector(".ops-week .ops-mini")&&'+role('Administrator'))
 assert.equal(await b.value(field+'?.value'),day)
 await label(b,'Flow board');await wait(b,row(marker))
 await set(b,'hold',true);await refresh(b);const old=await pending(b,2)
 await set(b,'hold',false)
 const switched=await b.value('(async()=>{const {supabase}=await import("/src/lib/supabase.ts");const {data,error}=await supabase.auth.setSession(window.__opsSecurity.switchToken());return !error&&data.user?.id==='+q(uuid(7))+'})()')
 assert.equal(switched,true)
 // Account B has independent permission and a different appointment. Its
 // initial date is today, not the retained A date. Select the desired day.
 await wait(b,role('Receptionist')+'&&!!'+field);await pickDate(b)
 await wait(b,row(markerB))
 for(const h of old)await release(b,h)
 await b.value('new Promise(r=>setTimeout(()=>r(true),500))')
 assert.equal(await b.value(row(marker)),false)
 assert.equal(await b.value(row(markerB)),true)
 assert.equal(await b.value(role('Administrator')),false)
 assert.equal(await b.value(branch),uuid(1))
 await noWrites(b)
}))
test('CLOUD Operations actual SDK Auth and membership failures before and after reads; legacy reproduction explicitly separated',{timeout:180000},()=>withPage(async(b,o)=>{
 console.log('OPERATIONS_AUTH_ADAPTER_MODE',legacy?'frozen legacy; transport denial reproduction only':'accepted adapter; strict transport classification')
 for(const [fault,post] of [['auth:return',false],['auth:throw',true],['member:return',true],['member:throw',false],['auth:401',false],['member:403',true],['branch:42501',false],['auth:unknown',true],['member:malformed',false]]){
  await open(b,o)
  if(post){
   await set(b,'hold',true);await refresh(b)
   const held=await pending(b,2)
   await release(b,held.find(h=>h.kind==='queue'))
   await wait(b,row(marker))
   await set(b,'fault',fault);await release(b,held.find(h=>h.kind==='counts'))
  }else{await set(b,'fault',fault);await refresh(b)}
  const transport=/:(return|throw)$/.test(fault)
  // Legacy shared adapter collapses returned SDK errors to denial; do not
  // treat that historical reproduction as strict integrated recovery.
  const expect=transport?(legacy?'('+denied+'||'+network+')':network):
   fault.endsWith(':unknown')?(legacy?denied:unverified):denied
  await wait(b,expect,30000);await noPrivate(b)
  assert.ok(await count(b,fault.startsWith('auth:')?'authFailures':'memberFailures')>0)
  if(transport&&!legacy){
   await set(b,'fault','none');await set(b,'hold',false)
   await retry(b);await recovered(b,'Administrator')
  }else if(!transport&&fault.endsWith(':42501')){
   await wait(b,branch+'!=='+q(uuid(1)))
  }
  await all(b);await noWrites(b)
 }
 await open(b,o);await set(b,'revoked',true);await refresh(b)
 await wait(b,denied);await noPrivate(b)
 await wait(b,branch+'!=='+q(uuid(1)))
 await noWrites(b)
}))

test('CLOUD lifecycle-only raw branch and membership authorization failures revoke settled Operations generation',{timeout:180000},()=>withPage(async(b,o)=>{
 // Only arm after the day and counts are fully settled. No shared-reader
 // injection is armed: the actual SDK exercises access() in lifecycle port.
 for(const [fault,skip,expect] of [
  ['assert:return',0,network],['branch:throw',0,network],
  ['assert:unknown',0,unverified],['branch:malformed',0,unverified],
  ['assert:throw',2,network],['branch:return',2,network]
 ]){
  await open(b,o)
  await set(b,'skipFault',skip);await set(b,'fault',fault)
  await click(b,'.ops-visit button[aria-label]')
  await wait(b,expect);await noPrivate(b)
  assert.ok(await count(b,'lifecycleFaultHits')>0)
  assert.equal(await count(b,'detailReads'),skip?1:0)
  assert.equal(await count(b,'encounterReads'),0)
  await set(b,'fault','none');await retry(b);await recovered(b,'Administrator')
  await wait(b,complete);await noWrites(b)
 }
}))
test('CLOUD lifecycle post-detail and linked-encounter authorization failures, ordinary read isolation and stale generations',{timeout:180000},()=>withPage(async(b,o)=>{
 for(const [kind,fault,expect] of [['detail','branch:return',network],['encounter','assert:unknown',unverified]]){
  await open(b,o,'administrator',768,'dark')
  await set(b,'lifecycleHold',kind);await click(b,'.ops-visit button[aria-label]')
  const h=(await pending(b,1)).find(x=>x.kind===kind);assert.ok(h)
  await set(b,'fault',fault);await set(b,'lifecycleHold','none');await release(b,h)
  await wait(b,expect);await noPrivate(b)
  await set(b,'fault','none');await retry(b);await recovered(b,'Administrator')
  await wait(b,complete);await noWrites(b)
 }
 // A failed actual data endpoint is isolated only after fresh access.
 await open(b,o);await set(b,'fault','encounter:network')
 const before=await count(b,'assertReads')
 await click(b,'.ops-visit button[aria-label]')
 await wait(b,'document.querySelector(".appointment-lifecycle")?.innerText.includes("Unable to verify the encounter")')
 assert.equal(await b.value(row(marker)),true);assert.equal(await b.value(complete),false)
 assert.ok(await count(b,'assertReads')>=before+4)
 await noWrites(b)
 // A post-link branch revocation must remove all private context, even
 // when an already received detail and held linkage were both valid.
 await open(b,o);await set(b,'lifecycleHold','encounter');await click(b,'.ops-visit button[aria-label]')
 const revoked=(await pending(b,1)).find(x=>x.kind==='encounter');assert.ok(revoked)
 await set(b,'revoked',true);await set(b,'lifecycleHold','none');await release(b,revoked)
 await wait(b,denied);await noPrivate(b);await noWrites(b)
 // A late rejection from the previous generation must not revoke a new one.
 await open(b,o);await set(b,'lifecycleHold','detail');await click(b,'.ops-visit button[aria-label]')
 const old=(await pending(b,1)).find(x=>x.kind==='detail');assert.ok(old)
 await set(b,'lifecycleHold','none');await refresh(b);await recovered(b,'Administrator')
 await wait(b,complete)
 await set(b,'fault','assert:unknown');await release(b,old)
 await wait(b,'window.__opsSecurity.lifecycleFaultHits>0')
 await set(b,'fault','none')
 await b.value('new Promise(r=>setTimeout(()=>r(true),500))')
 assert.equal(await b.value(row(marker)),true);assert.equal(await b.value(complete),true)
 await noWrites(b)
 // Old account A's linked read cannot alter B's fresh account context.
 await open(b,o);await set(b,'lifecycleHold','encounter');await click(b,'.ops-visit button[aria-label]')
 const stale=(await pending(b,1)).find(x=>x.kind==='encounter');assert.ok(stale)
 await set(b,'lifecycleHold','none')
 assert.equal(await b.value('(async()=>{const {supabase}=await import("/src/lib/supabase.ts");const {data,error}=await supabase.auth.setSession(window.__opsSecurity.switchToken());return !error&&data.user?.id==='+q(uuid(7))+'})()'),true)
 await wait(b,role('Receptionist')+'&&!!'+field);await pickDate(b);await wait(b,row(markerB))
 await release(b,stale);await b.value('new Promise(r=>setTimeout(()=>r(true),500))')
 assert.equal(await b.value(row(markerB)),true);assert.equal(await b.value(row(marker)),false)
 assert.equal(await b.value(complete),false);await noWrites(b)
}))
test('CLOUD lifecycle mutation pre-authorization failure retains original ticket without sending or replaying RPC',{timeout:120000},()=>withPage(async(b,o)=>{
 await open(b,o,'administrator',360,'dark');await select(b);await label(b,'Complete visit')
 await wait(b,'!!document.querySelector(".lifecycle-confirm")')
 await set(b,'fault','assert:return');await label(b,'Apply Complete visit')
 await wait(b,network);await noPrivate(b);await noWrites(b)
 await set(b,'fault','none');await retry(b);await recovered(b,'Administrator')
 await wait(b,"!!document.querySelector('[aria-label=\"Original appointment operation\"]')")
 assert.equal(await b.value('[...document.querySelectorAll(".appointment-lifecycle button")].some(e=>e.textContent==="Retry same request"&&!e.disabled)'),true)
 assert.equal(await b.value(complete),false);await noWrites(b)
}))
