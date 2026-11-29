import type {OpsErrorKind} from './ops-model.mjs'

// Only the explicit queue/count transport boundary emits this marker.
// Auth, staff membership, branch guard and malformed contract errors do not.
export class OpsDataFailure extends Error {
  constructor(readonly kind: OpsErrorKind) { super('Protected data request failed') }
}
