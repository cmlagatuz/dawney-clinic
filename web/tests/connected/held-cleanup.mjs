// CLOUD-009 / FQA-010-01: independent signed cleanup after the held browser
// has disposed its Chromium profile. No backend/controller/fixture simulation.
// Preserve original browser outcome separately from cleanup attestation.
const blocked = () => Object.assign(
  new Error('BLOCKED: held response independent signed cleanup not verified'),
  {blocked: true}
)

/**
 * journey must include the complete faultBrowser invocation so that
 * withFaultChromium's finally has finished before verifyCleanup begins.
 * verifyCleanup must be the real ASTRA controller method in connected runs.
 * Regression tests supply strictly offline synthetic callbacks.
 */
export async function runHeldWithSignedCleanup({journey,verifyCleanup,identity}){
  if(typeof journey!=='function'||typeof verifyCleanup!=='function'||
     !identity||typeof identity!=='object'||typeof identity.requestId!=='string'||
     !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(identity.requestId))
    throw blocked()
  let journeyError=null,cleanupError=null
  try {
    await journey()
  } catch(error) {
    journeyError=error
  }
  // ALWAYS attempt independent signed cleanup verification on eligible paths,
  // including a failed browser assertion or a failed session transition.
  try {
    const proof=await verifyCleanup(identity)
    if(proof?.kind!=='fixture-disposition'||
       proof.requestId!==identity.requestId||
       proof.actorId!==identity.actorId||proof.sessionId!==identity.sessionId||
       proof.branchId!==identity.branchId||
       proof.appointmentId!==identity.appointmentId||
       proof.runId!==identity.runId||
       proof.gatewayStopped!==true||proof.operatorVerified!==true||
       !['dbResidual','authResidual','storageResidual','mailpitResidual','profilesResidual']
         .every(k=>proof[k]===0))throw blocked()
  } catch(error) {
    cleanupError=error
  }
  if(cleanupError){
    // Never let a teardown error replace/misclassify a previous scenario FAIL.
    // Do not leak original exceptions, keys or clinical values into reports.
    const failure=blocked()
    failure.cleanupStatus='BLOCKED'
    failure.originalStatus=journeyError
      ? journeyError.blocked===true?'BLOCKED':'FAIL'
      : null
    failure.blocked=journeyError ? journeyError.blocked===true : true
    if(journeyError)failure.cause=journeyError
    throw failure
  }
  if(journeyError)throw journeyError
  return {cleanupStatus:'VERIFIED'}
}
