/**
 * CLOUD-015 — standalone NATIVE Chromium negative qualification.
 *
 * Exact original CLOUD-014 acceptance and ASTRA-020 parser remain unmodified.
 * Parent TAP tests PASS only when distinct genuine Chromium child TAP tests
 * FAIL for the correct bounded Auth/patient reason and emit valid redacted data.
 *
 * Must run only in the approved isolated synthetic loopback test environment.
 * No live account, API, fixture edit, appointment RPC, or hosted operation.
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import {spawnSync} from 'node:child_process'
import {fileURLToPath} from 'node:url'
import {createServer} from 'vite'
import {withChromium} from '../../scripts/browser/cdp.mjs'
import {releaseClinicFixture} from './fixtures/release-clinic-http.mjs'

const PREFIX='CLOUD-014 bounded auth-return/patient-readiness FAIL '
const CASE=process.env.CLOUD015_NEGATIVE_CASE
const AUTH_TARGET='https://issue51-fixtures.supabase.co'
const PET_READY='(()=>{const f=document.querySelector("form.book-form"),p=f?.querySelector(".patient-select select");return [...document.querySelectorAll("form.book-form .book-step h2")].some(x=>x.textContent.includes("Your patient and request"))&&p?.value==="40000000-0000-4000-8000-000000000009"&&p.selectedOptions.length===1&&!p.selectedOptions[0].disabled})()'
const SNAPSHOT='(()=>{const f=document.querySelector("form.book-form"),p=f?.querySelector(".patient-select select"),text=[...document.querySelectorAll("form.book-form .book-step h2")].map(x=>x.textContent??"");return {route:location.pathname==="/book"?"book":location.pathname==="/auth/signin"?"signin":"other",form:!!f,guestStep:text.some(x=>x.includes("Sign in to send your request")),patientStep:text.some(x=>x.includes("Your patient and request")),eligible:!!(p?.value&&p.selectedOptions.length===1&&!p.selectedOptions[0].disabled),ownerChecking:[...document.querySelectorAll("form.book-form [role=status]")].some(x=>x.textContent.includes("Checking your owner profile")),patientChecking:[...document.querySelectorAll("form.book-form [role=status]")].some(x=>x.textContent.includes("Checking which patients")||x.textContent.includes("Checking which animals")),authSubmits:window.__cloudIntegrated?.authSubmits??null,eligibilityReads:window.__cloudIntegrated?.ownerEligibilityReads?.length??null,unexpected:window.__cloudIntegrated?.unexpected?.length??null,writes:window.__cloudIntegrated?.directWrites?.length??null}})()'

// Test-owned interposition, installed AFTER the unchanged fixture and BEFORE
// React / Supabase load. It denies the actual browser POST to synthetic GoTrue,
// never creates a fake success, touches no backend or persistent fixture file.
const DENY_TOKEN=`(()=>{
 const previous=window.fetch.bind(window)
 window.fetch=async(input,init)=>{
  const request=new Request(input,init)
  const url=new URL(request.url,location.origin)
  if(url.origin==='https://issue51-fixtures.supabase.co' &&
     url.pathname==='/auth/v1/token'&&request.method==='POST'){
   window.__cloudIntegrated.authSubmits++
   return new Response(JSON.stringify({
    code:400,error:'invalid_grant',
    error_description:'Invalid login credentials'
   }),{status:400,headers:{'content-type':'application/json',
     'access-control-allow-origin':'*'}})
  }
  return previous(input,init)
 }
})()`

async function chooseSyntheticBooking(browser,origin,held){
 await browser.goto(origin+'/book?actor=visitor&theme=light&reset=1'+
   (held?'&hold-owner-pets=1':''))
 await browser.until('!!document.querySelector("form.book-form input[name=service]")',9000)
 assert.equal(await browser.value('!!document.querySelector("form.book-form .patient-select select")'),
   false,'guest cannot select a patient')
 await browser.value('document.querySelector("form.book-form input[name=service]").click();true')
 await browser.until('!!document.querySelector("form.book-form label select")',9000)
 const selected=await browser.value('(()=>{const s=[...document.querySelectorAll("form.book-form select")].at(-1);return !!s?.options[1]})()')
 assert.ok(selected,'synthetic booking day must exist')
 await browser.value('(()=>{const s=[...document.querySelectorAll("form.book-form select")].at(-1);s.value=s.options[1].value;s.dispatchEvent(new Event("change",{bubbles:true}));return true})()')
 await browser.until('!!document.querySelector("form.book-form input[name=slot]")',9000)
 await browser.value('document.querySelector("form.book-form input[name=slot]").click();true')
 assert.equal(await browser.value('!![...document.querySelectorAll("form.book-form .book-step h2")].find(h=>h.textContent.includes("Your patient and request"))'),false,
   'original guest rejection remains')
 await browser.value('[...document.querySelectorAll("form.book-form button")].find(b=>b.textContent.includes("Sign in to continue")).click();true')
 await browser.until('location.pathname==="/auth/signin"',9000)
 assert.equal(await browser.value('new URLSearchParams(location.search).get("next")==="/book"'),true,
   'only safe booking return')
 assert.equal(await browser.value('location.href.includes("40000000")||location.href.includes("20000000")'),false,
   'no patient identifier in redirect')
}

async function runNativeFailure(kind){
 process.env.VITE_SUPABASE_URL=AUTH_TARGET
 process.env.VITE_SUPABASE_PUBLISHABLE_KEY='sb_publishable_issue51_offline'
 const vite=await createServer({root:fileURLToPath(new URL('../',import.meta.url)),
  server:{host:'127.0.0.1',port:0,strictPort:false}})
 try{
  await vite.listen()
  const port=vite.httpServer.address()?.port
  assert.ok(Number.isInteger(port)&&port>0,'isolated Vite loopback must start')
  await withChromium(async browser=>{
   await browser.send('Page.addScriptToEvaluateOnNewDocument',
    {source:'('+releaseClinicFixture.toString()+')()'})
   if(kind==='denied')await browser.send('Page.addScriptToEvaluateOnNewDocument',
    {source:DENY_TOKEN})
   await chooseSyntheticBooking(browser,'http://127.0.0.1:'+port,kind==='missing-patient')
   await browser.value('document.querySelector("input[type=email]").focus();true')
   await browser.send('Input.insertText',{text:'synthetic-release-owner@example.test'})
   await browser.value('document.querySelector("input[type=password]").focus();true')
   await browser.send('Input.insertText',{text:'fixture-only-password'})
   await browser.value('document.querySelector("form button[type=submit],form button").click();true')
   const started=performance.now()
   try{
    // Actual GoTrue denial must observe precisely one real attempted POST,
    // never a successful token; held owner-pets must be demonstrably armed.
    if(kind==='denied'){
     await browser.until('window.__cloudIntegrated?.authSubmits===1',9000)
     console.error('CLOUD015_DENIED_TOKEN_OBSERVED=1')
    }
    await browser.until('location.pathname==="/book"',9000)
    assert.equal(await browser.value('window.__cloudIntegrated.authSubmits'),1,
      'one synthetic login request')
    if(kind==='missing-patient'){
     await browser.until('window.__cloudIntegrated?.ownerPetsHeld===true',9000)
     console.error('CLOUD015_OWNER_PETS_HELD=1')
    }
    // This must throw a genuine bounded Chromium timeout: never fulfill
    // the held eligibility request and never patch randomUUID/React state.
    await browser.until(PET_READY,9000)
    throw Error('CLOUD015_UNEXPECTED_SUCCESS')
   }catch(error){
    let observation={route:'unavailable',form:false,guestStep:false,
     patientStep:false,eligible:false,ownerChecking:false,
     patientChecking:false,authSubmits:null,eligibilityReads:null,
     unexpected:null,writes:null}
    try{observation=await browser.value(SNAPSHOT)}catch{}
    const elapsedMs=Math.min(18000,Math.max(0,Math.round(performance.now()-started)))
    console.error(PREFIX+JSON.stringify({...observation,elapsedMs}))
    throw error // preserve exact native browser error and nonzero child TAP
   }
  })
 }finally{
  await vite.close()
  delete process.env.VITE_SUPABASE_URL
  delete process.env.VITE_SUPABASE_PUBLISHABLE_KEY
 }
}

function validateSnapshot(data,kind){
 const keys=['route','form','guestStep','patientStep','eligible','ownerChecking',
  'patientChecking','authSubmits','eligibilityReads','unexpected','writes','elapsedMs']
 assert.deepEqual(Object.keys(data).sort(),keys.sort(),'snapshot uses exact parser schema')
 assert.equal(data.route,kind==='denied'?'signin':'book','correct failed route')
 for(const key of ['form','guestStep','patientStep','eligible','ownerChecking',
  'patientChecking'])assert.equal(typeof data[key],'boolean','typed redacted state')
 for(const key of ['authSubmits','eligibilityReads','unexpected','writes'])
  assert.ok(Number.isInteger(data[key])&&data[key]>=0&&data[key]<=10000,
   'bounded safe counter')
 assert.ok(Number.isInteger(data.elapsedMs)&&data.elapsedMs>=0&&
  data.elapsedMs<=18000,'bounded monotonic observation')
 assert.equal(data.authSubmits,1,'precisely one actual login submission')
 assert.equal(data.unexpected,0,'no unknown endpoint')
 assert.equal(data.writes,0,'zero unapproved appointment writes')
 assert.equal(data.eligible,false,'no eligible patient reached')
 if(kind==='denied'){
  assert.equal(data.patientStep,false,'denied Auth cannot show patient step')
 }else{
  assert.equal(data.form,true,'owner booking form reached')
  assert.equal(data.patientStep,true,'authenticated step exists while pet read is held')
  assert.ok(data.eligibilityReads>0,'real owner-scoped eligibility read was held')
 }
}

function verifyChild(kind){
 // A separate native node:test child is REQUIRED to FAIL. A parent PASS
 // means the negative failed for the precise oracle, never that Auth failed
 // mysteriously or that a mocked browser double happened to throw.
 const env={PATH:process.env.PATH??'/usr/bin:/bin',
  HOME:process.env.HOME??'/tmp',TMPDIR:process.env.TMPDIR??'/tmp',
  LANG:'C.UTF-8',CI:'true',CLOUD015_NEGATIVE_CASE:kind}
 const child=spawnSync(process.execPath,
  ['--test','--test-reporter=tap',fileURLToPath(import.meta.url)],
  {encoding:'utf8',timeout:105000,maxBuffer:1048576,env})
 const output=(child.stdout??'')+'\n'+(child.stderr??'')
 assert.equal(child.error,undefined,'native Chromium child must complete')
 assert.equal(child.status,1,'original negative Chromium test must FAIL nonzero')
 assert.match(output,/not ok 1 - CLOUD015 original browser negative/,
  'actual native TAP must record a failed browser assertion')
 assert.match(output,/Expected browser UI state was not reached/,
  'only genuine bounded Chromium timeout qualifies')
 assert.doesNotMatch(output,/CLOUD015_UNEXPECTED_SUCCESS/,
  'unexpected browser acceptance is never a negative PASS')
 assert.match(output,/# fail 1\b/,'native child must record exactly one failure')
 assert.match(output,kind==='denied'?/CLOUD015_DENIED_TOKEN_OBSERVED=1/:
  /CLOUD015_OWNER_PETS_HELD=1/,'required denial/held-read proof must exist')
 const lines=output.split(/\r?\n/).map(x=>x.trim().replace(/^#\s*/,''))
 const matches=lines.filter(x=>x.startsWith(PREFIX))
 assert.equal(matches.length,1,'exactly one CLOUD014-compatible diagnostic snapshot')
 const data=JSON.parse(matches[0].slice(PREFIX.length))
 validateSnapshot(data,kind)
 // Native TAP and our sanitized diagnostic must not expose raw fixture
 // credentials, UUIDs, selected values, full URLs or private DOM contents.
 assert.doesNotMatch(output,
  /https?:\/\/|synthetic-release-owner@example\.test|fixture-only-password|40000000-0000-4000-8000-|20000000-0000-4000-8000-|\b20\d{2}-\d{2}-\d{2}(?:T\d{2}:\d{2}:\d{2}Z)?\b|Synthetic Patient|Fixture Owner|Fixture room|Your patient and request/,
  'private selected values and identities must stay out of native TAP')
 console.log('CLOUD015_NATIVE_NEGATIVE_PASS='+kind+
  ' route='+data.route+' authSubmits=1 writes=0 unexpected=0 childExit=1')
}

if(CASE){
 if(!['denied','missing-patient'].includes(CASE))throw Error('CLOUD015_INVALID_CASE')
 test('CLOUD015 original browser negative '+CASE,{timeout:90000},
  async()=>runNativeFailure(CASE))
}else{
 test('CLOUD015 native Chromium: denied Auth remains FAIL with sanitized signin snapshot',
  {timeout:115000},()=>verifyChild('denied'))
 test('CLOUD015 native Chromium: held patient read remains FAIL with sanitized book snapshot',
  {timeout:115000},()=>verifyChild('missing-patient'))
}
