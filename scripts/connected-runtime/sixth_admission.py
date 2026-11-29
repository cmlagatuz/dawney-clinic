"""Distinct sixth-run admission. Read-only GitHub GETs, owner-attested separate comments, first attempt only.
Historical PR146 implementation remains unchanged. No actual approval is supplied here.
"""
import ctypes
import datetime as dt
import json
import os
import re
import socket
import ssl
import subprocess
import sys
import urllib.error
import urllib.request
from receipts import (OWNER, OWNER_ID, REPO, REPO_ID, SHA, GateRefusal, gate_check, is_owner)

LABEL="connected-sixth-execute"
LABEL_PATTERN=re.compile(r"connected-sixth-execute-([1-9][0-9]{0,11})-([1-9][0-9]{0,11})")
BRANCH="ai/astra/rc2-sixth-runtime-final-20261129"
BASE_BRANCH="ai/astra/rc2-sixth-runtime-20261129"
BASE_SHA="2ece2e05050a800ca19fafc979cabd6e354f1c1e"
WORKFLOW=".github/workflows/rc2-sixth-runtime.yml"
WORKFLOW_ID=434475284
PR_ID=5549764450
CONSUMED=frozenset((7237665803,7237667236,7238826112,7238827274,7243132692,7243134147,7245386675,7245387701,7251379274,7251380302))

def exact_base(value):
    return (isinstance(value,dict) and value.get("ref")==BASE_BRANCH
            and value.get("sha")==BASE_SHA and value.get("repo",{}).get("id")==REPO_ID)

def label_ids(name):
    match=LABEL_PATTERN.fullmatch(name) if isinstance(name,str) else None
    if match is None:return None
    sol,pm=map(int,match.groups())
    return (sol,pm) if sol!=pm and not CONSUMED.intersection((sol,pm)) else None

def requested(event,attempt):
    """A unique owner-applied label only; ordinary pushes and reruns never launch."""
    return (event.get("action")=="labeled" and label_ids(event.get("label",{}).get("name")) is not None
            and is_owner(event.get("sender")) and attempt=="1"
            and event.get("number")==159 and event.get("repository",{}).get("full_name")==REPO
            and event.get("repository",{}).get("id")==REPO_ID)

def timestamp(value):
    # GitHub REST timestamps have second precision. Equal approval/trigger
    # timestamps are ambiguous and refused rather than ordered by guessed IDs.
    gate_check(isinstance(value,str) and re.fullmatch(r"\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z",value),
          "SCHEMA_TIMESTAMP")
    try:return dt.datetime.strptime(value,"%Y-%m-%dT%H:%M:%SZ").replace(tzinfo=dt.timezone.utc)
    except ValueError:raise GateRefusal("SCHEMA_TIMESTAMP") from None

def positive_id(value):
    return type(value) is int and value>0

def exact_pr(pr,head,label):
    return (pr.get("id")==PR_ID and pr.get("number")==159 and pr.get("state")=="open" and pr.get("draft") is True
            and pr.get("head",{}).get("sha")==head and pr.get("head",{}).get("ref")==BRANCH
            and pr.get("head",{}).get("repo",{}).get("full_name")==REPO
            and pr.get("head",{}).get("repo",{}).get("id")==REPO_ID
            and exact_base(pr.get("base",{}))
            and positive_id(label.get("id"))
            and [l.get("id") for l in pr.get("labels",[]) if l.get("name")==label.get("name")]==[label["id"]])

def approval_comment(comment,cid,body):
    gate_check(isinstance(comment,dict),"SCHEMA_COMMENT")
    gate_check(comment.get("id")==cid and is_owner(comment.get("user")) and comment.get("author_association")=="OWNER"
          and comment.get("issue_url")=="https://api.github.com/repos/"+REPO+"/issues/159"
          and comment.get("body")==body and comment.get("created_at")==comment.get("updated_at"),
          "APPROVAL_IDENTITY")
    return timestamp(comment.get("created_at"))

def run_identity(run,run_id,head):
    gate_check(isinstance(run,dict),"SCHEMA_WORKFLOW")
    gate_check(run.get("status")=="in_progress","WORKFLOW_STATUS_NOT_IN_PROGRESS")
    gate_check(run.get("id")==run_id and run.get("workflow_id")==WORKFLOW_ID and run.get("path")==WORKFLOW
          and run.get("event")=="pull_request" and run.get("run_attempt")==1
          and run.get("head_sha")==head and run.get("head_branch")==BRANCH
          and run.get("repository",{}).get("id")==REPO_ID and run.get("repository",{}).get("full_name")==REPO
          and run.get("head_repository",{}).get("id")==REPO_ID
          and is_owner(run.get("actor")) and is_owner(run.get("triggering_actor")),"WORKFLOW_IDENTITY")
    prs=run.get("pull_requests")
    gate_check(isinstance(prs,list),"SCHEMA_WORKFLOW_PRS")
    gate_check(bool(prs),"WORKFLOW_PR_NOT_VISIBLE")
    gate_check(isinstance(prs,list) and len(prs)==1 and prs[0].get("id")==PR_ID and prs[0].get("number")==159
          and prs[0].get("head",{}).get("sha")==head and prs[0].get("head",{}).get("ref")==BRANCH
          and prs[0].get("head",{}).get("repo",{}).get("id")==REPO_ID
          and exact_base(prs[0].get("base",{})),"WORKFLOW_PR_IDENTITY")
    return timestamp(run.get("created_at"))

def clearance(event,head,cloud,run_id,run,pr,sol,pm,events,runs,now):
    """Pure verification over trusted GitHub GET responses and runner event.

    Exact comment IDs in a single-use label avoid guessing which approval
    pair or historical label event an invocation refers to.
    """
    gate_check(SHA.fullmatch(head) and SHA.fullmatch(cloud) and positive_id(run_id),"EXECUTION_IDENTITY")
    gate_check(requested(event,"1"),"EVENT_IDENTITY")
    label=event["label"];sol_id,pm_id=label_ids(label["name"])
    gate_check(exact_pr(event["pull_request"],head,label),"EVENT_PR_LABEL_IDENTITY")
    gate_check(exact_pr(pr,head,label),"LIVE_PR_LABEL_IDENTITY")
    sol_time=approval_comment(sol,sol_id,"SOL SIXTH RUNTIME AND RECEIPT PASS "+head+" "+cloud)
    pm_time=approval_comment(pm,pm_id,"PM SIXTH EXECUTION CLEARANCE "+head+" "+cloud+" SOL="+str(sol_id))
    # An approval ID may not appear in another execution label occurrence,
    # even if it was removed/reapplied or paired with another comment.
    relevant=[]
    for e in events:
        if e.get("event") not in ("labeled","unlabeled"):continue
        ids=label_ids(e.get("label",{}).get("name"))
        if ids and set(ids).intersection((sol_id,pm_id)):relevant.append(e)
    gate_check(bool(relevant),"LABEL_HISTORY_MISSING_OR_NOT_VISIBLE")
    gate_check(len(relevant)==1,"LABEL_HISTORY_AMBIGUOUS")
    trigger=relevant[0]
    gate_check(trigger.get("event")=="labeled" and trigger.get("label",{}).get("name")==label["name"]
          and positive_id(trigger.get("id")) and is_owner(trigger.get("actor")),"LABEL_EVENT_IDENTITY")
    trigger_time=timestamp(trigger.get("created_at"))
    gate_check(sol_time<pm_time<trigger_time,"CHRONOLOGY_ORDER")
    gate_check(pm_time-sol_time<=dt.timedelta(hours=24) and trigger_time-pm_time<=dt.timedelta(minutes=15),
          "CHRONOLOGY_STALE_APPROVAL")
    # Any post-approval force push, close/reopen or draft-state transition
    # invalidates the pair; current PR/head and event snapshot also must match.
    for e in events:
        if e.get("event") in ("head_ref_force_pushed","base_ref_changed","base_ref_force_pushed","closed","reopened","ready_for_review","convert_to_draft"):
            gate_check(timestamp(e.get("created_at"))<sol_time,"PR_STATE_CHANGED")
    created=run_identity(run,run_id,head)
    gate_check(trigger_time<=created<=trigger_time+dt.timedelta(minutes=2)
          and created<=now<=trigger_time+dt.timedelta(minutes=35),"CHRONOLOGY_RUN_WINDOW")
    # Only one matching workflow run may exist since this label occurrence.
    # Ordinary workflow runs on the same commit can make this ambiguous; fail
    # closed rather than infer causation from a near timestamp or latest label.
    matching=[]
    for candidate in runs:
        gate_check(candidate.get("head_sha")==head and candidate.get("event")=="pull_request","WORKFLOW_LIST_IDENTITY")
        if candidate.get("workflow_id")==WORKFLOW_ID and timestamp(candidate.get("created_at"))>=trigger_time:
            matching.append(candidate)
    gate_check(bool(matching),"WORKFLOW_RUN_NOT_VISIBLE")
    gate_check(len(matching)==1 and matching[0].get("id")==run_id
          and matching[0].get("created_at")==run.get("created_at") and matching[0].get("run_attempt")==1,
          "WORKFLOW_OCCURRENCE_AMBIGUOUS")
    # Immutable comparison token retained only in the host process, never in
    # the private browser packet/environment. Re-read and compare before launch.
    return (head,cloud,label["name"],label["id"],sol_id,sol["created_at"],pm_id,pm["created_at"],
            trigger["id"],trigger["created_at"],run_id,run["created_at"])

def http_reason(status,headers):
    # Never read/log a rejected response body or arbitrary header value.
    if status==429 or (status==403 and headers is not None and
                       (headers.get("X-RateLimit-Remaining")=="0" or headers.get("Retry-After") is not None)):
        return "API_RATE_LIMIT"
    if status in (401,403,404,422):return "HTTP_"+str(status)
    if 300<=status<400:return "HTTP_REDIRECT_REFUSED"
    if 400<=status<500:return "HTTP_4XX"
    if 500<=status<600:return "HTTP_5XX"
    return "HTTP_STATUS_OTHER"

def transport_reason(exc):
    reason=exc.reason if isinstance(exc,urllib.error.URLError) else exc
    if isinstance(reason,ssl.SSLError):return "API_TLS"
    if isinstance(reason,socket.gaierror):return "API_DNS"
    if isinstance(reason,TimeoutError):return "API_TIMEOUT"
    return "API_TRANSPORT"

def host_reader():
    # The step shell execs this trusted Python process. Linux retains the
    # initial environ in /proc even after unsetenv, so remove the credential
    # from inherited env AND deny same-UID /proc/ptrace reads before children.
    gate_check(sys.platform=="linux" and os.environ.get("GITHUB_ACTIONS")=="true"
               and os.environ.get("RUNNER_ENVIRONMENT")=="github-hosted"
               and os.environ.get("GITHUB_REPOSITORY")==REPO,"AUTH_HOST_CONTEXT")
    try:
        libc=ctypes.CDLL(None,use_errno=True)
        gate_check(libc.prctl(4,0,0,0,0)==0 and libc.prctl(3,0,0,0,0)==0,"AUTH_PROCESS_PROTECTION")
    except Exception:raise GateRefusal("AUTH_PROCESS_PROTECTION") from None
    token=os.environ.pop("GITHUB_TOKEN",None)
    validate_token(token)
    # Do not pass this closure or token to the runtime packet or any child.
    def read(path):return github_read(path,token=token)
    return read

def validate_token(token):
    gate_check(isinstance(token,str) and bool(token),"AUTH_TOKEN_MISSING")
    # Opaque GitHub-issued token, no assumption about token prefix/version.
    # ASCII visible characters only; refuse header/control injection.
    gate_check(re.fullmatch(r"[!-~]{1,4096}",token) is not None,"AUTH_TOKEN_FORMAT")

def credential_isolation(env):
    gate_check("GITHUB_TOKEN" not in os.environ and "GITHUB_TOKEN" not in env,"AUTH_ENV_ISOLATION")
    # Real same-UID child tests both inherited environment and the parent's
    # original /proc environ without reading/printing any data. Open alone
    # must be denied; an unexpected open is a failed preflight.
    code=("import os,sys\n"
          "if 'GITHUB_TOKEN' in os.environ:sys.exit(1)\n"
          "try:\n fd=os.open('/proc/'+sys.argv[1]+'/environ',os.O_RDONLY)\n"
          "except PermissionError:sys.exit(0)\n"
          "except OSError:sys.exit(2)\n"
          "else:os.close(fd);sys.exit(3)\n")
    try:
        result=subprocess.run([sys.executable,"-c",code,str(os.getpid())],env=env,
                              capture_output=True,timeout=8)
        gate_check(result.returncode==0 and not result.stdout and not result.stderr,"AUTH_ENV_ISOLATION")
    except Exception:raise GateRefusal("AUTH_ENV_ISOLATION") from None

def github_read(path,*,token=None):
    # Authenticated host-only GETs. Strict path allowlist before attaching
    # bearer; fixed origin/repo, TLS, no proxy, redirect, retry or fallback.
    validate_token(token)
    gate_check(isinstance(path,str) and re.fullmatch(
        r"(?:/issues/comments/[1-9][0-9]{0,19}|/actions/runs/[1-9][0-9]{0,19}|"
        r"/issues/159/events\?per_page=100&page=(?:[1-9]|10)|"
        r"/actions/runs\?head_sha=[a-f0-9]{40}&event=pull_request&per_page=100&page=(?:[1-9]|10)|"
        r"/pulls/159)",path) is not None,"AUTH_PATH_REFUSED")
    class NoRedirect(urllib.request.HTTPRedirectHandler):
        def redirect_request(self,*args,**kwargs):return None
    opener=urllib.request.build_opener(urllib.request.ProxyHandler({}),NoRedirect())
    try:
        with opener.open(urllib.request.Request("https://api.github.com/repos/"+REPO+path,
                         headers={"Accept":"application/vnd.github+json","User-Agent":"Dawney isolated acceptance gate",
                                  "Cache-Control":"no-cache","X-GitHub-Api-Version":"2022-11-28",
                                  "Authorization":"Bearer "+token},method="GET"),timeout=12) as response:
            if response.status!=200:raise GateRefusal(http_reason(response.status,response.headers))
            data=response.read(2_000_001)
            gate_check(len(data)<=2_000_000,"SCHEMA_RESPONSE_BOUND")
            return json.loads(data)
    except urllib.error.HTTPError as exc:
        raise GateRefusal(http_reason(exc.code,exc.headers)) from None
    except (urllib.error.URLError,OSError) as exc:
        raise GateRefusal(transport_reason(exc)) from None
    except (json.JSONDecodeError,UnicodeError):
        raise GateRefusal("SCHEMA_JSON") from None

def bounded_events(read):
    result=[]
    for page in range(1,11):
        batch=read("/issues/159/events?per_page=100&page="+str(page))
        gate_check(isinstance(batch,list) and len(batch)<=100 and all(isinstance(e,dict) and positive_id(e.get("id")) for e in batch),
              "SCHEMA_EVENTS")
        result.extend(batch)
        if len(batch)<100:break
    else:raise GateRefusal("PAGINATION_EVENTS_BOUND")
    gate_check(len({e["id"] for e in result})==len(result),"PAGINATION_EVENTS_DUPLICATE")
    return result

def bounded_runs(read,head):
    result=[];total=None
    for page in range(1,11):
        batch=read("/actions/runs?head_sha="+head+"&event=pull_request&per_page=100&page="+str(page))
        gate_check(isinstance(batch,dict),"SCHEMA_RUN_LIST")
        count=batch.get("total_count")
        gate_check(type(count) is int and 0<=count<1000 and (total is None or total==count),"PAGINATION_RUN_COUNT")
        total=count;items=batch.get("workflow_runs")
        gate_check(isinstance(items,list) and len(items)<=100 and all(isinstance(e,dict) and positive_id(e.get("id")) for e in items),
              "SCHEMA_RUNS")
        result.extend(items)
        if len(result)>=total or len(items)<100:break
    else:raise GateRefusal("PAGINATION_RUN_BOUND")
    gate_check(len(result)==total and len({e["id"] for e in result})==total,"PAGINATION_RUN_INCOMPLETE")
    return result

def staged(stage,call,*args):
    # Only fixed stage/reason codes are allowed out of the gate. In particular
    # do not interpolate raw exceptions, URLs, event contents or response bodies.
    try:return call(*args)
    except GateRefusal as exc:raise GateRefusal(exc.code,stage) from None
    except urllib.error.HTTPError as exc:raise GateRefusal(http_reason(exc.code,exc.headers),stage) from None
    except (urllib.error.URLError,OSError) as exc:raise GateRefusal(transport_reason(exc),stage) from None
    except (KeyError,TypeError,AttributeError,ValueError,IndexError):
        raise GateRefusal("SCHEMA_FIELDS",stage) from None
    except Exception:raise GateRefusal("INTERNAL_UNCLASSIFIED",stage) from None

def authorize(event,head,cloud,attempt,run_id,previous=None,read=github_read,now=None):
    if not staged("EVENT",requested,event,attempt):
        gate_check(previous is None,"EVENT_REVOKED")
        if event.get("action")=="labeled":raise GateRefusal("EVENT_IDENTITY","EVENT")
        # Ordinary events remain network-free in the authorization function.
        # An explicitly attempted first-use label with a wrong owner/identity
        # is still refused; report the rejection without echoing the label.
        if isinstance(event,dict) and event.get("action")=="labeled" and attempt=="1" and label_ids(event.get("label",{}).get("name")):
            raise GateRefusal("EVENT_IDENTITY","EVENT")
        return None
    stage="RECHECK" if previous is not None else "ENTRY"
    try:
        gate_check(SHA.fullmatch(head) and SHA.fullmatch(cloud) and isinstance(run_id,str)
                  and re.fullmatch(r"[1-9][0-9]{0,19}",run_id),"EXECUTION_IDENTITY")
        sol_id,pm_id=label_ids(event["label"]["name"]);rid=int(run_id)
        sol=staged("SOL_COMMENT",read,"/issues/comments/"+str(sol_id))
        pm=staged("PM_COMMENT",read,"/issues/comments/"+str(pm_id))
        run=staged("RUN",read,"/actions/runs/"+run_id)
        events=staged("EVENT_HISTORY",bounded_events,read)
        runs=staged("RUN_LIST",bounded_runs,read,head)
        pr=staged("CURRENT_PR",read,"/pulls/159")
        token=staged("PREDICATES",clearance,event,head,cloud,rid,run,pr,sol,pm,events,runs,
                     now if now is not None else dt.datetime.now(dt.timezone.utc))
        gate_check(previous is None or token==previous,"AUTHORIZATION_CHANGED")
        return token
    except GateRefusal as exc:
        raise GateRefusal(exc.code,stage+"_"+exc.stage) from None
    except (KeyError,TypeError,AttributeError,ValueError):
        raise GateRefusal("SCHEMA_FIELDS",stage) from None
    except Exception:
        raise GateRefusal("INTERNAL_UNCLASSIFIED",stage) from None

