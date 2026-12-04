import asyncio
import io
import json
import tempfile
import time
import unittest
import wave
from contextlib import asynccontextmanager
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch

from fastapi import WebSocketDisconnect
from fastapi.testclient import TestClient
from google.genai import types

from pahunch.domain import RouteStore
from pahunch.live import bridge
from pahunch.server import create_app
from pahunch.stops import STOPS


class PrototypeTest(unittest.TestCase):
    def setUp(self):
        self.directory = tempfile.TemporaryDirectory()
        self.addCleanup(self.directory.cleanup)
        self.store = RouteStore(Path(self.directory.name) / "route.sqlite3")
        self.client = TestClient(create_app(self.store))
        self.client.get("/api/route")

    def say(self, stop_id, text):
        response = self.client.post("/api/rehearse", json={"stop_id": stop_id, "text": text})
        self.assertEqual(response.status_code, 200)
        return response.json()

    def move(self, stop_id):
        return self.client.post(f"/api/simulate/{stop_id}").json()

    def test_three_workflows_persist_their_real_changes(self):
        self.move("delivery")
        self.assertTrue(self.say("delivery", "Customer ko OTP bhejo")["result"]["ok"])
        self.assertFalse(self.say("delivery", "OTP 1111, ₹640 cash mil gaya")["result"]["ok"])
        cash = self.say("delivery", "OTP 4821, ₹640 cash mil gaya")
        self.assertEqual(cash["route"]["metrics"]["actions"], 1)
        self.assertTrue(cash["result"]["needs_confirmation"])
        self.assertTrue(self.say("delivery", "Nahi, cash nahi, UPI se diya")["result"]["ok"])
        self.say("delivery", "Haan, confirm kar do")

        self.move("kirana")
        self.say("kirana", "Do carton biscuit kam aaye, agle hafte 5 peti tel")
        self.say("kirana", "Haan, confirm kar do")

        self.move("samples")
        self.assertFalse(self.say("samples", "Identity verify aachu. Barcodes 7781 to 7783.")["result"]["ok"])
        self.say("samples", "Identity verify aachu. Fasting-la irukkaar. Barcode 7781 to 7783.")
        self.say("samples", "Aama, confirm pannunga")
        route = self.client.get("/api/route").json()["route"]

        self.assertEqual(route["metrics"]["completed"], 3)
        self.assertEqual(route["metrics"]["actions"], 8)
        delivery, kirana, samples = (stop["result"] for stop in route["stops"])
        self.assertEqual(delivery, {"otp_verified": True, "payment": "upi", "amount": 640})
        self.assertEqual(kirana["adjusted_invoice"], 17550)
        self.assertEqual(kirana["next_oil_cartons"], 5)
        self.assertEqual(samples["barcodes"], ["7781", "7782", "7783"])
        self.assertTrue(all(event["source"] == "simulated" for event in route["events"]))

    def test_leaving_geofence_invalidates_preview(self):
        self.move("delivery")
        self.say("delivery", "Send OTP")
        self.say("delivery", "OTP 4821, ₹640 cash")
        self.move("outside")
        reject = self.client.post("/api/rehearse", json={"stop_id": "delivery", "text": "Confirm"})
        self.assertEqual(reject.status_code, 409)
        self.move("delivery")
        self.assertFalse(self.say("delivery", "Confirm")["result"]["ok"])

    def test_tanglish_payment_rehearsal_and_ambiguous_corrections(self):
        self.move("delivery")
        self.assertTrue(self.say("delivery", "Customer-ku OTP anuppunga")["result"]["ok"])
        cases = (
            "OTP 4821, cash kuduthaanga",
            "OTP 4821, ₹100 cash and ₹540 UPI-la kuduthaanga",
            "OTP 4821, UPI-la pending",
            "OTP 4821, ₹640 UPI transaction failed",
            "OTP 4821, ₹640 UPI will pay later",
            "OTP 4821, ₹640 due, cash",
            "OTP 4821, ₹640 cash ya UPI",
            "OTP 4 8 2, ₹640 UPI-la kuduthaanga",
            "OTP 4821, ₹640 upi-aa cash-aa",
            "OTP 4821, ₹640 cash, payment pannala",
        )
        for command in cases:
            with self.subTest(command=command):
                result = self.say("delivery", command)
                self.assertTrue(result["result"]["needs_clarification"])
                self.assertIsNone(result["route"]["preview"])
        cash = self.say("delivery", "ஓடிபி 4 8 2 1, ௬௪௦ ரூபாய் கேஷ் கொடுத்தாங்க")
        self.assertIn("₹640 by CASH", cash["route"]["preview"])
        corrected = self.say("delivery", "Illa, cash illa, UPI-la kuduthaanga")
        self.assertIn("₹640 by UPI", corrected["route"]["preview"])
        result = self.say("delivery", "ஆமாம், கன்ஃபர்ம் பண்ணுங்க")
        self.assertEqual(result["route"]["stops"][0]["result"]["payment"], "upi")

    def test_rehearsal_checks_the_explicit_payment_amount(self):
        self.move("delivery")
        self.say("delivery", "Send OTP")
        for utterance in ("OTP 4821, cash 580 paid", "OTP 4821, UPI ₹640.50 paid", "OTP 4821, cash Rs. 6,400",
                          "OTP 4821, cash ₹-640 paid"):
            with self.subTest(utterance=utterance):
                outcome = self.say("delivery", utterance)
                self.assertFalse(outcome["result"]["ok"])
                self.assertEqual(outcome["route"]["metrics"]["actions"], 1)
        correct = self.say("delivery", "OTP 4821, UPI-la ₹640.00 paid")
        self.assertTrue(correct["result"]["needs_confirmation"])
        disputed = self.say("delivery", "UPI ₹640.50 paid")
        self.assertIsNone(disputed["route"]["preview"])
        self.assertFalse(self.say("delivery", "Confirm")["result"]["ok"])

    def test_device_geofence_requires_accurate_fresh_position(self):
        stop = STOPS["delivery"]
        body = {"lat": stop["lat"], "lon": stop["lon"], "accuracy": 68}
        state = self.client.post("/api/location", json=body).json()
        self.assertIsNone(state["active_stop"])
        body["accuracy"] = 8
        with patch("pahunch.domain.time.time", return_value=100):
            state = self.client.post("/api/location", json=body).json()
            self.assertEqual(state["active_stop"], "delivery")
        with patch("pahunch.domain.time.time", return_value=161):
            state = self.client.get("/api/route").json()["route"]
            self.assertIsNone(state["active_stop"])

    def test_backend_rejects_same_turn_and_old_confirmations_and_deduplicates_writes(self):
        self.move("delivery")
        run_id = self.client.cookies["pahunch_run"]

        def tool(name, turn, **arguments):
            return self.store.perform(run_id, "delivery", name, arguments, actor="live:worker", turn=turn)

        self.assertTrue(tool("send_delivery_otp", 1)["committed"])
        self.assertFalse(tool("send_delivery_otp", 1)["committed"])
        cash = tool("preview_delivery", 2, otp="4821", payment="cash", amount=640)
        self.assertFalse(tool("confirm_update", 2, confirmation_id=cash["confirmation_id"])["ok"])
        upi = tool("preview_delivery", 3, payment="upi", amount=640)
        self.assertFalse(tool("confirm_update", 4, confirmation_id=cash["confirmation_id"])["ok"])
        self.assertTrue(tool("confirm_update", 4, confirmation_id=upi["confirmation_id"])["committed"])
        self.assertFalse(tool("confirm_update", 4, confirmation_id=upi["confirmation_id"])["committed"])
        self.assertEqual(self.store.snapshot(run_id)["metrics"]["actions"], 4)

    def test_exception_and_reset_keep_separate_routes(self):
        self.move("kirana")
        self.say("kirana", "Customer not home")
        route = self.say("kirana", "Confirm")["route"]
        self.assertEqual(route["metrics"]["exceptions"], 1)
        self.assertEqual(route["events"][0]["action"], "stop.exception_reported")
        old_run = self.client.cookies["pahunch_run"]
        route = self.client.post("/api/reset").json()
        self.assertEqual(route["events"], [])
        self.assertEqual(self.store.snapshot(old_run)["metrics"]["exceptions"], 1)

    def queued_delivery(self, route, *, position=None, queued_at=None):
        now = time.time() if queued_at is None else queued_at
        return {
            "route_key": route["route_key"], "stop_id": "delivery", "confirmation_id": route["preview_id"],
            "queued_at": now, "position": {**(position or route["position"]), "observed_at": now},
        }

    def test_offline_confirmation_is_atomic_and_idempotent_and_export_excludes_secrets(self):
        self.move("delivery")
        self.say("delivery", "Send OTP")
        preview = self.say("delivery", "OTP 4821, UPI and ₹640 paid")["route"]
        queued = self.queued_delivery(preview)
        self.assertEqual(preview["metrics"]["actions"], 1)

        first = self.client.post("/api/queue/replay", json=queued).json()
        second = self.client.post("/api/queue/replay", json=queued).json()
        self.assertEqual(first["result"]["status"], "synced")
        self.assertEqual(second["result"]["status"], "synced")
        self.assertEqual(first["route"]["events"], second["route"]["events"])
        self.assertEqual(first["route"]["metrics"]["completed"], 1)

        response = self.client.get("/api/supervisor/export")
        rows = [json.loads(line) for line in response.text.splitlines()]
        self.assertEqual(len(rows), 4)
        self.assertEqual(rows[-1]["channel"], "offline")
        self.assertEqual(rows[-1]["amount"], 640)
        self.assertTrue(all(row["synthetic"] and "lat" not in row and "lon" not in row for row in rows))
        self.assertTrue(all("otp" not in row and "barcodes" not in row for row in rows))
        self.assertNotIn("Priya", response.text)

    def test_offline_replay_checks_both_locations_and_the_exact_preview(self):
        self.move("delivery")
        self.say("delivery", "Send OTP")
        original = self.queued_delivery(self.say("delivery", "OTP 4821, ₹640 cash")["route"])
        updated = self.queued_delivery(self.say("delivery", "Nahi, cash nahi, UPI se diya")["route"])

        def status(entry):
            return self.client.post("/api/queue/replay", json=entry).json()["result"]["status"]

        self.assertEqual(status(original), "rejected")
        outside = {**updated, "position": {**updated["position"], "lat": 0.0}}
        self.assertEqual(status(outside), "rejected")
        self.move("kirana")
        self.assertEqual(status(updated), "waiting")
        self.move("delivery")
        self.assertEqual(status(updated), "rejected")
        self.assertEqual(self.client.get("/api/route").json()["route"]["metrics"]["actions"], 1)

    def test_offline_device_replay_waits_for_new_fix_and_rejects_stale_approval_fix(self):
        stop = STOPS["delivery"]
        fix = {"lat": stop["lat"], "lon": stop["lon"], "accuracy": 8}
        with patch("pahunch.domain.time.time", return_value=100):
            self.client.post("/api/location", json=fix)
            self.say("delivery", "Send OTP")
            route = self.say("delivery", "OTP 4821, ₹640 cash")["route"]
        queued = self.queued_delivery(route, queued_at=110)
        with patch("pahunch.domain.time.time", return_value=155):
            self.assertEqual(self.client.post("/api/queue/replay", json=queued).json()["result"]["status"], "waiting")
        with patch("pahunch.domain.time.time", return_value=210):
            self.client.post("/api/location", json=fix)
            stale = {**queued, "position": {**queued["position"], "observed_at": 49}}
            self.assertEqual(self.client.post("/api/queue/replay", json=stale).json()["result"]["status"], "rejected")
            self.assertEqual(self.client.post("/api/queue/replay", json=queued).json()["result"]["status"], "synced")

    def test_gemini_bridge_relays_native_audio_tools_and_interruption(self):
        provider = FakeProvider()

        async def fake_bridge(websocket, store, run_id, stop):
            await bridge(websocket, store, run_id, stop, client_factory=lambda: provider)

        client = TestClient(create_app(self.store, live_bridge=fake_bridge))
        client.get("/api/route")
        client.post("/api/simulate/delivery")
        with patch.dict("os.environ", {"GEMINI_API_KEY": "test-fixture"}):
            with client.websocket_connect("/api/live/delivery?language=Tanglish&audio_profile=standard") as websocket:
                self.assertEqual(websocket.receive_json()["type"], "ready")
                self.assertEqual(websocket.receive_bytes(), b"\x01\x00")
                self.assertEqual(websocket.receive_json()["type"], "turn_complete")
                websocket.send_bytes(b"\x02\x00" * 320)
                self.assertEqual(websocket.receive_json()["type"], "interrupted")
                self.assertEqual(websocket.receive_json()["party"], "worker")
                tool = websocket.receive_json()
                self.assertEqual(tool["name"], "send_delivery_otp")
                self.assertTrue(tool["committed"])
        self.assertEqual(provider.session.captured.mime_type, "audio/pcm;rate=16000")
        self.assertEqual(provider.session.captured.data, b"\x02\x00" * 320)
        self.assertEqual(provider.session.response.id, "call-1")
        self.assertIn("Start in Tanglish", provider.config.system_instruction)
        self.assertIn("otp.sent", [item["action"] for item in client.get("/api/route").json()["route"]["events"]])

    def test_live_rejects_connections_outside_the_stop(self):
        with self.client.websocket_connect("/api/live/delivery") as socket:
            self.assertIn("Arrive", socket.receive_json()["message"])

    def test_street_voice_samples_have_matching_format_and_duration(self):
        for language in ("Hinglish", "Tanglish"):
            standard = self.client.get(f"/api/voice-sample/{language}")
            street = self.client.get(f"/api/voice-sample/{language}?audio_profile=street")
            self.assertEqual(street.headers["Content-Type"], "audio/wav")
            self.assertNotEqual(standard.content, street.content)
            with wave.open(io.BytesIO(standard.content), "rb") as raw, wave.open(io.BytesIO(street.content), "rb") as filtered:
                self.assertEqual(raw.getparams(), filtered.getparams())
                self.assertGreater(raw.getnframes(), 32_000)

    def test_finalized_transcript_dispute_and_negative_confirmation_hold_payment(self):
        previews = [
            ({"otp": "4821", "amount": 640, "payment": "upi", "_worker_text": "OTP 4821, ₹615 UPI-la kuduthaanga"}, False),
            ({"otp": "4821", "amount": 640, "payment": "upi", "_worker_text": "OTP 4821, ₹640 UPI-la pending"}, False),
            ({"otp": "4821", "amount": 640, "payment": "upi", "_worker_text": "OTP 4821, ₹640 UPI-la kuduthaanga"}, True),
        ]
        steps = [("preview_delivery", args) for args, _ in previews]
        steps += [("confirm_update", {"_worker_text": "Illa, confirm pannadhe"}),
                  ("confirm_update", {"_worker_text": "ஆமாம், கன்ஃபர்ம் பண்ணுங்க", "_late_transcript": True})]

        async def fixture_bridge(websocket, store, run_id, stop):
            await bridge(websocket, store, run_id, stop, client_factory=lambda: FakeProvider(ScriptedSession(steps)))

        client = TestClient(create_app(self.store, live_bridge=fixture_bridge))
        client.get("/api/route")
        client.post("/api/simulate/delivery")
        client.post("/api/rehearse", json={"stop_id": "delivery", "text": "Send OTP"})
        with patch.dict("os.environ", {"GEMINI_API_KEY": "test-fixture"}):
            with client.websocket_connect("/api/live/delivery?language=Tanglish&audio_profile=standard") as socket:
                socket.receive_json()
                socket.receive_bytes()
                socket.receive_json()
                for index, accepted in enumerate([item[1] for item in previews] + [False, True]):
                    socket.send_bytes(b"\x02\x00" * 320)
                    socket.receive_json()
                    tool = socket.receive_json()
                    self.assertEqual(tool["ok"], accepted)
                    self.assertEqual(tool["committed"], index == 4)
                    socket.receive_bytes()
                    socket.receive_json()
                socket.close()
                with self.assertRaises(WebSocketDisconnect):
                    socket.receive_json()
        self.assertEqual(client.get("/api/route").json()["route"]["metrics"]["actions"], 4)

    def test_online_approval_can_finish_a_live_preview_after_reconnecting(self):
        self.move("delivery")
        self.say("delivery", "Send OTP")
        run_id = self.client.cookies["pahunch_run"]
        self.store.perform(run_id, "delivery", "preview_delivery", {"amount": 640, "payment": "upi", "otp": "4821"},
                           actor="live:disconnected", turn=1)
        route = self.client.get("/api/route").json()["route"]
        body = {"route_key": route["route_key"], "stop_id": "delivery", "confirmation_id": route["preview_id"]}
        wrong = self.client.post("/api/approve", json={**body, "route_key": "0" * 24}).json()
        self.assertEqual(wrong["result"]["status"], "rejected")
        saved = self.client.post("/api/approve", json=body).json()
        retry = self.client.post("/api/approve", json=body).json()
        self.assertEqual(saved["result"]["status"], "synced")
        self.assertEqual(saved["route"]["events"], retry["route"]["events"])
        self.assertEqual(saved["route"]["events"][0]["channel"], "manual")

    def test_scripted_live_sessions_commit_all_workflows_through_the_websocket(self):
        steps = {
            "delivery": [
                ("send_delivery_otp", {"_late_transcript": True}),
                ("preview_delivery", {"otp": "1111", "payment": "cash", "amount": 640}),
                ("preview_delivery", {"otp": "4821", "payment": "cash", "amount": 640}),
                ("preview_delivery", {"payment": "upi", "amount": 640.0}),
            ],
            "kirana": [("preview_kirana", {"missing_biscuit_cartons": 2.0, "next_oil_cartons": 5})],
            "samples": [("preview_samples", {"identity_confirmed": True, "fasting_confirmed": True,
                                             "barcodes": ["7781", "7782", "7783"]})],
        }

        async def fixture_bridge(websocket, store, run_id, stop):
            session = ScriptedSession(steps[stop["id"]] + [("confirm_update", {})])
            await bridge(websocket, store, run_id, stop, client_factory=lambda: FakeProvider(session))

        client = TestClient(create_app(self.store, live_bridge=fixture_bridge))
        client.get("/api/route")
        with patch.dict("os.environ", {"GEMINI_API_KEY": "test-fixture"}):
            for stop_id, previews in steps.items():
                with self.subTest(stop=stop_id):
                    client.post(f"/api/simulate/{stop_id}")
                    with client.websocket_connect(f"/api/live/{stop_id}") as websocket:
                        self.assertEqual(websocket.receive_json()["type"], "ready")
                        self.assertEqual(websocket.receive_bytes(), b"\x01\x00")
                        self.assertEqual(websocket.receive_json()["type"], "turn_complete")
                        for name, args in previews + [("confirm_update", {})]:
                            websocket.send_bytes(b"\x00\x04\x00\xfc" * 160)
                            transcript = websocket.receive_json()
                            tool = websocket.receive_json()
                            self.assertEqual((transcript["type"], transcript["party"]), ("transcript", "worker"))
                            self.assertEqual(tool["name"], name)
                            self.assertEqual(tool["ok"], args.get("otp") != "1111", tool["message"])
                            self.assertEqual(tool["committed"], name in ("send_delivery_otp", "confirm_update"))
                            self.assertEqual(websocket.receive_bytes(), b"\x03\x00")
                            self.assertEqual(websocket.receive_json()["type"], "turn_complete")
                        websocket.close()
                        with self.assertRaises(WebSocketDisconnect):
                            websocket.receive_json()

        route = client.get("/api/route").json()["route"]
        self.assertEqual((route["metrics"]["completed"], route["metrics"]["actions"]), (3, 8))
        delivery, kirana, samples = (item["result"] for item in route["stops"])
        self.assertEqual((delivery["amount"], delivery["payment"]), (640, "upi"))
        self.assertEqual((kirana["adjusted_invoice"], kirana["next_oil_cartons"]), (17550, 5))
        self.assertEqual(samples["barcodes"], ["7781", "7782", "7783"])
        self.assertTrue(all(event["channel"] == "gemini" for event in route["events"]))


class FakeProvider:
    def __init__(self, session=None):
        self.session = session or FakeSession()
        self.live = SimpleNamespace(connect=self.connect)

    @property
    def aio(self):
        return self

    async def __aenter__(self):
        return self

    async def __aexit__(self, *_):
        return None

    @asynccontextmanager
    async def connect(self, *, model, config):
        assert model
        assert config.response_modalities == [types.Modality.AUDIO]
        assert config.output_audio_transcription is not None
        self.config = config
        yield self.session


class FakeSession:
    def __init__(self):
        self.messages = asyncio.Queue()
        self.captured = None
        self.response = None

    async def send_realtime_input(self, *, text=None, audio=None):
        if text:
            await self.messages.put(types.LiveServerMessage(
                server_content=types.LiveServerContent(
                    model_turn=types.Content(parts=[
                        types.Part(inline_data=types.Blob(data=b"\x01\x00", mime_type="audio/pcm;rate=24000")),
                    ]),
                    turn_complete=True,
                ),
            ))
        else:
            self.captured = audio
            await self.messages.put(types.LiveServerMessage(
                server_content=types.LiveServerContent(interrupted=True, input_transcription=types.Transcription(
                    text="Customer-ku OTP anuppunga", finished=True,
                )),
                tool_call=types.LiveServerToolCall(function_calls=[
                    types.FunctionCall(id="call-1", name="send_delivery_otp", args={}),
                ]),
            ))

    async def receive(self):
        while True:
            message = await self.messages.get()
            yield message
            if message.server_content and message.server_content.turn_complete:
                return

    async def send_tool_response(self, *, function_responses):
        self.response = function_responses[0]


class ScriptedSession(FakeSession):
    def __init__(self, script):
        super().__init__()
        self.script = iter(script)
        self.pending = None

    async def send_realtime_input(self, *, text=None, audio=None):
        if text:
            await super().send_realtime_input(text=text)
            return
        name, args = next(self.script)
        args = dict(args)
        default_transcripts = {"confirm_update": "Haan, confirm kar do", "send_delivery_otp": "Customer ko OTP bhejo"}
        transcript = args.pop("_worker_text", default_transcripts.get(name, name))
        late_transcript = args.pop("_late_transcript", False)
        if name == "confirm_update":
            args = {"confirmation_id": self.pending}
        content = types.LiveServerContent(input_transcription=types.Transcription(text=transcript, finished=True))
        tool = types.LiveServerToolCall(function_calls=[types.FunctionCall(id=name, name=name, args=args)])
        if late_transcript:
            await self.messages.put(types.LiveServerMessage(tool_call=tool))
            await self.messages.put(types.LiveServerMessage(server_content=content))
        else:
            await self.messages.put(types.LiveServerMessage(server_content=content, tool_call=tool))

    async def send_tool_response(self, *, function_responses):
        result = function_responses[0].response
        if result.get("confirmation_id"):
            self.pending = result["confirmation_id"]
        await self.messages.put(types.LiveServerMessage(server_content=types.LiveServerContent(
            model_turn=types.Content(parts=[types.Part(inline_data=types.Blob(data=b"\x03\x00", mime_type="audio/pcm"))]),
            turn_complete=True,
        )))
