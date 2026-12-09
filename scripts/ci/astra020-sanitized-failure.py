#!/usr/bin/env python3
"""Fail-closed, bounded offline CLOUD-014 TAP diagnostic extraction.

Raw native TAP is private to the disposable runner. Emit ONLY fixed status
codes, fixed enums, true booleans and bounded non-sensitive integer counters.
The caller must ALWAYS preserve the original browser failure exit status.
"""
import json
import re
import sys
import unittest
from pathlib import Path

PREFIX = "CLOUD-014 bounded auth-return/patient-readiness FAIL "
ROUTES = frozenset(("signin", "book", "other", "unavailable"))
BOOLEAN_KEYS = (
    "form", "guestStep", "patientStep", "eligible", "ownerChecking",
    "patientChecking",
)
COUNTER_KEYS = ("authSubmits", "eligibilityReads", "unexpected", "writes")
KEYS = frozenset(("route", "elapsedMs", *BOOLEAN_KEYS, *COUNTER_KEYS))
MAX_COUNTER = 10000
MAX_ELAPSED_MS = 18000


def _unique_object(pairs):
    obj = {}
    for key, value in pairs:
        if key in obj:
            raise ValueError("duplicate key")
        obj[key] = value
    return obj


def validate(payload):
    """Accept exactly CLOUD-014's narrow, typed observation contract."""
    if len(payload) > 4096:
        raise ValueError("oversized payload")
    data = json.loads(
        payload, object_pairs_hook=_unique_object,
        parse_constant=lambda unused: (_ for _ in ()).throw(ValueError("nonfinite")),
    )
    if type(data) is not dict or frozenset(data) != KEYS:
        raise ValueError("unknown, missing or extra keys")
    if type(data["route"]) is not str or data["route"] not in ROUTES:
        raise ValueError("invalid route")
    for key in BOOLEAN_KEYS:
        if type(data[key]) is not bool:
            raise ValueError("invalid boolean")
    for key in COUNTER_KEYS:
        val = data[key]
        if val is not None and (type(val) is not int or val < 0 or val > MAX_COUNTER):
            raise ValueError("invalid counter")
    elapsed = data["elapsedMs"]
    if type(elapsed) is not int or elapsed < 0 or elapsed > MAX_ELAPSED_MS:
        raise ValueError("invalid elapsed time")
    return {key: data[key] for key in ("route", *BOOLEAN_KEYS, *COUNTER_KEYS, "elapsedMs")}


def sanitize_tap(lines):
    """Never interpolate arbitrary TAP, error messages or JSON into output."""
    observations = 0
    for line in lines:
        stripped = line.strip()
        native = re.fullmatch(r"not ok ([1-3]) - .*", stripped)
        if native is not None:
            yield "ASTRA018_FAILED_BROWSER_CASE=" + native.group(1)
        # Node's test runner may prefix console.error with a TAP comment.
        if stripped.startswith("# "):
            stripped = stripped[2:]
        if not stripped.startswith(PREFIX):
            continue
        observations += 1
        if observations > 1:
            yield "ASTRA018_SANITIZED_READINESS=invalid"
            return
        try:
            data = validate(stripped[len(PREFIX):])
        except (ValueError, TypeError, OverflowError, RecursionError):
            yield "ASTRA018_SANITIZED_READINESS=invalid"
            return
        yield "ASTRA018_SANITIZED_READINESS=" + json.dumps(
            data, separators=(",", ":"), ensure_ascii=True,
        )
    if observations == 0:
        yield "ASTRA018_SANITIZED_READINESS=absent"


def _sample(route="signin", **overrides):
    data = {
        "route": route, "form": False, "guestStep": False,
        "patientStep": False, "eligible": False,
        "ownerChecking": False, "patientChecking": False,
        "authSubmits": 1, "eligibilityReads": 0,
        "unexpected": 0, "writes": 0, "elapsedMs": 9000,
    }
    data.update(overrides)
    return data


def _tap(data, prefix=PREFIX):
    return ["# " + prefix + json.dumps(data, separators=(",", ":")) + "\n"]


class ParserRegression(unittest.TestCase):
    def test_01_denied_auth_signin(self):
        result = list(sanitize_tap(_tap(_sample())))
        self.assertEqual(len(result), 1)
        self.assertEqual(json.loads(result[0].split("=", 1)[1])["route"], "signin")

    def test_02_missing_patient(self):
        result = list(sanitize_tap(_tap(_sample(
            "book", form=True, guestStep=False, patientStep=False,
            eligible=False, eligibilityReads=2,
        ))))
        self.assertEqual(json.loads(result[0].split("=", 1)[1])["eligible"], False)

    def test_03_cdp_fallback(self):
        data = _sample("unavailable", authSubmits=None, eligibilityReads=None,
                       unexpected=None, writes=None, elapsedMs=0)
        self.assertEqual(json.loads(list(sanitize_tap(_tap(data)))[0].split("=", 1)[1]), data)

    def test_04_no_snapshot(self):
        self.assertEqual(list(sanitize_tap(["# error no approved marker"])),
                         ["ASTRA018_SANITIZED_READINESS=absent"])

    def test_05_legacy_prefix_not_trusted(self):
        self.assertEqual(list(sanitize_tap(_tap(
            _sample(), prefix="CLOUD-013 bounded patient readiness FAIL ",
        ))), ["ASTRA018_SANITIZED_READINESS=absent"])

    def test_06_bad_json(self):
        self.assertEqual(list(sanitize_tap(["# " + PREFIX + '{"route":' + "\n"])),
                         ["ASTRA018_SANITIZED_READINESS=invalid"])

    def test_07_unexpected_key_or_injected_secret(self):
        data = _sample()
        data["jwt"] = "SYNTHETIC_PRIVATE_MARKER_JWT"
        text = "\n".join(sanitize_tap(_tap(data)))
        self.assertEqual(text, "ASTRA018_SANITIZED_READINESS=invalid")
        self.assertNotIn("SYNTHETIC_PRIVATE_MARKER", text)

    def test_08_route_injection(self):
        data = _sample("book\nSYNTHETIC_PRIVATE_MARKER")
        self.assertEqual(list(sanitize_tap(_tap(data))),
                         ["ASTRA018_SANITIZED_READINESS=invalid"])

    def test_09_numeric_booleans_rejected(self):
        data = _sample(form=1)
        self.assertEqual(list(sanitize_tap(_tap(data))),
                         ["ASTRA018_SANITIZED_READINESS=invalid"])

    def test_10_string_boolean_rejected(self):
        self.assertEqual(list(sanitize_tap(_tap(_sample(patientStep="false")))),
                         ["ASTRA018_SANITIZED_READINESS=invalid"])

    def test_11_negative_counter_rejected(self):
        self.assertEqual(list(sanitize_tap(_tap(_sample(writes=-1)))),
                         ["ASTRA018_SANITIZED_READINESS=invalid"])

    def test_12_oversized_counter_rejected(self):
        self.assertEqual(list(sanitize_tap(_tap(_sample(authSubmits=MAX_COUNTER + 1)))),
                         ["ASTRA018_SANITIZED_READINESS=invalid"])

    def test_13_boolean_as_integer_counter_rejected(self):
        self.assertEqual(list(sanitize_tap(_tap(_sample(authSubmits=True)))),
                         ["ASTRA018_SANITIZED_READINESS=invalid"])

    def test_14_negative_elapsed_rejected(self):
        self.assertEqual(list(sanitize_tap(_tap(_sample(elapsedMs=-1)))),
                         ["ASTRA018_SANITIZED_READINESS=invalid"])

    def test_15_elapsed_over_bound_rejected(self):
        self.assertEqual(list(sanitize_tap(_tap(_sample(elapsedMs=18001)))),
                         ["ASTRA018_SANITIZED_READINESS=invalid"])

    def test_16_float_elapsed_rejected(self):
        self.assertEqual(list(sanitize_tap(_tap(_sample(elapsedMs=1.5)))),
                         ["ASTRA018_SANITIZED_READINESS=invalid"])

    def test_17_duplicate_keys_rejected(self):
        payload = json.dumps(_sample())[:-1] + ',"route":"book"}'
        self.assertEqual(list(sanitize_tap(["# " + PREFIX + payload])),
                         ["ASTRA018_SANITIZED_READINESS=invalid"])

    def test_18_missing_key_rejected(self):
        data = _sample()
        del data["guestStep"]
        self.assertEqual(list(sanitize_tap(_tap(data))),
                         ["ASTRA018_SANITIZED_READINESS=invalid"])

    def test_19_oversized_json_rejected(self):
        data = _sample()
        data["route"] = "A" * 5000
        self.assertEqual(list(sanitize_tap(_tap(data))),
                         ["ASTRA018_SANITIZED_READINESS=invalid"])

    def test_20_native_failure_index_only(self):
        lines = ["not ok 2 - SYNTHETIC_PRIVATE_MARKER_SENSITIVE_CASE\n",
                 "# arbitrary sensitive error SYNTHETIC_PRIVATE_MARKER\n"]
        text = "\n".join(sanitize_tap(lines))
        self.assertEqual(text.splitlines(), [
            "ASTRA018_FAILED_BROWSER_CASE=2",
            "ASTRA018_SANITIZED_READINESS=absent",
        ])
        self.assertNotIn("SYNTHETIC_PRIVATE_MARKER", text)

    def test_21_nonfinite_number_rejected(self):
        payload = json.dumps(_sample()).replace('"elapsedMs": 9000', '"elapsedMs": NaN')
        self.assertEqual(list(sanitize_tap(["# " + PREFIX + payload])),
                         ["ASTRA018_SANITIZED_READINESS=invalid"])

    def test_22_null_and_zero_boundaries_accepted(self):
        data = _sample("other", authSubmits=None, eligibilityReads=MAX_COUNTER,
                       unexpected=0, writes=None, elapsedMs=MAX_ELAPSED_MS)
        self.assertEqual(json.loads(list(sanitize_tap(_tap(data)))[0].split("=", 1)[1]), data)

    def test_23_multiple_snapshots_fail_closed(self):
        results = list(sanitize_tap(_tap(_sample()) + _tap(_sample("book"))))
        self.assertEqual(results[-1], "ASTRA018_SANITIZED_READINESS=invalid")

    def test_24_raw_credential_line_not_printed(self):
        text = "\n".join(sanitize_tap([
            "# raw bearer SYNTHETIC_PRIVATE_MARKER\n", *_tap(_sample()),
        ]))
        self.assertNotIn("SYNTHETIC_PRIVATE_MARKER", text)
        self.assertEqual(len(text.splitlines()), 1)


def main():
    if len(sys.argv) == 2 and sys.argv[1] == "--selftest":
        unittest.main(argv=[sys.argv[0], "-v"])
        return
    if len(sys.argv) != 2:
        print("ASTRA018_SANITIZED_READINESS=unavailable")
        raise SystemExit(2)
    try:
        with Path(sys.argv[1]).open("r", encoding="utf-8", errors="replace") as source:
            for line in sanitize_tap(source):
                print(line)
    except (OSError, UnicodeError):
        print("ASTRA018_SANITIZED_READINESS=unavailable")
        raise SystemExit(2)


if __name__ == "__main__":
    main()
