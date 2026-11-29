// Actual production React route, synthetic READ-ONLY fixture transport.
// NOT connected Auth, RLS, persistence or receipt acceptance. No API egress,
// no booking submission, no writes, no real data; only measure rendered UI.
import assert from 'node:assert/strict'
import {performance} from 'node:perf_hooks'
import {preview} from 'vite'
import {withChromium} from '../../scripts/browser/cdp.mjs'
const id=n=>'10000000-0000-4000-8000-'+String(n).padStart(12,'0')
const fixtureOrigin='https://booking-perf-fixtures.supabase.co'
const ids={user:id(1),owner:id(2),pet:id(3),cat:id(4),branch:id(5),service:id(6),room:id(7),hiddenService:id(8),hiddenRoom:id(9)}
const stamp='2026-11-28T00:00:00Z'
const user={id:ids.user,aud:'authenticated',role:'authenticated',email:'booking-perf@example.test',email_confirmed_at:stamp,created_at:stamp,app_metadata:{},user_metadata:{}}
const owner={id:ids.owner,user_id:ids.user,first_name:'Synthetic',last_name:'Owner',phone:null,address:null}
const pet={id:ids.pet,owner_id:ids.owner,name:'Synthetic Dog',species:'Dog',species_id:'dog',taxonomy_review_needed:false,breed:null,breed_id:null,sex:null,color:null,birth_date:null}
const cat={...pet,id:ids.cat,name:'Synthetic Cat',species:'Cat',species_id:'cat'}
const expires_at=Math.floor(Date.now()/1000)+3600
const access_token=['{"alg":"HS256","typ":"JWT"}',JSON.stringify({sub:user.id,exp:expires_at,aud:'authenticated'}),'fixture'].map(x=>Buffer.from(x).toString('base64url')).join('.')
const session={user,access_token,refresh_token:'synthetic-perf-only',expires_at,expires_in:3600,token_type:'bearer'}
const policy={branch_id:ids.branch,timezone:'Asia/Manila',weekly_hours:Object.fromEntries(['sun','mon','tue','wed','thu','fri','sat'].map(d=>[d,[{open:'00:00',close:'23:59'}]])),holidays:[],lead_minutes:0,max_advance_days:90,slot_step_minutes:5,is_approved:true,revision:1}
const services=[{id:ids.service,branch_id:ids.branch,slug:'synthetic-browser-visit',display_name:'Synthetic browser visit',duration_minutes:30,summary:null,published_at:stamp},{id:ids.hiddenService,branch_id:ids.branch,slug:'synthetic-hidden-visit',display_name:'Synthetic hidden visit',duration_minutes:30,summary:null,published_at:stamp}]
const species=['dog','cat'].map(id=>({id,label:id==='dog'?'Dog':'Cat',group_name:'mammals',scientific_name:null,is_active:true,clinic_supported:true,review_status:'curated',source_name:null,source_url:null}))
function installFixture(data){
 if(location.origin!==data.local)return
 localStorage.setItem('dawney.auth.v1',JSON.stringify(data.session))
 localStorage.setItem('dawney-theme',data.theme)
 const counts={reads:0,writes:0,unexpected:0}
 window.__bookingPerfCounts=counts
 const realFetch=window.fetch.bind(window)
 const json=(body,status=200)=>new Response(JSON.stringify(body),{status,headers:{'Content-Type':'application/json'}})
 window.fetch=async(input,init)=>{
  const req=new Request(input,init),url=new URL(req.url)
  if(url.origin===data.local&&req.method==='GET')return realFetch(req)
  if(url.origin!==data.fixtureOrigin){counts.unexpected++;return json({},403)}
  if(req.method!=='GET'){counts.writes++;return json({},403)}
  counts.reads++
  const filter=key=>url.searchParams.get(key)?.replace(/^eq\./,'')
  const i=data.ids
  if(url.pathname==='/auth/v1/user')return json(data.user)
  switch(url.pathname){
   case '/rest/v1/clinic_branches':return json(filter('id')?(filter('id')===i.branch?[{id:i.branch,booking_enabled:true}]:[]):[{id:i.branch,slug:'naga',display_name:'Synthetic Naga'}])
   case '/rest/v1/branch_booking_policies':return json(filter('branch_id')===i.branch?[data.policy]:[])
   case '/rest/v1/clinic_services':return json(filter('branch_id')===i.branch?data.services:[])
   case '/rest/v1/clinic_service_resources':return json([{service_id:i.service,resource_id:i.room,capacity:1,public_label:'Synthetic room'},{service_id:i.hiddenService,resource_id:i.hiddenRoom,capacity:1,public_label:'Hidden room'}])
   case '/rest/v1/appointment_resources':return json(filter('branch_id')===i.branch?[{id:i.room,branch_id:i.branch,is_active:true}]:[])
   case '/rest/v1/owners':return json(filter('user_id')===i.user?[data.owner]:[])
   case '/rest/v1/pets':return json(filter('owner_id')===i.owner?[data.pet,data.cat]:[])
   case '/rest/v1/species_catalog':return json(data.species)
   case '/rest/v1/clinic_service_species':return json(filter('service_id')===i.service?[{species_id:'dog'}]:[])
   case '/rest/v1/appointments':return json([])
   case '/rest/v1/staff_memberships':return json([])
   case '/rest/v1/staff_branch_memberships':return json([])
   default:counts.unexpected++;return json({},404)
  }
 }
}
const server=await preview({preview:{host:'127.0.0.1',port:0,strictPort:true}})
const local='http://127.0.0.1:'+server.httpServer.address().port
const q=JSON.stringify
const form='document.querySelector(\'form[aria-label="Appointment request"]\')'
const service='Array.from(('+form+').querySelectorAll("label")).find(e=>e.textContent.trim().startsWith("Service"))?.querySelector("select")'
const patient='('+form+').querySelector(".patient-select select")'
const date='Array.from(('+form+').querySelectorAll("label")).find(e=>e.textContent.trim().startsWith("Date"))?.querySelector("select")'
try{
 for(const [width,height] of [[360,740],[768,900],[1440,900]])for(const theme of ['light','dark']){
  await withChromium(async b=>{
   await b.send('Network.enable')
   await b.send('Network.setBlockedURLs',{urls:['https://*','wss://*']})
   await b.send('Page.addScriptToEvaluateOnNewDocument',{source:'('+installFixture.toString()+')('+q({local,fixtureOrigin,ids,user,owner,pet,cat,session,policy,services,species,theme})+')'})
   await b.send('Emulation.setDeviceMetricsOverride',{width,height,deviceScaleFactor:1,mobile:false})
   await b.goto(local+'/app/appointments')
   await b.until('location.pathname==="/app/appointments"&&!!('+form+')&&!!('+service+')&&Array.from(('+service+').options).some(o=>o.value==='+q(ids.service)+'&&!o.disabled)',20000)
   assert.equal(await b.value('Array.from(('+service+').options).some(o=>o.value==='+q(ids.hiddenService)+')'),false)
   assert.equal(await b.value('Array.from(('+patient+').options).some(o=>o.value==='+q(ids.pet)+'&&!o.disabled)'),true)
   const start=performance.now()
   assert.equal(await b.value('(()=>{const e='+service+';Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,"value").set.call(e,'+q(ids.service)+');e.dispatchEvent(new Event("input",{bubbles:true}));e.dispatchEvent(new Event("change",{bubbles:true}));return e.value==='+q(ids.service)+'})()'),true)
   const dispatchMs=Math.round(performance.now()-start)
   await b.until('!!('+date+')&&('+date+').options.length>=90&&Array.from(('+patient+').options).some(o=>o.value==='+q(ids.cat)+'&&o.disabled)&&('+patient+').value==='+q(ids.pet),15000)
   const readyMs=Math.round(performance.now()-start)
   assert.ok(dispatchMs<15000&&readyMs<15000)
   assert.equal(await b.value('document.documentElement.getAttribute("data-theme")'),theme)
   assert.equal(await b.value('document.documentElement.scrollWidth<=innerWidth'),true)
   const dateCount=await b.value('('+date+').options.length-1')
   assert.equal(await b.value('('+form+').querySelector("button.button-primary").disabled'),true)
   const counts=await b.value('window.__bookingPerfCounts')
   assert.ok(counts.reads>0);assert.equal(counts.writes,0);assert.equal(counts.unexpected,0)
   console.log('BOOKING_ROUTE_PERF',JSON.stringify({width,height,theme,dispatchMs,readyMs,dateCount,commandLimitMs:15000,syntheticReadOnlyFixture:true}))
  })
 }
}finally{await new Promise(r=>server.httpServer.close(r))}
