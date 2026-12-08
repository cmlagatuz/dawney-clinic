// CLOUD-012: field-only, fail-closed booking intent oracle.
// This module is TEST-ONLY. Never pass selected values to AssertionError.
export const APPROVED_SYNTHETIC_SERVICE='40000000-0000-4000-8000-000000000003'
export const APPROVED_SYNTHETIC_RESOURCE='40000000-0000-4000-8000-000000000004'

export class BookingIntentFailure extends Error {
 constructor(code){
  super(code)
  this.name='BookingIntentFailure'
  this.code=code
 }
}
const refuse=code=>{throw new BookingIntentFailure(code)}

/** This resource comes from the independently immutable synthetic catalog:
 * release-clinic-http.mjs: clinic_service_resources = one enabled resource
 * for fixture service. It MUST NOT be derived from sessionStorage. */
export function independentlyApprovedResource(selection){
 if(!selection?.serviceId||selection.serviceId!==APPROVED_SYNTHETIC_SERVICE)
  refuse('APPROVED_SERVICE_MISMATCH')
 if(selection.resourceId!=null&&selection.resourceId!==APPROVED_SYNTHETIC_RESOURCE)
  refuse('APPROVED_RESOURCE_MISMATCH')
 return APPROVED_SYNTHETIC_RESOURCE
}

/** Strict equality only; exception code is a FIXED category without actual or
 * expected identifiers, dates, UTC times, DOM or booking data. */
export function verifyBookingContinuity(expected,actual,stored){
 if(!expected?.serviceId)refuse('SERVICE_EXPECTED_MISSING')
 if(!expected?.date)refuse('DATE_EXPECTED_MISSING')
 if(!expected?.startsAtUtc)refuse('SLOT_EXPECTED_MISSING')
 if(!expected?.resourceId)refuse('RESOURCE_EXPECTED_MISSING')
 if(!actual||typeof actual!=='object')refuse('BOOKING_FORM_MISSING')
 if(actual.serviceId!==expected.serviceId)refuse('SERVICE_MISMATCH')
 if(actual.date!==expected.date)refuse('DATE_MISMATCH')
 if(actual.startsAtUtc!==expected.startsAtUtc)refuse('SLOT_MISMATCH')
 if(actual.resourceId!=null&&actual.resourceId!==expected.resourceId)
  refuse('RESOURCE_MISMATCH')
 if(stored==null)refuse('INTENT_MISSING')
 if(stored.serviceId!==expected.serviceId)refuse('INTENT_SERVICE_MISMATCH')
 if(stored.resourceId!==expected.resourceId)refuse('INTENT_RESOURCE_MISMATCH')
 if(stored.startsAtUtc!==expected.startsAtUtc)refuse('INTENT_SLOT_MISMATCH')
 return true
}
export function requireLostIntent(stored,expected,actual){
 if(stored!==null)refuse('LOST_INTENT_STILL_PRESENT')
 if(actual?.serviceId!=null)refuse('LOST_INTENT_FORM_STILL_SELECTED')
 try{
  verifyBookingContinuity(expected,expected,stored)
 }catch(error){
  if(error instanceof BookingIntentFailure&&error.code==='INTENT_MISSING')
   return 'INTENT_MISSING'
  throw error
 }
 refuse('LOST_INTENT_FALSE_ACCEPT')
}
