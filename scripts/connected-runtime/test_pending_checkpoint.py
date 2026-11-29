import base64
import copy
import json
from pathlib import Path
import socket
import signal
import tempfile
import time
import unittest
from unittest.mock import Mock, patch

from pending_checkpoint import PendingCheckpoint, observe, parse_frame, validate_snapshot

U="aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"
S="bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb"
B="cccccccc-cccc-4ccc-8ccc-cccccccccccc"
RUN="run-test"
EMAIL="applicant-run-test@example.test"

def frame(**overrides):
    claims={"sub":U,"role":"authenticated","session_id":S,"exp":int(time.time())+300}
    token="e30."+base64.urlsafe_b64encode(json.dumps(claims).encode()).decode().rstrip("=")+".sig"
    return (json.dumps(dict(version=1,runId=RUN,userId=U,accessToken=token)|overrides)+"\n").encode()

def state():
    return dict(users=[dict(id=U,email=EMAIL,role="authenticated",active=True)],sessions=1,
      requests=[dict(user_id=U,requested_branch_id=B,note="Synthetic run-test staff request",state="pending",revision=1,reviewed_by=None,reviewed_at=None)],
      events=[dict(actor_id=U,target_id=U,branch_id=B,action="request",old_state=None,new_state="pending",old_role=None,new_role=None,request_id=None)],
      roles=0,branches=0,grants=0,reviews=0)

def collector():
    c=Mock()
    c.p={"runId":RUN,"branchId":B,"accounts":{"applicant":{"email":EMAIL}}}
    c.baseline={"users":[]}
    c.rows.return_value=[state()]
    c.s.http.return_value=dict(id=U,email=EMAIL,role="authenticated",is_anonymous=False,email_confirmed_at="verified")
    c.s.rpc.side_effect=[dict(kind="my_staff_access",state="pending",role=None,branches=[]),dict(code="42501"),dict(code="42501")]
    return c

class PendingTests(unittest.TestCase):
    def test_observe_reads_same_bearer_and_two_snapshots(self):
        c=collector()
        self.assertEqual(observe(c,frame(),time.monotonic()+90),U)
        self.assertEqual(c.rows.call_count,2)
        self.assertEqual(c.s.http.call_args.args,("GET","/auth/v1/user"))
        token=c.s.http.call_args.kwargs["token"]
        self.assertEqual([x.args[0] for x in c.s.rpc.call_args_list],["get_my_staff_access","assert_staff_branch","list_staff_access_requests"])
        self.assertTrue(all(x.args[2]==token for x in c.s.rpc.call_args_list))
        self.assertTrue(all("is_active" not in x.args[0] for x in c.rows.call_args_list))

    def test_invalid_frames(self):
        for f in (frame(runId="other"),frame(version=True),frame(userId=B),frame(accessToken="bad"),
                  frame()+frame(),frame()[:-1],b'{"version":1,"version":1}\n',b"x"*16385):
            with self.subTest(frame_length=len(f)),self.assertRaises(Exception):
                parse_frame(f,RUN)

    def test_every_pending_invariant_refuses(self):
        cases=[("sessions",0),("roles",1),("branches",1),("grants",1),("reviews",1),("roles",False),
               ("users",[]),("requests",[]),("requests",state()["requests"]*2),("events",[]),("events",state()["events"]*2)]
        for key,val in cases:
            row=state();row[key]=val
            with self.subTest(key=key),self.assertRaises(RuntimeError):
                validate_snapshot(row,U,EMAIL,B,"Synthetic run-test staff request")
        for field,val in (("state","approved"),("revision",True),("revision",2),("reviewed_by",B),("reviewed_at","now"),("note","other"),("requested_branch_id",S),("user_id",S)):
            row=state();row["requests"][0][field]=val
            with self.subTest(field=field),self.assertRaises(RuntimeError):
                validate_snapshot(row,U,EMAIL,B,"Synthetic run-test staff request")
        for field,val in (("actor_id",S),("target_id",S),("branch_id",S),("action","approve"),("new_state","approved"),("new_role","receptionist"),("request_id",S),("old_state","pending")):
            row=state();row["events"][0][field]=val
            with self.subTest(event=field),self.assertRaises(RuntimeError):
                validate_snapshot(row,U,EMAIL,B,"Synthetic run-test staff request")

    def test_changed_state_between_reads(self):
        c=collector();changed=state();changed["roles"]=1
        c.rows.side_effect=[[state()],[changed]]
        with self.assertRaises(RuntimeError):
            observe(c,frame(),time.monotonic()+90)

    def test_wrong_auth_status_denial_and_baseline(self):
        for field,value in (("id",B),("email","wrong"),("is_anonymous",True),("role","anon"),("email_confirmed_at",None)):
            c=collector();c.s.http.return_value[field]=value
            with self.subTest(field=field),self.assertRaises(RuntimeError):
                observe(c,frame(),time.monotonic()+90)
        for responses in ([dict(kind="my_staff_access",state="pending",role="receptionist",branches=[])],
                          [dict(kind="my_staff_access",state="pending",role=None,branches=[]),dict(code="PGRST301")],
                          [dict(kind="my_staff_access",state="pending",role=None,branches=[]),dict(code="42501"),{}]):
            c=collector();c.s.rpc.side_effect=responses
            with self.assertRaises(RuntimeError):
                observe(c,frame(),time.monotonic()+90)
        c=collector();c.baseline={"users":[{"email":EMAIL}]}
        with self.assertRaises(RuntimeError):observe(c,frame(),time.monotonic()+90)

    def test_deadline(self):
        c=collector()
        with self.assertRaises(RuntimeError):observe(c,frame(),0)
        c.rows.assert_not_called()

    def test_held_read_is_interrupted_at_overall_deadline(self):
        for held in ("sql","http","final-sql"):
            with self.subTest(held=held),tempfile.TemporaryDirectory() as d:
                c=collector()
                def slow(*_args,**_kwargs):
                    time.sleep(10)
                    return [state()]
                if held=="sql":c.rows.side_effect=slow
                elif held=="http":c.s.http.side_effect=slow
                else:c.rows.side_effect=[[state()]]  # replaced below with held final snapshot
                if held=="final-sql":
                    snapshots=iter(([state()],None))
                    c.rows.side_effect=lambda *_a,**_k: next(snapshots) or slow()
                gate=PendingCheckpoint(Path(d),c)
                try:
                    with socket.socket(socket.AF_UNIX) as client:
                        client.connect(str(gate.path));client.sendall(frame());client.shutdown(socket.SHUT_WR)
                        start=time.monotonic()
                        with self.assertRaisesRegex(RuntimeError,"pending checkpoint failed"):
                            gate.poll(start+.12)
                        self.assertLess(time.monotonic()-start,2)
                        self.assertEqual(client.recv(16),b"")
                    self.assertIsNone(gate.verified_user)
                    self.assertTrue(gate.attempted)
                    self.assertEqual(signal.getitimer(signal.ITIMER_REAL),(0.0,0.0))
                finally:gate.close()
                self.assertFalse(gate.path.exists())

    def test_socket_one_shot_and_private_ack(self):
        with tempfile.TemporaryDirectory() as d:
            c=collector();gate=PendingCheckpoint(Path(d),c)
            try:
                self.assertIsNone(gate.verified_user)
                gate.poll()
                self.assertIsNone(gate.verified_user)
                self.assertEqual(gate.path.stat().st_mode & 0o777,0o600)
                with socket.socket(socket.AF_UNIX) as client:
                    client.connect(str(gate.path));client.sendall(frame());client.shutdown(socket.SHUT_WR)
                    gate.poll()
                    self.assertEqual(client.recv(16),b"OK\n")
                self.assertEqual(gate.verified_user,U)
                gate.poll()
                self.assertEqual(c.rows.call_count,2)
                with socket.socket(socket.AF_UNIX) as client:
                    with self.assertRaises(OSError):client.connect(str(gate.path))
            finally:gate.close()

    def test_bad_frame_consumes_without_ack(self):
        with tempfile.TemporaryDirectory() as d:
            c=collector();gate=PendingCheckpoint(Path(d),c)
            try:
                with socket.socket(socket.AF_UNIX) as client:
                    client.connect(str(gate.path));client.sendall(frame(runId="wrong"));client.shutdown(socket.SHUT_WR)
                    with self.assertRaisesRegex(RuntimeError,"pending checkpoint failed"):gate.poll()
                    self.assertEqual(client.recv(16),b"")
                self.assertIsNone(gate.verified_user)
                gate.poll()
                c.rows.assert_not_called()
            finally:gate.close()

if __name__=="__main__":unittest.main()
