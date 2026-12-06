# ASTRA-011 — connected admission feasibility, trusted boundary and STOP

**Source-only, manual, no connected test authorization.** PM directive: [Issue #63 comment 7454983767](https://github.com/cmlagatuz/dawney-clinic/issues/63#issuecomment-7454983767). Frozen PR186 `c352ede2ad6e0d829f257cf1474aef504eebb963` (tree `416c539a11bdfb1ba7a905e32b867740e4aecb2f`). This branch is an independently reviewable **ASTRA-only** child; CLOUD PR187 remains separate until specific PM import authorization. No runner or CLOUD helper changes are included.

## Concrete blocker, exact location and minimum linkage

The historical `web/tests/connected/run.mjs` invokes `verifySource(root,p)` immediately after `validatePacket` and before any backend probe, browser or evidence directory. In historical `web/tests/connected/runtime-guard.mjs`, `verifySource` pins RC2 `8bb23dd31a516c16bc3e6544a25ef0cf9bb7403b`, application `4c74f802fd98be74f7ba49610ae8607359d0630e`, harness `72302fe01cef65f6137d90d7b9b1903c0fd97997`, and a 27-path historical `candidateRows` delta against RC2. A correct PR186 successor necessarily contains more than this fixed set, and fails `BLOCKED: unauthorized source delta`; independently the unchanged RC2 `rc2_operator_preflight.py` fails `UNAPPROVED_FRONTEND_TREE`. Neither is an eligible admission policy for a newer source.

ASTRA-011 adds a **strict opt-in** at the `verifySource` boundary: with no `DAWNEY_ADMISSION_SOURCE_PACKET`, the original historical validation runs **unchanged** and retains original refusal. With opt-in, `scripts/ci/connected_admission.mjs` requires a *different, independently signed* exact candidate SHA/tree, complete unchanged PR186 ancestry/23 migrations, unchanged full application and runner, only this five-file ASTRA source delta, a private independent runtime observation and separately signed owner/operator one-shot approval. It still leaves `validatePacket`, `privatePacket`, `outsideCheckout` and the subsequent real `verifyLocalBackend` checks active; no bypass of local actual DNS/TLS/Auth/Data API or GoTrue login is introduced. The original historical signer key is never replaced or repinned and its static guard remains in the repository.

The conditional addition is **not automatic**: an isolated operator must explicitly provide **three distinct independently pinned Ed25519 reviewer SPKI SHA-256 fingerprints via a trusted external host mechanism**, with private review keys outside checkout and runner, and three signed envelopes in owner-controlled mode 0600 external files with 0700 parents. The code only holds public keys and verifies signatures, never issues, signs or authorizes packets itself.

## Signed admission contract

The three canonical signed UTF-8 JSON envelopes are external source, runtime and operator/owner with exact scopes, each bound to the exact checked-out *new* HEAD SHA, Git tree, `HEAD:web`, and original synthetic `runId`, with 30-minute maximum signed life and no expired or future approvals. Trust fingerprints must be controlled by three separate approved reviewers. Runtime packet names the separately independently observed environment ID and includes SHA-256 hashes of its actual private observation record and independent network evidence. Operator packet must be issued **after** source and runtime review and bind the runtime payload digest, reviewed source ID, environment ID, one-shot scope `isolated-synthetic-28-cases`; no production scope is accepted.

The externally located observations JSON, cryptographically hash-bound by signed runtime packet, requires: exact candidate source/environment/run, timestamp less than five minutes old, actual PostgreSQL major 17 + all 23 applied migrations, independently probed GoTrue/PostgREST/Storage/Mailpit health with timestamp and local port, observed TLS peer SHA256, DNS answers exclusively loopback, explicit denied IPv4/IPv6/DNS/proxy/metadata egress tests, verified disposable process isolation, Chromium version and an independently reviewed cleanup plan SHA256. The signed runtime's component readiness claims alone are **insufficient**; no evidence file or wrong hash = STOP. The code verifies structure, hash and independent signatures, not the physical authenticity of the measurement source: that requires a truly independent observer and runtime confinement outside this process. Output expressly reports physical verification **false**; this is a pre-browser eligibility check, not a connected PASS.

### Required external variables (do not create them from this repository)

`DAWNEY_ADMISSION_SOURCE_PACKET`, `DAWNEY_ADMISSION_SOURCE_KEY`, `DAWNEY_ADMISSION_RUNTIME_PACKET`, `DAWNEY_ADMISSION_RUNTIME_KEY`, `DAWNEY_ADMISSION_OPERATOR_PACKET`, `DAWNEY_ADMISSION_OPERATOR_KEY`, `DAWNEY_ADMISSION_OBSERVATIONS` are seven absolute private paths outside checkout; `DAWNEY_TRUSTED_SOURCE_SPKI_SHA256`, `DAWNEY_TRUSTED_RUNTIME_SPKI_SHA256`, `DAWNEY_TRUSTED_OPERATOR_SPKI_SHA256` are three independently enrolled external signer fingerprints, NOT candidate-supplied or dynamically derived. Each signed envelope has `payload` (canonical JSON string) and `signature` (lowercase 128-hex Ed25519), with duplicate keys or schema extras rejected. Existing `DAWNEY_CONNECTED_PACKET`, `DAWNEY_CONNECTED_APPROVAL`, `DAWNEY_CONNECTED_EVIDENCE` and the two separately independently signed fault packets remain mandatory. No private signer key is installed in Node/Chromium. A fresh original browser nonce is still separately signed **after** the actual Save pause, and receipt/readback/cleanup evidence must be independently assessed.

**No actual admission packet, signing, connected browser request, sandbox start or application mutation was performed.** Source unit tests use ephemeral signer keys and synthetic observation fixtures **only**.

## Observed free environment feasibility, 6 December 2026

Tested the current task container **without starting any runtime or contacting a provider**:

| Resource | Actual check | Status |
|---|---|---|
| Node | `node --version` reports v22.16.0 | Available; satisfies >=22.12 requirement |
| Chromium | `chromium --version` reports Chromium 144.0.7559.96 | Binary available; browser never launched |
| Git and Go | `command -v` found /usr/bin/git and /usr/local/go/bin/go | Available |
| Docker / Podman / nerdctl | No executable; `/var/run/docker.sock` absent | **BLOCKED** |
| Local PG17 | `postgres`, `pg_ctl`, `psql` absent | **BLOCKED** |
| GoTrue, PostgREST, Storage, Mailpit | No provisioned local service stack or independently reviewed fixture/packet | **NOT AVAILABLE** |
| TLS local proxy | nginx executable exists, but no verified cert, DNS alias or host-level firewall | **NOT QUALIFIED** |
| Namespace/egress enforcement | `unshare` command exists, but no reviewed IPv4/IPv6/DNS/proxy/metadata fail-closed sandbox evidence | **NOT QUALIFIED** |
| Independent signer | No trusted Ed25519 reviewer/operator private custody or signed source/runtime/operator packets supplied | **BLOCKED** |
| GitHub CI | Prior PR186 disposable PG17 encrypted restore succeeded; **not** full GoTrue+PostgREST+Storage+Mailpit isolated stack | Partial synthetic evidence only |

Therefore **a genuine disconnected local 23-migration GoTrue/PostgREST/Storage/Mailpit clinical runtime is NOT demonstrably available in this execution environment**. Do not interpret mere availability of Chromium/Go or prior GH PG17 service as proof of an eligible host. The least-cost credible route is a **dedicated zero-cost disposable self-hosted Linux machine/VM** with enough resources for PG17, GoTrue, PostgREST, Storage, Mailpit, local TLS reverse proxy/443, exact DNS alias to 127.0.0.1/::1, strict IPv4+IPv6/no-DNS/no-proxy/no-metadata egress deny, isolated non-root Chromium (or independently verified container sandbox if using --no-sandbox), private key custody on a separate operator machine, fresh verified run-bound synthetic fixtures and independent Auth/DB/Storage cleanup. Obtain PM and human-owner approval of host and evidence **before** connected execution. As an alternative, a separately reviewed job-local GitHub Actions full-stack container network might be zero-cost within free GitHub minute allowances, but cannot be called feasible until service versions, isolation and trusted signing are independently demonstrated. Do not move to live Supabase.

## CLOUD-009 disjoint ownership and next admission decision

CLOUD owns PR187 held-response exception-safe cleanup/receipt runner changes. ASTRA has **not** imported those changes and must wait for PM approval of exact reviewed blobs before combining or updating any path ledger or focused test counts. Once accepted, the source preflight's authorized changed-file set and signed new exact SHA/tree must be separately reviewed and updated. ASTRA's five-path candidate **cannot** be used to admit a later CLOUD-imported tree without a reviewed authorized source revision; it fails closed on extra paths.

**Operator STOP:** no approved isolated host, no externally pinned trust credentials, no independent signed actual runtime observations, no accepted CLOUD-009 combined source, no SOL/TERRA independent final review, no owner/PM new-source approval. The original RC2 failure must remain a failure in its original context. No connected run, real patient data, hosted SQL, deployment, self-merge, spending or automation restart. **Seventh HOLD / clinical NO-GO.**
