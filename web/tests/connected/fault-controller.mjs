// CLOUD-006: ASTRA-008 authoritative Node-only controller binding.
// Do NOT copy/modify ASTRA controller logic or put its key in Chromium/Vite.
// ASTRA's reviewed code must be present on the eventual combined exact tree.
import {readFileSync,statSync} from 'node:fs'
import {resolve} from 'node:path'
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
const blocked=()=>Object.assign(Error('BLOCKED: ASTRA008 reviewed operator packet/runtime missing'),{blocked:true})
const check=x=>{if(!x)throw blocked()}
export function assertBrowserAuthCorrelation(actor,identity){
 check(actor?.actorId===identity?.actorId&&actor?.sessionId===identity?.sessionId&&
  uuid.test(actor.actorId)&&uuid.test(actor.sessionId))
}
export function validateOriginalBrowserRpc(payload,identity,kind){
 check(payload&&identity&&payload.p_branch===identity.branchId&&payload.p_pet===identity.petId)
 if(kind==='save'){
  check(payload.p_appointment===identity.appointmentId&&payload.p_request_id===identity.requestId&&
   payload.p_expected_revision===identity.beforeRevision)
 }else check(kind==='read'&&['drafts','appointments'].includes(payload.p_section))
 return true
}
export function assertPacketAgainstRunner(packet,p){
 check(packet&&p&&packet.contractVersion==='ASTRA-008-v1'&&packet.runId===p.runId&&
  packet.sourceSha===p.combinedSha&&packet.syntheticOnly===true&&
  packet.identity?.branchId===p.branchId&&packet.identity?.petId===p.checkedInPetId&&
  packet.identity?.appointmentId===p.checkedInVisitId&&
  ['actorId','sessionId','branchId','petId','appointmentId','requestId'].every(k=>uuid.test(packet.identity[k]))&&
  Number.isSafeInteger(packet.identity.beforeRevision)&&packet.identity.beforeRevision>=0)
 return true
}
export async function loadFaultOperatorPacket(p,which){
 check(['clinical','late'].includes(which))
 // These are references to private 0600 independently Ed25519-signed operator
 // packets, NOT credentials or a trusted execution claim in repository code.
 const packetPath=process.env['DAWNEY_FAULT_'+which.toUpperCase()+'_PACKET']
 const verificationKeyPath=process.env.DAWNEY_FAULT_VERIFICATION_KEY
 check(typeof packetPath==='string'&&packetPath.startsWith('/')&&
   typeof verificationKeyPath==='string'&&verificationKeyPath.startsWith('/'))
 let module
 try{module=await import('../../../scripts/ci/connected_fault/node_controller.mjs')}
 catch{throw blocked()}
 check(typeof module.readApprovedOperatorPacket==='function'&&
  typeof module.createFaultController==='function')
 let packet
 try{packet=module.readApprovedOperatorPacket(packetPath,verificationKeyPath)}
 catch{throw blocked()}
 assertPacketAgainstRunner(packet,p)
 return Object.freeze({packet,module,identity:packet.identity})
}
export function createFaultController(trusted){
 check(trusted&&typeof trusted.module?.createFaultController==='function')
 // ASTRA deliberately ships readiness=false. Never mutate or wrap this into a
 // self-asserted accepted adapter. External PM/SOL readiness must be implemented
 // and reviewed on a later combined candidate before any connected run.
 return trusted.module.createFaultController(trusted.packet)
}
