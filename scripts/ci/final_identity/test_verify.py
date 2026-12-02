"""Pure synthetic ASTRA-004 positive and negative policy fixtures; no hosted access."""
import copy
import importlib.util
import json
import pathlib
import unittest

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
        self.refuse("PIN_FORMAT",pins=p)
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
if __name__ == "__main__":
    unittest.main(verbosity=2)
