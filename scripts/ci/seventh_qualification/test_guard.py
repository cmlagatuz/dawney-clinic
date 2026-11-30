"""Genuine Git/Bash disposable fixtures; never a final source approval."""
from dataclasses import replace
import os
from pathlib import Path
import subprocess
import tempfile
import unittest
import guard as g

ROOT = Path(__file__).resolve().parents[3]

def run(root, *args):
    return subprocess.run(args, cwd=root, check=True, capture_output=True,
                          text=True, timeout=30).stdout.strip()

def commit(root, msg):
    run(root,"git","add","-A")
    run(root,"git","commit","-qm",msg)
    return g.value(root,"rev-parse","HEAD")

def init(root):
    root.mkdir()
    run(root,"git","init","-q")
    run(root,"git","config","user.name","Synthetic CI")
    run(root,"git","config","user.email","ci@example.invalid")

def put(root, name, data):
    path = root/name
    path.parent.mkdir(parents=True,exist_ok=True)
    path.write_bytes(data)

class SourceTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)/"repo"
        init(self.root)
        put(self.root,g.READER,b"historical synthetic reader\n")
        put(self.root,"web/other.js",b"original\n")
        put(self.root,".gitignore",b"ignored.txt\n")
        for i in range(23):
            put(self.root,f"supabase/migrations/{i:02}.sql",f"-- fixture {i}\n".encode())
        self.base = commit(self.root,"base")
        put(self.root,g.READER,b"reviewed synthetic reader\n")
        put(self.root,"web/reviewed.js",b"reviewed import\n")
        head = commit(self.root,"reviewed candidate fixture")
        before,after=g.tree(self.root,self.base),g.tree(self.root,head)
        self.p=g.Policy(self.base,g.value(self.root,"rev-parse",self.base+"^{tree}"),
            head,g.value(self.root,"rev-parse","HEAD^{tree}"),
            g.value(self.root,"rev-parse","HEAD:web"),(self.base,),
            g.delta(before,after),g.migrations(before),after[g.READER][1])
    def verify(self,p=None):
        g.verify_source(self.root,p or self.p)
    def changed(self,name,data):
        put(self.root,name,data)
        head=commit(self.root,"unreviewed fixture")
        return replace(self.p,head=head,head_tree=g.value(self.root,"rev-parse","HEAD^{tree}"),
            web_tree=g.value(self.root,"rev-parse","HEAD:web"),parents=(self.p.head,))
    def test_reviewed_exact_tree(self):
        self.verify()
    def test_wrong_reader_blob(self):
        with self.assertRaisesRegex(g.Refused,"READER_BLOB"):
            self.verify(replace(self.p,reader=g.tree(self.root,self.base)[g.READER][1]))
    def test_tampered_bytes_even_assume_unchanged(self):
        run(self.root,"git","update-index","--assume-unchanged",g.READER)
        put(self.root,g.READER,b"tampered\n")
        with self.assertRaisesRegex(g.Refused,"SOURCE_BYTES"):
            self.verify()
    def test_tampered_mode(self):
        (self.root/g.READER).chmod(0o755)
        with self.assertRaisesRegex(g.Refused,"SOURCE_MODE"):
            self.verify()
    def test_wrong_web_tree(self):
        with self.assertRaisesRegex(g.Refused,"WEB_TREE_IDENTITY"):
            self.verify(replace(self.p,web_tree=g.value(self.root,"rev-parse",self.base+":web")))
    def test_wrong_root_tree(self):
        with self.assertRaisesRegex(g.Refused,"ROOT_TREE_IDENTITY"):
            self.verify(replace(self.p,head_tree=self.p.base_tree))
    def test_unexpected_parent(self):
        with self.assertRaisesRegex(g.Refused,"PARENT_IDENTITY"):
            self.verify(replace(self.p,parents=(self.p.head,)))
    def test_unapproved_source_import(self):
        p=self.changed("web/other.js",b"unapproved\n")
        with self.assertRaisesRegex(g.Refused,"UNAPPROVED_SOURCE_DELTA"):
            self.verify(p)
    def test_migration_identity_even_if_delta_lists_it(self):
        p=self.changed("supabase/migrations/00.sql",b"-- altered\n")
        p=replace(p,changes=g.delta(g.tree(self.root,self.base),g.tree(self.root,p.head)))
        with self.assertRaisesRegex(g.Refused,"MIGRATION_IDENTITY"):
            self.verify(p)
    def test_ignored_file(self):
        put(self.root,"ignored.txt",b"ignored unapproved source")
        with self.assertRaisesRegex(g.Refused,"UNTRACKED_OR_IGNORED"):
            self.verify()
    def test_unbound_identity(self):
        with self.assertRaisesRegex(g.Refused,"MISSING_EXACT_IDENTITY"):
            self.verify(replace(self.p,head="0"*40))

class DependencyTests(unittest.TestCase):
    def setUp(self):
        self.temp=tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.base=Path(self.temp.name)
        self.author=self.base/"author"
        init(self.author)
        self.origin=self.base/"origin.git"
        run(self.base,"git","init","--bare","-q",str(self.origin))
        self.ids=[]
        self.synthetic=[]
        for i,(ref,_,path,_,filename) in enumerate(g.DEPS):
            data=f"-- synthetic reviewed migration {i}\n".encode()
            put(self.author,path,data)
            sha=commit(self.author,f"reviewed {i}")
            self.ids.append(sha)
            self.synthetic.append((ref,sha,path,g.blob(data),filename))
        put(self.author,g.DEPS[0][2],b"-- unreviewed\n")
        self.moved=commit(self.author,"drift")
        run(self.author,"git","push","-q",str(self.origin),self.moved+":refs/heads/fixture")
        self.workflow=(ROOT/g.WORKFLOW).read_bytes()
        self.reader=(ROOT/g.READER).read_bytes()
        self.assertEqual(g.blob(self.reader),g.HISTORICAL_READER)
    def scenario(self, name, mode, drift=None, tamper=False):
        for i,sha in enumerate(self.ids):
            run(self.origin,"git","update-ref",f"refs/pull/{(40,43)[i]}/head",
                self.moved if drift==i else sha)
        checkout=self.base/name
        init(checkout)
        run(checkout,"git","remote","add","origin",str(self.origin))
        extracted=self.base/(name+"-runner")
        extracted.mkdir()
        # Only the isolated fixture substitutes synthetic candidate bytes and
        # dependency IDs. Production primitive accepts two literal reader pins.
        data=self.reader if mode=="historical" else b"synthetic candidate reader\n"
        shell=g.phase5a_step(self.workflow,g.HISTORICAL_READER if mode=="historical" else g.REVIEWED_READER)
        if mode=="candidate":
            shell=shell.replace(g.REVIEWED_READER,g.blob(data))
        for row,fixture in zip(g.DEPS,self.synthetic):
            shell=shell.replace(row[1],fixture[1])
        put(checkout,g.READER,data if not tamper else b"tampered reader\n")
        result=subprocess.run(["bash","-e","-o","pipefail","-c",shell],cwd=checkout,
            env={**os.environ,"RUNNER_TEMP":str(extracted),"GIT_TERMINAL_PROMPT":"0"},
            capture_output=True,text=True,timeout=30)
        return checkout,extracted/"phase5a-integration",result
    def test_historical_and_candidate_fetch(self):
        for mode in ("historical","candidate"):
            with self.subTest(mode=mode):
                root,out,result=self.scenario(mode,mode)
                self.assertEqual(result.returncode,0,result.stderr)
                g.verify_dependencies(root,out,self.synthetic)
    def test_wrong_reader_before_fetch(self):
        root,out,result=self.scenario("wrong","candidate",tamper=True)
        self.assertEqual(result.returncode,1)
        self.assertFalse(out.exists())
        with self.assertRaises(g.Refused):
            g.value(root,"rev-parse",self.synthetic[0][0])
    def test_both_dependency_heads_drift_in_both_contexts(self):
        for mode in ("historical","candidate"):
            for i in (0,1):
                with self.subTest(mode=mode,dependency=i):
                    root,out,result=self.scenario(mode+str(i),mode,drift=i)
                    self.assertEqual(result.returncode,1)
                    self.assertEqual(g.value(root,"rev-parse",self.synthetic[i][0]),self.moved)
                    self.assertFalse(out.exists())
    def test_extracted_migration_tamper(self):
        root,out,result=self.scenario("bytes","candidate")
        self.assertEqual(result.returncode,0)
        (out/self.synthetic[0][4]).write_bytes(b"tampered")
        with self.assertRaisesRegex(g.Refused,"EXTRACTED_MIGRATION_BYTES"):
            g.verify_dependencies(root,out,self.synthetic)
    def test_unapproved_reader_pin(self):
        with self.assertRaisesRegex(g.Refused,"READER_NOT_REVIEWED"):
            g.phase5a_step(self.workflow,g.blob(b"unreviewed"))
    def test_workflow_bytes_tamper(self):
        with self.assertRaisesRegex(g.Refused,"HISTORICAL_WORKFLOW_BLOB"):
            g.phase5a_step(self.workflow+b"\n",g.REVIEWED_READER)

class NameTests(unittest.TestCase):
    def setUp(self):
        self.names=g.names_manifest((ROOT/g.NAMES).read_bytes())
        self.lines=[f"ok {i} - {n}" for i,n in enumerate(self.names,1)]
        self.summary="\n# tests 335\n# pass 335\n# fail 0\n# cancelled 0\n# skipped 0\n# todo 0\n"
    def check(self,lines=None,summary=None,status=0):
        g.check_tap("\n".join(self.lines if lines is None else lines)
                    +(self.summary if summary is None else summary),self.names,status)
    def test_exact_proposed_names(self):
        self.check()
    def test_missing_name(self):
        with self.assertRaises(g.Refused):
            self.check(self.lines[:-1])
    def test_wrong_name(self):
        with self.assertRaisesRegex(g.Refused,"MANDATORY_TEST_NAMES"):
            self.check(["ok 1 - unreviewed"]+self.lines[1:])
    def test_duplicate_name(self):
        with self.assertRaisesRegex(g.Refused,"MANDATORY_TEST_NAMES"):
            self.check([self.lines[0],"ok 2 - "+self.names[0]]+self.lines[2:])
    def test_skipped(self):
        with self.assertRaises(g.Refused):
            self.check(summary=self.summary.replace("# skipped 0","# skipped 1"))
        with self.assertRaises(g.Refused):
            self.check([self.lines[0]+" # SKIP"]+self.lines[1:])
    def test_failed_cancelled_todo_and_nonzero(self):
        for key in ("fail","cancelled","todo"):
            with self.subTest(key=key),self.assertRaises(g.Refused):
                self.check(summary=self.summary.replace("# "+key+" 0","# "+key+" 1"))
        with self.assertRaises(g.Refused):
            self.check(status=1)
    def test_duplicate_summary(self):
        with self.assertRaises(g.Refused):
            self.check(summary=self.summary+"# tests 335\n")
    def test_manifest_tamper(self):
        with self.assertRaisesRegex(g.Refused,"NAME_MANIFEST_BLOB"):
            g.names_manifest((ROOT/g.NAMES).read_bytes()+b"\n")
    def test_no_candidate_entrypoint(self):
        p=subprocess.run([os.sys.executable,"-B",str(ROOT/"scripts/ci/seventh_qualification/guard.py"),"qualify"],
                         capture_output=True,text=True,timeout=10)
        self.assertEqual(p.returncode,1)
        self.assertIn("SEVENTH_QUALIFICATION_DISABLED",p.stderr)

if __name__=="__main__":
    unittest.main()
