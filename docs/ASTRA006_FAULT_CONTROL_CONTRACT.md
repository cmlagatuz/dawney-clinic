# DAWNEY-ASTRA-006 — isolated fault-control foundation (NOT admission)

**Authority:** [PM #7412185421](https://github.com/cmlagatuz/dawney-clinic/issues/63#issuecomment-7412185421). **Frozen parent:** PR176 `138fc86d9f48bc5c67a3156d8b5b4e1a9df6b3fe`. This additive work implements a reproducible, genuine **local SQLite transaction + local HTTP transport fault**, not a Supabase/PostgREST/GoTrue or Chromium connected execution. It never writes clinical application source, SQL migrations, accepted verifier, feature flags, or `web/tests/connected/run.mjs`. Both runner scenarios remain **BLOCKED** until separately integrated into a real 23-migration local stack, independently reviewed and operator-authorized.

## Runtime entrypoint and containment

`scripts/ci/connected_fault/fault_server.py` uses only Python standard library. It binds **exclusively to 127.0.0.1 on an OS-selected ephemeral port**, has **no outbound HTTP/Supabase/PostgreSQL client code**, accepts no operator-provided backend URL and does not provision any hosted target. Every route requires the unique random 256-bit control key stored in a mode 0600 private file, matching runId and local Host; no unauthenticated health/seed/cleanup endpoints. Private parent mode 0700, exclusive new DB and key paths, synthetic-only flag, environment denylist for ambient Supabase/PG/VITE targets, bounded request body 2048 bytes, unique nonce, unique control ID, one active control per session, TTL strictly 1–15000 ms and state transitions `armed -> consumed` or `armed -> held -> consumed`. Server prints only loopback port and classification; never tokens or clinical payload. This is a local test component, **not** an egress-isolation proof for external browser/processes. The later operator stack MUST independently enforce OS/container network namespaces, DNS/TLS alias, Mailpit and deny-all external egress.

Prepare a disposable dedicated directory with `chmod 700`, and **only in an owner-approved isolated runtime**, start:

```sh
python3 -B scripts/ci/connected_fault/fault_server.py --synthetic-only \
  --run-id astra006-unique-run --db /private/disposable/fault.sqlite \
  --key-file /private/disposable/fault.key
```

Do NOT start this server as a connected qualification on this task. The CI runs **only the offline unittest fixture**, not this command against any app, hosted database or separate stack.

Each HTTP request must supply headers `X-Dawney-Fault-Key: <private local random key>`, `X-Dawney-Run-Id: <runId>`, `Host: 127.0.0.1:<ephemeral port>`. No JWT is accepted here: actors are synthetic fixture identities, NOT production Auth proof. Real GoTrue/JWT validation and receipt authorization remain mandatory at the future transport adapter boundary. All routes start with `/v1/`; no cookies, wildcard origins, public listeners, provider tokens, or diagnostics containing payloads.

## CLOUD interface: clinical-uncertain

1. ASTRA backend/fixture provisioning, **not CLOUD**, calls `POST /v1/session/seed` body `{session_id, actor, branch}` exactly once for an isolated test session.
2. ASTRA arms one scoped fault with `POST /v1/control/arm` body `{kind:"postcommit-loss",session_id,branch,ttl_ms}`; returns unique `control_id`, bounded lifetime.
3. With a **preselected stable nonce**, perform `POST /v1/clinical/save` body `{session_id,actor,branch,nonce,expected_revision:0,text:"synthetic ...",control_id}`. The server validates active actor+branch+control and nonce uniqueness under `BEGIN IMMEDIATE`, writes clinical row and immutable event, **COMMITs the SQLite transaction**, then closes the real HTTP connection before sending response bytes. This is genuine **postcommit ACK loss**, not simulated browser offline or a fabricated response.
4. CLOUD must treat this as **UNKNOWN OUTCOME**, never perform a second save with a new nonce. After fresh authenticated session/reload in a future real-stack adapter, query `GET /v1/clinical/receipt?session_id=...&actor=...&branch=...&nonce=...`; expected receipt `{run_id,nonce,receipt_id,revision:1,actor,branch,write_count:1}`. A second write with the same nonce is HTTP 409 `DUPLICATE_NONCE`, not a second mutation.
5. Independently open the disposable DB/actual future PostgREST authority, verify clinical row, event count 1, nonce, revision, receipt ID and source actor/branch; compare fresh actor re-login readback. Failure or unknown receipt => **BLOCKED/FAIL**, not PASS.

## CLOUD interface: controlled-late-response

1. Seed the scoped session and arm `kind:"held-read"` similarly. Initiate genuine `GET /v1/clinical/held-read?session_id=...&branch=...&control_id=...` and leave it in flight.
2. ASTRA independently verifies the service reached a **server-side held boundary** via `GET /v1/control/state?control_id=...` -> `state:"held"`. A sleep or frontend mock is NOT proof.
3. While held, ASTRA uses `POST /v1/session/transition` with `{session_id,action:"revoke"}` or `{session_id,action:"switch-branch",branch:"cavite"}`. The transition commits before a subsequent `POST /v1/control/release` with `{control_id}`.
4. Server revalidates live session, actor, branch and epoch **after** release, before reply. Revoke gives HTTP 403 `SESSION_REVOKED`; branch change gives HTTP 403 `BRANCH_SCOPE` or `STALE_SESSION_EPOCH`. There must be **no successful privileged held-read event** after transition. CLOUD separately proves stale in-flight UI state discarded and restricted route/data absent after account or branch change. The fixture does not by itself prove browser behavior.
5. Unchanged actor positive control may return 200 `{actor,branch,session_id,epoch,status:"authorized-read"}`, only when session remains eligible. A control can only be held/released once. One-shot expired/used control returns 409; invalid key/run/scope returns 403.

## Independent receipt and cleanup contract

Use separate SQLite connections or actual independently signed real backend query, **never trust the HTTP success alone**. Evidence envelope (private mode 0600) must bind exact source SHA/web tree/harness SHA, runId, `scenarioId`, actor category and independently verified real Auth user/session ID, branch, control ID, nonce, commit order, entity PK, receipt ID, revision, count of clinical writes and audit rows, HTTP loss/403, session transition epoch, second-session readback, verification timestamp, trusted reviewer, cleanup inventory/digest and STOP owner. Public GitHub reports only aggregate counts and nonsecret evidence hashes.

`GET /v1/fixture/inventory` returns run-bound counts/control states; `POST /v1/fixture/cleanup` refuses any live armed/held control and deletes all fixture sessions, events, receipts and controls inside its own **disposable** database; independent connection must verify each residual count 0. Expired controls may be cleaned; no external schema or Auth/Storage cleanup is implemented. In a future full stack, ASTRA separately inventories/deletes synthetic Auth users/DB rows/Storage objects/Mailpit messages/preview profiles and signs the disposition; the existing web runner's temporary file removal alone does not establish this.

## Qualification and historical CI reconciliation

The offline CI workflow `.github/workflows/astra006-fault-offline.yml` checks this exact draft, scope, 23 migration file count, unchanged web tree `f428a7451d99e57fad53eb772910e7cd9a5e0b49`, no changes to historical verifier, independent receipt/denial tests and existing 13 mandatory TAP regressions. **No connected acceptance run occurs.** Original named `phase3-web.yml` is path-filtered for `web/**`/itself; original `astra-seventh-isolated.yml` pins another branch and is historical. Neither becomes a fresh PASS from this PR. The separate ASTRA-005 Phase3-equivalent, 342 names and 42 verifier tests belong to frozen PR176, not necessarily fresh on this successor. PM must explicitly reconcile named required checks before future admission; no implicit waiver.

**Next integration:** ASTRA supplies an independently reviewed adapter for actual isolated PG17/23 migrations + GoTrue/PostgREST/Storage and real synthetic JWT/session revocation, including TTL, key scope and private audit. CLOUD-004, in its **separate browser-test-only branch**, consumes this contract after acceptance and must preserve 26 existing calls/order plus two BLOCKED IDs until actual execution. SOL-007 audits containment/receipt authenticity and TERRA-007 reviews the integrated 28-case mapping. A new PM-approved combined exact SHA, independent source identities, actual named gate applicability, signed operator scope and cleanup, and original required historical guards are prerequisites to *any* seventh connected execution. Clinical NO-GO; no merge, deploy or provider action.
