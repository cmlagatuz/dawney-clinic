"""Disposable negative fixture setup and real read-only checkpoint qualification.

All direct fixture changes below are confined to exact run-bound synthetic
actors inside the already isolated disposable stack. Neither browser checkpoint
nor host observer mutates SQL. No bearer leaves memory.
"""
import json
import os
from pathlib import Path
import re
import secrets
import subprocess
import time
from receipts import Collector, namespace_pids, quiesce, stop_process
from pending_checkpoint import PendingCheckpoint, canonical_uuid

def signup_fixture(s,b,work,cloud,prefix,isolated_node,host_mail_check,run_id,label):
    email=label+"-"+run_id+"@example.test"
    account={"email":email,"password":secrets.token_urlsafe(30)+"Aa1!"}
    b.require(s.sql("select count(*) from auth.users where email='"+email+"';")=="0","qualification identity not fresh")
    result=s.http("POST","/auth/v1/signup",body=account,expected=(200,201))
    b.require(not result.get("access_token"),"qualification signup unexpectedly confirmed")
    host_mail_check()
    scratch=work/(label+"-qualification-mail.json")
    try:
        scratch.write_text(json.dumps({"runId":run_id}))
        output=isolated_node(prefix,cloud,["otp",str(cloud),str(scratch),email],timeout=60)
        codes=[line for line in output.splitlines() if re.fullmatch(r"[0-9]{6,8}",line)]
        b.require(len(codes)==1,"qualification OTP missing")
        s.http("POST","/auth/v1/verify",body={"email":email,"token":codes[0],"type":"signup"})
    finally:scratch.unlink(missing_ok=True)
    uid=canonical_uuid(s.sql("select id from auth.users where email='"+email+"';"))
    return account,uid

def qualify_pending(s,p,b,cloud,work,prefix,isolated_node,host_mail_check):
    run_id="qual-"+secrets.token_hex(6)
    account,uid=signup_fixture(s,b,work,cloud,prefix,isolated_node,host_mail_check,run_id,"applicant")
    wrong,wrong_uid=signup_fixture(s,b,work,cloud,prefix,isolated_node,host_mail_check,run_id,"wrong")
    b.require(uid!=wrong_uid,"qualification actor collision")
    u="'"+uid+"'"
    branch="'"+canonical_uuid(p["branchId"])+"'"
    qp=dict(p,runId=run_id,accounts=dict(p["accounts"],applicant=account))
    c=Collector(s,qp,b)
    c.baseline={"users":[]}
    packet=work/"qualification.json"
    packet.write_text(json.dumps({"runId":run_id,"account":account,"wrongAccount":wrong,
                                  "branchId":p["branchId"],"publishableKey":p["publishableKey"]}))
    b.require(packet.stat().st_mode&0o777==0o600,"qualification packet mode")
    baseline=namespace_pids(b)
    b.require(len(baseline)==1,"qualification namespace baseline")
    variants=("positive","wrong-run","malformed","silent","expired-session","deleted-session",
              "wrong-actor","missing-evidence","contradictory-evidence","wrong-revision","wrong-state","inactive-grant")
    try:
        for mode in variants:
            directory=work/("q-"+mode);directory.mkdir(mode=0o700)
            # Short socket path; child readiness files contain only UUIDs, not tokens.
            ready=directory/"ready";proceed=directory/"proceed"
            if mode=="wrong-revision":
                s.sql("update public.staff_access_requests set revision=2 where user_id="+u+";")
                b.require(s.sql("select revision from public.staff_access_requests where user_id="+u+";")=="2","revision fixture")
            elif mode=="wrong-state":
                s.sql("update public.staff_access_requests set revision=1,state='rejected' where user_id="+u+";")
                b.require(s.sql("select state from public.staff_access_requests where user_id="+u+";")=="rejected","state fixture")
            elif mode=="inactive-grant":
                s.sql("update public.staff_access_requests set state='pending',revision=1 where user_id="+u+";"
                      "insert into public.staff_memberships(user_id,role,is_active) values("+u+",'receptionist',false);"
                      "insert into public.staff_branch_memberships(user_id,branch_id,role,is_active) values("+u+","+branch+",'receptionist',false);")
                b.require(s.sql("select count(*) from public.staff_memberships where user_id="+u+" and not is_active;")=="1","inactive global fixture")
                b.require(s.sql("select count(*) from public.staff_branch_memberships where user_id="+u+" and not is_active;")=="1","inactive branch fixture")
            elif mode=="missing-evidence":c.baseline=None
            elif mode=="contradictory-evidence":c.baseline={"users":[{"email":account["email"]}]}
            gate=PendingCheckpoint(directory,c)
            proc=None;refused=False;cleanup_ok=False;fixture_ready=False
            try:
                args=prefix+["node",str(Path(__file__).with_name("probe.mjs")),"pending-"+mode,
                             str(cloud),str(packet),str(gate.path)]
                proc=subprocess.Popen(args,cwd=cloud,env=b.ENV,stdout=subprocess.DEVNULL,
                                      stderr=subprocess.DEVNULL,start_new_session=True)
                until=time.monotonic()+120
                while proc.poll() is None:
                    b.require(time.monotonic()<until,"qualification process timeout")
                    if mode=="expired-session" and ready.exists() and not fixture_ready:
                        b.require(ready.is_file() and not ready.is_symlink() and ready.stat().st_size<=100,"invalid fixture readiness")
                        sid=canonical_uuid(ready.read_text())
                        where=" where id='"+sid+"' and user_id="+u
                        b.require(s.sql("select count(*) from auth.sessions"+where+";")=="1","live fixture session missing")
                        s.sql("update auth.sessions set not_after=now()-interval '1 minute'"+where+";")
                        b.require(s.sql("select count(*) from auth.sessions"+where+" and not_after<now();")=="1","expired fixture session missing")
                        proceed.touch(mode=0o600,exist_ok=False);fixture_ready=True
                    try:gate.poll(until)
                    except RuntimeError:refused=True
                    time.sleep(.05)
                b.require(proc.returncode==0,"qualification client refused expected result")
                if mode=="positive":
                    b.require(gate.verified_user==uid and not refused and gate.attempted,"genuine checkpoint not verified")
                    b.mark("actual cross-namespace Chromium Auth, pending RPC, private IPC, SQL/own-status/denial and replay refusal")
                else:
                    b.require(refused and gate.attempted and gate.verified_user is None,"negative checkpoint accepted or not exercised")
                    if mode=="expired-session":b.require(fixture_ready,"expired-session setup not reached")
                    if mode=="deleted-session":
                        sid=canonical_uuid(ready.read_text())
                        b.require(s.sql("select count(*) from auth.sessions where id='"+sid+"' and user_id="+u+";")=="0","deleted session still exists")
                    b.mark("actual cross-namespace checkpoint refusal: "+mode)
            finally:
                try:
                    gate.close()
                    cleanup_ok=not os.path.lexists(gate.path)
                finally:
                    if proc is not None and proc.poll() is None:stop_process(proc)
                    b.require(quiesce(b,baseline),"qualification browser descendants not quiescent")
                b.require(cleanup_ok,"qualification checkpoint socket cleanup failed")
                c.baseline={"users":[]}
            # All corruption fixtures deliberately survive only inside the disposable stack.
        b.require(c.rows("select count(*) as count from public.staff_access_requests where user_id="+u)==[{"count":1}],"qualification request multiplicity")
        # Real filesystem replacement refusal and actual namespace false-baseline control.
        directory=work/"q-cleanup";directory.mkdir(mode=0o700)
        gate=PendingCheckpoint(directory,c);original=directory/"original.sock"
        gate.path.rename(original);gate.path.write_text("synthetic replacement")
        try:
            try:gate.close()
            except RuntimeError:pass
            else:raise RuntimeError("replacement socket cleanup accepted")
            b.require(gate.verified_user is None and gate.path.is_file(),"cleanup failure promoted")
        finally:
            gate.path.unlink(missing_ok=True)
            original.unlink(missing_ok=True)
        try:quiesce(b,baseline|{2147483647})
        except RuntimeError:pass
        else:raise RuntimeError("false namespace baseline accepted")
        b.require(quiesce(b,baseline),"qualification final namespace not quiescent")
        b.mark("actual socket replacement cleanup refusal and missing-relay quiescence refusal")
        b.mark("qualification actor has one actual request; no connected applicant mutation")
    finally:packet.unlink(missing_ok=True)
