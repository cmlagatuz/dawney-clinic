# ASTRA-009 Phase B — authoritative combined RC import ledger

**Status: independent-review DRAFT, source-only, offline-only. Clinical NO-GO.** PM authority [Issue #63 comment 7432559118](https://github.com/cmlagatuz/dawney-clinic/issues/63#issuecomment-7432559118). Neither this document nor a passing CI workflow is approval for a real connected browser test, hosted database, clinical records, deployment or merge.

## Exact frozen source authority

- Common unmodified baseline PR176: `138fc86d9f48bc5c67a3156d8b5b4e1a9df6b3fe`, tree `3139b8427da135e67c6da8354a0d7a579614b400`
- Approved backend ASTRA PR183: `2a24603ca02d0e33c1ebef5d83bec0a96b401241`; independently SOL-010 source-security accepted
- Approved browser CLOUD PR184: `7927171ae946f65e28685b58ee6125501373393b`, including corrected held-read readiness and bound clinical cleanup
- Initial exact 20-file Git tree import commit: `d2a7198db46cf43d91b90d5cfa79b0f5c31a4a81`; tree `8b7aa65fecff17564c6df26552f4aed1931717fc`
- Unified draft: [PR185](https://github.com/cmlagatuz/dawney-clinic/pull/185), based on **frozen PR176 branch**, not default `master`.
- Source compare: ASTRA +62 commits/0 behind and **10 paths**; CLOUD +51 commits/0 behind and **10 disjoint paths**. Combined initial import has **exactly 20 paths**, no altered source outside these paths, no missing deletions or unreviewed substitutions.

### Complete reviewed source ledger

Each row records the **unchanged Git blob SHA and file mode** read from its approved source commit's untruncated Git tree. The integrated tree checks the same byte-identical SHA/mode, with no reserialization or patch replay. All are unchanged within the unified candidate.

| Approved lineage | Exact repository path | Git mode | Exact blob SHA |
|---|---|---|---|
| ASTRA PR183 | `.github/workflows/astra006-fault-offline.yml` | `100644` | `dcf0e5c5e105dedc54994c20c78a64ed0cc37050` |
| ASTRA PR183 | `.github/workflows/astra007-real-stack-offline.yml` | `100644` | `3b11df96131decc58b12f31768f0d410175be479` |
| ASTRA PR183 | `docs/ASTRA006_FAULT_CONTROL_CONTRACT.md` | `100644` | `4f868c52bb6dabb0c66cabe27054970fb3d5f26c` |
| ASTRA PR183 | `docs/ASTRA007_REAL_STACK_FAULT_HANDOFF.md` | `100644` | `379cb53fe9c67aa81e3652baad3b5eb414072ea2` |
| ASTRA PR183 | `scripts/ci/connected_fault/fault_server.py` | `100644` | `71cfc2c56b6579e3aa534d6c254a96e71d29d044` |
| ASTRA PR183 | `scripts/ci/connected_fault/node_controller.mjs` | `100644` | `6fb09822a53c02cfe190cee6e48c390b599f62bd` |
| ASTRA PR183 | `scripts/ci/connected_fault/node_controller.test.mjs` | `100644` | `70028d840aceca6cad2c9a14d9218628726aca0d` |
| ASTRA PR183 | `scripts/ci/connected_fault/real_stack_adapter.py` | `100644` | `d0232b8c49ef9f97656f8721242b276db973f696` |
| ASTRA PR183 | `scripts/ci/connected_fault/test_fault_server.py` | `100644` | `a41a5172957a77d4428d9c2c1d36e0e5e5ef10eb` |
| ASTRA PR183 | `scripts/ci/connected_fault/test_real_stack_adapter.py` | `100644` | `0feef59c2c43841814180609a76c1fb2de6ca06c` |
| CLOUD PR184 | `web/tests/connected/README.md` | `100644` | `a151f7116722e14b9b52c2b7db6469d595502c57` |
| CLOUD PR184 | `web/tests/connected/case-diagnostics.mjs` | `100644` | `36201c3301028ebc5f0606800bb2f490d22236d7` |
| CLOUD PR184 | `web/tests/connected/fault-acceptance.mjs` | `100644` | `c566c85bb062c7caa1dde39d261453c095ab4cd3` |
| CLOUD PR184 | `web/tests/connected/fault-acceptance.test.mjs` | `100644` | `856ff840befbcfc0bf77d5453a2f27418a520e15` |
| CLOUD PR184 | `web/tests/connected/fault-chromium.mjs` | `100644` | `2cc550af4615938167531e67d3c9853ec5cb9024` |
| CLOUD PR184 | `web/tests/connected/fault-controller.mjs` | `100644` | `294a45f0c890d0b3f89ac76ea2bcfe1d99fa352e` |
| CLOUD PR184 | `web/tests/connected/fault-controller.test.mjs` | `100644` | `46371e61fc6dc98f88e9107004bae145b6ecc2b8` |
| CLOUD PR184 | `web/tests/connected/receipt-id.mjs` | `100644` | `060c9b4f67bf132f8489b2c698a4823ffd756f13` |
| CLOUD PR184 | `web/tests/connected/receipt-id.test.mjs` | `100644` | `ba14a5f9451bb8a6b25270bd5e53559d207b5c64` |
| CLOUD PR184 | `web/tests/connected/run.mjs` | `100644` | `81f61ee82e2ec0c0972bdd1a7813bb49446fa00b` |

**Import verification:** 20/20 blob-and-mode comparisons equal, 0 mismatches; all paths `100644`. Git tree constructed by referencing existing approved Git blobs, not content conversion. Independent verifier repeats the 20 checks on the exact PR head. Supabase migrations: all **23** files retain baseline SHA and file mode, no additional migration, no schema writes. `web/src`, `web/index.html`, `web/package.json` and `web/package-lock.json` are unchanged from PR176; feature flags and all source/application interfaces unchanged. Original mandatory historical test gates, final identity/verifier and `scripts/release` unchanged.

### Separate integration-only files (NOT approved source replacements)

- `.github/workflows/astra009-unified-offline.yml`: additive offline-only draft PR workflow; pins all 20 blob identities and unchanged 23 migrations/application, runs native current-source 29-case CLOUD focused suite, ASTRA Python/Node, historical guards, frozen and current frontend qualification. It does **not** run `web/tests/connected/run.mjs`. Its second independent CI job runs offline recovery tests plus an actual **disposable** PostgreSQL 17 encrypted dump/restore rehearsal and verifies the **original RC2 preflight source remains byte-identical to frozen PR176**, with frozen 23 migration and application source identity checks.
- `docs/ASTRA009_UNIFIED_IMPORT_LEDGER.md`: this record of source identity, test classification and operator prerequisites.

These two paths are separately authored by ASTRA for combined integration only and are excluded from the 20-path approved import ledger. The CI checks there are **exactly 22 changed paths** from PR176 and refuses all extra deltas.

### Clinical browser suite integrity

The imported `web/tests/connected/run.mjs` retains the **26 existing `await run(...)` scenario calls in their exact original order**, followed by `clinical-uncertain` and `controlled-late-response`. All **28** scenario-result IDs remain distinct and included in the result manifest. `process.exitCode=failed?1:2` stays fail-closed. No real connected acceptance, synthetic clinical mutation, mail, Auth or signing key operation is included in the offline workflow. Cloud V8 shim counts are NOT counted as native Node; the unified workflow invokes Node 22's `node --test` directly on all **three current** focused files.

### Qualification contexts and mandatory-gate reconciliation

- Current frontend: mandatory independently pinned **342 named** tests on the combined candidate via `mandatory-test-gate.mjs frontend 342`, followed by syntax, build and dist secret marker checks.
- Historical frontend: separate **314 named** mandatory gate on frozen PR140 `8bb23dd31a516c16bc3e6544a25ef0cf9bb7403b`, in a detached worktree; **not** repinned to the current candidate.
- Historical mandatory TAP guard: **13** regression cases unchanged.
- Python adapter fixtures: expected **62**, Node signed operator/controller: expected **14**, CLOUD native focus: expected **29**, independently reported from actual exact-head Actions logs.
- The prior CLOUD standalone PR184 static failure expecting 314 names on a 342-test current tree is **not bypassed or rewritten**. It remains an applicable historical-static failure under its own invocation context; the combined gate explicitly retains both separately immutable expected counts and cannot call that failure PASS. Any additional named historical Phase3/isolated workflows must be evaluated according to actual path/branch applicability; skipped, filtered or missing workflows are not PASS.
- PostgreSQL 17 / recovery: inspect actual applicable Actions and any skipped/blocked local-stack workflow separately. The new workflow includes a separately supervised **synthetic-only PostgreSQL 17** encrypted backup/restore rehearsal using a disposable GitHub Actions service, without running the clinical connected scenarios or accessing hosted databases. The unchanged RC2 operator preflight expects an older approved web tree. Actual test execution on both the combined tree and a detached PR176 source reproduced `RC2_PREFLIGHT_BLOCKED: UNAPPROVED_FRONTEND_TREE`. The historical preflight is therefore **NOT QUALIFIED / NOT PASS** for this tree; its source hash is verified unchanged, and no test or guard is weakened or falsely reclassified. The new combined recovery job runs only its independently applicable 8-case recovery suite and isolated PostgreSQL17 encrypted restore. This does **not** apply/qualify all 23 migrations on a live GoTrue/PostgREST/Storage stack. All other PG17 and named recovery workflows not executed on this exact head remain NOT RUN, with historical evidence separately labeled.

### Operator handoff and hard STOP

The accepted exact [ASTRA-009 real-stack adapter contract](ASTRA007_REAL_STACK_FAULT_HANDOFF.md) and CLOUD's [connected runner operator README](../web/tests/connected/README.md) define the two independent Ed25519 signatures, one-shot observed original-browser nonce, separate scope-level and held-read readiness, 23-migration isolated PostgreSQL17/GoTrue/PostgREST/Storage, local TLS/DNS alias, denied external egress, genuine Auth/browser fresh profile, independent DB/audit and signed zero-residual cleanup. **None of these connected prerequisites is demonstrated by offline CI.** Do not run `run.mjs`, authorize an operator, write to real DB, access clinical records, enable hosting or deploy. Await independent SOL combined security review and TERRA functional/import review, then separate written PM/owner admission decision.

**Release state: Seventh HOLD / clinical NO-GO.**
