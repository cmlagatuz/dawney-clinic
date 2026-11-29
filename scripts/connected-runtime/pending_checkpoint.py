"""Private one-shot pending staff observation for the future isolated runner.

Only the host may establish the in-memory result. No persisted bearer, raw
evidence, new network route, new session, SQL write or receipt promotion.
"""
import base64
import json
import os
import re
import socket
import struct
import signal
from contextlib import contextmanager
import time
import uuid

MAX_FRAME = 16384
TIMEOUT = 90
TOKEN = re.compile(r"[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+")


def require(ok):
    if not ok:
        raise RuntimeError("pending checkpoint refused")


def strict_object(pairs):
    result = {}
    for k, v in pairs:
        require(k not in result)
        result[k] = v
    return result


def decode(data):
    return json.loads(data, object_pairs_hook=strict_object)


def canonical_uuid(value):
    require(isinstance(value, str) and str(uuid.UUID(value)) == value)
    return value


def parse_frame(frame, run_id):
    require(len(frame) <= MAX_FRAME and frame.endswith(b"\n") and frame.count(b"\n") == 1)
    obj = decode(frame)
    require(type(obj) is dict and set(obj) == {"version", "runId", "userId", "accessToken"})
    require(type(obj["version"]) is int and obj["version"] == 1 and obj["runId"] == run_id)
    uid = canonical_uuid(obj["userId"])
    token = obj["accessToken"]
    require(isinstance(token, str) and TOKEN.fullmatch(token))
    # Claims are correlation only; actual Auth /user validates the bearer.
    part = token.split(".")[1]
    claims = decode(base64.urlsafe_b64decode(part + "=" * (-len(part) % 4)))
    require(claims["sub"] == uid and claims["role"] == "authenticated"
            and type(claims["exp"]) is int and claims["exp"] > time.time())
    return uid, canonical_uuid(claims["session_id"]), token


def pending_snapshot(collector, uid, sid, timeout=15):
    # A single PostgreSQL statement supplies a consistent MVCC snapshot.
    # Only canonical UUIDs enter SQL; no browser-controlled identifier/SQL.
    u = "'" + canonical_uuid(uid) + "'"
    s = "'" + canonical_uuid(sid) + "'"
    query = (
        "select "
        "(select coalesce(jsonb_agg(jsonb_build_object('id',id,'email',email,'role',role,"
        "'active',email_confirmed_at is not null and not is_anonymous and deleted_at is null "
        "and (banned_until is null or banned_until<=now()))),'[]'::jsonb) from auth.users where id=" + u + ") as users,"
        "(select count(*) from auth.sessions where id=" + s + " and user_id=" + u +
        " and (not_after is null or not_after>now())) as sessions,"
        "(select coalesce(jsonb_agg(to_jsonb(q)),'[]'::jsonb) from "
        "(select user_id,requested_branch_id,note,state,revision,reviewed_by,reviewed_at "
        "from public.staff_access_requests where user_id=" + u + ") q) as requests,"
        "(select coalesce(jsonb_agg(to_jsonb(e)),'[]'::jsonb) from "
        "(select actor_id,target_id,branch_id,action,old_state,new_state,old_role,new_role,request_id "
        "from clinic_private.staff_operation_events where target_id=" + u + ") e) as events,"
        "(select count(*) from public.staff_memberships where user_id=" + u + ") as roles,"
        "(select count(*) from public.staff_branch_memberships where user_id=" + u + ") as branches,"
        "(select count(*) from clinic_private.staff_role_events where staff_user_id=" + u + ") as grants,"
        "(select count(*) from clinic_private.staff_review_receipts where request_payload->>'target'=" + u +
        " or response->>'userId'=" + u + ") as reviews"
    )
    rows = collector.rows(query, timeout=timeout)
    require(type(rows) is list and len(rows) == 1)
    return rows[0]


def validate_snapshot(row, uid, email, branch, note):
    require(type(row) is dict and set(row) == {"users", "sessions", "requests", "events", "roles", "branches", "grants", "reviews"})
    require(row["users"] == [{"id": uid, "email": email, "role": "authenticated", "active": True}]
            and row["users"][0]["active"] is True)
    for k, expected in (("sessions", 1), ("roles", 0), ("branches", 0), ("grants", 0), ("reviews", 0)):
        require(type(row[k]) is int and row[k] == expected)
    require(row["requests"] == [{"user_id": uid, "requested_branch_id": branch, "note": note,
        "state": "pending", "revision": 1, "reviewed_by": None, "reviewed_at": None}]
        and type(row["requests"][0]["revision"]) is int)
    require(row["events"] == [{"actor_id": uid, "target_id": uid, "branch_id": branch,
        "action": "request", "old_state": None, "new_state": "pending", "old_role": None,
        "new_role": None, "request_id": None}])


def observe(collector, frame, deadline, clock=time.monotonic):
    """No login or new session: authenticate and read using the browser bearer."""
    def remaining():
        left = deadline - clock()
        require(left > 0)
        return left
    remaining()
    p = collector.p
    uid, sid, token = parse_frame(frame, p["runId"])
    email = p["accounts"]["applicant"]["email"]
    branch = canonical_uuid(p["branchId"])
    require(collector.baseline is not None and not any(
        row["email"] == email for row in collector.baseline["users"]))
    note = "Synthetic " + p["runId"] + " staff request"
    def snapshot():
        validate_snapshot(pending_snapshot(collector, uid, sid, min(15, remaining())), uid, email, branch, note)
    snapshot()
    remaining()
    user = collector.s.http("GET", "/auth/v1/user", token=token)
    require(type(user) is dict and user.get("id") == uid and user.get("email") == email
            and user.get("role") == "authenticated" and user.get("is_anonymous") is False
            and isinstance(user.get("email_confirmed_at"), str) and bool(user["email_confirmed_at"]))
    remaining()
    own = collector.s.rpc("get_my_staff_access", {}, token)
    require(own == {"kind": "my_staff_access", "state": "pending", "role": None, "branches": []})
    for rpc in ("assert_staff_branch", "list_staff_access_requests"):
        remaining()
        denied = collector.s.rpc(rpc, {"p_branch": branch}, token, expected=(401,403))
        require(type(denied) is dict and denied.get("code") == "42501")
    snapshot()
    remaining()
    return uid



@contextmanager
def strict_deadline(deadline):
    # Main-thread Linux runner only. An aggregate timer interrupts held HTTP
    # response reads and subprocess waits, not merely checks between calls.
    left = deadline - time.monotonic()
    require(left > 0 and signal.getitimer(signal.ITIMER_REAL) == (0.0, 0.0))
    previous = signal.getsignal(signal.SIGALRM)
    def expire(_signum, _frame):
        raise RuntimeError("pending checkpoint deadline exceeded")
    signal.signal(signal.SIGALRM, expire)
    try:
        signal.setitimer(signal.ITIMER_REAL, left)
        yield
        require(time.monotonic() < deadline)
    finally:
        signal.setitimer(signal.ITIMER_REAL, 0)
        signal.signal(signal.SIGALRM, previous)

class PendingCheckpoint:
    """Filesystem Unix socket; no listener exposed on either IP namespace.

    A successful result is host memory, not an ACK supplied by the browser.
    A bad first frame consumes the opportunity; no retry or fallback.
    """
    def __init__(self, work, collector):
        self.path = work / "staff-pending.sock"
        self.collector = collector
        self.verified_user = None
        self.attempted = False
        require(len(os.fsencode(self.path)) <= 107)
        self.listener = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
        try:
            require(not os.path.lexists(self.path))
            self.listener.bind(str(self.path))
            os.chmod(self.path, 0o600)
            self.identity = self.path.lstat()
            self.listener.listen(1)
            self.listener.setblocking(False)
        except BaseException:
            self.listener.close()
            raise

    def poll(self, overall_deadline=None):
        if self.attempted:
            return
        try:
            conn, _ = self.listener.accept()
        except BlockingIOError:
            return
        self.attempted = True
        self.listener.close()
        deadline = min(time.monotonic() + TIMEOUT, overall_deadline if overall_deadline is not None else float('inf'))
        try:
            with conn, strict_deadline(deadline):
                _, uid, _ = struct.unpack('3i', conn.getsockopt(socket.SOL_SOCKET, socket.SO_PEERCRED, struct.calcsize('3i')))
                require(uid == os.getuid())
                # Require half-close, a single bounded newline-delimited frame.
                frame = bytearray()
                while True:
                    left = deadline - time.monotonic()
                    require(left > 0)
                    conn.settimeout(min(left, 5))
                    part = conn.recv(min(4096, MAX_FRAME + 1 - len(frame)))
                    if not part:
                        break
                    frame.extend(part)
                    require(len(frame) <= MAX_FRAME)
                uid = observe(self.collector, bytes(frame), deadline)
                require(time.monotonic() < deadline)
                conn.settimeout(max(0.001, deadline - time.monotonic()))
                conn.sendall(b"OK\n")
            self.verified_user = uid
        except Exception:
            # No payload, bearer, SQL rows or exception details leave the host.
            raise RuntimeError("pending checkpoint failed; approval evidence blocked") from None

    def close(self):
        self.listener.close()
        try:
            current = self.path.lstat()
            require((current.st_dev,current.st_ino)==(self.identity.st_dev,self.identity.st_ino))
            self.path.unlink()
        except FileNotFoundError:
            pass
