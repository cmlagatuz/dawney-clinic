import json, pathlib, sys
sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[1]/"seventh_qualification"))
import guard as g
root=pathlib.Path(__file__).resolve().parents[3]
assembly="e03f7f5f7d8cd2fce4f28efe178bae7fc9896290"
base="ccbbbd6745c2aad13877eb9add1dd6241b4e71d6"
if sys.argv[1:]==["source"]:
    parent="a70b4d143f640695cc9a726f446b8d8ff567d539"
    intermediate="eab16a241e2aa14f6b4c81869e0c74fa20b4ee05"
    g.need(g.value(root,"rev-parse","HEAD^")==intermediate,"RECOVERY_PARENT")
    g.need(g.value(root,"rev-parse",intermediate+"^")==parent,"QUALIFICATION_PARENT")
    g.need(g.value(root,"rev-parse",parent+"^")==assembly,"ASSEMBLY_PARENT")
    g.need(set(g.delta(g.tree(root,parent),g.tree(root,intermediate)))=={".github/workflows/astra-seventh-isolated.yml"},"RECOVERY_WORKFLOW_SCOPE")
    g.need(set(g.delta(g.tree(root,intermediate),g.tree(root,"HEAD")))=={"scripts/ci/seventh_isolated/check.py"},"RECOVERY_GUARD_SCOPE")
    g.need(g.value(root,"rev-parse",assembly+"^{tree}")=="4f4c0f00fe96d937c3a8ac5611a79d07f1dcea0c","ASSEMBLY_TREE")
    g.need(g.value(root,"rev-parse",assembly+"^")==base,"FROZEN_PARENT")
    g.need(g.value(root,"rev-parse","HEAD:web")=="f428a7451d99e57fad53eb772910e7cd9a5e0b49","WEB_TREE")
    before=g.tree(root,assembly); after=g.tree(root,"HEAD")
    g.need(set(g.delta(before,after))=={".github/workflows/astra-seventh-isolated.yml","scripts/ci/seventh_isolated/check.py","scripts/ci/seventh_isolated/names.json"},"QUALIFICATION_SCOPE")
    g.need(g.migrations(after)==g.migration_ledger((root/g.LEDGER).read_bytes()),"MIGRATIONS")
    g.worktree(root,after)
elif sys.argv[1:]==["names"]:
    names=json.loads(pathlib.Path(__file__).with_name("names.json").read_text())
    g.need(len(names)==342,"COUNT")
    g.check_tap(sys.stdin.read(),names,0)
elif sys.argv[1:]==["fetch"]:
    import subprocess, os
    shell=g.phase5a_step((root/g.WORKFLOW).read_bytes(),g.REVIEWED_READER)
    subprocess.run(["bash","-e","-o","pipefail","-c",shell],cwd=root,check=True)
    g.verify_dependencies(root,pathlib.Path(os.environ["RUNNER_TEMP"])/"phase5a-integration")
else: raise SystemExit("disabled")
