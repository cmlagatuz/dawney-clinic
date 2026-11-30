// CLOUD: disposable synthetic DOM oracle regressions in actual Chromium.
// Not a connected application/backend acceptance result.
import test from 'node:test'
import assert from 'node:assert/strict'
import {createServer} from 'node:http'
import {withChromium} from '../../scripts/browser/cdp.mjs'
import {FINANCE_LABELS,assertFinanceUnavailable,waitForDownstreamReady,assertSettledPresentation} from './connected/downstream-readiness.mjs'
const q=JSON.stringify
const branch={branchId:'synthetic-branch',branchLabel:'Synthetic Clinic'}
const pet={pet:'Synthetic patient',document:'synthetic-health.pdf'}
const clinical={...branch,day:'2026-11-30',petRef:'123ABC',visitRef:'456DEF',draft:'Synthetic saved draft'}
const html='<!doctype html><html data-theme="light"><meta charset="utf-8"><style>body{margin:0;background:white;color:#111}.stat,.patient-card,.clinical-chart,.form-card{background:white;color:#111}[data-theme=dark] body,[data-theme=dark] .stat,[data-theme=dark] .patient-card,[data-theme=dark] .clinical-chart,[data-theme=dark] .form-card{background:#111;color:#eee}</style><main id="main-content" tabindex="-1"></main></html>'
async function fixture(fn){
 const server=createServer((_req,res)=>{res.setHeader('content-type','text/html');res.end(html)})
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve))
 try{await withChromium(async b=>{
  await b.send('Network.enable');await b.send('Network.setBlockedURLs',{urls:['https://*','wss://*']})
  const u={b,wait:(expr,ms=20000)=>b.until(expr,ms)}
  const open=async(path,markup)=>{await b.goto('http://127.0.0.1:'+server.address().port+path);await put(markup)}
  const put=markup=>b.value('document.querySelector("#main-content").innerHTML='+q(markup)+';true')
  const later=markup=>b.value('setTimeout(()=>{document.querySelector("#main-content").innerHTML='+q(markup)+'},350);true')
  const viewport=(width,height)=>b.send('Emulation.setDeviceMetricsOverride',{width,height,deviceScaleFactor:1,mobile:false})
  const theme=name=>b.value('document.documentElement.dataset.theme='+q(name)+';true')
  await fn({u,open,put,later,viewport,theme})
 })}finally{await new Promise(resolve=>server.close(resolve))}
}
const buttons=FINANCE_LABELS.map(label=>'<button disabled>'+label+' · unavailable</button>').join('')
const finance='<section class="billing-workspace"><h1 id="billing-title">Billing &amp; invoices</h1><div class="billing-branch"><select id="billing-branch"><option value="synthetic-branch">Synthetic Clinic</option></select><span class="billing-muted">Administrator · Synthetic Clinic</span></div><section class="billing-branch-body" aria-label="Synthetic Clinic financial records"><div class="billing-toolbar"><h2>Synthetic Clinic · billing</h2><button>Refresh branch billing</button></div><section class="billing-failure" role="alert"><h2>Billing read service not integrated</h2><p>An approved, branch-scoped billing read API has not been integrated. No invoice, payment amount or receipt can be displayed.</p><div class="billing-actions"><button>Retry authorized read</button><a href="/app/overview">Back to overview</a></div></section></section><div class="billing-actions" aria-label="Unavailable finance workflows">'+buttons+'</div><p class="billing-boundary"><a href="/app/ops">Return to authorized appointment operations</a></p></section>'
const oldFinance='!!document.querySelector(".billing-actions[aria-label] button")&&Array.from(document.querySelectorAll(".billing-actions[aria-label] button")).every(e=>e.disabled)'
test('CLOUD downstream finance oracle rejects missing hidden duplicate enabled controls and unauthorized branch',{timeout:90000},async()=>fixture(async({u,open,put,viewport,theme})=>{
 await open('/app/billing',finance)
 await assertFinanceUnavailable(u,branch)
 for(const mutation of [
  'document.querySelector(".billing-actions[aria-label]").innerHTML="<button disabled>Create estimate · unavailable</button>"',
  'document.querySelector(".billing-actions[aria-label]").style.visibility="hidden"',
  'document.querySelector(".billing-actions[aria-label]").style.opacity="0"',
  'document.querySelector(".billing-actions[aria-label]").append(document.querySelector(".billing-actions[aria-label] button").cloneNode(true))',
  'document.querySelector(".billing-actions[aria-label] button").disabled=false',
  'document.querySelector("#billing-branch option").value="other-branch"',
  'document.querySelector(".billing-muted").textContent="Receptionist · Synthetic Clinic"',
  'document.querySelector(".billing-failure h2").textContent="Financial access denied"',
  'document.querySelector(".billing-branch-body").remove();document.querySelector(".billing-branch").remove()',
  'document.querySelector(".billing-workspace").append(Object.assign(document.createElement("button"),{textContent:"Send receipt"}))',
  'document.querySelector(".billing-workspace").append(Object.assign(document.createElement("button"),{textContent:"Charge card"}))',
  'document.querySelector(".billing-branch-body").append(Object.assign(document.createElement("button"),{textContent:"Collect payment"}))',
  'document.querySelector(".billing-workspace").append(Object.assign(document.createElement("a"),{textContent:"Charge card",href:"/app/billing/charge"}))',
  'document.querySelector(".billing-workspace").append(document.querySelector(".billing-toolbar button").cloneNode(true))',
  'document.querySelector(".billing-toolbar button").remove()'
 ]){
  await put(finance)
  await u.b.value(mutation+';true')
  if(!mutation.includes('disabled=false'))assert.equal(await u.b.value(oldFinance),true,'historical oracle accepted incomplete/unauthorized fixture')
  await assert.rejects(()=>assertFinanceUnavailable(u,branch),/must be authorized and settled/)
 }
 // SOL-FINANCE-SCOPE-02: preserve all five exact legitimate controls,
 // including native branch selection and both scoped navigation links.
 // AppLayout places its enabled navigation/header outside main.
 await put(finance)
 await u.b.value('document.body.insertAdjacentHTML("afterbegin",\'<aside id="synthetic-shell"><nav><a href="/app/overview">Overview</a></nav><button>Sign out</button></aside><header id="synthetic-topbar"><button>Open navigation</button></header>\');true')
 for(const [width,height] of [[360,740],[768,900],[1440,900]])for(const name of ['light','dark']){
  await viewport(width,height);await theme(name)
  await assertFinanceUnavailable(u,branch)
 }
 // Unknown enabled controls outside workspace used to escape the PR170
 // workspace-only inventory. Prove the old count remains exactly five,
 // the extra control is in main, and the corrected oracle rejects each.
 const siblings=[
  ['beforebegin','<button>Charge card</button>'],
  ['afterend','<section><button>Collect payment</button></section>'],
  ['afterend','<a href="/app/billing/charge">Charge card</a>'],
  ['afterend','<button hidden>Collect payment</button>'],
  ['afterend','<a style="display:none" href="/app/billing/charge">Charge card</a>'],
  ['afterend','<button aria-disabled="true">Collect payment</button>'],
  ['afterend','<button>Refresh branch billing</button>'],
  ['afterend','<a href="/app/overview">Back to overview</a>']
 ]
 const inventory='button,a[href],input,select,textarea,summary,[role="button"],[role="link"],[role="menuitem"],[role="checkbox"],[role="switch"],[contenteditable]:not([contenteditable="false"]),[tabindex]'
 const count=root=>'Array.from(document.querySelector('+q(root)+').querySelectorAll('+q(inventory)+')).filter(e=>!e.matches(":disabled")).length'
 for(const [position,markup] of siblings){
  await put(finance)
  await u.b.value('document.querySelector(".billing-workspace").insertAdjacentHTML('+q(position)+','+q(markup)+');true')
  assert.equal(await u.b.value(count('.billing-workspace')),5,'PR170 workspace inventory missed the sibling')
  assert.equal(await u.b.value(count('#main-content')),6,'exact main inventory includes the sibling')
  await assert.rejects(()=>assertFinanceUnavailable(u,branch),/must be authorized and settled/)
 }
 // Real native disable is distinct from hidden or aria-disabled-only.
 await put(finance+'<button disabled>Collect payment</button>')
 await assertFinanceUnavailable(u,branch)
 await put(finance)
 await u.b.value('document.body.insertAdjacentHTML("beforeend",\'<main id="main-content"></main>\');true')
 await assert.rejects(()=>assertFinanceUnavailable(u,branch),/must be authorized and settled/)
 await u.b.value('Array.from(document.querySelectorAll("#main-content")).at(-1).remove();true')
 await assertFinanceUnavailable(u,branch)
 console.log('CLOUD_FINANCE_SCOPE_02: 8 sibling negatives, duplicate-main negative, 6 viewport/theme positives, native-disabled and restored positives')
}))
const skeleton='<div role="status"><span class="skeleton">Loading</span></div>'
const overviewBody='<div class="stat-grid">'+['Registered patients','Upcoming visits','Awaiting clinic confirmation'].map((label,i)=>'<div class="stat"><span class="stat-value">'+(i===0?1:0)+'</span><span class="stat-label">'+label+'</span></div>').join('')+'</div>'
const overview=body=>'<section aria-labelledby="overview-heading"><h1 id="overview-heading">Welcome</h1>'+body+'</section>'
const overviewPairs=[['.stat-value','.stat']]
test('CLOUD downstream overview oracle waits for three delayed statistics and rejects terminal or incomplete states',{timeout:90000},async()=>fixture(async({u,open,put,later,viewport,theme})=>{
 await open('/app/overview',overview(skeleton))
 // Prior contrast query would return null before the legitimate read settles.
 assert.equal(await u.b.value('document.querySelector(".stat-value")===null'),true)
 await later(overview(overviewBody))
 await waitForDownstreamReady(u,'overview')
 for(const [width,height] of [[360,740],[768,900],[1440,600]])for(const name of ['light','dark']){
  await viewport(width,height);await theme(name)
  await assertSettledPresentation(u,{theme:name,width,height,pairs:overviewPairs},'overview')
 }
 for(const markup of [
  overview('<p role="alert">Could not verify your overview.</p>'),
  overview(overviewBody+'<p role="alert">Access denied</p>'),
  overview(overviewBody.replace('Awaiting clinic confirmation','Unexpected statistic')),
  overview(overviewBody.replace('class="stat-value"','class="stat-value" hidden')),
  overview(overviewBody.replace('<span class="stat-value">1</span>',''))
 ]){
  await put(overview(skeleton));await later(markup)
  await assert.rejects(()=>waitForDownstreamReady(u,'overview'),/must be authorized and settled/)
 }
 await put(overview(overviewBody));await viewport(360,740);await theme('light')
 await assertSettledPresentation(u,{theme:'light',width:360,height:740,pairs:overviewPairs},'overview')
 await theme('dark')
 await u.b.value('document.querySelector(".stat").style.width="900px";true')
 await assert.rejects(()=>assertSettledPresentation(u,{theme:'dark',width:360,height:740,pairs:overviewPairs},'overview'),/horizontal overflow/)
 await put(overview(overviewBody))
 await u.b.value('document.querySelector(".stat-value").style.color="#222";true')
 await assert.rejects(()=>assertSettledPresentation(u,{theme:'dark',width:360,height:740,pairs:overviewPairs},'overview'),/contrast must be/)
}))
const clinicalMarkup='<select id="clinical-branch"><option value="synthetic-branch">Synthetic Clinic</option></select><input id="clinical-day" type="date" value="2026-11-30"><button class="clinical-patient" aria-pressed="true"><strong>Patient 123ABC · Visit 456DEF</strong></button><section class="clinical-chart"><header class="clinical-chart-head"><h2>Patient record 123ABC</h2></header><button id="clinical-tab-encounter" aria-selected="true">Encounter</button><section class="clinical-chart-gateway"><section class="clinical-encounter-editor"><p class="clinical-inline-warning" role="status">Authoritative draft revision 2 acknowledged by the reader.</p><dl class="clinical-attribution"><dt>Revision</dt><dd>2</dd></dl><form aria-label="Persisted encounter draft form"><textarea>Synthetic saved draft</textarea></form></section></section></section>'
const petRoot=body=>'<section aria-labelledby="pet-heading"><h1 id="pet-heading">My patients</h1><article class="patient-card"><h2>Synthetic patient</h2><button>Edit details</button></article>'+body+'</section>'
const petForm='<div id="patient-form-top" class="form-card"><h2>Edit patient</h2><input maxlength="150" value="Synthetic patient"><fieldset class="attachment"><legend>Health card Optional</legend><p class="attachment-name"><strong>synthetic-health.pdf</strong></p><button>Download</button></fieldset></div>'
test('CLOUD downstream clinical and pet readiness rejects wrong context stale drafts denied reads and missing documents',{timeout:90000},async()=>fixture(async({u,open,put,later,viewport,theme})=>{
 await open('/app/clinical',skeleton);await later(clinicalMarkup)
 await waitForDownstreamReady(u,'clinical',clinical)
 for(const [width,height] of [[360,740],[768,900],[1440,900]])for(const name of ['light','dark']){
  await viewport(width,height);await theme(name)
  await assertSettledPresentation(u,{theme:name,width,height,pairs:[['.clinical-chart-head h2','.clinical-chart']]},'clinical',clinical)
 }
 for(const markup of [
  clinicalMarkup.replace('Visit 456DEF','Visit 999999'),
  clinicalMarkup.replace('value="synthetic-branch"','value="other-branch"'),
  clinicalMarkup.replace('Synthetic saved draft','Other draft'),
  clinicalMarkup.replace('Authoritative draft revision 2 acknowledged by the reader.','Current chart is not verified.'),
  clinicalMarkup+'<p role="alert">Chart access denied</p>'
 ]){
  await put(markup);await assert.rejects(()=>waitForDownstreamReady(u,'clinical',clinical),/must be authorized and settled/)
 }
 await open('/app/pets',petRoot(''))
 await waitForDownstreamReady(u,'pet',pet)
 await put(petRoot('<div id="patient-form-top"><p role="status">Checking this patient’s saved documents…</p></div>'))
 await later(petRoot(petForm))
 await waitForDownstreamReady(u,'pet-document',pet,30000)
 await viewport(360,740)
 for(const name of ['light','dark']){
  await theme(name)
  await assertSettledPresentation(u,{theme:name,width:360,height:740,pairs:[['.patient-card h2','.patient-card'],['#patient-form-top h2','.form-card']]},'pet-document',pet)
 }
 for(const markup of [petRoot(petForm.replace('synthetic-health.pdf','other.pdf')),petRoot(petForm.replace('value="Synthetic patient"','value="Other patient"')),petRoot(petForm+'<p role="alert">Document read failed</p>'),petRoot('')]){
  await put(markup);await assert.rejects(()=>waitForDownstreamReady(u,'pet-document',pet,30000),/must be authorized and settled/)
 }
 await put(petRoot('').replace('Synthetic patient','Other patient'))
 await assert.rejects(()=>waitForDownstreamReady(u,'pet',pet),/must be authorized and settled/)
}))
