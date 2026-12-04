// PostgreSQL bigint clinical audit event IDs are canonical decimal text.
// UUID identifiers elsewhere in the clinical protocol are NOT bigint IDs.
const DECIMAL=/^[1-9][0-9]{0,18}$/;
const MAX=9223372036854775807n;
export function isCanonicalAuditReceiptId(value){
 return typeof value==='string' && DECIMAL.test(value) && BigInt(value)<=MAX;
}
export function requireCanonicalAuditReceiptId(value){
 if(!isCanonicalAuditReceiptId(value)){
  const error=new Error('BLOCKED: noncanonical PostgreSQL clinical receipt ID');
  error.blocked=true;
  throw error;
 }
 return value;
}
