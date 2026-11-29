#!/usr/bin/env python3
"""Nonproduction candidate-specific source/count gate. Frozen release guard remains unchanged.
The exact reviewed PR head authenticates this gate's own blob (no self-referential hash).
Never use this helper as hosted operator approval or for a tag/manual release.
"""
import hashlib
import json
import os
from pathlib import Path
import stat
import subprocess
import sys
import tempfile

ROOT=Path(__file__).resolve().parents[2]
FROZEN="8bb23dd31a516c16bc3e6544a25ef0cf9bb7403b"
RUNTIME="91a8231e463bd89c6870867d420a67bad05b919e"
COMBINED="b0b3c8a974694d7ca851fb5a71cfc6cc296f4df7"
COMBINED_TREE="d47d26ed4fe9d0c6f1ada30c6e53df7e9cbd095f"
APPLICATION="4c74f802fd98be74f7ba49610ae8607359d0630e"
HARNESS="72302fe01cef65f6137d90d7b9b1903c0fd97997"
BRANCH="ai/astra/rc2-booking-release-integration-20261129"
BASE_BRANCH="ai/astra/rc2-connected-runtime-20261128"
SELF="scripts/ci/rc2_booking_candidate_gate.py"
ROWS={
    ".github/workflows/cloud-booking-performance.yml":("100644","10e586de4215d55eee72135f6cc2164fb0fbbed6"),
    ".github/workflows/cloud-connected-harness.yml":("100644","1b3fbc765dd1c78bdb87b68814c1f61006e7fdff"),
    ".github/workflows/full-tree-pg17-security.yml":("100644","25364afd5ebe5b97e32ab1ce70de080d2f9bb4b9"),
    ".github/workflows/phase3-release.yml":("100644","3545525944273d902a2ffe0ae2959fa6a50d03e3"),
    "web/src/booking-contract.d.mts":("100644","ecd160297195031c094976d586716978c935b36a"),
    "web/src/booking-contract.mjs":("100644","cfa848b29d9f8b52f8023cf8e53eb54334d9226f"),
    "web/src/public-site/slots.mjs":("100644","1fd5a9ca1f6d30c4af13f4b722d4a316fe4e5366"),
    "web/tests/booking-performance-route.browser.mjs":("100644","6b089226f4f182f2856572c6d8af6e3c1d45c230"),
    "web/tests/booking-performance.browser.mjs":("100644","c0471472c7cfcf4523029b5355d8c5b4998f83c6"),
    "web/tests/booking-performance.test.mjs":("100644","e7f8b78bcdccf4e93fa91ec48a707e5269b8aec3"),
    "web/tests/connected/booking-performance.browser.mjs":("100644","b6b3a0b8f48b20841dc6fd8184ad9979075a8c01"),
    "web/tests/connected/case-diagnostics.mjs":("100644","a00f6e9f4c5ece1d105c035cd89e8da43ad42660"),
    "web/tests/connected/public-diagnostics.mjs":("100644","3c53a119e1bd52125328685278ec2329459c3bad"),
    "web/tests/connected/README.md":("100644","6d36a553fcca9198352a0691204b13a6158e48c8"),
    "web/tests/connected/run.mjs":("100644","6b7bdceb44667169dbd4ff2a4dfb33bbc3818ba2"),
    "web/tests/connected/runtime-guard.mjs":("100644","65be07355a36f86aadba0e4592ba0ef64cd456cd"),
    "web/tests/connected/runtime-guard.test.mjs":("100644","6f56a9066a8b764f2fcddccb9021cccc3f6c0371"),
    "web/tests/fixtures/booking-frozen-reference.mjs":("100644","846ec532df427cb6737b178de2d7f6daf542256c"),
}
BASELINE_TESTS=314
BOOKING_TESTS=(
    "full 90-day 5-minute Manila policy equals the actual frozen Chromium complete slot-set digest",
    "complete slot-set equivalence against frozen reference across boundaries and DST",
    "one converter handles gaps/folds and exact UTC readback without cross-zone contamination",
    "bounded per-generation cache keeps the complete offset scan and no global formatter state",
)

class Blocked(Exception):pass

def need(ok,reason):
    if not ok:raise Blocked(reason)

def git(*args,root=ROOT):
    return subprocess.check_output(["git","-c","core.fileMode=true",*args],cwd=root,stderr=subprocess.DEVNULL)

def tree(ref,root=ROOT):
    rows={}
    for raw in git("ls-tree","-r","-z",ref,root=root).split(b"\0"):
        if not raw:continue
        meta,path=raw.split(b"\t",1);mode,kind,blob=meta.decode("ascii").split()
        path=path.decode("utf-8")
        need(kind=="blob" and mode in ("100644","100755") and path not in rows,"unsupported source object")
        rows[path]=(mode,blob)
    return rows

def identity():
    event=json.loads(Path(os.environ["GITHUB_EVENT_PATH"]).read_text())
    pr=event["pull_request"];head=pr["head"];base=pr["base"]
    expected=os.environ.get("EXPECTED_HEAD_SHA")
    need(os.environ.get("GITHUB_ACTIONS")=="true" and os.environ.get("GITHUB_EVENT_NAME")=="pull_request"
         and os.environ.get("GITHUB_REPOSITORY")=="cmlagatuz/dawney-clinic"
         and event["repository"]["id"]==222492572 and head["repo"]["id"]==base["repo"]["id"]==222492572
         and head["ref"]==BRANCH and base["ref"]==BASE_BRANCH and base["sha"]==RUNTIME
         and pr["draft"] is True and head["sha"]==expected,"candidate PR identity")
    return expected

def verify(root,expected,generated=False):
    need(git("rev-parse","HEAD",root=root).decode().strip()==expected,"head identity")
    need(git("rev-parse","HEAD^",root=root).decode().strip()==RUNTIME,"runtime parent identity")
    git("merge-base","--is-ancestor",FROZEN,RUNTIME,root=root)
    # Combined input is independently pinned by the exact runtime. Its accepted
    # app/harness blobs are also imported as literal rows below.
    actual=tree(expected,root);wanted=tree(RUNTIME,root)
    need(SELF not in wanted and SELF in actual and actual[SELF][0]=="100644","gate source identity")
    wanted.update(ROWS);wanted[SELF]=actual[SELF]
    need(actual==wanted,"unexpected source path/blob/mode")
    need(not git("status","--porcelain=v1","--untracked-files=all",root=root),"dirty/untracked source")
    # Ignore only exact generated output directories in the post-npm stage;
    # pristine source stage permits no ignored inputs at all.
    other=set(git("ls-files","--others","--directory",root=root).decode().splitlines())
    need(other.issubset({"web/node_modules/","web/dist/"} if generated else set()),"untracked or ignored input")
    for name,(mode,sha) in actual.items():
        p=root/name
        need(p.is_file() and not p.is_symlink(),"source file type")
        data=p.read_bytes()
        need(hashlib.sha1(b"blob "+str(len(data)).encode()+b"\0"+data).hexdigest()==sha,"source bytes")
        need(bool(p.stat().st_mode&stat.S_IXUSR)==(mode=="100755"),"source mode")
    need(git("rev-parse","HEAD:web",root=root).decode().strip()=="3ec309cae3960a02dd4023c1ac1934d5dfa8cc09","combined web tree")
    need(git("rev-parse","HEAD:supabase",root=root).decode().strip()=="8750a8be478c56acc5b6e9740946138f0b2f39f7","backend tree")
    need(git("rev-parse","HEAD:scripts/recovery",root=root).decode().strip()=="f105bb506be210707683eb5e4a988383b0ee49ad","recovery tree")
    need(git("rev-parse","HEAD:scripts/browser",root=root).decode().strip()=="47d679efd65b4bcbd11e017a8c96f2d24c5b965d","browser driver tree")
    need(actual["docs/RC2_MIGRATION_BLOBS.tsv"]==("100644","2ddb4814f6bfd383f4acccac38a510f8ba71baea"),"migration ledger")
    # Exact test file blob is in ROWS; explicitly account for all four added tests.
    text=(root/"web/tests/booking-performance.test.mjs").read_text()
    need(all(text.count("test('"+name+"'")==1 for name in BOOKING_TESTS),"additional test names")
    return BASELINE_TESTS+len(BOOKING_TESTS)

def historical():
    with tempfile.TemporaryDirectory(prefix="dawney-frozen-guard-") as tmp:
        work=Path(tmp)/"tree"
        git("worktree","add","--detach",str(work),FROZEN)
        try:
            env=dict(os.environ,EXPECTED_HEAD_SHA=FROZEN)
            subprocess.run(["bash","scripts/ci/rc2_backend_source_guard.sh"],cwd=work,env=env,check=True)
        finally:git("worktree","remove","--force",str(work))

def negative(expected):
    with tempfile.TemporaryDirectory(prefix="dawney-candidate-negative-") as tmp:
        work=Path(tmp)/"tree";git("worktree","add","--detach",str(work),expected)
        try:
            need(verify(work,expected)==318,"positive fixture")
            def deny(label,ref=expected):
                try:verify(work,ref)
                except Blocked:print("PASS: candidate rejects "+label);return
                raise Blocked("negative control accepted "+label)
            deny("incorrect identity","0"*40)
            p=work/"web/src/booking-contract.mjs";raw=p.read_bytes()
            p.write_bytes(raw+b"\n// drift\n");deny("modified bytes");p.write_bytes(raw)
            p.unlink();deny("deleted source");p.write_bytes(raw)
            mode=p.stat().st_mode;p.chmod(mode|stat.S_IXUSR);deny("mode drift");p.chmod(mode)
            extra=work/"unauthorized-source.txt";extra.write_text("synthetic");deny("untracked input");extra.unlink()
            extra=work/"web/.env.local";extra.write_text("synthetic");deny("ignored input");extra.unlink()
        finally:git("worktree","remove","--force",str(work))

if __name__=="__main__":
    try:
        need(len(sys.argv)==2 and sys.argv[1] in ("verify","negative","frontend-count"),"invalid operation")
        expected=identity()
        # verify can be called again after the earlier locked npm/build step.
        count=verify(ROOT,expected,generated=sys.argv[1]!="negative")
        if sys.argv[1]=="frontend-count":print(count)
        elif sys.argv[1]=="negative":negative(expected)
        else:
            historical()
            print("PASS: exact candidate path/blob/mode, frozen historical guard and 314+4 frontend test manifest; NONPRODUCTION ONLY")
    except Exception as exc:
        print("RC2_BOOKING_CANDIDATE_BLOCKED: "+(str(exc) if isinstance(exc,Blocked) else "controlled source verification failure"),file=sys.stderr)
        sys.exit(1)
