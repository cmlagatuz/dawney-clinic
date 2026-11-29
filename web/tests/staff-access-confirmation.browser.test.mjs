// Real React route + Chromium, synthetic intercepted transport only.
import test from 'node:test'
import assert from 'node:assert/strict'
import {createServer} from 'vite'
import {fileURLToPath} from 'node:url'
import {withChromium} from '../../scripts/browser/cdp.mjs'
import {releaseClinicFixture} from './fixtures/release-clinic-http.mjs'
import {staffConfirmationFixture} from './fixtures/staff-confirmation-http.mjs'
const root=fileURLToPath(new URL('../',import.meta.url))
const uuid=n=>'40000000-0000-4000-8000-'+String(n).padStart(12,'0')
const q=JSON.stringify
const exact='Pending Approval — confirmed by the staff access server.'
const main='document.querySelector("#main-content")'
const section='section:has(#request-heading)'
const button=section+' button.button-primary'
const pending=main+'?.innerText.includes("Pending Approval")'
const success=main+'?.innerText.includes('+q(exact)+')'
const ready=main+'?.innerText.includes("No staff request")&&!!document.querySelector('+q(button)+')'
async function withPage(fn){
 process.env.VITE_SUPABASE_URL='https://issue51-fixtures.supabase.co'
 process.env.VITE_SUPABASE_PUBLISHABLE_KEY='sb_publishable_issue51_offline'
 process.env.VITE_STAFF_APPROVAL_WRITES_ENABLED='true'
 const vite=await createServer({root,server:{host:'127.0.0.1',port:0},logLevel:'error'})
 try{
  await vite.listen();const origin='http://127.0.0.1:'+vite.httpServer.address().port
  await withChromium(async b=>{
   await b.send('Network.enable')
   await b.send('Network.setBlockedURLs',{urls:['https://*','wss://*']})
   await b.send('Page.addScriptToEvaluateOnNewDocument',{source:'('+releaseClinicFixture.toString()+')();if(location.pathname==="/app/staff-access")('+staffConfirmationFixture.toString()+')()'})
   await fn(b,origin)
  })
 }finally{await vite.close()}
}
async function open(b,origin,width=1440,theme='light'){
 await b.send('Emulation.setDeviceMetricsOverride',{width,height:900,deviceScaleFactor:1,mobile:false})
 await b.goto(origin+'/app/staff-access?actor=owner&theme='+theme)
 await b.until(ready)
 assert.equal(await b.value('document.documentElement.getAttribute("data-theme")'),theme)
}
async function prepare(b){
 for(const [selector,value] of [[section+' select',uuid(1)],[section+' textarea','Synthetic staff request']]){
  assert.equal(await b.value('(()=>{const e=document.querySelector('+q(selector)+');const proto=e instanceof HTMLSelectElement?HTMLSelectElement.prototype:HTMLTextAreaElement.prototype;Object.getOwnPropertyDescriptor(proto,"value").set.call(e,'+q(value)+');e.dispatchEvent(new Event("input",{bubbles:true}));e.dispatchEvent(new Event("change",{bubbles:true}));return e.value})()'),value)
 }
 await b.until('document.querySelector('+q(button)+')?.disabled===false')
}
async function click(b,selector=button){assert.equal(await b.value('(()=>{const e=document.querySelector('+q(selector)+');if(!e||e.disabled)return false;e.click();return true})()'),true)}
const count=(kind)=>'window.__staffConfirm.calls.filter(x=>x.kind==='+q(kind)+').length'
async function settledPending(b){await b.until(pending+'&&!!document.querySelector('+q(button)+')&&document.querySelector('+q(button)+').disabled&&'+count('get_my_staff_access')+'>=3')}
const byLabel=label=>'[...document.querySelectorAll("main button")].find(e=>e.textContent.trim()==='+q(label)+')'
async function clickLabel(b,label){
 assert.equal(await b.value('(()=>{const e='+byLabel(label)+';if(!e||e.disabled)return false;e.click();return true})()'),true)
}
const readCount=count('get_my_staff_access')
const writeCount=count('request_staff_access')
const noSuccess=async b=>assert.equal(await b.value('!!('+success+')'),false)
const noGrant=async b=>{
 assert.equal(await b.value(main+'?.innerText.includes("No active role")'),true)
 assert.equal(await b.value(main+'?.innerText.includes("Verified existing staff access:")'),false)
 assert.equal(await b.value('!!document.querySelector("#main-content a[href=\'/app/clinic\']")'),false)
}
async function confirmed(b){
 await settledPending(b);await b.until(success)
 await noGrant(b)
 assert.equal(await b.value('document.querySelector('+q(button)+').disabled'),true)
}
async function focus(b){await b.value('window.dispatchEvent(new Event("focus"));true')}
async function setMode(b,type,mode){await b.value('window.__staffConfirm.'+type+'('+q(mode)+');true')}
async function afterFrames(b){await b.value('new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(()=>r(true))))')}
test('exact confirmation survives asynchronous refresh, focus, duplicate click and all widths/themes',{timeout:150000},async()=>withPage(async(b,origin)=>{
 for(const width of [360,768,1440])for(const theme of ['light','dark']){
  await open(b,origin,width,theme);await prepare(b)
  assert.equal(await b.value('(()=>{const e=document.querySelector('+q(button)+');e.click();e.click();return true})()'),true)
  await confirmed(b)
  assert.equal(await b.value(writeCount),1)
  assert.equal(await b.value('window.__staffConfirm.mutations.length'),1)
  const before=await b.value(readCount)
  await clickLabel(b,'Recheck my approval')
  await b.until(readCount+'>'+before+'&&'+success)
  await confirmed(b)
  const next=await b.value(readCount)
  await focus(b);await b.until(readCount+'>'+next+'&&'+success)
  await confirmed(b)
  assert.equal(await b.value('document.documentElement.scrollWidth<=innerWidth'),true)
  await b.send('Input.dispatchKeyEvent',{type:'keyDown',key:'Tab',code:'Tab',windowsVirtualKeyCode:9})
  await b.send('Input.dispatchKeyEvent',{type:'keyUp',key:'Tab',code:'Tab',windowsVirtualKeyCode:9})
  await b.until('(()=>{const e='+byLabel('Recheck my approval')+';e.focus();return document.activeElement===e&&e.matches(":focus-visible")})()')
  // Keyboard/focus may legitimately start a new permission read. Only probe
  // the disabled control when the newly verified pending view is present.
  await b.until('(()=>{const e=document.querySelector('+q(button)+');if(!e||!e.disabled||!('+success+'))return false;e.click();return true})()')
  await confirmed(b)
  assert.equal(await b.value(writeCount),1)
  assert.equal(await b.value('window.__staffConfirm.states['+q(uuid(5))+']'),'pending')
  console.log('STAFF_CONFIRMATION_VIEWPORT_PASS',width,theme)
 }
 await b.goto(origin+'/app/staff-management?actor=owner')
 await b.until(main+'?.innerText.includes("Administrator approval required")')
 assert.equal(await b.value('!!document.querySelector("#pending-heading")'),false)
}))
test('failed, malformed and denied request acknowledgement never confirms staff access',{timeout:100000},async()=>withPage(async(b,origin)=>{
 for(const [mode,text,mutations] of [['failed','The server rejected',0],['malformed','result is uncertain',1],['denied','No staff request',0]]){
  await open(b,origin);await prepare(b);await setMode(b,'ack',mode);await click(b)
  await b.until(writeCount+'===1&&'+main+'?.innerText.includes('+q(text)+')&&document.querySelector('+q(button)+')?.innerText!=="Submitting…"')
  if(mode==='denied')await b.until(readCount+'>=2&&'+ready)
  await noSuccess(b)
  assert.equal(await b.value('window.__staffConfirm.mutations.length'),mutations)
  if(mode==='malformed')assert.equal(await b.value('('+byLabel('Retry same request')+')?.disabled===false'),true)
 }
}))
test('failed/malformed/denied readback or inconsistent pending grants never confirms',{timeout:120000},async()=>withPage(async(b,origin)=>{
 for(const [mode,text] of [['failed','operational RPC has not been deployed'],['malformed','result is uncertain'],['role','result is uncertain'],['branches','result is uncertain'],['denied','Pending Approval']]){
  await open(b,origin);await prepare(b);await setMode(b,'read',mode);await click(b)
  await b.until(writeCount+'===1&&'+readCount+'>=2&&'+main+'?.innerText.includes('+q(text)+')&&document.querySelector('+q(button)+')?.innerText!=="Submitting…"')
  if(mode==='denied')await b.until(readCount+'>=3&&'+pending)
  await noSuccess(b)
  assert.equal(await b.value('window.__staffConfirm.mutations.length'),1)
  assert.equal(await b.value('!!document.querySelector("#main-content a[href=\'/app/clinic\']")'),false)
 }
}))
test('failed, malformed, denied or changed refresh clears previously verified confirmation and cannot resurrect it',{timeout:120000},async()=>withPage(async(b,origin)=>{
 for(const mode of ['failed','malformed','denied','role','branches','changed']){
  await open(b,origin);await prepare(b);await click(b);await confirmed(b)
  const before=await b.value(readCount)
  if(mode==='changed')await b.value('window.__staffConfirm.states['+q(uuid(5))+']="rejected";true')
  else await setMode(b,'read',mode)
  await focus(b)
  await b.until(readCount+'>'+before+'&&'+main+'?.innerText.includes('+q(mode==='changed'?'Rejected':'Access check unavailable')+')')
  await noSuccess(b)
  if(mode==='changed')await b.value('window.__staffConfirm.states['+q(uuid(5))+']="pending";true')
  await focus(b);await b.until(pending+'&&document.querySelector('+q(button)+')?.disabled===true')
  await noSuccess(b);await noGrant(b)
  assert.equal(await b.value(writeCount),1)
 }
}))
test('uncertain same-payload retry remains frozen and commits exactly one synthetic request',{timeout:90000},async()=>withPage(async(b,origin)=>{
 await open(b,origin);await prepare(b);await setMode(b,'ack','lost');await click(b)
 await b.until(main+'?.innerText.includes("result is uncertain")')
 await noSuccess(b)
 assert.equal(await b.value('document.querySelector('+q(section+' select')+').disabled&&document.querySelector('+q(section+' textarea')+').disabled'),true)
 await focus(b);await b.until(pending+'&&('+byLabel('Retry same request')+')?.disabled===false')
 await noSuccess(b)
 await clickLabel(b,'Retry same request');await confirmed(b)
 const calls=await b.value('window.__staffConfirm.calls.filter(x=>x.kind==="request_staff_access")')
 assert.equal(calls.length,2)
 assert.deepEqual(calls[0].args,calls[1].args)
 assert.deepEqual(calls[0].args,{p_branch:uuid(1),p_note:'Synthetic staff request'})
 assert.equal(await b.value('window.__staffConfirm.mutations.length'),1)
}))
test('focus during held post-ACK read defers refresh; stale earlier refresh cannot replace newer rejection',{timeout:90000},async()=>withPage(async(b,origin)=>{
 await open(b,origin);await prepare(b);await b.value('window.__staffConfirm.holdNextRead()');await click(b)
 await b.until('window.__staffConfirm.held()')
 const before=await b.value(readCount)
 await focus(b);await afterFrames(b)
 assert.equal(await b.value(readCount),before)
 await noSuccess(b)
 await b.value('window.__staffConfirm.release();true');await confirmed(b)
 await b.value('window.__staffConfirm.holdNextRead();true');await focus(b);await b.until('window.__staffConfirm.held()')
 await noSuccess(b)
 await b.value('window.__staffConfirm.states['+q(uuid(5))+']="rejected";true')
 await focus(b);await b.until(main+'?.innerText.includes("Rejected")')
 await noSuccess(b)
 await b.value('window.__staffConfirm.release();true');await b.until('window.__staffConfirm.delivered()');await afterFrames(b)
 assert.equal(await b.value(main+'?.innerText.includes("Rejected")'),true)
 await noSuccess(b)
 assert.equal(await b.value(writeCount),1)
}))
test('same-document synthetic Auth account switch discards held old-account pending read and prior confirmation',{timeout:90000},async()=>withPage(async(b,origin)=>{
 await open(b,origin);await prepare(b);await click(b);await confirmed(b)
 await b.value('window.__staffConfirm.holdNextRead();true');await focus(b);await b.until('window.__staffConfirm.held()')
 await noSuccess(b)
 // Actual AuthProvider/session-change path, using only fixture JWTs and getUser.
 const switched=await b.value('(async()=>{const {supabase}=await import("/src/lib/supabase.ts");const {data,error}=await supabase.auth.setSession(window.__staffConfirm.tokenForOther());return {ok:!error&&data.user?.id==='+q(uuid(7))+',errorClass:error?.name??null,status:error?.status??null}})()')
 assert.equal(switched.ok,true,'synthetic SDK account switch: '+JSON.stringify({errorClass:switched.errorClass,status:switched.status}))
 await b.until(ready+'&&document.querySelector(".sidebar-bottom")?.textContent.includes("fixture-other@example.test")')
 await noSuccess(b)
 await b.value('window.__staffConfirm.release();true');await b.until('window.__staffConfirm.delivered()');await afterFrames(b)
 assert.equal(await b.value(ready),true);await noSuccess(b)
 assert.equal(await b.value('window.__staffConfirm.states['+q(uuid(7))+']'),'none')
 assert.equal(await b.value(writeCount),1)
}))

