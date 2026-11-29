#!/usr/bin/env python3
"""Disposable Git worktrees and synthetic evidence only."""
import copy
import hashlib
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
ROOT=Path(__file__).resolve().parents[2]
from rc2_candidate_preflight import RELEASE,FROZEN,HISTORICAL,LEDGER,blob,historical_packet_verifier
PREVIOUS_RELEASE="c603861f298828049d7a2b2150fd4e81fd9bb453"
SCRIPT=ROOT/"scripts/operator/rc2_candidate_preflight.py"
def git(*args,cwd=ROOT):
    return subprocess.check_output(["git",*args],cwd=cwd,text=True,stderr=subprocess.DEVNULL).strip()
def main():
    with tempfile.TemporaryDirectory(prefix="dawney-operator-synthetic-") as tmp:
        temp=Path(tmp);work=temp/"candidate";old=temp/"frozen";packet=temp/"packet.json"
        git("worktree","add","--detach",str(work),RELEASE)
        try:
            git("worktree","add","--detach",str(old),FROZEN)
            try:
                subprocess.run([sys.executable,"-B",str(old/"scripts/release/rc2_operator_preflight_test.py")],
                               cwd=old,check=True)
                print("PASS: actual unchanged historical RC2 verifier regression")
            finally:git("worktree","remove","--force",str(old))
            historical=historical_packet_verifier(work)
            versions=[row.split("\t")[3].split("/")[-1].split("_")[0]
                      for row in (work/LEDGER).read_text().splitlines()[1:]]
            verifier=blob(SCRIPT.read_bytes())
            def fixture(target):
                ref,count=historical.TARGETS[target]
                names=set(historical.REQUIRED)-({"staging_acceptance"} if target=="synthetic-staging" else set())
                evidence={}
                for name in names:
                    raw=("SYNTHETIC REGRESSION ONLY: "+name+"\n").encode()
                    (temp/(name+".txt")).write_bytes(raw)
                    evidence[name]={"status":"verified","reviewer":"synthetic-ci",
                                    "sha256":hashlib.sha256(raw).hexdigest()}
                return dict(purpose="synthetic-regression",target=target,project_ref=ref,
                            source_sha=RELEASE,history=versions[:count],attestations=evidence)
            def run(value,reason=None,target="synthetic-staging",expected=RELEASE,
                    purpose="synthetic-regression",pin=verifier,raw=None):
                packet.write_text(json.dumps(value) if raw is None else raw)
                cmd=[sys.executable,"-B",str(SCRIPT),"--checkout",str(work),
                     "--expected-source",expected,"--expected-verifier-blob",pin,
                     "--target",target,"--purpose",purpose,"--evidence",str(packet)]
                p=subprocess.run(cmd,cwd=ROOT,text=True,capture_output=True,timeout=90)
                if reason is None:
                    remaining=12 if target=="synthetic-staging" else 17
                    assert p.returncode==0 and "remaining="+str(remaining) in p.stdout and "NO AUTHORIZATION GRANTED" in p.stdout,(p.stdout,p.stderr)
                    assert len([line for line in p.stdout.splitlines() if "\tsupabase/migrations/" in line])==remaining
                    print("PASS: exact candidate",target,remaining,"pending, synthetic only")
                else:
                    assert p.returncode!=0 and "CANDIDATE_PREFLIGHT_BLOCKED: "+reason in p.stderr,(reason,p.stdout,p.stderr)
                    print("PASS: rejected",reason)
            good=fixture("synthetic-staging");run(good)
            run(fixture("production"),target="production")
            def mutate(key,val):
                p=copy.deepcopy(good);p[key]=val;return p
            run(good,"INCORRECT_VERIFIER_BLOB",pin="0"*40)
            run(good,"INCORRECT_PINNED_SOURCE",expected=FROZEN)
            run(good,"INCORRECT_PINNED_SOURCE",expected=PREVIOUS_RELEASE)
            run(mutate("source_sha",PREVIOUS_RELEASE),"INCORRECT_EVIDENCE_SOURCE")
            run(good,"WRONG_EVIDENCE_PURPOSE",purpose="operator-reviewed")
            run(good,"WRONG_ENVIRONMENT_CLASSIFICATION",target="production")
            run(mutate("source_sha",FROZEN),"INCORRECT_EVIDENCE_SOURCE")
            run(mutate("history",versions[:10]),"INCORRECT_HISTORY_LENGTH")
            run(mutate("history",versions[:10]+[versions[0]]),"DUPLICATE_HISTORY_VERSION")
            run(mutate("history",[versions[1],versions[0],*versions[2:11]]),"INCORRECT_HISTORY_SEQUENCE")
            run(mutate("history",versions[:10]+["99999999999999"]),"UNEXPECTED_HISTORY_VERSION")
            run(good,"DUPLICATE_EVIDENCE_KEY",raw='{"purpose":"synthetic-regression",'+json.dumps(good)[1:])
            bad=copy.deepcopy(good);del bad["attestations"]["physical_schema"]
            run(bad,"INCOMPLETE_PREREQUISITES")
            for name in ("owner_scope_approval","independent_backup_verification","independent_destination_capacity","independent_restore_acceptance"):
                bad=copy.deepcopy(good);del bad["attestations"][name]
                run(bad,"INCOMPLETE_PREREQUISITES")
            bad=fixture("production");del bad["attestations"]["staging_acceptance"]
            run(bad,"INCOMPLETE_PREREQUISITES",target="production")
            bad=copy.deepcopy(good);bad["attestations"]["physical_schema"]["status"]="unverified"
            run(bad,"UNVERIFIED_PREREQUISITE")
            artifact=temp/"physical_schema.txt";data=artifact.read_bytes();artifact.unlink()
            run(good,"MISSING_PREREQUISITE_ARTIFACT");artifact.write_bytes(b"changed")
            run(good,"PREREQUISITE_ARTIFACT_DIGEST_MISMATCH");artifact.write_bytes(data)
            f=work/"web/src/booking-contract.mjs";data=f.read_bytes();mode=f.stat().st_mode
            f.write_bytes(data+b"\n// synthetic drift\n");run(good,"UNEXPECTED_WORKTREE_CHANGE");f.write_bytes(data)
            f.unlink();run(good,"UNEXPECTED_WORKTREE_CHANGE");f.write_bytes(data)
            f.chmod(mode|0o100);run(good,"UNEXPECTED_WORKTREE_CHANGE");f.chmod(mode)
            extra=work/"unauthorized.txt";extra.write_text("synthetic");run(good,"UNEXPECTED_WORKTREE_CHANGE");extra.unlink()
            extra=work/"web/.env.local";extra.write_text("synthetic");run(good,"UNEXPECTED_WORKTREE_CHANGE");extra.unlink()
            git("update-index","--assume-unchanged",str(f.relative_to(work)),cwd=work)
            try:
                f.write_bytes(data+b"\n// concealed synthetic drift\n")
                run(good,"UNEXPECTED_SOURCE_BYTES");f.write_bytes(data)
                f.chmod(mode|0o100);run(good,"UNEXPECTED_SOURCE_MODE");f.chmod(mode)
            finally:
                f.write_bytes(data);git("update-index","--no-assume-unchanged",str(f.relative_to(work)),cwd=work)
            print("PASS: historical + exact candidate source and packet negative regression; NO HOSTED OPERATIONS")
        finally:git("worktree","remove","--force",str(work))
if __name__=="__main__":main()
