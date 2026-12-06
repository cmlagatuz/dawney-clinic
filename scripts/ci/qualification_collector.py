#!/usr/bin/env python3
"""ASTRA-012 B1 external independent GitHub collector. DO NOT run in connected runtime.

Run only on separately controlled collector host with a read-only GitHub credential.
The unsigned JSON output must be independently reviewed, signed by the enrolled
collector Ed25519 key OFF the candidate, and pinned by the root host administrator.
"""
import argparse
import json
import os
import ssl
import sys
import urllib.error
import urllib.parse
import urllib.request
import hashlib
from datetime import datetime, timezone

REPO = "cmlagatuz/dawney-clinic"
API = "https://api.github.com/repos/" + REPO
MAX_LOG = 8 * 1024 * 1024


def require(ok, reason):
    if not ok:
        raise RuntimeError("ASTRA012_COLLECTOR_BLOCKED: " + reason)


def permitted_redirect(url):
    parsed = urllib.parse.urlparse(url)
    host = (parsed.hostname or "").lower()
    # Job logs are GitHub-issued time-limited redirects to Actions/Azure storage.
    return parsed.scheme == "https" and (
        host == "api.github.com" or
        host.endswith(".actions.githubusercontent.com") or
        host.endswith(".blob.core.windows.net")
    ) and parsed.username is None and parsed.password is None


class Redirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        require(permitted_redirect(newurl), "UNTRUSTED_LOG_REDIRECT")
        next_request = super().redirect_request(req, fp, code, msg, headers, newurl)
        # Never forward GitHub API bearer token to redirected storage.
        if next_request is not None and urllib.parse.urlparse(newurl).hostname != "api.github.com":
            next_request.remove_header("Authorization")
        return next_request


def remote(path, token, binary=False, transport=None):
    require(path.startswith(API + "/") and "?" not in path, "UNTRUSTED_API_PATH")
    if transport is not None:
        return transport(path, binary)
    headers = {"Accept": "application/vnd.github+json",
               "X-GitHub-Api-Version": "2022-11-28",
               "User-Agent": "dawney-independent-qualification-collector"}
    if token:
        headers["Authorization"] = "Bearer " + token
    opener = urllib.request.build_opener(
        urllib.request.HTTPSHandler(context=ssl.create_default_context()), Redirect())
    req = urllib.request.Request(path, headers=headers)
    with opener.open(req, timeout=20) as response:
        require(permitted_redirect(response.url), "UNTRUSTED_FINAL_URL")
        data = response.read(MAX_LOG + 1 if binary else 3 * 1024 * 1024)
        require(len(data) <= (MAX_LOG if binary else 2 * 1024 * 1024), "EXCESSIVE_API_RESPONSE")
        return data if binary else json.loads(data)


def collect(policy, token="", transport=None, now_ms=None):
    now_ms = int(datetime.now(timezone.utc).timestamp() * 1000) if now_ms is None else now_ms
    require(type(policy) is dict and policy.get("kind") ==
            "ASTRA012-EXTERNAL-QUALIFICATION-POLICY-v1" and
            policy.get("repository") == REPO and
            type(policy.get("jobs")) is list and len(policy["jobs"]) == 17,
            "UNAPPROVED_JOB_POLICY")
    jobs = []
    for p in policy["jobs"]:
        sha = p["sourceSha"]
        job_id, run_id = p["jobId"], p["runId"]
        require(type(job_id) is int and job_id > 0 and type(run_id) is int and run_id > 0,
                "BAD_PINNED_ID")
        commit = remote(API + "/git/commits/" + sha, token, transport=transport)
        run = remote(API + "/actions/runs/" + str(run_id), token, transport=transport)
        job = remote(API + "/actions/jobs/" + str(job_id), token, transport=transport)
        raw = remote(API + "/actions/jobs/" + str(job_id) + "/logs",
                     token, binary=True, transport=transport)
        require(commit.get("sha") == sha and commit.get("tree", {}).get("sha") == p["sourceTree"],
                "COMMIT_TREE_MISMATCH")
        require(run.get("id") == run_id and run.get("head_sha") == policy["sha"] and
                run.get("workflow_id") == p["workflowId"] and
                run.get("run_attempt") == p["runAttempt"] and
                run.get("status") == "completed" and run.get("conclusion") == "success",
                "RUN_NOT_VERIFIED")
        require(job.get("id") == job_id and job.get("run_id") == run_id and
                job.get("head_sha") == policy["sha"] and job.get("status") == "completed" and
                job.get("conclusion") == "success", "JOB_NOT_VERIFIED")
        require(any(s.get("name") == p["stepName"] and s.get("status") == "completed" and
                    s.get("conclusion") == "success" for s in job.get("steps") or []),
                "STEP_NOT_VERIFIED")
        require(type(raw) is bytes and len(raw) <= MAX_LOG, "LOG_NOT_VERIFIED")
        try:
            log = raw.decode("utf-8", errors="strict")
        except UnicodeDecodeError:
            raise RuntimeError("ASTRA012_COLLECTOR_BLOCKED: NON_UTF8_LOG") from None
        clean_run = {k: run[k] for k in
                     ("id", "workflow_id", "path", "name", "head_sha", "run_attempt", "event",
                      "status", "conclusion", "created_at", "updated_at")}
        clean_job = {k: job[k] for k in
                     ("id", "run_id", "head_sha", "workflow_name", "name", "status", "conclusion")}
        clean_job["steps"] = [
            {k: s[k] for k in ("name", "status", "conclusion")}
            for s in job["steps"] if s.get("name") == p["stepName"]
        ]
        jobs.append({"context": p["context"], "run": clean_run, "job": clean_job,
                     "commit": {"sha": sha, "tree": commit["tree"]["sha"]},
                     "log": log, "logSha256": hashlib.sha256(raw).hexdigest()})
    return {"kind": "ASTRA012-GITHUB-API-EVIDENCE-v1",
            "repository": REPO, "sha": policy["sha"], "tree": policy["tree"],
            "runId": policy["runId"], "collectedAt": now_ms, "jobs": jobs}


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--policy", required=True)
    parser.add_argument("--output", required=True)
    args = parser.parse_args()
    require(os.path.isabs(args.policy) and os.path.isabs(args.output), "EXTERNAL_PATH_REQUIRED")
    with open(args.policy, encoding="utf-8") as file:
        raw = file.read()
    policy = json.loads(raw)
    require(json.dumps(policy, separators=(",", ":"), ensure_ascii=False) == raw,
            "NONCANONICAL_POLICY")
    result = collect(policy, token=os.environ.get("GITHUB_TOKEN", ""))
    output = json.dumps(result, separators=(",", ":"), ensure_ascii=False)
    # The signed provenance remains an independent collector responsibility.
    fd = os.open(args.output, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW, 0o600)
    try:
        os.write(fd, output.encode())
        os.fsync(fd)
    finally:
        os.close(fd)
    parent = os.open(os.path.dirname(args.output), os.O_RDONLY | os.O_DIRECTORY)
    try:
        os.fsync(parent)
    finally:
        os.close(parent)
    print("OFFLINE-TRANSFER READY: unsigned GitHub HTTPS evidence created; "
          "requires independent collector Ed25519 signing and administrator pinning.")


if __name__ == "__main__":
    main()
