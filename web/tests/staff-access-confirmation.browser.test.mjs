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
test('BASELINE reproduction: valid ACK and own-status readback persist pending but exact success notice disappears',{timeout:90000},async()=>withPage(async(b,origin)=>{
 await open(b,origin);await prepare(b);await click(b)
 await settledPending(b)
 assert.equal(await b.value(success),false,'frozen app clears exact success message')
 assert.equal(await b.value(count('request_staff_access')),1)
 assert.equal(await b.value('window.__staffConfirm.mutations.length'),1)
 assert.equal(await b.value('window.__staffConfirm.states['+q(uuid(5))+']'),'pending')
 console.log('STAFF_BASELINE_REPRODUCED: valid synthetic ACK and two pending reads; exact confirmation absent after settled refresh')
}))
