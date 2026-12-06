import importlib.util
from pathlib import Path
import unittest
import json
from datetime import datetime, timezone

path = Path(__file__).with_name("qualification_collector.py")
spec = importlib.util.spec_from_file_location("astra012_collector", path)
c = importlib.util.module_from_spec(spec)
spec.loader.exec_module(c)


def policy():
    jobs = []
    for i in range(17):
        jobs.append({"context": "case-" + str(i), "sourceSha": "a" * 40,
                     "sourceTree": "b" * 40, "runId": 2000 + i, "runAttempt": 1,
                     "jobId": 3000 + i, "workflowId": 4000 + i, "stepName": "Run tests"})
    return {"kind": "ASTRA012-EXTERNAL-QUALIFICATION-POLICY-v1",
            "repository": c.REPO, "sha": "a" * 40, "tree": "b" * 40,
            "runId": "synthetic-run", "jobs": jobs}


def adapter(url, binary):
    now = datetime.now(timezone.utc).isoformat().replace("+00:00", "Z")
    if binary:
        return b"# tests 1\n# pass 1\n# fail 0\n# skipped 0\n"
    if "/git/commits/" in url:
        return {"sha": url.rsplit("/", 1)[-1], "tree": {"sha": "b" * 40}}
    if "/actions/runs/" in url:
        i = int(url.rsplit("/", 1)[-1]) - 2000
        return {"id": i + 2000, "head_sha": "a" * 40, "workflow_id": 4000 + i,
                "run_attempt": 1, "status": "completed", "conclusion": "success",
                "name": "synthetic", "path": "cmlagatuz/dawney-clinic/.github/workflows/a.yml@main",
                "event": "pull_request", "created_at": now, "updated_at": now}
    if "/actions/jobs/" in url:
        i = int(url.rsplit("/", 1)[-1]) - 3000
        return {"id": i + 3000, "run_id": i + 2000, "head_sha": "a" * 40,
                "status": "completed", "conclusion": "success", "name": "offline-job",
                "workflow_name": "synthetic",
                "steps": [{"name": "Run tests", "status": "completed", "conclusion": "success"}]}
    raise AssertionError(url)


class CollectorTests(unittest.TestCase):
    def test_full_offline_api_capture_17_jobs_no_external_requests(self):
        p = policy()
        p["jobs"][2]["sourceSha"] = "f" * 40  # frozen worktree, current execution HEAD
        result = c.collect(p, transport=adapter)
        self.assertEqual(len(result["jobs"]), 17)
        self.assertEqual(result["jobs"][0]["commit"]["tree"], "b" * 40)
        self.assertEqual(result["jobs"][2]["commit"]["sha"], "f" * 40)
        self.assertEqual(result["jobs"][2]["run"]["head_sha"], "a" * 40)
        self.assertEqual(result["jobs"][-1]["job"]["conclusion"], "success")

    def test_unrelated_commit_rejected(self):
        def other(url, binary):
            x = adapter(url, binary)
            if "/git/commits/" in url:
                x["tree"]["sha"] = "f" * 40
            return x
        with self.assertRaisesRegex(RuntimeError, "COMMIT_TREE_MISMATCH"):
            c.collect(policy(), transport=other)

    def test_unrelated_run_job_or_skipped_ci_rejected(self):
        for item in ("run", "job", "skipped"):
            def wrong(url, binary):
                x = adapter(url, binary)
                if item == "run" and "/actions/runs/" in url:
                    x["head_sha"] = "f" * 40
                if item == "job" and "/actions/jobs/" in url and not binary:
                    x["run_id"] = -1
                if item == "skipped" and "/actions/jobs/" in url and not binary:
                    x["conclusion"] = "skipped"
                return x
            with self.assertRaisesRegex(RuntimeError, "RUN_NOT_VERIFIED|JOB_NOT_VERIFIED"):
                c.collect(policy(), transport=wrong)

    def test_missing_or_failed_named_step_rejected(self):
        def broken(url, binary):
            x = adapter(url, binary)
            if "/actions/jobs/" in url and not binary:
                x["steps"][0]["conclusion"] = "failure"
            return x
        with self.assertRaisesRegex(RuntimeError, "STEP_NOT_VERIFIED"):
            c.collect(policy(), transport=broken)

    def test_untrusted_redirect_targets_and_http_refused(self):
        for url in ("http://api.github.com/abc", "https://evil.example/path",
                    "https://github.com.evil.test/file", "https://127.0.0.1/private",
                    "https://user:pass@api.github.com"):
            self.assertFalse(c.permitted_redirect(url))
        self.assertTrue(c.permitted_redirect("https://productionresultssa1.blob.core.windows.net/a"))

    def test_unknown_external_api_endpoint_refused(self):
        with self.assertRaisesRegex(RuntimeError, "UNTRUSTED_API_PATH"):
            c.remote("https://other.invalid", token="", transport=adapter)


if __name__ == "__main__":
    unittest.main()
