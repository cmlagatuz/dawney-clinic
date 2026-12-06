// Explicitly invoked connected acceptance. Never picked up by npm test.
// No HTTP fixture, intercepted backend response, Auth injection, provider SDK
// mutation, SQL, arbitrary endpoint, secret logging or production fallback.
import {readFile,mkdtemp,mkdir,writeFile,rm,readdir} from 'node:fs/promises'
import {randomBytes,createHash} from 'node:crypto'
import {setTimeout as sleep} from 'node:timers/promises'
import {tmpdir} from 'node:os'
import {resolve} from 'node:path'
import {fileURLToPath} from 'node:url'
import {execFileSync} from 'node:child_process'
import assert from 'node:assert/strict'
import {BACKEND,RC2,WEB,flags,validatePacket,verifyLocalBackend,verifySource,outsideCheckout,privatePacket,requireEmptySignupMailbox,waitForSignupOtp,waitForSignupLink,requireEmptyRecoveryMailbox,waitForRecoveryLink,LINK_PORT} from './runtime-guard.mjs'
import {withChromium} from '../../../scripts/browser/cdp.mjs'
import {setExplicitTheme} from './public-diagnostics.mjs'
import {createCaseDiagnostic,verifySignedInIdentity,fillBookingSelect} from './case-diagnostics.mjs'
import {createApplicantCheckpoint,checkpointPath} from './pending-checkpoint.mjs'
import {selectFutureBooking,assertFutureBooking,performLifecycleAction,assertCommunicationsDisabled} from './downstream-actions.mjs'
import {assertFinanceUnavailable,waitForDownstreamReady,assertSettledPresentation} from './downstream-readiness.mjs'
import {FAULT_IDS,faultResultRows,acceptedConnectedFaultAdapter,clinicalUncertainBrowser,controlledLateBrowser} from './fault-acceptance.mjs'
import {loadFaultOperatorPacket,createFaultController,assertBrowserAuthCorrelation,authorizeObservedBrowserNonce,verifySignedHeldReadiness} from './fault-controller.mjs'
import {withFaultChromium} from './fault-chromium.mjs'
import {runHeldWithSignedCleanup} from './held-cleanup.mjs'
const root=fileURLToPath(new URL('../../../',import.meta.url))
const web=resolve(root,'web')
const q=JSON.stringify
const shortRef=id=>id.replace(/-/g,'').slice(0,6).toUpperCase()
const packetPath=process.env.DAWNEY_CONNECTED_PACKET
const outputPath=process.env.DAWNEY_CONNECTED_EVIDENCE
if(!packetPath||!outputPath){console.error('BLOCKED: ASTRA runtime packet and new private evidence directory required');process.exit(2)}
let p,out
try{
 p=validatePacket(JSON.parse(await readFile(privatePacket(root,packetPath),'utf8')),process.env.DAWNEY_CONNECTED_APPROVAL)
 verifySource(root,p)
 checkpointPath(process.env.DAWNEY_PENDING_CHECKPOINT_SOCKET)
 out=outsideCheckout(root,outputPath)
 await verifyLocalBackend(p)
}catch{console.error('BLOCKED: runtime/source/approval preflight failed; no browser started');process.exit(2)}
await mkdir(out,{mode:0o700})
const buildDir=await mkdtemp(resolve(tmpdir(),'dawney-connected-'))
const results=[]
let activeDiagnostic,activeCase
const directStep=(_name,fn)=>fn()
const mark=name=>activeDiagnostic.mark(name)
const cases=['public','owner-register','owner-persistence','owner-isolation','staff-request','admin-review','staff-persistence','operations','owner-status','clinical','clinical-admin','clinical-role-denial','inventory','pharmacy','inventory-edit','accountant-denial','session-transition','network-retry','owner-cancel','finance-unavailable','private-attachment','attachment-owner-isolation','email-callback','email-recovery','accessibility-mobile','clinical-uncertain','controlled-late-response','additional-lifecycle']
const report=async()=>writeFile(resolve(out,'result.json'),JSON.stringify({frozenSha:p.frozenSha,sourceSha:p.sourceSha,applicationWeb:p.applicationWeb,harnessSha:p.harnessSha,combinedSha:p.combinedSha,webTree:p.webTree,runId:p.runId,runtimeEvidence:p.runtimeEvidence,evidenceClass:'isolated-synthetic-real-api-browser-not-hosted',results:cases.map(id=>faultResultRows(results).find(x=>x.id===id)??results.find(x=>x.id===id)??{id,status:'NOT_RUN'})},null,2),{mode:0o600})
let previewServer,failed=false,blocked=false,origin,fileDir
const marker='Synthetic '+p.runId
const pet=marker+' patient',concern=marker+' appointment',draft=marker+' encounter'
const sku=('UAT-'+p.runId).toUpperCase(),medicine=marker+' supply',lot='LOT-'+p.runId
const pendingGate=createApplicantCheckpoint(p.runId,p.accounts.applicant.email)
let applicantPrefix,bookDay,bookingStart,attachment,applicantVerifiedByLink=false
// Only DOM interactions. Never write authentication state or fixture data into browser storage.
function ui(b,d){
 const defaultStep=activeCase==='public'?directStep:d.step
 const wait=(expr,ms=20000)=>b.until(expr,ms)
 const go=async path=>{assert.match(path,/^\/(?:app\/[a-z/-]+|auth\/[a-z]+|services|about|location|contact|book)?$/);await b.goto(origin+path);await wait('location.origin==='+q(origin)+'&&(location.pathname==='+q(path)+'||('+q(path.startsWith('/app/'))+'&&location.pathname==="/auth/signin"))&&!!document.querySelector("h1")')}
 const has=(text,scope='#main-content')=>wait('document.querySelector('+q(scope)+')?.innerText.includes('+q(text)+')')
 const visible=expr=>'('+expr+')?.getClientRects().length>0'
 const element=(selector,text)=>'Array.from(document.querySelectorAll('+q(selector)+')).filter(e=>e.getClientRects().length&&'+(text===undefined?'true':'e.textContent.trim()==='+q(text))+')'
 const one=(selector,text)=>'('+element(selector,text)+')[0]'
 const clickExpr=async expr=>{
  await wait('!!('+expr+')&&!('+expr+').disabled&&'+visible(expr))
  assert.equal(await b.value('(()=>{const e='+expr+';if(!e||e.disabled)return false;e.scrollIntoView({block:"center"});e.click();return true})()'),true)
 }
 const click=(label,scope='main')=>clickExpr(one(scope+' button',label))
 const clickSel=selector=>clickExpr('document.querySelector('+q(selector)+')')
 const contains=(selector,text)=>'Array.from(document.querySelectorAll('+q(selector)+')).filter(e=>e.getClientRects().length&&e.innerText.includes('+q(text)+'))'
 const exactRow=async(selector,text)=>{
  await wait(contains(selector,text)+'.length===1')
  return '('+contains(selector,text)+')[0]'
 }
 const field=(label,scope='main')=>'Array.from(document.querySelectorAll('+q(scope+' label')+')).find(e=>e.textContent.trim().startsWith('+q(label)+'))?.querySelector("input,select,textarea")'
 const fillExpr=async(expr,value)=>{
  await wait('!!('+expr+')&&!('+expr+').disabled&&(!('+expr+' instanceof HTMLSelectElement)||Array.from(('+expr+').options).some(o=>o.value==='+q(value)+'&&!o.disabled))')
  assert.equal(await b.value('(()=>{const e='+expr+';const proto=e instanceof HTMLSelectElement?HTMLSelectElement.prototype:e instanceof HTMLTextAreaElement?HTMLTextAreaElement.prototype:HTMLInputElement.prototype;if(e instanceof HTMLSelectElement&&!Array.from(e.options).some(o=>o.value==='+q(value)+'&&!o.disabled))return false;Object.getOwnPropertyDescriptor(proto,"value").set.call(e,'+q(value)+');e.dispatchEvent(new Event("input",{bubbles:true}));e.dispatchEvent(new Event("change",{bubbles:true}));return e.value==='+q(value)+'})()'),true)
 }
 const fill=(label,value,scope)=>fillExpr(field(label,scope),value)
 const select=async(selector,value)=>{const expr='document.querySelector('+q(selector)+')';await wait('!!('+expr+')&&Array.from(('+expr+').options).some(o=>o.value==='+q(value)+'&&!o.disabled)');await fillExpr(expr,value)}
 const key=async(name,shift=false)=>{const code={Enter:13,Tab:9,Escape:27,ArrowRight:39}[name],modifiers=shift?8:0;await b.send('Input.dispatchKeyEvent',{type:'keyDown',key:name,code:name,windowsVirtualKeyCode:code,modifiers,...(name==='Enter'?{text:'\r',unmodifiedText:'\r'}:{})});await b.send('Input.dispatchKeyEvent',{type:'keyUp',key:name,code:name,windowsVirtualKeyCode:code,modifiers})}
 const viewport=async(w,h,step=defaultStep)=>{
  if(activeCase!=='public')d.setViewport(w,h)
  await step('viewport-apply',()=>b.send('Emulation.setDeviceMetricsOverride',{width:w,height:h,deviceScaleFactor:1,mobile:false}))
  await step('viewport-dimensions',()=>wait('innerWidth==='+w+'&&innerHeight==='+h))
  await step('viewport-overflow',async()=>assert.equal(await b.value('document.documentElement.scrollWidth<=innerWidth'),true))
 }
 const theme=async(name,step=defaultStep)=>{
  if(activeCase!=='public')d.setTheme(name)
  const attr='document.documentElement.getAttribute("data-theme")'
  const selector=target=>'button[aria-label="Switch to '+target+' theme"]'
  return setExplicitTheme(name,{
   read:()=>b.value(attr),
   hasToggle:target=>b.value('!!document.querySelector('+q(selector(target))+')'),
   click:target=>clickSel(selector(target)),
   wait:target=>wait(attr+'==='+q(target))
  },step)
 }
 const shot=async(name,step=defaultStep)=>{
  await step('screenshot-name',()=>assert.match(name,/^[a-z0-9-]+$/))
  await step('screenshot-origin',async()=>assert.equal(await b.value('location.origin'),origin))
  await step('screenshot-password',async()=>assert.equal(await b.value('!!document.querySelector("input[type=password]")'),false))
  const png=await step('screenshot-capture',()=>b.send('Page.captureScreenshot',{format:'png',captureBeyondViewport:false}))
  await step('screenshot-write',()=>writeFile(resolve(out,name+'.png'),Buffer.from(png.data,'base64'),{mode:0o600}))
 }
 const requests=prefix=>b.value('performance.getEntriesByType("resource").filter(e=>e.name.startsWith('+q(BACKEND+prefix)+')).length')
 const realRequest=async prefix=>wait('performance.getEntriesByType("resource").some(e=>e.name.startsWith('+q(BACKEND+prefix)+'))')
 return {b,wait,go,has,click,clickExpr,clickSel,exactRow,fill,fillExpr,field,select,key,viewport,theme,shot,realRequest,requests,one}
}
async function browser(fn){
 const d=activeDiagnostic
 d.resetTarget();d.mark('browser-startup')
 return withChromium(async b=>{
  try{
   await d.step('network-enable',()=>b.send('Network.enable'))
   if(activeCase!=='public')d.mark('case-body')
   return await fn(ui(b,d))
  }catch(error){d.failure(error);throw error}
  finally{d.mark('browser-cleanup')}
 })
}
// Real isolated fault cases use a separate clean Chromium profile with an
// observation-only CDP request pause; no browser response/JWT is synthesized.
async function faultBrowser(fn){
 const d=activeDiagnostic
 d.resetTarget();d.mark('browser-startup')
 return withFaultChromium(async b=>{
  try{
   await d.step('network-enable',()=>b.send('Network.enable'))
   d.mark('case-body')
   return await fn(ui(b,d))
  }catch(e){d.failure(e);throw e}
  finally{d.mark('browser-cleanup')}
 })
}
async function verifyFaultActor(u,identity){
 // Read only signed-in browser's actual JWT identifiers. This is correlation;
 // ASTRA's real Auth session/clinical RPC independently enforces eligibility.
 const x=await u.b.value('(()=>{const s=JSON.parse(localStorage.getItem("dawney.auth.v1")||"null");const t=s?.access_token;if(!t)return null;try{const part=t.split(".")[1];const p=JSON.parse(atob(part.replace(/-/g,"+").replace(/_/g,"/")));return {actorId:p.sub,sessionId:p.session_id}}catch{return null}})()')
 assertBrowserAuthCorrelation(x,identity)
}
async function signIn(u,role){
 const step=activeDiagnostic.step
 await step('auth-route',()=>u.go('/auth/signin'))
 await step('auth-credentials',async()=>{await u.fill('Email address',p.accounts[role].email);await u.fill('Password',p.accounts[role].password)})
 await step('auth-submit',()=>u.click('Sign in'))
 await step('auth-overview',()=>u.wait('location.pathname==="/app/overview"&&!!document.querySelector(".sidebar")'))
 await step('auth-token-request',()=>u.realRequest('/auth/v1/token'))
 await verifySignedInIdentity(u,p.accounts[role].email,step)
}
async function beginSignup(u,role){
 const step=activeDiagnostic.step
 // Require a fresh mailbox before actual signup.
 await step('signup-mail-baseline',()=>requireEmptySignupMailbox(p,role))
 await step('signup-route',()=>u.go('/auth/signup'))
 await step('signup-fields',async()=>{
  await u.fill('First name','Synthetic');await u.fill('Last name',p.runId)
  await u.fill('Email address',p.accounts[role].email);await u.fill('Password',p.accounts[role].password)
 })
 await step('signup-submit',async()=>{await u.click('Create account');await u.has('confirmation link','.auth-panel')})
 await step('signup-request',()=>u.realRequest('/auth/v1/signup'))
}
async function signup(u,role){
 const step=activeDiagnostic.step
 await beginSignup(u,role)
 // Actual local OTP only, no verification/token injection.
 const otp=await step('signup-otp-delivery',()=>waitForSignupOtp(p,role,origin))
 await step('signup-otp-verify',async()=>{
  await u.go('/auth/verify');await u.fill('Email address',p.accounts[role].email)
  assert.match(otp,/^[0-9]{6,8}$/)
  await u.fill('Confirmation code',otp);await u.click('Verify email')
 })
 await step('signup-otp-session',async()=>{
  await u.wait('location.pathname==="/app/overview"&&!!document.querySelector(".sidebar")')
  await u.realRequest('/auth/v1/verify')
 })
}
async function branch(u,selector){
 await activeDiagnostic.step('branch-select',async()=>{
  await u.wait('!!document.querySelector('+q(selector)+')')
  await u.select(selector,p.branchId)
 })
}
async function ops(u,day){
 const step=activeDiagnostic.step
 await step('ops-route',()=>u.go('/app/ops'))
 await step('ops-branch',async()=>{
  await u.wait('!!document.querySelector(\'[aria-label="Branch selection"]\')')
  if(await u.b.value('!!document.querySelector(\'[aria-label="Branch selection"] select\')'))await u.select('[aria-label="Branch selection"] select',p.branchId)
  else await u.has(p.branchLabel,'[aria-label="Branch selection"]')
 })
 await step('ops-date',()=>u.fillExpr('document.querySelector(".ops-toolbar input[type=date]")',day))
}
async function clinical(u,role){
 const step=activeDiagnostic.step
 await step('clinical-route',()=>u.go('/app/clinical'))
 await step('clinical-branch',()=>branch(u,'#clinical-branch'))
 await step('clinical-date',()=>u.fillExpr('document.querySelector("#clinical-day")',p.checkedInDay))
 const visit=await step('clinical-patient-select',()=>u.exactRow('.clinical-patient','Visit '+shortRef(p.checkedInVisitId)))
 await step('clinical-chart',async()=>{
  await u.clickExpr(visit);await u.wait('!!document.querySelector(".clinical-chart")')
  await u.has(shortRef(p.checkedInPetId),'.clinical-chart')
 })
 await step('clinical-encounter',async()=>{await u.clickSel('#clinical-tab-encounter');await u.wait('!!document.querySelector(".clinical-encounter-editor")')})
}
async function run(id,fn){
 if(failed||(blocked&&!FAULT_IDS.includes(id)))return
 activeCase=id;activeDiagnostic=createCaseDiagnostic(id)
 try{await fn();results.push({id,status:'PASS_BROWSER'});console.log(id+': PASS_BROWSER')}
 catch(e){
  const cleanupBlocked=e?.cleanupStatus==='BLOCKED'
  const caseBlocked=e?.originalStatus==='FAIL'?false:
    e?.originalStatus==='BLOCKED'?true:e?.blocked===true
  blocked=blocked||caseBlocked||cleanupBlocked;failed=failed||!caseBlocked
  results.push({id,status:caseBlocked?'BLOCKED':'FAIL',reason:caseBlocked?'local runtime dependency unavailable':'browser assertion failed; inspect isolated runtime privately',
   ...(cleanupBlocked?{cleanup:{status:'BLOCKED',reason:'independent signed fixture disposition unverified; STOP and escalate to operator'}}:{}),
   ...(!caseBlocked?{diagnostic:activeDiagnostic.failure(e?.cause??e)}:{})})
  if(cleanupBlocked)console.error(id+': STOP: independent signed held cleanup unverified; operator escalation required')
  console.error(id+': '+(caseBlocked?'BLOCKED':'FAIL')+' (no raw browser data logged)')
 }
 finally{await report();activeDiagnostic=undefined;activeCase=undefined}
}
try{
 for(const f of flags)process.env[f]='true' // only ephemeral synthetic build, no default changes
 process.env.VITE_SUPABASE_URL=BACKEND;process.env.VITE_SUPABASE_PUBLISHABLE_KEY=p.publishableKey
 const {build,preview}=await import('vite')
 execFileSync(process.execPath,[resolve(web,'node_modules/typescript/bin/tsc'),'--noEmit'],{cwd:web,stdio:'ignore'})
 await build({root:web,logLevel:'silent',build:{outDir:buildDir,emptyOutDir:true}})
 previewServer=await preview({root:web,logLevel:'silent',build:{outDir:buildDir},preview:{host:'127.0.0.1',port:p.authLinks?LINK_PORT:0,strictPort:!!p.authLinks}})
 origin='http://127.0.0.1:'+previewServer.httpServer.address().port
 await run('public',()=>browser(async u=>{
  const d=activeDiagnostic,step=d.step
  for(const [w,h] of [[360,740],[768,900],[1440,900]])for(const theme of ['light','dark']){
   d.target(w,h,theme)
   await step('home-navigation',()=>u.go('/'))
   await u.viewport(w,h,(name,fn)=>step('home-'+name,fn))
   await step('theme',()=>u.theme(theme,step))
   await step('home-name',()=>u.has('Dawney Animal Clinic'))
   await step('home-hours',()=>u.has('Monday to Saturday'))
   await u.shot('public-'+w+'-'+theme,step)
   const mobile=await step('mobile-menu-visibility',()=>u.b.value('document.querySelector(".site-menu")?.getClientRects().length>0'))
   if(mobile){
    await step('mobile-menu-open',()=>u.clickSel('.site-menu'))
    await step('mobile-menu-expanded',()=>u.wait('document.querySelector(".site-menu").getAttribute("aria-expanded")==="true"'))
    await step('mobile-menu-escape',()=>u.key('Escape'))
    await step('mobile-menu-focus-return',()=>u.wait('document.activeElement===document.querySelector(".site-menu")'))
    await step('mobile-menu-reopen',()=>u.clickSel('.site-menu'))
   }
   await step('services-link-focus',()=>u.b.value('document.querySelector(\'.site-nav a[href="/services"]\').focus();true'))
   await step('services-link-enter',()=>u.key('Enter'))
   await step('services-route',()=>u.wait('location.pathname==="/services"'))
   await step('services-heading',()=>u.has('Service categories'))
   await step('services-main-focus',()=>u.wait('document.activeElement===document.querySelector("#main-content")'))
   for(const [id,text] of [
    ['service-consultations','Veterinary consultations'],['service-vaccinations','Vaccinations'],
    ['service-deworming','Deworming'],['service-diagnostics','Diagnostic services'],
    ['service-surgery','Surgical procedures'],['service-dental','Dental care'],
    ['service-grooming','Grooming'],['service-hospitalization','Hospitalization']
   ])await step(id,()=>u.has(text))
   await step('locations-navigation',()=>u.go('/location'))
   await step('locations-naga',()=>u.has('80 Perpetual Help Street'))
   await step('locations-cavite',()=>u.has('Brookside Lane'))
   await step('locations-sunday',()=>u.has('Sunday hours have not been confirmed'))
   await step('locations-card-count',async()=>assert.equal(await u.b.value('document.querySelectorAll(".branch-directory .branch-card").length'),2))
   await step('locations-link-count',async()=>assert.equal(await u.b.value('Array.from(document.querySelectorAll(".branch-directory a")).filter(a=>a.href.includes("facebook.com")||a.href.includes("maps.app.goo.gl")).length'),4))
   await u.viewport(w,h,(name,fn)=>step('locations-'+name,fn))
  }
  await step('about-navigation',()=>u.go('/about'))
  await step('contact-navigation',()=>u.go('/contact'))
  await step('booking-navigation',()=>u.go('/book'))
  await step('booking-heading',()=>u.has('Book an appointment'))
  await step('booking-reader',()=>u.realRequest('/rest/v1/'))
  // Anonymous booking may truthfully be unavailable until owner eligibility.
  await step('anonymous-booking-denial',async()=>assert.equal(await u.b.value('!Array.from(document.querySelectorAll("button")).some(e=>e.textContent.trim()==="Send appointment request"&&!e.disabled)'),true))
  await step('protected-navigation',()=>u.go('/app/overview'))
  await step('protected-redirect',()=>u.wait('location.pathname==="/auth/signin"'))
  await step('signin-input-size',async()=>assert.equal(await u.b.value('parseFloat(getComputedStyle(document.querySelector(".auth-panel input")).fontSize)>=16'),true))
  d.mark('browser-cleanup')
 }))
 await run('owner-register',()=>browser(async u=>{
  mark('owner-profile-navigation')
  await u.viewport(360,740);await signup(u,'ownerNew');await u.go('/app/profile')
  mark('owner-profile-form')
  await u.wait('!!document.querySelector("form.form-stack input[autocomplete=given-name]")')
  await u.fill('First name','Synthetic');await u.fill('Last name',p.runId)
  const create=await u.b.value('Array.from(document.querySelectorAll("button")).some(e=>e.textContent.trim()==="Create owner profile")')
  mark('owner-profile-save')
  await u.click(create?'Create owner profile':'Save changes');await u.has('Your profile was saved to the clinic database.')
  mark('patient-form-open')
  await u.go('/app/pets');await u.clickExpr(u.one('main button','Add patient'));await u.fill('Name',pet)
  mark('patient-species-select')
  await u.clickSel('input[role=combobox]');await u.fillExpr('document.querySelector("input[role=combobox]")',p.speciesLabel)
  await u.clickExpr(await u.exactRow('[role=option]',p.speciesLabel))
  mark('patient-breed-save')
  await u.select('select[id$="-breed"]',p.breedId);await u.click('Save patient');await u.has(pet)
  mark('patient-fresh-readback')
  await u.go('/app/pets');await u.has(pet);await u.realRequest('/rest/v1/pets');await u.viewport(360,740);await u.shot('owner-patient-mobile')
 }))

 // Same newly registered patient, no additional backend fixture. Generate
 // one harmless synthetic PNG document in private temporary storage.
 const docName='synthetic-'+p.runId+'-health-card.png'
 const docBytes=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAACAAAAAgCAIAAAD8GO2jAAAALUlEQVR4nGMMrZ3GQEvARFPTRy0YtWDUglELRi0YtWDUglELRi0YtWDUAioCAJsdAaiiHDv7AAAAAElFTkSuQmCC','base64')
 const docDigest=createHash('sha256').update(docBytes).digest('hex')
 async function editPatient(u,name){
  const step=activeDiagnostic.step
  await step('patient-route',()=>u.go('/app/pets'))
  const card=await step('patient-card-select',()=>u.exactRow('.patient-card',name))
  await step('patient-edit-open',()=>u.clickExpr(card+'.querySelector("button")'))
  await step('patient-attachment-form',()=>u.wait('!!document.querySelector("#patient-form-top .attachment")'))
 }
 const health='Array.from(document.querySelectorAll("#patient-form-top fieldset.attachment")).find(e=>e.querySelector("legend")?.textContent.startsWith("Health card"))'
 // Supplement normal UI download with real actor-token GETs in the actual
 // browser; no tokens leave the evaluation context. Never write via this path.
 async function attachmentMetadata(u,filters){
  const query=new URLSearchParams({select:'id,pet_id,category,version_no,object_path,original_filename,mime_type,size_bytes',...filters})
  return u.b.value('(async()=>{const s=JSON.parse(localStorage.getItem("dawney.auth.v1"));if(!s?.access_token)throw Error("verified actor required");const r=await fetch('+q(BACKEND+'/rest/v1/pet_attachments?'+query)+',{redirect:"error",headers:{apikey:'+q(p.publishableKey)+',Authorization:"Bearer "+s.access_token}});if(!r.ok)throw Error("metadata read failed");return await r.json()})()')
 }
 async function attachmentBytes(u,row){
  const path=row.object_path
  assert.match(path,/^pets\/[0-9a-f-]{36}\/owners\/[0-9a-f-]{36}\/[0-9a-f-]{36}\.png$/i)
  assert.ok(path.startsWith('pets/'+row.pet_id+'/owners/'))
  return u.b.value('(async()=>{const s=JSON.parse(localStorage.getItem("dawney.auth.v1"));if(!s?.access_token)throw Error("verified actor required");const r=await fetch('+q(BACKEND+'/storage/v1/object/authenticated/clinical-attachments/'+path)+',{redirect:"error",cache:"no-store",headers:{apikey:'+q(p.publishableKey)+',Authorization:"Bearer "+s.access_token}});if(r.ok){const bytes=await r.arrayBuffer();const hash=Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",bytes))).map(x=>x.toString(16).padStart(2,"0")).join("");return {status:r.status,size:bytes.byteLength,hash}}let denial=false;try{const e=await r.json();const text=[e.error,e.message,e.code].filter(x=>typeof x==="string").join(" ").toLowerCase();denial=[400,401,403,404].includes(r.status)&&/object not found|nosuchkey|not_found|not found|access denied|accessdenied|unauthorized|forbidden|permission denied/.test(text)}catch{}return {status:r.status,denial}})()')
 }
 await run('private-attachment',async()=>{
  mark('attachment-fixture')
  fileDir=await mkdtemp(resolve(tmpdir(),'dawney-private-attachment-'))
  const downloadDir=resolve(fileDir,'downloads');await mkdir(downloadDir,{mode:0o700})
  const localDoc=resolve(fileDir,docName);await writeFile(localDoc,docBytes,{mode:0o600})
  await browser(async u=>{
   mark('upload-owner-session')
   await u.viewport(360,740);await signIn(u,'ownerNew');await editPatient(u,pet)
   mark('health-card-empty-ready')
   await u.wait('('+health+')?.innerText.includes("No document saved yet.")&&!('+health+').disabled')
   mark('file-dom-root')
   const doc=await u.b.send('DOM.getDocument',{depth:-1})
   mark('file-node-query')
   const result=await u.b.send('DOM.querySelectorAll',{nodeId:doc.root.nodeId,selector:'#patient-form-top fieldset.attachment input[type=file]'})
   mark('file-node-count')
   assert.equal(result.nodeIds.length,3)
   // Source orders profile photo, health card, vaccination card; verify label.
   mark('health-card-position')
   assert.equal(await u.b.value('Array.from(document.querySelectorAll("#patient-form-top fieldset.attachment"))[1]===('+health+')'),true)
   mark('file-select')
   await u.b.send('DOM.setFileInputFiles',{nodeId:result.nodeIds[1],files:[localDoc]})
   mark('file-ready')
   await u.wait('('+health+')?.innerText.includes('+q(docName)+')&&('+health+').innerText.includes("Ready — uploads when you save")')
   mark('patient-save')
   await u.click('Save patient changes')
   mark('patient-save-receipt')
   await u.has('Patient information updated successfully.')
   mark('storage-upload-request')
   await u.realRequest('/storage/v1/object/clinical-attachments/')
   mark('attachment-metadata-request')
   await u.realRequest('/rest/v1/pet_attachments')
  })
  await browser(async u=>{
   mark('readback-owner-session')
   await signIn(u,'ownerNew');await editPatient(u,pet)
   mark('saved-card-ui')
   await u.wait('('+health+')?.innerText.includes('+q(docName)+')&&('+health+').innerText.includes("version 1")')
   mark('attachment-metadata-read')
   const rows=await attachmentMetadata(u,{original_filename:'eq.'+docName})
   mark('attachment-metadata-validate')
   assert.equal(rows.length,1);attachment=rows[0]
   assert.equal(attachment.category,'health_card');assert.equal(attachment.version_no,1)
   assert.equal(attachment.size_bytes,docBytes.length);assert.equal(attachment.mime_type,'image/png')
   mark('authorized-byte-readback')
   assert.deepEqual(await attachmentBytes(u,attachment),{status:200,size:docBytes.length,hash:docDigest})
   mark('download-configuration')
   await u.b.send('Page.setDownloadBehavior',{behavior:'allow',downloadPath:downloadDir})
   mark('download-ui-action')
   await u.clickExpr('('+health+').querySelector("button")')
   mark('download-exact-bytes')
   const deadline=Date.now()+20000
   let actual
   while(Date.now()<deadline){
    const names=await readdir(downloadDir)
    if(names.length===1&&names[0]===docName){actual=await readFile(resolve(downloadDir,docName));break}
    await sleep(200)
   }
   assert.ok(actual&&actual.equals(docBytes),'actual UI download must equal uploaded bytes')
   mark('attachment-responsive')
   await u.viewport(360,740);await u.shot('private-attachment-mobile')
   await u.viewport(768,900);await u.theme('dark');await u.shot('private-attachment-tablet-dark')
  })
 })
 await run('attachment-owner-isolation',()=>browser(async u=>{
  mark('known-attachment-prerequisite')
  assert.ok(attachment)
  mark('unrelated-owner-session')
  await signIn(u,'ownerOther');await editPatient(u,p.otherOwnerPet)
  mark('unrelated-document-list')
  await u.wait('('+health+')?.innerText.includes("No document saved yet.")||('+health+')?.innerText.includes("version ")')
  mark('unrelated-ui-denial')
  assert.equal(await u.b.value('!document.body.innerText.includes('+q(docName)+')&&!document.body.innerText.includes('+q(pet)+')'),true)
  mark('unrelated-metadata-denial')
  const hidden=await attachmentMetadata(u,{id:'eq.'+attachment.id,pet_id:'eq.'+attachment.pet_id})
  assert.deepEqual(hidden,[])
  mark('unrelated-storage-denial')
  const denied=await attachmentBytes(u,attachment)
  assert.equal(denied.denial,true,'known existing private object must be denied to unrelated owner')
  mark('unrelated-responsive')
  await u.viewport(360,740);await u.shot('unrelated-owner-documents-mobile')
 }))
 await run('owner-persistence',()=>browser(async u=>{
  mark('fresh-patient-readback')
  await u.viewport(360,740);await signIn(u,'ownerNew');await u.go('/app/pets');await u.has(pet)
  mark('booking-form')
  await u.go('/app/appointments');await u.wait('!!document.querySelector(\'form[aria-label="Appointment request"]\')')
  const form='form[aria-label="Appointment request"]'
  const petExpr='document.querySelector(".patient-select select")'
  mark('booking-patient-select')
  await u.wait('!!('+petExpr+')&&Array.from(('+petExpr+').options).some(o=>o.textContent.includes('+q(pet)+')&&!o.disabled)')
  const petId=await u.b.value('Array.from(('+petExpr+').options).find(o=>o.textContent.includes('+q(pet)+')).value')
  await fillBookingSelect(u,petExpr,petId,'booking-patient',activeDiagnostic.step)
  mark('booking-service-select')
  await fillBookingSelect(u,u.field('Service',form),p.serviceId,'booking-service',activeDiagnostic.step)
  // Fixture contract requires exactly one approved resource for this service.
  const selected=await selectFutureBooking(u,form,{dateReady:()=>mark('booking-date-select'),slotReady:()=>mark('booking-slot-select')})
  bookDay=selected.day;bookingStart=selected.start
  mark('booking-concern')
  await u.fill('Reason for visit',concern,form)
  mark('booking-submit')
  await assertFutureBooking(u,bookDay,bookingStart)
  assert.equal(await u.b.value('document.querySelector('+q(form+' input[name=slot]:checked')+')?.value'),bookingStart)
  await u.clickExpr('document.querySelector('+q(form+' button[type=submit],'+form+' button.button-primary')+')')
  mark('booking-receipt')
  await u.has('Request received');await u.go('/app/appointments')
  mark('booking-history-readback')
  const row=await u.exactRow('.booking-item',concern)
  assert.equal(await u.b.value(row+'.innerText.toLowerCase().includes("requested")'),true)
  assert.equal(Date.parse(await u.b.value(row+'.querySelector("time").dateTime')),Date.parse(bookingStart))
  mark('booking-reader')
  await u.realRequest('/rest/v1/appointments');await u.shot('owner-requested')
 }))
 await run('owner-isolation',()=>browser(async u=>{
  mark('unrelated-patient-list')
  await signIn(u,'ownerOther');await u.go('/app/pets');await u.has(p.otherOwnerPet)
  mark('patient-isolation')
  assert.equal(await u.b.value('!document.body.innerText.includes('+q(pet)+')'),true)
  mark('unrelated-booking-list')
  await u.go('/app/appointments');await u.has('My bookings')
  mark('booking-isolation')
  assert.equal(await u.b.value('!document.body.innerText.includes('+q(concern)+')'),true)
  mark('owner-staff-denial')
  await u.go('/app/staff-management');await u.has('Administrator approval required')
 }))
 if(p.authLinks){
  await run('email-callback',()=>browser(async u=>{
   await beginSignup(u,'applicant')
   mark('signup-link-delivery')
   const link=await waitForSignupLink(p,'applicant',origin)
   // Real email link, same initiating PKCE browser profile. No token injection.
   mark('signup-link-navigation')
   await u.b.goto(link);await u.wait('location.origin==='+q(origin)+'&&location.pathname==="/auth/callback"')
   mark('signup-link-verified')
   await u.has('Your account is verified.','.auth-panel')
   mark('signup-link-scrub')
   await u.wait('!location.search.includes("code=")&&!location.hash')
   mark('signup-link-overview')
   await u.clickExpr(u.one('.auth-panel a','Continue to your overview'));await u.wait('location.pathname==="/app/overview"&&!!document.querySelector(".sidebar")')
   mark('signup-link-account')
   await verifySignedInIdentity(u,p.accounts.applicant.email,activeDiagnostic.step)
   applicantVerifiedByLink=true;await u.shot('email-confirmed-overview')
  }))
 }else results.push({id:'email-callback',status:'BLOCKED',reason:'optional actual PKCE signup link runtime not approved; applicant OTP case retained'})
 await run('staff-request',()=>browser(async u=>{
  if(applicantVerifiedByLink)await signIn(u,'applicant');else await signup(u,'applicant')
  mark('applicant-identity')
  const applicantIdentity=await u.b.value('(()=>{const s=JSON.parse(localStorage.getItem("dawney.auth.v1"));return {userId:s.user.id,email:s.user.email}})()')
  pendingGate.bind(activeCase,applicantIdentity)
  applicantPrefix=applicantIdentity.userId.slice(0,8)
  assert.match(applicantPrefix,/^[0-9a-f]{8}$/)
  mark('staff-request-form')
  await u.go('/app/staff-access');await u.fill('Requested clinic branch',p.branchId);await u.fill('Interested staff role','receptionist')
  mark('staff-request-submit')
  await u.fill('Additional note',marker+' staff request');await u.click('Submit staff access request')
  mark('staff-pending-receipt')
  await u.has('Pending Approval — confirmed by the staff access server.')
  mark('staff-pending-readback')
  await u.go('/app/staff-access');await u.has('Pending Approval')
  mark('pending-admin-denial')
  await u.go('/app/staff-management');await u.has('Administrator approval required')
  await pendingGate.observe(activeCase,await u.b.value('(()=>{const s=JSON.parse(localStorage.getItem("dawney.auth.v1"));return {userId:s.user.id,email:s.user.email,accessToken:s.access_token}})()'))
 }))
 await run('admin-review',()=>browser(async u=>{
  pendingGate.requireObserved()
  mark('admin-roster-branch')
  await u.viewport(768,900);await signIn(u,'administrator');await u.go('/app/staff-management');await u.fill('Manage requests in branch',p.branchId)
  mark('pending-roster-row')
  const row=await u.exactRow('tbody tr',applicantPrefix)
  assert.equal(await u.b.value(row+'.innerText.includes("Pending Approval")'),true)
  mark('approval-role')
  await u.clickExpr(row+'.querySelector("button")');await u.fill('Decision','approve');await u.fill('Assign role','receptionist')
  const box='Array.from(document.querySelectorAll(".operator-review label")).find(e=>e.textContent.trim()==='+q(p.branchLabel)+')?.querySelector("input[type=checkbox]")'
  mark('approval-branch-grant')
  await u.wait('!!('+box+')')
  if(!await u.b.value(box+'.checked'))await u.clickExpr(box)
  mark('approval-submit-receipt')
  await u.click('Confirm approve');await u.has('Staff decision confirmed by the server and reloaded roster.')
  mark('approval-roster-readback')
  await u.go('/app/staff-management');await u.fill('Manage requests in branch',p.branchId)
  const persisted=await u.exactRow('tbody tr',applicantPrefix);assert.equal(await u.b.value(persisted+'.innerText.includes("Approved")'),true)
  await u.shot('administrator-roster')
 }))
 await run('staff-persistence',()=>browser(async u=>{
  mark('approved-role-readback')
  await signIn(u,'applicant');await u.go('/app/staff-access');await u.has('Verified existing staff access:');await u.has('receptionist')
  mark('approved-branch-access')
  await u.go('/app/ops');await u.has(p.branchLabel,'[aria-label="Branch selection"]')
  mark('nonadmin-navigation-denial')
  assert.equal(await u.b.value('!document.querySelector(".sidebar a[href=\'/app/staff-management\']")'),true)
  mark('staff-drawer-open')
  await u.viewport(360,740);await u.clickSel('.mobile-toggle');await u.wait('document.querySelector(".app-content").inert')
  mark('staff-drawer-restore')
  await u.key('Escape');await u.wait('document.activeElement===document.querySelector(".mobile-toggle")')
  mark('staff-sidebar-scroll')
  await u.viewport(1440,600);assert.equal(await u.b.value('(()=>{const s=document.querySelector(".sidebar"),e=s.querySelector(".sidebar-bottom button");e.focus();const r=e.getBoundingClientRect(),v=s.getBoundingClientRect();return r.bottom<=v.bottom+1&&document.activeElement===e})()'),true)
 }))
 await run('operations',()=>browser(async u=>{
  mark('operations-queue')
  await signIn(u,'receptionist');await ops(u,bookDay)
  mark('requested-visit-row')
  const row=await u.exactRow('.ops-visit',concern)
  mark('appointment-confirm')
  await assertFutureBooking(u,bookDay,bookingStart)
  await u.clickExpr(row+'.querySelector("button[aria-label]")')
  await performLifecycleAction(u,'confirm','Requested','Confirmed',{receiptReady:()=>mark('appointment-confirm-receipt')})
  await u.wait('Array.from(document.querySelectorAll(".ops-visit")).some(e=>e.innerText.includes('+q(concern)+')&&e.innerText.toLowerCase().includes("confirmed"))')
  mark('confirmed-visit-readback')
  await u.go('/app/ops');await ops(u,bookDay);const saved=await u.exactRow('.ops-visit',concern)
  assert.equal(await u.b.value(saved+'.innerText.toLowerCase().includes("confirmed")'),true)
  mark('weekly-schedule')
  await u.click('Schedule');await u.click('Week');await u.wait('document.querySelector(\'[aria-label="Schedule length"] button[aria-pressed=true]\').textContent==="Week"&&document.querySelectorAll(".ops-weekday").length===7&&!document.querySelector(".ops-weekday [role=status],.ops-weekday [role=alert]")')
  mark('day-flow-board')
  await u.click('Day');await u.click('Flow board')
  mark('operations-responsive')
  for(const [w,h] of [[360,740],[768,900],[1440,600]])for(const theme of ['light','dark']){await u.viewport(w,h);await u.theme(theme);await u.shot('operations-'+w+'-'+theme)}
 }))
 await run('owner-status',()=>browser(async u=>{
  mark('owner-confirmed-history')
  await signIn(u,'ownerNew');await u.go('/app/appointments');const row=await u.exactRow('.booking-item',concern)
  mark('owner-confirmed-status')
  assert.equal(await u.b.value(row+'.innerText.toLowerCase().includes("confirmed")'),true)
 }))
 await run('clinical',async()=>{
  await browser(async u=>{
   mark('clinical-write-context')
   await signIn(u,'veterinarian');await clinical(u,'veterinarian')
   mark('invalid-draft-denial')
   const count=await u.requests('/rest/v1/rpc/save_staff_clinical_encounter_draft')
   await u.fillExpr('document.querySelector(".clinical-encounter-editor textarea")',' ')
   await u.click('Save encounter DRAFT','.clinical-encounter-editor');await u.has('Correct the highlighted fields. Nothing was saved.','.clinical-encounter-editor')
   assert.equal(await u.requests('/rest/v1/rpc/save_staff_clinical_encounter_draft'),count,'invalid draft never submits')
   mark('clinical-draft-edit')
   await u.fillExpr('document.querySelector(".clinical-encounter-editor textarea")',draft)
   mark('clinical-draft-save')
   await u.has('Unsaved local edits','.clinical-encounter-editor');await u.click('Save encounter DRAFT','.clinical-encounter-editor')
   mark('clinical-save-receipt')
   await u.has('Verified persisted DRAFT saved.','.clinical-encounter-editor')
   await u.shot('clinical-saved')
  })
  await browser(async u=>{
   mark('clinical-fresh-context')
   await signIn(u,'veterinarian');await clinical(u,'veterinarian')
   mark('clinical-draft-readback')
   await u.wait('document.querySelector(".clinical-encounter-editor textarea")?.value==='+q(draft))
   mark('clinical-prior-receipt')
   await u.click('Find previous own receipt','.clinical-encounter-editor')
   await u.has('Previous own receipt found.','.clinical-encounter-editor')
   mark('clinical-authoritative-revision')
   await u.click('Review and use current chart','.clinical-encounter-editor')
   await u.has('Authoritative draft revision','.clinical-encounter-editor')
   await u.shot('clinical-receipt')
  })
 })
 await run('clinical-admin',()=>browser(async u=>{
  mark('admin-clinical-context')
  await signIn(u,'administrator');await clinical(u,'administrator')
  mark('admin-readonly')
  assert.equal(await u.b.value('Array.from(document.querySelectorAll(".clinical-encounter-editor textarea")).every(e=>e.disabled)&&document.querySelector(".clinical-encounter-editor button[type=submit]").disabled'),true)
  mark('admin-draft-readback')
  await u.wait('document.querySelector(".clinical-encounter-editor textarea")?.value==='+q(draft))
  mark('admin-branch-switch')
  await u.select('#clinical-branch',p.otherBranchId);await u.has(p.otherBranchLabel)
  mark('admin-stale-chart-clear')
  await u.wait('document.querySelector("#clinical-branch").value==='+q(p.otherBranchId)+'&&!document.querySelector(".clinical-chart")')
 }))
 await run('clinical-role-denial',()=>browser(async u=>{
  mark('receptionist-chart-context')
  await signIn(u,'receptionist');await u.go('/app/clinical');await branch(u,'#clinical-branch')
  await u.fillExpr('document.querySelector("#clinical-day")',p.checkedInDay)
  await u.wait('!!document.querySelector(".clinical-patient")')
  mark('receptionist-chart-select')
  await u.clickExpr(await u.exactRow('.clinical-patient',shortRef(p.checkedInPetId)))
  mark('receptionist-encounter-denial')
  await u.wait('!!document.querySelector(".clinical-chart")');await u.clickSel('#clinical-tab-encounter');await u.has('Receptionists can view authorized appointments only.','.clinical-chart')
  mark('receptionist-draft-denial')
  assert.equal(await u.b.value('!Array.from(document.querySelectorAll(".clinical-encounter-editor button[type=submit]")).some(e=>!e.disabled)'),true)
  assert.equal(await u.b.value('!document.body.innerText.includes('+q(draft)+')'),true)
 }))
 await run('inventory',async()=>{
  await browser(async u=>{
   mark('inventory-write-context')
   await signIn(u,'receptionist');await u.go('/app/inventory');await branch(u,'#operator-branch')
   const scope='[aria-labelledby="add-item-heading"]'
   mark('inventory-item-form')
   await u.fill('Product type','supply',scope);await u.fill('Item code',sku,scope);await u.fill('Description / item name',medicine,scope);await u.fill('Stock unit','unit',scope);await u.fill('Reorder point','0',scope)
   mark('inventory-item-save')
   await u.clickExpr('document.querySelector('+q(scope+' button[type=submit]')+')')
   mark('inventory-item-receipt')
   await u.has('Item saved and confirmed on server: '+sku+' · on hand 0')
   const receive='[aria-labelledby="receive-heading"]'
   mark('inventory-stock-form')
   await u.fill('Existing item code',sku,receive);await u.fill('Batch / lot number',lot,receive);await u.fill('Quantity','0',receive);await u.fill('Expiry date',p.expiryDay,receive)
   mark('invalid-quantity-denial')
   const before=await u.requests('/rest/v1/rpc/receive_branch_inventory_stock');await u.click('Receive Stock',receive);await u.wait('!!document.querySelector('+q(receive+' [aria-invalid=true]')+')');assert.equal(await u.requests('/rest/v1/rpc/receive_branch_inventory_stock'),before)
   mark('inventory-stock-receipt')
   await u.fill('Quantity','10',receive);await u.click('Receive Stock',receive);await u.has('Received 10 units — server-confirmed stock event')
   await u.shot('inventory-receipt')
  })
  await browser(async u=>{
   mark('inventory-fresh-context')
   await signIn(u,'administrator');await u.go('/app/inventory');await branch(u,'#operator-branch')
   const f=u.field('Select an existing branch item')
   mark('inventory-balance-readback')
   await u.wait('!!('+f+')&&Array.from(('+f+').options).some(o=>o.textContent.includes('+q(sku)+'))')
   const id=await u.b.value('Array.from(('+f+').options).find(o=>o.textContent.includes('+q(sku)+')).value')
   await u.fillExpr(f,id);await u.wait('document.querySelector(".operator-balances strong")?.textContent==="10"')
  })
 })
 await run('pharmacy',()=>browser(async u=>{
  mark('pharmacy-context')
  await signIn(u,'veterinarian');await u.go('/app/pharmacy');await branch(u,'#pharmacy-branch')
  mark('pharmacy-lot')
  await u.clickExpr(await u.exactRow('.pharmacy-medicine',sku));await u.has(lot,'.pharmacy-panel')
  mark('pharmacy-expiry-horizons')
  for(const n of ['30','60','90']){await u.fill('Expiry preview horizon',n,'.pharmacy-panel');await u.has(lot,'.pharmacy-panel')}
  mark('pharmacy-fefo-keyboard')
  await u.b.value('document.querySelector("#pharmacy-tab-batches").focus();true');await u.key('ArrowRight');await u.wait('document.activeElement?.id==="pharmacy-tab-fefo"&&document.activeElement.getAttribute("aria-selected")==="true"');await u.has(lot,'.pharmacy-panel')
  mark('pharmacy-ledger')
  await u.clickExpr(u.one('[role=tab]','Movement history'));await u.has('Change: +10','.pharmacy-panel')
  mark('pharmacy-write-denial')
  assert.equal(await u.b.value('(()=>{const a=Array.from(document.querySelectorAll("button")).filter(e=>["Receive stock","Adjust quantity","Dispense medicine","Transfer between branches"].some(t=>e.textContent.trim()===t+" — unavailable"));return a.length===4&&a.every(e=>e.disabled)})()'),true)
  await u.shot('pharmacy-ledger')
 }))
 await run('inventory-edit',()=>browser(async u=>{
  mark('inventory-edit-context')
  await signIn(u,'administrator');await u.go('/app/inventory');await branch(u,'#operator-branch')
  const f=u.field('Select an existing branch item')
  mark('inventory-existing-item')
  await u.wait('!!('+f+')&&Array.from(('+f+').options).some(o=>o.textContent.includes('+q(sku)+'))')
  const id=await u.b.value('Array.from(('+f+').options).find(o=>o.textContent.includes('+q(sku)+')).value')
  await u.fillExpr(f,id);await u.wait('!!document.querySelector("#edit-heading")')
  const scope='[aria-labelledby="edit-heading"]',renamed=medicine+' edited'
  mark('inventory-edit-fields')
  await u.fill('Branch display name',renamed,scope);await u.fill('Reorder point','2',scope);await u.fill('Expiry warning days','60',scope)
  mark('inventory-edit-save')
  await u.click('Save branch item edit',scope);await u.has('Item change confirmed at server revision')
  mark('inventory-edit-readback')
  await u.go('/app/inventory');await branch(u,'#operator-branch');await u.fillExpr(f,id)
  await u.wait('!!document.querySelector("#edit-heading")&&document.querySelector(".operator-balances strong")?.textContent==="10"')
  assert.equal(await u.b.value(u.field('Branch display name',scope)+'.value'),renamed)
  assert.equal(await u.b.value(u.field('Expiry warning days',scope)+'.value'),'60')
  mark('inventory-other-branch')
  await u.select('#operator-branch',p.otherBranchId)
  await u.wait('!!('+f+')&&document.querySelector("#operator-branch").value==='+q(p.otherBranchId))
  mark('inventory-stale-item-denial')
  assert.equal(await u.b.value('!Array.from(('+f+').options).some(o=>o.value==='+q(id)+')'),true)
  assert.equal(await u.b.value('!document.querySelector(".operator-balances")'),true)
 }))
 await run('accountant-denial',()=>browser(async u=>{
  mark('accountant-role')
  await signIn(u,'accountant');await u.go('/app/staff-access');await u.has('Restricted accountant')
  mark('accountant-admin-denial')
  await u.go('/app/staff-management');await u.has('Administrator approval required')
  mark('accountant-inventory-denial')
  await u.go('/app/inventory');await u.wait('!!document.querySelector("main [role=alert]")')
  assert.equal(await u.b.value('!document.querySelector("#add-item-heading")'),true)
  mark('accountant-clinical-denial')
  await u.go('/app/clinical');await u.wait('!!document.querySelector(".clinical-failure")')
  assert.equal(await u.b.value('!document.querySelector(".clinical-chart")'),true)
  mark('accountant-operations-denial')
  await u.go('/app/ops');await u.wait('!!document.querySelector(".ops-failure")')
  assert.equal(await u.b.value('!document.querySelector(".ops-visit")'),true)
  mark('accountant-pharmacy-denial')
  await u.go('/app/pharmacy');await u.wait('!!document.querySelector(".pharmacy-failure")')
  assert.equal(await u.b.value('!document.querySelector(".pharmacy-medicine")'),true)
 }))
 await run('session-transition',()=>browser(async u=>{
  mark('original-owner-booking')
  await signIn(u,'ownerNew');await u.go('/app/appointments');await u.exactRow('.booking-item',concern)
  await u.viewport(1440,900)
  mark('owner-signout')
  await u.click('Sign out','.sidebar');await u.wait('location.pathname==="/auth/signin"')
  mark('signed-out-route-denial')
  await u.go('/app/appointments');await u.wait('location.pathname==="/auth/signin"')
  assert.equal(await u.b.value('!document.querySelector(".booking-item")'),true)
  mark('new-owner-patient')
  await signIn(u,'ownerOther');await u.go('/app/pets');await u.has(p.otherOwnerPet)
  mark('previous-patient-denial')
  assert.equal(await u.b.value('!document.body.innerText.includes('+q(pet)+')'),true)
  mark('new-owner-booking')
  await u.go('/app/appointments');await u.has('My bookings')
  mark('previous-booking-denial')
  assert.equal(await u.b.value('!document.body.innerText.includes('+q(concern)+')'),true)
 }))
 await run('network-retry',()=>browser(async u=>{
  mark('network-baseline-queue')
  await signIn(u,'receptionist');await ops(u,bookDay)
  const original=await u.exactRow('.ops-visit',concern)
  const sameContext='location.pathname==="/app/ops"&&document.querySelector(\'[aria-label="Branch selection"]\')?.dataset.selectedBranch==='+q(p.branchId)+'&&document.querySelector(".ops-toolbar input[type=date]")?.value==='+q(bookDay)+'&&document.querySelector("#main-content")?.innerText.includes("Signed in as Receptionist")'
  assert.equal(await u.b.value(sameContext),true)
  assert.equal(await u.b.value(original+'.innerText.toLowerCase().includes("confirmed")'),true)
  const transitions=await u.requests('/rest/v1/rpc/transition_staff_appointment')
  const bookings=await u.requests('/rest/v1/rpc/request_service_appointment')
  // Browser transport disconnect, no response interception and no writes.
  // This is a real client network failure; it does NOT prove post-commit loss.
  mark('network-disconnect')
  await u.b.send('Network.emulateNetworkConditions',{offline:true,latency:0,downloadThroughput:0,uploadThroughput:0})
  try{
   mark('offline-refresh-denial')
   await u.clickSel('button[aria-label="Refresh authorized branch appointments and counts"]')
   await u.wait('!document.querySelector(".ops-visit")&&!!document.querySelector(".ops-failure")',30000)
   assert.equal(await u.b.value('!document.body.innerText.includes('+q(concern)+')'),true)
   // A transport failure is not evidence of revoked staff access. Require
   // the explicit network retry state, not any generic failure/denial card.
   assert.equal(await u.b.value('document.querySelector(".ops-failure h2")?.textContent==="Cannot reach the clinic database"&&!!document.querySelector(".ops-failure button:not(:disabled)")'),true)
   await u.shot('operations-network-unavailable')
  }catch(error){activeDiagnostic.failure(error);throw error}finally{await activeDiagnostic.step('network-restore',()=>u.b.send('Network.emulateNetworkConditions',{offline:false,latency:0,downloadThroughput:-1,uploadThroughput:-1}))}
  mark('network-retry')
  await u.clickSel('.ops-failure button')
  mark('network-queue-recovery')
  // One existing 20s UI wait covers the complete recovery predicate.
  const rows='Array.from(document.querySelectorAll(".ops-visit")).filter(e=>e.getClientRects().length&&e.innerText.includes('+q(concern)+'))'
  const recovered=sameContext+'&&!document.querySelector(".ops-failure")&&'+rows+'.length===1&&'+rows+'[0].innerText.toLowerCase().includes("confirmed")'
  await u.wait(recovered)
  assert.equal(await u.b.value(recovered),true)
  assert.equal(await u.requests('/rest/v1/rpc/transition_staff_appointment'),transitions)
  assert.equal(await u.requests('/rest/v1/rpc/request_service_appointment'),bookings)
 }))
 await run('owner-cancel',()=>browser(async u=>{
  mark('cancel-owner-history')
  await signIn(u,'ownerNew');await u.go('/app/appointments');const row=await u.exactRow('.booking-item',concern)
  mark('cancel-confirmed-status')
  assert.equal(await u.b.value(row+'.innerText.toLowerCase().includes("confirmed")'),true)
  mark('cancel-submit')
  await u.clickExpr(row+'.querySelector("button")')
  mark('cancel-receipt')
  await u.has('The clinic recorded the cancellation.')
  mark('cancel-fresh-history')
  await u.go('/app/appointments');const saved=await u.exactRow('.booking-item',concern)
  assert.equal(await u.b.value(saved+'.innerText.toLowerCase().includes("cancelled")'),true)
 }))
 await run('finance-unavailable',()=>browser(async u=>{
  mark('billing-context')
  await signIn(u,'administrator');await u.go('/app/billing');await branch(u,'#billing-branch')
  mark('billing-write-denial')
  await assertFinanceUnavailable(u,{branchId:p.branchId,branchLabel:p.branchLabel})
  mark('communications-context')
  await u.go('/app/communications');await u.has('Messaging unavailable')
  mark('communications-write-denial')
  await assertCommunicationsDisabled(u)
  await u.shot('communications-unavailable')
 }))

 // Representative contrast pairs mirror accepted professional UI checks;
 // not a blanket WCAG audit. Test actual computed colors, actual key input,
 // focus trap/restore, and essential connected owner/staff routes.
 await run('accessibility-mobile',async()=>{
  await browser(async u=>{
   for(const theme of ['light','dark']){
    mark('home-contrast')
    await u.go('/');await u.viewport(360,740);await u.theme(theme)
    await assertSettledPresentation(u,{theme,width:360,height:740,pairs:[['.hero h1','.site']]})
    mark('signin-contrast')
    await u.go('/auth/signin');await u.theme(theme)
    await assertSettledPresentation(u,{theme,width:360,height:740,pairs:[['.auth-panel label','.auth-panel']]})
    mark('signin-keyboard')
    await u.b.value('document.querySelector(".auth-panel input[type=email]").focus();true');await u.key('Tab')
    assert.equal(await u.b.value('document.activeElement===document.querySelector(".auth-panel input[type=password]")&&document.activeElement.matches(":focus-visible")'),true)
    await u.key('Tab',true);assert.equal(await u.b.value('document.activeElement===document.querySelector(".auth-panel input[type=email]")'),true)
   }
   mark('owner-overview-context')
   await signIn(u,'ownerNew');await u.go('/app/overview')
   await waitForDownstreamReady(u,'overview')
   for(const [w,h] of [[360,740],[768,900],[1440,600]])for(const theme of ['light','dark']){
    mark('overview-contrast')
    await u.viewport(w,h);await u.theme(theme)
    await assertSettledPresentation(u,{theme,width:w,height:h,pairs:[['.stat-value','.stat']]},'overview')
    await u.shot('owner-overview-'+w+'-'+theme)
   }
   mark('drawer-modal')
   await u.viewport(360,740);await u.b.value('document.querySelector(".mobile-toggle").focus();true');await u.key('Enter')
   await u.wait('document.querySelector(".app-content").inert&&document.querySelector(".sidebar").getAttribute("aria-modal")==="true"')
   const ends='Array.from(document.querySelectorAll(".sidebar a[href],.sidebar button:not(:disabled)")).filter(e=>e.getClientRects().length)'
   mark('drawer-focus-trap')
   await u.b.value('('+ends+').at(-1).focus();true');await u.key('Tab')
   assert.equal(await u.b.value('document.activeElement===('+ends+')[0]&&document.activeElement.matches(":focus-visible")'),true)
   await u.key('Tab',true);assert.equal(await u.b.value('document.activeElement===('+ends+').at(-1)'),true)
   mark('drawer-focus-restore')
   await u.key('Escape');await u.wait('!document.querySelector(".app-content").inert&&document.activeElement===document.querySelector(".mobile-toggle")')
   mark('drawer-route-focus')
   await u.key('Enter');await u.wait('document.querySelector(".app-content").inert')
   await u.b.value('document.querySelector(".sidebar a[href=\'/app/pets\']").focus();true');await u.key('Enter')
   await u.wait('location.pathname==="/app/pets"&&!document.querySelector(".app-content").inert&&document.activeElement===document.querySelector("#main-content")');await waitForDownstreamReady(u,'pet',{pet})
   mark('patient-keyboard-responsive')
   await u.viewport(360,740)
   for(const theme of ['light','dark']){
    await u.theme(theme);await assertSettledPresentation(u,{theme,width:360,height:740,pairs:[['.patient-card h2','.patient-card']]},'pet',{pet})
   }
   await u.shot('owner-patients-keyboard-mobile')
   // Real latency (no fabricated response): load a private patient reader
   // and require a loading state before its authoritative result.
   mark('attachment-reader-latency')
   await u.b.send('Network.emulateNetworkConditions',{offline:false,latency:1200,downloadThroughput:1000000,uploadThroughput:1000000})
   mark('attachment-loading-readback')
   try{const card=await u.exactRow('.patient-card',pet);await u.clickExpr(card+'.querySelector("button")');await u.has('Checking this patient’s saved documents…','#patient-form-top');await waitForDownstreamReady(u,'pet-document',{pet,document:docName},30000)}
   catch(error){activeDiagnostic.failure(error);throw error}
   finally{await activeDiagnostic.step('network-restore',()=>u.b.send('Network.emulateNetworkConditions',{offline:false,latency:0,downloadThroughput:-1,uploadThroughput:-1}))}
   for(const theme of ['light','dark']){
    await u.theme(theme);await assertSettledPresentation(u,{theme,width:360,height:740,pairs:[['.patient-card h2','.patient-card'],['#patient-form-top h2','.form-card']]},'pet-document',{pet,document:docName})
   }
  })
  await browser(async u=>{
   mark('clinical-mobile-context')
   await u.viewport(360,740);await signIn(u,'veterinarian');await clinical(u,'veterinarian')
   mark('clinical-mobile-readback')
   const context={branchId:p.branchId,branchLabel:p.branchLabel,day:p.checkedInDay,petRef:shortRef(p.checkedInPetId),visitRef:shortRef(p.checkedInVisitId),draft}
   await waitForDownstreamReady(u,'clinical',context)
   mark('clinical-responsive')
   for(const [w,h] of [[360,740],[768,900],[1440,900]])for(const theme of ['light','dark']){
    await u.viewport(w,h);await u.theme(theme)
    await assertSettledPresentation(u,{theme,width:w,height:h,pairs:[['.clinical-chart-head h2','.clinical-chart']]},'clinical',context)
    await u.shot('clinical-persisted-'+w+'-'+theme)
   }
  })
 })
 if(p.authLinks){
  await run('email-recovery',async()=>{
   const newPassword='SyntheticResetA1'+randomBytes(12).toString('hex')
   await browser(async u=>{
    mark('expired-recovery-denial')
    await u.viewport(360,740);await u.go('/auth/recovery');await u.has('Recovery link has expired or has not been verified.','.auth-panel')
    mark('recovery-request-route')
    await u.clickExpr(u.one('.auth-panel a','Request a new link'));await u.wait('location.pathname==="/auth/forgot"')
    mark('recovery-mail-baseline')
    await requireEmptyRecoveryMailbox(p)
    mark('recovery-request')
    await u.fill('Email address',p.accounts.ownerOther.email);await u.click('Send recovery link')
    await u.has('If this account exists, a password-reset email will arrive shortly.','.auth-panel');await u.realRequest('/auth/v1/recover')
    mark('recovery-link-delivery')
    const link=await waitForRecoveryLink(p,origin);await u.b.goto(link)
    mark('recovery-link-verified')
    await u.wait('location.origin==='+q(origin)+'&&location.pathname==="/auth/recovery"&&!!document.querySelector(".auth-panel input[type=password]")')
    mark('recovery-link-scrub')
    await u.wait('!location.search.includes("code=")&&!location.hash')
    mark('password-update')
    await u.fill('New password',newPassword);await u.click('Update password')
    await u.wait('location.pathname==="/auth/signin"');await u.realRequest('/auth/v1/user')
   })
   await browser(async u=>{
    mark('old-password-denial')
    await u.go('/auth/signin');await u.fill('Email address',p.accounts.ownerOther.email);await u.fill('Password',p.accounts.ownerOther.password);await u.click('Sign in')
    await u.has('Email or password is incorrect.','.auth-panel')
    assert.equal(await u.b.value('location.pathname'),'/auth/signin')
    mark('new-password-signin')
    await u.fill('Password',newPassword);await u.click('Sign in');await u.wait('location.pathname==="/app/overview"&&!!document.querySelector(".sidebar")')
    mark('recovered-owner-isolation')
    await u.go('/app/pets');await u.has(p.otherOwnerPet);assert.equal(await u.b.value('!document.body.innerText.includes('+q(pet)+')'),true)
    await u.viewport(360,740);await u.shot('recovered-owner-mobile')
   })
  })
 }else results.push({id:'email-recovery',status:'BLOCKED',reason:'optional actual PKCE recovery-link runtime not approved'})
 await run('additional-lifecycle',async()=>{
  mark('lifecycle-fixture-required')
  if(!p.lifecycleVisits)throw Object.assign(Error('time-qualified visits required'),{blocked:true})
  // Time-dependent rows must be independently seeded by ASTRA. Never change
  // the application clock or pretend a future appointment can be checked in.
  for(const [fixture,role,before,action,after] of [
   ['checkIn','receptionist','Confirmed', 'check_in','Checked in'],
   ['noShow','receptionist','Confirmed', 'no_show','No show'],
   ['decline','receptionist','Requested', 'decline','Cancelled'],
   ['cancel','receptionist','Confirmed', 'cancel','Cancelled'],
   ['complete','veterinarian','Checked in', 'complete','Completed']
  ]){
   const lifecycleStage={checkIn:'check-in',noShow:'no-show',decline:'decline',cancel:'cancel',complete:'complete'}[fixture]
   const v=p.lifecycleVisits[fixture],selector='button[aria-label="Review appointment '+shortRef(v.id)+'"]'
   await browser(async u=>{
    mark('lifecycle-'+lifecycleStage+'-before')
    await signIn(u,role);await ops(u,v.day)
    await u.wait('document.querySelectorAll('+q(selector)+').length===1')
    const status=await u.b.value('document.querySelector('+q(selector)+').closest(".ops-visit").querySelector(".badge").textContent')
    assert.equal(status,before)
    mark('lifecycle-'+lifecycleStage+'-apply')
    await u.clickSel(selector)
    await performLifecycleAction(u,action,before,after,{receiptReady:()=>mark('lifecycle-'+lifecycleStage+'-receipt')})
    // The verified selected detail must show the new status, not only a toast.
    await u.wait('document.querySelector(".lifecycle-status .badge")?.textContent==='+q(after))
   })
   await browser(async u=>{
    mark('lifecycle-'+lifecycleStage+'-readback')
    await signIn(u,role);await ops(u,v.day)
    if(after==='Cancelled'||after==='No show'){
     await u.wait('!!document.querySelector(".ops-closed summary")')
     if(!await u.b.value('document.querySelector(".ops-closed").open'))await u.clickSel('.ops-closed summary')
    }
    await u.wait('document.querySelectorAll('+q(selector)+').length===1')
    assert.equal(await u.b.value('document.querySelector('+q(selector)+').closest(".ops-visit").querySelector(".badge").textContent'),after)
   })
  }
 })
 // CLOUD-006: Actual Node controller + original Chromium HTTP request binding.
 // A missing independent operator packet, TLS/egress proof, signed cleanup or
 // reviewed ASTRA-008 contract must BLOCK, never degrade to a mock PASS.
 await run('clinical-uncertain',async()=>{
  const trusted=await loadFaultOperatorPacket(p,'clinical')
  const adapter=createFaultController(trusted)
  // ASTRA-009 starts with requestId:null; the real React-generated nonce is
  // authorized by an independent Ed25519 signer while the POST is paused.
  const identity={...trusted.identity,runId:p.runId,draft:draft+' uncertain'}
  let cleanupIdentity=null
  try{
   await faultBrowser(async u=>clinicalUncertainBrowser({
   u,adapter,signIn,clinical,identity,mark,verifyBrowserActor:verifyFaultActor,
   authorizeNonce:authorizeObservedBrowserNonce,
   onAuthorizedCleanup:bound=>{cleanupIdentity=bound},
   freshSessionReadback:async ({identity:original})=>browser(async fresh=>{
    // browser() always starts an entirely new disposable Chromium profile.
    await signIn(fresh,'veterinarian')
    await verifyFaultActor(fresh,original)
    await clinical(fresh,'veterinarian')
    await fresh.wait('document.querySelector(".clinical-encounter-editor textarea")?.value==='+q(original.draft))
    await fresh.click('Find previous own receipt','.clinical-encounter-editor')
    await fresh.has('Previous own receipt found.','.clinical-encounter-editor')
    return {
     draftVisible:await fresh.b.value('document.querySelector(".clinical-encounter-editor textarea")?.value==='+q(original.draft)),
     originalReceiptFound:await fresh.b.value('document.querySelector(".clinical-encounter-editor")?.innerText.includes("Previous own receipt found.")'),
     // Read revision from actual rendered chart, never echo expected identity.
     revision:await fresh.b.value('(()=>{const t=document.querySelector(".clinical-inline-warning")?.textContent||"";const m=/Authoritative draft revision (\\d+)/.exec(t);return m?Number(m[1]):null})()'),
     newSaveRequests:await fresh.requests('/rest/v1/rpc/save_staff_clinical_encounter_draft')
    }
   })
  }))
  }finally{
   // The stage-one identity has requestId:null. Never send it to cleanup.
   // A signed stage-two nonce is retained even after a browser assertion fails.
   if(cleanupIdentity)await adapter.verifyCleanedControls(cleanupIdentity)
  }
 })
 await run('controlled-late-response',async()=>{
  const trusted=await loadFaultOperatorPacket(p,'late')
  const controller=createFaultController(trusted)
  // ASTRA-009 held-read signed scope UUID is not a browser Save nonce.
  // Verify independent runtime AND fresh-session evidence BEFORE acceptance.
  const adapter=acceptedConnectedFaultAdapter(verifySignedHeldReadiness(controller))
  const identity={...trusted.identity,runId:p.runId,oldActor:trusted.identity.actorId,
   newActor:'administrator',oldScopeMarker:draft,
   uiTransition:'account-switch',
   nativeSwitchAccount:async(u,login)=>{
    await u.click('Sign out','.sidebar')
    await u.wait('location.pathname==="/auth/signin"')
    await login(u,'administrator')
    await u.go('/app/clinical')
    await u.wait('!document.querySelector(".clinical-encounter-editor")')
   }}
  await runHeldWithSignedCleanup({
   identity,
   journey:()=>faultBrowser(async u=>controlledLateBrowser({
    u,adapter,signIn,clinical,identity,mark,verifyBrowserActor:verifyFaultActor
   })),
   // Execute only AFTER faultBrowser finally has closed its Chromium profile.
   // ASTRA's controller requires independently Ed25519-signed disposition.
   verifyCleanup:scope=>adapter.verifyCleanedControls(scope)
  })
 })

} catch {failed=true;console.error('FAIL: connected runner build/runtime error; no raw data logged')}
finally{
 await report()
 if(previewServer)await new Promise(resolveClose=>previewServer.httpServer.close(resolveClose))
 if(fileDir)await rm(fileDir,{recursive:true,force:true})
 await rm(buildDir,{recursive:true,force:true})
}
process.exitCode=failed?1:2 // until all mandatory runtime fault cases are implemented and executed
