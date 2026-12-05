import test from 'node:test';
import assert from 'node:assert/strict';
import {isCanonicalAuditReceiptId,requireCanonicalAuditReceiptId} from './receipt-id.mjs';
const valid=['1','7','42','9007199254740993','9223372036854775807'];
const invalid=[null,undefined,0,1,42n,'','0','-1','+1','01','1.0',' 1','1 ','1e3','NaN','00042','9223372036854775808','18446744073709551615','99999999999999999999','123e4567-e89b-42d3-a456-426614174000'];
test('positive canonical signed 64-bit bigint decimal text',()=>{for(const v of valid){assert.equal(isCanonicalAuditReceiptId(v),true);assert.equal(requireCanonicalAuditReceiptId(v),v)}});
test('reject zero negative, floating, leading zero, UUID, oversized and nonstrings',()=>{for(const v of invalid){assert.equal(isCanonicalAuditReceiptId(v),false,String(v));assert.throws(()=>requireCanonicalAuditReceiptId(v),e=>e.blocked===true)}});
