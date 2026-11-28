// Closed, nonsecret diagnostic vocabulary for the existing public case.
// No DOM, selectors, URLs, error text, stack, storage values or IDs are reported.
import {AssertionError} from 'node:assert'

export const PUBLIC_STEPS=Object.freeze({
 'browser-startup':'startup','network-enable':'startup','home-navigation':'route',
 'home-viewport-apply':'layout','home-viewport-dimensions':'layout','home-viewport-overflow':'layout',
 'locations-viewport-apply':'layout','locations-viewport-dimensions':'layout','locations-viewport-overflow':'layout',
 'theme':'theme','theme-read':'theme','theme-opposite-available':'theme',
 'theme-opposite-click':'theme','theme-opposite-confirm':'theme','theme-target-click':'theme','theme-target-confirm':'theme',
 'home-name':'content','home-hours':'content',
 'screenshot-name':'screenshot','screenshot-origin':'screenshot','screenshot-password':'screenshot',
 'screenshot-capture':'screenshot','screenshot-write':'screenshot',
 'mobile-menu-visibility':'keyboard','mobile-menu-open':'keyboard','mobile-menu-expanded':'keyboard',
 'mobile-menu-escape':'keyboard','mobile-menu-focus-return':'keyboard','mobile-menu-reopen':'keyboard',
 'services-link-focus':'keyboard','services-link-enter':'keyboard','services-route':'route',
 'services-heading':'content','services-main-focus':'keyboard',
 'service-consultations':'content','service-vaccinations':'content','service-deworming':'content',
 'service-diagnostics':'content','service-surgery':'content','service-dental':'content',
 'service-grooming':'content','service-hospitalization':'content',
 'locations-navigation':'route','locations-naga':'content','locations-cavite':'content',
 'locations-sunday':'content','locations-card-count':'content','locations-link-count':'link',
 'about-navigation':'route','contact-navigation':'route','booking-navigation':'route',
 'booking-heading':'content','booking-reader':'backend-read','anonymous-booking-denial':'anonymous-denial',
 'protected-navigation':'route','protected-redirect':'anonymous-denial','signin-input-size':'layout',
 'browser-cleanup':'cleanup'
})
const viewports=['360x740','768x900','1440x900']
const themes=['light','dark']
const errors=Object.freeze({
 'Expected browser UI state was not reached':'UI_TIMEOUT',
 'Chromium command timed out':'CDP_TIMEOUT',
 'Chromium protocol command rejected':'CDP_REJECTED',
 'Browser page evaluation failed':'PAGE_EVALUATION',
 'Browser connection closed':'CDP_CLOSED'
})
export function controlledErrorClass(error){
 if(error instanceof AssertionError)return 'ASSERTION'
 if(error instanceof TypeError)return 'TYPE_ERROR'
 if(error instanceof Error){
  const message=typeof error.message==='string'?error.message:''
  if(Object.hasOwn(errors,message))return errors[message]
  if(message.startsWith('Chromium failed after 2 bounded startup attempts:'))return 'CHROMIUM_STARTUP'
  if(['EACCES','EPERM','ENOENT','ENOSPC','EIO','EEXIST'].includes(error.code))return 'IO_ERROR'
 }
 return 'OTHER'
}
export function createDiagnostic(steps,{initial='browser-startup',extraViewports=[]}={}){
 let step=initial,viewport='unset',theme='unset',firstFailure
 const allowedViewports=[...viewports,...extraViewports]
 const mark=name=>{
  if(!Object.hasOwn(steps,name))throw Error('Unrecognized public diagnostic step')
  step=name
 }
 const setViewport=(w,h)=>{
  const next=w+'x'+h
  if(!allowedViewports.includes(next))throw Error('Unrecognized public diagnostic target')
  viewport=next
 }
 const setTheme=name=>{
  if(!themes.includes(name))throw Error('Unrecognized public diagnostic target')
  theme=name
 }
 const target=(w,h,name)=>{
  if(!allowedViewports.includes(w+'x'+h)||!themes.includes(name))throw Error('Unrecognized public diagnostic target')
  setViewport(w,h);setTheme(name)
 }
 const failure=error=>firstFailure??=Object.freeze({
  version:1,step,category:steps[step],viewport,theme,errorClass:controlledErrorClass(error)
 })
 return {mark,target,setViewport,setTheme,resetTarget:()=>{viewport='unset';theme='unset'},failure,step:async(name,fn)=>{
  const parent=step
  mark(name)
  try{return await fn()}catch(error){failure(error);throw error}
  finally{step=parent}
 }}
}
export function createPublicDiagnostic(){return createDiagnostic(PUBLIC_STEPS)}

// The fresh profile may have no data-theme attribute: theme-init only sets a
// saved theme and ThemeToggle derives its initial state from the OS preference.
// If the effective theme already matches the target, its button offers the
// opposite action. Exercise both real toggles to establish an explicit target,
// rather than injecting storage, setting attributes, or accepting implicit CSS.
export async function setExplicitTheme(name,{read,hasToggle,click,wait},step=(_name,fn)=>fn()){
 if(!themes.includes(name))throw Error('Unrecognized theme target')
 const current=await step('theme-read',read)
 if(current===name)return
 const opposite=name==='light'?'dark':'light'
 if(current===null && await step('theme-opposite-available',()=>hasToggle(opposite))){
  await step('theme-opposite-click',()=>click(opposite))
  await step('theme-opposite-confirm',()=>wait(opposite))
 }
 await step('theme-target-click',()=>click(name))
 await step('theme-target-confirm',()=>wait(name))
}
