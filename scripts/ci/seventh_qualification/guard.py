"""Offline seventh qualification primitives; no final candidate or execution route.

Only preparation verification is exposed by the CLI. The policy API is used by
disposable tests, not by an authorization workflow. A future independently
reviewed binding must supply literal candidate identities in trusted source.
"""
from dataclasses import dataclass
import hashlib
import json
from pathlib import Path
import re
import stat
import subprocess
import sys

BASE = "ccbbbd6745c2aad13877eb9add1dd6241b4e71d6"
BASE_TREE = "6e88eb2606d104ad7e67355972c8625a63caf025"
BASE_WEB = "fbba274426129119dfaa1bc2dc542223a9ed55b0"
READER = "web/src/staff-read-contract.mjs"
HISTORICAL_READER = "403cb2fd1710cb80b9b213271ebcb6b8257aeb27"
REVIEWED_READER = "deda6ede315c82dd98d369bef104b563e1ded047"
WORKFLOW = ".github/workflows/phase5a-staff-postgres.yml"
WORKFLOW_BLOB = "911122d60ee39f374b8c5daa8964ec80a9f55098"
LEDGER = "docs/RC2_MIGRATION_BLOBS.tsv"
LEDGER_BLOB = "2ddb4814f6bfd383f4acccac38a510f8ba71baea"
NAMES = "scripts/ci/seventh_qualification/names.json"
NAMES_BLOB = "3fac6dd6a32d88a0109fab941e5f7a2fe78a4d3e"
HISTORICAL_NAMES = "6ba389c618c364c628deb9039f1aba58cb28e61e"
DEPS = (
    ("refs/remotes/origin/phase5a-pr40", "7f6b7b4b12c6d5c04a049f5427b77704d560e4f0",
     "supabase/migrations/20261114072200_phase4_taxonomy_trigger_chow_chow_guard.sql",
     "028cbdcfb96e15d297a9458322e1108c46a8b035", "chowchow-guard.sql"),
    ("refs/remotes/origin/phase5a-pr43", "2749f810a2d5195e974949cb8e23d4495a8b0d11",
     "supabase/migrations/20261114090000_phase4_public_booking_contract.sql",
     "929f327141d9e5bb2be220d5685c6ce3f28c253c", "booking.sql"),
)
PREP_PATHS = frozenset((
    ".github/workflows/astra-seventh-qualification-prep.yml",
    "scripts/ci/seventh_qualification/guard.py",
    "scripts/ci/seventh_qualification/test_guard.py",
    NAMES, "docs/RC2_SEVENTH_QUALIFICATION_PREP.md",
))
HEX = re.compile(r"[0-9a-f]{40}")

class Refused(Exception):
    pass

def need(ok, reason):
    if not ok:
        raise Refused(reason)

def git(root, *args):
    try:
        return subprocess.check_output(
            ["git", "-c", "core.fileMode=true", *args], cwd=root,
            stderr=subprocess.PIPE, timeout=30)
    except (subprocess.CalledProcessError, subprocess.TimeoutExpired, OSError):
        raise Refused("GIT_OPERATION_FAILED") from None

def value(root, *args):
    return git(root, *args).decode("utf-8").strip()

def blob(data):
    return hashlib.sha1(b"blob " + str(len(data)).encode() + b"\0" + data).hexdigest()

def tree(root, ref):
    rows = {}
    for raw in git(root, "ls-tree", "-r", "-z", ref).split(b"\0"):
        if not raw:
            continue
        metadata, name = raw.split(b"\t", 1)
        mode, kind, sha = metadata.decode("ascii").split()
        name = name.decode("utf-8")
        need(kind == "blob" and mode in ("100644", "100755") and
             HEX.fullmatch(sha) and name not in rows, "UNSUPPORTED_TREE_ENTRY")
        rows[name] = (mode, sha)
    return rows

def delta(before, after):
    return {k: (before.get(k), after.get(k))
            for k in before.keys() | after.keys() if before.get(k) != after.get(k)}

def worktree(root, rows):
    # Compare actual bytes and executable mode even if Git index flags conceal
    # edits. Reject symlinked parent directories as well as symlinked leaves.
    for name, (mode, sha) in rows.items():
        p = root / name
        need(p.is_file() and not p.is_symlink() and p.resolve() == p,
             "SOURCE_FILE_TYPE")
        need(blob(p.read_bytes()) == sha, "SOURCE_BYTES")
        need(bool(p.stat().st_mode & stat.S_IXUSR) == (mode == "100755"),
             "SOURCE_MODE")
    need(not git(root, "status", "--porcelain=v1", "--untracked-files=all"),
         "DIRTY_SOURCE")
    # No generated output is allowed in this pre-dependency gate.
    need(not git(root, "ls-files", "--others", "-z"), "UNTRACKED_OR_IGNORED")

def migrations(rows):
    return {k: v for k, v in rows.items() if k.startswith("supabase/migrations/")}

def migration_ledger(data):
    need(blob(data) == LEDGER_BLOB, "MIGRATION_LEDGER_BLOB")
    out = {}
    for i, line in enumerate(data.decode("utf-8").splitlines()[1:], 1):
        seq, mode, sha, name = line.split("\t")
        need(seq == f"{i:02}" and mode == "100644" and HEX.fullmatch(sha)
             and name.startswith("supabase/migrations/") and name not in out,
             "MIGRATION_LEDGER_ROW")
        out[name] = (mode, sha)
    need(len(out) == 23, "MIGRATION_LEDGER_COUNT")
    return out

@dataclass(frozen=True)
class Policy:
    # Only trusted literal pins, never a policy loaded from the candidate.
    base: str
    base_tree: str
    head: str
    head_tree: str
    web_tree: str
    parents: tuple
    changes: dict
    migration_rows: dict
    reader: str

def verify_source(root, policy):
    root = Path(root).resolve()
    ids = (policy.base, policy.base_tree, policy.head, policy.head_tree,
           policy.web_tree, policy.reader, *policy.parents)
    need(all(isinstance(x, str) and HEX.fullmatch(x) and x != "0"*40
             for x in ids), "MISSING_EXACT_IDENTITY")
    need(value(root, "rev-parse", "HEAD") == policy.head, "HEAD_IDENTITY")
    need(value(root, "rev-parse", policy.base+"^{tree}") == policy.base_tree,
         "BASE_TREE_IDENTITY")
    need(tuple(value(root, "rev-list", "--parents", "-n", "1", policy.head).split()[1:])
         == policy.parents, "PARENT_IDENTITY")
    git(root, "merge-base", "--is-ancestor", policy.base, policy.head)
    need(value(root, "rev-parse", "HEAD^{tree}") == policy.head_tree, "ROOT_TREE_IDENTITY")
    need(value(root, "rev-parse", "HEAD:web") == policy.web_tree, "WEB_TREE_IDENTITY")
    before, after = tree(root, policy.base), tree(root, policy.head)
    need(delta(before, after) == policy.changes, "UNAPPROVED_SOURCE_DELTA")
    need(len(policy.migration_rows) == 23 and migrations(before) == policy.migration_rows
         and migrations(after) == policy.migration_rows, "MIGRATION_IDENTITY")
    need(after.get(READER) == ("100644", policy.reader), "READER_BLOB")
    worktree(root, after)

def phase5a_step(workflow_bytes, reader):
    # Extract exactly the reviewed shell. Do not take an arbitrary expected
    # reader from an environment variable. Only historical or accepted adapter.
    need(blob(workflow_bytes) == WORKFLOW_BLOB, "HISTORICAL_WORKFLOW_BLOB")
    need(reader in (HISTORICAL_READER, REVIEWED_READER), "READER_NOT_REVIEWED")
    text = workflow_bytes.decode("utf-8")
    start = "      - name: Check exact Phase5A staff queue reader and fetch pinned booking/taxonomy commits\n        shell: bash\n        run: |\n"
    end = "      - name: Install PostgreSQL client"
    need(text.count(start) == 1 and end in text.split(start)[1], "SOURCE_STEP_IDENTITY")
    lines = text.split(start)[1].split(end)[0].rstrip().splitlines()
    need(all(line.startswith("          ") for line in lines), "SOURCE_STEP_INDENT")
    shell = "\n".join(line[10:] for line in lines) + "\n"
    need(shell.count(HISTORICAL_READER) == 1 and all(shell.count(d[1]) == 1 for d in DEPS),
         "SOURCE_STEP_PINS")
    return shell.replace(HISTORICAL_READER, reader)

def verify_dependencies(root, extracted, deps=DEPS):
    # This is read-only verification after the real sourceStep fetch. Both
    # live refs must have been fetched in the same fresh checkout.
    for ref, sha, path, expected_blob, filename in deps:
        need(value(root, "rev-parse", ref) == sha, "DEPENDENCY_HEAD")
        need(tree(root, sha).get(path) == ("100644", expected_blob), "DEPENDENCY_MIGRATION")
        p = Path(extracted) / filename
        need(p.is_file() and not p.is_symlink() and blob(p.read_bytes()) == expected_blob,
             "EXTRACTED_MIGRATION_BYTES")

def names_manifest(data):
    need(blob(data) == NAMES_BLOB, "NAME_MANIFEST_BLOB")
    m = json.loads(data)
    need(m["version"] == 1 and m["status"] == "PROVISIONAL_NOT_AUTHORIZATION" and
         m["historicalManifestBlob"] == HISTORICAL_NAMES, "NAME_MANIFEST_IDENTITY")
    rows = m["tests"]
    need(len(rows) == 335 and len({x["name"] for x in rows}) == 335 and
         all(x["multiplicity"] == 1 and isinstance(x["name"], str) and x["name"]
             for x in rows), "NAME_MANIFEST_ROWS")
    for source, n in (("rc2",314),("booking",4),("staff",7),("astra",7),("cloud",3)):
        need(sum(x["source"] == source for x in rows) == n, "NAME_MANIFEST_GROUP")
    return tuple(x["name"] for x in rows)

def check_tap(output, names, status):
    need(type(status) is int and status == 0, "TEST_PROCESS_FAILED")
    expected = len(names)
    need(expected > 0 and len(set(names)) == expected, "EXPECTED_NAMES_INVALID")
    for key, n in (("tests",expected),("pass",expected),("fail",0),
                   ("cancelled",0),("skipped",0),("todo",0)):
        need(re.findall(r"^# "+key+r" ([0-9]+)\r?$", output, re.M) == [str(n)],
             "MANDATORY_TAP_TOTAL")
    # Match all top-level outcomes, not only successful lines; no directive.
    rows = re.findall(r"^(ok|not ok) ([0-9]+) - ([^\r\n]+)\r?$", output, re.M)
    need(len(rows) == expected and all(kind == "ok" and int(num) == i
         and not re.search(r"\s+#\s*(?:SKIP|TODO)\b", name, re.I)
         for i,(kind,num,name) in enumerate(rows,1)), "MANDATORY_TAP_SEQUENCE")
    need(sorted(name for _,_,name in rows) == sorted(names), "MANDATORY_TEST_NAMES")

def verify_preparation(root):
    root = Path(root).resolve()
    need(value(root, "rev-parse", BASE+"^{tree}") == BASE_TREE, "FROZEN_TREE")
    head = value(root, "rev-parse", "HEAD")
    old, current = tree(root, BASE), tree(root, head)
    changes = delta(old, current)
    need(set(changes) == PREP_PATHS and all(a is None and b[0] == "100644"
         for a,b in changes.values()), "PREPARATION_SCOPE")
    ledger = migration_ledger((root/LEDGER).read_bytes())
    verify_source(root, Policy(BASE,BASE_TREE,head,value(root,"rev-parse","HEAD^{tree}"),
                              BASE_WEB,(BASE,),changes,ledger,HISTORICAL_READER))
    names_manifest((root/NAMES).read_bytes())
    phase5a_step((root/WORKFLOW).read_bytes(), REVIEWED_READER)
    print("PREPARATION_ONLY: exact frozen tree, five CI additions, 23 migrations, provisional 335 names")

if __name__ == "__main__":
    try:
        if sys.argv[1:] != ["preparation"]:
            raise Refused("SEVENTH_QUALIFICATION_DISABLED")
        verify_preparation(Path(__file__).resolve().parents[3])
    except (Refused, ValueError, OSError, KeyError) as exc:
        print("SEVENTH_PREPARATION_REFUSED:", exc, file=sys.stderr)
        sys.exit(1)
