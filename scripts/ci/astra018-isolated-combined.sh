#!/usr/bin/env bash
# ASTRA-014: ephemeral network/PID namespace with only loopback; no clinical stack.
set -Eeuo pipefail
stop(){ echo "ASTRA018_BLOCKED: $*" >&2; exit 1; }
need(){ command -v "$1" >/dev/null 2>&1 || stop "missing $1"; }
network_proof(){
  local child links
  child="$(readlink /proc/self/ns/net)"
  test "$child" != "$ASTRA018_PARENT_NETNS" || stop "host namespace still active"
  links="$(ip -o link show)"
  test "$(printf '%s\n' "$links" | wc -l)" -eq 1 || stop "nonloopback interface present"
  [[ "$links" =~ ^[0-9]+:\ lo: ]] || stop "only lo permitted"
  [[ "$links" == *"<LOOPBACK,UP"* ]] || stop "loopback not up"
  test -z "$(ip -4 route show table main)" || stop "IPv4 route present"
  test -z "$(ip -6 route show table main)" || stop "IPv6 route present"
  echo "ASTRA018_NETNS_PRIVATE child=$child parent=$ASTRA018_PARENT_NETNS interface=lo routes4=0 routes6=0"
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
  echo "ASTRA018_DEPENDENCIES_PREINSTALLED=true NODE=$(node --version) CHROME_PATH=$browser"
  # No unisolated fallback. Root configures only lo inside transient new netns.
  sudo -n /usr/bin/env -i PATH="$localpath" HOME="$HOME" \
    ASTRA018_PARENT_NETNS="$parent" ASTRA018_UID="$(id -u)" ASTRA018_GID="$(id -g)" \
    ASTRA018_WORKSPACE="$PWD" ASTRA018_CHROME="$browser" ASTRA018_TEMP="$RUNNER_TEMP" \
    ASTRA018_RUN_ID="$GITHUB_RUN_ID" ASTRA018_ATTEMPT="$GITHUB_RUN_ATTEMPT" \
    /usr/bin/unshare --net --ipc --pid --fork --mount-proc \
    /bin/bash "$PWD/scripts/ci/astra018-isolated-combined.sh" configure \
    || stop "privileged netns creation, denial proof or diagnostic failed: no fallback"
;;
configure)
  test "$(id -u)" -eq 0 || stop "netns config must run as privileged setup only"
  test "$(readlink /proc/self/ns/net)" != "$ASTRA018_PARENT_NETNS" || stop "unshare unsuccessful"
  ip link set dev lo up || stop "cannot enable private loopback"
  network_proof
  [[ "$ASTRA018_UID" =~ ^[0-9]+$ && "$ASTRA018_GID" =~ ^[0-9]+$ ]] || stop "bad runner identity"
  test "$ASTRA018_UID" -ne 0 || stop "browser runner cannot be root"
  # Clear supplementary groups and capabilities, permanently prevent setuid/sudo
  # escalation and exclude tokens, credentials, proxies and external endpoints.
  /usr/bin/setpriv --reuid "$ASTRA018_UID" --regid "$ASTRA018_GID" \
    --clear-groups --bounding-set=-all --no-new-privs \
    /usr/bin/env -i PATH="$PATH" HOME="$HOME" LANG=C.UTF-8 CI=true \
    ASTRA018_PARENT_NETNS="$ASTRA018_PARENT_NETNS" ASTRA018_UID="$ASTRA018_UID" \
    ASTRA018_WORKSPACE="$ASTRA018_WORKSPACE" ASTRA018_CHROME="$ASTRA018_CHROME" \
    ASTRA018_TEMP="$ASTRA018_TEMP" ASTRA018_RUN_ID="$ASTRA018_RUN_ID" ASTRA018_ATTEMPT="$ASTRA018_ATTEMPT" \
    /bin/bash "$ASTRA018_WORKSPACE/scripts/ci/astra018-isolated-combined.sh" execute \
    || stop "nonroot isolated diagnostic failed"
;;
execute)
  test "$(id -u)" = "$ASTRA018_UID" || stop "runner UID not preserved"
  test "$ASTRA018_UID" -ne 0 || stop "running browser with root UID"
  test "$(awk '/^NoNewPrivs:/ {print $2}' /proc/self/status)" = 1 || stop "privilege escalation enabled"
  test "$(awk '/^CapEff:/ {print $2}' /proc/self/status)" = 0000000000000000 || stop "effective capabilities remain"
  test "$(awk '/^CapBnd:/ {print $2}' /proc/self/status)" = 0000000000000000 || stop "bounding capabilities remain"
  test "$(id -G | wc -w)" -eq 1 || stop "extra groups remain"
  if env | grep -Eq '^(GITHUB_TOKEN|GH_TOKEN|HTTP_PROXY|HTTPS_PROXY|ALL_PROXY|AWS_|AZURE_)'; then
    stop "credential, proxy or privileged cloud environment leaked"
  fi
  network_proof
  echo "ASTRA018_UNPRIVILEGED_PROOF uid=$(id -u) NoNewPrivs=1 CapEff=0 CapBnd=0 groups=1"
  test "$(node -p 'process.versions.node.split(".")[0]')" = 22 || stop "isolated Node22 missing"
  chrome_version="$(timeout 25s "$ASTRA018_CHROME" --version)" || stop "real Chrome version unavailable"
  [[ "$chrome_version" == *"Chrome"* || "$chrome_version" == *"Chromium"* ]] || stop "not Chrome"
  echo "ASTRA018_CHROME_VERSION=$chrome_version NODE_VERSION=$(node --version)"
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
            raise SystemExit(f"ASTRA018_BLOCKED: {label} expected local route denial, errno={result}")
        print(f"ASTRA018_BLOCK_{label}={errno.errorcode[result]} target=reserved-documentation-address NO_EXTERNAL_CONTACT")
class Handler(BaseHTTPRequestHandler):
    def do_GET(self):
        b=b"ASTRA018_LOOPBACK_OK"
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
        if resp.status!=200 or resp.read()!=b"ASTRA018_LOOPBACK_OK":
            raise SystemExit("ASTRA018_BLOCKED: local HTTP failed")
    print("ASTRA018_LOOPBACK_HTTP_PASS=200")
finally:
    server.shutdown()
    server.server_close()
    thread.join(timeout=3)
PY
  echo "ASTRA018_RUN=$ASTRA018_RUN_ID ATTEMPT=$ASTRA018_ATTEMPT IN_PRIVATE_NETNS=true"
  cd "$ASTRA018_WORKSPACE/web"
  umask 077
  tap="$ASTRA018_TEMP/astra018-browser.tap"
  if node --test tests/release-clinic.browser.test.mjs > "$tap" 2>&1; then
    echo 'ASTRA018_CHROMIUM_EXIT=0'
  else
    echo 'ASTRA018_BLOCKED: original Chromium 3-case FAIL; raw output suppressed, no retries' >&2
    python3 - "$tap" <<'PY'
import re,sys,json
try:
    for line in open(sys.argv[1],encoding='utf-8',errors='replace'):
        match=re.match(r'not ok ([1-9]+) - ',line)
        if match: print('ASTRA018_FAILED_BROWSER_CASE='+match.group(1))
        if 'CLOUD-013 bounded patient readiness FAIL ' in line:
            try:
                data=json.loads(line.split('CLOUD-013 bounded patient readiness FAIL ',1)[1])
                keys=('route','form','patientStep','eligible','authSubmits','eligibilityReads','writes','unexpected')
                print('ASTRA018_SANITIZED_READINESS='+json.dumps({k:data.get(k) for k in keys},separators=(',',':')))
            except (ValueError,TypeError): print('ASTRA018_SANITIZED_READINESS=unavailable')
except OSError: print('ASTRA018_BROWSER_TAP=unavailable')
PY
    stop 'original browser NEEDS FIX'
  fi
  for label in \
    'ok 1 - CLOUD RELEASE: full clinic owner-to-operator route acceptance with source-gated finance and clinical' \
    'ok 2 - CLOUD RELEASE: real public discovery, 360/768/1440 light/dark and PII-free booking sign-in return' \
    'ok 3 - CLOUD RELEASE: chart 50/51, creator versus editor, safe draft CAS and role privacy'; do
    grep -Fxq "$label" "$tap" || stop 'named Chromium case incomplete'
  done
  for metric in '# tests 3' '# pass 3' '# fail 0' '# cancelled 0' '# skipped 0' '# todo 0'; do
    grep -Fxq "$metric" "$tap" || stop 'original 3-case TAP count invalid'
    echo "ASTRA018_BROWSER_TAP=$metric"
  done
  echo 'ASTRA018_APPROVED_TEST_ASSERTIONS_PASS=owner-heading,patient-eligibility,service-date-slot-resource,guest-denial,auth1,writes0,unexpected0'
  network_proof
  cd "$ASTRA018_WORKSPACE"
  mandatory="$ASTRA018_TEMP/astra018-mandatory.tap"
  if node scripts/release/mandatory-test-gate.mjs all 347 9 > "$mandatory" 2>&1; then
    echo 'ASTRA018_MANDATORY_EXIT=0'
  else
    echo 'ASTRA018_BLOCKED: mandatory frontend347 or release9 FAILED; raw output suppressed; no retries' >&2
    python3 - "$mandatory" <<'PY'
import sys
try:
    for line in open(sys.argv[1],encoding='utf-8',errors='replace'):
        if line.startswith('MANDATORY_GATE_BLOCKED: frontend:'): print('ASTRA018_MANDATORY_FAILED=frontend')
        if line.startswith('MANDATORY_GATE_BLOCKED: release:'): print('ASTRA018_MANDATORY_FAILED=release')
except OSError: print('ASTRA018_MANDATORY_TAP=unavailable')
PY
    stop 'current candidate mandatory 347/9 NEEDS FIX'
  fi
  for result in \
    'PASS: frontend exact 347/347, no failed/skipped/cancelled/todo tests' \
    'PASS: release exact 9/9, no failed/skipped/cancelled/todo tests'; do
    grep -Fxq "$result" "$mandatory" || stop 'mandatory count/zero-failure summary missing'
    echo "ASTRA018_MANDATORY_PASS=$result"
  done
  network_proof
  echo 'ASTRA018_COMBINED_CANDIDATE_PASS_DIAGNOSTIC_ONLY: old313/314,341/342 and static314 FAIL remain; clinical NO-GO'
;;
*) stop "usage: host|configure|execute";;
esac
