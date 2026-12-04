"""ASTRA-007 real-API fault boundary for an OWNER-APPROVED isolated stack only.

Never invokes the connected browser runner. No SQL migrations or hosted targets.
Unlike ASTRA-006's SQLite fixture, mutations are exclusively the existing
PostgREST RPC and independent PostgreSQL 17 Auth/clinical journal.
"""
import argparse
import hashlib
import hmac
import http.client
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
import os
from pathlib import Path
import re
import secrets
import socket
import subprocess
import threading
import time
from urllib.parse import urlsplit

UUID=re.compile(r"[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\Z",re.I)
RUN=re.compile(r"[a-z0-9-]{8,32}\Z")
SHA=re.compile(r"[0-9a-f]{40}\Z")
TOKEN=re.compile(r"[a-f0-9]{32}\Z")
# PostgreSQL audit event_id is bigint GENERATED AS IDENTITY, not UUID.
# Canonical positive signed-64-bit decimal text only.
AUDIT_DECIMAL=re.compile(r"[1-9][0-9]{0,18}\\Z")
def audit_id(value):
    return type(value) is str and bool(AUDIT_DECIMAL.fullmatch(value)) and int(value)<=9223372036854775807
POSTCOMMIT="/rest/v1/rpc/save_staff_clinical_encounter_draft"
READ="/rest/v1/rpc/read_staff_patient_chart"
RECONCILE="/rest/v1/rpc/reconcile_staff_clinical_draft"
MAX_TTL=15
MAX_BODY=8192
MAX_RELAY_BODY=2*1024*1024
ALIAS_ORIGIN='http://127.0.0.1:4173'
FORBIDDEN=("SUPABASE_URL","SUPABASE_SERVICE_ROLE_KEY","SUPABASE_ACCESS_TOKEN",
           "DATABASE_URL","VITE_SUPABASE_URL","PGHOST","PGPASSWORD","PGSERVICE",
           "PGDATABASE","HTTP_PROXY","HTTPS_PROXY","ALL_PROXY","http_proxy","https_proxy")
class Blocked(Exception):
    def __init__(self,code,reason):
        self.code,self.reason=code,reason
        super().__init__(reason)

def guard(ok,code,reason):
    if not ok:raise Blocked(code,reason)

def uid(x):
    return type(x) is str and bool(UUID.fullmatch(x))

def private_file(path,exist=True):
    p=Path(path)
    guard(p.is_absolute() and not p.is_symlink() and p.parent.exists()
          and not p.parent.is_symlink() and p.parent.stat().st_mode&0o077==0,
          400,"PRIVATE_DIRECTORY_REQUIRED")
    guard(not exist or (p.is_file() and not p.is_symlink() and p.stat().st_mode&0o077==0),
          400,"PRIVATE_FILE_REQUIRED")
    return p

def strict_json(raw):
    def unique(pairs):
        result={}
        for k,v in pairs:
            guard(k not in result,400,"DUPLICATE_KEY")
            result[k]=v
        return result
    try:return json.loads(raw,object_pairs_hook=unique,
                          parse_constant=lambda v:(_ for _ in ()).throw(ValueError(v)))
    except (ValueError,UnicodeError,TypeError):raise Blocked(400,"INVALID_JSON") from None

def clean_environment():
    guard(not any(os.environ.get(x) for x in FORBIDDEN)
          and not any(x.startswith("SUPABASE_") or x.startswith("VITE_SUPABASE_")
                      for x in os.environ),400,"AMBIENT_PROVIDER_OR_PROXY")
    return True

def jwt_claims_untrusted(auth):
    """For correlation only; authorization is always verified by upstream RPC."""
    import base64
    guard(type(auth) is str and auth.startswith("Bearer ") and len(auth)<5000,403,"BEARER_REQUIRED")
    parts=auth[7:].split(".")
    guard(len(parts)==3,403,"JWT_FORMAT")
    try:
        raw=base64.urlsafe_b64decode(parts[1]+"="*((-len(parts[1]))%4))
        obj=strict_json(raw)
    except (ValueError,Blocked):
        raise Blocked(403,"JWT_FORMAT") from None
    guard(type(obj) is dict and uid(obj.get("sub")) and uid(obj.get("session_id")),
          403,"JWT_SCOPE")
    return obj

class PgAuthority:
    """Independent psql through fixed loopback and private pgpass; no connection URL."""
    def __init__(self,pgpass,dbname):
        self.pgpass=private_file(pgpass)
        guard(dbname=="dawney_fault_isolated",400,"PG_DATABASE_TARGET")
        self.dbname=dbname
    def query(self,sql):
        env={"PATH":os.environ.get("PATH","/usr/bin:/bin"),
             "HOME":"/nonexistent","PGPASSFILE":str(self.pgpass),
             "PGCONNECT_TIMEOUT":"3"}
        cmd=["psql","-X","-q","-A","-t","-v","ON_ERROR_STOP=1",
             "-h","127.0.0.1","-p","5432","-U","postgres","-d",self.dbname,"-c",sql]
        try:
            result=subprocess.run(cmd,env=env,capture_output=True,text=True,timeout=5,check=True)
            return strict_json(result.stdout.strip())
        except (subprocess.TimeoutExpired,subprocess.CalledProcessError,OSError,Blocked):
            raise Blocked(503,"INDEPENDENT_PG_UNAVAILABLE") from None
    def journal(self,identity):
        a,b,p,r,n=[identity[x] for x in ("actorId","branchId","petId","appointmentId","requestId")]
        guard(all(uid(x) for x in (a,b,p,r,n)),400,"JOURNAL_UUID")
        return self.query(f"""select json_build_object(
          'writeCount',(select count(*) from clinic_private.clinical_draft_requests
              where actor_id='{a}' and branch_id='{b}' and pet_id='{p}'
               and appointment_id='{r}' and request_id='{n}'),
          'auditCount',(select count(*) from clinic_private.clinical_draft_audit
              where actor_id='{a}' and branch_id='{b}' and pet_id='{p}'
               and appointment_id='{r}' and request_id='{n}'),
          'revision',(select max(revision) from clinic_private.clinical_draft_audit
              where actor_id='{a}' and branch_id='{b}' and pet_id='{p}'
               and appointment_id='{r}' and request_id='{n}'),
          'draftId',(select draft_id::text from clinic_private.clinical_draft_audit
              where actor_id='{a}' and branch_id='{b}' and pet_id='{p}'
               and appointment_id='{r}' and request_id='{n}'),
          'receiptId',(select event_id::text from clinic_private.clinical_draft_audit
              where actor_id='{a}' and branch_id='{b}' and pet_id='{p}'
               and appointment_id='{r}' and request_id='{n}'))""")
    def nonce_usage(self,actor,nonce):
        # Writer's idempotency uniqueness is (actor_id, request_id), NOT
        # branch-scoped. A preflight limited to branch could miss cached writes.
        guard(uid(actor) and uid(nonce),400,"NONCE_UUID")
        return self.query(f"""select json_build_object(
          'requestCount',(select count(*) from clinic_private.clinical_draft_requests
                         where actor_id='{actor}' and request_id='{nonce}'),
          'auditCount',(select count(*) from clinic_private.clinical_draft_audit
                         where actor_id='{actor}' and request_id='{nonce}'))""")
    @staticmethod
    def nonce_unused(row):
        return (type(row) is dict and type(row.get("requestCount")) is int
                and type(row.get("auditCount")) is int
                and row["requestCount"]==0 and row["auditCount"]==0)
    def session_live(self,actor,session):
        guard(uid(actor) and uid(session),400,"SESSION_UUID")
        obj=self.query(f"""select json_build_object('live',exists(
            select 1 from auth.sessions s join auth.users u on u.id=s.user_id
            where s.id='{session}' and s.user_id='{actor}'
              and u.deleted_at is null
              and (u.banned_until is null or u.banned_until<=clock_timestamp())))""")
        return obj.get("live") is True
    def revoke(self,actor,session):
        guard(uid(actor) and uid(session),400,"SESSION_UUID")
        # Auth session removal is a real isolated PG transaction, not a JWT edit.
        obj=self.query(f"""with removed as (
           delete from auth.sessions where id='{session}' and user_id='{actor}'
           returning id)
           select json_build_object('revokedCount',(select count(*) from removed))""")
        guard(obj=={"revokedCount":1},409,"SESSION_REVOKE_NOT_PROVEN")
        guard(not self.session_live(actor,session),503,"SESSION_REVOKE_NOT_COMMITTED")
        return {"revokedCount":1,"remaining":0}
    def branch_revoke(self,actor,branch):
        guard(uid(actor) and uid(branch),400,"BRANCH_UUID")
        obj=self.query(f"""with revoked as (
           update public.staff_branch_memberships set is_active=false
           where user_id='{actor}' and branch_id='{branch}' and is_active=true
             and role='veterinarian' returning user_id)
           select json_build_object('revokedCount',(select count(*) from revoked))""")
        guard(obj=={"revokedCount":1},409,"BRANCH_REVOKE_NOT_PROVEN")
        guard(self.branch_inactive(actor,branch),503,"BRANCH_REVOKE_NOT_COMMITTED")
        return {"revokedCount":1,"remaining":0}
    def inspect_stack(self):
        # Read-only physical 23-version, Auth, Storage and RPC check. Exact
        # version order comes from independently pinned source migration ledger.
        ledger=Path(__file__).resolve().parents[3]/"docs/RC2_MIGRATION_BLOBS.tsv"
        lines=[line.split(chr(9)) for line in ledger.read_text().splitlines()
               if line and not line.startswith("#")]
        guard(len(lines)==23,409,"SOURCE_MIGRATION_LEDGER")
        versions=[row[3].split("/")[-1].split("_",1)[0] for row in lines]
        guard(len(set(versions))==23,409,"SOURCE_MIGRATION_DUPLICATE")
        result=self.query("""select json_build_object(
           'pgMajor',current_setting('server_version_num')::int/10000,
           'versions',(select coalesce(json_agg(version order by version),'[]'::json)
                       from supabase_migrations.schema_migrations),
           'auth',to_regclass('auth.sessions') is not null,
           'storage',to_regclass('storage.objects') is not null,
           'writer',to_regprocedure('public.save_staff_clinical_encounter_draft(uuid,uuid,uuid,uuid,integer,text,text,text,text)') is not null,
           'receipt',to_regprocedure('public.reconcile_staff_clinical_draft(uuid,uuid,uuid,uuid,integer)') is not null)""")
        guard(result.get("pgMajor")==17 and result.get("versions")==versions
              and all(result.get(k) is True for k in ("auth","storage","writer","receipt")),
              409,"REAL_STACK_NOT_23_MIGRATION_QUALIFIED")
        return {"pgMajor":17,"migrationCount":23,"verified":True}
    def branch_inactive(self,actor,branch):
        guard(uid(actor) and uid(branch),400,"BRANCH_UUID")
        result=self.query(f"""select json_build_object('inactive',not exists(
          select 1 from public.staff_branch_memberships
          where user_id='{actor}' and branch_id='{branch}' and is_active=true))""")
        return result.get("inactive") is True
    def appointment_exists(self,identity):
        b,p,a=[identity[x] for x in ("branchId","petId","appointmentId")]
        guard(all(uid(x) for x in (b,p,a)),400,"APPOINTMENT_UUID")
        result=self.query(f"""select json_build_object('exists',exists(
            select 1 from public.appointments where id='{a}' and branch_id='{b}' and pet_id='{p}'))""")
        return result.get("exists") is True

class LocalPostgrest:
    def __init__(self,port=54321):
        guard(type(port) is int and port==54321,400,"UPSTREAM_PORT")
        self.port=port
    def request(self,path,body,auth,apikey):
        guard(path in (POSTCOMMIT,READ,RECONCILE),400,"RPC_ALLOWLIST")
        conn=http.client.HTTPConnection("127.0.0.1",self.port,timeout=5)
        try:
            conn.request("POST",path,body=body,headers={
                "Authorization":auth,"apikey":apikey,"Content-Type":"application/json",
                "Accept":"application/json"})
            res=conn.getresponse()
            return res.status,res.read(MAX_BODY+1)
        except (OSError,TimeoutError):
            raise Blocked(503,"ISOLATED_POSTGREST_UNAVAILABLE") from None
        finally:conn.close()

    def relay(self,method,path,body,headers):
        # Generic Supabase API traffic passes only to fixed LOCAL Kong. This
        # includes actual local GoTrue and Storage; never a caller URL.
        guard(type(path) is str and path.startswith(("/auth/v1/","/rest/v1/","/storage/v1/"))
              and not path.startswith(("/auth/v1/admin","/storage/v1/admin"))
              and "//" not in path,403,"RELAY_PATH_DENIED")
        guard(method in ("GET","POST","PATCH","PUT","DELETE","OPTIONS"),
              405,"RELAY_METHOD")
        guard(len(body)<=MAX_RELAY_BODY,413,"RELAY_BODY_LIMIT")
        auth=headers.get("Authorization","")
        apikey=headers.get("apikey","")
        guard("service_role" not in auth and "sb_secret_" not in auth
              and "service_role" not in apikey and "sb_secret_" not in apikey,
              403,"PRIVILEGED_KEY_DENIED")
        allow=("Authorization","apikey","Content-Type","Accept","Prefer",
               "Range","Content-Range","X-Client-Info","X-Supabase-Api-Version")
        outgoing={k:headers[k] for k in allow if k in headers}
        conn=http.client.HTTPConnection("127.0.0.1",self.port,timeout=5)
        try:
            conn.request(method,path,body=body or None,headers=outgoing)
            response=conn.getresponse()
            payload=response.read(MAX_RELAY_BODY+1)
            guard(len(payload)<=MAX_RELAY_BODY,502,"UPSTREAM_RESPONSE_TOO_LARGE")
            selected={k:v for k,v in response.getheaders()
                      if k.lower() in ("content-type","content-range","location",
                                       "etag","accept-ranges","x-total-count")}
            guard(response.status<300 or "location" not in selected,
                  502,"UPSTREAM_REDIRECT_REFUSED")
            return response.status,payload,selected
        except (OSError,TimeoutError):
            raise Blocked(503,"ISOLATED_API_UNAVAILABLE") from None
        finally:conn.close()

class FaultBridge:
    def __init__(self,run_id,pg,http,publishable_key,custody_dir,source_sha):
        guard(type(run_id) is str and RUN.fullmatch(run_id),400,"RUN_ID")
        guard(type(source_sha) is str and SHA.fullmatch(source_sha),400,"SOURCE_SHA")
        guard(type(publishable_key) is str and publishable_key.startswith("sb_publishable_"),
              400,"LOCAL_PUBLISHABLE_KEY")
        self.run_id,self.pg,self.http,self.key,self.source_sha=run_id,pg,http,publishable_key,source_sha
        self.root=private_file(custody_dir,exist=False)
        guard(self.root.is_dir() and self.root.stat().st_mode&0o077==0,400,"CUSTODY_DIR")
        self.controls={}
        # Reservation lives for the entire run, including consumed and expired
        # controls. Never let one actor/nonce claim two fault occurrences.
        self.reserved=set()
        self.lock=threading.RLock()
    def arm(self,kind,identity,ttl):
        guard(kind in ("postcommit-loss","held-read"),400,"CONTROL_KIND")
        guard(type(ttl) is int and 1<=ttl<=MAX_TTL,400,"CONTROL_TTL")
        required=("actorId","sessionId","branchId","petId","appointmentId","requestId")
        guard(type(identity) is dict and all(uid(identity.get(k)) for k in required)
              and type(identity.get("beforeRevision")) is int
              and 0<=identity["beforeRevision"]<2147483647,400,"CONTROL_IDENTITY")
        guard(self.pg.session_live(identity["actorId"],identity["sessionId"]),
              403,"REAL_SESSION_NOT_LIVE")
        with self.lock:
            guard(not any(c["state"] in ("armed","held","dispatching")
                          and c["expires"]>time.monotonic()
                          and c["identity"]["sessionId"]==identity["sessionId"]
                          for c in self.controls.values()),409,"OVERLAPPING_CONTROL")
            key=(identity["actorId"],identity["requestId"])
            guard(key not in self.reserved,409,"REQUEST_ALREADY_RESERVED")
            # Pre-arm independent authoritative journal query: no old cached
            # success may be disguised as a newly committed fault occurrence.
            if kind=="postcommit-loss":
                usage=self.pg.nonce_usage(*key)
                guard(self.pg.nonce_unused(usage),409,"REQUEST_ALREADY_COMMITTED")
                row=self.pg.journal(identity)
                guard(self.journal_absent(row),409,"REQUEST_ALREADY_COMMITTED")
                # Durable per-actor/request reservation survives process crash,
                # restart and overlapping fault processes sharing custody.
                digest=hashlib.sha256((key[0]+":"+key[1]).encode()).hexdigest()
                reservation=self.root/("reserved-"+digest)
                try:
                    fd=os.open(reservation,os.O_WRONLY|os.O_CREAT|os.O_EXCL,0o600)
                except FileExistsError:
                    raise Blocked(409,"REQUEST_ALREADY_RESERVED") from None
                with os.fdopen(fd,"w") as handle:
                    handle.write(self.run_id)
                    handle.flush();os.fsync(handle.fileno())
                dirfd=os.open(self.root,os.O_RDONLY)
                try:os.fsync(dirfd)
                finally:os.close(dirfd)
            control=secrets.token_hex(16)
            self.reserved.add(key)
            self.controls[control]={"kind":kind,"identity":identity.copy(),
                "expires":time.monotonic()+ttl,"state":"armed",
                "gate":threading.Event(),"transition":None,
                "baselineAbsent":kind=="postcommit-loss","faultRecorded":False}
            return {"controlId":control,"requestId":identity["requestId"],
                    "lifetimeSeconds":ttl,"runId":self.run_id}
    @staticmethod
    def journal_absent(row):
        # Authoritative negative requires both zero counts and all nullable
        # journal identity columns absent. Malformed/unknown is NOT zero.
        return (type(row) is dict and type(row.get("writeCount")) is int
                and type(row.get("auditCount")) is int
                and row["writeCount"]==0 and row["auditCount"]==0
                and row.get("revision") is None and row.get("draftId") is None
                and row.get("receiptId") is None)
    def get(self,control,kind,states):
        guard(type(control) is str and TOKEN.fullmatch(control),400,"CONTROL_ID")
        with self.lock:
            c=self.controls.get(control)
            guard(c is not None and c["kind"]==kind,404,"CONTROL_MISSING")
            guard(c["state"] in states,409,"CONTROL_USED")
            guard(time.monotonic()<c["expires"],409,"CONTROL_EXPIRED")
            return c
    def bind(self,c,raw,auth):
        claims=jwt_claims_untrusted(auth)
        i=c["identity"]
        guard(claims["sub"]==i["actorId"] and claims["session_id"]==i["sessionId"],
              403,"TOKEN_ACTOR_MISMATCH")
        data=strict_json(raw)
        guard(type(data) is dict,400,"RPC_OBJECT")
        check={"p_branch":"branchId","p_pet":"petId"}
        if c["kind"]=="postcommit-loss":
            check["p_appointment"]="appointmentId"
            check["p_request_id"]="requestId"
        else:
            guard(data.get("p_section") in ("drafts","appointments"),
                  403,"HELD_READ_SECTION")
        guard(all(data.get(k)==i[v] for k,v in check.items()),403,"RPC_SCOPE")
        return data
    def write(self,control,raw,auth):
        c=self.get(control,"postcommit-loss",("armed",))
        data=self.bind(c,raw,auth)
        i=c["identity"]
        guard(type(data.get("p_expected_revision")) is int and
              data["p_expected_revision"]==i.get("beforeRevision"),409,"REVISION_SCOPE")
        # The controller's one-shot dispatch guard and the authoritative
        # pre-dispatch read are one critical section. Mark uncertain before
        # outbound RPC: a timeout might have committed, so NEVER retry.
        with self.lock:
            guard(c["state"]=="armed" and time.monotonic()<c["expires"],
                  409,"CONTROL_USED_OR_EXPIRED")
            guard(c["baselineAbsent"],409,"BASELINE_NOT_CAPTURED")
            usage=self.pg.nonce_usage(i["actorId"],i["requestId"])
            guard(self.pg.nonce_unused(usage),409,"REQUEST_ALREADY_COMMITTED")
            baseline=self.pg.journal(i)
            guard(self.journal_absent(baseline),409,"REQUEST_ALREADY_COMMITTED")
            c["state"]="dispatching"
        try:
            status,body=self.http.request(POSTCOMMIT,raw,auth,self.key)
        except BaseException:
            with self.lock:c["state"]="unknown"
            raise
        with self.lock:
            c["state"]="unknown"
        guard(time.monotonic()<c["expires"],409,"CONTROL_EXPIRED_DURING_DISPATCH")
        # Unknown HTTP result never produces an ACK-loss attestation; a
        # separately authorized receipt process may reconcile by nonce.
        # Only drop an authentic successful PostgREST RPC response.
        guard(status==200,502,"CLINICAL_RPC_DID_NOT_COMMIT")
        response=strict_json(body)
        guard(type(response) is dict and response.get("kind")=="saved"
              and response.get("revision")==i["beforeRevision"]+1
              and response.get("appointmentId")==i["appointmentId"],
              502,"RPC_RESPONSE_MISMATCH")
        independent=self.pg.journal(i)
        guard(independent.get("writeCount")==1 and independent.get("auditCount")==1
              and independent.get("revision")==response["revision"]
              and independent.get("draftId")==response.get("id")
              and audit_id(independent.get("receiptId")),
              503,"PG_RECEIPT_NOT_PROVEN")
        # Pre-arm and pre-dispatch absence + run-exclusive actor/nonce
        # reservation + one upstream RPC + fresh journal commit form one
        # attributable fault occurrence in the isolated synthetic fixture.
        # A competing out-of-band writer is excluded by the operator packet's
        # network/process custody; not asserted from source alone.
        with self.lock:
            guard(c["state"]=="unknown" and not c["faultRecorded"],
                  409,"FAULT_ALREADY_RECORDED")
            self.record(control,"commit-ack-lost",
                        {"revision":response["revision"],
                         "receiptId":independent["receiptId"],"requestId":i["requestId"],
                         "baselineWriteCount":0,"baselineAuditCount":0,
                         "writeCount":1,"auditCount":1,"newCommitVerified":True})
            c["faultRecorded"]=True
            c["state"]="consumed"
        return None  # Caller MUST destroy HTTP socket without response headers.
    def begin_read(self,control,raw,auth):
        c=self.get(control,"held-read",("armed",))
        self.bind(c,raw,auth)
        status,body=self.http.request(READ,raw,auth,self.key)
        guard(status==200 and len(body)<=MAX_BODY,502,"HELD_RPC_FAILED")
        guard(self.pg.session_live(c["identity"]["actorId"],c["identity"]["sessionId"])
              and self.pg.appointment_exists(c["identity"]),
              403,"HELD_SESSION_OR_VISIT_NOT_LIVE")
        with self.lock:
            guard(c["state"]=="armed",409,"CONTROL_USED")
            c["state"]="held"
            self.record(control,"held",{"requestId":c["identity"]["requestId"]})
        # Genuine held server response, successful RPC bytes are not released.
        c["gate"].wait(max(0,c["expires"]-time.monotonic()))
        with self.lock:
            c["state"]="consumed"
            transition=c["transition"]
        guard(transition is not None and time.monotonic()<=c["expires"],409,"CONTROL_EXPIRED")
        i=c["identity"]
        if transition=="revoke":
            guard(not self.pg.session_live(i["actorId"],i["sessionId"]),
                  503,"REVOKE_NOT_INDEPENDENTLY_PROVEN")
        else:
            guard(self.pg.branch_inactive(i["actorId"],i["branchId"]),
                  503,"BRANCH_NOT_INDEPENDENTLY_REVOKED")
        # Crucial: the same real, previously issued JWT MUST now be denied by
        # the live clinical RPC, not merely by an independent SQL assertion.
        denied_status,_=self.http.request(READ,raw,auth,self.key)
        guard(denied_status in (401,403),503,"POST_REVOKE_API_WAS_ALLOWED")
        journal=self.pg.journal(i)
        guard(journal.get("writeCount")==0 and journal.get("auditCount")==0,
              503,"HELD_RESPONSE_UNEXPECTED_CLINICAL_WRITE")
        self.record(control,"late-denied",{"status":403,"reason":"STALE_SCOPE",
                         "realDeniedStatus":denied_status,"writeCount":0,"auditCount":0})
        raise Blocked(403,"STALE_SCOPE")
    def transition(self,control,action):
        c=self.get(control,"held-read",("held",))
        guard(action in ("revoke","branch-revoke"),400,"TRANSITION_KIND")
        i=c["identity"]
        if action=="revoke":self.pg.revoke(i["actorId"],i["sessionId"])
        else:self.pg.branch_revoke(i["actorId"],i["branchId"])
        with self.lock:
            guard(c["transition"] is None,409,"TRANSITION_USED")
            c["transition"]=action
        return {"transitionCommitted":True,"controlId":control,"action":action}
    def release(self,control):
        c=self.get(control,"held-read",("held",))
        with self.lock:
            guard(c["transition"] is not None,409,"TRANSITION_REQUIRED")
            guard(not c["gate"].is_set(),409,"RELEASE_USED")
            c["gate"].set()
        return {"released":True}
    def evidence(self,control):
        with self.lock:
            c=self.controls.get(control)
            guard(c is not None,404,"CONTROL_MISSING")
            return {"runId":self.run_id,"controlId":control,"state":c["state"],
                    "expires":c["expires"]>time.monotonic(),"sourceSha":self.source_sha}
    def receipt(self,control):
        # Receipts remain recoverable after fault TTL. Consumed controls may
        # never mutate again; only their independent journal may be queried.
        guard(type(control) is str and TOKEN.fullmatch(control),400,"CONTROL_ID")
        with self.lock:
            c=self.controls.get(control)
            guard(c is not None and c["kind"]=="postcommit-loss"
                  and c["state"]=="consumed",409,"RECEIPT_CONTROL_NOT_CONSUMED")
        i=c["identity"]
        saved=self.root/("astra007-"+control+"-commit-ack-lost.json")
        guard(saved.is_file() and saved.stat().st_mode&0o077==0,
              409,"POSTCOMMIT_CUSTODY_MISSING")
        event=strict_json(saved.read_bytes())
        guard(event.get("event")=="commit-ack-lost" and
              event.get("runId")==self.run_id and
              event.get("controlId")==control and
              event.get("sourceSha")==self.source_sha and
              event.get("requestId")==i["requestId"] and
              event.get("baselineWriteCount")==0 and
              event.get("baselineAuditCount")==0 and
              event.get("writeCount")==1 and event.get("auditCount")==1 and
              event.get("newCommitVerified") is True and c["faultRecorded"],
              409,"POSTCOMMIT_CUSTODY_MISMATCH")
        row=self.pg.journal(i)
        guard(row.get("writeCount")==1 and row.get("auditCount")==1
              and row.get("revision")==i["beforeRevision"]+1
              and uid(row.get("draftId")) and audit_id(row.get("receiptId"))
              and event.get("receiptId")==row.get("receiptId")
              and event.get("revision")==row.get("revision"),
              409,"RECEIPT_UNVERIFIED")
        return {"runId":self.run_id,"requestId":i["requestId"],
             "actorId":i["actorId"],"branchId":i["branchId"],
             "appointmentId":i["appointmentId"],"petId":i["petId"],
             "receiptId":row.get("receiptId"),"revision":row["revision"],
             "writeCount":row["writeCount"],"auditCount":row["auditCount"],
             "persisted":True}
    def record(self,control,event,extra):
        guard(event in ("held","commit-ack-lost","late-denied"),400,"EVENT_TYPE")
        path=self.root/("astra007-"+control+"-"+event+".json")
        guard(not path.exists(),409,"DUPLICATE_CUSTODY_EVENT")
        payload={"runId":self.run_id,"controlId":control,"event":event,
                 "sourceSha":self.source_sha,**extra}
        tmp=self.root/("."+control+"."+secrets.token_hex(8))
        fd=os.open(tmp,os.O_WRONLY|os.O_CREAT|os.O_EXCL,0o600)
        try:
            with os.fdopen(fd,"w") as f:
                json.dump(payload,f,sort_keys=True)
                f.flush();os.fsync(f.fileno())
            # Atomic create-if-absent: os.replace would silently overwrite a
            # preexisting receipt. Hardlink fails if the event already exists.
            try:
                os.link(tmp,path,follow_symlinks=False)
            except FileExistsError:
                raise Blocked(409,"DUPLICATE_CUSTODY_EVENT") from None
            directory=os.open(self.root,os.O_RDONLY)
            try:os.fsync(directory)
            finally:os.close(directory)
        finally:
            if tmp.exists():tmp.unlink()
    def cleanup(self):
        with self.lock:
            guard(not any(c["state"]=="held" for c in self.controls.values()),409,"HELD_ACTIVE")
            guard(not any(c["state"]=="armed" and c["expires"]>time.monotonic()
                          for c in self.controls.values()),409,"ARMED_ACTIVE")
        # Does NOT delete real clinical or Auth records. Requires independent
        # synthetic fixture teardown and operator custody verification.
        return {"controlCount":len(self.controls),"clinicalRowsDeleted":False,
                "authUsersDeleted":False,"storageObjectsDeleted":False,
                "requiresIndependentCleanup":True}

# Read-only local service endpoints implement independent fixture/controller plane.
# The browser's patient API traffic goes through the same dedicated loopback
# service behind a separately approved local TLS alias/egress-denied gateway.
class Handler(BaseHTTPRequestHandler):
    def log_message(self,*args):pass
    def respond(self,status,payload):
        raw=json.dumps(payload,separators=(",",":")).encode()
        self.send_bytes(status,raw,{"Content-Type":"application/json"})
    def send_bytes(self,status,raw,forward_headers=None):
        self.send_response(status)
        for name,value in (forward_headers or {}).items():
            self.send_header(name,value)
        self.send_header("Cache-Control","no-store")
        self.send_header("Access-Control-Allow-Origin",ALIAS_ORIGIN)
        self.send_header("Access-Control-Allow-Methods","GET,POST,PATCH,PUT,DELETE,OPTIONS")
        self.send_header("Access-Control-Allow-Headers","Authorization,apikey,content-type,prefer,range,x-client-info,x-supabase-api-version")
        self.send_header("Vary","Origin")
        self.send_header("Content-Length",str(len(raw)))
        self.end_headers()
        if self.command!="HEAD":self.wfile.write(raw)
    def dispatch(self):
        guard(self.client_address[0]=="127.0.0.1",403,"LOOPBACK")
        guard(self.headers.get("Host")==f"127.0.0.1:{self.server.server_port}",
              403,"HOST_SCOPE")
        bridge=self.server.bridge
        guard(self.headers.get("X-Dawney-Run-Id")==bridge.run_id,403,"RUN_SCOPE")
        length=self.headers.get("Content-Length","0")
        guard(self.headers.get("Transfer-Encoding") is None,400,"CHUNKED_DENIED")
        guard(length.isdigit() and int(length)<=(MAX_BODY if self.path.startswith("/_astra007/") else MAX_RELAY_BODY),
              413,"BODY_LIMIT")
        body=self.rfile.read(int(length))
        path=urlsplit(self.path)
        guard(not path.fragment,400,"FRAGMENT_DENIED")
        controller=path.path.startswith("/_astra007/")
        if controller:guard(not path.query,400,"CONTROL_NO_QUERY")
        if controller:
            guard(hmac.compare_digest(self.headers.get("X-Dawney-Control-Key",""),
                                      self.server.control_key),403,"CONTROL_KEY")
            data=strict_json(body or b"{}")
            guard(type(data) is dict,400,"CONTROL_BODY")
            route=path.path
            if route=="/_astra007/arm" and self.command=="POST":
                answer=bridge.arm(data.get("kind"),data.get("identity"),data.get("ttlSeconds"))
            elif route=="/_astra007/transition" and self.command=="POST":
                answer=bridge.transition(data.get("controlId"),data.get("action"))
            elif route=="/_astra007/release" and self.command=="POST":
                answer=bridge.release(data.get("controlId"))
            elif route=="/_astra007/state" and self.command=="POST":
                answer=bridge.evidence(data.get("controlId"))
            elif route=="/_astra007/receipt" and self.command=="POST":
                answer=bridge.receipt(data.get("controlId"))
            elif route=="/_astra007/cleanup" and self.command=="POST":
                answer=bridge.cleanup()
            else:raise Blocked(404,"NO_CONTROL_ROUTE")
            return self.respond(200,answer)
        token=self.headers.get("Authorization")
        if path.path not in (POSTCOMMIT,READ) or self.command!="POST":
            status,raw,headers=bridge.http.relay(self.command,self.path,body,self.headers)
            return self.send_bytes(status,raw,headers)
        # The control ID never needs to be in the browser; it is resolved via
        # a run-scoped prearmed request UUID and real token identity.
        data=strict_json(body)
        guard(type(data) is dict,400,"RPC_BODY")
        if path.path==POSTCOMMIT:
            nonce=data.get("p_request_id")
            kind="postcommit-loss"
        elif path.path==READ:
            nonce=None
            kind="held-read"
        else:raise Blocked(404,"RPC_NOT_INSTRUMENTED")
        with bridge.lock:
            claims=jwt_claims_untrusted(token)
            matches=[(k,v) for k,v in bridge.controls.items()
                     if v["kind"]==kind and v["state"]=="armed"
                     and v["expires"]>time.monotonic()
                     and v["identity"]["actorId"]==claims["sub"]
                     and v["identity"]["sessionId"]==claims["session_id"]
                     and data.get("p_branch")==v["identity"]["branchId"]
                     and data.get("p_pet")==v["identity"]["petId"]
                     and (v["identity"]["requestId"]==nonce
                          and data.get("p_appointment")==v["identity"]["appointmentId"]
                          if kind=="postcommit-loss" else True)]
        guard(len(matches)==1,409,"NO_UNIQUE_PREARMED_CONTROL")
        control=matches[0][0]
        if kind=="postcommit-loss":
            bridge.write(control,body,token)
            self.close_connection=True
            try:self.connection.shutdown(socket.SHUT_RDWR)
            except OSError:pass
            return
        bridge.begin_read(control,body,token)
        raise Blocked(500,"HELD_READ_UNEXPECTED_RETURN")
    def do_POST(self):
        try:self.dispatch()
        except Blocked as exc:
            try:self.respond(exc.code,{"error":exc.reason})
            except OSError:pass
        except (OSError,ValueError,TypeError):
            try:self.respond(500,{"error":"FAULT_RUNTIME_ERROR"})
            except OSError:pass
    do_GET=do_POST
    do_PATCH=do_POST
    do_PUT=do_POST
    do_DELETE=do_POST
    def do_OPTIONS(self):
        try:
            guard(self.headers.get("Host")==f"127.0.0.1:{self.server.server_port}",
                  403,"HOST_SCOPE")
            guard(self.headers.get("Origin")==ALIAS_ORIGIN,403,"CORS_ORIGIN")
            self.send_bytes(204,b"")
        except Blocked as exc:self.respond(exc.code,{"error":exc.reason})

def main():
    p=argparse.ArgumentParser()
    p.add_argument("--synthetic-only",action="store_true")
    p.add_argument("--run-id",required=True)
    p.add_argument("--source-sha",required=True)
    p.add_argument("--db-name",default="dawney_fault_isolated")
    p.add_argument("--pgpass",required=True)
    p.add_argument("--custody",required=True)
    p.add_argument("--control-key-file",required=True)
    p.add_argument("--publishable-key-file",required=True)
    a=p.parse_args()
    guard(a.synthetic_only,403,"SYNTHETIC_ONLY")
    clean_environment()
    keyfile=private_file(a.control_key_file)
    guard(keyfile.read_text().strip() and len(keyfile.read_text().strip())>=32,
          400,"CONTROL_KEY_LENGTH")
    publish=private_file(a.publishable_key_file).read_text().strip()
    pg=PgAuthority(a.pgpass,a.db_name)
    pg.inspect_stack()  # mandatory READ-ONLY local 23-migration/Auth/Storage preflight
    bridge=FaultBridge(a.run_id,pg,LocalPostgrest(),publish,a.custody,a.source_sha)
    server=ThreadingHTTPServer(("127.0.0.1",0),Handler)
    server.bridge=bridge
    server.control_key=keyfile.read_text().strip()
    print(json.dumps({"host":"127.0.0.1","port":server.server_port,
                      "class":"isolated-real-api-adapter-source-not-connected-qualification"}),flush=True)
    try:server.serve_forever()
    finally:server.server_close()

if __name__=="__main__":
    try:main()
    except Blocked as exc:
        raise SystemExit("ASTRA007_REFUSED:"+exc.reason)
