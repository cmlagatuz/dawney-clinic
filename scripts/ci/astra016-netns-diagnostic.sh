#!/usr/bin/env bash
# ASTRA-014: ephemeral network/PID namespace with only loopback; no clinical stack.
set -Eeuo pipefail
stop(){ echo "ASTRA016_BLOCKED: $*" >&2; exit 1; }
need(){ command -v "$1" >/dev/null 2>&1 || stop "missing $1"; }
network_proof(){
  local child links
  child="$(readlink /proc/self/ns/net)"
  test "$child" != "$ASTRA016_PARENT_NETNS" || stop "host namespace still active"
  links="$(ip -o link show)"
  test "$(printf '%s\n' "$links" | wc -l)" -eq 1 || stop "nonloopback interface present"
  [[ "$links" =~ ^[0-9]+:\ lo: ]] || stop "only lo permitted"
  [[ "$links" == *"<LOOPBACK,UP"* ]] || stop "loopback not up"
  test -z "$(ip -4 route show table main)" || stop "IPv4 route present"
  test -z "$(ip -6 route show table main)" || stop "IPv6 route present"
  echo "ASTRA016_NETNS_PRIVATE child=$child parent=$ASTRA016_PARENT_NETNS interface=lo routes4=0 routes6=0"
}
case "$1" in
host)
  test "$(id -u)" -ne 0 || stop "host runner must be unprivileged"
  test "$GITHUB_ACTIONS" = true || stop "not GitHub CI"
  for program in sudo unshare ip setpriv python3 node npm timeout readlink; do need "$program"; done
  test -d web/node_modules || stop "npm install must finish before isolation"
  test "$(node -p 'process.versions.node.split(".")[0]')" = 22 || stop "Node22 required"
  browser="$(command -v google-chrome || command -v google-chrome-stable || command -v chromium || true)"
  test -n "$browser" && test -x "$browser" || stop "Chrome executable unavailable"
  browser="$(readlink -f "$browser")"
  localpath="$(dirname "$(command -v node)"):/usr/sbin:/usr/bin:/sbin:/bin"
  parent="$(readlink /proc/self/ns/net)"
  sudo -n true || stop "passwordless transient namespace privilege unavailable"
  echo "ASTRA016_DEPENDENCIES_PREINSTALLED=true NODE=$(node --version) CHROME_PATH=$browser"
  # No unisolated fallback. Root configures only lo inside transient new netns.
  sudo -n /usr/bin/env -i PATH="$localpath" HOME="$HOME" \
    ASTRA016_PARENT_NETNS="$parent" ASTRA016_UID="$(id -u)" ASTRA016_GID="$(id -g)" \
    ASTRA016_WORKSPACE="$PWD" ASTRA016_CHROME="$browser" ASTRA016_TEMP="$RUNNER_TEMP" \
    ASTRA016_RUN_ID="$GITHUB_RUN_ID" ASTRA016_ATTEMPT="$GITHUB_RUN_ATTEMPT" \
    /usr/bin/unshare --net --ipc --pid --fork --mount-proc \
    /bin/bash "$PWD/scripts/ci/astra016-netns-diagnostic.sh" configure \
    || stop "privileged netns creation, denial proof or diagnostic failed: no fallback"
;;
configure)
  test "$(id -u)" -eq 0 || stop "netns config must run as privileged setup only"
  test "$(readlink /proc/self/ns/net)" != "$ASTRA016_PARENT_NETNS" || stop "unshare unsuccessful"
  ip link set dev lo up || stop "cannot enable private loopback"
  network_proof
  [[ "$ASTRA016_UID" =~ ^[0-9]+$ && "$ASTRA016_GID" =~ ^[0-9]+$ ]] || stop "bad runner identity"
  test "$ASTRA016_UID" -ne 0 || stop "browser runner cannot be root"
  # Clear supplementary groups and capabilities, permanently prevent setuid/sudo
  # escalation and exclude tokens, credentials, proxies and external endpoints.
  /usr/bin/setpriv --reuid "$ASTRA016_UID" --regid "$ASTRA016_GID" \
    --clear-groups --bounding-set=-all --no-new-privs \
    /usr/bin/env -i PATH="$PATH" HOME="$HOME" LANG=C.UTF-8 CI=true \
    ASTRA016_PARENT_NETNS="$ASTRA016_PARENT_NETNS" ASTRA016_UID="$ASTRA016_UID" \
    ASTRA016_WORKSPACE="$ASTRA016_WORKSPACE" ASTRA016_CHROME="$ASTRA016_CHROME" \
    ASTRA016_TEMP="$ASTRA016_TEMP" ASTRA016_RUN_ID="$ASTRA016_RUN_ID" ASTRA016_ATTEMPT="$ASTRA016_ATTEMPT" \
    /bin/bash "$ASTRA016_WORKSPACE/scripts/ci/astra016-netns-diagnostic.sh" execute \
    || stop "nonroot isolated diagnostic failed"
;;
execute)
  test "$(id -u)" = "$ASTRA016_UID" || stop "runner UID not preserved"
  test "$ASTRA016_UID" -ne 0 || stop "running browser with root UID"
  test "$(awk '/^NoNewPrivs:/ {print $2}' /proc/self/status)" = 1 || stop "privilege escalation enabled"
  test "$(awk '/^CapEff:/ {print $2}' /proc/self/status)" = 0000000000000000 || stop "effective capabilities remain"
  test "$(awk '/^CapBnd:/ {print $2}' /proc/self/status)" = 0000000000000000 || stop "bounding capabilities remain"
  test "$(id -G | wc -w)" -eq 1 || stop "extra groups remain"
  if env | grep -Eq '^(GITHUB_TOKEN|GH_TOKEN|HTTP_PROXY|HTTPS_PROXY|ALL_PROXY|AWS_|AZURE_)'; then
    stop "credential, proxy or privileged cloud environment leaked"
  fi
  network_proof
  echo "ASTRA016_UNPRIVILEGED_PROOF uid=$(id -u) NoNewPrivs=1 CapEff=0 CapBnd=0 groups=1"
  test "$(node -p 'process.versions.node.split(".")[0]')" = 22 || stop "isolated Node22 missing"
  chrome_version="$(timeout 25s "$ASTRA016_CHROME" --version)" || stop "real Chrome version unavailable"
  [[ "$chrome_version" == *"Chrome"* || "$chrome_version" == *"Chromium"* ]] || stop "not Chrome"
  echo "ASTRA016_CHROME_VERSION=$chrome_version NODE_VERSION=$(node --version)"
  # No outbound packet is routed: both destinations are reserved documentation
  # networks. ENETUNREACH/EHOSTUNREACH are LOCAL socket errors; timeout is FAIL.
  python3 - <<'PY'
import socket,errno
from http.server import HTTPServer,BaseHTTPRequestHandler
from threading import Thread
from urllib.request import build_opener,ProxyHandler
for family,label,ip in ((socket.AF_INET,"IPV4","192.0.2.1"),
                        (socket.AF_INET6,"IPV6","2001:db8::1")):
    with socket.socket(family,socket.SOCK_STREAM) as s:
        s.settimeout(1.5)
        result=s.connect_ex((ip,443))
        if result not in (errno.ENETUNREACH,errno.EHOSTUNREACH):
            raise SystemExit(f"ASTRA016_BLOCKED: {label} expected local route denial, errno={result}")
        print(f"ASTRA016_BLOCK_{label}={errno.errorcode[result]} target=reserved-documentation-address NO_EXTERNAL_CONTACT")
class Handler(BaseHTTPRequestHandler):
    def do_GET(self):
        b=b"ASTRA016_LOOPBACK_OK"
        self.send_response(200)
        self.send_header("Content-Length",str(len(b)))
        self.end_headers()
        self.wfile.write(b)
    def log_message(self,*args): pass
server=HTTPServer(("127.0.0.1",0),Handler)
thread=Thread(target=server.serve_forever,daemon=True)
thread.start()
try:
    url=f"http://127.0.0.1:{server.server_address[1]}/"
    with build_opener(ProxyHandler({})).open(url,timeout=3) as resp:
        if resp.status!=200 or resp.read()!=b"ASTRA016_LOOPBACK_OK":
            raise SystemExit("ASTRA016_BLOCKED: local HTTP failed")
    print("ASTRA016_LOOPBACK_HTTP_PASS=200")
finally:
    server.shutdown()
    server.server_close()
    thread.join(timeout=3)
PY
  echo "ASTRA016_RUN=$ASTRA016_RUN_ID ATTEMPT=$ASTRA016_ATTEMPT IN_PRIVATE_NETNS=true"
  cd "$ASTRA016_WORKSPACE/web"
  umask 077
  tap="$ASTRA016_TEMP/astra016-tap.log"
  # Capture raw native TAP locally, not on GitHub stdout. Never echo any
  # selected identifiers or synthetic privacy sentinels when tests fail.
  if node --test tests/booking-return-readiness.browser.test.mjs > "$tap" 2>&1; then
    echo 'ASTRA016_CORRECTED_NATIVE_EXIT=0'
  else
    echo 'ASTRA016_BLOCKED: actual native Chrome/TAP exited nonzero; no retries or raw-log disclosure' >&2
    python3 - "$tap" <<'PY'
import json,re,sys
lines=open(sys.argv[1],encoding='utf-8',errors='replace').read().splitlines()
for line in lines:
    match=re.search(r'\bnot ok ([1-5]) -',line)
    if match: print('ASTRA016_FAILED_CASE_INDEX='+match.group(1))
    if 'CLOUD-011 bounded readiness FAIL ' in line:
        try:
            v=json.loads(line.split('CLOUD-011 bounded readiness FAIL ',1)[1])
            keys=('route','form','guestStep','patientStep','ownerChecking',
                  'patientChecking','authSubmits','eligibilityReads',
                  'unexpected','writes','elapsedMs','category')
            safe={k:v.get(k) for k in keys}
            print('ASTRA016_SAFE_FAILURE_STATE='+json.dumps(safe,separators=(',',':')))
        except Exception:
            print('ASTRA016_SAFE_FAILURE_STATE_UNREADABLE')
PY
    stop "no exact-head diagnostic acceptance; original failure retained"
  fi
  if grep -Fq 'SYNTHETIC_PRIVATE_MARKER_' "$tap"; then
    stop "native TAP contains synthetic private identifier marker; contents withheld"
  fi
  for marker in \
    'CLOUD-010 synthetic Chromium 1/2 ' \
    'CLOUD-010 synthetic Chromium 2/2 ' \
    'CLOUD-010 negative oracle ' \
    'CLOUD-011 synthetic lost-intent negative ' \
    'ok 3 - CLOUD-012 private resource oracle: altered, stale, absent and mismatched intent fail with fixed categories' \
    'ok 4 - CLOUD-011 Chromium negative: missing original intent cannot qualify as restored booking' \
    'ok 5 - CLOUD-012 native TAP privacy: deliberately failing selected identifiers never appear in output'
  do
    grep -Fq "$marker" "$tap" || stop "required positive, negative or privacy case marker absent"
  done
  for stat in '# tests 5' '# pass 5' '# fail 0' '# skipped 0'; do
    grep -Fxq "$stat" "$tap" || stop "corrected 5-test TAP totals absent or mismatched"
    echo "ASTRA016_NATIVE_TAP=$stat"
  done
  # Parse and publish ONLY safe booleans/counts; do not dump raw node:test TAP.
  python3 - "$tap" <<'PY'
import json,re,sys
lines=open(sys.argv[1],encoding='utf-8',errors='replace').read().splitlines()
positive=[]
negative=[]
for line in lines:
    p=re.search(r'CLOUD-010 synthetic Chromium ([12])/2 (\{.*\})$',line)
    if p:
        v=json.loads(p.group(2))
        d=v['ready']
        assert d.get('patientStep') is True and d.get('patientSelect') is True
        assert d.get('authSubmits')==1 and d.get('unauthorizedWrites')==0
        assert d.get('unexpected')==0
        positive.append(int(p.group(1)))
        print('ASTRA016_SAFE_POSITIVE='+json.dumps({
          'profile':int(p.group(1)),'patientStep':True,'patientSelect':True,
          'authSubmits':1,'writes':0,'unexpected':0,
          'eligibilityReads':d.get('eligibilityReads')},separators=(',',':')))
    p=re.search(r'CLOUD-011 synthetic lost-intent negative (\{.*\})$',line)
    if p:
        v=json.loads(p.group(1))
        assert v.get('patientStepObserved') is False
        assert v.get('intentRestored') is False and v.get('writes')==0
        negative.append(1)
        print('ASTRA016_SAFE_LOST_INTENT='+json.dumps({
          'patientStep':False,'intentRestored':False,
          'authSubmits':v.get('authSubmits'),'writes':0},separators=(',',':')))
assert sorted(positive)==[1,2] and len(negative)==1
print('ASTRA016_STALE_RESOURCE_NEGATIVE=ok3')
print('ASTRA016_NATIVE_CHILD_TAP_PRIVACY=ok5; parent output contains zero private markers')
PY
  grep -E '^ok [1-5] - CLOUD-' "$tap" || stop "native case listing missing"
  network_proof
  echo 'ASTRA016_ISOLATED_FIVE_CASE_DIAGNOSTIC_PASS_ONLY: not original 314/342, managed Auth/RLS or clinical acceptance'
;;
*) stop "usage: host|configure|execute";;
esac
