"""ASTRA-006 offline disposable SQL+HTTP regressions; NEVER connected qualification."""
import concurrent.futures
import http.client
import json
import os
from pathlib import Path
import sqlite3
import tempfile
import threading
import time
import unittest
from urllib.parse import urlencode
from unittest.mock import patch

from fault_server import FaultError, Store, make_server, ensure_environment

RUN="astra006-test-run"
SID="vet-session"
ACTOR="synthetic-vet"
BRANCH="naga"
NONCE="astra006-nonce-unique-0001"

class FaultFixtures(unittest.TestCase):
    def setUp(self):
        self.tmp=tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        root=Path(self.tmp.name)
        root.chmod(0o700)
        self.db=root/"fault.sqlite"
        self.key=root/"control.key"
        self.srv=make_server(self.db,RUN,self.key)
        self.server_thread=threading.Thread(target=self.srv.serve_forever,
                                            kwargs={"poll_interval":0.01},daemon=True)
        self.server_thread.start()
        self.addCleanup(self.stop)
        self.secret=self.key.read_text()
        self.send("POST","/v1/session/seed",
                  {"session_id":SID,"actor":ACTOR,"branch":BRANCH})

    def stop(self):
        self.srv.shutdown()
        self.srv.server_close()
        self.server_thread.join(timeout=2)

    def send(self,method,path,obj=None,headers=None,timeout=3):
        con=http.client.HTTPConnection("127.0.0.1",self.srv.server_port,timeout=timeout)
        head={"X-Dawney-Fault-Key":self.secret if hasattr(self,"secret") else self.key.read_text(),
              "X-Dawney-Run-Id":RUN,
              "Content-Type":"application/json"}
        if headers:head.update(headers)
        try:
            payload=json.dumps(obj).encode() if obj is not None else None
            con.request(method,path,body=payload,headers=head)
            result=con.getresponse()
            raw=result.read()
            return result.status,json.loads(raw)
        finally:con.close()

    def arm(self,kind,sid=SID,branch=BRANCH,ttl=5000):
        status,obj=self.send("POST","/v1/control/arm",
                    {"kind":kind,"session_id":sid,"branch":branch,"ttl_ms":ttl})
        self.assertEqual(status,200,obj)
        return obj["control_id"]

    def save(self,cid,nonce=NONCE,actor=ACTOR,sid=SID,branch=BRANCH):
        return self.send("POST","/v1/clinical/save",
                    {"control_id":cid,"nonce":nonce,"actor":actor,
                     "session_id":sid,"branch":branch,"expected_revision":0,
                     "text":"synthetic nonpatient draft"})

    def receipt(self,nonce=NONCE,actor=ACTOR,sid=SID,branch=BRANCH):
        return self.send("GET","/v1/clinical/receipt?"+urlencode(
                 {"session_id":sid,"actor":actor,"branch":branch,"nonce":nonce}))

    def sql(self,query,args=()):
        # Independently opened connection, not the service connection or HTTP response.
        with sqlite3.connect(self.db) as con:
            return con.execute(query,args).fetchall()

    def test_true_commit_precedes_lost_ack_and_independent_readback(self):
        cid=self.arm("postcommit-loss")
        with self.assertRaises((http.client.RemoteDisconnected,
                                ConnectionResetError,BrokenPipeError)):
            self.save(cid)
        # Independently reopen the file after the response is lost.
        self.assertEqual(self.sql("SELECT nonce,revision FROM clinical"),
                         [(NONCE,1)])
        self.assertEqual(self.sql("SELECT count(*) FROM event WHERE kind='clinical-commit'"),
                         [(1,)])
        status,data=self.receipt()
        self.assertEqual(status,200)
        self.assertEqual(data["write_count"],1)
        self.assertEqual(data["revision"],1)
        self.assertEqual(data["run_id"],RUN)
        status,control=self.send("GET","/v1/control/state?control_id="+cid)
        self.assertEqual(control["state"],"consumed")

    def test_duplicate_write_not_repeated_after_ack_loss(self):
        cid=self.arm("postcommit-loss")
        with self.assertRaises(http.client.RemoteDisconnected):self.save(cid)
        other=self.arm("postcommit-loss")
        status,body=self.save(other)
        self.assertEqual((status,body["error"]),(409,"DUPLICATE_NONCE"))
        self.assertEqual(self.sql("SELECT count(*) FROM clinical"),[(1,)])
        self.assertEqual(self.sql("SELECT count(*) FROM event WHERE kind='clinical-commit'"),[(1,)])

    def test_consumed_control_replay_denied(self):
        cid=self.arm("postcommit-loss")
        with self.assertRaises(http.client.RemoteDisconnected):self.save(cid)
        status,data=self.save(cid,nonce="astra006-nonce-unique-0002")
        self.assertEqual((status,data["error"]),(409,"CONTROL_USED"))
        self.assertEqual(self.sql("SELECT count(*) FROM clinical"),[(1,)])

    def test_bad_control_actor_scope_denied_without_mutation(self):
        cid=self.arm("postcommit-loss")
        status,obj=self.save(cid,actor="other-actor")
        self.assertEqual((status,obj["error"]),(403,"ACTOR_SCOPE"))
        self.assertEqual(self.sql("SELECT count(*) FROM clinical"),[(0,)])

    def test_wrong_branch_denied_without_mutation(self):
        cid=self.arm("postcommit-loss")
        status,obj=self.save(cid,branch="cavite")
        self.assertEqual((status,obj["error"]),(403,"BRANCH_SCOPE"))
        self.assertEqual(self.sql("SELECT count(*) FROM clinical"),[(0,)])

    def test_expired_fault_refuses_without_write(self):
        cid=self.arm("postcommit-loss",ttl=1)
        time.sleep(0.03)
        status,obj=self.save(cid)
        self.assertEqual((status,obj["error"]),(409,"CONTROL_EXPIRED"))
        self.assertEqual(self.sql("SELECT count(*) FROM clinical"),[(0,)])

    def test_same_session_cannot_arm_two_controls(self):
        self.arm("postcommit-loss")
        status,obj=self.send("POST","/v1/control/arm",
                   {"kind":"held-read","session_id":SID,"branch":BRANCH,"ttl_ms":5000})
        self.assertEqual((status,obj["error"]),(409,"FAULT_ALREADY_ARMED"))

    def await_hold(self,cid):
        for _ in range(100):
            status,body=self.send("GET","/v1/control/state?control_id="+cid)
            if body["state"]=="held":return
            time.sleep(0.01)
        self.fail("held boundary not reached")

    def held(self,cid):
        return self.send("GET","/v1/clinical/held-read?"+urlencode(
                  {"session_id":SID,"branch":BRANCH,"control_id":cid}),timeout=4)

    def test_held_read_after_revoke_fails_closed(self):
        cid=self.arm("held-read")
        with concurrent.futures.ThreadPoolExecutor(max_workers=1) as pool:
            future=pool.submit(self.held,cid)
            self.await_hold(cid)
            status,trans=self.send("POST","/v1/session/transition",
                                  {"session_id":SID,"action":"revoke"})
            self.assertEqual(status,200)
            self.assertEqual(self.sql("SELECT active,epoch FROM session WHERE session_id=?",
                                      (SID,)),[(0,1)])
            status,_=self.send("POST","/v1/control/release",{"control_id":cid})
            self.assertEqual(status,200)
            status,body=future.result(timeout=3)
            self.assertEqual((status,body["error"]),(403,"SESSION_REVOKED"))
        self.assertEqual(self.sql("SELECT count(*) FROM event WHERE kind='held-read-released'"),[(0,)])

    def test_held_read_after_branch_switch_fails_closed(self):
        cid=self.arm("held-read")
        with concurrent.futures.ThreadPoolExecutor(max_workers=1) as pool:
            future=pool.submit(self.held,cid)
            self.await_hold(cid)
            status,_=self.send("POST","/v1/session/transition",
                               {"session_id":SID,"action":"switch-branch","branch":"cavite"})
            self.assertEqual(status,200)
            self.assertEqual(self.sql("SELECT branch,epoch FROM session WHERE session_id=?",
                                      (SID,)),[("cavite",1)])
            status,_=self.send("POST","/v1/control/release",{"control_id":cid})
            self.assertEqual(status,200)
            status,body=future.result(timeout=3)
            self.assertEqual((status,body["error"]),(403,"BRANCH_SCOPE"))
        self.assertEqual(self.sql("SELECT count(*) FROM event WHERE kind='held-read-released'"),[(0,)])

    def test_held_positive_same_actor_scope(self):
        cid=self.arm("held-read")
        with concurrent.futures.ThreadPoolExecutor(max_workers=1) as pool:
            future=pool.submit(self.held,cid)
            self.await_hold(cid)
            status,_=self.send("POST","/v1/control/release",{"control_id":cid})
            self.assertEqual(status,200)
            status,body=future.result(timeout=3)
            self.assertEqual(status,200)
            self.assertEqual(body["actor"],ACTOR)
            self.assertEqual(body["branch"],BRANCH)
        self.assertEqual(self.sql("SELECT count(*) FROM event WHERE kind='held-read-released'"),[(1,)])

    def test_expired_held_read_refuses_within_own_ttl(self):
        cid=self.arm("held-read",ttl=150)
        started=time.monotonic()
        status,body=self.held(cid)
        elapsed=time.monotonic()-started
        self.assertEqual((status,body["error"]),(409,"CONTROL_EXPIRED"))
        self.assertLess(elapsed,2.0)
        self.assertEqual(self.sql("SELECT count(*) FROM event WHERE kind='held-read-released'"),[(0,)])
        status,body=self.send("GET","/v1/control/state?control_id="+cid)
        self.assertEqual(body["state"],"consumed")
        status,body=self.send("POST","/v1/control/release",{"control_id":cid})
        self.assertEqual((status,body["error"]),(409,"NOT_HELD"))

    def test_hold_must_be_held_before_release(self):
        cid=self.arm("held-read")
        status,body=self.send("POST","/v1/control/release",{"control_id":cid})
        self.assertEqual((status,body["error"]),(409,"NOT_HELD"))

    def test_wrong_key_and_run_id_denied(self):
        status,body=self.send("GET","/v1/fixture/inventory",
                             headers={"X-Dawney-Fault-Key":"wrong"})
        self.assertEqual(status,403)
        status,body=self.send("GET","/v1/fixture/inventory",
                             headers={"X-Dawney-Run-Id":"different-run"})
        self.assertEqual(status,403)

    def test_double_cleanup_and_private_file_permissions(self):
        self.assertEqual(self.db.stat().st_mode & 0o777,0o600)
        self.assertEqual(self.key.stat().st_mode & 0o777,0o600)
        cid=self.arm("postcommit-loss",ttl=500)
        status,body=self.send("POST","/v1/fixture/cleanup",{})
        self.assertEqual((status,body["error"]),(409,"ARMED_CONTROL_ACTIVE"))
        time.sleep(0.65)
        status,body=self.send("POST","/v1/fixture/cleanup",{})
        self.assertEqual(status,200)
        self.assertEqual(body["residual"],{"session":0,"clinical":0,"control":0,"event":0})
        for table in ("session","clinical","control","event"):
            self.assertEqual(self.sql("SELECT count(*) FROM "+table),[(0,)])
        status,body=self.send("POST","/v1/fixture/cleanup",{})
        self.assertEqual(status,200)
        self.assertEqual(body["residual"],{"session":0,"clinical":0,"control":0,"event":0})

    def test_revoke_before_save_denies_commit(self):
        cid=self.arm("postcommit-loss")
        self.send("POST","/v1/session/transition",
                  {"session_id":SID,"action":"revoke"})
        status,obj=self.save(cid)
        self.assertEqual((status,obj["error"]),(403,"SESSION_REVOKED"))
        self.assertEqual(self.sql("SELECT count(*) FROM clinical"),[(0,)])

    def test_receipt_access_revoked_after_commit(self):
        cid=self.arm("postcommit-loss")
        with self.assertRaises(http.client.RemoteDisconnected):self.save(cid)
        self.send("POST","/v1/session/transition",
                  {"session_id":SID,"action":"revoke"})
        status,obj=self.receipt()
        self.assertEqual((status,obj["error"]),(403,"SESSION_REVOKED"))
        self.assertEqual(self.sql("SELECT count(*) FROM clinical"),[(1,)])

    def test_invalid_boolean_ttl_denied(self):
        status,obj=self.send("POST","/v1/control/arm",
                   {"kind":"postcommit-loss","session_id":SID,"branch":BRANCH,"ttl_ms":True})
        self.assertEqual((status,obj["error"]),(400,"FAULT_TTL"))

    def test_ambient_target_environment_denied(self):
        with patch.dict(os.environ,{"DATABASE_URL":"postgresql://host.invalid/db"}):
            with self.assertRaisesRegex(FaultError,"AMBIENT_CREDENTIAL_OR_TARGET"):
                ensure_environment()

    def test_loopback_target_only(self):
        self.assertEqual(self.srv.server_address[0],"127.0.0.1")
        status,obj=self.send("GET","/v1/fixture/inventory",headers={"Host":"evil.example"})
        self.assertEqual((status,obj["error"]),(403,"HOST_BOUND"))

if __name__=="__main__":
    unittest.main(verbosity=2)
