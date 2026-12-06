import importlib.util
import json
import os
from pathlib import Path
import subprocess
import tempfile
import threading
import unittest
from concurrent.futures import ThreadPoolExecutor

module_path = Path(__file__).with_name("privileged_reservation_service.py")
spec = importlib.util.spec_from_file_location("astra012_privileged", module_path)
m = importlib.util.module_from_spec(spec)
spec.loader.exec_module(m)
APP = "22222222-2222-4222-8222-222222222222"


def values():
    request = dict(approvalId=APP, runId="synthetic-run-011",
                   candidateSha="a" * 40, qualificationDigest="b" * 64,
                   sourceDigest="c" * 64, operatorDigest="d" * 64,
                   environmentId="isolated-run-011")
    return request, dict(request, kind="ASTRA012-INDEPENDENT-OPERATOR-GRANT-v1",
                         expiresAt=1760000000000)


class ReservationTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory(prefix="astra012-offline-sim-")
        self.db = os.path.join(self.tmp.name, "reservations.sqlite")
        self.request, self.grant = values()
        self.grant["expiresAt"] = 100000
        self.store = m.ReservationStore(self.db, privileged=False)

    def tearDown(self):
        self.store.close()
        self.tmp.cleanup()

    def test_positive_and_duplicate(self):
        result = self.store.reserve(self.request, self.grant, now=1000)
        self.assertEqual(result["status"], "CONSUMED")
        with self.assertRaisesRegex(m.Blocked, "ALREADY_CONSUMED"):
            self.store.reserve(self.request, self.grant, now=1001)
        self.assertTrue(os.path.isfile(os.path.join(self.tmp.name, "spent-" + APP)))

    def test_lost_response_stays_consumed_across_restart(self):
        with self.assertRaisesRegex(OSError, "lost acknowledgement"):
            self.store.reserve(self.request, self.grant, now=1000, inject="after-commit")
        self.store.close()
        self.store = m.ReservationStore(self.db, privileged=False)
        with self.assertRaisesRegex(m.Blocked, "ALREADY_CONSUMED"):
            self.store.reserve(self.request, self.grant, now=1001)

    def test_unknown_before_commit_is_terminal_and_survives_restart(self):
        with self.assertRaisesRegex(OSError, "injected uncertain"):
            self.store.reserve(self.request, self.grant, now=1000, inject="before-commit")
        self.store.close()
        self.store = m.ReservationStore(self.db, privileged=False)
        with self.assertRaisesRegex(m.Blocked, "ALREADY_CONSUMED"):
            self.store.reserve(self.request, self.grant, now=1001)

    def test_missing_database_still_cannot_reset_durable_tombstone(self):
        self.store.reserve(self.request, self.grant, now=1000)
        self.store.close()
        os.unlink(self.db)  # offline simulation of a corrupted/lost DB only
        self.store = m.ReservationStore(self.db, privileged=False)
        with self.assertRaisesRegex(m.Blocked, "ALREADY_CONSUMED"):
            self.store.reserve(self.request, self.grant, now=1001)

    def test_competing_processes_atomic_only_one_wins(self):
        self.store.close()
        def worker(_):
            local = m.ReservationStore(self.db, privileged=False)
            try:
                return local.reserve(self.request, self.grant, now=1000)["status"]
            except (m.Blocked, OSError) as e:
                return "BLOCKED"
            finally:
                local.close()
        with ThreadPoolExecutor(max_workers=10) as pool:
            outcomes = list(pool.map(worker, range(10)))
        self.assertEqual(outcomes.count("CONSUMED"), 1)
        self.assertEqual(outcomes.count("BLOCKED"), 9)
        self.store = m.ReservationStore(self.db, privileged=False)

    def test_unapproved_or_wrong_scope_refused_before_tombstone(self):
        for field in ("candidateSha", "qualificationDigest", "operatorDigest", "runId"):
            tampered = dict(self.request)
            tampered[field] = "f" * (40 if field == "candidateSha" else 64)
            with self.assertRaisesRegex(m.Blocked, "NOT_INDEPENDENTLY_GRANTED"):
                self.store.reserve(tampered, self.grant, now=1000)
        self.assertEqual(self.store.conn.execute("SELECT count(*) FROM consumed").fetchone()[0], 0)

    def test_untrusted_writable_ancestor_and_symlink_rejected(self):
        unsafe = Path(self.tmp.name) / "root"
        unsafe.mkdir()
        (unsafe / "grant").write_text("{}")
        with self.assertRaisesRegex(m.Blocked, "UNTRUSTED_ANCESTOR"):
            m.secure_admin_path(unsafe / "grant", file=True)
        link = Path(self.tmp.name) / "alias"
        link.symlink_to(unsafe, target_is_directory=True)
        with self.assertRaisesRegex(m.Blocked, "UNTRUSTED_ANCESTOR"):
            m.secure_admin_path(link / "grant", file=True)

    def test_client_cannot_request_reset_or_regrant(self):
        grant = dict(self.grant)
        grant["reset"] = True
        with self.assertRaisesRegex(m.Blocked, "UNKNOWN_FIELDS"):
            self.store.reserve(self.request, grant, now=1000)
        for key in ("reset", "delete", "allowReplay"):
            request = dict(self.request)
            request[key] = True
            with self.assertRaisesRegex(m.Blocked, "UNKNOWN_FIELDS"):
                self.store.reserve(request, self.grant, now=1000)

    def test_invalid_expiry_or_key_rejected(self):
        for expiry in (-1, 1000, 2000000):
            grant = dict(self.grant, expiresAt=expiry)
            with self.assertRaisesRegex(m.Blocked, "GRANT_SCOPE_OR_EXPIRY"):
                self.store.reserve(self.request, grant, now=1000)

    def test_host_admin_required_for_production_installation(self):
        # Test is a contract check, not an actual provisioned host claim.
        if os.geteuid() != 0:
            with self.assertRaisesRegex(m.Blocked, "HOST_ADMIN_REQUIRED"):
                m.ReservationStore(self.db, privileged=True)
        else:
            with self.assertRaisesRegex(m.Blocked, "UNTRUSTED_ANCESTOR"):
                m.ReservationStore(self.db, privileged=True)


if __name__ == "__main__":
    unittest.main()
