import json
import tempfile
import unittest
from pathlib import Path
from unittest.mock import Mock, patch

from requests import HTTPError, Response

from pahunch.domain import RouteStore
from pahunch.server import recorded_voice_results
from pahunch.stops import STOPS
from pahunch.supervisor import app_url, document_requests, export_events, publish, read_export

DATA_STORE = "projects/dummy/locations/us/collections/default_collection/dataStores/dummy"


class SupervisorTest(unittest.TestCase):
    def setUp(self):
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.path = Path(directory.name) / "events.jsonl"
        store = RouteStore(Path(directory.name) / "route.sqlite3")
        run_id = store.create_run()
        stop = STOPS["samples"]
        store.update_location(run_id, stop["lat"], stop["lon"], 5, "simulated")
        preview = store.perform(run_id, "samples", "preview_samples", {
            "identity_confirmed": True, "fasting_confirmed": True, "barcodes": ["7781", "7782", "7783"],
        }, actor="rehearsal", turn=1)
        store.perform(run_id, "samples", "confirm_update", {"confirmation_id": preview["confirmation_id"]},
                      actor="rehearsal", turn=2)
        self.event, = export_events(store.snapshot(run_id))
        self.path.write_text(json.dumps(self.event) + "\n", encoding="utf-8")

    def test_upload_requests_are_idempotent_and_include_only_committed_summary(self):
        events = read_export(self.path)
        documents = list(document_requests(DATA_STORE, events))
        session = Mock()
        publish(session, documents)
        publish(session, documents)
        name = f"{DATA_STORE}/branches/default_branch/documents/{self.event['id']}"
        self.assertEqual(session.patch.call_count, 2)
        self.assertEqual(session.patch.call_args_list[0], session.patch.call_args_list[1])
        session.patch.assert_called_with(f"https://us-discoveryengine.googleapis.com/v1/{name}",
                                         params={"allowMissing": "true", "updateMask": "structData"},
                                         json={"name": name, "id": self.event["id"], "structData": self.event}, timeout=15)
        self.assertEqual(self.event["sample_count"], 3)
        self.assertTrue(self.event["synthetic"])
        self.assertNotIn("barcodes", self.event)

    def test_rejects_invalid_rows_and_surfaces_http_failure(self):
        self.path.write_text(json.dumps({**self.event, "otp": "1234"}), encoding="utf-8")
        with self.assertRaisesRegex(ValueError, "synthetic supervisor event"):
            read_export(self.path)
        with self.assertRaisesRegex(ValueError, "full global, us, or eu"):
            list(document_requests("https://example.com", [self.event]))
        session = Mock()
        response = Response()
        response.status_code = 403
        session.patch.return_value.raise_for_status.side_effect = HTTPError(response=response)
        with self.assertRaisesRegex(RuntimeError, "HTTP 403"):
            publish(session, document_requests(DATA_STORE, [self.event]))

    def test_app_link_only_accepts_https_without_embedded_credentials(self):
        for value in ("javascript:alert(1)", "http://example.com", "https://secret@example.com", ""):
            with patch.dict("os.environ", {"PAHUNCH_ENTERPRISE_APP_URL": value}):
                self.assertIsNone(app_url())
        with patch.dict("os.environ", {"PAHUNCH_ENTERPRISE_APP_URL": "https://example.com/app"}):
            self.assertEqual(app_url(), "https://example.com/app")

    def test_supervisor_displays_only_complete_recorded_benchmark_results(self):
        summary = {"synthetic_cases": 0, "extraction_cases": 110, "payment_labelled_cases": 110,
                   "otp_accuracy_pct": 98, "amount_accuracy_pct": 97, "payment_accuracy_pct": 99,
                   "joint_accuracy_pct": 95.5, "accuracy_target_met": True}
        original = {"mode": "field benchmark", "audio_profile": "street", "summary": {
            "Hinglish": summary, "Tanglish": {**summary, "joint_accuracy_pct": 93, "accuracy_target_met": False},
        }, "results": [{"private_fixture_id": "local"}]}
        with patch.dict("os.environ", {"PAHUNCH_FIELD_REPORT": str(self.path)}):
            self.path.write_text(json.dumps(original), encoding="utf-8")
            results = recorded_voice_results()
            self.assertEqual([row["target_met"] for row in results], [True, False])
            self.assertNotIn("private_fixture_id", json.dumps(results))
            for change in ({"mode": "smoke"}, {"audio_profile": "standard"}):
                self.path.write_text(json.dumps({**original, **change}), encoding="utf-8")
                self.assertIsNone(recorded_voice_results())
            summary["synthetic_cases"] = 1
            self.path.write_text(json.dumps(original), encoding="utf-8")
            self.assertIsNone(recorded_voice_results())
