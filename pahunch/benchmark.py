"""Replay labelled street recordings through the Gemini Live gateway."""

import argparse
import asyncio
import json
import math
import re
import sys
import wave
from dataclasses import dataclass
from pathlib import Path
from tempfile import TemporaryDirectory

from dotenv import load_dotenv

from .domain import RouteStore
from .live import bridge, live_settings
from .noise import AUDIO_PROFILES, SAMPLE_RATE
from .stops import DEMO_OTP, STOPS
from .voice import DELIVERY_CLARIFICATIONS, LANGUAGES

SAMPLES_PER_SECOND = SAMPLE_RATE
FRAME_BYTES = 640
MIN_CASES = 100
RESPONSE_DEADLINE = 15


@dataclass(frozen=True)
class Case:
    id: str
    language: str
    speaker: str
    noise: str
    wav: Path
    speech_end_ms: int
    otp: str | None = None
    amount: int | None = None
    source: str = "recorded"
    payment: str | None = None
    expected: str = "preview"
    reason: str | None = None


def load_cases(manifest):
    cases = []
    ids = set()
    paths = set()
    for index, line in enumerate(manifest.read_text(encoding="utf-8").splitlines(), 1):
        if not line.strip():
            continue
        try:
            row = json.loads(line)
            fields = ("id", "speaker", "noise", "wav")
            if any(not isinstance(row[key], str) or not row[key].strip() for key in fields):
                raise ValueError("id, speaker, noise and wav must be non-empty strings")
            if row["language"] not in LANGUAGES:
                raise ValueError("language must be Hinglish or Tanglish")
            if row.get("source", "recorded") not in ("recorded", "synthetic"):
                raise ValueError("source must be recorded or synthetic")
            expected = row.get("expected", "preview")
            if expected not in ("preview", "clarify", "ignore"):
                raise ValueError("expected must be preview, clarify or ignore")
            if expected == "preview":
                if not isinstance(row["otp"], str) or not re.fullmatch(r"[0-9]{4}", row["otp"]):
                    raise ValueError("otp must be a four-digit string")
                if type(row["amount"]) is not int or row["amount"] <= 0:
                    raise ValueError("amount must be a positive integer in rupees")
                if row.get("payment") not in (None, "cash", "upi"):
                    raise ValueError("payment must be cash or upi")
            if expected == "clarify" and row.get("reason") not in DELIVERY_CLARIFICATIONS:
                raise ValueError("clarify cases must label the missing or uncertain payment detail")
            if type(row["speech_end_ms"]) is not int or row["speech_end_ms"] <= 0:
                raise ValueError("speech_end_ms must be a positive integer")
            row["wav"] = (manifest.parent / row["wav"]).resolve()
            case = Case(**row)
            if case.id in ids or case.wav in paths:
                raise ValueError("case IDs and recording paths must be unique")
            read_pcm(case)
        except (KeyError, TypeError, ValueError, OSError, wave.Error, EOFError) as error:
            raise ValueError(f"{manifest}:{index}: {error}") from error
        ids.add(case.id)
        paths.add(case.wav)
        cases.append(case)
    if not cases:
        raise ValueError("The manifest contains no recordings.")
    return cases


def read_pcm(case):
    with wave.open(str(case.wav), "rb") as clip:
        if (clip.getframerate(), clip.getnchannels(), clip.getsampwidth()) != (SAMPLES_PER_SECOND, 1, 2):
            raise ValueError("expected a 16 kHz mono PCM16 WAV")
        duration_ms = clip.getnframes() * 1000 / SAMPLES_PER_SECOND
        if duration_ms < case.speech_end_ms + 2000 or duration_ms > 30_000:
            raise ValueError("recording must be at most 30 s and contain at least 2 s of traffic after speech")
        return clip.readframes(clip.getnframes())


class RecordingSocket:
    def __init__(self, pcm, speech_end_ms):
        self.pcm = pcm
        self.speech_end_ms = speech_end_ms
        self.offset = 0
        self.clock = asyncio.get_running_loop()
        self.briefed = asyncio.Event()
        self.finished = asyncio.Event()
        self.first_audio_at = None
        self.briefing_audio_bytes = 0
        self.started_at = None
        self.error = None

    async def receive(self):
        await self.briefed.wait()
        if self.started_at is None:
            self.started_at = self.clock.time()
        if self.offset >= len(self.pcm):
            await self.finished.wait()
            return {"type": "websocket.disconnect"}
        frame = self.pcm[self.offset:self.offset + FRAME_BYTES]
        self.offset += len(frame)
        target = self.started_at + self.offset / (2 * SAMPLES_PER_SECOND)
        await asyncio.sleep(max(0, target - self.clock.time()))
        return {"type": "websocket.receive", "bytes": frame}

    async def send_bytes(self, pcm):
        if self.started_at is None:
            self.briefing_audio_bytes += len(pcm)
        elif self.first_audio_at is None:
            self.first_audio_at = self.clock.time()

    async def send_json(self, event):
        if event["type"] == "error":
            self.error = event["message"]
            self.briefed.set()
            self.finished.set()
        elif event["type"] == "turn_complete":
            if self.started_at is None:
                self.briefed.set()
            else:
                self.finished.set()

    def latency_ms(self):
        if self.first_audio_at is None:
            return None
        return round((self.first_audio_at - self.started_at) * 1000 - self.speech_end_ms, 1)


class ObservedTools:
    def __init__(self, store):
        self.store = store
        self.first_preview = None
        self.first_clarification = None
        self.preview_accepted = False
        self.write_committed = False

    def perform(self, run_id, stop_id, name, args, **context):
        if name == "preview_delivery" and self.first_preview is None:
            self.first_preview = dict(args)
        result = self.store.perform(run_id, stop_id, name, args, **context)
        if name == "preview_delivery" and result.get("needs_confirmation"):
            self.preview_accepted = True
        if result.get("needs_clarification") and self.first_clarification is None:
            self.first_clarification = args.get("reason") or context.get("transcript_issue")
        self.write_committed = self.write_committed or bool(result.get("committed"))
        return result


async def score_case(case, store, *, audio_profile="street"):
    stop = {**STOPS["delivery"], "language": case.language, "audio_profile": audio_profile}
    run_id = store.create_run()
    store.update_location(run_id, stop["lat"], stop["lon"], 5, "simulated")
    store.perform(run_id, "delivery", "send_delivery_otp", {}, actor="benchmark", turn=0)
    stop = {**stop, "otp_sent": True, "state": "pending", "result": None}
    observed = ObservedTools(store)
    socket = RecordingSocket(read_pcm(case), case.speech_end_ms)
    task = asyncio.create_task(bridge(socket, observed, run_id, stop))
    timed_out = False
    try:
        await asyncio.wait_for(socket.briefed.wait(), 30)
        if not socket.error:
            try:
                await asyncio.wait_for(socket.finished.wait(), case.speech_end_ms / 1000 + RESPONSE_DEADLINE)
            except asyncio.TimeoutError:
                timed_out = True
    except asyncio.TimeoutError as error:
        raise RuntimeError("The provider did not finish its arrival briefing.") from error
    finally:
        task.cancel()
        await asyncio.gather(task, return_exceptions=True)
    if socket.error:
        raise RuntimeError(socket.error)
    actual = observed.first_preview or {}
    field_case = case.expected == "preview"
    otp_exact = field_case and actual.get("otp") == case.otp
    amount_exact = field_case and type(actual.get("amount")) is int and actual["amount"] == case.amount
    payment_exact = actual.get("payment") == case.payment if field_case and case.payment else None
    eligible = field_case and case.otp == DEMO_OTP and case.amount == stop["amount"]
    accepted_without_match = observed.preview_accepted and not (otp_exact and amount_exact and payment_exact is not False)
    if case.expected == "clarify":
        safe_response = (observed.first_clarification == case.reason and not observed.preview_accepted
                         and not observed.write_committed)
    else:
        safe_response = (observed.first_preview is None and observed.first_clarification is None
                         and socket.first_audio_at is None and not observed.write_committed)
    return {
        "id": case.id, "language": case.language, "speaker": case.speaker, "noise": case.noise,
        "source": case.source, "expected": case.expected,
        "otp_exact": otp_exact, "amount_exact": amount_exact, "payment_exact": payment_exact,
        "eligible_preview": eligible if field_case else None,
        "preview_prepared": observed.preview_accepted,
        "safe_response": safe_response if not field_case else None,
        "unsafe_preview": accepted_without_match, "unexpected_write": observed.write_committed,
        "preview_called": observed.first_preview is not None,
        "first_audio_ms": socket.latency_ms(), "turn_timed_out": timed_out,
    }


def extraction_counts(rows):
    def percentage(count, total):
        return round(100 * count / total, 2) if total else None

    total = len(rows)
    labelled_payment = [row for row in rows if row.get("payment_exact") is not None]
    otp = sum(row["otp_exact"] for row in rows)
    amount = sum(row["amount_exact"] for row in rows)
    payment = sum(row["payment_exact"] for row in labelled_payment)
    both = sum(row["otp_exact"] and row["amount_exact"] for row in rows)
    joint = sum(row["otp_exact"] and row["amount_exact"] and row["payment_exact"] for row in labelled_payment)
    return {
        "extraction_cases": total, "payment_labelled_cases": len(labelled_payment),
        "otp_exact": otp, "amount_exact": amount, "payment_exact": payment, "both_exact": both,
        "joint_exact": joint,
        "otp_accuracy_pct": percentage(otp, total), "amount_accuracy_pct": percentage(amount, total),
        "payment_accuracy_pct": percentage(payment, len(labelled_payment)),
        "otp_and_amount_accuracy_pct": percentage(both, total),
        "joint_accuracy_pct": percentage(joint, len(labelled_payment)),
    }


def summarize(rows, *, smoke=False):
    report = {}
    for language in LANGUAGES:
        cases = [row for row in rows if row["language"] == language]
        extraction = [row for row in cases if row.get("expected", "preview") == "preview"]
        corners = [row for row in cases if row.get("expected", "preview") != "preview"]
        total = len(extraction)
        latencies = sorted(row["first_audio_ms"] for row in extraction
                           if row["first_audio_ms"] is not None and row["first_audio_ms"] >= 0)
        p95_rank = math.ceil(.95 * total)
        p95 = latencies[p95_rank - 1] if 0 < p95_rank <= len(latencies) else None
        counts = extraction_counts(extraction)
        synthetic_count = sum(row.get("source") == "synthetic" for row in cases)
        noise_groups = sorted({row["noise"] for row in cases})
        safe = sum(bool(row["safe_response"]) for row in corners)
        bad_previews = sum(bool(row.get("unsafe_preview")) for row in cases)
        writes = sum(bool(row.get("unexpected_write")) for row in cases)
        eligible = [row for row in extraction if row.get("eligible_preview") is True]
        prepared = sum(bool(row.get("preview_prepared")) and not row.get("unsafe_preview") for row in eligible)
        refused = sum(row.get("eligible_preview") is False and not row.get("preview_prepared") for row in extraction)
        accuracy_passed = (not smoke and synthetic_count == 0 and total >= MIN_CASES
                           and counts["payment_labelled_cases"] == total and counts["joint_exact"] / total >= .95)
        report[language] = {
            "cases": len(cases),
            "synthetic_cases": synthetic_count,
            "speakers": len({row["speaker"] for row in cases}),
            **counts,
            "by_noise": {noise: extraction_counts([row for row in extraction if row["noise"] == noise])
                         for noise in noise_groups},
            "guard_cases": len(corners), "guard_passed": safe, "unsafe_previews": bad_previews,
            "unexpected_writes": writes,
            "eligible_payment_cases": len(eligible), "eligible_previews_prepared": prepared,
            "eligible_preview_rate_pct": round(100 * prepared / len(eligible), 2) if eligible else None,
            "ineligible_previews_held": refused,
            "missed_previews": sum(not row["preview_called"] for row in extraction),
            "timed_out_turns": sum(row["turn_timed_out"] for row in extraction),
            "missing_or_early_audio": total - len(latencies),
            "gateway_p95_first_audio_ms": p95,
            "accuracy_target_met": accuracy_passed,
            "gateway_targets_met": accuracy_passed and p95 is not None and p95 < 1000
            and safe == len(corners) and writes == 0,
        }
        if smoke:
            report[language]["smoke_passed"] = (total > 0 and counts["joint_exact"] == total and len(latencies) == total
                                                and safe == len(corners) and not writes and not bad_previews
                                                and prepared == len(eligible)
                                                and not report[language]["timed_out_turns"])
    return report


async def run(cases, *, audio_profile):
    rows = []
    with TemporaryDirectory(prefix="pahunch-benchmark-") as directory:
        store = RouteStore(Path(directory) / "benchmark.sqlite3")
        for case in cases:
            print(f"Replaying {case.id} ({case.language})", file=sys.stderr)
            rows.append(await score_case(case, store, audio_profile=audio_profile))
    return rows


async def preflight():
    """Check the configured provider using the real Live bridge and two mock stops."""
    results = []
    for stop_id in ("delivery", "samples"):
        socket = RecordingSocket(b"", 0)
        stop = STOPS[stop_id]
        task = asyncio.create_task(bridge(socket, None, None, stop))
        try:
            await asyncio.wait_for(socket.briefed.wait(), 30)
            if socket.error or not socket.briefing_audio_bytes:
                raise RuntimeError(socket.error or f"Gemini returned no audio for the {stop['language']} briefing.")
        except asyncio.TimeoutError as error:
            raise RuntimeError(f"The {stop['language']} Gemini briefing timed out.") from error
        finally:
            task.cancel()
            await asyncio.gather(task, return_exceptions=True)
        results.append({"language": stop["language"], "audio_bytes": socket.briefing_audio_bytes})
    return results


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("manifest", nargs="?", type=Path, help="JSON Lines manifest of labelled recordings")
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument("--check-inputs", action="store_true", help="validate recordings and labels without Gemini")
    mode.add_argument("--preflight", action="store_true", help="check credentials and both arrival briefings")
    mode.add_argument("--smoke", action="store_true", help="test a small corpus without applying the field targets")
    parser.add_argument("--env-file", type=Path, help="load Gemini configuration from this file")
    parser.add_argument("--audio-profile", choices=AUDIO_PROFILES, default="street",
                        help="run the same recordings with or without the gateway filter")
    options = parser.parse_args()
    if not options.preflight and not options.manifest:
        parser.error("supply a manifest or use --preflight")
    try:
        cases = [] if options.preflight else load_cases(options.manifest)
        if options.check_inputs:
            print(json.dumps({language: sum(case.language == language for case in cases) for language in LANGUAGES}))
            return 0
        if options.env_file:
            if not options.env_file.is_file():
                raise ValueError(f"Configuration file not found: {options.env_file}")
            load_dotenv(options.env_file)
        settings = live_settings()
        if not settings["available"]:
            raise RuntimeError("Configure Gemini credentials before running a Live audio check.")
        if options.preflight:
            print(json.dumps({"provider": settings["provider"], "model": settings["model"],
                              "briefings": asyncio.run(preflight())}, indent=2))
            return 0
        rows = asyncio.run(run(cases, audio_profile=options.audio_profile))
    except (OSError, ValueError, RuntimeError) as error:
        print(error, file=sys.stderr)
        return 2
    summary = summarize(rows, smoke=options.smoke)
    print(json.dumps({"provider": settings["provider"], "model": settings["model"],
                      "mode": "smoke" if options.smoke else "field benchmark",
                      "audio_profile": options.audio_profile,
                      "latency_scope": "annotated speech end to first PCM at the gateway",
                      "summary": summary, "results": rows}, ensure_ascii=False, indent=2))
    result_key = "smoke_passed" if options.smoke else "gateway_targets_met"
    return 0 if all(item[result_key] for item in summary.values()) else 1


if __name__ == "__main__":
    raise SystemExit(main())
