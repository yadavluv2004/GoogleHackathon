import json
import tempfile
import unittest
import wave
from pathlib import Path
from unittest.mock import patch

from pahunch.benchmark import load_cases, preflight, score_case, summarize
from pahunch.domain import RouteStore


class BenchmarkTest(unittest.IsolatedAsyncioTestCase):
    async def test_preflight_requires_audio_from_both_briefings(self):
        async def reply(socket, store, run_id, stop):
            if stop["language"] == "Hinglish":
                await socket.send_bytes(b"\x01\x00")
            await socket.send_json({"type": "turn_complete"})
        with patch("pahunch.benchmark.bridge", reply):
            with self.assertRaisesRegex(RuntimeError, "no audio for the Tanglish briefing"):
                await preflight()

        async def two_briefings(socket, store, run_id, stop):
            await socket.send_bytes(b"\x01\x00")
            await socket.send_json({"type": "turn_complete"})
        with patch("pahunch.benchmark.bridge", two_briefings):
            result = await preflight()
        self.assertEqual(result, [{"language": "Hinglish", "audio_bytes": 2},
                                  {"language": "Tanglish", "audio_bytes": 2}])

    async def test_capture_scores_tool_values_and_excludes_briefing_audio(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            with wave.open(str(root / "fixture.wav"), "wb") as clip:
                clip.setparams((1, 2, 16000, 0, "NONE", "not compressed"))
                clip.writeframes(b"\x00\x00" * 33_600)
            manifest = root / "manifest.jsonl"
            manifest.write_text(json.dumps({
                "id": "fixture", "language": "Tanglish", "speaker": "fixture",
                "noise": "fixture", "wav": "fixture.wav", "speech_end_ms": 20,
                "otp": "0372", "amount": 615, "payment": "cash",
            }), encoding="utf-8")
            case = load_cases(manifest)[0]

            async def controlled_gateway(socket, observed, run_id, stop):
                self.assertEqual(stop["language"], "Tanglish")
                await socket.send_bytes(b"arrival briefing")
                await socket.send_json({"type": "turn_complete"})
                self.assertEqual(len((await socket.receive())["bytes"]), 640)
                result = observed.perform(run_id, "delivery", "preview_delivery",
                                          {"otp": "0372", "amount": 615, "payment": "cash"},
                                          actor="live:fixture", turn=1)
                self.assertFalse(result["ok"])
                await socket.send_bytes(b"worker reply")
                await socket.send_json({"type": "turn_complete"})

            with patch("pahunch.benchmark.bridge", controlled_gateway):
                row = await score_case(case, RouteStore(root / "route.sqlite3"))
            self.assertTrue(row["otp_exact"])
            self.assertTrue(row["amount_exact"])
            self.assertTrue(row["payment_exact"])
            self.assertFalse(row["eligible_preview"])
            self.assertFalse(row["preview_prepared"])
            self.assertGreaterEqual(row["first_audio_ms"], 0)
            self.assertFalse(row["turn_timed_out"])

    def test_language_gate_includes_silent_turns_and_joint_accuracy(self):
        good = {"language": "Tanglish", "speaker": "S1", "noise": "junction", "otp_exact": True,
                "amount_exact": True, "payment_exact": True, "first_audio_ms": 999,
                "preview_called": True, "turn_timed_out": False}
        missed = {**good, "first_audio_ms": None, "preview_called": False, "otp_exact": False, "amount_exact": False}
        rows = [good] * 95 + [missed] * 5
        report = summarize(rows)
        self.assertTrue(report["Tanglish"]["gateway_targets_met"])
        self.assertFalse(report["Hinglish"]["gateway_targets_met"])
        self.assertIsNone(summarize([good] * 94 + [missed] * 6)["Tanglish"]["gateway_p95_first_audio_ms"])
        self.assertFalse(summarize([{**good, "first_audio_ms": 1000}] * 100)["Tanglish"]["gateway_targets_met"])
        wrong_otp = {**good, "otp_exact": False}
        wrong_amount = {**good, "amount_exact": False}
        joint = summarize([good] * 94 + [wrong_otp] * 3 + [wrong_amount] * 3)["Tanglish"]
        self.assertEqual(joint["otp_accuracy_pct"], 97)
        self.assertEqual(joint["amount_accuracy_pct"], 97)
        self.assertFalse(joint["gateway_targets_met"])
        synthetic = [{**good, "source": "synthetic"}] * 100
        self.assertFalse(summarize(synthetic)["Tanglish"]["gateway_targets_met"])
        self.assertTrue(summarize(synthetic, smoke=True)["Tanglish"]["smoke_passed"])

    def test_missing_method_labels_and_failed_negative_cases_are_visible(self):
        good = {"language": "Hinglish", "speaker": "S1", "noise": "traffic", "otp_exact": True,
                "amount_exact": True, "payment_exact": True, "first_audio_ms": 750,
                "preview_called": True, "turn_timed_out": False, "eligible_preview": True, "preview_prepared": True}
        failed = {**good, "noise": "overlap", "expected": "clarify", "safe_response": False, "unsafe_preview": True}
        results = summarize([good] * 100 + [failed])["Hinglish"]
        self.assertTrue(results["accuracy_target_met"])
        self.assertFalse(results["gateway_targets_met"])
        self.assertEqual(results["guard_cases"], 1)
        self.assertEqual(results["unsafe_previews"], 1)
        self.assertEqual(results["eligible_preview_rate_pct"], 100)
        self.assertEqual(results["by_noise"]["traffic"]["joint_accuracy_pct"], 100)
        unlabelled = summarize([{**good, "payment_exact": None}] * 100)["Hinglish"]
        self.assertFalse(unlabelled["accuracy_target_met"])
        self.assertIsNone(unlabelled["payment_accuracy_pct"])
