#!/usr/bin/env python3
"""Offline candidate-specific consistency verifier; separate draft, not authorization.
Use only a separately reviewed verifier and independently supplied exact pins.
No SQL, provider connection, migration runner, key handling or deployment.
"""
import argparse
import hashlib
import os
from pathlib import Path
import re
import stat
import subprocess
import sys
import types

FROZEN="8bb23dd31a516c16bc3e6544a25ef0cf9bb7403b"
FROZEN_TREE="672bd8dbb97bf92c6c4b74c41dbeba3bcb541fa7"
RUNTIME="6790b9eb66a3f643011358d2b49edf8fd0c4326b"
RUNTIME_TREE="bb7638b1a4bcfc94c682b6bed7225fc01d953a4a"
HISTORICAL_RUNTIME="91a8231e463bd89c6870867d420a67bad05b919e"
RELEASE="63ffcda44d9aeb418a5c4b06e05fbb7a35077325"
RELEASE_TREE="b5a7d50da0eb5608ed51f7f72f8d6169d712d0d3"
COMBINED="ccbbbd6745c2aad13877eb9add1dd6241b4e71d6"
COMBINED_PREVIOUS="a60f09326a87d8162175b27ea8a0ded1c91eda65"
COMBINED_INITIAL="5ae77432fafb1768cf3cb474e9ad549ea0ac5ed6"
HISTORICAL_COMBINED="b0b3c8a974694d7ca851fb5a71cfc6cc296f4df7"
HISTORICAL_COMBINED_TREE="d47d26ed4fe9d0c6f1ada30c6e53df7e9cbd095f"
COMBINED_TREE="6e88eb2606d104ad7e67355972c8625a63caf025"
WEB="fbba274426129119dfaa1bc2dc542223a9ed55b0"
APP="4c74f802fd98be74f7ba49610ae8607359d0630e"
HARNESS="72302fe01cef65f6137d90d7b9b1903c0fd97997"
RECOVERY="9c71619083f61ecdd208223ed2334ca3fa3801a9"
HISTORICAL="scripts/release/rc2_operator_preflight.py"
HISTORICAL_BLOB="5caa3d0d2a88a3930a9caa06e15b5fd0c7cd03f3"
LEDGER="docs/RC2_MIGRATION_BLOBS.tsv"
LEDGER_BLOB="2ddb4814f6bfd383f4acccac38a510f8ba71baea"
# Explicit old and new modes/blobs against immutable frozen RC2. None = addition.
ROWS={
    ".github/workflows/cloud-booking-performance.yml":(None,"100644:10e586de4215d55eee72135f6cc2164fb0fbbed6"),
    ".github/workflows/cloud-connected-harness.yml":(None,"100644:1b3fbc765dd1c78bdb87b68814c1f61006e7fdff"),
    ".github/workflows/cloud-downstream-lifecycle.yml":(None,"100644:1cecbbbb73fca03a4df98578dca8f0908096839c"),
    ".github/workflows/cloud-staff-confirmation.yml":(None,"100644:20ba9ce372895245972ca8bb3732a31a5b1863b7"),
    ".github/workflows/full-tree-pg17-security.yml":("100644:825f55c3d9cbbcc30221a3be257544ed376c8254","100644:5f4f0f48104c4861899d15b03a8c4375b59302e3"),
    ".github/workflows/phase3-release.yml":("100644:00c4f18043239fb8a5ddd422f4fff61653a18a72","100644:e10a256075423a76863cc0d8857729030d378469"),
    ".github/workflows/rc1-preparation.yml":("100644:16f91878f6893a3889a8eda371c7c9f550fc048d","100644:49195b5d0cab439b7ceed488cc8c5c228e7b6224"),
    ".github/workflows/rc2-connected-runtime.yml":(None,"100644:c38acf52602f19fa8a77f2f8721fd7f721f44364"),
    ".github/workflows/rc2-fullstack-synthetic.yml":(None,"100644:54615dd5c1209d0cd4b309ccb70284f77c13a88a"),
    ".github/workflows/rc2-pending-staff-checkpoint.yml":(None,"100644:a362e43be0a21caf71bf05a5e24de7559109916c"),
    ".github/workflows/rc2-sixth-browser.yml":(None,"100644:e9ebfa05386ffc50c207f945052428cd18103a4f"),
    ".github/workflows/rc2-sixth-runtime.yml":(None,"100644:bb35eff2ac06df400292a882f8d9568db885e842"),
    ".github/workflows/staff-appointment-lifecycle-pg17.yml":("100644:ecd9eaf227be19f40942810bdf58f59d9e8c835d","100644:2ac535427ac2fabc07148bee9575921a34398f09"),
    "docs/AI_HANDOFF.md":("100644:9ac6bd09e748200c980cad58879ef3a7d8a1b85a","100644:6a8f500e3fa862a1eedf61cd5534f744683c14da"),
    "docs/RC2_CONNECTED_RUNTIME.md":(None,"100644:ed2191923e4f1d495a752ee8806d08e4d405ede8"),
    "docs/RC2_FULLSTACK_SYNTHETIC_HANDOFF.md":(None,"100644:03a698d5cff811af935578bcdff48d44e54ae04e"),
    "docs/RC2_PENDING_STAFF_CHECKPOINT.md":(None,"100644:10f8897e5605ec1b403144235be88aadd7bd6e9d"),
    "docs/RC2_SIXTH_FRONTEND_NAMES.json":(None,"100644:6ba389c618c364c628deb9039f1aba58cb28e61e"),
    "docs/RC2_SIXTH_RELEASE.md":(None,"100644:8dd2829b79128ce60ad289ba2f3b252d92a9b2fa"),
    "docs/RC2_SIXTH_RUNTIME.md":(None,"100644:a08003ef7e52036556f138fd3a789322e688d59b"),
    "scripts/ci/rc2_booking_candidate_gate.py":(None,"100644:ad90149c8c86920df5faf9d498d1e2c364ba4135"),
    "scripts/ci/rc2_sixth_candidate_gate.py":(None,"100644:9aaff174ace96cc621cb51344ce9c98975a9bde5"),
    "scripts/ci/rc2_sixth_frontend_gate.mjs":(None,"100644:146a6e94564d8144d6fd19aff180b44dbe111ca6"),
    "scripts/connected-runtime/pending_checkpoint.py":(None,"100644:4c678ccb3377ddd738d3942c667fb099470edb7d"),
    "scripts/connected-runtime/probe.mjs":(None,"100644:ac5bddeff35a59d16d26513331c6e2037349c1b0"),
    "scripts/connected-runtime/qualify_pending.py":(None,"100644:6a645651c9e293ad14ae8d788df1aebd04eab059"),
    "scripts/connected-runtime/receipts.py":(None,"100644:1b0048bc6e4929c15756c30a98038c68194237a5"),
    "scripts/connected-runtime/relay.py":(None,"100644:0daf1897ccf9143395eab46f6494861089743d25"),
    "scripts/connected-runtime/runtime.py":(None,"100644:47dae00590ce3499e2d3e9670c2fbeaa91f1773f"),
    "scripts/connected-runtime/sixth_admission.py":(None,"100644:10e6bad0ab633c435c11d6f46410a5e48fe70fec"),
    "scripts/connected-runtime/test_pending_checkpoint.py":(None,"100644:d88eb2a8198f8ba31bd490adc776fba8eb0cd04f"),
    "scripts/connected-runtime/test_receipts.py":(None,"100644:df23fa86ad71ddf3e9cfd1a33c086dc0795555fe"),
    "scripts/connected-runtime/test_sixth_admission.py":(None,"100644:8d798e25bcb036f7f0a70ce656f866e8d33242c3"),
    "scripts/connected-runtime/test_startup.py":(None,"100644:4f06465ac57f840d2c63ed590d9afaed284180b8"),
    "scripts/fullstack-synthetic/rehearse.py":(None,"100644:65a414531e44e8f1cfb85dad418cfeb5fa0a3841"),
    "web/src/booking-contract.d.mts":("100644:de379b39d1b718e447b7d50de7d7820fce22f485","100644:ecd160297195031c094976d586716978c935b36a"),
    "web/src/booking-contract.mjs":("100644:24b7e395c6f696ef7febbda52d68051ba864a9eb","100644:cfa848b29d9f8b52f8023cf8e53eb54334d9226f"),
    "web/src/pages/staff/StaffAccessPages.tsx":("100644:f03285ff49bd9bbfb27930df687b1eea625583a5","100644:de6945409fa8d465bcee25ba2b3987214120f02a"),
    "web/src/public-site/slots.mjs":("100644:958acabddeda66067299fe3ec7713684b37e440b","100644:1fd5a9ca1f6d30c4af13f4b722d4a316fe4e5366"),
    "web/tests/booking-performance-route.browser.mjs":(None,"100644:6b089226f4f182f2856572c6d8af6e3c1d45c230"),
    "web/tests/booking-performance.browser.mjs":(None,"100644:c0471472c7cfcf4523029b5355d8c5b4998f83c6"),
    "web/tests/booking-performance.test.mjs":(None,"100644:e7f8b78bcdccf4e93fa91ec48a707e5269b8aec3"),
    "web/tests/connected/README.md":(None,"100644:525dc9b2933e2992876f8aefd5ae9b709cdadd3f"),
    "web/tests/connected/booking-performance.browser.mjs":(None,"100644:b6b3a0b8f48b20841dc6fd8184ad9979075a8c01"),
    "web/tests/connected/case-diagnostics.mjs":(None,"100644:a00f6e9f4c5ece1d105c035cd89e8da43ad42660"),
    "web/tests/connected/downstream-actions.browser.mjs":(None,"100644:40cc476c8ef78ac85b704743501746b6d0986434"),
    "web/tests/connected/downstream-actions.mjs":(None,"100644:7fe58fc0626c98fb7aece868396be87254761925"),
    "web/tests/connected/downstream-actions.test.mjs":(None,"100644:86c456ef8f321b7caca09ed3d222998f77510cfd"),
    "web/tests/connected/pending-checkpoint.mjs":(None,"100644:6180aa85e738971084b874f3224114211001aa00"),
    "web/tests/connected/pending-checkpoint.test.mjs":(None,"100644:b1e84103d4ebc0905b3ea8aa2199e6fd678a672f"),
    "web/tests/connected/public-diagnostics.mjs":(None,"100644:3c53a119e1bd52125328685278ec2329459c3bad"),
    "web/tests/connected/run.mjs":(None,"100644:f437590e25681f0a6a7d52ebe3bb42695ad85ec5"),
    "web/tests/connected/runtime-guard.mjs":(None,"100644:91054ae8dc70a85329fc0a25a11db60ecddf92e4"),
    "web/tests/connected/runtime-guard.test.mjs":(None,"100644:6f56a9066a8b764f2fcddccb9021cccc3f6c0371"),
    "web/tests/fixtures/booking-frozen-reference.mjs":(None,"100644:846ec532df427cb6737b178de2d7f6daf542256c"),
    "web/tests/fixtures/staff-confirmation-http.mjs":(None,"100644:e84a0c20e06d0f2f1563949f5d68a52df35ca7b8"),
    "web/tests/staff-access-confirmation.browser.test.mjs":(None,"100644:4fd7d0ff057e066823d755dffa71cb78210c05ef"),
    "web/tests/staff-inventory-operator.browser.test.mjs":("100644:f7fe41fe4b74fb9a3c01e27fff9bb9dc105e51c0","100644:4e0344686cb943eb06a51e91272b316a48922ce3"),
}

class Blocked(Exception):pass

def need(ok,reason):
    if not ok:raise Blocked(reason)

def git(root,*args):
    env={k:v for k,v in os.environ.items() if not k.startswith("GIT_")}
    env.update(GIT_NO_LAZY_FETCH="1",GIT_NO_REPLACE_OBJECTS="1",GIT_OPTIONAL_LOCKS="0",
               GIT_TERMINAL_PROMPT="0",GIT_CONFIG_NOSYSTEM="1",GIT_CONFIG_GLOBAL="/dev/null")
    result=subprocess.run(["git","-c","core.fsmonitor=false","-c","core.hooksPath=/dev/null",
                           "-c","core.fileMode=true","-c","protocol.allow=never",*args],
                          cwd=root,env=env,stdout=subprocess.PIPE,stderr=subprocess.DEVNULL,
                          check=False,timeout=30)
    need(result.returncode==0,"GIT_LOCAL_OBJECT_OR_ANCESTRY_UNAVAILABLE")
    return result.stdout

def value(root,*args):return git(root,*args).decode("ascii").strip()

def blob(raw):return hashlib.sha1(b"blob "+str(len(raw)).encode()+b"\0"+raw).hexdigest()

def tree(root,ref,path=None):
    args=["ls-tree","-r","-z",ref]+(["--",path] if path else [])
    out={}
    for line in git(root,*args).split(b"\0"):
        if not line:continue
        meta,name=line.split(b"\t",1)
        mode,kind,sha=meta.decode("ascii").split()
        name=name.decode("utf-8")
        need(kind=="blob" and mode in ("100644","100755") and name not in out,"SOURCE_MODE_OR_PATH")
        out[name]=mode+":"+sha
    return out

def verify_source(root,expected):
    need(expected==RELEASE,"INCORRECT_PINNED_SOURCE")
    need(Path(git(root,"rev-parse","--show-toplevel").decode().strip()).resolve()==root,
         "INCORRECT_CHECKOUT_ROOT")
    need(value(root,"rev-parse","HEAD")==expected and value(root,"rev-parse","HEAD^{tree}")==RELEASE_TREE,
         "INCORRECT_PINNED_SOURCE")
    need(value(root,"rev-parse","HEAD^")==RUNTIME,"INCORRECT_RUNTIME_PARENT")
    need(value(root,"rev-parse",FROZEN+"^{tree}")==FROZEN_TREE,"INCORRECT_FROZEN_TREE")
    need(value(root,"rev-parse",RUNTIME+"^{tree}")==RUNTIME_TREE,"INCORRECT_RUNTIME_TREE")
    for ref in (FROZEN,RECOVERY,HISTORICAL_RUNTIME):git(root,"merge-base","--is-ancestor",ref,RUNTIME)
    need(value(root,"rev-parse",COMBINED+"^{tree}")==COMBINED_TREE and
         value(root,"rev-list","--parents","-n","1",COMBINED).split()==[COMBINED,COMBINED_PREVIOUS] and
         value(root,"rev-list","--parents","-n","1",COMBINED_PREVIOUS).split()==[COMBINED_PREVIOUS,COMBINED_INITIAL] and
         value(root,"rev-list","--parents","-n","1",COMBINED_INITIAL).split()==[COMBINED_INITIAL,HISTORICAL_COMBINED] and
         value(root,"rev-parse",HISTORICAL_COMBINED+"^{tree}")==HISTORICAL_COMBINED_TREE and
         value(root,"rev-list","--parents","-n","1",HISTORICAL_COMBINED).split()==[HISTORICAL_COMBINED,HARNESS,APP],
         "INCORRECT_COMBINED_PROVENANCE")
    need(value(root,"rev-parse",COMBINED+":web")==WEB and value(root,"rev-parse","HEAD:web")==WEB,
         "UNAPPROVED_FRONTEND_TREE")
    actual=tree(root,expected);frozen=tree(root,FROZEN);wanted=dict(frozen)
    for name,(old,new) in ROWS.items():
        need(frozen.get(name)==old,"HISTORICAL_MANIFEST_DISCREPANCY")
        wanted[name]=new
    need(actual==wanted,"UNAPPROVED_CANDIDATE_DELTA")
    need(not git(root,"status","--porcelain=v1","--untracked-files=all","--ignore-submodules=none")
         and not git(root,"ls-files","--others","-z"),"UNEXPECTED_WORKTREE_CHANGE")
    # Check every source byte and mode, including files hidden by index flags.
    for name,row in actual.items():
        mode,sha=row.split(":")
        file=root/name
        need(file.is_file() and not file.is_symlink() and file.resolve()==file,
             "UNEXPECTED_SOURCE_FILE")
        need(blob(file.read_bytes())==sha,"UNEXPECTED_SOURCE_BYTES")
        need(bool(file.stat().st_mode&stat.S_IXUSR)==(mode=="100755"),"UNEXPECTED_SOURCE_MODE")
    need(actual.get(LEDGER)=="100644:"+LEDGER_BLOB and
         actual.get(HISTORICAL)=="100644:"+HISTORICAL_BLOB,"HISTORICAL_GUARD_DRIFT")
    # Reuse original ledger requirements, independently compare historical and current trees.
    lines=(root/LEDGER).read_text(encoding="utf-8").splitlines()
    need(len(lines)==24 and lines[0].startswith("# sequence\t"),"MANIFEST_DISCREPANCY")
    versions=[];ordered={}
    for index,line in enumerate(lines[1:],1):
        seq,mode,sha,name=line.split("\t")
        match=re.fullmatch(r"supabase/migrations/([0-9]{14})_[a-z0-9_]+\.sql",name)
        need(seq==f"{index:02d}" and mode=="100644" and re.fullmatch("[0-9a-f]{40}",sha)
             and match is not None and name not in ordered,"MANIFEST_DISCREPANCY")
        versions.append(match.group(1));ordered[name]=mode+":"+sha
    need(len(versions)==23 and versions==sorted(set(versions)),"MANIFEST_SEQUENCE")
    need(ordered==tree(root,FROZEN,"supabase/migrations")==tree(root,COMBINED,"supabase/migrations")
         ==tree(root,RUNTIME,"supabase/migrations")==tree(root,expected,"supabase/migrations"),"MIGRATION_TREE_DRIFT")
    need(set((root/"supabase/migrations").iterdir())=={root/name for name in ordered},
         "UNEXPECTED_MIGRATION_FILE")
    return versions,ordered

def historical_packet_verifier(root):
    # Execute only the exact already-reviewed historical source, without importing
    # candidate modules through ambient PYTHONPATH or emitting __pycache__.
    raw=(root/HISTORICAL).read_bytes()
    need(blob(raw)==HISTORICAL_BLOB,"HISTORICAL_GUARD_DRIFT")
    module=types.ModuleType("historical_packet_verifier")
    exec(compile(raw,HISTORICAL,"exec"),module.__dict__)
    return module

def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--checkout",type=Path,required=True)
    parser.add_argument("--expected-source",required=True)
    parser.add_argument("--expected-verifier-blob",required=True,
                        help="independently reviewed verifier Git blob; not a value derived from this executable in operator use")
    parser.add_argument("--target",choices=("synthetic-staging","production"),required=True)
    parser.add_argument("--purpose",choices=("synthetic-regression","operator-reviewed"),required=True)
    parser.add_argument("--evidence",type=Path,required=True)
    args=parser.parse_args()
    historical=None
    try:
        need(re.fullmatch("[0-9a-f]{40}",args.expected_verifier_blob) and
             blob(Path(__file__).read_bytes())==args.expected_verifier_blob,"INCORRECT_VERIFIER_BLOB")
        root=args.checkout.resolve(strict=True)
        evidence=args.evidence.absolute()
        need(evidence.is_file() and not evidence.is_symlink() and
             not evidence.resolve().is_relative_to(root),"EVIDENCE_MUST_BE_PRIVATE_OUTSIDE_CHECKOUT")
        evidence=evidence.resolve(strict=True)
        versions,ordered=verify_source(root,args.expected_source)
        historical=historical_packet_verifier(root)
        # Exact original packet schema, purpose, target, history and every
        # attestation/digest predicate; no transformation or synthetic promotion.
        count=historical.verify_packet(evidence,args.purpose,args.target,args.expected_source,versions)
        print("CANDIDATE OFFLINE CONSISTENCY PASS:",args.purpose,args.target,
              f"prefix={count} remaining={23-count}")
        for i,(name,row) in enumerate(ordered.items(),1):
            if i>count:
                mode,sha=row.split(":")
                print(f"{i:02d}\t{mode}\t{sha}\t{name}")
        print("NO SQL EXECUTED / NO HOSTED ACCESS / NO AUTHORIZATION GRANTED.")
        print("Independent human approval, physical schema and actual managed recovery remain required.")
        return 0
    except Exception as exc:
        reason=str(exc) if isinstance(exc,Blocked) or (historical and isinstance(exc,historical.Blocked)) else "INVALID_OR_UNREADABLE_LOCAL_INPUT"
        print("CANDIDATE_PREFLIGHT_BLOCKED:",reason,file=sys.stderr)
        return 1

if __name__=="__main__":sys.exit(main())
