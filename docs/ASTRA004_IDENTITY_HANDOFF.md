# DAWNEY-ASTRA-004 — offline reviewed identity binding preparation

**Scope:** nonproduction, separate draft child of PR174 `de8d227ba5b89433c6ea60c792101b2f5ac2e24c`. This does not authorize release, historical gate relaxation, seventh connected execution, clinical activation, merge, or deployment.

## Immutable authority and evidence
- Frozen PR174 commit: `de8d227ba5b89433c6ea60c792101b2f5ac2e24c`
- Frozen PR174 tree: `686e7cd9e5a7e0a2cc926055a43be1e30abaf792`
- Frozen web tree: `f428a7451d99e57fad53eb772910e7cd9a5e0b49`
- Exact 342-name manifest: `scripts/ci/seventh_isolated/names.json` mode 100644 blob `7464853c565c08218afb8cebc1527271450f762c`
- Source pin ledger: `scripts/ci/final_identity/reviewed_pr174.json` is **proposed** source evidence; independent reviewer must verify it against the frozen Git tree before treating it as trusted policy. Candidate cannot approve its own ledger.
- The source ledger enumerates the original 23 migration identities plus the migration ledger, npm lock, original historical guard and Phase3 workflow blobs. None are rewritten.

## Offline checks and scope limits
1. `python3 -B scripts/ci/final_identity/test_verify.py` — disposable positive fixture and negatives for changed/missing authority, head/tree/web/migration/manifest/pins, duplicate/missing names and absent Phase3 steps.
2. `python3 -B scripts/ci/final_identity/verify.py verify` — requires the exact immutable PR174 parent, bounded linear Git child ancestry, Git tree/manifest/pin identities, unchanged migration modes/blobs and clean source checkout. Prints `OFFLINE_IDENTITY_MATCH_NOT_ADMISSION`, never a release token.
3. The new `.github/workflows/astra-final-identity-offline.yml` runs these in PR-only GitHub Actions and reproduces the original Phase3 Node 22/npm-ci/unit tests/smoke-syntax/build/credential marker checks **at the exact draft child head**. It additionally reconciles actual TAP against the unchanged 342-name manifest.
4. The original `.github/workflows/phase3-web.yml` triggers on `web/**` or its own file. Since this CI-only child does not change either, absence of its named workflow is **expected under the path filter, NOT PASS**. The separate candidate-specific offline equivalent is not a substitute for PM's final mandatory-check determination.
5. PR174 original `.github/workflows/astra-seventh-isolated.yml` is pinned to its own recovery branch/ancestry. Existing success at PR174 is **historical evidence**, not a new run on this child. No seventh connected execution occurs.

## Pending before release consideration
- Actual terminal exact-child CI with links and any fail/skip details.
- Independent review of identity ledger and exact child SHA; SOL security signoff and TERRA functional result; PM exact-head applicability/admission decision.
- Owner's separate approval before any connected/hosted action. **No release or clinical GO.**
