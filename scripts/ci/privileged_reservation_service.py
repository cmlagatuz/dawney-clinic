#!/usr/bin/env python3
"""ASTRA-012 B1 independent host-admin reservation authority, NEVER started by CI.

Production installation: host administrator copies this reviewed source to a root-only
path and starts it as UID 0 outside the runner namespace. Candidate runner cannot
start, stop, configure, edit grants/DB, or reset this service. All paths host-controlled.
"""
import argparse
import hashlib
import json
import os
import pathlib
import re
import socket
import sqlite3
import stat
import struct
import time

HEX40 = re.compile(r"^[a-f0-9]{40}$")
HEX64 = re.compile(r"^[a-f0-9]{64}$")
UUID = re.compile(r"^[a-f0-9-]{36}$")
RUN = re.compile(r"^[a-z0-9-]{8,32}$")


class Blocked(Exception):
    pass


def require(ok, reason):
    if not ok:
        raise Blocked("ASTRA012_BLOCKED: " + reason)


def read_exact(data, fields):
    require(type(data) is dict and set(data) == set(fields), "UNKNOWN_FIELDS")
    return data


def secure_admin_path(path, file=False):
    p = pathlib.Path(path)
    require(p.is_absolute() and str(p) == os.path.normpath(str(p)), "ADMIN_PATH_INVALID")
    cursor = pathlib.Path("/")
    st = os.lstat(cursor)
    require(stat.S_ISDIR(st.st_mode) and st.st_uid == 0 and not (st.st_mode & 0o022), "UNTRUSTED_ANCESTOR")
    for idx, part in enumerate(p.parts[1:]):
        cursor = cursor / part
        st = os.lstat(cursor)
        last = idx == len(p.parts) - 2
        require(st.st_uid == 0 and not (st.st_mode & 0o022), "UNTRUSTED_ANCESTOR")
        require(stat.S_ISREG(st.st_mode) if last and file else stat.S_ISDIR(st.st_mode),
                "UNTRUSTED_PATH_TYPE")
    return p


def canonical_read(path):
    secure_admin_path(path, file=True)
    st1 = os.lstat(path)
    fd = os.open(path, os.O_RDONLY | os.O_NOFOLLOW)
    try:
        st2 = os.fstat(fd)
        require((st1.st_dev, st1.st_ino) == (st2.st_dev, st2.st_ino), "ADMIN_FILE_SWAP")
        data = os.read(fd, 65537)
        require(len(data) <= 65536, "GRANT_SIZE")
    finally:
        os.close(fd)
    parsed = json.loads(data)
    require(json.dumps(parsed, separators=(",", ":"), ensure_ascii=False).encode() == data,
            "GRANT_NOT_CANONICAL")
    return parsed


def digest(data):
    return hashlib.sha256(data.encode()).hexdigest()


class ReservationStore:
    """SQLite FULL-sync privileged store; no caller can delete a spent key."""

    def __init__(self, db, privileged=True):
        if privileged:
            require(os.geteuid() == 0, "HOST_ADMIN_REQUIRED")
            secure_admin_path(os.path.dirname(db))
        self.db = db
        self.attempt_dir = os.path.dirname(db)
        was_new = not os.path.exists(db)
        self.conn = sqlite3.connect(db, timeout=3, isolation_level=None)
        self.conn.execute("PRAGMA journal_mode=DELETE")
        self.conn.execute("PRAGMA synchronous=FULL")
        self.conn.execute("PRAGMA locking_mode=NORMAL")
        self.conn.execute("CREATE TABLE IF NOT EXISTS consumed "
                          "(approval TEXT PRIMARY KEY, run TEXT NOT NULL, sha TEXT NOT NULL, "
                          "qualification TEXT NOT NULL, consumed_at INTEGER NOT NULL)")
        if was_new:
            os.chmod(db, 0o600)
            fd = os.open(os.path.dirname(db), os.O_RDONLY | os.O_DIRECTORY)
            try:
                os.fsync(fd)
            finally:
                os.close(fd)
        if privileged:
            secure_admin_path(db, file=True)
            require((os.stat(db).st_mode & 0o777) == 0o600, "DB_MODE_INVALID")

    def reserve(self, request, grant, now=None, inject=None):
        now = int(time.time() * 1000) if now is None else now
        fields = ["approvalId", "runId", "candidateSha", "qualificationDigest",
                  "sourceDigest", "operatorDigest", "environmentId"]
        read_exact(request, fields)
        read_exact(grant, fields + ["kind", "expiresAt"])
        require(grant["kind"] == "ASTRA012-INDEPENDENT-OPERATOR-GRANT-v1", "GRANT_TYPE")
        require(all(grant[x] == request[x] for x in fields), "NOT_INDEPENDENTLY_GRANTED")
        require(bool(UUID.fullmatch(request["approvalId"])) and
                bool(RUN.fullmatch(request["runId"])) and
                bool(HEX40.fullmatch(request["candidateSha"])) and
                all(bool(HEX64.fullmatch(request[k])) for k in
                    ["qualificationDigest", "sourceDigest", "operatorDigest"]) and
                bool(RUN.fullmatch(request["environmentId"])) and
                type(grant["expiresAt"]) is int and now < grant["expiresAt"] <= now + 1800000,
                "GRANT_SCOPE_OR_EXPIRY")
        # Durable independent tombstone BEFORE the transaction. A crash or unknown
        # commit cannot free the signed approval; runner has no delete authority.
        attempt = os.path.join(self.attempt_dir, "spent-" + request["approvalId"])
        try:
            fd = os.open(attempt, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW, 0o600)
        except FileExistsError:
            raise Blocked("ASTRA012_BLOCKED: ALREADY_CONSUMED_OR_UNKNOWN")
        try:
            os.write(fd, (digest(json.dumps(request, sort_keys=True)) + "\\n").encode())
            os.fsync(fd)
        finally:
            os.close(fd)
        dfd = os.open(self.attempt_dir, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW)
        try:
            os.fsync(dfd)
        finally:
            os.close(dfd)
        # BEGIN IMMEDIATE serializes competing processes, tombstone is never deleted.
        try:
            self.conn.execute("BEGIN IMMEDIATE")
            existing = self.conn.execute("SELECT approval FROM consumed WHERE approval=?",
                                         (request["approvalId"],)).fetchone()
            require(existing is None, "ALREADY_CONSUMED_OR_UNKNOWN")
            self.conn.execute("INSERT INTO consumed VALUES (?,?,?,?,?)",
                              (request["approvalId"], request["runId"], request["candidateSha"],
                               request["qualificationDigest"], now))
            if inject == "before-commit":
                raise OSError("injected uncertain failure")
            self.conn.execute("COMMIT")  # SQLite FULL journal durable commit before response.
            if inject == "after-commit":
                raise OSError("injected lost acknowledgement")
            return {"status": "CONSUMED", "approvalId": request["approvalId"],
                    "candidateSha": request["candidateSha"], "qualificationDigest":
                    request["qualificationDigest"]}
        except Exception:
            if self.conn.in_transaction:
                self.conn.execute("ROLLBACK")
            raise

    def close(self):
        self.conn.close()


def serve(args):
    require(os.geteuid() == 0, "HOST_ADMIN_REQUIRED")
    secure_admin_path(args.state_dir)
    secure_admin_path(args.grants_dir)
    require(args.allowed_uid > 0, "UNPRIVILEGED_RUNNER_UID_REQUIRED")
    require(args.allowed_gid > 0, "UNPRIVILEGED_RUNNER_GID_REQUIRED")
    db = os.path.join(args.state_dir, "reservations.sqlite")
    store = ReservationStore(db)
    socket_path = os.path.join(args.state_dir, "reservation.sock")
    require(not os.path.lexists(socket_path), "EXISTING_SOCKET_REQUIRES_ADMIN_INSPECTION")
    server = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
    try:
        server.bind(socket_path)
        os.chown(socket_path, 0, args.allowed_gid)
        os.chmod(socket_path, 0o660)
        server.listen(8)
        while True:
            client, _ = server.accept()
            with client:
                try:
                    cred = client.getsockopt(socket.SOL_SOCKET, socket.SO_PEERCRED, 12)
                    pid, uid, gid = struct.unpack("3i", cred)
                    require(uid == args.allowed_uid and gid == args.allowed_gid,
                            "UNTRUSTED_RUNNER_PEER")
                    client.settimeout(3)
                    data = client.recv(8193)
                    require(len(data) <= 8192 and data.endswith(b"\n"),
                            "REQUEST_FORMAT")
                    request = json.loads(data.strip())
                    require(type(request) is dict, "REQUEST_FORMAT")
                    approval = request.get("approvalId", "")
                    require(type(approval) is str and UUID.fullmatch(approval),
                            "GRANT_ID_INVALID")
                    # Privileged grant is installed by a different admin/operator,
                    # not generated by the candidate, and cannot be reset by runner.
                    grant_path = os.path.join(args.grants_dir, approval + ".json")
                    grant = canonical_read(grant_path)
                    result = store.reserve(request, grant)
                    client.sendall((json.dumps(result, separators=(",", ":")) + "\n").encode())
                except Exception:
                    # No details/signatures/keys leave the privileged process.
                    try:
                        client.sendall(b'{"status":"BLOCKED"}\n')
                    except OSError:
                        pass
    finally:
        server.close()
        store.close()
        # Do not unlink the socket to permit retries by runner; admin cleanup only.


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--state-dir", required=True)
    parser.add_argument("--grants-dir", required=True)
    parser.add_argument("--allowed-uid", required=True, type=int)
    parser.add_argument("--allowed-gid", required=True, type=int)
    args = parser.parse_args()
    serve(args)


if __name__ == "__main__":
    main()
