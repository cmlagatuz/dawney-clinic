# ASTRA-010 — independent candidate release qualification and operator preflight

**Status: DRAFT, OFFLINE ONLY. This document and green candidate CI are NOT operator permission, connected acceptance or release admission.**

## Authority and non-self-approval

PM [Issue #63 comment 7454116474](https://github.com/cmlagatuz/dawney-clinic/issues/63#issuecomment-7454116474) independently accepted frozen unified PR185 **commit** `6a31457853d5c15db87e7af8d6a598d6de67b8cc` and **Git tree** `2e0c33c95bbe0fcb681ea3cc0f6a9529627d8e92`. These immutable anchors are embedded in the candidate-specific validator, not obtained from the candidate's own ledger. Its new exact SHA/tree must come from GitHub's pull-request event and be separately verified against the checkout. **This does not independently approve any successor SHA.** A later independent human review must sign the exact new candidate SHA/tree, with reviewer-controlled Ed25519 private key kept OUTSIDE checkout and CI. The validator only accepts signed canonical JSON and a separately supplied reviewer **public key**. CI does not supply any such approval. It is intentionally impossible to declare connected admission by merely passing source tests or setting a Boolean in the candidate.

Only four additional paths are authorized relative to frozen PR185: this document, `scripts/ci/candidate_qualification.mjs`, `scripts/ci/candidate_qualification.test.mjs`, and `.github/workflows/astra010-candidate-qualification.yml`. The validator compares the exact changed path set; verifies all 20 imported paths/modes/Git blobs from the frozen immutable `docs/ASTRA009_UNIFIED_IMPORT_LEDGER.md`; compares all 23 migrations byte-for-byte with frozen PR185; enforces the unchanged clinical web source, feature flags, frontend tests/manifest/lockfile, and original `scripts/release` / original RC2 preflight and historic guard identity. An unexpected or missing file fails closed.

## Qualification separation

The **original** `.github/workflows/phase3-release.yml` still runs `mandatory-test-gate.mjs all 314 9`. Against the **current** 342-name tree that historical static workflow fails, correctly. **Do not edit, re-pin, waive, rerun on a substituted tree or represent it as PASS.** Candidate-specific offline CI runs the existing unchanged gate `all 342 9` (both frontend and release) on exact successor source and additionally runs `frontend 314` on detached frozen PR140 `8bb23dd31a516c16bc3e6544a25ef0cf9bb7403b`. The original guard 13/13 runs unchanged. Both separate contexts must succeed, with exact-job evidence and honest workflow applicability. Neither 342 current nor 314 historical certifies actual connected clinical behavior.

The historical `scripts/release/rc2_operator_preflight.py` deliberately checks earlier RC2 `FINAL_WEB_TREE` and rejects newer candidate/web tests with `RC2_PREFLIGHT_BLOCKED: UNAPPROVED_FRONTEND_TREE`. Preserve that file **byte-for-byte** and its refusal as an original historical safety requirement. The new `scripts/ci/candidate_qualification.mjs` is an **additive** source-specific preflight, not a replacement for or bypass around the historical RC2 operator gate. It checks GitHub-anchored frozen exact 20-path import and migration/application invariants. Independent Ed25519 reviewer approval must include candidate SHA/tree, frozen SHA/tree, current342 and separate frozen314 qualification with run IDs, Python62, ASTRA14, CLOUD29 native, guards13, recovery8, disposable PG17 result, reviewed workflow matrix, and explicit readiness claims. Source-only or signed claims do **not** prove a connected runtime; no automatic launch or admission action exists in the script.

### Required independent approval semantics

A trusted external reviewer creates an Ed25519 signature over the **exact canonical JSON** payload, with exact schema `version, sha, tree, frozen, frozenTree, reviewer, issued, expires, current, historical, native, runtime, workflowMatrix`. `version` is `ASTRA010-v1`, `workflowMatrix` is `ASTRA010-MATRIX-v1`; expiry is bounded to 24 hours. `current={count:342,status:'success',run:<actual reviewed job run ID>}` and `historical={count:314,status:'success',sha:'8bb23dd31a516c16bc3e6544a25ef0cf9bb7403b',run:<independently reviewed workflow run ID>}`. The signed `runtime` fields are `pg17,auth,postgrest,storage,tls,egressDenied,freshSession,cleanup,ownerAuthorization`, each strictly Boolean. Signer must independently verify GitHub results, source/candidate SHA/tree and physical isolated runtime evidence before signing. The script checks signature, canonical encoding, exact keys, timing and fields; it **never creates the signature, never acquires a signing private key, never connects to provider or grants admission**. No production target, hosted connection or clinical egress permitted. Even a well-formed signed review returns `admission:false` and `runtimeProven:false`: separate operator/PM approval is still mandatory. Unit tests use ephemeral disposable keypairs, and cannot constitute an actual reviewer signature.


#### External reviewer invocation (NOT executed by automated CI)

Read-only source qualification on an exact checkout:

```sh
node scripts/ci/candidate_qualification.mjs source EXACT_GITHUB_HEAD_SHA EXACT_GITHUB_TREE_SHA
```

After the PM has independently enrolled an Ed25519 reviewer key (SHA-256 of its DER SubjectPublicKeyInfo) through a **trusted external channel**, set `DAWNEY_TRUSTED_REVIEWER_SPKI_SHA256` from that channel, not from the candidate or approval JSON. Place the signed review packet and reviewer public key in a separately controlled directory **outside the working tree**:

```sh
DAWNEY_TRUSTED_REVIEWER_SPKI_SHA256=TRUSTED_EXTERNAL_64_HEX_FINGERPRINT \
 node scripts/ci/candidate_qualification.mjs review EXACT_GITHUB_HEAD_SHA EXACT_GITHUB_TREE_SHA \
 /private/reviewer/review.json /private/reviewer/reviewer-public.pem
```

The reviewer packet is `{"payload":"<canonical JSON string>","signature":"<128 lowercase Ed25519 signature hex>"}`, signed over the exact UTF-8 bytes of `payload`. A locally generated test key, attacker-selected public key, absent external fingerprint, tampered signed identity, duplicate canonical JSON field or expired review is rejected. The command returns **source-review evidence only**, always `operatorAdmission:false`. It must never independently promote runtime readiness, even if the separately signed runtime Boolean claims all read true. Physical evidence, target segregation and owner approval must be reviewed outside this preflight.

### Mandatory named-workflow applicability matrix — ASTRA010-MATRIX-v1

| Workflow/check | Candidate head required? | Applicability and actual-claim constraint |
|---|---|---|
| ASTRA-010 candidate-specific offline qualification | YES | Run on exact successor SHA; source/20 blobs, negative cases, native 62+14+29, guard13, 342+release9, frozen314, build/output |
| ASTRA-010 disposable PostgreSQL17 recovery | YES | Synthetic-only local PG17, 8 recovery tests, encrypted restore/tamper and frozen migration check; **not** real 23-migration connected stack |
| Phase 3 React web | Triggered when paths match | Report actual check result, no extrapolation |
| Phase 3 static release preparation | Historical direct `all 314 9` | On current342 source remains **FAILED/INAPPLICABLE AS CURRENT QUALIFICATION**; never call PASS; historical314 in frozen PR140 only |
| Phase 4 repository safety | Triggered when paths match | Report actual, no presumed PASS |
| Phase 4 anonymous Chromium | Triggered when paths match | Synthetic/browser only; not 7th connected |
| Legacy PHP checks | Triggered when paths match | Report actual status |
| ASTRA-009 unified RC offline | Branch/path-pinned to PR185 | Frozen PR185 evidence accepted separately; on successor SKIPPED / not a new PASS |
| ASTRA006 / ASTRA007 branch-pinned | No successor applicability | Skipped not passed; previous approved evidence separately cited |
| CLOUD connected browser harness | Path/branch pinned | No connected scenario launch. Skipped/not run = NOT PASS |
| Phase 3 recovery | Path filters on recovery scripts | If not triggered mark NOT RUN; separate synthetic recovery on successor only |
| Full-tree PG17 security and clinical23 PG17 | Frozen lineage/source/path guards | May not trigger on candidate-only paths, mark NOT RUN, never inherited as new PASS |
| RC2 offline original operator preflight | Historical web-tree pin | Original refusal preserved; not candidate-specific operator admission |
| Real isolated clinical fault, Auth/Storage cleanup | Explicit owner-gated only | NEVER RUN by this workflow, no admission |

**Operator STOP:** actual independent review of new exact SHA/tree, externally controlled signed source approval, independently corroborated run and test evidence, real isolated PG17 with 23 migrations, GoTrue/PostgREST/Storage, TLS/DNS alias, deny-all external egress, fresh Chromium actor/session, originally generated nonce, independently signed postcommit/held receipts and zero-residual Auth/DB/Storage cleanup, and distinct owner/PM approval are still required. No connected test launch, hosted ops, production SQL, real patient data, merge, deployment, automation restart or spending. **Seventh HOLD — clinical NO-GO.**
