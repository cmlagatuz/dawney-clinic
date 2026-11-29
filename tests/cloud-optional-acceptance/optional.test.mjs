// OFFLINE ONLY: actual pure validators, synthetic input objects, no provider calls,
// no connected runner import, no session injection, no fabricated receipt acceptance.
import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {createHash} from 'node:crypto'
import {stripTypeScriptTypes} from 'node:module'
import {resolveAfterAuth,authCallbackUrl} from '../../web/src/auth-return.mjs'
import {readBookingIntent,saveBookingIntent} from '../../web/src/booking-contract.mjs'
import {isVerifiedUser,isValidNewPassword} from '../../web/src/domain.mjs'
import {validateAuthLink,extractAuthLink,extractSignupOtp,matchingSignupMessages,BACKEND,SIGNUP_SUBJECT,RECOVERY_SUBJECT} from '../../web/tests/connected/runtime-guard.mjs'
import {validateChartPage,prepareSaveTicket,draftSnapshot,validateDraftAcknowledgement,classifyChartError} from '../../web/src/clinical/chart-model.mjs'

const pins={
  "web/src/auth-return.mjs": "624ae713adf49cc427a44b1eceff6ce9b35605ec",
  "web/src/booking-contract.mjs": "cfa848b29d9f8b52f8023cf8e53eb54334d9226f",
  "web/src/clinical/ChartIntegration.tsx": "3e96df3adf6a89b4ce8c5b976063b8ab5ce1d238",
  "web/src/clinical/chart-model.mjs": "7cafa1c4ca959f7bc04be82557eaac78600e242e",
  "web/src/domain.mjs": "8cebd48a879353ce40489de7503172564570758e",
  "web/src/hooks/AuthProvider.tsx": "ea5bf11bbfb99bb2d8bdb57b6902bf6f632d6a9f",
  "web/src/lib/clinical-chart.ts": "0ff68e2a02dc8f2adf03f0b1413746ee5dce0223",
  "web/src/ops/useBranchScope.ts": "4bdfbc5ac23b073127bf7a9cb87733d664f08b31",
  "web/src/pages/AuthPages.tsx": "9b6ef07ba8bcdffc2c362f894f58b8b6b0bbb84c",
  "web/src/pages/staff/ClinicalWorkspacePage.tsx": "d19321ef1155c6a2ff468470c1445606287c3727",
  "web/src/public-site/useBranchBooking.ts": "9c5ea9ebc333e08b849d870ad57b14d368ec8e17",
  "web/tests/connected/run.mjs": "6b7bdceb44667169dbd4ff2a4dfb33bbc3818ba2",
  "web/tests/connected/runtime-guard.mjs": "65be07355a36f86aadba0e4592ba0ef64cd456cd"
}
const source=path=>readFileSync(new URL('../../'+path,import.meta.url),'utf8')
const blob=s=>createHash('sha1').update('blob '+Buffer.byteLength(s)+'\0').update(s).digest('hex')
// Extract only the exact pinned pure TS validator and its primitive predicates.
// No loading Supabase, no rewriting validator semantics or production code.
const adapter=source('web/src/lib/clinical-chart.ts')
function between(s,start,end){
 const a=s.indexOf(start),b=s.indexOf(end,a+start.length)
 assert.ok(a>=0&&b>a,'pinned extraction anchors')
 return s.slice(a,b)
}
assert.equal(blob(adapter),pins['web/src/lib/clinical-chart.ts'])
const pure=between(adapter,'const uuid=','const numeric=')+between(adapter,'const receiptRevision=','export async function reconcileStaffClinicalDraft')
const {validateClinicalReceipt}=await import('data:text/javascript;base64,'+Buffer.from(stripTypeScriptTypes(pure)).toString('base64'))
const id=n=>'20000000-0000-4000-8000-'+String(n).padStart(12,'0')
const origin='http://127.0.0.1:4173',email='optional-fixture@example.test',other='other-fixture@example.test'
const link=(type='signup',redirect=origin+(type==='signup'?'/auth/callback':'/auth/recovery'))=>BACKEND+'/auth/v1/verify?'+new URLSearchParams({token:'OfflineFixtureToken123456',type,redirect_to:redirect})
const mail=(type='signup',recipient=email)=>({ID:'offline-fixture-1',Subject:type==='signup'?SIGNUP_SUBJECT:RECOVERY_SUBJECT,To:[{Address:recipient}],Text:type==='signup'?'Dawney synthetic confirmation code: 123456\nDawney synthetic confirmation link: '+link():'Dawney synthetic recovery link: '+link('recovery')})
test('all inspected source blobs equal exact combined candidate',()=>{
 for(const [path,sha] of Object.entries(pins))assert.equal(blob(source(path)),sha,path)
})
test('callback syntactic acceptance uses genuine existing parser, not verification',()=>{
 const m=mail()
 assert.equal(extractAuthLink(m,m.ID,email,origin,'signup'),link())
 assert.equal(extractSignupOtp(m,m.ID,email,origin),'123456')
 assert.throws(()=>extractSignupOtp(m,m.ID,email),/BLOCKED/)
})
test('callback rejects recipient mismatch, duplicate mail and mixed recipients',()=>{
 const m=mail()
 assert.throws(()=>extractAuthLink(m,m.ID,other,origin,'signup'),/BLOCKED/)
 assert.throws(()=>extractAuthLink({...m,To:[{Address:email},{Address:other}]},m.ID,email,origin,'signup'),/BLOCKED/)
 assert.throws(()=>matchingSignupMessages({total:2,messages:[m,{...m,ID:'offline-fixture-2'}]},email),/BLOCKED/)
 assert.throws(()=>matchingSignupMessages({total:2,messages:[m]},email),/BLOCKED/)
})
test('callback rejects external, duplicate, malformed and wrong-purpose link parameters',()=>{
 for(const bad of [link().replace(BACKEND,'https://external.example.test'),link()+'&token=DuplicateFixtureToken',link().replace('/verify?','/other?'),link()+'#unexpected',link('recovery'),link('signup','http://127.0.0.1:4174/auth/callback'),link().replace('OfflineFixtureToken123456','short')]){
  assert.throws(()=>validateAuthLink(bad,origin,'signup'),/BLOCKED/)
 }
})
test('known contract gap: app emits booking hint but current mail guard refuses it',()=>{
 const intended=authCallbackUrl(origin,true)
 assert.equal(intended,origin+'/auth/callback?next=%2Fbook')
 assert.throws(()=>validateAuthLink(link('signup',intended),origin,'signup'),/BLOCKED/)
 assert.equal(resolveAfterAuth('/book',null).needsReselect,true)
 for(const next of ['/app/staff','//external.example.test','https://external.example.test','/book?x=1'])assert.equal(resolveAfterAuth(next,null).dest,'/app/overview')
})
test('return intent is tab-local and expires; no appointment is implied',()=>{
 const m=new Map(),s={setItem:(k,v)=>m.set(k,v),getItem:k=>m.get(k)??null,removeItem:k=>m.delete(k)}
 saveBookingIntent(s,{serviceId:id(1)},1000)
 assert.equal(resolveAfterAuth('/book',readBookingIntent(s,1001)).needsReselect,false)
 assert.equal(resolveAfterAuth('/book',readBookingIntent(s,1000+31*60000)).needsReselect,true)
 assert.equal(resolveAfterAuth(null,null).dest,'/app/overview')
})
test('verified-user predicate does not establish intended callback identity',()=>{
 const a={id:id(1),email_confirmed_at:'2026-11-29T00:00:00Z',is_anonymous:false},b={...a,id:id(2)}
 assert.equal(isVerifiedUser(a),true);assert.equal(isVerifiedUser(b),true)
 assert.notEqual(a.id,b.id)
 for(const u of [null,{...a,email_confirmed_at:null},{...a,is_anonymous:true}])assert.equal(isVerifiedUser(u),false)
})
test('recovery purpose, exact recipient and single message enforced; freshness is server-only',()=>{
 const m=mail('recovery')
 assert.equal(extractAuthLink(m,m.ID,email,origin,'recovery'),link('recovery'))
 assert.throws(()=>extractAuthLink(m,m.ID,other,origin,'recovery'),/BLOCKED/)
 assert.throws(()=>extractAuthLink({...m,Text:'Dawney synthetic recovery link: '+link()},m.ID,email,origin,'recovery'),/BLOCKED/)
 assert.throws(()=>extractAuthLink({...m,Cc:[{Address:other}]},m.ID,email,origin,'recovery'),/BLOCKED/)
 // Parser cannot distinguish expiry or consumption from syntax: must use actual GoTrue.
 assert.equal(validateAuthLink(link('recovery'),origin,'recovery'),link('recovery'))
})
test('recovery password client policy accepts only bounded letter+digit input',()=>{
 for(const v of [null,'short1','lettersOnly','12345678','a1'.repeat(513)])assert.equal(isValidNewPassword(v),false)
 assert.equal(isValidNewPassword('OfflineFixture123'),true)
 assert.equal(isValidNewPassword('a1'.repeat(512)),true)
})
const scope={accountId:id(1),branchId:id(2),petId:id(3),ownerId:id(4),appointmentId:id(5)}
const content={complaint:'Offline synthetic draft',examination:'',assessment:'',plan:''}
const ticket=prepareSaveTicket(null,{...content,expectedRevision:0},()=>id(6))
const query={accountId:scope.accountId,branchId:scope.branchId,petId:scope.petId,appointmentId:scope.appointmentId,requestId:ticket.requestId,beforeRevision:null}
const stamp='2026-11-29T00:00:00Z'
const receipt={requestId:ticket.requestId,revision:1,auditEventId:'1',savedAt:stamp}
const raw={...query,kind:'committed',currentRevision:1,draftId:id(7),receipt}
const draft={id:id(7),branchId:scope.branchId,petId:scope.petId,appointmentId:scope.appointmentId,authorId:scope.accountId,editorId:scope.accountId,revision:1,status:'draft',...content,createdAt:stamp,updatedAt:stamp}
const chartQuery={accountId:scope.accountId,branchId:scope.branchId,petId:scope.petId,ownerId:scope.ownerId,section:'drafts',cursor:null,limit:50}
const page={kind:'ok',accountId:scope.accountId,branchId:scope.branchId,section:'drafts',patient:{id:scope.petId,ownerId:scope.ownerId,name:'Offline synthetic patient',species:'Dog',breed:null,sex:'unknown',birthDate:null,taxonomyReviewNeeded:false},items:[draft],hasMore:false,nextCursor:null}
// Test-side oracle only, not React or server execution. A receipt proves a
// historical commit; the independently read chart must be at least as new
// as the authoritative currentRevision observed by that receipt lookup.
function classifyCommittedReadback(receiptRaw,chartRaw,original=ticket){
 const observed=validateClinicalReceipt(receiptRaw,{...query,requestId:original.requestId})
 assert.equal(observed.kind,'committed')
 assert.equal(observed.receipt.revision,original.expectedRevision+1)
 const verified=validateChartPage(chartRaw,chartQuery)
 assert.equal(verified.kind,'ok')
 const rows=verified.items.filter(x=>x.appointmentId===scope.appointmentId)
 assert.equal(rows.length,1,'one matching draft in observed page')
 const row=rows[0]
 assert.equal(row.id,observed.draftId)
 assert.ok(row.revision>=observed.currentRevision,'current chart is older than receipt observation')
 if(row.revision>observed.receipt.revision)
  return {kind:'historical-newer-review',committedRevision:observed.receipt.revision,chartRevision:row.revision,automaticMutationRetry:false}
 assert.equal(row.revision,observed.receipt.revision)
 assert.equal(row.editorId,scope.accountId)
 assert.equal(Date.parse(row.updatedAt),Date.parse(observed.receipt.savedAt))
 assert.equal(draftSnapshot(row),original.snapshot)
 return {kind:'exact-current',committedRevision:observed.receipt.revision,chartRevision:row.revision,automaticMutationRetry:false}
}
// Preserve strict exact-current assertion: a historical receipt is NOT a
// truthy success substitute. Invalid/unknown evidence is unresolved.
function exactReadback(receiptRaw,chartRaw,original=ticket){
 assert.equal(classifyCommittedReadback(receiptRaw,chartRaw,original).kind,'exact-current')
 return true
}
function observeWithoutRetry(receiptRaw,chartRaw,original=ticket){
 try{return classifyCommittedReadback(receiptRaw,chartRaw,original)}
 catch{return {kind:'unresolved',automaticMutationRetry:false}}
}
test('clinical exact receipt and independent readback predicates match synthetic fixtures',()=>{
 assert.equal(exactReadback(raw,page),true)
 assert.deepEqual(classifyCommittedReadback(raw,page),{kind:'exact-current',committedRevision:1,chartRevision:1,automaticMutationRetry:false})
 assert.equal(validateDraftAcknowledgement({...draft,kind:'saved'},{...scope,expectedRevision:0},scope.accountId).revision,1)
})
test('clinical receipt rejects wrong scope, UUID, cursor, revision and audit metadata',()=>{
 for(const field of ['accountId','branchId','petId','appointmentId','requestId'])assert.throws(()=>validateClinicalReceipt({...raw,[field]:id(99)},query))
 for(const update of [{requestId:id(99)},{revision:0},{revision:2},{auditEventId:'0'},{savedAt:'invalid'}])assert.throws(()=>validateClinicalReceipt({...raw,receipt:{...receipt,...update}},query))
 assert.throws(()=>validateClinicalReceipt({...raw,beforeRevision:1},query))
})
test('clinical unknown/absent receipt cannot establish exact commit',()=>{
 const missing={...query,kind:'not_found',currentRevision:0,draftId:null,receipt:null}
 const busy={...query,kind:'unknown',reason:'visit_busy',currentRevision:null,draftId:null,receipt:null}
 assert.equal(validateClinicalReceipt(missing,query).kind,'not_found')
 assert.equal(validateClinicalReceipt(busy,query).kind,'unknown')
 for(const r of [missing,busy])assert.throws(()=>exactReadback(r,page))
})
test('clinical exact receipt alone fails on newer, missing, mismatched or malformed chart',()=>{
 for(const row of [{...draft,revision:2},{...draft,editorId:id(99)},{...draft,id:id(99)},{...draft,complaint:'Other synthetic text'},{...draft,updatedAt:'2026-11-29T00:01:00Z'}]){
  assert.throws(()=>exactReadback(raw,{...page,items:[row]}))
 }
 assert.throws(()=>exactReadback(raw,{...page,items:[]}))
})
test('receipt revision 1/currentRevision 2 rejects stale chart revision 1 even with matching attribution and content',()=>{
 const advanced={...raw,currentRevision:2}
 assert.equal(validateClinicalReceipt(advanced,query).currentRevision,2)
 assert.throws(()=>classifyCommittedReadback(advanced,page),/older than receipt observation/)
 assert.throws(()=>exactReadback(advanced,page))
 assert.deepEqual(observeWithoutRetry(advanced,page),{kind:'unresolved',automaticMutationRetry:false})
})
test('receipt revision 1/currentRevision 2 with chart revision 2 or later requires historical-commit review, never exact current success',()=>{
 const advanced={...raw,currentRevision:2}
 for(const revision of [2,3]){
  // Later authorized editors/content need not equal the original save.
  const newer={...draft,revision,editorId:id(99),complaint:'Newer synthetic content',updatedAt:'2026-11-29T00:01:00Z'}
  const chart={...page,items:[newer]}
  assert.deepEqual(classifyCommittedReadback(advanced,chart),{kind:'historical-newer-review',committedRevision:1,chartRevision:revision,automaticMutationRetry:false})
  assert.throws(()=>exactReadback(advanced,chart))
 }
 // The chart can advance after a receipt observation that was exact then.
 assert.equal(classifyCommittedReadback(raw,{...page,items:[{...draft,revision:2}]}).kind,'historical-newer-review')
})
test('historical review still requires exact ticket, actor, context, draft identity and committed revision',()=>{
 const advanced={...raw,currentRevision:2},chart={...page,items:[{...draft,revision:2}]}
 for(const field of ['accountId','branchId','petId','appointmentId','requestId','draftId'])
  assert.throws(()=>classifyCommittedReadback({...advanced,[field]:id(99)},chart))
 assert.throws(()=>classifyCommittedReadback({...advanced,receipt:{...receipt,requestId:id(99)}},chart))
 assert.throws(()=>classifyCommittedReadback({...advanced,receipt:{...receipt,revision:2}},chart))
 assert.throws(()=>classifyCommittedReadback(advanced,chart,{...ticket,expectedRevision:1}))
 assert.throws(()=>classifyCommittedReadback(advanced,chart,{...ticket,requestId:id(99)}))
 for(const field of ['accountId','branchId'])assert.throws(()=>classifyCommittedReadback(advanced,{...chart,[field]:id(99)}))
 for(const field of ['id','ownerId'])assert.throws(()=>classifyCommittedReadback(advanced,{...chart,patient:{...chart.patient,[field]:id(99)}}))
 assert.throws(()=>classifyCommittedReadback(advanced,{...chart,items:[{...chart.items[0],appointmentId:id(99)}]}))
 assert.throws(()=>classifyCommittedReadback(raw,{...page,items:[{...draft,editorId:id(99)}]}))
})
test('unknown, absent, inconsistent or denied receipt/readback remains unresolved with no automatic mutation retry',()=>{
 const missing={...query,kind:'not_found',currentRevision:0,draftId:null,receipt:null}
 const busy={...query,kind:'unknown',reason:'visit_busy',currentRevision:null,draftId:null,receipt:null}
 for(const invalid of [null,missing,busy,{...busy,reason:'receipt_unverified'},{...busy,currentRevision:1},{...raw,currentRevision:0},{...raw,currentRevision:1.5},{...raw,receipt:{...receipt,revision:2}},{...raw,accountId:id(99)}]){
  assert.deepEqual(observeWithoutRetry(invalid,page),{kind:'unresolved',automaticMutationRetry:false})
 }
 for(const invalid of [{kind:'denied'},{kind:'unavailable'},null,{...page,items:[]},{...page,items:[{...draft,revision:0}]}]){
  assert.deepEqual(observeWithoutRetry(raw,invalid),{kind:'unresolved',automaticMutationRetry:false})
 }
})
test('clinical discovery is historical, never exact unidentified submission',()=>{
 const discover={...query,requestId:null}
 assert.equal(validateClinicalReceipt({...raw,requestId:null},discover).kind,'committed')
 assert.throws(()=>validateClinicalReceipt({...raw,requestId:null},query))
 assert.throws(()=>validateClinicalReceipt({...raw,requestId:null,beforeRevision:1},{...discover,beforeRevision:1}))
})
test('clinical ticket identity tied to exact content/revision; persistent UI must not replay',()=>{
 assert.equal(prepareSaveTicket(ticket,{...content,expectedRevision:0},()=>id(99)),ticket)
 assert.equal(prepareSaveTicket(ticket,{...content,expectedRevision:1},()=>id(99)).requestId,id(99))
 assert.equal(prepareSaveTicket(ticket,{...content,plan:'Changed',expectedRevision:0},()=>id(99)).requestId,id(99))
 assert.equal(classifyChartError(Object.assign(Error(),{code:'42501'})),'denied')
 assert.equal(classifyChartError(new TypeError('Failed to fetch')),'network')
})
test('late response payload valid in original scope but rejected under changed account/branch/patient/owner',()=>{
 assert.equal(validateChartPage(page,chartQuery).kind,'ok')
 for(const field of ['accountId','branchId','petId','ownerId'])assert.throws(()=>validateChartPage(page,{...chartQuery,[field]:id(99)}))
 assert.deepEqual(validateChartPage({kind:'denied'},chartQuery),{kind:'denied'})
})
// Deliberately test each predicate alone. This models scheduling only, not
// the actual React lifecycle, transport cancellation, DOM or confidentiality.
function deferredOracle(){
 let release,reject,version=1
 const controller=new AbortController(),captured=version
 const state={view:{kind:'current-context'},denials:0}
 const held=new Promise((r,j)=>{release=r;reject=j})
 const stale=()=>controller.signal.aborted||captured!==version
 const apply=parsed=>{
  state.view=parsed
  if(parsed.kind==='denied')state.denials++
  return 'applied'
 }
 const task=held.then(payload=>{
  if(stale())return 'discarded'
  return apply(validateChartPage(payload,chartQuery))
 },error=>{
  if(stale())return 'discarded'
  return apply({kind:classifyChartError(error)})
 }).catch(()=>{
  if(stale())return 'discarded'
  return apply({kind:'error'})
 })
 return {state,task,release,reject,abort:()=>controller.abort(),advance:()=>version++,controls:()=>({aborted:controller.signal.aborted,version,captured})}
}
async function staleControl(control,settlement){
 const o=deferredOracle()
 o[control]()
 assert.deepEqual(o.controls(),{aborted:control==='abort',version:control==='advance'?2:1,captured:1})
 const current=o.state.view
 if(settlement==='success')o.release(page)
 else if(settlement==='denial')o.release({kind:'denied'})
 else if(settlement==='malformed')o.release({...page,accountId:id(99)})
 else o.reject(Object.assign(Error('Synthetic denied read'),{code:'42501'}))
 assert.equal(await o.task,'discarded')
 assert.equal(o.state.view,current)
 assert.equal(o.state.denials,0)
}
test('offline abort-only suppresses stale successful response with unchanged generation',async()=>staleControl('abort','success'))
test('offline generation-only suppresses stale successful response without abort',async()=>staleControl('advance','success'))
test('offline abort-only suppresses stale rejected error, denial and malformed response',async()=>{
 for(const outcome of ['error','denial','malformed'])await staleControl('abort',outcome)
})
test('offline generation-only suppresses stale rejected error, denial and malformed response',async()=>{
 for(const outcome of ['error','denial','malformed'])await staleControl('advance',outcome)
})
test('offline live controls without abort or generation change apply success and error/denial',async()=>{
 for(const outcome of ['success','error','denial','malformed']){
  const o=deferredOracle()
  assert.deepEqual(o.controls(),{aborted:false,version:1,captured:1})
  if(outcome==='success')o.release(page)
  else if(outcome==='denial')o.release({kind:'denied'})
  else if(outcome==='malformed')o.release({...page,accountId:id(99)})
  else o.reject(Object.assign(Error('Synthetic denied read'),{code:'42501'}))
  assert.equal(await o.task,'applied')
  assert.equal(o.state.view.kind,outcome==='success'?'ok':outcome==='malformed'?'error':'denied')
  assert.equal(o.state.denials,['error','denial'].includes(outcome)?1:0)
 }
})
