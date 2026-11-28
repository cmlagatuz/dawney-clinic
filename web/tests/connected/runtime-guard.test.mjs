import test from 'node:test'
import assert from 'node:assert/strict'
import {RC2,WEB,APPLICATION,APPLICATION_WEB,HARNESS,BACKEND,MAIL,SIGNUP_SUBJECT,RECOVERY_SUBJECT,LINK_PORT,validateAuthLink,extractAuthLink,validateCatalogDenial,verifiedCatalogActor,roles,flags,validatePacket,validateCatalogRows,matchingSignupMessages,extractSignupOtp,privatePacket,outsideCheckout} from './runtime-guard.mjs'
import {mkdtempSync,mkdirSync,writeFileSync,chmodSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
const id=n=>'50000000-0000-4000-8000-'+String(n).padStart(12,'0')
const runId='isolated-test-01'
const packet=()=>({version:2,mailOrigin:MAIL,frozenSha:RC2,sourceSha:APPLICATION,applicationWeb:APPLICATION_WEB,harnessSha:HARNESS,combinedSha:'a'.repeat(40),webTree:'b'.repeat(40),runId,backendOrigin:BACKEND,runtime:'isolated-disposable-full-stack',networkIsolation:true,syntheticOnly:true,noExternalMail:true,freshSeed:true,migrationCount:23,runtimeEvidence:'offline-guard-example-only',publishableKey:'sb_publishable_synthetic_guard_only',accounts:Object.fromEntries(roles.map(role=>[role,{email:role.toLowerCase()+'-'+runId+'@example.test',password:'SyntheticGuardOnly123'}])),branchId:id(1),otherBranchId:id(2),serviceId:id(3),speciesId:'dog',breedId:'dog-labrador-retriever',checkedInVisitId:id(5),checkedInPetId:id(6),speciesLabel:'Dog',branchLabel:'Synthetic Naga',otherBranchLabel:'Synthetic Cavite',checkedInDay:'2026-11-27',expiryDay:'2027-01-01',otherOwnerPet:'Synthetic '+runId+' other'})
test('valid shape does not claim runtime attestation',()=>assert.equal(validatePacket(packet(),runId).runId,runId))
test('reject absent authorization and source mismatch',()=>{assert.throws(()=>validatePacket(packet(),''));for(const key of ['frozenSha','sourceSha','applicationWeb','harnessSha','combinedSha','webTree'])assert.throws(()=>validatePacket({...packet(),[key]:'master'},runId))})
test('reject hosted endpoints, raw localhost, TLS alternate and URL tricks',()=>{for(const backendOrigin of ['https://lgimhirgvresvbsdugac.supabase.co','https://gxklkkoffpkdcxbqjlav.supabase.co','http://127.0.0.1:54321',BACKEND+'/','https://dawney-rc2-synthetic.supabase.co.evil.test'])assert.throws(()=>validatePacket({...packet(),backendOrigin},runId))})
test('require complete isolated runtime, fresh seed and local mail',()=>{for(const key of ['networkIsolation','syntheticOnly','noExternalMail','freshSeed'])assert.throws(()=>validatePacket({...packet(),[key]:false},runId));assert.throws(()=>validatePacket({...packet(),migrationCount:11},runId))})
test('reject duplicate or non-synthetic accounts, invalid fixture identities',()=>{const p=packet();p.accounts.ownerOther.email=p.accounts.ownerNew.email;assert.throws(()=>validatePacket(p,runId));const a=packet();a.accounts.ownerNew.email='real@example.com';assert.throws(()=>validatePacket(a,runId));assert.throws(()=>validatePacket({...packet(),branchId:packet().otherBranchId},runId))})
test('require publishable-key shape, no privileged key or legacy JWT',()=>{for(const publishableKey of ['sb_secret_not_allowed','eyJhbGciOiJIUzI1NiJ9',''])assert.throws(()=>validatePacket({...packet(),publishableKey},runId))})
test('exact nine approved flags only, backup is separate',()=>{assert.equal(new Set(flags).size,9);assert.ok(!flags.some(f=>f.includes('BACKUP')))})

test('reject unsanitized runtime evidence',()=>assert.throws(()=>validatePacket({...packet(),runtimeEvidence:'unsafe raw evidence text'},runId)))

test('optional lifecycle set must have exact distinct fixture IDs and visible prefixes',()=>{const p=packet();p.lifecycleVisits=Object.fromEntries(['checkIn','noShow','decline','cancel','complete'].map((k,i)=>[k,{id:(i+1).toString().padStart(6,'0')+'aa-0000-4000-8000-000000000001',day:p.checkedInDay}]));assert.equal(validatePacket(p,runId).lifecycleVisits.checkIn.day,p.checkedInDay);p.lifecycleVisits.noShow.id=p.lifecycleVisits.checkIn.id;assert.throws(()=>validatePacket(p,runId))})

test('canonical breed ID accepts real seed text; rejects former UUID and malformed values',()=>{
 const p=packet()
 assert.equal(validatePacket(p,runId).breedId,'dog-labrador-retriever')
 for(const breedId of [id(4),'','Dog Labrador','dog?select=*','../dog','dog\ncat'])assert.throws(()=>validatePacket({...p,breedId},runId))
 assert.throws(()=>validatePacket({...p,speciesId:id(4)},runId))
})
test('actual catalog response contract rejects unknown/mismatched/inactive or unreviewed breed and unsupported species',()=>{
 const p=packet(),species={id:'dog',label:'Dog',is_active:true,clinic_supported:true},breed={id:p.breedId,species_id:'dog',is_active:true,review_status:'curated'}
 assert.doesNotThrow(()=>validateCatalogRows(p,[species],[breed]))
 for(const rows of [[],[breed,breed],[{...breed,id:'dog-unknown-id'}],[{...breed,species_id:'cat'}],[{...breed,is_active:false}],[{...breed,review_status:'pending'}]])assert.throws(()=>validateCatalogRows(p,[species],rows))
 for(const rows of [[],[{...species,label:'Cat'}],[{...species,is_active:false}],[{...species,clinic_supported:false}]])assert.throws(()=>validateCatalogRows(p,rows,[breed]))
})
test('require revised packet version and exact loopback mail origin',()=>{
 const p=packet()
 for(const mailOrigin of ['http://localhost:54324','https://example.test',MAIL+'/','http://127.0.0.1:54325',undefined])assert.throws(()=>validatePacket({...p,mailOrigin},runId))
 assert.throws(()=>validatePacket({...p,version:1},runId))
})
const recipient=packet().accounts.ownerNew.email
const envelope={ID:'message-1',To:[{Address:recipient}],Subject:SIGNUP_SUBJECT}
test('offline mail metadata parser accepts only one exact synthetic recipient; empty means no delivery',()=>{
 assert.deepEqual(matchingSignupMessages({total:0,messages:[]},recipient),[])
 assert.deepEqual(matchingSignupMessages({total:1,messages:[envelope]},recipient),['message-1'])
 const other={...envelope,ID:'message-2',To:[{Address:packet().accounts.applicant.email}]}
 assert.deepEqual(matchingSignupMessages({total:1,messages:[other]},recipient),[])
 for(const data of [{total:2,messages:[envelope]}, {total:2,messages:[envelope,{...envelope,ID:'message-2'}]}, {total:2,messages:[envelope,envelope]}, {total:1,messages:[{...envelope,Subject:'Password recovery'}]}, {total:1,messages:[{...envelope,To:[{Address:recipient},{Address:'external@example.com'}]}]}])assert.throws(()=>matchingSignupMessages(data,recipient))
})
test('offline OTP parser requires exact delivered-message identity, recipient, subject and template',()=>{
 const message={...envelope,Text:'Dawney synthetic confirmation code: 123456\n'}
 assert.equal(extractSignupOtp(message,envelope.ID,recipient),'123456')
 for(const value of [{...message,ID:'other'},{...message,To:[{Address:packet().accounts.applicant.email}]},{...message,Subject:'Reset password'},{...message,Text:'123456'},{...message,Text:'Dawney synthetic confirmation code: 123456\nDawney synthetic confirmation code: 654321'},{...message,Cc:[{Address:recipient}]}])assert.throws(()=>extractSignupOtp(value,envelope.ID,recipient))
})
test('packet and evidence require owner-controlled private parent directories outside checkout',()=>{
 const temp=mkdtempSync(join(tmpdir(),'dawney-offline-guard-'))
 try{
  const root=join(temp,'checkout'),parent=join(temp,'private'),file=join(parent,'packet.json')
  mkdirSync(root,{mode:0o700});mkdirSync(parent,{mode:0o700});writeFileSync(file,'{}',{mode:0o600})
  assert.equal(privatePacket(root,file),file)
  assert.equal(outsideCheckout(root,join(parent,'new-evidence')),join(parent,'new-evidence'))
  chmodSync(parent,0o755)
  assert.throws(()=>privatePacket(root,file));assert.throws(()=>outsideCheckout(root,join(parent,'new-evidence')))
  chmodSync(parent,0o700);chmodSync(file,0o644)
  assert.throws(()=>privatePacket(root,file))
  assert.throws(()=>outsideCheckout(root,join(root,'new-evidence')))
 }finally{rmSync(temp,{recursive:true,force:true})}
})

test('optional Auth link runtime is backward compatible but requires fixed approved redirect port',()=>{
 const p=packet();assert.doesNotThrow(()=>validatePacket(p,runId))
 assert.doesNotThrow(()=>validatePacket({...p,authLinks:true,authLinkPort:LINK_PORT},runId))
 for(const candidate of [{authLinks:'true'},{authLinks:true},{authLinks:true,authLinkPort:443}])assert.throws(()=>validatePacket({...p,...candidate},runId))
})
const linkOrigin='http://127.0.0.1:'+LINK_PORT
const linkFor=type=>BACKEND+'/auth/v1/verify?'+new URLSearchParams({token:'pkce_offline_parser_example_12345',type,redirect_to:linkOrigin+(type==='signup'?'/auth/callback':'/auth/recovery')})
test('email link allows exact isolated verify route and exact callback only',()=>{
 const link=linkFor('signup')
 assert.equal(validateAuthLink(link,linkOrigin,'signup'),link)
 for(const bad of [link.replace(BACKEND,'https://external.example.test'),link.replace('/auth/v1/verify','/rest/v1/verify'),link+'&token=other',link+'&unexpected=1',link+'#token',link.replace(encodeURIComponent(linkOrigin+'/auth/callback'),encodeURIComponent('https://external.example.test')),linkFor('recovery')])assert.throws(()=>validateAuthLink(bad,linkOrigin,'signup'))
 assert.throws(()=>validateAuthLink(link,'http://127.0.0.1:9999','signup'))
})
test('dual signup and recovery templates keep exact subject, message and recipient',()=>{
 const message={...envelope,Text:'Dawney synthetic confirmation code: 123456\nDawney synthetic confirmation link: '+linkFor('signup')+'\n'}
 assert.equal(extractSignupOtp(message,envelope.ID,recipient,linkOrigin),'123456')
 assert.equal(extractAuthLink(message,envelope.ID,recipient,linkOrigin,'signup'),linkFor('signup'))
 assert.throws(()=>extractSignupOtp(message,envelope.ID,recipient))
 const recovery={...envelope,Subject:RECOVERY_SUBJECT,Text:'Dawney synthetic recovery link: '+linkFor('recovery')}
 assert.equal(extractAuthLink(recovery,envelope.ID,recipient,linkOrigin,'recovery'),linkFor('recovery'))
 assert.throws(()=>extractAuthLink({...recovery,Text:message.Text},envelope.ID,recipient,linkOrigin,'recovery'))
 assert.throws(()=>extractAuthLink({...recovery,Subject:SIGNUP_SUBJECT},envelope.ID,recipient,linkOrigin,'recovery'))
})

test('anonymous catalog denial must be permission rejection, not an empty or broken response',()=>{
 const denied={code:'42501',message:'permission denied for table species_catalog'}
 assert.equal(validateCatalogDenial(401,denied),true);assert.equal(validateCatalogDenial(403,denied),true)
 for(const [status,body] of [[200,[]],[400,denied],[500,denied],[403,{code:'PGRST301',message:'Invalid JWT'}],[403,{code:'42501',message:'different error'}]])assert.equal(validateCatalogDenial(status,body),false)
})
test('catalog actor requires matching actual-session identity and verified permanent owner shape',()=>{
 const email=packet().accounts.ownerOther.email
 const user={id:id(9),email,role:'authenticated',is_anonymous:false,email_confirmed_at:'2026-11-28T00:00:00Z'}
 const session={user:{id:user.id,email}}
 assert.equal(verifiedCatalogActor(session,user,email),true)
 for(const bad of [{...user,id:id(8)},{...user,email:recipient},{...user,is_anonymous:true},{...user,email_confirmed_at:null},{...user,role:'service_role'}])assert.equal(verifiedCatalogActor(session,bad,email),false)
 assert.equal(verifiedCatalogActor({user:{id:user.id,email:recipient}},user,email),false)
})


// Focused offline regression only: adapter models the frozen ThemeToggle
// contract, never a backend response or a substitute for connected Chromium.
import {createPublicDiagnostic,controlledErrorClass,PUBLIC_STEPS,setExplicitTheme} from './public-diagnostics.mjs'
function themeControl(initial,os){
 let attr=initial,effective=initial??os
 const clicks=[],waits=[]
 return {clicks,waits,read:async()=>attr,hasToggle:async target=>target!==effective,
  click:async target=>{assert.notEqual(target,effective,'unavailable theme action');clicks.push(target);attr=effective=target},
  wait:async target=>{waits.push(target);assert.equal(attr,target)}}
}
test('fresh implicit light theme cannot use the old nonexistent light action; explicitly toggle back',async()=>{
 const ui=themeControl(null,'light')
 assert.equal(await ui.read(),null)
 assert.equal(await ui.hasToggle('light'),false)
 await setExplicitTheme('light',ui)
 assert.deepEqual(ui.clicks,['dark','light']);assert.deepEqual(ui.waits,['dark','light'])
 assert.equal(await ui.read(),'light')
})
test('fresh implicit dark theme can be established explicitly in either direction',async()=>{
 const same=themeControl(null,'dark');await setExplicitTheme('dark',same)
 assert.deepEqual(same.clicks,['light','dark']);assert.equal(await same.read(),'dark')
 const different=themeControl(null,'dark');await setExplicitTheme('light',different)
 assert.deepEqual(different.clicks,['light']);assert.equal(await different.read(),'light')
})
test('explicit saved theme is unchanged or toggled once; no attribute or storage injection',async()=>{
 const ui=themeControl('light','dark');await setExplicitTheme('light',ui);assert.deepEqual(ui.clicks,[])
 await setExplicitTheme('dark',ui);assert.deepEqual(ui.clicks,['dark']);assert.equal(await ui.read(),'dark')
 const implicit=themeControl(null,'light');await setExplicitTheme('dark',implicit);assert.deepEqual(implicit.clicks,['dark'])
})
test('missing or failing real theme control still fails; no acceptance bypass',async()=>{
 const ui=themeControl(null,'light')
 ui.click=async()=>{throw Error('Expected browser UI state was not reached')}
 await assert.rejects(()=>setExplicitTheme('light',ui),/Expected browser UI state was not reached/)
 await assert.rejects(()=>setExplicitTheme('unsafe',ui),/Unrecognized theme target/)
})
test('public diagnostics preserve first exact failed substep, target and controlled error without raw data',async()=>{
 const d=createPublicDiagnostic()
 d.target(360,740,'light')
 const error=new Error('Expected browser UI state was not reached')
 await assert.rejects(()=>d.step('theme',async()=>{throw error}),e=>e===error)
 d.mark('browser-cleanup')
 assert.deepEqual(d.failure(new Error('private data')),{
  version:1,step:'theme',category:'theme',viewport:'360x740',theme:'light',errorClass:'UI_TIMEOUT'
 })
 assert.equal(Object.isFrozen(d.failure(error)),true)
})
test('startup/cleanup and assertion error classification remain bounded and do not expose error text',async()=>{
 const d=createPublicDiagnostic()
 assert.deepEqual(d.failure(new Error('Chromium failed after 2 bounded startup attempts: private-url')),{
  version:1,step:'browser-startup',category:'startup',viewport:'unset',theme:'unset',errorClass:'CHROMIUM_STARTUP'
 })
 const c=createPublicDiagnostic();c.target(1440,900,'dark');c.mark('browser-cleanup')
 assert.equal(c.failure(new Error('private DOM https://secret.test/?token=abc')).errorClass,'OTHER')
 assert.equal(c.failure(new Error()).category,'cleanup')
 assert.equal(controlledErrorClass(new TypeError('sensitive')),'TYPE_ERROR')
 try{assert.equal('private actual','private expected')}catch(error){assert.equal(controlledErrorClass(error),'ASSERTION')}
 assert.equal(controlledErrorClass(new Error('Chromium protocol command rejected')),'CDP_REJECTED')
 assert.equal(controlledErrorClass({message:'Expected browser UI state was not reached'}),'OTHER')
})
test('public diagnostic vocabulary rejects arbitrary stage or viewport/theme; successful steps retain values',async()=>{
 const d=createPublicDiagnostic()
 assert.throws(()=>d.mark('https://private.test/'),/Unrecognized public diagnostic step/)
 assert.throws(()=>d.target(1,2,'private'),/Unrecognized public diagnostic target/)
 d.target(768,900,'dark')
 assert.equal(await d.step('booking-reader',async()=>42),42)
 await assert.rejects(()=>d.step('anonymous-booking-denial',async()=>assert.equal(false,true)))
 const f=d.failure(new Error('unused'))
 assert.deepEqual(f,{version:1,step:'anonymous-booking-denial',category:PUBLIC_STEPS['anonymous-booking-denial'],viewport:'768x900',theme:'dark',errorClass:'ASSERTION'})
})

test('nested theme diagnostics distinguish opposite action from explicit target confirmation',async()=>{
 const ui=themeControl(null,'light'),d=createPublicDiagnostic()
 d.target(360,740,'light')
 const actualWait=ui.wait
 ui.wait=async target=>{if(target==='light')throw Error('Expected browser UI state was not reached');await actualWait(target)}
 await assert.rejects(()=>d.step('theme',()=>setExplicitTheme('light',ui,d.step)))
 assert.deepEqual(ui.clicks,['dark','light'])
 assert.deepEqual(d.failure(new Error()),{version:1,step:'theme-target-confirm',category:'theme',viewport:'360x740',theme:'light',errorClass:'UI_TIMEOUT'})
 assert.equal(PUBLIC_STEPS['home-viewport-overflow'],'layout')
 assert.equal(PUBLIC_STEPS['locations-viewport-overflow'],'layout')
})


// Offline adapter regression only; no backend response substitution.
import {CASE_STEPS,createCaseDiagnostic,verifySignedInIdentity,fillBookingSelect} from './case-diagnostics.mjs'
function identityControl({mobile,expanded=false,correct=true,failClose=false}){
 const actions=[]
 return {actions,
  b:{value:async expr=>{
   if(expr.includes('matchMedia'))return mobile
   if(expr.includes('aria-expanded'))return expanded
   if(expr.includes('innerText'))return (!mobile||expanded)&&correct
   throw Error('unexpected adapter expression')
  }},
  clickSel:async selector=>{actions.push(selector);if(selector==='.mobile-toggle')expanded=true;else if(selector==='.sidebar-close'){if(failClose)throw Error('Chromium protocol command rejected');expanded=false}else throw Error('unexpected selector')},
  wait:async expr=>{
   if(expr.includes('aria-modal'))assert.equal(expanded,true)
   else if(expr.includes('visibility==="visible"'))assert.equal(!mobile||expanded,true)
   else if(expr.includes('visibility==="hidden"'))assert.equal(expanded,false)
   else throw Error('unexpected adapter wait')
  }
 }
}
test('mobile hidden identity requires actual drawer open, same rendered assertion, then close',async()=>{
 const u=identityControl({mobile:true})
 assert.equal(await u.b.value('innerText'),false)
 await verifySignedInIdentity(u,'synthetic@example.test')
 assert.deepEqual(u.actions,['.mobile-toggle','.sidebar-close'])
 assert.equal(await u.b.value('innerText'),false)
})
test('desktop identity preserves rendered assertion without drawer actions',async()=>{
 const u=identityControl({mobile:false});await verifySignedInIdentity(u,'synthetic@example.test')
 assert.deepEqual(u.actions,[])
})
test('mobile wrong identity fails with no acceptance bypass',async()=>{
 const d=createCaseDiagnostic('private-attachment'),u=identityControl({mobile:true,correct:false})
 await assert.rejects(()=>verifySignedInIdentity(u,'synthetic@example.test',d.step))
 assert.equal(d.failure(new Error()).step,'auth-visible-identity')
 assert.equal(d.failure(new Error()).errorClass,'ASSERTION')
})
test('drawer close failure remains a failed UI substep',async()=>{
 const d=createCaseDiagnostic('private-attachment'),u=identityControl({mobile:true,failClose:true})
 await assert.rejects(()=>verifySignedInIdentity(u,'synthetic@example.test',d.step))
 assert.equal(d.failure(new Error()).step,'auth-drawer-close')
})
test('all callable scenarios have closed diagnostic stages and reject foreign stages',()=>{
 assert.equal(Object.keys(CASE_STEPS).length,26)
 for(const id of Object.keys(CASE_STEPS)){
  const d=createCaseDiagnostic(id)
  assert.ok(Object.keys(CASE_STEPS[id]).length>20)
  assert.throws(()=>d.mark('https://private.test/raw'),/Unrecognized/)
 }
 const d=createCaseDiagnostic('private-attachment')
 assert.throws(()=>d.mark('appointment-confirm'),/Unrecognized/)
 assert.throws(()=>createCaseDiagnostic('unknown'),/Unrecognized/)
})
test('attachment first failure survives cleanup, subsequent error and private strings',async()=>{
 const d=createCaseDiagnostic('private-attachment')
 d.setViewport(360,740);d.mark('file-select')
 await assert.rejects(()=>d.step('file-select',async()=>{throw Error('Chromium protocol command rejected')}))
 d.mark('browser-cleanup');d.resetTarget()
 const result=d.failure(new Error('private patient id https://private.test/?token=secret'))
 assert.deepEqual(result,{version:1,step:'file-select',category:'file-input',viewport:'360x740',theme:'unset',errorClass:'CDP_REJECTED'})
 assert.equal(Object.keys(result).length,6)
 assert.ok(!JSON.stringify(result).includes('secret'))
})
test('successful nested helper restores semantic stage; first nested failure wins',async()=>{
 const d=createCaseDiagnostic('clinical')
 d.mark('clinical-write-context')
 await d.step('auth-route',async()=>42)
 assert.equal(d.failure(Error('unknown')).step,'clinical-write-context')
 const x=createCaseDiagnostic('inventory')
 await assert.rejects(()=>x.step('inventory-write-context',()=>x.step('branch-select',async()=>{throw TypeError('sensitive')})))
 assert.equal(x.failure(new Error()).step,'branch-select')
})
test('target dimensions and theme independently bounded and reset on fresh browser',()=>{
 const d=createCaseDiagnostic('operations')
 d.setViewport(1440,600);d.setTheme('dark');d.resetTarget()
 d.setTheme('light')
 assert.throws(()=>d.setViewport(999,1),/Unrecognized/)
 assert.throws(()=>d.setTheme('private'),/Unrecognized/)
 d.mark('operations-responsive')
 assert.deepEqual(d.failure(new Error()),{version:1,step:'operations-responsive',category:'layout',viewport:'unset',theme:'light',errorClass:'OTHER'})
})

test('booking patient and service localize readiness/setter/dispatch/verify independently',async()=>{
 for(const prefix of ['booking-patient','booking-service']){
  for(const phase of ['ready','native-setter','dispatch','verify']){
   const d=createCaseDiagnostic('owner-persistence')
   const seen=[]
   const step=(name,fn)=>d.step(name,async()=>{seen.push(name);if(name===prefix+'-'+phase)throw Error('Chromium command timed out');return fn()})
   await assert.rejects(()=>fillBookingSelect({wait:async()=>{},b:{value:async()=>true}},'fixtureSelect','fixture',prefix,step))
   assert.equal(d.failure(Error()).step,prefix+'-'+phase)
   assert.equal(d.failure(Error()).errorClass,'CDP_TIMEOUT')
   assert.equal(seen.at(-1),prefix+'-'+phase)
  }
 }
})
test('booking selection performs enabled-option checks, native setter, real events and exact readback without retries',async()=>{
 const calls=[],d=createCaseDiagnostic('owner-persistence')
 await fillBookingSelect({wait:async expr=>calls.push(expr),b:{value:async expr=>{calls.push(expr);return true}}},'fixtureSelect','fixture','booking-service',d.step)
 assert.equal(calls.length,4)
 for(const expr of calls)assert.match(expr,/HTMLSelectElement.*!e.disabled.*!o.disabled/)
 assert.match(calls[1],/getOwnPropertyDescriptor.*set.call/)
 assert.match(calls[2],/dispatchEvent\(new Event\("input".*dispatchEvent\(new Event\("change"/)
 assert.match(calls[3],/return e.value==="fixture"/)
})
test('booking selection fails closed on setter drift or readback failure',async()=>{
 for(const failure of [1,2,3]){
  let calls=0;const d=createCaseDiagnostic('owner-persistence')
  await assert.rejects(()=>fillBookingSelect({wait:async()=>{},b:{value:async()=>++calls!==failure}},'fixtureSelect','fixture','booking-patient',d.step))
  assert.equal(calls,failure)
  assert.equal(d.failure(Error()).step,'booking-patient-'+['native-setter','dispatch','verify'][failure-1])
 }
})
