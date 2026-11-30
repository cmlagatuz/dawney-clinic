// Connected acceptance oracles only. Read DOM; never modify Auth, data or feature flags.
import assert from 'node:assert/strict'
const q=JSON.stringify
export const FINANCE_LABELS=Object.freeze(['Create estimate','Create invoice','Finalize invoice','Record payment','Issue refund','Void invoice','Export records','Send receipt'])
const STAT_LABELS=Object.freeze(['Registered patients','Upcoming visits','Awaiting clinic confirmation'])
// Serialized into Chromium; no Node closures or application state access.
function inspect(kind,x,financeLabels,statLabels){
 const all=(root,selector)=>Array.from(root.querySelectorAll(selector))
 const visible=e=>{
  if(!e||!e.getClientRects().length||e.getBoundingClientRect().width<=0||e.getBoundingClientRect().height<=0)return false
  for(let node=e;node;node=node.parentElement){
   const style=getComputedStyle(node)
   if(node.hidden||node.getAttribute('aria-hidden')==='true'||style.display==='none'||style.visibility!=='visible'||Number(style.opacity)===0)return false
  }
  return true
 }
 const exact=(root,selector)=>{
  const rows=all(root,selector)
  return rows.length===1&&visible(rows[0])?rows[0]:null
 }
 const text=e=>e?.textContent.trim()
 const main=document.querySelector('#main-content')
 const path={finance:'/app/billing',overview:'/app/overview',clinical:'/app/clinical',pet:'/app/pets','pet-document':'/app/pets'}[kind]
 if(!path||location.pathname!==path)return 'invalid'
 if(!main)return 'pending'
 const alerts=all(main,'[role="alert"]')
 const loading=!!main.querySelector('.skeleton')
 if(kind==='finance'){
  // This route owns one main landmark. Do not accept a second main-content
  // root, and do not include unrelated sidebar/topbar navigation.
  if(main.tagName!=='MAIN'||all(document,'#main-content').length!==1)return 'invalid'
  const workspace=exact(main,'.billing-workspace'),title=exact(main,'#billing-title')
  const select=exact(main,'#billing-branch')
  const bar=exact(main,'.billing-branch .billing-muted')
  const body=exact(main,'.billing-branch-body')
  const panel=body&&exact(body,'.billing-failure[role="alert"]')
  const expectedPanel=panel&&text(exact(panel,'h2'))==='Billing read service not integrated'&&
   text(exact(panel,'p'))==='An approved, branch-scoped billing read API has not been integrated. No invoice, payment amount or receipt can be displayed.'
  if(alerts.some(a=>a!==panel)||panel&&!expectedPanel)return 'invalid'
  if(loading)return 'pending'
  if(!workspace||text(title)!=='Billing & invoices'||!select||select.disabled||select.value!==x.branchId||
   select.selectedOptions.length!==1||select.selectedOptions[0].disabled||text(select.selectedOptions[0])!==x.branchLabel||
   text(bar)!=='Administrator · '+x.branchLabel||!body||body.getAttribute('aria-label')!==x.branchLabel+' financial records'||
   text(exact(body,'.billing-toolbar h2'))!==x.branchLabel+' · billing'||!expectedPanel||alerts.length!==1)return 'invalid'
  if(!workspace.contains(body)||!workspace.contains(select))return 'invalid'
  const group=exact(workspace,'.billing-actions[aria-label="Unavailable finance workflows"]')
  if(!group)return 'invalid'
  const buttons=all(group,'button')
  const mutations=all(main,'button').filter(b=>financeLabels.some(label=>text(b)===label||text(b)?.startsWith(label+' ')))
  if(buttons.length!==financeLabels.length||mutations.length!==financeLabels.length)return 'invalid'
  // Identity and scope, not label prefixes, define the complete enabled
  // control allowlist across the entire verified main-content region.
  // Inventory hidden and aria-disabled-only elements too: neither is a
  // native disabled state. The main landmark itself is a focus target.
  const refresh=exact(body,'.billing-toolbar > button')
  const retry=exact(panel,'.billing-actions > button')
  const back=exact(panel,'.billing-actions > a[href="/app/overview"]')
  const ops=exact(workspace,'.billing-boundary > a[href="/app/ops"]')
  const allowed=[select,refresh,retry,back,ops]
  if(allowed.some(e=>!e||!visible(e)||e.matches(':disabled,[aria-disabled="true"]'))||
    text(refresh)!=='Refresh branch billing'||text(retry)!=='Retry authorized read'||
    text(back)!=='Back to overview'||text(ops)!=='Return to authorized appointment operations')return 'invalid'
  const enabled=all(main,'button,a[href],input,select,textarea,summary,[role="button"],[role="link"],[role="menuitem"],[role="checkbox"],[role="switch"],[contenteditable]:not([contenteditable="false"]),[tabindex]').filter(e=>!e.matches(':disabled'))
  if(enabled.length!==allowed.length||enabled.some(e=>!allowed.includes(e)))return 'invalid'
  return financeLabels.every(label=>{
   const matches=buttons.filter(b=>text(b)===label+' · unavailable')
   return matches.length===1&&mutations.includes(matches[0])&&visible(matches[0])&&matches[0].matches(':disabled')
  })?'ready':'invalid'
 }
 // Terminal alerts must never pass even with stale visible content.
 if(alerts.length)return 'invalid'
 if(loading)return 'pending'
 if(kind==='overview'){
  const root=exact(main,'section[aria-labelledby="overview-heading"]')
  if(!root||!exact(root,'#overview-heading'))return 'invalid'
  const stats=all(root,'.stat-grid .stat'),values=all(root,'.stat-value'),labels=all(root,'.stat-label')
  if(stats.length!==3||values.length!==3||labels.length!==3)return 'invalid'
  return statLabels.every(label=>{
   const matches=stats.filter(e=>text(exact(e,'.stat-label'))===label)
   return matches.length===1&&visible(matches[0])&&/^\d+$/.test(text(exact(matches[0],'.stat-value'))??'')
  })?'ready':'invalid'
 }
 if(kind==='clinical'){
  const branch=exact(main,'#clinical-branch'),day=exact(main,'#clinical-day')
  const selected=exact(main,'.clinical-patient[aria-pressed="true"]')
  const chart=exact(main,'.clinical-chart'),gateway=chart&&exact(chart,'.clinical-chart-gateway')
  if(gateway&&all(gateway,'[role="status"]').some(e=>text(e)==='Verifying patient identity and chart access…'))return 'pending'
  const editor=gateway&&exact(gateway,'.clinical-encounter-editor')
  const tab=chart&&exact(chart,'#clinical-tab-encounter[aria-selected="true"]')
  const form=editor&&exact(editor,'form[aria-label="Persisted encounter draft form"]')
  const complaint=form&&form.querySelector('textarea')
  const acknowledgement=editor&&exact(editor,'p.clinical-inline-warning[role="status"]')
  if(!branch||branch.value!==x.branchId||text(branch.selectedOptions[0])!==x.branchLabel||
   !day||day.value!==x.day||text(selected?.querySelector('strong'))!=='Patient '+x.petRef+' · Visit '+x.visitRef||
   !chart||text(exact(chart,'.clinical-chart-head h2'))!=='Patient record '+x.petRef||
   !tab||!gateway||!editor||!form||!visible(complaint)||complaint.value!==x.draft||
   !/^Authoritative draft revision [1-9]\d* acknowledged by the reader\.$/.test(text(acknowledgement)??'')||
   !exact(editor,'.clinical-attribution'))return 'invalid'
  return 'ready'
 }
 const root=exact(main,'section[aria-labelledby="pet-heading"]')
 const cards=root?all(root,'.patient-card').filter(e=>text(e.querySelector('h2'))===x.pet):[]
 if(!root||!exact(root,'#pet-heading')||cards.length!==1||!visible(cards[0])||!exact(cards[0],'button'))return 'invalid'
 if(kind==='pet')return 'ready'
 const form=exact(root,'#patient-form-top')
 if(!form)return 'invalid'
 if(all(form,'[role="status"]').some(e=>text(e)?.includes('Checking this patient’s saved documents…')))return 'pending'
 const name=form.querySelector('input[maxlength="150"]')
 const fields=all(form,'fieldset.attachment').filter(e=>text(e.querySelector('legend'))?.startsWith('Health card'))
 if(text(exact(form,'h2'))!=='Edit patient'||!visible(name)||name.value!==x.pet||fields.length!==1||!visible(fields[0])||
  text(exact(fields[0],'.attachment-name strong'))!==x.document||
  !all(fields[0],'button').some(b=>text(b)==='Download'&&visible(b)&&!b.matches(':disabled')))return 'invalid'
 return 'ready'
}
const state=(kind,expected)=>'('+inspect.toString()+')('+q(kind)+','+q(expected)+','+q(FINANCE_LABELS)+','+q(STAT_LABELS)+')'
export async function waitForDownstreamReady(u,kind,expected={},timeout=20000){
 const expression=state(kind,expected)
 // Pending is bounded by the original 20s UI wait (30s for attachment readback).
 // Terminal errors and settled incomplete content fail without a retry.
 await u.wait('('+expression+')!=="pending"',timeout)
 assert.equal(await u.b.value(expression),'ready','downstream '+kind+' must be authorized and settled')
}
export async function assertFinanceUnavailable(u,expected){
 await waitForDownstreamReady(u,'finance',expected)
}
function measure(theme,width,height,pairs){
 const rgb=c=>{
  const a=c.match(/[\d.]+/g)?.map(Number)
  if(!a||a.length<3||a.length===4&&a[3]!==1)return null
  return a.slice(0,3).map(n=>n/255).map(n=>n<=.04045?n/12.92:((n+.055)/1.055)**2.4)
 }
 const l=x=>.2126*x[0]+.7152*x[1]+.0722*x[2]
 const ratios=pairs.flatMap(([selector,background])=>{
  const elements=Array.from(document.querySelectorAll(selector))
  if(!elements.length)return [null]
  return elements.map(e=>{
   const b=e.closest(background)
   if(!b||!e.getClientRects().length||getComputedStyle(e).visibility!=='visible')return null
   const f=rgb(getComputedStyle(e).color),v=rgb(getComputedStyle(b).backgroundColor)
   return f&&v?(Math.max(l(f),l(v))+.05)/(Math.min(l(f),l(v))+.05):null
  })
 })
 return {context:document.documentElement.getAttribute('data-theme')===theme&&innerWidth===width&&innerHeight===height,
  overflow:document.documentElement.scrollWidth<=innerWidth,ratios}
}
export async function assertSettledPresentation(u,{theme,width,height,pairs},kind,expected={}){
 if(kind)await waitForDownstreamReady(u,kind,expected)
 const sample='('+measure.toString()+')('+q(theme)+','+q(width)+','+q(height)+','+q(pairs)+')'
 // Read after two animation frames, not the pre-theme viewport probe.
 const result=await u.b.value('new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve({layout:'+sample+',ready:'+(kind?state(kind,expected):'"ready"')+'}))))')
 assert.equal(result.ready,'ready','downstream content changed before measurement')
 assert.equal(result.layout.context,true,'exact settled viewport and theme required')
 assert.equal(result.layout.overflow,true,'settled horizontal overflow')
 assert.ok(result.layout.ratios.length>0&&result.layout.ratios.every(n=>Number.isFinite(n)&&n>=4.5),'representative text contrast must be >=4.5')
}
