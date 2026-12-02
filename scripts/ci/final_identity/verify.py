"""ASTRA-004 offline identity evidence. Never an admission or connected-execution gate."""
import argparse
import copy
import json
import re
import subprocess
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[2]
PINS_FILE = HERE / "reviewed_pr174.json"
HEX = re.compile(r"[0-9a-f]{40}\Z")
class Refused(Exception):
    pass

def require(value, label):
    if not value:
        raise Refused(label)

def git(*args):
    try:
        return subprocess.check_output(
            ["git", *args], cwd=ROOT, stderr=subprocess.PIPE, timeout=40
        ).decode("utf-8").strip()
    except (OSError, subprocess.CalledProcessError, subprocess.TimeoutExpired):
        raise Refused("GIT_READ_FAILED") from None

def valid_sha(value):
    return isinstance(value, str) and HEX.fullmatch(value) is not None and value != "0" * 40

def validate(pins, authority=None, tree_rows=None, names=None, phase3=None):
    """Pure policy evaluator. All fixture overrides are synthetic, never read as authority."""
    require(isinstance(pins, dict) and pins.get("schema") == 1, "SCHEMA")
    head, tree, web = (pins.get(k) for k in ("authority_commit", "authority_tree", "web_tree"))
    require(all(valid_sha(s) for s in (head, tree, web)), "MISSING_IDENTITY")
    require(isinstance(authority, dict) and bool(authority), "AUTHORITY_MISSING")
    require(authority.get("sha") == head, "HEAD_IDENTITY")
    require(authority.get("tree") == tree, "TREE_IDENTITY")
    require(authority.get("web") == web, "WEB_IDENTITY")
    require(authority.get("parent") == "eab16a241e2aa14f6b4c81869e0c74fa20b4ee05", "PARENT_IDENTITY")
    require(isinstance(tree_rows, dict), "TREE_MISSING")
    require(tree_rows.get("web") == ("040000", web), "WEB_TREE")
    migrations = pins.get("migrations")
    require(isinstance(migrations, list) and len(migrations) == 23, "MIGRATION_COUNT")
    require(len({r[0] for r in migrations if isinstance(r, list) and len(r) == 3}) == 23, "MIGRATION_DUPLICATE")
    actual_migrations = {p:v for p,v in tree_rows.items() if p.startswith("supabase/migrations/")}
    expected_migrations = {}
    for row in migrations:
        require(isinstance(row, list) and len(row) == 3, "MIGRATION_FORMAT")
        path, mode, sha = row
        require(isinstance(path, str) and path.startswith("supabase/migrations/") and path.endswith(".sql")
                and mode == "100644" and valid_sha(sha), "MIGRATION_ROW")
        expected_migrations[path] = (mode, sha)
    require(actual_migrations == expected_migrations, "MIGRATION_IDENTITY")
    for key in ("names",):
        row = pins.get(key)
        require(isinstance(row, dict) and row.get("count") == 342, "NAME_POLICY")
        require(row.get("path") == "scripts/ci/seventh_isolated/names.json"
                and row.get("mode") == "100644" and valid_sha(row.get("blob")), "NAME_PIN")
        require(tree_rows.get(row["path"]) == (row["mode"], row["blob"]), "MANIFEST_IDENTITY")
    require(isinstance(names, list) and len(names) == 342
            and len(set(names)) == 342
            and all(isinstance(s, str) and s for s in names), "NAME_ROWS")
    for label, path in (
        ("migration_ledger", "docs/RC2_MIGRATION_BLOBS.tsv"),
        ("phase3_workflow", ".github/workflows/phase3-web.yml"),
        ("package_lock", "web/package-lock.json"),
        ("historical_guard", "scripts/ci/seventh_isolated/check.py"),
    ):
        item = pins.get("provenance", {}).get(label)
        require(isinstance(item, dict) and item.get("path") == path
                and item.get("mode") == "100644" and valid_sha(item.get("blob")), "PIN_FORMAT")
        require(tree_rows.get(path) == (item["mode"], item["blob"]), "PROVENANCE_PIN")
    require(isinstance(phase3, str) and
            "'web/**'" in phase3 and
            "'.github/workflows/phase3-web.yml'" in phase3 and
            "npm ci --ignore-scripts --no-audit --no-fund" in phase3 and
            "npm test" in phase3 and "npm run build" in phase3 and
            "node --check tests/integration/smoke.mjs" in phase3 and
            "service_role|sb_secret_|SUPABASE_SERVICE_ROLE_KEY" in phase3,
            "PHASE3_CONTRACT")
    return "OFFLINE_IDENTITY_MATCH_NOT_ADMISSION"

def rows(ref):
    result = {}
    for line in git("ls-tree", "-r", ref).splitlines():
        metadata, path = line.split("\t", 1)
        mode, typ, sha = metadata.split()
        require(typ == "blob" and valid_sha(sha) and path not in result, "TREE_RECORD")
        result[path] = (mode, sha)
    mode, typ, sha = git("ls-tree", ref, "web").split("\t")[0].split()
    require(mode == "040000" and typ == "tree", "WEB_ENTRY")
    result["web"] = (mode, sha)
    return result

def real():
    pins = json.loads(PINS_FILE.read_text(encoding="utf-8"))
    head = pins["authority_commit"]
    require(git("rev-parse", "HEAD") != head, "CHILD_EXPECTED")
    require(git("merge-base", "HEAD", head) == head, "CHILD_ANCESTRY")
    commits = git("rev-list", "--first-parent", "--reverse", head+"..HEAD").splitlines()
    require(1 <= len(commits) <= 8, "CHILD_COMMIT_BOUND")
    previous = head
    for commit in commits:
        require(git("rev-list", "--parents", "-n", "1", commit) == commit+" "+previous,
                "CHILD_LINEAR_HISTORY")
        previous = commit
    require(previous == git("rev-parse", "HEAD"), "CHILD_HEAD")
    allowed = {
        "scripts/ci/final_identity/reviewed_pr174.json",
        "scripts/ci/final_identity/verify.py",
        "scripts/ci/final_identity/test_verify.py",
        ".github/workflows/astra-final-identity-offline.yml",
        "docs/ASTRA004_IDENTITY_HANDOFF.md",
    }
    changed = set(git("diff", "--name-only", head, "HEAD").splitlines())
    require(changed <= allowed and changed, "CHILD_SCOPE")
    require(not git("status", "--porcelain", "--untracked-files=all"), "DIRTY_CHECKOUT")
    authority = {
        "sha":git("rev-parse", head),
        "tree":git("rev-parse", head+"^{tree}"),
        "web":git("rev-parse", head+":web"),
        "parent":git("rev-parse", head+"^"),
    }
    names = json.loads(git("show",head+":scripts/ci/seventh_isolated/names.json"))
    phase3 = git("show",head+":.github/workflows/phase3-web.yml")
    print(validate(pins,authority,rows(head),names,phase3))

if __name__ == "__main__":
    try:
        require(sys.argv[1:] == ["verify"], "ENTRYPOINT_DISABLED")
        real()
    except (Refused, KeyError, TypeError, ValueError, OSError) as exc:
        print("ASTRA004_REFUSED:"+str(exc), file=sys.stderr)
        sys.exit(1)
