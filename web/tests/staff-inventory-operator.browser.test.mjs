// CLOUD: real localhost Vite+Chromium; synthetic intercepted HTTP only.
import test from 'node:test'
import assert from 'node:assert/strict'
import {createServer} from 'vite'
import {fileURLToPath} from 'node:url'
import {withChromium} from '../../scripts/browser/cdp.mjs'
import {releaseClinicFixture} from './fixtures/release-clinic-http.mjs'
const root=fileURLToPath(new URL('../',import.meta.url))
async function withOperatorBrowser(fn){
 process.env.VITE_SUPABASE_URL='https://issue51-fixtures.supabase.co'
 process.env.VITE_SUPABASE_PUBLISHABLE_KEY='sb_publishable_issue51_offline'
 process.env.VITE_PHASE5B_PHARMACY_UI='false'
 const vite=await createServer({root,server:{host:'127.0.0.1',port:0,strictPort:false},logLevel:'error'})
 try{
  await vite.listen()
  const origin='http://127.0.0.1:'+vite.httpServer.address().port
  await withChromium(async browser=>{
   await browser.send('Page.addScriptToEvaluateOnNewDocument',{source:'('+releaseClinicFixture.toString()+')()'})
   await fn(browser,origin)
  })
 }finally{await vite.close()}
}
const snapshot=b=>b.value('({heading:document.querySelector("#main-content h1")?.textContent,body:document.querySelector("#main-content")?.textContent,disabled:[...document.querySelectorAll("#main-content button")].filter(b=>b.textContent.includes("unavailable")).every(b=>b.disabled),overflow:document.documentElement.scrollWidth>innerWidth,mutations:window.__cloudIntegrated?.directWrites||[],unexpected:window.__cloudIntegrated?.unexpected||[]})')
async function waitState(browser,expression,timeout){
 try{await browser.until(expression,timeout)}
 catch(error){
  const state=await browser.value('({text:document.querySelector("#main-content")?.textContent?.slice(0,2200),unexpected:window.__cloudIntegrated?.unexpected,staffFlag:document.querySelector("#request-heading")!==null})')
  throw Error('Existing staff UI state missing: '+JSON.stringify(state),{cause:error})
 }
}
test('verified signup/verification and pending staff status never grant staff privileges',{timeout:180000},async()=>withOperatorBrowser(async(browser,origin)=>{
 await browser.goto(origin+'/auth/signup?actor=owner')
 await waitState(browser,'document.querySelector("#auth-title")?.textContent==="Create an account"',12000)
 assert.equal(await browser.value('!!document.querySelector("input[type=email]")'),true)
 assert.equal(await browser.value('!!document.querySelector("[name=role], [name=staff_role]")'),false)
 await browser.goto(origin+'/auth/verify?actor=owner')
 await waitState(browser,'document.querySelector("#auth-title")?.textContent==="Verify your email"',12000)
 await browser.goto(origin+'/app/staff-access?actor=owner')
 await waitState(browser,'!!document.querySelector("#request-heading")',12000)
 const pending=await snapshot(browser)
 assert.match(pending.body,/No approved staff access/)
 assert.match(pending.body,/request reader is not yet implemented/i)
 assert.equal(pending.disabled,true)
 assert.deepEqual(pending.mutations,[])
 await browser.goto(origin+'/app/staff-management?actor=owner')
 await waitState(browser,'document.querySelector("#main-content")?.textContent.includes("Administrator approval required")',12000)
 assert.equal(await browser.value('!!document.querySelector("#pending-heading")'),false)
}))
test('administrator preview, receptionist/doctor/accountant denial and revocation are fail-closed',{timeout:200000},async()=>withOperatorBrowser(async(browser,origin)=>{
 // Preview has no enabled roster reader; its effect can settle in the
 // same browser task as the initial loading commit. Hold the real fixture
 // membership reply, then capture the actual transient DOM synchronously.
 // This is observation only: no DOM edits, fake terminal text or timer.
 await browser.send('Page.addScriptToEvaluateOnNewDocument',{source:'('+function(){
  if(new URL(location.href).searchParams.get('roster-race')!=='1')return
  let release
  const gate=new Promise(resolve=>{release=resolve})
  const race=window.__rosterRace={held:false,release,loading:null}
  const fetchFixture=window.fetch.bind(window)
  window.fetch=async(input,init)=>{
   const req=new Request(input,init),url=new URL(req.url)
   const result=await fetchFixture(input,init)
   if(url.origin==='https://issue51-fixtures.supabase.co'&&
      url.pathname==='/rest/v1/staff_branch_memberships'&&req.method==='GET'){
    race.held=true
    await gate
   }
   return result
  }
  const originals=new Map()
  function observe(){
   const heading=document.querySelector('#pending-heading')
   const main=document.querySelector('#main-content')
   if(!heading||!main||!main.textContent.includes('Reading branch-scoped staff requests…')||
      /Request list unavailable/i.test(main.textContent))return
   race.loading={body:main.textContent,headingPresent:true,
    mutations:[...window.__cloudIntegrated.directWrites]}
   for(const [name,original] of originals)Node.prototype[name]=original
  }
  // Snapshot after a real React commit DOM insertion, before its passive
  // effect can replace loading. Restore native methods on first observation.
  for(const name of ['appendChild','insertBefore','replaceChild']){
   const original=Node.prototype[name]
   originals.set(name,original)
   Node.prototype[name]=function(...args){
    const result=Reflect.apply(original,this,args)
    observe()
    return result
   }
  }
 }.toString()+')()'})
 await browser.goto(origin+'/app/staff-management?actor=staff&case=administrator&roster-race=1')
 await waitState(browser,'window.__rosterRace?.held&&document.querySelector("#main-content")?.textContent.includes("Verifying live administrator branch permissions…")',12000)
 assert.equal(await browser.value('!!document.querySelector("#pending-heading")'),false)
 assert.deepEqual((await snapshot(browser)).mutations,[])
 await browser.value('window.__rosterRace.release();true')
 await waitState(browser,'!!window.__rosterRace?.loading',12000)
 const loading=await browser.value('window.__rosterRace.loading')
 assert.equal(loading.headingPresent,true)
 assert.match(loading.body,/Reading branch-scoped staff requests/)
 assert.deepEqual(loading.mutations,[])
 // The old heading-only predicate was true, yet the unchanged original
 // terminal-state assertion would fail on this actual loading snapshot.
 assert.throws(()=>assert.match(loading.body,/Request list unavailable/i),{code:'ERR_ASSERTION'})
 console.log('ADMIN_ROSTER_LOADING_RACE_REPRODUCED: heading present before unavailable alert')
 // Do not accept loading, an empty queue, or even an admin denial in lieu
 // of the expected authorized preview's actual unavailable terminal state.
 await waitState(browser,'(()=>{const heading=document.querySelector("#pending-heading");const roster=heading?.closest("section");return !!roster&&[...roster.querySelectorAll("[role=alert]")].some(e=>/Request list unavailable/i.test(e.textContent))&&!roster.textContent.includes("Reading branch-scoped staff requests…")})()',12000)
 let data=await snapshot(browser)
 assert.match(data.body,/Request list unavailable/i)
 assert.equal(data.disabled,true)
 assert.deepEqual(data.mutations,[])
 assert.equal(await browser.value('(()=>{const roster=document.querySelector("#pending-heading")?.closest("section");if(!roster)return false;return ["Approve · unavailable","Reject · unavailable","Revoke · unavailable"].every(label=>{const controls=[...roster.querySelectorAll("button")].filter(b=>b.textContent.trim()===label);return controls.length===1&&controls[0].disabled})})()'),true)
 console.log('ADMIN_ROSTER_TERMINAL_UNAVAILABLE_VERIFIED: original assertion and disabled controls preserved')
 await browser.goto(origin+'/app/staff-management?actor=staff&case=receptionist')
 await waitState(browser,'document.querySelector("#main-content")?.textContent.includes("Administrator approval required")',12000)
 assert.equal(await browser.value('!!document.querySelector("#pending-heading")'),false)
 await browser.goto(origin+'/app/staff-access?actor=owner')
 await waitState(browser,'!!document.querySelector("#request-heading")',12000)
 assert.equal(await browser.value('!!document.querySelector("select option[value=accountant]")'),true)
 for(const scenario of ['normal','revoked','denied']){
  await browser.goto(origin+'/app/inventory?actor=staff&case='+scenario)
  await waitState(browser,'!!document.querySelector("#main-content [role=alert]")',12000)
  assert.equal(await browser.value('!!document.querySelector("#receive-heading")'),false)
 }
 await browser.goto(origin+'/app/inventory?actor=owner')
 await waitState(browser,'!!document.querySelector("#main-content [role=alert]")',12000)
 assert.equal(await browser.value('!!document.querySelector("#receive-heading")'),false)
 assert.deepEqual((await snapshot(browser)).mutations,[])
}))
test('receptionist draft/receipt validation, no writes, responsive/dark, keyboard and refresh',{timeout:220000},async()=>withOperatorBrowser(async(browser,origin)=>{
 for(const width of [360,768,1440]){
  await browser.send('Emulation.setDeviceMetricsOverride',{width,height:900,deviceScaleFactor:1,mobile:false})
  for(const theme of ['light','dark']){
   await browser.goto(origin+'/app/inventory?actor=staff&case=receptionist&theme='+theme)
   await waitState(browser,'!!document.querySelector("#receive-heading")',12000)
   const data=await snapshot(browser)
   assert.match(data.heading,/Inventory management/)
   assert.equal(data.overflow,false,'horizontal overflow '+width+'/'+theme)
   assert.equal(data.disabled,true)
   assert.deepEqual(data.mutations,[])
   assert.deepEqual(data.unexpected,[])
   assert.equal(await browser.value('document.documentElement.getAttribute("data-theme")'),theme)
  }
 }
 await browser.goto(origin+'/app/inventory?actor=staff&case=receptionist')
 await waitState(browser,'!!document.querySelector("#receive-heading")',12000)
 await browser.value('document.querySelector("button[type=submit]").click();true')
 await waitState(browser,'document.querySelector("#main-content")?.textContent.includes("Correct the highlighted item fields")',12000)
 assert.equal(await browser.value('[...document.querySelectorAll("#main-content button")].filter(b=>/Add Item · unavailable|Receive Stock · unavailable|Edit stock · unavailable/.test(b.textContent)).every(b=>b.disabled)'),true)
 await browser.send('Input.dispatchKeyEvent',{type:'keyDown',key:'Tab',code:'Tab',windowsVirtualKeyCode:9})
 await browser.send('Input.dispatchKeyEvent',{type:'keyUp',key:'Tab',code:'Tab',windowsVirtualKeyCode:9})
 await waitState(browser,'!!document.querySelector("#operator-branch")',12000)
  await waitState(browser,'(()=>{const el=document.querySelector("#operator-branch");if(!el)return false;el.focus();return document.activeElement===el&&el.matches(":focus-visible")})()',12000)
 await browser.send('Page.reload',{ignoreCache:true})
 await waitState(browser,'document.readyState==="complete"&&!!window.__cloudIntegrated?.directWrites&&!!document.querySelector("#receive-heading")',12000)
 await waitState(browser,'Array.isArray(window.__cloudIntegrated?.directWrites)&&window.__cloudIntegrated.directWrites.length===0',12000)
 await browser.goto(origin+'/app/inventory?actor=owner')
 await waitState(browser,'document.querySelector("#main-content")?.textContent.includes("Inventory operations denied")',12000)
 assert.equal(await browser.value('!!document.querySelector("#receive-heading")'),false)
}))
