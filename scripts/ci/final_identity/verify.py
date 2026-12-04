"""ASTRA-005 immutable offline release-source identity. NEVER admission."""
import argparse
import json
import re
import subprocess
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[2]
PINS_FILE = HERE / "reviewed_pr174.json"

# Independent frozen Git objects: verified against PR174 by external SOL/PM review.
AUTHORITY_SHA = "de8d227ba5b89433c6ea60c792101b2f5ac2e24c"
AUTHORITY_TREE = "686e7cd9e5a7e0a2cc926055a43be1e30abaf792"
AUTHORITY_PARENT = "eab16a241e2aa14f6b4c81869e0c74fa20b4ee05"
WEB_TREE = "f428a7451d99e57fad53eb772910e7cd9a5e0b49"
# This is the Git blob digest of the *frozen ledger*, not a candidate-provided digest.
LEDGER_BLOB = "e96898272694d3a810d85abbf5abed62eaa3ad35"
ALLOWED_ADDITIONS = frozenset((
    ".github/workflows/astra-final-identity-offline.yml",
    "docs/ASTRA004_IDENTITY_HANDOFF.md",
    "scripts/ci/final_identity/reviewed_pr174.json",
    "scripts/ci/final_identity/test_verify.py",
    "scripts/ci/final_identity/verify.py",
))
PIN_PATHS = {
    "migration_ledger": "docs/RC2_MIGRATION_BLOBS.tsv",
    "phase3_workflow": ".github/workflows/phase3-web.yml",
    "package_lock": "web/package-lock.json",
    "historical_guard": "scripts/ci/seventh_isolated/check.py",
}
SHA = re.compile(r"[0-9a-f]{40}\Z")
MIGRATION_PATH = re.compile(r"supabase/migrations/[0-9]{14}_[a-z0-9_]+\.sql\Z")

class Refused(Exception):
    pass

def require(ok, label):
    if not ok:
        raise Refused(label)

def git(*args):
    try:
        return subprocess.check_output(
            ["git", *args], cwd=ROOT, stderr=subprocess.PIPE, timeout=40
        ).decode("utf-8").strip()
    except (OSError, subprocess.CalledProcessError, subprocess.TimeoutExpired, UnicodeError):
        raise Refused("GIT_READ_FAILED") from None

def valid_sha(value):
    return type(value) is str and SHA.fullmatch(value) is not None and value != "0" * 40

def exact_keys(value, keys, label):
    require(type(value) is dict and set(value) == set(keys), label)

def no_duplicate_keys(pairs):
    obj = {}
    for key, value in pairs:
        require(key not in obj, "DUPLICATE_JSON_KEY")
        obj[key] = value
    return obj

def reject_constant(value):
    raise Refused("NON_JSON_NUMBER")

def load_json(data):
    try:
        return json.loads(data, object_pairs_hook=no_duplicate_keys, parse_constant=reject_constant)
    except (ValueError, TypeError, UnicodeError, RecursionError) as exc:
        raise Refused("INVALID_JSON") from exc

def load_ledger():
    require(git("hash-object", str(PINS_FILE)) == LEDGER_BLOB, "LEDGER_DIGEST")
    return load_json(PINS_FILE.read_text(encoding="utf-8"))

def validate(pins, authority=None, tree_rows=None, names=None, phase3=None):
    """Strict pure validator; overrides in the test suite are never trusted policy."""
    exact_keys(pins, ("schema", "authority_commit", "authority_tree", "web_tree",
                       "names", "provenance", "migrations"), "LEDGER_KEYS")
    require(type(pins["schema"]) is int and pins["schema"] == 1, "SCHEMA")
    require(all(valid_sha(pins[k]) for k in ("authority_commit", "authority_tree", "web_tree")),
            "MISSING_IDENTITY")
    require(pins["authority_commit"] == AUTHORITY_SHA
            and pins["authority_tree"] == AUTHORITY_TREE
            and pins["web_tree"] == WEB_TREE, "FROZEN_AUTHORITY")
    require(type(authority) is dict and bool(authority), "AUTHORITY_MISSING")
    require(authority.get("sha") == AUTHORITY_SHA, "HEAD_IDENTITY")
    require(authority.get("tree") == AUTHORITY_TREE, "TREE_IDENTITY")
    require(authority.get("web") == WEB_TREE, "WEB_IDENTITY")
    require(authority.get("parent") == AUTHORITY_PARENT, "PARENT_IDENTITY")
    require(type(tree_rows) is dict, "TREE_MISSING")
    require(tree_rows.get("web") == ("040000", WEB_TREE), "WEB_TREE")
    migrations = pins["migrations"]
    require(type(migrations) is list and len(migrations) == 23, "MIGRATION_COUNT")
    expected_migrations = {}
    for row in migrations:
        require(type(row) is list and len(row) == 3, "MIGRATION_FORMAT")
        path, mode, sha = row
        require(type(path) is str and MIGRATION_PATH.fullmatch(path) is not None
                and mode == "100644" and valid_sha(sha), "MIGRATION_ROW")
        require(path not in expected_migrations, "MIGRATION_DUPLICATE")
        expected_migrations[path] = (mode, sha)
    actual_migrations = {p: v for p, v in tree_rows.items()
                         if p.startswith("supabase/migrations/")}
    require(actual_migrations == expected_migrations, "MIGRATION_IDENTITY")
    manifest = pins["names"]
    exact_keys(manifest, ("path", "mode", "blob", "count"), "NAME_KEYS")
    require(type(manifest["count"]) is int and manifest["count"] == 342, "NAME_POLICY")
    require(manifest["path"] == "scripts/ci/seventh_isolated/names.json"
            and manifest["mode"] == "100644" and valid_sha(manifest["blob"]), "NAME_PIN")
    require(tree_rows.get(manifest["path"]) == (manifest["mode"], manifest["blob"]),
            "MANIFEST_IDENTITY")
    require(type(names) is list and len(names) == 342
            and all(type(s) is str and bool(s) for s in names)
            and len(set(names)) == 342, "NAME_ROWS")
    provenance = pins["provenance"]
    exact_keys(provenance, PIN_PATHS, "PROVENANCE_KEYS")
    for label, path in PIN_PATHS.items():
        item = provenance[label]
        exact_keys(item, ("path", "mode", "blob"), "PIN_KEYS")
        require(item["path"] == path and item["mode"] == "100644"
                and valid_sha(item["blob"]), "PIN_FORMAT")
        require(tree_rows.get(path) == (item["mode"], item["blob"]), "PROVENANCE_PIN")
    require(type(phase3) is str
            and "'web/**'" in phase3
            and "'.github/workflows/phase3-web.yml'" in phase3
            and "npm ci --ignore-scripts --no-audit --no-fund" in phase3
            and "npm test" in phase3 and "npm run build" in phase3
            and "node --check tests/integration/smoke.mjs" in phase3
            and "service_role|sb_secret_|SUPABASE_SERVICE_ROLE_KEY" in phase3,
            "PHASE3_CONTRACT")
    return "OFFLINE_IDENTITY_MATCH_NOT_ADMISSION"

def rows(ref):
    result = {}
    for line in git("ls-tree", "-r", ref).splitlines():
        metadata, path = line.split("\t", 1)
        mode, typ, sha = metadata.split()
        require(typ == "blob" and valid_sha(sha) and path not in result, "TREE_RECORD")
        result[path] = (mode, sha)
    metadata = git("ls-tree", ref, "web").split("\t")[0].split()
    require(len(metadata) == 3, "WEB_ENTRY")
    mode, typ, sha = metadata
    require(mode == "040000" and typ == "tree", "WEB_ENTRY")
    result["web"] = (mode, sha)
    return result

def verify_additions():
    """Diff from frozen PR174, not from untrusted ledger-specified authority."""
    raw = git("diff", "--no-renames", "--name-status", AUTHORITY_SHA, "HEAD")
    changed = {}
    for line in raw.splitlines():
        status, path = line.split("\t", 1)
        require(path not in changed, "CHILD_DUPLICATE_PATH")
        changed[path] = status
    require(set(changed) == ALLOWED_ADDITIONS
            and all(status == "A" for status in changed.values()), "CHILD_EXACT_ADDITIONS")
    tree = rows("HEAD")
    require(all(tree.get(path, ("", ""))[0] == "100644" for path in ALLOWED_ADDITIONS),
            "CHILD_FILE_MODE")
    return tree

def verify_child(expected_head, expected_tree):
    # These two values MUST come from an external review / GitHub PR event.
    # Never read them from the candidate ledger or compute the expectation from HEAD.
    require(valid_sha(expected_head) and valid_sha(expected_tree), "REVIEW_BINDING_FORMAT")
    actual_head = git("rev-parse", "HEAD")
    require(actual_head == expected_head, "REVIEW_CHILD_SHA")
    require(git("rev-parse", "HEAD^{tree}") == expected_tree, "REVIEW_CHILD_TREE")
    require(actual_head != AUTHORITY_SHA, "CHILD_EXPECTED")
    require(git("rev-parse", AUTHORITY_SHA) == AUTHORITY_SHA, "AUTHORITY_COMMIT")
    require(git("rev-parse", AUTHORITY_SHA + "^{tree}") == AUTHORITY_TREE,
            "AUTHORITY_TREE_OBJECT")
    require(git("rev-parse", AUTHORITY_SHA + "^") == AUTHORITY_PARENT,
            "AUTHORITY_PARENT_OBJECT")
    require(git("merge-base", "HEAD", AUTHORITY_SHA) == AUTHORITY_SHA, "CHILD_ANCESTRY")
    commits = git("rev-list", "--first-parent", "--reverse",
                  AUTHORITY_SHA + "..HEAD").splitlines()
    require(1 <= len(commits) <= 12, "CHILD_COMMIT_BOUND")
    previous = AUTHORITY_SHA
    for commit in commits:
        require(git("rev-list", "--parents", "-n", "1", commit) == commit + " " + previous,
                "CHILD_LINEAR_HISTORY")
        previous = commit
    require(previous == actual_head, "CHILD_HEAD")
    verify_additions()
    require(not git("status", "--porcelain", "--untracked-files=all"), "DIRTY_CHECKOUT")

def real(expected_head, expected_tree):
    pins = load_ledger()
    verify_child(expected_head, expected_tree)
    authority = {
        "sha": git("rev-parse", AUTHORITY_SHA),
        "tree": git("rev-parse", AUTHORITY_SHA + "^{tree}"),
        "web": git("rev-parse", AUTHORITY_SHA + ":web"),
        "parent": git("rev-parse", AUTHORITY_SHA + "^"),
    }
    names = load_json(git("show", AUTHORITY_SHA + ":scripts/ci/seventh_isolated/names.json"))
    phase3 = git("show", AUTHORITY_SHA + ":.github/workflows/phase3-web.yml")
    print(validate(pins, authority, rows(AUTHORITY_SHA), names, phase3))

def main():
    parser = argparse.ArgumentParser(description="Offline identity check; NEVER an admission")
    parser.add_argument("operation", choices=("verify",))
    parser.add_argument("--expected-head", required=True,
                        help="SHA pinned by GitHub PR event or independent reviewer")
    parser.add_argument("--expected-tree", required=True,
                        help="tree pinned by independent GitHub commit object lookup")
    args = parser.parse_args()
    real(args.expected_head, args.expected_tree)

if __name__ == "__main__":
    try:
        main()
    except (Refused, KeyError, TypeError, ValueError, OSError, IndexError) as exc:
        print("ASTRA005_REFUSED:" + str(exc), file=sys.stderr)
        sys.exit(1)
