# ASTRA-012 B2 — One authoritative combined immutable release candidate (OFFLINE only)

**Authority:** [PM #7456899436](https://github.com/cmlagatuz/dawney-clinic/issues/63#issuecomment-7456899436), independently accepted [SOL-013 B1 source security PASS #7456569474](https://github.com/cmlagatuz/dawney-clinic/pull/190#issuecomment-7456569474). **Frozen ASTRA B1 PR190:** `c0282096ef1fd687a7344b562eba4ab7375cfbf3` / tree `407769afe048f5621d47bb72142e7d15e22ab016`. **Frozen CLOUD PR187:** `b12d20ad9bdf22b974ee66a3d73ebc8bb3ae4c4c` / tree `53d64450f6681c4016fe34c5e78929e2c717f2b2`. No parent edits. B2 is a direct single draft child of PR190; the authoritative SHA/tree/web tree and exact CI run/job evidence are recorded in the new draft PR and Issue #63 **only after actually verified**.

## Exact CLOUD-only imported original paths

The complete source-of-truth import hash ledger is `docs/ASTRA012_B2_IMPORT_BLOBS.tsv` (columns `path,mode,blob,approved_commit`); only these **four** paths are imported. Their blobs/modes are verified against the **actual** frozen PR187 tree by the B2 GitHub Action and pinned again by `scripts/ci/b2_candidate_qualification.mjs` and the admission verifier. CLOUD's original cleanup implementation, including success and failure paths, is **not independently rewritten**.

| Original path | Mode | Exact Git blob |
| --- | --- | --- |
| `web/tests/connected/README.md` | `100644` | `fb7c6fbfe099e7e212ffa26c81c45bb483d9e291` |
| `web/tests/connected/held-cleanup.mjs` | `100644` | `b034ce26e987363ff4613eb07d3f06422229bdc8` |
| `web/tests/connected/held-cleanup.test.mjs` | `100644` | `9472c9f72520c0d8a735225b7c05a8ebec4b739e` |
| `web/tests/connected/run.mjs` | `100644` | `6c0ab57484c654eb738b26559727f1d8cc02bf7d` |

### Complete intended changes relative to frozen PR190

Exactly **16 paths** are permitted:

- **4 original CLOUD imports:** the four paths above; no other `web/**` changes.
- **5 newly authored B2 files:** `.github/workflows/astra012-b2-combined-offline.yml`, `docs/ASTRA012_B2_COMBINED_HANDOFF.md`, `docs/ASTRA012_B2_IMPORT_BLOBS.tsv`, `scripts/ci/b2_candidate_qualification.mjs`, `scripts/ci/b2_candidate_qualification.test.mjs`.
- **6 scoped security/admission updates:** `scripts/ci/connected_admission.mjs`, `scripts/ci/connected_admission.test.mjs`, `scripts/ci/admission_security.mjs`, `scripts/ci/admission_security.test.mjs`, `scripts/ci/qualification_collector.py`, `scripts/ci/qualification_collector_test.py`.
- **1 compact shared handoff update:** `docs/AI_HANDOFF.md`.

The full changed path/mode/blob inventory is produced from `git diff --name-status` plus `git ls-tree -r HEAD` on exact B2 HEAD in CI and recorded in final GitHub Issue #63 handoff. The **B2 ledger deliberately does not embed its own Git blob hash**, which would create a self-referential immutable digest. Compare source and final candidate SHA/tree to independently retrieved GitHub Git objects, not an author-authored claim.

## Source admission and independent security boundary

The original `web/tests/connected/runtime-guard.mjs` byte content remains unchanged, with its old refusal unless explicitly activated. `scripts/ci/connected_admission.mjs` now includes **only** the additional 4 CLOUD paths, the B2 CI/ledger/source files and shared handoff in its exact changed-path allowlist relative to frozen PR186. It pins each CLOUD path's Git mode and blob and preserves the secure default historical refusal, original packet, historical tests, physical/runtime preflight, isolated trust path, signer separation, privileged host-admin reservation and source/candidate binding. The old runner-owned lease remains **always rejected**. No external host or signing is started.

`scripts/ci/admission_security.mjs` expands the required independently corroborated qualification contexts: **17 exact contexts**, including **CLOUD native37** replacing provisional native29 and **Python adapter62** separately added. `qualification_collector.py` accepts only 17 contexts and preserves separate Ed25519 collector signing and root-installed custody; no independent GitHub collector operation is claimed. The original historical `scripts/ci/candidate_qualification.mjs` and its frozen 20-path/29-case guard remain **byte-identical**; **do not execute its original candidate-source mode as an approval of B2**. Its 31 security-negative tests are still executed; B2 has a separate exact-source gate.

### Required authenticated GitHub qualification mapping (offline trust model)

The entries below are a *mandatory evidence policy*, **not** assertions that all runs passed. The independent collector must pin the exact B2 SHA/tree (except the two named historical sources), workflow ID/path/name, run ID and attempt, job ID/name, named passing step and **actual raw log counters**; pass/fail/skip mismatch, substitution, missing run, stale evidence or unsigned data BLOCKS. The candidate cannot enroll or generate the collector's private key.

| Context | Exact target | Required source |
| --- | --- | --- |
| `current342` | React 342 PASS | Combined B2 commit and frontend job |
| `release9` | 9 PASS | Combined B2 and release job |
| `frozen314` | 314 PASS | Frozen PR140 `8bb23dd31a516c16bc3e6544a25ef0cf9bb7403b` |
| `admission40` | 40 PASS | Combined B2 |
| `qualification31` | 31 PASS | Combined B2, original ASTRA-010 negative tests |
| `controller14` | 14 PASS | Combined B2 |
| `python62` | 62 PASS | Combined B2 |
| `cloud37` | 37 PASS | Combined B2, including original eight CLOUD cleanup tests |
| `gate13` | 13 PASS | Combined B2, unmodified release regression |
| `historical39` | 39 PASS | Frozen 26-scenario diagnostic `b0b3c8a974694d7ca851fb5a71cfc6cc296f4df7` |
| `current28` | 28 PASS | Combined B2, diagnostic-only |
| `mixed39` | **38 PASS / 1 FAIL** | Combined B2, explicitly expected historical mismatch `28 !== 26`; NOT a green original suite |
| `pg17recovery8` | 8 PASS | Combined B2 disposable PG17 recovery job |
| `recovery8` | 8 PASS | Combined B2 independent recovery guard job |
| `b1-node10` | 10 PASS | Combined B2 security negatives |
| `b1-reservation10` | 10 PASS | Combined B2 Python reservation simulations |
| `b1-collector6` | 6 PASS | Combined B2 Python collector simulations |

**Important:** The original historical `.github/workflows/phase3-release.yml` still calls `mandatory-test-gate.mjs all 314 9` against the current 342-name frontend. This is an actual known **failure/NOT REQUALIFIED** in the combined candidate; it remains byte-identical. Current B2's distinct `342/9` gate and separately frozen `314` gate do not turn that historical failure into a PASS. Some named branch-pinned prior workflows may SKIP; report as such. Report actual exact-head CI jobs and status rather than a blanket all-green claim.

## Native execution, recovery and safety

The dedicated `.github/workflows/astra012-b2-combined-offline.yml` contains two conditional **read-only/source/synthetic** jobs: full current/frozen frontend and Node/Python offline security qualification, and separate disposable local **PostgreSQL 17** encrypted backup/restore/tamper-rejection with original eight recovery checks. No connected GoTrue/PostgREST/Storage/Mailpit or clinical journeys. GitHub's standard 314-on-current workflow stays unchanged and can fail. Any suite unexecuted or failed is an explicit blocker, not silently waived. The historical Dog/Chow Chow patient and appointment are not touched by B2 (23 identical migration Git blobs, app and legacy records unchanged); **live preservation** still requires authorized provider-side independent restore/verification.

### SOL-014 exact-review boundary

Independent SOL should review **only** the difference `PR190 exact c0282096… -> B2 final exact HEAD`: four CLOUD import hashes/modes; source allowlist extension; B2 qualification policy `29->37`, `python62` inclusion and 17 context authenticity; unchanged historic guards, clinical app and migrations; replay/trust-root/collector fail-closed contracts after integration; possible source admission regression introduced by changes. Do **not** re-audit all B1 work or claim host operator security as physically tested.

### TERRA-012 exact-review boundary

Independent TERRA should review the **same exact B2 commit/web tree and actual native CI logs**: original 29 plus eight cleanup tests, held-request identity, failure-path signed cleanup precedence, original FAIL versus cleanup BLOCKED distinctions, no UI/clinical behavior changes; ensure actual Chromium and functional CI are accurately classified. **No connected browser scenario**, clinical acceptance or signed cleanup receipt can be inferred from the eight offline unit tests. The external privileged host and four independent signing roles remain unavailable until owner approval.

**Status until verified:** Seventh HOLD, clinical NO-GO. No merge, hosted writes, actual operator signing, connected launch, provisioning, deployment, automation restart or spending.


**Historical evidence execution/source disambiguation (B2 source correction).** The frozen314 and historical39 suites are executed in separately pinned detached worktrees on a GitHub Actions job whose `head_sha` is the **current B2 candidate SHA**, not the historical worktree SHA. The signed qualification policy now authenticates `run.head_sha` and `job.head_sha` to the current B2 executable commit for every context, while independently fetching `j.commit.sha/tree` for each historical `sourceSha/sourceTree`; it also requires the exact native job log marker `ASTRA012_IMMUTABLE_WORKTREE <context> <frozenSha> <frozenTree>` emitted only after actual `git rev-parse` detached-worktree verification. A historical marker without exact GitHub API commit/tree, run/job identity, job success and native TAP still BLOCKS. This is source/log evidence, not an independent physical host or signer. No past GitHub run is falsely represented as a newly run frozen candidate.

**Final 17-context job/step disambiguation.** A single green workflow/job is NOT 17 independent context records. The B2 candidate-source job has distinct named steps for current frontend342, release9 and standalone recovery8, while `disposable-pg17-encrypted-recovery` separately runs the encrypted restore and its own named PG17 recovery8 step. Historical314 and historical39 have individually named detached-worktree steps and SHA/tree markers. These independently named, exact-HEAD GitHub steps are required by `validateQualificationPolicy`'s duplicate-job-context refusal. A `current342` step cannot be reused as the `release9` step; a `recovery8` job record cannot be falsely reused as `pg17recovery8`. Real independent GitHub snapshot collection, review, Ed25519 signing, and administrator-installed trust remain unperformed and BLOCK connected admission even when offline CI is green.
