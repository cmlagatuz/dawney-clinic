#!/usr/bin/env bash
# ASTRA-014: ephemeral network/PID namespace with only loopback; no clinical stack.
set -Eeuo pipefail
stop(){ echo "ASTRA015_BLOCKED: $*" >&2; exit 1; }
need(){ command -v "$1" >/dev/null 2>&1 || stop "missing $1"; }
network_proof(){
  local child links
  child="$(readlink /proc/self/ns/net)"
  test "$child" != "$ASTRA015_PARENT_NETNS" || stop "host namespace still active"
  links="$(ip -o link show)"
  test "$(printf '%s\n' "$links" | wc -l)" -eq 1 || stop "nonloopback interface present"
  [[ "$links" =~ ^[0-9]+:\ lo: ]] || stop "only lo permitted"
  [[ "$links" == *"<LOOPBACK,UP"* ]] || stop "loopback not up"
  test -z "$(ip -4 route show table main)" || stop "IPv4 route present"
  test -z "$(ip -6 route show table main)" || stop "IPv6 route present"
  echo "ASTRA015_NETNS_PRIVATE child=$child parent=$ASTRA015_PARENT_NETNS interface=lo routes4=0 routes6=0"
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
  echo "ASTRA015_DEPENDENCIES_PREINSTALLED=true NODE=$(node --version) CHROME_PATH=$browser"
  # No unisolated fallback. Root configures only lo inside transient new netns.
  sudo -n /usr/bin/env -i PATH="$localpath" HOME="$HOME" \
    ASTRA015_PARENT_NETNS="$parent" ASTRA015_UID="$(id -u)" ASTRA015_GID="$(id -g)" \
    ASTRA015_WORKSPACE="$PWD" ASTRA015_CHROME="$browser" ASTRA015_TEMP="$RUNNER_TEMP" \
    ASTRA015_RUN_ID="$GITHUB_RUN_ID" ASTRA015_ATTEMPT="$GITHUB_RUN_ATTEMPT" \
    /usr/bin/unshare --net --ipc --pid --fork --mount-proc \
    /bin/bash "$PWD/scripts/ci/astra015-netns-diagnostic.sh" configure \
    || stop "privileged netns creation, denial proof or diagnostic failed: no fallback"
;;
configure)
  test "$(id -u)" -eq 0 || stop "netns config must run as privileged setup only"
  test "$(readlink /proc/self/ns/net)" != "$ASTRA015_PARENT_NETNS" || stop "unshare unsuccessful"
  ip link set dev lo up || stop "cannot enable private loopback"
  network_proof
  [[ "$ASTRA015_UID" =~ ^[0-9]+$ && "$ASTRA015_GID" =~ ^[0-9]+$ ]] || stop "bad runner identity"
  test "$ASTRA015_UID" -ne 0 || stop "browser runner cannot be root"
  # Clear supplementary groups and capabilities, permanently prevent setuid/sudo
  # escalation and exclude tokens, credentials, proxies and external endpoints.
  /usr/bin/setpriv --reuid "$ASTRA015_UID" --regid "$ASTRA015_GID" \
    --clear-groups --bounding-set=-all --no-new-privs \
    /usr/bin/env -i PATH="$PATH" HOME="$HOME" LANG=C.UTF-8 CI=true \
    ASTRA015_PARENT_NETNS="$ASTRA015_PARENT_NETNS" ASTRA015_UID="$ASTRA015_UID" \
    ASTRA015_WORKSPACE="$ASTRA015_WORKSPACE" ASTRA015_CHROME="$ASTRA015_CHROME" \
    ASTRA015_TEMP="$ASTRA015_TEMP" ASTRA015_RUN_ID="$ASTRA015_RUN_ID" ASTRA015_ATTEMPT="$ASTRA015_ATTEMPT" \
    /bin/bash "$ASTRA015_WORKSPACE/scripts/ci/astra015-netns-diagnostic.sh" execute \
    || stop "nonroot isolated diagnostic failed"
;;
execute)
  test "$(id -u)" = "$ASTRA015_UID" || stop "runner UID not preserved"
  test "$ASTRA015_UID" -ne 0 || stop "running browser with root UID"
  test "$(awk '/^NoNewPrivs:/ {print $2}' /proc/self/status)" = 1 || stop "privilege escalation enabled"
  test "$(awk '/^CapEff:/ {print $2}' /proc/self/status)" = 0000000000000000 || stop "effective capabilities remain"
  test "$(awk '/^CapBnd:/ {print $2}' /proc/self/status)" = 0000000000000000 || stop "bounding capabilities remain"
  test "$(id -G | wc -w)" -eq 1 || stop "extra groups remain"
  if env | grep -Eq '^(GITHUB_TOKEN|GH_TOKEN|HTTP_PROXY|HTTPS_PROXY|ALL_PROXY|AWS_|AZURE_)'; then
    stop "credential, proxy or privileged cloud environment leaked"
  fi
  network_proof
  echo "ASTRA015_UNPRIVILEGED_PROOF uid=$(id -u) NoNewPrivs=1 CapEff=0 CapBnd=0 groups=1"
  test "$(node -p 'process.versions.node.split(".")[0]')" = 22 || stop "isolated Node22 missing"
  chrome_version="$(timeout 25s "$ASTRA015_CHROME" --version)" || stop "real Chrome version unavailable"
  [[ "$chrome_version" == *"Chrome"* || "$chrome_version" == *"Chromium"* ]] || stop "not Chrome"
  echo "ASTRA015_CHROME_VERSION=$chrome_version NODE_VERSION=$(node --version)"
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
            raise SystemExit(f"ASTRA015_BLOCKED: {label} expected local route denial, errno={result}")
        print(f"ASTRA015_BLOCK_{label}={errno.errorcode[result]} target=reserved-documentation-address NO_EXTERNAL_CONTACT")
class Handler(BaseHTTPRequestHandler):
    def do_GET(self):
        b=b"ASTRA015_LOOPBACK_OK"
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
        if resp.status!=200 or resp.read()!=b"ASTRA015_LOOPBACK_OK":
            raise SystemExit("ASTRA015_BLOCKED: local HTTP failed")
    print("ASTRA015_LOOPBACK_HTTP_PASS=200")
finally:
    server.shutdown()
    server.server_close()
    thread.join(timeout=3)
PY
  echo "ASTRA015_RUN=$ASTRA015_RUN_ID ATTEMPT=$ASTRA015_ATTEMPT IN_PRIVATE_NETNS=true"
  cd "$ASTRA015_WORKSPACE/web"
  node --test tests/booking-return-readiness.browser.test.mjs \
    | tee "$ASTRA015_TEMP/astra015-tap.log"
  for marker in 'CLOUD-010 synthetic Chromium 1/2 ' 'CLOUD-010 synthetic Chromium 2/2 ' 'CLOUD-010 negative oracle ' 'CLOUD-011 synthetic lost-intent negative ' 'ok 3 - CLOUD-011 negative oracle: lost, altered, and incomplete booking intent fail' 'ok 4 - CLOUD-011 Chromium negative: missing original intent cannot qualify as restored booking'; do
    grep -F "$marker" "$ASTRA015_TEMP/astra015-tap.log"
  done
  grep -Fx '# tests 4' "$ASTRA015_TEMP/astra015-tap.log"
  grep -Fx '# pass 4' "$ASTRA015_TEMP/astra015-tap.log"
  grep -Fx '# fail 0' "$ASTRA015_TEMP/astra015-tap.log"
  grep -Fx '# skipped 0' "$ASTRA015_TEMP/astra015-tap.log"
  network_proof
  echo 'ASTRA015_ISOLATED_DIAGNOSTIC_PASS_ONLY: no historical 314/342 acceptance or managed Auth proof'
;;
*) stop "usage: host|configure|execute";;
esac
