// Shared fixed diagnostic vocabulary. Only case-specific enum values are reported.
import assert from 'node:assert/strict'
import {PUBLIC_STEPS,createPublicDiagnostic,createDiagnostic} from './public-diagnostics.mjs'
export const COMMON_STEPS=Object.freeze({
 "case-start": "startup",
 "case-body": "startup",
 "browser-startup": "startup",
 "network-enable": "startup",
 "browser-cleanup": "cleanup",
 "viewport-apply": "layout",
 "viewport-dimensions": "layout",
 "viewport-overflow": "layout",
 "theme-read": "theme",
 "theme-opposite-available": "theme",
 "theme-opposite-click": "theme",
 "theme-opposite-confirm": "theme",
 "theme-target-click": "theme",
 "theme-target-confirm": "theme",
 "screenshot-name": "screenshot",
 "screenshot-origin": "screenshot",
 "screenshot-password": "screenshot",
 "screenshot-capture": "screenshot",
 "screenshot-write": "screenshot",
 "auth-route": "auth",
 "auth-credentials": "auth",
 "auth-submit": "auth",
 "auth-overview": "auth",
 "auth-token-request": "auth",
 "auth-drawer-state": "auth",
 "auth-drawer-open": "auth",
 "auth-visible-identity": "auth",
 "auth-drawer-close": "auth",
 "signup-mail-baseline": "auth",
 "signup-route": "auth",
 "signup-fields": "auth",
 "signup-submit": "auth",
 "signup-request": "auth",
 "signup-otp-delivery": "auth",
 "signup-otp-verify": "auth",
 "signup-otp-session": "auth",
 "branch-select": "input",
 "ops-branch": "input",
 "ops-date": "input",
 "clinical-branch": "input",
 "clinical-date": "input",
 "patient-edit-open": "input",
 "ops-route": "route",
 "clinical-route": "route",
 "clinical-encounter": "route",
 "patient-route": "route",
 "clinical-patient-select": "backend-read",
 "clinical-chart": "backend-read",
 "patient-card-select": "backend-read",
 "patient-attachment-form": "content",
 "network-restore": "network"
})
const specific={
 "owner-register": {
  "owner-profile-navigation": "route",
  "owner-profile-form": "content",
  "owner-profile-save": "write",
  "patient-form-open": "route",
  "patient-species-select": "input",
  "patient-breed-save": "write",
  "patient-fresh-readback": "backend-read"
 },
 "private-attachment": {
  "upload-owner-session": "auth",
  "health-card-empty-ready": "backend-read",
  "file-dom-root": "file-input",
  "file-node-query": "file-input",
  "file-node-count": "file-input",
  "health-card-position": "file-input",
  "file-select": "file-input",
  "file-ready": "file-input",
  "patient-save": "write",
  "storage-upload-request": "storage",
  "attachment-metadata-request": "backend-read",
  "readback-owner-session": "auth",
  "saved-card-ui": "backend-read",
  "attachment-metadata-read": "backend-read",
  "attachment-metadata-validate": "assertion",
  "authorized-byte-readback": "storage",
  "download-configuration": "storage",
  "download-ui-action": "storage",
  "download-exact-bytes": "storage",
  "attachment-responsive": "layout",
  "attachment-fixture": "file-input",
  "patient-save-receipt": "write"
 },
 "attachment-owner-isolation": {
  "known-attachment-prerequisite": "assertion",
  "unrelated-owner-session": "auth",
  "unrelated-document-list": "backend-read",
  "unrelated-ui-denial": "denial",
  "unrelated-metadata-denial": "denial",
  "unrelated-storage-denial": "denial",
  "unrelated-responsive": "layout"
 },
 "owner-persistence": {
  "fresh-patient-readback": "backend-read",
  "booking-form": "route",
  "booking-patient-select": "input",
  "booking-patient-ready": "input",
  "booking-patient-native-setter": "input",
  "booking-patient-dispatch": "input",
  "booking-patient-verify": "input",
  "booking-service-select": "input",
  "booking-service-ready": "input",
  "booking-service-native-setter": "input",
  "booking-service-dispatch": "input",
  "booking-service-verify": "input",
  "booking-date-select": "input",
  "booking-slot-select": "input",
  "booking-concern": "input",
  "booking-submit": "write",
  "booking-receipt": "write",
  "booking-history-readback": "backend-read",
  "booking-reader": "backend-read"
 },
 "owner-isolation": {
  "unrelated-patient-list": "backend-read",
  "patient-isolation": "denial",
  "unrelated-booking-list": "backend-read",
  "booking-isolation": "denial",
  "owner-staff-denial": "denial"
 },
 "email-callback": {
  "signup-link-delivery": "auth",
  "signup-link-navigation": "auth",
  "signup-link-verified": "auth",
  "signup-link-scrub": "auth",
  "signup-link-overview": "auth",
  "signup-link-account": "auth"
 },
 "staff-request": {
  "applicant-identity": "auth",
  "staff-request-form": "input",
  "staff-request-submit": "write",
  "staff-pending-receipt": "write",
  "staff-pending-readback": "backend-read",
  "pending-admin-denial": "denial"
 },
 "admin-review": {
  "admin-roster-branch": "route",
  "pending-roster-row": "backend-read",
  "approval-role": "input",
  "approval-branch-grant": "input",
  "approval-submit-receipt": "write",
  "approval-roster-readback": "backend-read"
 },
 "staff-persistence": {
  "approved-role-readback": "backend-read",
  "approved-branch-access": "backend-read",
  "nonadmin-navigation-denial": "denial",
  "staff-drawer-open": "keyboard",
  "staff-drawer-restore": "keyboard",
  "staff-sidebar-scroll": "layout"
 },
 "operations": {
  "operations-queue": "backend-read",
  "requested-visit-row": "backend-read",
  "appointment-confirm": "write",
  "appointment-confirm-receipt": "write",
  "confirmed-visit-readback": "backend-read",
  "weekly-schedule": "backend-read",
  "day-flow-board": "route",
  "operations-responsive": "layout"
 },
 "owner-status": {
  "owner-confirmed-history": "backend-read",
  "owner-confirmed-status": "assertion"
 },
 "clinical": {
  "clinical-write-context": "backend-read",
  "invalid-draft-denial": "denial",
  "clinical-draft-edit": "input",
  "clinical-draft-save": "write",
  "clinical-save-receipt": "write",
  "clinical-fresh-context": "backend-read",
  "clinical-draft-readback": "backend-read",
  "clinical-prior-receipt": "backend-read",
  "clinical-authoritative-revision": "backend-read"
 },
 "clinical-admin": {
  "admin-clinical-context": "backend-read",
  "admin-readonly": "denial",
  "admin-draft-readback": "backend-read",
  "admin-branch-switch": "input",
  "admin-stale-chart-clear": "denial"
 },
 "clinical-role-denial": {
  "receptionist-chart-context": "backend-read",
  "receptionist-chart-select": "input",
  "receptionist-encounter-denial": "denial",
  "receptionist-draft-denial": "denial"
 },
 "inventory": {
  "inventory-write-context": "backend-read",
  "inventory-item-form": "input",
  "inventory-item-save": "write",
  "inventory-item-receipt": "write",
  "inventory-stock-form": "input",
  "invalid-quantity-denial": "denial",
  "inventory-stock-receipt": "write",
  "inventory-fresh-context": "backend-read",
  "inventory-balance-readback": "backend-read"
 },
 "pharmacy": {
  "pharmacy-context": "backend-read",
  "pharmacy-lot": "backend-read",
  "pharmacy-expiry-horizons": "backend-read",
  "pharmacy-fefo-keyboard": "keyboard",
  "pharmacy-ledger": "backend-read",
  "pharmacy-write-denial": "denial"
 },
 "inventory-edit": {
  "inventory-edit-context": "backend-read",
  "inventory-existing-item": "backend-read",
  "inventory-edit-fields": "input",
  "inventory-edit-save": "write",
  "inventory-edit-readback": "backend-read",
  "inventory-other-branch": "input",
  "inventory-stale-item-denial": "denial"
 },
 "accountant-denial": {
  "accountant-role": "auth",
  "accountant-admin-denial": "denial",
  "accountant-inventory-denial": "denial",
  "accountant-clinical-denial": "denial",
  "accountant-operations-denial": "denial",
  "accountant-pharmacy-denial": "denial"
 },
 "session-transition": {
  "original-owner-booking": "backend-read",
  "owner-signout": "auth",
  "signed-out-route-denial": "denial",
  "new-owner-patient": "backend-read",
  "previous-patient-denial": "denial",
  "new-owner-booking": "backend-read",
  "previous-booking-denial": "denial"
 },
 "network-retry": {
  "network-baseline-queue": "backend-read",
  "network-disconnect": "network",
  "offline-refresh-denial": "denial",
  "network-retry": "network",
  "network-queue-recovery": "backend-read"
 },
 "owner-cancel": {
  "cancel-owner-history": "backend-read",
  "cancel-confirmed-status": "assertion",
  "cancel-submit": "write",
  "cancel-receipt": "write",
  "cancel-fresh-history": "backend-read"
 },
 "finance-unavailable": {
  "billing-context": "route",
  "billing-write-denial": "denial",
  "communications-context": "route",
  "communications-write-denial": "denial"
 },
 "accessibility-mobile": {
  "home-contrast": "layout",
  "signin-contrast": "layout",
  "signin-keyboard": "keyboard",
  "owner-overview-context": "route",
  "overview-contrast": "layout",
  "drawer-modal": "keyboard",
  "drawer-focus-trap": "keyboard",
  "drawer-focus-restore": "keyboard",
  "drawer-route-focus": "keyboard",
  "patient-keyboard-responsive": "layout",
  "attachment-reader-latency": "network",
  "attachment-loading-readback": "backend-read",
  "clinical-mobile-context": "backend-read",
  "clinical-mobile-readback": "backend-read",
  "clinical-responsive": "layout"
 },
 "email-recovery": {
  "expired-recovery-denial": "denial",
  "recovery-request-route": "route",
  "recovery-mail-baseline": "auth",
  "recovery-request": "auth",
  "recovery-link-delivery": "auth",
  "recovery-link-verified": "auth",
  "recovery-link-scrub": "auth",
  "password-update": "auth",
  "old-password-denial": "denial",
  "new-password-signin": "auth",
  "recovered-owner-isolation": "denial"
 },
 "clinical-uncertain": {
  "clinical-uncertain-submit":"write",
  "clinical-uncertain-ack-lost":"network",
  "clinical-uncertain-receipt":"backend-read",
  "clinical-uncertain-fresh-session":"backend-read"
 },
 "controlled-late-response": {
  "late-response-request":"backend-read",
  "late-response-context-change":"auth",
  "late-response-stale-ui-clear":"denial",
  "late-response-denied":"denial"
 },
 "additional-lifecycle": {
  "lifecycle-fixture-required": "assertion",
  "lifecycle-check-in-before": "backend-read",
  "lifecycle-check-in-apply": "write",
  "lifecycle-check-in-receipt": "write",
  "lifecycle-check-in-readback": "backend-read",
  "lifecycle-no-show-before": "backend-read",
  "lifecycle-no-show-apply": "write",
  "lifecycle-no-show-receipt": "write",
  "lifecycle-no-show-readback": "backend-read",
  "lifecycle-decline-before": "backend-read",
  "lifecycle-decline-apply": "write",
  "lifecycle-decline-receipt": "write",
  "lifecycle-decline-readback": "backend-read",
  "lifecycle-cancel-before": "backend-read",
  "lifecycle-cancel-apply": "write",
  "lifecycle-cancel-receipt": "write",
  "lifecycle-cancel-readback": "backend-read",
  "lifecycle-complete-before": "backend-read",
  "lifecycle-complete-apply": "write",
  "lifecycle-complete-receipt": "write",
  "lifecycle-complete-readback": "backend-read"
 }
}
export const CASE_STEPS=Object.freeze(Object.fromEntries([
 ['public',PUBLIC_STEPS],
 ...Object.entries(specific).map(([id,stages])=>[id,Object.freeze({...COMMON_STEPS,...stages})])
]))
export function createCaseDiagnostic(id){
 if(!Object.hasOwn(CASE_STEPS,id))throw Error('Unrecognized connected diagnostic case')
 return id==='public'?createPublicDiagnostic():createDiagnostic(CASE_STEPS[id],{initial:'case-start',extraViewports:['1440x600']})
}
// Frozen mobile AppLayout closes its sidebar with visibility:hidden. The
// original rendered-email assertion requires opening that actual UI first.
export async function verifySignedInIdentity(u,email,step=(_name,fn)=>fn()){
 const mobile=await step('auth-drawer-state',()=>u.b.value('matchMedia("(max-width: 820px)").matches'))
 let opened=false
 if(mobile){
  const expanded=await step('auth-drawer-state',()=>u.b.value('document.querySelector(".mobile-toggle").getAttribute("aria-expanded")==="true"'))
  if(!expanded){
   await step('auth-drawer-open',()=>u.clickSel('.mobile-toggle'))
   opened=true
  }
  await step('auth-drawer-open',()=>u.wait('document.querySelector(".sidebar").getAttribute("aria-modal")==="true"&&document.querySelector(".app-content").inert'))
 }
 await step('auth-visible-identity',()=>u.wait('getComputedStyle(document.querySelector(".sidebar-bottom")).visibility==="visible"'))
 await step('auth-visible-identity',async()=>assert.equal(await u.b.value('document.querySelector(".sidebar-bottom").innerText.includes('+JSON.stringify(email)+')'),true))
 if(opened){
  await step('auth-drawer-close',()=>u.clickSel('.sidebar-close'))
  await step('auth-drawer-close',()=>u.wait('!document.querySelector(".app-content").inert&&document.querySelector(".mobile-toggle").getAttribute("aria-expanded")==="false"&&getComputedStyle(document.querySelector(".sidebar-bottom")).visibility==="hidden"'))
 }
}

// Booking only: retain the enabled exact option, native setter, bubbling
// input/change, and exact selected value. Separate CDP calls localize a stall
// without changing the 15-second transport limit or retrying a write/event.
// Fail if a rerender changes the selected option between commands.
export async function fillBookingSelect(u,expr,value,prefix,step){
 if(!['booking-patient','booking-service'].includes(prefix))throw Error('Unrecognized booking selection')
 const q=JSON.stringify
 const eligible='e instanceof HTMLSelectElement&&!e.disabled&&Array.from(e.options).some(o=>o.value==='+q(value)+'&&!o.disabled)'
 const evaluate=body=>'(()=>{const e='+expr+';if(!('+eligible+'))return false;'+body+'})()'
 await step(prefix+'-ready',()=>u.wait(evaluate('return true')))
 await step(prefix+'-native-setter',async()=>assert.equal(await u.b.value(evaluate('Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,"value").set.call(e,'+q(value)+');return e.value==='+q(value))),true))
 await step(prefix+'-dispatch',async()=>assert.equal(await u.b.value(evaluate('if(e.value!=='+q(value)+')return false;e.dispatchEvent(new Event("input",{bubbles:true}));e.dispatchEvent(new Event("change",{bubbles:true}));return e.value==='+q(value))),true))
 await step(prefix+'-verify',async()=>assert.equal(await u.b.value(evaluate('return e.value==='+q(value))),true))
}
