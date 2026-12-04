"""Pure synthetic ASTRA-004 positive and negative policy fixtures; no hosted access."""
import copy
import importlib.util
import json
import pathlib
import unittest
import subprocess
import tempfile
from unittest import mock

HERE = pathlib.Path(__file__).resolve().parent
spec = importlib.util.spec_from_file_location("astra004_verify", HERE / "verify.py")
v = importlib.util.module_from_spec(spec)
spec.loader.exec_module(v)

class IdentityFixtures(unittest.TestCase):
    def setUp(self):
        self.pins = json.loads((HERE / "reviewed_pr174.json").read_text())
        self.authority = {
            "sha": self.pins["authority_commit"],
            "tree": self.pins["authority_tree"],
            "web": self.pins["web_tree"],
            "parent": "eab16a241e2aa14f6b4c81869e0c74fa20b4ee05"
        }
        self.rows = {
            path: (mode, sha) for path, mode, sha in self.pins["migrations"]
        }
        self.rows["web"] = ("040000", self.pins["web_tree"])
        self.rows[self.pins["names"]["path"]] = ("100644", self.pins["names"]["blob"])
        self.rows.update({
            item["path"]: (item["mode"], item["blob"])
            for item in self.pins["provenance"].values()
        })
        self.names = [f"synthetic-test-{i:03d}" for i in range(342)]
        self.phase3 = """'web/**' '.github/workflows/phase3-web.yml'
npm ci --ignore-scripts --no-audit --no-fund
npm test
node --check tests/integration/smoke.mjs
npm run build
service_role|sb_secret_|SUPABASE_SERVICE_ROLE_KEY
"""
    def run_check(self, pins=None, authority=None, rows=None, names=None, phase3=None):
        return v.validate(
            self.pins if pins is None else pins,
            self.authority if authority is None else authority,
            self.rows if rows is None else rows,
            self.names if names is None else names,
            self.phase3 if phase3 is None else phase3,
        )
    def refuse(self, code, **changes):
        with self.assertRaisesRegex(v.Refused, code):
            self.run_check(**changes)
    def test_positive_immutable_source(self):
        self.assertEqual(self.run_check(), "OFFLINE_IDENTITY_MATCH_NOT_ADMISSION")
    def test_changed_head(self):
        a = dict(self.authority, sha="a"*40)
        self.refuse("HEAD_IDENTITY", authority=a)
    def test_changed_tree(self):
        self.refuse("TREE_IDENTITY", authority=dict(self.authority,tree="b"*40))
    def test_changed_parent(self):
        self.refuse("PARENT_IDENTITY", authority=dict(self.authority,parent="c"*40))
    def test_missing_authority(self):
        self.refuse("AUTHORITY_MISSING", authority={})
    def test_malformed_authority(self):
        self.refuse("AUTHORITY_MISSING", authority="not-json")
    def test_missing_identity(self):
        p=copy.deepcopy(self.pins);p["authority_commit"]="0"*40
        self.refuse("MISSING_IDENTITY",pins=p)
    def test_altered_web_tree(self):
        self.refuse("WEB_TREE",rows=dict(self.rows,web=("040000","a"*40)))
    def test_changed_manifest_blob(self):
        p=copy.deepcopy(self.pins);p["names"]["blob"]="a"*40
        self.refuse("MANIFEST_IDENTITY",pins=p)
    def test_duplicate_name(self):
        n=list(self.names);n[1]=n[0]
        self.refuse("NAME_ROWS",names=n)
    def test_missing_name(self):
        self.refuse("NAME_ROWS",names=self.names[:-1])
    def test_changed_pin(self):
        p=copy.deepcopy(self.pins);p["provenance"]["package_lock"]["blob"]="a"*40
        self.refuse("PROVENANCE_PIN",pins=p)
    def test_missing_pin(self):
        p=copy.deepcopy(self.pins);del p["provenance"]["package_lock"]
        self.refuse("PROVENANCE_KEYS",pins=p)
    def test_migration_change(self):
        rows=dict(self.rows)
        path=self.pins["migrations"][0][0]
        rows[path]=("100644","b"*40)
        self.refuse("MIGRATION_IDENTITY",rows=rows)
    def test_migration_removed(self):
        rows=dict(self.rows);del rows[self.pins["migrations"][0][0]]
        self.refuse("MIGRATION_IDENTITY",rows=rows)
    def test_phase3_required_checks_missing(self):
        self.refuse("PHASE3_CONTRACT",phase3="'web/**' 'phase3-web.yml' npm test")
    def test_policy_is_not_admission(self):
        self.assertNotIn("ADMITTED",self.run_check())

    def test_schema_bool_rejected(self):
        p=copy.deepcopy(self.pins); p["schema"]=True
        self.refuse("SCHEMA",pins=p)
    def test_schema_float_rejected(self):
        p=copy.deepcopy(self.pins); p["schema"]=1.0
        self.refuse("SCHEMA",pins=p)
    def test_names_float_rejected(self):
        p=copy.deepcopy(self.pins); p["names"]["count"]=342.0
        self.refuse("NAME_POLICY",pins=p)
    def test_names_bool_rejected(self):
        p=copy.deepcopy(self.pins); p["names"]["count"]=True
        self.refuse("NAME_POLICY",pins=p)
    def test_unknown_top_level_key_rejected(self):
        p=copy.deepcopy(self.pins); p["unreviewed"]="value"
        self.refuse("LEDGER_KEYS",pins=p)
    def test_unknown_nested_key_rejected(self):
        p=copy.deepcopy(self.pins); p["names"]["unreviewed"]=1
        self.refuse("NAME_KEYS",pins=p)
    def test_unknown_provenance_key_rejected(self):
        p=copy.deepcopy(self.pins); p["provenance"]["extra"]={}
        self.refuse("PROVENANCE_KEYS",pins=p)
    def test_unknown_provenance_field_rejected(self):
        p=copy.deepcopy(self.pins); p["provenance"]["package_lock"]["extra"]=1
        self.refuse("PIN_KEYS",pins=p)
    def test_malformed_migration_row_rejected(self):
        p=copy.deepcopy(self.pins); p["migrations"][0][0]="../outside.sql"
        self.refuse("MIGRATION_ROW",pins=p)
    def test_migration_duplicate_rejected(self):
        p=copy.deepcopy(self.pins); p["migrations"][1]=p["migrations"][0]
        self.refuse("MIGRATION_DUPLICATE",pins=p)
    def test_migration_bad_sha_type_rejected(self):
        p=copy.deepcopy(self.pins); p["migrations"][0][2]=1
        self.refuse("MIGRATION_ROW",pins=p)
    def test_malformed_names_type_rejected(self):
        n=list(self.names); n[3]=42
        self.refuse("NAME_ROWS",names=n)
    def test_coordinated_ledger_substitution_rejected(self):
        p=copy.deepcopy(self.pins)
        p["authority_commit"]="a"*40
        p["authority_tree"]="b"*40
        a=dict(self.authority,sha="a"*40,tree="b"*40)
        self.refuse("FROZEN_AUTHORITY",pins=p,authority=a)
    def test_duplicate_json_keys_rejected(self):
        with self.assertRaisesRegex(v.Refused, "DUPLICATE_JSON_KEY"):
            v.load_json('{"schema": 1, "schema": 1}')
    def test_duplicate_nested_json_keys_rejected(self):
        with self.assertRaisesRegex(v.Refused, "DUPLICATE_JSON_KEY"):
            v.load_json('{"names": {"count": 342, "count": 342}}')
    def test_invalid_json_number_rejected(self):
        with self.assertRaisesRegex(v.Refused, "NON_JSON_NUMBER"):
            v.load_json('{"schema": NaN}')
    def test_non_json_type_rejected(self):
        with self.assertRaisesRegex(v.Refused, "INVALID_JSON"):
            v.load_json('{"schema": 1.}')


class DisposableGitFixtures(unittest.TestCase):
    """Real local Git trees, commits, diffs and nonzero rejection, never hosted data."""
    def setUp(self):
        self.temp=tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.repo=pathlib.Path(self.temp.name)
        self.run_git("init", "-q")
        self.run_git("config","user.name","Synthetic Fixture")
        self.run_git("config","user.email","fixture@example.invalid")
        (self.repo/"web").mkdir()
        (self.repo/"web"/"index.html").write_text("fixture",encoding="utf-8")
        self.commit("parent baseline")
        self.parent=self.run_git("rev-parse","HEAD")
        (self.repo/"source.txt").write_text("frozen",encoding="utf-8")
        self.commit("reviewed authority")
        self.authority=self.run_git("rev-parse","HEAD")
        self.authority_tree=self.run_git("rev-parse","HEAD^{tree}")
        self.run_git("checkout","-q","-b","alternative",self.parent)
        (self.repo/"source.txt").write_text("substitute",encoding="utf-8")
        self.commit("coordinated substituted authority same immediate parent")
        self.alternative=self.run_git("rev-parse","HEAD")
        self.alternative_tree=self.run_git("rev-parse","HEAD^{tree}")
        self.run_git("checkout","-q","-b","reviewed-child",self.authority)
        for path in v.ALLOWED_ADDITIONS:
            file=self.repo/path
            file.parent.mkdir(parents=True,exist_ok=True)
            file.write_text("reviewed fixture: "+path+"\n",encoding="utf-8")
        self.commit("five exact reviewed additions")
        self.child=self.run_git("rev-parse","HEAD")
        self.child_tree=self.run_git("rev-parse","HEAD^{tree}")

    def run_git(self,*args):
        return subprocess.check_output(
            ["git",*args],cwd=self.repo,stderr=subprocess.PIPE
        ).decode().strip()

    def commit(self,message):
        self.run_git("add","-A")
        self.run_git("commit","-qm",message)

    def verifier(self, authority=None, tree=None, expected_head=None, expected_tree=None):
        selected=self.authority if authority is None else authority
        selected_tree=self.authority_tree if tree is None else tree
        with (mock.patch.object(v,"ROOT",self.repo),
              mock.patch.object(v,"AUTHORITY_SHA",selected),
              mock.patch.object(v,"AUTHORITY_TREE",selected_tree),
              mock.patch.object(v,"AUTHORITY_PARENT",self.parent)):
            v.verify_child(self.child if expected_head is None else expected_head,
                           self.child_tree if expected_tree is None else expected_tree)

    def test_exact_additions_positive(self):
        self.verifier()

    def test_coordinated_authority_substitution_real_git(self):
        # Substituted authority has the same parent. Child is from genuine authority.
        with self.assertRaisesRegex(v.Refused,"CHILD_ANCESTRY"):
            self.verifier(authority=self.alternative,tree=self.alternative_tree)

    def test_allowed_path_drift_rejected_by_external_binding(self):
        path=next(iter(sorted(v.ALLOWED_ADDITIONS)))
        (self.repo/path).write_text("changed allowed path",encoding="utf-8")
        self.commit("allowed path drift")
        with self.assertRaisesRegex(v.Refused,"REVIEW_CHILD_SHA"):
            self.verifier()

    def test_added_extra_path_rejected(self):
        (self.repo/"extra.txt").write_text("not allowed",encoding="utf-8")
        self.commit("unauthorized addition")
        self.child=self.run_git("rev-parse","HEAD")
        self.child_tree=self.run_git("rev-parse","HEAD^{tree}")
        with self.assertRaisesRegex(v.Refused,"CHILD_EXACT_ADDITIONS"):
            self.verifier()

    def test_deletion_of_allowed_file_rejected(self):
        path=next(iter(sorted(v.ALLOWED_ADDITIONS)))
        (self.repo/path).unlink()
        self.commit("remove allowed path")
        self.child=self.run_git("rev-parse","HEAD")
        self.child_tree=self.run_git("rev-parse","HEAD^{tree}")
        with self.assertRaisesRegex(v.Refused,"CHILD_EXACT_ADDITIONS"):
            self.verifier()

    def test_wrong_mode_rejected(self):
        path=next(iter(sorted(v.ALLOWED_ADDITIONS)))
        self.run_git("update-index","--chmod=+x",path)
        self.run_git("commit","-qm","executable instead of regular mode")
        self.child=self.run_git("rev-parse","HEAD")
        self.child_tree=self.run_git("rev-parse","HEAD^{tree}")
        with self.assertRaisesRegex(v.Refused,"CHILD_FILE_MODE"):
            self.verifier()

    def test_unbound_review_tree_rejected(self):
        with self.assertRaisesRegex(v.Refused,"REVIEW_CHILD_TREE"):
            self.verifier(expected_tree="a"*40)

    def test_missing_review_sha_rejected(self):
        with self.assertRaisesRegex(v.Refused,"REVIEW_BINDING_FORMAT"):
            self.verifier(expected_head="")


if __name__ == "__main__":
    unittest.main(verbosity=2)
