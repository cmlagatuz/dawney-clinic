// CLOUD-010 — candidate-specific DIAGNOSTIC. Original release-clinic.browser.test.mjs
// and historical frozen guards are immutable. This is not a replacement PASS.
// Genuine loopback Vite + Chromium; all external HTTP is intercepted synthetic.
import test from 'node:test'
import assert from 'node:assert/strict'
import {createServer} from 'vite'
import {fileURLToPath} from 'node:url'
import {withChromium} from '../../scripts/browser/cdp.mjs'
import {releaseClinicFixture} from './fixtures/release-clinic-http.mjs'

const patientStep = '!![...document.querySelectorAll("form.book-form .book-step h2")].find(h=>h.textContent.includes("Your patient and request"))'
const petReady = '(()=>{const p=document.querySelector("form.book-form .patient-select select");return p?.value==="40000000-0000-4000-8000-000000000009" && p.selectedOptions.length===1 && !p.selectedOptions[0].disabled})()'
const sample = `(()=>({
 pathname:location.pathname,
 form:!!document.querySelector("form.book-form"),
 patientStep:${patientStep},
 guestStep:!![...document.querySelectorAll("form.book-form .book-step h2")].find(h=>h.textContent.includes("Sign in to send your request")),
 patientSelect:!!document.querySelector("form.book-form .patient-select select"),
 ownerChecking:!![...document.querySelectorAll("form.book-form [role=status]")].find(x=>x.textContent.includes("Checking your owner profile")),
 patientChecking:!![...document.querySelectorAll("form.book-form [role=status]")].find(x=>x.textContent.includes("Checking which patients")),
 submitEnabled:!!document.querySelector("form.book-form button[type=submit]:not(:disabled)"),
 authSubmits:window.__cloudIntegrated?.authSubmits,
 unauthorizedWrites:window.__cloudIntegrated?.directWrites?.length,
 unexpected:window.__cloudIntegrated?.unexpected?.length,
 eligibilityReads:window.__cloudIntegrated?.ownerEligibilityReads?.length
}))()`


const bookingSelection = `(()=>({
 serviceId:document.querySelector('form.book-form input[name=service]:checked')?.value??null,
 date:[...document.querySelectorAll('form.book-form label')].find(x=>x.textContent.trim().startsWith('Date'))?.querySelector('select')?.value??null,
 startsAtUtc:document.querySelector('form.book-form input[name=slot]:checked')?.value??null,
 resourceId:[...document.querySelectorAll('form.book-form label')].find(x=>x.textContent.trim().startsWith('Option'))?.querySelector('select')?.value??null
}))()`
const intentKey='dawney.publicBookingIntent.v1'
function verifyBookingContinuity(expected,actual,stored){
 assert.ok(expected?.serviceId&&expected?.date&&expected?.startsAtUtc&&expected?.resourceId,
  'original complete service/date/slot/resource must be recorded')
 assert.equal(actual?.serviceId,expected.serviceId,'restored service differs')
 assert.equal(actual?.date,expected.date,'restored clinic date differs')
 assert.equal(actual?.startsAtUtc,expected.startsAtUtc,'restored UTC slot differs')
 assert.equal(stored?.serviceId,expected.serviceId,'persisted service intent missing/altered')
 assert.equal(stored?.resourceId,expected.resourceId,'persisted resource intent missing/altered')
 assert.equal(stored?.startsAtUtc,expected.startsAtUtc,'persisted slot intent missing/altered')
 if(actual?.resourceId)assert.equal(actual.resourceId,expected.resourceId,'visible resource option differs')
 return true
}
async function readBookingIntent(browser){
 return browser.value(`(()=>{try{const x=JSON.parse(sessionStorage.getItem('dawney.publicBookingIntent.v1')||'null');return x?{serviceId:x.serviceId??null,resourceId:x.resourceId??null,startsAtUtc:x.startsAtUtc??null}:null}catch{return null}})()`)
}
async function diagnosticFailure(browser,started,error){
 let state={unavailable:true}
 try{state=await browser.value(sample)}catch{}
 let elapsedMs=null
 try{elapsedMs=Math.round((await browser.value('performance.now()'))-started)}catch{}
 // Only categorized booleans and counters. Never include DOM content, UUIDs,
 // selected values, tokens, credentials, identities, or full URLs.
 const safe={route:state.pathname==='/book'?'book':state.pathname==='/auth/signin'?'signin':'other',
  form:state.form===true,patientStep:state.patientStep===true,
  guestStep:state.guestStep===true,
  ownerChecking:state.ownerChecking===true,patientChecking:state.patientChecking===true,
  authSubmits:Number.isInteger(state.authSubmits)?state.authSubmits:null,
  eligibilityReads:Number.isInteger(state.eligibilityReads)?state.eligibilityReads:null,
  unexpected:Number.isInteger(state.unexpected)?state.unexpected:null,
  writes:Number.isInteger(state.unauthorizedWrites)?state.unauthorizedWrites:null,
  elapsedMs,category:error?.name==='AssertionError'?'assertion':'readiness-or-runtime'}
 console.error('CLOUD-011 bounded readiness FAIL '+JSON.stringify(safe))
}

async function openGuestBooking(browser,origin){
 await browser.send('Page.addScriptToEvaluateOnNewDocument',{source:'('+releaseClinicFixture.toString()+')()'})
 await browser.goto(origin+'/book?actor=visitor&theme=light&reset=1')
 await browser.until('!!document.querySelector("form.book-form input[name=service]")',9000)
 await browser.value('document.querySelector("form.book-form input[name=service]").click();true')
 await browser.until('!!document.querySelector("form.book-form label select")',9000)
 const day = await browser.value('[...document.querySelectorAll("form.book-form select")].at(-1)?.options[1]?.value')
 assert.ok(day,'approved synthetic date is available')
 await browser.value('(()=>{const e=[...document.querySelectorAll("form.book-form select")].at(-1);e.value='+JSON.stringify(day)+';e.dispatchEvent(new Event("change",{bubbles:true}));return true})()')
 await browser.until('!!document.querySelector("form.book-form input[name=slot]")',9000)
 await browser.value('document.querySelector("form.book-form input[name=slot]").click();true')
 await browser.until('[...document.querySelectorAll("form.book-form button")].some(b=>b.textContent.includes("Sign in to continue"))',9000)
}

test('CLOUD-010 diagnostic: two bounded fresh Chromium sign-ins reach actual eligible patient step, no duplicate Auth or booking write',
 {timeout:170000},async()=>{
  process.env.VITE_SUPABASE_URL='https://issue51-fixtures.supabase.co'
  process.env.VITE_SUPABASE_PUBLISHABLE_KEY='sb_publishable_issue51_offline'
  const vite=await createServer({root:fileURLToPath(new URL('../',import.meta.url)),
   server:{host:'127.0.0.1',port:0,strictPort:false}})
  try{
   await vite.listen()
   const origin='http://127.0.0.1:'+vite.httpServer.address().port
   for(let run=1;run<=2;run++){
    await withChromium(async browser=>{
     await openGuestBooking(browser,origin)
     assert.equal(await browser.value('('+patientStep+')'),false,'guest form does not imply authorized patient step')
     const pre=await browser.value(bookingSelection)
     await browser.value('[...document.querySelectorAll("form.book-form button")].find(x=>x.textContent.includes("Sign in to continue")).click();true')
     await browser.until('location.pathname==="/auth/signin"',9000)
     assert.equal(await browser.value('new URLSearchParams(location.search).get("next")'),'/book')
     assert.equal(await browser.value('location.href.includes("40000000")||location.href.includes("20000000")'),false,
      'PII-free auth return URL')
     const persistedBefore=await readBookingIntent(browser)
     const expected={...pre,resourceId:persistedBefore?.resourceId}
     verifyBookingContinuity(expected,pre,persistedBefore)
     assert.equal(JSON.stringify(persistedBefore).includes('Synthetic Patient'),false)
     await browser.value('document.querySelector("input[type=email]").focus();true')
     await browser.send('Input.insertText',{text:'synthetic-release-owner@example.test'})
     await browser.value('document.querySelector("input[type=password]").focus();true')
     await browser.send('Input.insertText',{text:'fixture-only-password'})
     await browser.value('document.querySelector("form button[type=submit],form button").click();true')
     const observationStart=await browser.value('performance.now()')
     let initial,ready,t0,t1
     try{
      await browser.until('location.pathname==="/book"',9000)
      assert.equal(await browser.value('window.__cloudIntegrated.authSubmits'),1,'one Auth submission')
      await browser.until('!!document.querySelector("form.book-form")',9000)
      initial=await browser.value(sample)
      t0=await browser.value('performance.now()')
      // A guest and an authenticated owner both have form.book-form.
      await browser.until(patientStep,9000)
      const heading=await browser.value('document.body.textContent.includes("Your patient and request")')
      assert.equal(heading,true,'patient-step assertion remains mandatory')
      await browser.until(petReady,9000)
      const restored=await browser.value(bookingSelection)
      const persistedAfter=await readBookingIntent(browser)
      verifyBookingContinuity(expected,restored,persistedAfter)
      ready=await browser.value(sample)
      t1=await browser.value('performance.now()')
      assert.equal(ready.patientStep,true)
      assert.equal(ready.authSubmits,1,'never submit Auth twice')
      assert.equal(ready.unauthorizedWrites,0,'authentication/navigation never writes appointment')
      assert.equal(ready.unexpected,0,'no unapproved remote origin')
      assert.equal(await browser.value('location.href.includes("40000000")||location.href.includes("20000000")'),false)
     }catch(error){
      await diagnosticFailure(browser,observationStart,error)
      throw error
     }
     // Only state classifications and elapsed time. Never log credentials,
     // patient names, tokens, full URLs, DOM text, or clinical values.
     console.log('CLOUD-010 synthetic Chromium '+run+'/2 '+JSON.stringify({
      initial,ready,elapsedMs:Math.round(t1-t0),patientStepObserved:true
     }))
    })
   }
  }finally{
   await vite.close()
   delete process.env.VITE_SUPABASE_URL
   delete process.env.VITE_SUPABASE_PUBLISHABLE_KEY
  }
 })

test('CLOUD-010 negative oracle: a guest booking form never qualifies as the patient step',
 {timeout:45000},async()=>{
  process.env.VITE_SUPABASE_URL='https://issue51-fixtures.supabase.co'
  process.env.VITE_SUPABASE_PUBLISHABLE_KEY='sb_publishable_issue51_offline'
  const vite=await createServer({root:fileURLToPath(new URL('../',import.meta.url)),
   server:{host:'127.0.0.1',port:0,strictPort:false}})
  try{
   await vite.listen()
   const origin='http://127.0.0.1:'+vite.httpServer.address().port
   await withChromium(async browser=>{
    await openGuestBooking(browser,origin)
    const before=await browser.value(sample)
    assert.equal(before.form,true,'guest form is present')
    assert.equal(before.patientStep,false,'patient step is absent for guest')
    // Prove the same real readiness predicate FAILS in a bounded Chromium
    // observation when verified owner state never arrives. No sleep/retry.
    await assert.rejects(browser.until(patientStep,1000),
      /Expected browser UI state was not reached/)
    assert.equal(await browser.value('window.__cloudIntegrated.authSubmits'),0)
    assert.equal(await browser.value('window.__cloudIntegrated.directWrites.length'),0)
    assert.equal(await browser.value('document.body.textContent.includes("Your patient and request")'),false)
    console.log('CLOUD-010 negative oracle '+JSON.stringify({
     formPresent:true,patientStepObserved:false,authSubmits:0,writes:0
    }))
   })
  }finally{
   await vite.close()
   delete process.env.VITE_SUPABASE_URL
   delete process.env.VITE_SUPABASE_PUBLISHABLE_KEY
  }
 })

test('CLOUD-011 negative oracle: lost, altered, and incomplete booking intent fail',()=>{
 const original={serviceId:'service-a',resourceId:'resource-a',date:'2026-11-20',startsAtUtc:'2026-11-20T12:30:00Z'}
 const stored={serviceId:original.serviceId,resourceId:original.resourceId,startsAtUtc:original.startsAtUtc}
 assert.equal(verifyBookingContinuity(original,original,stored),true)
 for(const bad of [
  {actual:{...original,serviceId:null},stored},
  {actual:{...original,date:'2026-11-21'},stored},
  {actual:{...original,startsAtUtc:null},stored},
  {actual:original,stored:null},
  {actual:original,stored:{...stored,serviceId:'changed-service'}},
  {actual:original,stored:{...stored,resourceId:null}},
  {actual:original,stored:{...stored,startsAtUtc:'2026-11-20T13:00:00Z'}}
 ])assert.throws(()=>verifyBookingContinuity(original,bad.actual,bad.stored))
})

test('CLOUD-011 Chromium negative: missing original intent cannot qualify as restored booking', 
 {timeout:60000},async()=>{
 process.env.VITE_SUPABASE_URL='https://issue51-fixtures.supabase.co'
 process.env.VITE_SUPABASE_PUBLISHABLE_KEY='sb_publishable_issue51_offline'
 const vite=await createServer({root:fileURLToPath(new URL('../',import.meta.url)),
  server:{host:'127.0.0.1',port:0,strictPort:false}})
 try{
  await vite.listen()
  const origin='http://127.0.0.1:'+vite.httpServer.address().port
  await withChromium(async browser=>{
   await openGuestBooking(browser,origin)
   const pre=await browser.value(bookingSelection)
   await browser.value('[...document.querySelectorAll("form.book-form button")].find(x=>x.textContent.includes("Sign in to continue")).click();true')
   await browser.until('location.pathname==="/auth/signin"',9000)
   const before=await readBookingIntent(browser)
   const expected={...pre,resourceId:before?.resourceId}
   verifyBookingContinuity(expected,pre,before)
   // Simulate a genuinely LOST PII-free tab intent, not a successful restoration.
   // Do not synthesize any appointment response or alter the application/fixture.
   await browser.value('sessionStorage.removeItem("dawney.publicBookingIntent.v1");true')
   await browser.value('document.querySelector("input[type=email]").focus();true')
   await browser.send('Input.insertText',{text:'synthetic-release-owner@example.test'})
   await browser.value('document.querySelector("input[type=password]").focus();true')
   await browser.send('Input.insertText',{text:'fixture-only-password'})
   await browser.value('document.querySelector("form button[type=submit],form button").click();true')
   await browser.until('location.pathname==="/book"',9000)
   await browser.until('!!document.querySelector("form.book-form")',9000)
   // Losing the service also removes step 3 from this form: the exact patient
   // readiness predicate MUST NOT be treated as successful restoration.
   await assert.rejects(browser.until(patientStep,1000),
    /Expected browser UI state was not reached/)
   const after=await browser.value(bookingSelection)
   const persisted=await readBookingIntent(browser)
   assert.throws(()=>verifyBookingContinuity(expected,after,persisted),
    'the restored booking must fail without original intent')
   assert.equal(await browser.value('window.__cloudIntegrated.authSubmits'),1)
   assert.equal(await browser.value('window.__cloudIntegrated.directWrites.length'),0)
   assert.equal(await browser.value('window.__cloudIntegrated.unexpected.length'),0)
   console.log('CLOUD-011 synthetic lost-intent negative '+JSON.stringify({
    patientStepObserved:false,intentRestored:false,authSubmits:1,writes:0
   }))
  })
 }finally{
  await vite.close()
  delete process.env.VITE_SUPABASE_URL
  delete process.env.VITE_SUPABASE_PUBLISHABLE_KEY
 }
})
