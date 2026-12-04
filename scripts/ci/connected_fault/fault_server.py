"""ASTRA-006. Disposable loopback SQLite fault boundary. No production API integration.

This service makes real durable local commits and held HTTP responses, but never
claims to be a GoTrue/PostgREST/Supabase runtime or connected qualification.
"""
import argparse
import hmac
import json
import os
import re
import secrets
import socket
import sqlite3
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, urlsplit

RUN_RE = re.compile(r"[a-z0-9-]{8,32}\Z")
ID_RE = re.compile(r"[a-z][a-z0-9-]{0,39}\Z")
NONCE_RE = re.compile(r"[a-zA-Z0-9-]{16,64}\Z")
CONTROL_RE = re.compile(r"[a-f0-9]{32}\Z")
TTL_MAX_MS = 15000
MAX_BODY = 2048
FORBIDDEN_ENV = ("DATABASE_URL", "SUPABASE_URL", "SUPABASE_SERVICE_ROLE_KEY",
                 "SUPABASE_ACCESS_TOKEN", "VITE_SUPABASE_URL", "VITE_SUPABASE_ANON_KEY",
                 "PGHOST", "PGDATABASE", "PGSERVICE", "PGUSER", "PGPASSWORD")

class FaultError(Exception):
    def __init__(self, status, reason):
        self.status, self.reason = status, reason
        super().__init__(reason)

def require(ok, status, reason):
    if not ok:
        raise FaultError(status, reason)

def ensure_environment():
    require(not any(os.environ.get(k) for k in FORBIDDEN_ENV),
            400, "AMBIENT_CREDENTIAL_OR_TARGET")
    require(not any(k.startswith("VITE_SUPABASE_") or k.startswith("SUPABASE_")
                    for k in os.environ), 400, "AMBIENT_SUPABASE_ENV")

def ensure_private(path):
    path = Path(path)
    require(path.is_absolute() and not path.is_symlink(), 400, "PRIVATE_PATH_REQUIRED")
    require(path.parent.exists() and not path.parent.is_symlink(), 400, "PRIVATE_PARENT")
    require(path.parent.stat().st_mode & 0o077 == 0, 400, "PARENT_NOT_PRIVATE")
    if path.exists():
        require(path.is_file() and not path.is_symlink()
                and path.stat().st_mode & 0o077 == 0, 400, "FILE_NOT_PRIVATE")
    return path

class Store:
    def __init__(self, db, run_id):
        self.db = str(ensure_private(db))
        self.run_id = run_id
        self.holds = {}
        self.lock = threading.Lock()
        with self.connect() as con:
            con.executescript("""
                PRAGMA journal_mode=WAL;
                CREATE TABLE IF NOT EXISTS session (
                  session_id TEXT PRIMARY KEY, actor TEXT NOT NULL,
                  branch TEXT NOT NULL, epoch INTEGER NOT NULL DEFAULT 0,
                  active INTEGER NOT NULL DEFAULT 1
                );
                CREATE TABLE IF NOT EXISTS control (
                  id TEXT PRIMARY KEY, run_id TEXT NOT NULL,
                  kind TEXT NOT NULL, session_id TEXT NOT NULL,
                  branch TEXT NOT NULL, expires REAL NOT NULL,
                  state TEXT NOT NULL DEFAULT 'armed'
                );
                CREATE TABLE IF NOT EXISTS clinical (
                  nonce TEXT PRIMARY KEY, run_id TEXT NOT NULL,
                  actor TEXT NOT NULL, branch TEXT NOT NULL,
                  revision INTEGER NOT NULL, payload TEXT NOT NULL,
                  receipt_id TEXT NOT NULL UNIQUE
                );
                CREATE TABLE IF NOT EXISTS event (
                  id INTEGER PRIMARY KEY AUTOINCREMENT, run_id TEXT NOT NULL,
                  kind TEXT NOT NULL, nonce TEXT, control_id TEXT
                );
            """)
        os.chmod(self.db, 0o600)
    def connect(self):
        con = sqlite3.connect(self.db, timeout=3, isolation_level=None)
        con.row_factory = sqlite3.Row
        con.execute("PRAGMA busy_timeout=3000")
        return con
    def transaction(self, f):
        con = self.connect()
        try:
            con.execute("BEGIN IMMEDIATE")
            result = f(con)
            con.commit()
            return result
        except BaseException:
            con.rollback()
            raise
        finally:
            con.close()
    def session(self, con, sid, actor=None, branch=None):
        row = con.execute("SELECT * FROM session WHERE session_id=?", (sid,)).fetchone()
        require(row is not None and row["active"] == 1, 403, "SESSION_REVOKED")
        if actor is not None:
            require(row["actor"] == actor, 403, "ACTOR_SCOPE")
        if branch is not None:
            require(row["branch"] == branch, 403, "BRANCH_SCOPE")
        return row
    def seed(self, obj):
        sid, actor, branch = (obj.get(x) for x in ("session_id", "actor", "branch"))
        require(all(type(v) is str and ID_RE.fullmatch(v) for v in (sid,actor,branch)),
                400, "SEED_FORMAT")
        def op(con):
            require(con.execute("SELECT 1 FROM session WHERE session_id=?", (sid,)).fetchone()
                    is None, 409, "SEED_ALREADY_EXISTS")
            con.execute("INSERT INTO session (session_id,actor,branch) VALUES (?,?,?)",
                        (sid,actor,branch))
            return {"session_id":sid, "actor":actor,"branch":branch}
        return self.transaction(op)
    def arm(self, obj):
        kind, sid, branch, ttl = (obj.get(x) for x in ("kind","session_id","branch","ttl_ms"))
        require(kind in ("postcommit-loss","held-read"), 400, "FAULT_KIND")
        require(type(sid) is str and ID_RE.fullmatch(sid)
                and type(branch) is str and ID_RE.fullmatch(branch),400,"ARM_SCOPE")
        require(type(ttl) is int and 1 <= ttl <= TTL_MAX_MS,400,"FAULT_TTL")
        cid = secrets.token_hex(16)
        now = time.time()
        def op(con):
            self.session(con,sid,branch=branch)
            # One active control per actor session; fail closed on accidental overlap.
            require(con.execute(
                "SELECT 1 FROM control WHERE session_id=? AND state IN ('armed','held') AND expires>?",
                (sid, now)).fetchone() is None,409,"FAULT_ALREADY_ARMED")
            con.execute("INSERT INTO control VALUES (?,?,?,?,?,?,?)",
                        (cid,self.run_id,kind,sid,branch,now+ttl/1000,"armed"))
            return {"control_id":cid,"kind":kind,"expires_in_ms":ttl}
        return self.transaction(op)
    def control(self, con, cid, kind, sid, branch, states=("armed",)):
        require(type(cid) is str and CONTROL_RE.fullmatch(cid),400,"CONTROL_ID")
        row = con.execute("SELECT * FROM control WHERE id=?", (cid,)).fetchone()
        require(row is not None and row["run_id"] == self.run_id
                and row["kind"] == kind and row["session_id"] == sid
                and row["branch"] == branch,403,"CONTROL_SCOPE")
        require(row["expires"] > time.time(),409,"CONTROL_EXPIRED")
        require(row["state"] in states,409,"CONTROL_USED")
        return row
    def save(self, obj):
        sid, actor, branch, nonce, cid = (obj.get(x) for x in
                                        ("session_id","actor","branch","nonce","control_id"))
        require(type(nonce) is str and NONCE_RE.fullmatch(nonce),400,"NONCE_FORMAT")
        require(type(obj.get("expected_revision")) is int and
                obj["expected_revision"] == 0,409,"REVISION_MISMATCH")
        payload = obj.get("text")
        require(type(payload) is str and 0 < len(payload.strip()) <= 128,400,"PAYLOAD_FORMAT")
        receipt_id = secrets.token_hex(16)
        def op(con):
            self.session(con,sid,actor,branch)
            self.control(con,cid,"postcommit-loss",sid,branch)
            require(con.execute("SELECT 1 FROM clinical WHERE nonce=?", (nonce,)).fetchone()
                    is None,409,"DUPLICATE_NONCE")
            con.execute("INSERT INTO clinical VALUES (?,?,?,?,?,?,?)",
                        (nonce,self.run_id,actor,branch,1,payload,receipt_id))
            con.execute("INSERT INTO event (run_id,kind,nonce,control_id) VALUES (?,?,?,?)",
                        (self.run_id,"clinical-commit",nonce,cid))
            con.execute("UPDATE control SET state='consumed' WHERE id=?", (cid,))
            return receipt_id
        # Returns only AFTER durable SQLite COMMIT; caller must drop response immediately.
        self.transaction(op)
    def receipt(self, obj):
        sid, actor, branch, nonce = (obj.get(x) for x in
                                    ("session_id","actor","branch","nonce"))
        with self.connect() as con:
            self.session(con,sid,actor,branch)
            row=con.execute("SELECT * FROM clinical WHERE nonce=?",(nonce,)).fetchone()
            require(row is not None and row["run_id"] == self.run_id,404,"RECEIPT_MISSING")
            require(row["actor"] == actor and row["branch"] == branch,403,"RECEIPT_SCOPE")
            count=con.execute("SELECT count(*) AS n FROM event WHERE kind='clinical-commit' AND nonce=?",
                              (nonce,)).fetchone()["n"]
            return {"run_id":self.run_id,"nonce":nonce,"receipt_id":row["receipt_id"],
                    "revision":row["revision"],"actor":actor,"branch":branch,
                    "write_count":count}
    def hold_begin(self, obj):
        sid, branch, cid = (obj.get(k) for k in ("session_id","branch","control_id"))
        def op(con):
            row=self.session(con,sid,branch=branch)
            ctl=self.control(con,cid,"held-read",sid,branch)
            con.execute("UPDATE control SET state='held' WHERE id=?", (cid,))
            return (row["actor"],row["epoch"],ctl["expires"])
        # Publish the in-memory release handle and committed SQL state atomically
        # to release callers; never expose state='held' without a releasable event.
        with self.lock:
            evt=threading.Event()
            self.holds[cid]=evt
            try:
                actor, epoch, expires = self.transaction(op)
            except BaseException:
                self.holds.pop(cid,None)
                raise
        # Truly server-held boundary. Released only by explicit privileged control.
        released=evt.wait(timeout=max(0.0, expires-time.time()))
        def finalize(con):
            row=con.execute("SELECT * FROM control WHERE id=?",(cid,)).fetchone()
            require(row is not None and row["state"]=="held",409,"CONTROL_USED")
            # Consume control durably even on a denied/expired reply: raising
            # within the transaction would roll this cleanup state back.
            con.execute("UPDATE control SET state='consumed' WHERE id=?", (cid,))
            if not released or row["expires"]<=time.time():
                return (409,"CONTROL_EXPIRED")
            try:
                current=self.session(con,sid,actor,branch)
                require(current["epoch"]==epoch,403,"STALE_SESSION_EPOCH")
            except FaultError as exc:
                return (exc.status,exc.reason)
            con.execute("INSERT INTO event (run_id,kind,control_id) VALUES (?,?,?)",
                        (self.run_id,"held-read-released",cid))
            return (200,{"actor":actor,"branch":branch,"session_id":sid,
                         "epoch":epoch,"status":"authorized-read"})
        try:
            status, result = self.transaction(finalize)
            require(status == 200,status,result)
            return result
        finally:
            with self.lock:
                self.holds.pop(cid,None)
    def state(self,cid):
        require(type(cid) is str and CONTROL_RE.fullmatch(cid),400,"CONTROL_ID")
        with self.connect() as con:
            row=con.execute("SELECT kind,state,expires FROM control WHERE id=? AND run_id=?",
                            (cid,self.run_id)).fetchone()
            require(row is not None,404,"UNKNOWN_CONTROL")
            return {"state":row["state"],"expired":row["expires"]<=time.time()}
    def release(self,cid):
        require(type(cid) is str and CONTROL_RE.fullmatch(cid),400,"CONTROL_ID")
        with self.lock:
            evt=self.holds.get(cid)
            require(evt is not None and not evt.is_set(),409,"NOT_HELD")
            with self.connect() as con:
                row=con.execute("SELECT * FROM control WHERE id=?",(cid,)).fetchone()
                require(row is not None and row["state"]=="held"
                        and row["expires"]>time.time(),409,"CONTROL_EXPIRED")
            evt.set()
        return {"released":True}
    def transition(self,obj):
        sid, action = obj.get("session_id"),obj.get("action")
        require(action in ("revoke","switch-branch"),400,"TRANSITION_ACTION")
        def op(con):
            row=self.session(con,sid)
            if action=="revoke":
                con.execute("UPDATE session SET active=0,epoch=epoch+1 WHERE session_id=?",(sid,))
            else:
                branch=obj.get("branch")
                require(type(branch) is str and ID_RE.fullmatch(branch)
                        and branch!=row["branch"],400,"NEW_BRANCH")
                con.execute("UPDATE session SET branch=?,epoch=epoch+1 WHERE session_id=?",
                            (branch,sid))
            con.execute("INSERT INTO event (run_id,kind) VALUES (?,?)",
                        (self.run_id,"session-"+action))
            return {"session_id":sid,"action":action,"epoch":row["epoch"]+1}
        return self.transaction(op)
    def inventory(self):
        with self.connect() as con:
            return {"run_id":self.run_id,
                    "clinical_count":con.execute("SELECT count(*) FROM clinical").fetchone()[0],
                    "event_count":con.execute("SELECT count(*) FROM event").fetchone()[0],
                    "control_states":dict(con.execute(
                        "SELECT state,count(*) FROM control GROUP BY state").fetchall())}
    def cleanup(self):
        with self.lock:
            require(not self.holds,409,"HELD_CONTROL_ACTIVE")
        def op(con):
            require(con.execute(
                "SELECT count(*) FROM control WHERE state IN ('armed','held') AND expires>?",
                (time.time(),)).fetchone()[0] == 0,409,"ARMED_CONTROL_ACTIVE")
            before={k:con.execute("SELECT count(*) FROM "+k).fetchone()[0]
                    for k in ("session","clinical","control","event")}
            for table in ("event","clinical","control","session"):
                con.execute("DELETE FROM "+table)
            return {"removed":before,"residual":{k:0 for k in before}}
        return self.transaction(op)

class Handler(BaseHTTPRequestHandler):
    server_version="DawneySyntheticFault/1"
    def log_message(self,*args):
        return  # Never log keys or synthetic clinical payloads.
    def send(self,code,value):
        data=json.dumps(value,sort_keys=True,separators=(",",":")).encode()
        self.send_response(code)
        self.send_header("Content-Type","application/json")
        self.send_header("Cache-Control","no-store")
        self.send_header("Content-Length",str(len(data)))
        self.end_headers()
        self.wfile.write(data)
    def guard(self):
        require(self.client_address[0] in ("127.0.0.1","::1"),403,"LOOPBACK_ONLY")
        require(hmac.compare_digest(self.headers.get("X-Dawney-Fault-Key",""),
                                    self.server.control_key),403,"CONTROL_AUTH")
        require(self.headers.get("Host") == "127.0.0.1:"+str(self.server.server_port),
                403,"HOST_BOUND")
        require(self.headers.get("X-Dawney-Run-Id") == self.server.store.run_id,
                403,"RUN_BOUND")
    def body(self):
        n=self.headers.get("Content-Length")
        require(n is not None and n.isdigit() and 0<int(n)<=MAX_BODY,400,"BODY_SIZE")
        raw=self.rfile.read(int(n))
        def strict(pairs):
            obj={}
            for k,v in pairs:
                require(k not in obj,400,"DUPLICATE_JSON_KEY")
                obj[k]=v
            return obj
        try:
            obj=json.loads(raw,object_pairs_hook=strict)
        except (ValueError,UnicodeError):
            raise FaultError(400,"INVALID_JSON") from None
        require(type(obj) is dict,400,"OBJECT_REQUIRED")
        return obj
    def dispatch(self):
        self.guard()
        path=urlsplit(self.path)
        require(not path.fragment,400,"FRAGMENT_DENIED")
        s=self.server.store
        if self.command=="POST":
            require(not path.query,400,"QUERY_DENIED")
            obj=self.body()
            if path.path=="/v1/session/seed": result=s.seed(obj)
            elif path.path=="/v1/control/arm":result=s.arm(obj)
            elif path.path=="/v1/session/transition":result=s.transition(obj)
            elif path.path=="/v1/control/release":result=s.release(obj.get("control_id"))
            elif path.path=="/v1/clinical/save":
                s.save(obj)
                # SQLite commit returned successfully; only HTTP ACK is discarded.
                try:
                    self.connection.shutdown(socket.SHUT_RDWR)
                except OSError:
                    pass
                self.close_connection=True
                return
            elif path.path=="/v1/fixture/cleanup":result=s.cleanup()
            else:raise FaultError(404,"NOT_FOUND")
        else:
            require(self.command=="GET",405,"METHOD_DENIED")
            q=parse_qs(path.query,strict_parsing=True)
            if path.path=="/v1/clinical/receipt":
                require(set(q)=={"session_id","actor","branch","nonce"}
                        and all(len(v)==1 for v in q.values()),400,"RECEIPT_QUERY")
                result=s.receipt({k:v[0] for k,v in q.items()})
            elif path.path=="/v1/control/state":
                require(set(q)=={"control_id"} and len(q["control_id"])==1,
                        400,"CONTROL_QUERY")
                result=s.state(q["control_id"][0])
            elif path.path=="/v1/clinical/held-read":
                require(set(q)=={"session_id","branch","control_id"}
                        and all(len(v)==1 for v in q.values()),400,"HELD_QUERY")
                result=s.hold_begin({k:v[0] for k,v in q.items()})
            elif path.path=="/v1/fixture/inventory":
                require(not q,400,"QUERY_DENIED")
                result=s.inventory()
            else:raise FaultError(404,"NOT_FOUND")
        self.send(200,result)
    def do_POST(self):
        try:self.dispatch()
        except FaultError as exc:self.send(exc.status,{"error":exc.reason})
        except (OSError,sqlite3.Error):
            self.send(500,{"error":"INTERNAL_FAILURE"})
    def do_GET(self):
        try:self.dispatch()
        except FaultError as exc:self.send(exc.status,{"error":exc.reason})
        except (OSError,sqlite3.Error):
            self.send(500,{"error":"INTERNAL_FAILURE"})

def make_server(db,run_id,key_file):
    ensure_environment()
    require(type(run_id) is str and RUN_RE.fullmatch(run_id),400,"RUN_ID")
    db, key_file=ensure_private(db),ensure_private(key_file)
    require(not key_file.exists(),409,"KEY_FILE_EXISTS")
    require(not db.exists(),409,"DATABASE_EXISTS")
    store=Store(db,run_id)
    key=secrets.token_urlsafe(32)
    fd=os.open(key_file,os.O_CREAT|os.O_EXCL|os.O_WRONLY,0o600)
    with os.fdopen(fd,"w") as out:out.write(key)
    server=ThreadingHTTPServer(("127.0.0.1",0),Handler)
    server.control_key=key
    server.store=store
    return server

def main():
    p=argparse.ArgumentParser()
    p.add_argument("--synthetic-only",action="store_true")
    p.add_argument("--run-id",required=True)
    p.add_argument("--db",required=True)
    p.add_argument("--key-file",required=True)
    args=p.parse_args()
    require(args.synthetic_only,403,"SYNTHETIC_ONLY")
    srv=make_server(args.db,args.run_id,args.key_file)
    # The port is emitted to stdout for the local test launcher; no key is printed.
    print(json.dumps({"host":"127.0.0.1","port":srv.server_port,
                      "runtime":"disposable-sqlite-offline-not-connected"}),flush=True)
    try:srv.serve_forever(poll_interval=0.1)
    finally:srv.server_close()

if __name__=="__main__":
    try:main()
    except FaultError as exc:
        raise SystemExit("ASTRA006_REFUSED:"+exc.reason)
