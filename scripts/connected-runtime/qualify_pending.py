"""Actual disposable qualification of the same host and Node IPC. No connected runner."""
import json
import os
from pathlib import Path
import secrets
import subprocess
import time
from receipts import Collector, namespace_pids, quiesce, stop_process
from pending_checkpoint import PendingCheckpoint

def qualify_pending(s,p,b,cloud,work,prefix,isolated_node,host_mail_check):
    run_id="qual-"+secrets.token_hex(6)
    email="applicant-"+run_id+"@example.test"
    account={"email":email,"password":secrets.token_urlsafe(30)+"Aa1!"}
    qp=dict(p,runId=run_id,accounts=dict(p["accounts"],applicant=account))
    c=Collector(s,qp,b)
    c.baseline={"users":c.rows("select email from auth.users where email="+c.roles["applicant"])}
    b.require(not c.baseline["users"],"qualification actor not fresh")
    # Actual Auth signup and real delivered OTP; no direct DB actor creation.
    result=s.http("POST","/auth/v1/signup",body=account,expected=(200,201))
    b.require(not result.get("access_token"),"qualification signup unexpectedly confirmed")
    host_mail_check()
    scratch=work/"qualification-mail.json"
    scratch.write_text(json.dumps({"runId":run_id}))
    import re
    output=isolated_node(prefix,cloud,["otp",str(cloud),str(scratch),email],timeout=60)
    codes=[line for line in output.splitlines() if re.fullmatch(r"[0-9]{6,8}",line)]
    b.require(len(codes)==1,"qualification OTP missing")
    s.http("POST","/auth/v1/verify",body={"email":email,"token":codes[0],"type":"signup"})
    scratch.unlink()
    # This private file contains only fixture credentials, NEVER a bearer.
    packet=work/"qualification.json"
    packet.write_text(json.dumps({"runId":run_id,"account":account,"branchId":p["branchId"],
                                  "publishableKey":p["publishableKey"]}))
    b.require(packet.stat().st_mode&0o777==0o600,"qualification packet mode")
    baseline=namespace_pids(b)
    b.require(len(baseline)==1,"qualification namespace baseline")
    try:
        for mode in ("positive","wrong-run","malformed","silent"):
            directory=work/("q-"+mode);directory.mkdir(mode=0o700)
            gate=PendingCheckpoint(directory,c)
            proc=None
            try:
                args=prefix+["node",str(Path(__file__).with_name("probe.mjs")),"pending-"+mode,
                             str(cloud),str(packet),str(gate.path)]
                # Never publish child stdout/stderr: only fixed host verdicts.
                proc=subprocess.Popen(args,cwd=cloud,env=b.ENV,stdout=subprocess.DEVNULL,
                                      stderr=subprocess.DEVNULL,start_new_session=True)
                until=time.monotonic()+120
                refused=False
                while proc.poll() is None:
                    b.require(time.monotonic()<until,"qualification process timeout")
                    try:gate.poll(until)
                    except RuntimeError:refused=True
                    time.sleep(.1)
                b.require(proc.returncode==0,"qualification client refused expected result")
                if mode=="positive":
                    b.require(gate.verified_user is not None and not refused,"genuine checkpoint not verified")
                    # A second connection must be refused by the consumed socket.
                    b.require(gate.attempted,"checkpoint did not consume first frame")
                    b.mark("actual cross-namespace Chromium Auth, pending RPC, private IPC, SQL/own-status/denial and replay refusal")
                else:
                    b.require(refused and gate.attempted and gate.verified_user is None,"negative checkpoint accepted or not exercised")
                    b.mark("actual cross-namespace checkpoint refusal: "+mode)
            finally:
                gate.close()
                if proc is not None and proc.poll() is None:stop_process(proc)
                b.require(quiesce(b,baseline),"qualification browser descendants not quiescent")
        # Qualification actor is separate and never used in the real baseline.
        b.require(c.rows("select count(*) as count from public.staff_access_requests where user_id in (select id from auth.users where email="+c.roles["applicant"]+")")==[{"count":1}],"qualification request multiplicity")
        b.mark("qualification actor has one actual request; no connected applicant mutation")
    finally:
        packet.unlink(missing_ok=True)
