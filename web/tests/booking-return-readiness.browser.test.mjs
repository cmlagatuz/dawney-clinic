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
 patientSelect:!!document.querySelector("form.book-form .patient-select select"),
 ownerChecking:!![...document.querySelectorAll("form.book-form [role=status]")].find(x=>x.textContent.includes("Checking your owner profile")),
 patientChecking:!![...document.querySelectorAll("form.book-form [role=status]")].find(x=>x.textContent.includes("Checking which patients")),
 submitEnabled:!!document.querySelector("form.book-form button[type=submit]:not(:disabled)"),
 authSubmits:window.__cloudIntegrated?.authSubmits,
 unauthorizedWrites:window.__cloudIntegrated?.directWrites?.length,
 unexpected:window.__cloudIntegrated?.unexpected?.length,
 eligibilityReads:window.__cloudIntegrated?.ownerEligibilityReads?.length
}))()`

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
     await browser.value('[...document.querySelectorAll("form.book-form button")].find(x=>x.textContent.includes("Sign in to continue")).click();true')
     await browser.until('location.pathname==="/auth/signin"',9000)
     assert.equal(await browser.value('new URLSearchParams(location.search).get("next")'),'/book')
     assert.equal(await browser.value('location.href.includes("40000000")||location.href.includes("20000000")'),false,
      'PII-free auth return URL')
     const intent=await browser.value('sessionStorage.getItem("dawney.publicBookingIntent.v1")')
     assert.equal(typeof intent,'string','non-PII booking intent persists')
     assert.equal(intent.includes('Synthetic Patient'),false)
     await browser.value('document.querySelector("input[type=email]").focus();true')
     await browser.send('Input.insertText',{text:'synthetic-release-owner@example.test'})
     await browser.value('document.querySelector("input[type=password]").focus();true')
     await browser.send('Input.insertText',{text:'fixture-only-password'})
     await browser.value('document.querySelector("form button[type=submit],form button").click();true')
     await browser.until('location.pathname==="/book"',9000)
     assert.equal(await browser.value('window.__cloudIntegrated.authSubmits'),1,'one Auth submission')
     await browser.until('!!document.querySelector("form.book-form")',9000)
     const initial=await browser.value(sample),t0=await browser.value('performance.now()')
     // The old test stops at form presence, but form can be an anonymous
     // or an asynchronous verified-owner render. Require real DOM readiness.
     await browser.until(patientStep,9000)
     const heading=await browser.value('document.body.textContent.includes("Your patient and request")')
     assert.equal(heading,true,'patient-step assertion remains mandatory')
     await browser.until(petReady,9000)
     const ready=await browser.value(sample),t1=await browser.value('performance.now()')
     assert.equal(ready.patientStep,true)
     assert.equal(ready.authSubmits,1,'never submit Auth twice')
     assert.equal(ready.unauthorizedWrites,0,'authentication/navigation never writes appointment')
     assert.equal(ready.unexpected,0,'no unapproved remote origin')
     assert.equal(await browser.value('location.href.includes("40000000")||location.href.includes("20000000")'),false)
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
