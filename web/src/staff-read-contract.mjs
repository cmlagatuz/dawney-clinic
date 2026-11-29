/** RLS-scoped staff read contracts. Never use these client checks instead of DB policies. */
export const STAFF_ROLES = Object.freeze(['administrator', 'veterinarian', 'receptionist'])
const roleSet = new Set(STAFF_ROLES)
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
const utcInstant = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/
const statuses = new Set(['requested','confirmed','checked_in','completed','cancelled','no_show'])

// Closed read-authorization error interface. No raw backend error, cause or
// response is exposed to callers. Every category denies access to data until
// a new, successful Auth AND active membership read.
const deniedCodes=new Set(['42501','401','403','PGRST301','PGRST302','invalid_token',
 'bad_jwt','no_authorization','session_not_found','session_expired','user_not_found',
 'user_banned','email_not_confirmed','refresh_token_not_found','refresh_token_already_used'])
const temporaryStatus=new Set([408,502,503,504])
const networkMessages=new Set(['failed to fetch','typeerror: failed to fetch',
 'networkerror when attempting to fetch resource.','typeerror: networkerror when attempting to fetch resource.',
 'network request failed','typeerror: network request failed','load failed','typeerror: load failed',
 'fetch failed','typeerror: fetch failed','request timeout','the operation timed out.','timeout','timed out','offline'])
const objectRecord=value=>value!==null&&typeof value==='object'&&!Array.isArray(value)
function readError(kind,denialMessage='Verified staff session required'){
 const code=kind==='network'?'STAFF_READ_TRANSIENT':kind==='denied'?'42501':'STAFF_READ_UNVERIFIED'
 const message=kind==='network'?'Staff authorization network request failed; retry required':
   kind==='denied'?denialMessage:'Staff authorization could not be verified'
 return Object.assign(Error(message),{kind,code})
}
function httpStatus(value){
 if(typeof value==='number'&&Number.isInteger(value))return value
 if(typeof value==='string'&&/^[0-9]{3}$/.test(value))return Number(value)
 return undefined
}
function classifyReadFailure(error,responseStatus){
 // Permission codes/status win even when a contradictory message suggests
 // network trouble. Do not stringify unknown values or echo backend text.
 if(!objectRecord(error))return [401,403].includes(httpStatus(responseStatus))?'denied':'error'
 const code=typeof error.code==='string'?error.code:typeof error.code==='number'?String(error.code):''
 const name=typeof error.name==='string'?error.name:''
 const statuses=[httpStatus(responseStatus),httpStatus(error.status)]
 if(deniedCodes.has(code)||statuses.some(s=>s===401||s===403)||name==='AuthSessionMissingError')return 'denied'
 if(statuses.some(s=>s!==undefined&&s!==0&&!temporaryStatus.has(s)))return 'error'
 // Unknown nonempty backend codes are not evidence of transient transport.
 if(code!=='')return 'error'
 if(statuses.some(s=>temporaryStatus.has(s))||name==='AuthRetryableFetchError'||name==='TimeoutError')return 'network'
 const message=typeof error.message==='string'&&error.message.length<=128?error.message.trim().toLowerCase():''
 if(networkMessages.has(message))return 'network'
 return 'error'
}
async function readAuthorization(load,denialMessage){
 let response
 try{response=await load()}catch(error){throw readError(classifyReadFailure(error),denialMessage)}
 if(!objectRecord(response))throw readError('error')
 const status=httpStatus(response.status)
 if(response.error!==null&&response.error!==undefined)
   throw readError(classifyReadFailure(response.error,response.status),denialMessage)
 if(status===401||status===403)throw readError('denied',denialMessage)
 if(response.error!==null||!Object.hasOwn(response,'data')||
    (response.status!==undefined&&(status===undefined||status<200||status>=300)))throw readError('error')
 return response.data
}

export async function verifyStaffFromRls(db, userId) {
  if (typeof userId !== 'string' || !uuid.test(userId)) throw readError('denied','Verified staff identity required')
  const auth=await readAuthorization(()=>db.auth.getUser(),'Verified staff session required')
  // is_anonymous is optional in the SDK User contract; if present, only
  // literal false is accepted. Positive confirmed email remains mandatory.
  const user=objectRecord(auth)&&auth.user
  if (!objectRecord(user)||user.id!==userId||
      (user.is_anonymous!==undefined&&user.is_anonymous!==false)||
      typeof user.email_confirmed_at!=='string'||!Number.isFinite(Date.parse(user.email_confirmed_at))) {
    throw readError('denied','Verified staff session required')
  }
  const data=await readAuthorization(()=>db.from('staff_memberships')
    .select('user_id,role,is_active').eq('user_id',userId).maybeSingle(),'Clinic staff access is not approved')
  if (!objectRecord(data)||data.user_id!==userId||data.is_active!==true||
      !roleSet.has(data.role)) throw readError('denied','Clinic staff access is not approved')
  return {userId,role:data.role,isActive:true}
}

export function validateClinicUtcWindow(fromUtc,toUtc) {
  if (typeof fromUtc !== 'string' || typeof toUtc !== 'string' ||
      !utcInstant.test(fromUtc) || !utcInstant.test(toUtc)) {
    throw Error('Valid UTC clinic queue window required')
  }
  const from = new Date(fromUtc), to = new Date(toUtc)
  if (!Number.isFinite(from.valueOf()) || !Number.isFinite(to.valueOf()) ||
      from.toISOString().slice(0,19) !== fromUtc.slice(0,19) ||
      to.toISOString().slice(0,19) !== toUtc.slice(0,19) ||
      to <= from || to.valueOf() - from.valueOf() > 86400000) {
    throw Error('Valid UTC clinic queue window required')
  }
  return {from:from.toISOString(),to:to.toISOString()}
}

/** Check the complete typed payload before allowing the UI to use a queue row. */
function isVerifiedQueueRow(row) {
  if (!row || typeof row.id !== 'string' || !row.id ||
      typeof row.pet_id !== 'string' || !row.pet_id ||
      typeof row.owner_id !== 'string' || !row.owner_id ||
      typeof row.resource_id !== 'string' || !row.resource_id ||
      !statuses.has(row.status) ||
      typeof row.starts_at !== 'string' || typeof row.ends_at !== 'string' ||
      typeof row.concern !== 'string' || !row.concern.trim()) return false
  const start = Date.parse(row.starts_at), end = Date.parse(row.ends_at)
  return Number.isFinite(start) && Number.isFinite(end) && end > start
}

const QUEUE_VISIBLE_LIMIT = 250
/** One extra row distinguishes exactly 250 from a truncated queue. */
export async function queryClinicQueueWindow(db, fromUtc, toUtc) {
  const bounds = validateClinicUtcWindow(fromUtc,toUtc)
  const {data,error} = await db.from('appointments')
    .select('id,pet_id,owner_id,resource_id,starts_at,ends_at,status,concern')
    .gte('starts_at',bounds.from).lt('starts_at',bounds.to)
    .order('starts_at',{ascending:true}).order('id',{ascending:true})
    .limit(QUEUE_VISIBLE_LIMIT+1)
  if (error) throw error
  if (!Array.isArray(data) || data.length > QUEUE_VISIBLE_LIMIT+1 ||
      data.some(row => !isVerifiedQueueRow(row))) {
    throw Error('Clinic queue response could not be verified')
  }
  return {items:data.slice(0,QUEUE_VISIBLE_LIMIT),hasMore:data.length>QUEUE_VISIBLE_LIMIT}
}

/** Legacy array interface: fail closed rather than silently omit scheduled visits. */
export async function queryClinicQueue(db, fromUtc, toUtc) {
  const result = await queryClinicQueueWindow(db,fromUtc,toUtc)
  if (result.hasMore) throw Error('Clinic queue exceeds 250 appointments; narrow the UTC window or use queryClinicQueueWindow')
  return result.items
}

function exactCount(result) {
  if (result.error) throw result.error
  if (!Number.isSafeInteger(result.count) || result.count < 0) {
    throw Error('Clinic dashboard count unavailable')
  }
  return result.count
}
export async function queryClinicDashboardCounts(db) {
  const [patients,requested,confirmed] = await Promise.all([
    db.from('pets').select('id',{count:'exact',head:true}),
    db.from('appointments').select('id',{count:'exact',head:true}).eq('status','requested'),
    db.from('appointments').select('id',{count:'exact',head:true}).eq('status','confirmed')
  ])
  return {
    patients:exactCount(patients),
    requestedAppointments:exactCount(requested),
    confirmedAppointments:exactCount(confirmed)
  }
}
