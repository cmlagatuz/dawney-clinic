"""Offline contract regression for actual PostgREST adapter (no connected stack)."""
import base64
import json
import os
from pathlib import Path
import tempfile
import threading
import time
import unittest
from unittest.mock import patch
from real_stack_adapter import (FaultBridge,PgAuthority,LocalPostgrest,Blocked,
    POSTCOMMIT,READ,RECONCILE,audit_id,strict_json,clean_environment,jwt_claims_untrusted,
    private_file)

A="aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"
S="bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb"
B="cccccccc-cccc-4ccc-8ccc-cccccccccccc"
P="dddddddd-dddd-4ddd-8ddd-dddddddddddd"
V="eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee"
N="ffffffff-ffff-4fff-8fff-ffffffffffff"
IDENT={"actorId":A,"sessionId":S,"branchId":B,"petId":P,
       "appointmentId":V,"requestId":N,"beforeRevision":0}
def jwt():
    payload=base64.urlsafe_b64encode(json.dumps({"sub":A,"session_id":S}).encode()).decode().rstrip("=")
    return "Bearer a."+payload+".signature"

class FakePg:
    def __init__(self):
        self.live=True
        self.branch=True
        self.row={"writeCount":0,"auditCount":0,"revision":None,"draftId":None,"receiptId":None}
        self.transitions=[]
    def session_live(self,actor,session):
        return self.live and actor==A and session==S
    def appointment_exists(self,identity):return identity["appointmentId"]==V
    def journal(self,identity):return dict(self.row)
    def nonce_usage(self,actor,nonce):
        if actor!=A or nonce not in (N,A):return {"requestCount":0,"auditCount":0}
        return {"requestCount":self.row["writeCount"],
                "auditCount":self.row["auditCount"]}
    @staticmethod
    def nonce_unused(row):
        return (type(row.get("requestCount")) is int and type(row.get("auditCount")) is int
                and row["requestCount"]==0 and row["auditCount"]==0)
    def revoke(self,actor,session):
        self.live=False
        self.transitions.append("revoke")
        return {"revokedCount":1,"remaining":0}
    def branch_revoke(self,actor,branch):
        self.branch=False
        self.transitions.append("branch-revoke")
        return {"revokedCount":1,"remaining":0}
    def branch_inactive(self,actor,branch):
        return not self.branch

class FakePostgrest:
    def __init__(self,pg):
        self.pg=pg
        self.status=200
        self.calls=[]
    def request(self,path,body,auth,apikey):
        self.calls.append(path)
        if self.status!=200:return self.status,b'{"message":"RPC denied"}'
        if path==POSTCOMMIT:
            self.pg.row={"writeCount":1,"auditCount":1,"revision":1,
                         "draftId":P,"receiptId":"1"}
            return 200,json.dumps({"kind":"saved","revision":1,"id":P,"appointmentId":V}).encode()
        if path==READ:
            if not self.pg.live or not self.pg.branch:
                return 403,b'{"code":"42501","message":"Clinical chart access denied"}'
            return 200,b'{"kind":"ok","items":[]}'
        raise AssertionError("unexpected path")

class RealAdapterContract(unittest.TestCase):
    def setUp(self):
        self.temp=tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        parent=Path(self.temp.name)
        parent.chmod(0o700)
        self.root=parent/"custody"
        self.root.mkdir(mode=0o700)
        self.pg=FakePg()
        self.http=FakePostgrest(self.pg)
        self.bridge=FaultBridge("astra007-test",self.pg,self.http,
            "sb_publishable_synthetic-only",self.root,"a"*40)
        self.raw=json.dumps({"p_branch":B,"p_pet":P,"p_appointment":V,
                             "p_request_id":N,"p_expected_revision":0,
                             "p_complaint":"synthetic" }).encode()
        self.read=json.dumps({"p_branch":B,"p_pet":P,"p_section":"drafts"}).encode()
    def arm(self,kind="postcommit-loss",ttl=3):
        return self.bridge.arm(kind,dict(IDENT),ttl)["controlId"]
    def err(self,code,fn,*args):
        with self.assertRaises(Blocked) as cm:fn(*args)
        self.assertEqual(cm.exception.reason,code)
    def test_positive_canonical_pg_bigint_audit_identifier(self):
        for value in ("1","9","10","9223372036854775807"):
            self.assertTrue(audit_id(value),value)
        for value in ("0","-1","+1","01"," 1","1 ","1.0","1e3",
                      "9223372036854775808","18446744073709551615",
                      V,None,0,1,True,1.0,[],{}):
            self.assertFalse(audit_id(value),repr(value))

    def test_positive_maximum_bigint_receipt_after_real_shape_mock(self):
        c=self.arm()
        original=self.http.request
        def max_event(path,body,auth,key):
            result=original(path,body,auth,key)
            if path==POSTCOMMIT:self.pg.row["receiptId"]="9223372036854775807"
            return result
        self.http.request=max_event
        self.bridge.write(c,self.raw,jwt())
        self.assertEqual(self.bridge.receipt(c)["receiptId"],"9223372036854775807")

    def test_invalid_audit_ids_rejected_after_successful_rpc(self):
        for value in ("0","-1","01",V,"9223372036854775808"):
            with self.subTest(value=value):
                self.pg.row={"writeCount":0,"auditCount":0,"revision":None,
                             "draftId":None,"receiptId":None}
                identity=dict(IDENT,requestId=A if value in ("0","-1") else B if value=="01" else S if value==V else P)
                raw=self.raw.replace(N.encode(),identity["requestId"].encode())
                c=self.bridge.arm("postcommit-loss",identity,3)["controlId"]
                original=self.http.request
                def bad(path,body,auth,key):
                    result=original(path,body,auth,key)
                    self.pg.row["receiptId"]=value
                    return result
                self.http.request=bad
                self.err("PG_RECEIPT_NOT_PROVEN",self.bridge.write,c,raw,jwt())
                self.assertFalse((self.root/("astra007-"+c+"-commit-ack-lost.json")).exists())
                self.http.request=original

    def test_postcommit_real_rpc_independent_journal_and_receipt(self):
        c=self.arm()
        self.assertIsNone(self.bridge.write(c,self.raw,jwt()))
        self.assertEqual(self.http.calls,[POSTCOMMIT])
        receipt=self.bridge.receipt(c)
        self.assertEqual(receipt["requestId"],N)
        self.assertEqual(receipt["actorId"],A)
        self.assertEqual(receipt["branchId"],B)
        self.assertEqual(receipt["appointmentId"],V)
        self.assertEqual(receipt["revision"],1)
        self.assertEqual(receipt["writeCount"],1)
        self.assertEqual(receipt["auditCount"],1)
        self.assertTrue(receipt["persisted"])
        self.assertTrue((self.root/("astra007-"+c+"-commit-ack-lost.json")).exists())
    def test_missing_postcommit_custody_never_verifies_receipt(self):
        c=self.arm()
        self.bridge.write(c,self.raw,jwt())
        (self.root/("astra007-"+c+"-commit-ack-lost.json")).unlink()
        self.err("POSTCOMMIT_CUSTODY_MISSING",self.bridge.receipt,c)
    def test_tampered_postcommit_custody_never_verifies_receipt(self):
        c=self.arm()
        self.bridge.write(c,self.raw,jwt())
        path=self.root/("astra007-"+c+"-commit-ack-lost.json")
        evidence=json.loads(path.read_text())
        evidence["requestId"]=A
        path.write_text(json.dumps(evidence))
        self.err("POSTCOMMIT_CUSTODY_MISMATCH",self.bridge.receipt,c)
    def test_invalid_before_revision_refuses_arm(self):
        identity=dict(IDENT,beforeRevision=True)
        self.err("CONTROL_IDENTITY",self.bridge.arm,"postcommit-loss",identity,3)

    def test_sol_p2_previous_committed_nonce_fresh_control_refused(self):
        c=self.arm()
        self.bridge.write(c,self.raw,jwt())
        self.err("REQUEST_ALREADY_RESERVED",self.bridge.arm,
                 "postcommit-loss",dict(IDENT),3)
        self.assertEqual(self.http.calls,[POSTCOMMIT])
        self.assertEqual(len(list(self.root.glob("*commit-ack-lost.json"))),1)

    def test_preexisting_committed_journal_denied_at_arm(self):
        self.pg.row={"writeCount":1,"auditCount":1,"revision":1,
                     "draftId":P,"receiptId":"1"}
        self.err("REQUEST_ALREADY_COMMITTED",self.bridge.arm,
                 "postcommit-loss",dict(IDENT),3)
        self.assertEqual(self.bridge.controls,{})
        self.assertEqual(self.http.calls,[])

    def test_other_branch_prior_same_actor_nonce_denied(self):
        old=dict(IDENT)
        self.pg.row={"writeCount":1,"auditCount":1,"revision":1,
                     "draftId":P,"receiptId":"1"}
        self.err("REQUEST_ALREADY_COMMITTED",self.bridge.arm,
                 "postcommit-loss",old,3)

    def test_duplicate_nonce_reserved_after_restart_same_custody(self):
        c=self.arm()
        recreated=FaultBridge("astra007-test",self.pg,self.http,
            "sb_publishable_synthetic-only",self.root,"a"*40)
        self.err("REQUEST_ALREADY_RESERVED",recreated.arm,
                 "postcommit-loss",dict(IDENT),3)
        self.assertEqual(len(list(self.root.glob("reserved-*"))),1)

    def test_preexisting_commit_between_arm_and_dispatch_denied(self):
        c=self.arm()
        self.pg.row={"writeCount":1,"auditCount":1,"revision":1,
                     "draftId":P,"receiptId":"1"}
        self.err("REQUEST_ALREADY_COMMITTED",self.bridge.write,c,self.raw,jwt())
        self.assertEqual(self.http.calls,[])
        self.assertFalse(list(self.root.glob("*commit-ack-lost.json")))

    def test_concurrent_arming_one_reservation_only(self):
        import concurrent.futures
        with concurrent.futures.ThreadPoolExecutor(max_workers=12) as pool:
            fs=[pool.submit(self.bridge.arm,"postcommit-loss",dict(IDENT),3)
                for _ in range(12)]
        winners=[f.result() for f in fs if not f.exception()]
        losers=[f.exception() for f in fs if f.exception()]
        self.assertEqual(len(winners),1)
        self.assertEqual(len(losers),11)
        self.assertTrue(all(isinstance(e,Blocked) for e in losers))

    def test_concurrent_dispatch_one_real_rpc_and_one_fault_event(self):
        import concurrent.futures
        c=self.arm()
        with concurrent.futures.ThreadPoolExecutor(max_workers=12) as pool:
            fs=[pool.submit(self.bridge.write,c,self.raw,jwt()) for _ in range(12)]
        self.assertEqual(sum(f.exception() is None for f in fs),1)
        self.assertEqual(len(self.http.calls),1)
        self.assertEqual(len(list(self.root.glob("*commit-ack-lost.json"))),1)

    def test_response_after_control_ttl_cannot_claim_new_fault(self):
        c=self.arm(ttl=1)
        orig=self.http.request
        def expire_then_return(path,body,auth,key):
            result=orig(path,body,auth,key)
            self.bridge.controls[c]["expires"]=time.monotonic()-1
            return result
        self.http.request=expire_then_return
        self.err("CONTROL_EXPIRED_DURING_DISPATCH",self.bridge.write,c,self.raw,jwt())
        self.assertEqual(self.bridge.evidence(c)["state"],"unknown")
        self.assertEqual(self.pg.row["writeCount"],1)
        self.assertEqual(len(list(self.root.glob("*commit-ack-lost.json"))),0)

    def test_unknown_commit_outcome_no_false_fault_event(self):
        c=self.arm()
        def timed_out(*args):
            self.pg.row={"writeCount":1,"auditCount":1,"revision":1,
                         "draftId":P,"receiptId":"1"}
            raise Blocked(503,"ISOLATED_POSTGREST_UNAVAILABLE")
        self.http.request=timed_out
        self.err("ISOLATED_POSTGREST_UNAVAILABLE",self.bridge.write,c,self.raw,jwt())
        self.assertEqual(self.bridge.evidence(c)["state"],"unknown")
        self.err("CONTROL_USED",self.bridge.write,c,self.raw,jwt())
        self.err("RECEIPT_CONTROL_NOT_CONSUMED",self.bridge.receipt,c)
        self.assertEqual(len(list(self.root.glob("*commit-ack-lost.json"))),0)

    def test_consumed_or_expired_never_arms_same_nonce_again(self):
        c=self.arm(ttl=1)
        self.bridge.write(c,self.raw,jwt())
        self.err("REQUEST_ALREADY_RESERVED",self.bridge.arm,"postcommit-loss",dict(IDENT),3)
        # Distinct isolated bridge where control expires before dispatch.
        other=dict(IDENT,requestId=A)
        self.pg.row={"writeCount":0,"auditCount":0,"revision":None,
                     "draftId":None,"receiptId":None}
        d=self.bridge.arm("postcommit-loss",other,1)["controlId"]
        self.bridge.controls[d]["expires"]=time.monotonic()-1
        raw=self.raw.replace(N.encode(),A.encode())
        self.err("CONTROL_EXPIRED",self.bridge.write,d,raw,jwt())
        self.err("REQUEST_ALREADY_RESERVED",self.bridge.arm,"postcommit-loss",other,3)

    def test_missing_second_event_even_if_duplicate_record_invoked(self):
        c=self.arm()
        self.bridge.write(c,self.raw,jwt())
        self.err("DUPLICATE_CUSTODY_EVENT",self.bridge.record,c,
                 "commit-ack-lost",{"requestId":N})
        self.assertEqual(len(list(self.root.glob("*commit-ack-lost.json"))),1)

    def test_tampered_receipt_identifier_rejected(self):
        c=self.arm()
        self.bridge.write(c,self.raw,jwt())
        self.pg.row["receiptId"]="2"
        self.err("RECEIPT_UNVERIFIED",self.bridge.receipt,c)

    def test_tampered_receipt_revision_rejected(self):
        c=self.arm()
        self.bridge.write(c,self.raw,jwt())
        path=self.root/("astra007-"+c+"-commit-ack-lost.json")
        event=json.loads(path.read_text())
        event["revision"]=17
        path.write_text(json.dumps(event))
        self.err("RECEIPT_UNVERIFIED",self.bridge.receipt,c)

    def test_same_control_reused_refuses_without_second_rpc(self):
        c=self.arm();self.bridge.write(c,self.raw,jwt())
        self.err("CONTROL_USED",self.bridge.write,c,self.raw,jwt())
        self.assertEqual(self.http.calls,[POSTCOMMIT])
    def test_journal_unknown_refuses_before_ack_loss(self):
        c=self.arm()
        self.pg.journal=lambda identity:{"writeCount":2,"auditCount":2,"revision":1,"draftId":P}
        self.err("REQUEST_ALREADY_COMMITTED",self.bridge.write,c,self.raw,jwt())
        self.assertEqual(self.bridge.evidence(c)["state"],"armed")
        self.assertEqual(self.http.calls,[])
    def test_rpc_error_refuses_no_fake_commit(self):
        c=self.arm();self.http.status=403
        self.err("CLINICAL_RPC_DID_NOT_COMMIT",self.bridge.write,c,self.raw,jwt())
    def test_wrong_actor_jwt_rejected(self):
        c=self.arm()
        payload=base64.urlsafe_b64encode(json.dumps({"sub":B,"session_id":S}).encode()).decode().rstrip("=")
        self.err("TOKEN_ACTOR_MISMATCH",self.bridge.write,c,self.raw,
                 "Bearer a."+payload+".sig")
        self.assertEqual(self.http.calls,[])
    def test_wrong_nonce_denied(self):
        c=self.arm();other=self.raw.replace(N.encode(),A.encode())
        self.err("RPC_SCOPE",self.bridge.write,c,other,jwt())
        self.assertEqual(self.http.calls,[])
    def test_wrong_expected_revision_denied(self):
        c=self.arm();other=self.raw.replace(b'"p_expected_revision": 0',b'"p_expected_revision": 1')
        self.err("REVISION_SCOPE",self.bridge.write,c,other,jwt())
    def test_same_session_second_arm_denied(self):
        self.arm()
        self.err("OVERLAPPING_CONTROL",self.bridge.arm,"held-read",dict(IDENT),3)
    def test_unverified_actor_denied_before_arm(self):
        self.pg.live=False
        self.err("REAL_SESSION_NOT_LIVE",self.bridge.arm,"postcommit-loss",dict(IDENT),3)
    def test_hold_release_after_committed_revoke_denies(self):
        c=self.arm("held-read")
        outcome=[]
        def worker():
            try:self.bridge.begin_read(c,self.read,jwt())
            except Blocked as exc:outcome.append((exc.code,exc.reason))
        t=threading.Thread(target=worker)
        t.start()
        self.addCleanup(lambda:t.join(2))
        for _ in range(100):
            if self.bridge.evidence(c)["state"]=="held":break
            time.sleep(0.01)
        self.assertEqual(self.bridge.evidence(c)["state"],"held")
        self.err("TRANSITION_REQUIRED",self.bridge.release,c)
        self.bridge.transition(c,"revoke")
        self.assertFalse(self.pg.live)
        self.bridge.release(c);t.join(2)
        self.assertEqual(outcome,[(403,"STALE_SCOPE")])
        self.assertEqual(self.http.calls,[READ,READ])
        self.assertTrue((self.root/("astra007-"+c+"-late-denied.json")).exists())
    def test_hold_branch_revocation_denies(self):
        c=self.arm("held-read")
        outcome=[]
        def worker():
            try:self.bridge.begin_read(c,self.read,jwt())
            except Blocked as exc:outcome.append((exc.code,exc.reason))
        t=threading.Thread(target=worker)
        t.start()
        for _ in range(100):
            if self.bridge.evidence(c)["state"]=="held":break
            time.sleep(0.01)
        self.bridge.transition(c,"branch-revoke")
        self.bridge.release(c);t.join(2)
        self.assertEqual(outcome,[(403,"STALE_SCOPE")])
        self.assertFalse(self.pg.branch)
    def test_revoked_db_scope_but_api_still_allows_fails_closed(self):
        c=self.arm("held-read")
        outcome=[]
        original=self.http.request
        def unsafe_rpc(path,body,auth,key):
            if path==READ:
                self.http.calls.append(path)
                return 200,b'{"kind":"ok","items":[]}'
            return original(path,body,auth,key)
        self.http.request=unsafe_rpc
        def worker():
            try:self.bridge.begin_read(c,self.read,jwt())
            except Blocked as exc:outcome.append((exc.code,exc.reason))
        t=threading.Thread(target=worker);t.start()
        for _ in range(100):
            if self.bridge.evidence(c)["state"]=="held":break
            time.sleep(0.01)
        self.bridge.transition(c,"revoke")
        self.bridge.release(c);t.join(2)
        self.assertEqual(outcome,[(503,"POST_REVOKE_API_WAS_ALLOWED")])
    def test_unexpected_held_audit_write_refuses(self):
        c=self.arm("held-read")
        outcome=[]
        def worker():
            try:self.bridge.begin_read(c,self.read,jwt())
            except Blocked as exc:outcome.append((exc.code,exc.reason))
        t=threading.Thread(target=worker);t.start()
        for _ in range(100):
            if self.bridge.evidence(c)["state"]=="held":break
            time.sleep(0.01)
        self.pg.row["writeCount"]=1
        self.pg.row["auditCount"]=1
        self.bridge.transition(c,"revoke")
        self.bridge.release(c);t.join(2)
        self.assertEqual(outcome,[(503,"HELD_RESPONSE_UNEXPECTED_CLINICAL_WRITE")])

    def test_expired_held_does_not_return_200(self):
        c=self.arm("held-read",ttl=1)
        self.err("CONTROL_EXPIRED",self.bridge.begin_read,c,self.read,jwt())
        self.assertEqual(self.bridge.evidence(c)["state"],"consumed")
    def test_missing_fault_refuses(self):
        self.err("CONTROL_MISSING",self.bridge.write,"0"*32,self.raw,jwt())
    def test_cleanup_never_claims_auth_sql_storage_deletion(self):
        c=self.arm()
        self.err("ARMED_ACTIVE",self.bridge.cleanup)
        self.bridge.write(c,self.raw,jwt())
        answer=self.bridge.cleanup()
        self.assertFalse(answer["clinicalRowsDeleted"])
        self.assertFalse(answer["authUsersDeleted"])
        self.assertFalse(answer["storageObjectsDeleted"])
        self.assertTrue(answer["requiresIndependentCleanup"])
    def test_duplicate_json_key_rejected(self):
        self.err("DUPLICATE_KEY",strict_json,b'{"p_pet":"a","p_pet":"b"}')
    def test_invalid_json_constant_rejected(self):
        self.err("INVALID_JSON",strict_json,b'{"x":NaN}')
    def test_invalid_ttl_boolean_rejected(self):
        self.err("CONTROL_TTL",self.bridge.arm,"held-read",dict(IDENT),True)
    def test_provider_environment_refused(self):
        with patch.dict(os.environ,{"SUPABASE_URL":"https://external.invalid"}):
            self.err("AMBIENT_PROVIDER_OR_PROXY",clean_environment)
    def test_authoritative_fixed_ports(self):
        self.assertEqual(LocalPostgrest().port,54321)
        self.err("UPSTREAM_PORT",LocalPostgrest,443)
    def test_pg_requires_isolated_database(self):
        f=self.root/"pgpass"
        f.write_text("local",encoding="utf-8");f.chmod(0o600)
        self.err("PG_DATABASE_TARGET",PgAuthority,str(f),"postgres")
    def test_unsupported_clinical_rpc_never_proxied(self):
        self.err("RPC_ALLOWLIST",LocalPostgrest().request,
                 "/rest/v1/rpc/admin_write",b"{}",jwt(),"sb_publishable_x")
    def test_no_disconnected_sqlite_dependency(self):
        import real_stack_adapter
        source=Path(real_stack_adapter.__file__).read_text()
        self.assertNotIn("sqlite3",source)
        self.assertIn("clinic_private.clinical_draft_requests",source)
        self.assertIn("auth.sessions",source)

if __name__=="__main__":
    unittest.main(verbosity=2)
