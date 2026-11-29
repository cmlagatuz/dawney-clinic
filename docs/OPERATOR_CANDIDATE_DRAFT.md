# Separate offline operator candidate verifier (draft)
PM [#7251723926](https://github.com/cmlagatuz/dawney-clinic/issues/63#issuecomment-7251723926); prior readiness dossier #7251332831 and terminal #7251850671. **Review only. No operator or migration authorization.** Exact PR148 c603861f298828049d7a2b2150fd4e81fd9bb453 is the only candidate recognized, from a separate pristine detached checkout. The draft itself is NOT the release candidate and must not be merged/imported into PR146/148/150. Staff correction will require a separately approved new candidate-specific verifier pin/manifest after integration. Existing historical verifier/workflow/packet requirements untouched. No wildcard source allowances.

Trust boundary: independently obtain PM-approved candidate SHA and reviewed verifier blob from separate accepted evidence, review verifier source before launching it. Its self hash is a consistency check, not protection from executing malicious code. Checkout and evidence must be on trusted protected storage. No concurrent edits during verification. Git objects must already exist locally; no lazy fetch, no provider access. Use python3 -I -B with the reviewed script path. --checkout points to pristine exact PR148, NOT this draft. Evidence is independently reviewed private packet outside checkout. Exact original verify_packet implementation loaded only after full source and historical blob verification. Synthetic purpose is distinct; no actual owner attestations or production data in CI. Example for authorized offline consistency check only:

```sh
python3 -I -B /path/to/reviewed/rc2_candidate_preflight.py \
  --checkout /path/to/pristine-candidate \
  --expected-source <independently-PM-approved-release-SHA> \
  --expected-verifier-blob <independently-reviewed-verifier-blob> \
  --target synthetic-staging --purpose operator-reviewed \
  --evidence /private/evidence/packet.json
```

Do not execute the example until PM/Owner approve the exact verifier and candidate and actual packet evidence exists. Target-specific history #1–11 or #1–6 retained, 13/14 unchanged attestations and actual artifact SHA256 checks. All source bytes, modes, full path set, exact parent/trees/combined ancestry, all 23 ordered migrations and untracked/ignored inputs checked. Original frozen source verifier positive and negative suite exercised separately in disposable worktree. A consistency PASS is not authorization, physical schema parity or managed recovery. No hosted SQL or recovery.