"""Synthetic admission controls; never use actual approval events."""
import copy
import datetime as dt
import unittest
from unittest.mock import Mock
from sixth_admission import (OWNER,OWNER_ID,REPO,REPO_ID,PR_ID,BRANCH,BASE_BRANCH,BASE_SHA,
    WORKFLOW,WORKFLOW_ID,LABEL,CONSUMED,requested,clearance,authorize,github_read)
class SixthAdmission(unittest.TestCase):
    def setUp(self):
        self.head="a"*40;self.cloud="b"*40;self.rid=731;self.sol_id=101;self.pm_id=102
        self.owner={"login":OWNER,"id":OWNER_ID}
        self.repo={"full_name":REPO,"id":REPO_ID}
        self.label={"name":LABEL+"-101-102","id":13}
        self.pr={"id":PR_ID,"number":159,"state":"open","draft":True,
            "head":{"sha":self.head,"ref":BRANCH,"repo":self.repo},"base":{"ref":BASE_BRANCH,"sha":BASE_SHA,"repo":self.repo},"labels":[self.label]}
        self.event={"action":"labeled","label":self.label,"sender":self.owner,"number":159,
            "repository":self.repo,"pull_request":copy.deepcopy(self.pr)}
        self.sol=self.comment(101,"SOL SIXTH RUNTIME AND RECEIPT PASS "+self.head+" "+self.cloud,"09:00:00")
        self.pm=self.comment(102,"PM SIXTH EXECUTION CLEARANCE "+self.head+" "+self.cloud+" SOL=101","09:00:02")
        self.events=[{"id":301,"event":"labeled","label":{"name":self.label["name"]},
            "actor":self.owner,"created_at":self.at("09:00:04")}]
        self.run={"id":self.rid,"workflow_id":WORKFLOW_ID,"path":WORKFLOW,"event":"pull_request",
            "run_attempt":1,"head_sha":self.head,"head_branch":BRANCH,"status":"in_progress",
            "repository":self.repo,"head_repository":self.repo,"actor":self.owner,"triggering_actor":self.owner,
            "pull_requests":[{"id":PR_ID,"number":159,"head":self.pr["head"],"base":self.pr["base"]}],
            "created_at":self.at("09:00:05")}
        self.runs=[copy.deepcopy(self.run)]
        self.now=dt.datetime(2026,11,28,9,5,tzinfo=dt.timezone.utc)
        self.p={"frozenSha":"f"*40,"sourceSha":self.head,"applicationWeb":"d"*40,"harnessSha":"c"*40,"combinedSha":"e"*40,"webTree":self.cloud,"runId":"run-offline","runtimeEvidence":"offline-test-only"}
    def at(self,t):return "2026-11-28T"+t+"Z"
    def comment(self,cid,body,t):
        return {"id":cid,"body":body,"user":self.owner,"author_association":"OWNER",
            "issue_url":"https://api.github.com/repos/"+REPO+"/issues/159",
            "created_at":self.at(t),"updated_at":self.at(t)}
    def gate(self,**kw):
        params=dict(event=self.event,head=self.head,cloud=self.cloud,run_id=self.rid,run=self.run,
            pr=self.pr,sol=self.sol,pm=self.pm,events=self.events,runs=self.runs,now=self.now)
        params.update(kw);return clearance(**params)
    def read(self,path):
        fixed={"/issues/comments/101":self.sol,"/issues/comments/102":self.pm,"/actions/runs/731":self.run,
            "/issues/159/events?per_page=100&page=1":self.events,
            "/actions/runs?head_sha="+self.head+"&event=pull_request&per_page=100&page=1":
                {"total_count":len(self.runs),"workflow_runs":self.runs},"/pulls/159":self.pr}
        return copy.deepcopy(fixed[path])
    def auth(self,previous=None):
        return authorize(self.event,self.head,self.cloud,"1",str(self.rid),previous=previous,read=self.read,now=self.now)
    def test_default_refuses(self):
        for action in ("opened","synchronize","reopened"):
            self.assertFalse(requested({**self.event,"action":action},"1"))
        self.assertFalse(requested(self.event,"2"))
        self.assertFalse(requested({**self.event,"sender":{"login":"other"}},"1"))
        self.assertFalse(requested({**self.event,"label":{"name":LABEL}},"1"))
        self.assertFalse(requested({**self.event,"label":{"name":LABEL+"-101-101"}},"1"))
        self.assertTrue(requested(self.event,"1"))
        self.assertIsNone(authorize({**self.event,"action":"synchronize"},self.head,self.cloud,"1","731",
                                    read=Mock(side_effect=AssertionError("network must not run"))))
    def test_valid_order_and_recheck(self):
        token=self.auth();self.assertEqual(token,self.gate())
        self.assertEqual(self.auth(previous=token),token)
    def test_premature_trigger_and_same_second_refused(self):
        for t in ("08:59:59","09:00:01","09:00:02"):
            with self.subTest(t=t),self.assertRaises(RuntimeError):
                self.gate(events=[{**self.events[0],"created_at":self.at(t)}])
        for t in ("08:59:59","09:00:00"):
            with self.subTest(t=t),self.assertRaises(RuntimeError):
                self.gate(pm={**self.pm,"created_at":self.at(t),"updated_at":self.at(t)})
    def test_exact_comments_and_actor(self):
        for kwargs in (
            {"head":"c"*40},{"cloud":"c"*40},{"sol":{**self.sol,"id":99}},
            {"pm":{**self.pm,"body":self.pm["body"].replace("SOL=101","SOL=99")}},
            {"pm":{**self.pm,"author_association":"MEMBER"}},
            {"pm":{**self.pm,"updated_at":self.at("09:00:03")}},
            {"pm":{**self.pm,"issue_url":"https://api.github.com/repos/"+REPO+"/issues/63"}},
            {"pm":{**self.pm,"user":{"login":OWNER,"id":999}}}):
            with self.subTest(kwargs=list(kwargs)),self.assertRaises(RuntimeError):self.gate(**kwargs)
    def test_replayed_removed_replaced_and_ambiguous_label(self):
        for extra in (
            {**self.events[0],"id":302},
            {**self.events[0],"id":302,"event":"unlabeled"},
            {**self.events[0],"id":302,"label":{"name":LABEL+"-101-103"}},
            {**self.events[0],"id":302,"label":{"name":LABEL+"-103-102"}}):
            with self.subTest(extra=extra),self.assertRaises(RuntimeError):self.gate(events=self.events+[extra])
        for events in ([],[{**self.events[0],"actor":{"login":"other","id":99}}],
                       [{**self.events[0],"created_at":"ambiguous"}]):
            with self.assertRaises(RuntimeError):self.gate(events=events)
    def test_stale_run_and_approvals(self):
        for kwargs in (
            {"now":self.now+dt.timedelta(minutes=36)},
            {"sol":{**self.sol,"created_at":"2026-11-26T09:00:00Z","updated_at":"2026-11-26T09:00:00Z"}},
            {"pm":{**self.pm,"created_at":self.at("08:30:00"),"updated_at":self.at("08:30:00")}},
            {"run":{**self.run,"created_at":self.at("09:02:05")}},
            {"run":{**self.run,"created_at":self.at("09:00:03")}},
            {"run":{**self.run,"run_attempt":2}},{"run":{**self.run,"workflow_id":99}}):
            with self.subTest(kwargs=list(kwargs)),self.assertRaises(RuntimeError):self.gate(**kwargs)
        late=self.at("09:16:00")
        with self.assertRaises(RuntimeError):
            self.gate(events=[{**self.events[0],"created_at":late}],run={**self.run,"created_at":late})
    def test_run_replay_or_ambiguity(self):
        for runs in ([],[dict(self.run,id=732)],[self.run,dict(self.run,id=732)],
                     [dict(self.run,run_attempt=2)],[dict(self.run,created_at=self.at("09:00:06"))]):
            with self.assertRaises(RuntimeError):self.gate(runs=runs)
        # A previous preflight on this SHA and other workflows are not this trigger.
        self.assertEqual(self.gate(runs=[self.run,dict(self.run,id=730,created_at=self.at("08:59:50")),
                                      dict(self.run,id=729,workflow_id=99)]),self.gate())
    def test_changed_head_label_or_state_recheck(self):
        token=self.auth()
        for pr in ({**self.pr,"head":{**self.pr["head"],"sha":"c"*40}},
                   {**self.pr,"labels":[]},{**self.pr,"labels":[{**self.label,"id":99}]},
                   {**self.pr,"state":"closed"},{**self.pr,"draft":False}):
            with self.assertRaises(RuntimeError):self.gate(pr=pr)
        with self.assertRaises(RuntimeError):
            self.gate(events=self.events+[{"id":333,"event":"head_ref_force_pushed","created_at":self.at("09:00:03")}])
        self.pr["labels"]=[]
        with self.assertRaises(RuntimeError):self.auth(previous=token)
    def test_recheck_same_identity_and_unavailable_control_plane(self):
        token=self.auth()
        self.events[0]["id"]=999
        with self.assertRaises(RuntimeError):self.auth(previous=token)
        with self.assertRaises(RuntimeError):
            authorize(self.event,self.head,self.cloud,"1","731",read=Mock(side_effect=OSError("offline")),now=self.now)
        with self.assertRaises(RuntimeError):
            authorize(self.event,self.head,self.cloud,"2","731",previous=token,read=self.read,now=self.now)

    def test_historical_ids_cannot_be_reused(self):
        for old in CONSUMED:
            for label in (LABEL+"-"+str(old)+"-102",LABEL+"-101-"+str(old),
                          "connected-runtime-execute-"+str(old)+"-102"):
                event={**self.event,"label":{"name":label,"id":13}}
                self.assertFalse(requested(event,"1"))
                with self.assertRaises(RuntimeError):
                    authorize(event,self.head,self.cloud,"1","731",read=Mock(side_effect=AssertionError("no network")),now=self.now)
    def test_wrong_pr_base_workflow_and_attempt_cannot_authorize(self):
        for change in ({"number":146},{"sender":{"login":"other","id":3}},
                       {"repository":{"id":9,"full_name":REPO}}):
            with self.assertRaises(RuntimeError):
                authorize({**self.event,**change},self.head,self.cloud,"1","731",read=self.read,now=self.now)
        for base in ({**self.pr["base"],"sha":"c"*40},{**self.pr["base"],"ref":"master"}):
            with self.assertRaises(RuntimeError):self.gate(pr={**self.pr,"base":base})
        with self.assertRaises(RuntimeError):self.gate(run={**self.run,"pull_requests":[{**self.run["pull_requests"][0],"base":{}}]})
        with self.assertRaises(RuntimeError):
            authorize(self.event,self.head,self.cloud,"2","731",read=Mock(side_effect=AssertionError("no network")),now=self.now)
    def test_read_path_refuses_historical_or_arbitrary_endpoint(self):
        for path in ("/pulls/146","/issues/146/events?per_page=100&page=1","/repos/other/repo","/pulls/159?extra=1"):
            with self.assertRaisesRegex(RuntimeError,"AUTH_PATH_REFUSED"):github_read(path,token="offline-test-token")
