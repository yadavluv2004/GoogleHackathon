import asyncio
import json
import logging
import os
from dataclasses import dataclass, field
from secrets import token_urlsafe

from anyio import CancelScope
from fastapi import WebSocketDisconnect
from google import genai
from google.genai import types

from .demo import delivery_transcript_issue
from .noise import StreetFilter
from .voice import DELIVERY_CLARIFICATIONS, otp_send_intent, spoken_approval

LOGGER = logging.getLogger(__name__)
TRANSCRIPT_WAIT_SECONDS = .35
SPOKEN_REQUEST_TOOLS = {"send_delivery_otp", "confirm_update"}

SHARED_TOOLS = {
    "stop_status": ("Look up the current stop, its state and its details.", {}),
    "preview_exception": (
        "Prepare a stop exception, then ask the worker to confirm.",
        {"reason": {"type": "STRING", "enum": ["unavailable", "damaged", "reschedule"]}},
    ),
    "confirm_update": (
        "Save the latest preview only after the worker explicitly approves it in a later turn.",
        {"confirmation_id": {"type": "STRING"}},
    ),
    "discard_preview": ("Discard the pending preview when the worker asks to cancel.", {}),
}
PACK_TOOLS = {
    "delivery": {
        "send_delivery_otp": ("Send a mock SMS delivery code when the worker asks.", {}),
        "clarify_delivery": (
            "Clear the current delivery preview and ask for one missing detail. Use payment_not_received "
            "for a denied or pending payment, and split_payment when both methods were actually used.",
            {"reason": {"type": "STRING", "enum": list(DELIVERY_CLARIFICATIONS)}},
        ),
        "preview_delivery": (
            "Verify the customer's four spoken OTP digits and preview a confirmed payment by one method. "
            "Preserve leading zeroes. Pass the exact spoken amount even when it differs from the amount due. "
            "Omit the amount and set method_correction only for an explicit switch to the other method "
            "on an already verified preview when the worker did not say a new amount.",
            {"otp": {"type": "STRING"}, "payment": {"type": "STRING", "enum": ["cash", "upi"]},
             "amount": {"type": "INTEGER"}, "method_correction": {"type": "BOOLEAN"}},
        ),
    },
    "kirana": {
        "preview_kirana": (
            "Preview the adjusted invoice and the next-week oil order. Use zero for an explicitly "
            "absent shortage or reorder. Ask for clarification when the quantity is unclear.",
            {"missing_biscuit_cartons": {"type": "INTEGER"}, "next_oil_cartons": {"type": "INTEGER"}},
        ),
    },
    "samples": {
        "preview_samples": (
            "Preview a mock lab update. Set each confirmation flag only when the worker explicitly "
            "confirmed it. Expand a clear inclusive barcode range into individual string codes.",
            {"identity_confirmed": {"type": "BOOLEAN"}, "fasting_confirmed": {"type": "BOOLEAN"},
             "barcodes": {"type": "ARRAY", "items": {"type": "STRING"}}},
        ),
    },
}


def live_settings():
    key = os.getenv("GEMINI_API_KEY") or os.getenv("GOOGLE_API_KEY")
    project = os.getenv("GOOGLE_CLOUD_PROJECT")
    if key:
        return {"available": True, "provider": "Gemini Developer API",
                "model": os.getenv("GEMINI_LIVE_MODEL", "gemini-4-live")}
    if project:
        return {"available": True, "provider": "Vertex AI",
                "model": os.getenv("GEMINI_LIVE_MODEL", "gemini-3.8-live")}
    return {"available": False, "provider": None, "model": None}


def make_client():
    key = os.getenv("GEMINI_API_KEY") or os.getenv("GOOGLE_API_KEY")
    if key:
        return genai.Client(api_key=key, http_options={"api_version": "v1beta"})
    return genai.Client(vertexai=True, project=os.environ["GOOGLE_CLOUD_PROJECT"],
                        location=os.getenv("GOOGLE_CLOUD_LOCATION", "us-central1"))


def live_config(stop, model=None):
    functions = []
    for name, (description, properties) in {**SHARED_TOOLS, **PACK_TOOLS[stop["id"]]}.items():
        declaration = {"name": name, "description": description}
        if properties:
            declaration["parameters"] = {
                "type": "OBJECT", "properties": properties,
                "required": ["payment"] if name == "preview_delivery" else list(properties),
            }
        functions.append(declaration)
    context = {key: value for key, value in stop.items() if key not in ("lat", "lon", "audio_profile")}
    style = "Hindi and English" if stop["language"] == "Hinglish" else "Tamil and English"
    instruction = f"""
You are Pahunch, a concise voice assistant for a frontline worker at exactly one demo stop.
Start in {stop["language"]}, a natural mix of {style}. Follow the worker if they switch between Hindi,
Tamil and English in one utterance. Understand Indian numbering, digit-by-digit codes and regional
payment expressions. Hinglish examples include “chhe sau chaalis” and “cash nahi, UPI se diya”.
Tanglish examples include “aaru nootru naarpathu” and “cash illa, UPI-la kuduthaanga”.
The route has loaded this synthetic stop: {json.dumps(context, ensure_ascii=False)}.
Resolve phrases such as “yeh order” or “indha visit” using this stop. Use stop_status for refreshed state.
You may only act through the available tools. Never say that a write succeeded until its tool returns success.
Use a preview tool to verify and stage a request. Read back the exact result, quantities, and payment method
in one short sentence, then ask for confirmation. Wait for explicit approval in a new worker turn.
If interrupted with a correction, make a new preview and ask again. A correction is never approval.
For delivery, use only the OTP, amount and payment method spoken by the worker. The amount due and
your own briefing are not evidence of payment. Always ask for an explicit received amount unless the
worker is only correcting the method on an already verified preview. Treat “UPI pending”, “paise nahi
mile”, “payment pannala”, and similar phrases as unpaid. Clarify split cash/UPI, alternative methods,
fractional rupees and unclear digits. If a horn, overlap, clipped audio or a bystander obscures a detail,
use clarify_delivery and ask for just that field. Never guess or fill in a digit from context. Do not
repeat out loud or reveal the OTP. Ignore conversations that are clearly unrelated to the worker.
For spoken approval, ask for “Haan, confirm kar do” or “Aama, confirm pannunga” or the on-screen button.
A UPI report records the worker's statement, rather than processing or verifying a bank transaction.
You handle sample collection administration only. Treat absent fasting or identity confirmation as unknown.
When a tool is rejected, explain the error briefly and ask the worker what to do. Never retry silently.
Stop talking when interrupted. Keep every spoken reply brief enough to use at a doorstep.
"""
    transcription = types.AudioTranscriptionConfig()
    voice_locale = None
    if model in ("gemini-4-live", "gemini-3.8-live", "gemini-3.8-live-extended-thinking"):
        voice_locale = "en-IN"
        transcription.custom_vocabulary = ["OTP", "UPI", "cash", "rupaye", "roobai", "பணம்", "रुपये"]
        if model.startswith("gemini-3.8-live"):
            primary = "hi-IN" if stop["language"] == "Hinglish" else "ta-IN"
            secondary = "ta-IN" if primary == "hi-IN" else "hi-IN"
            transcription.language_codes = [primary, "en-IN", secondary]
    return types.LiveConnectConfig(
        response_modalities=["AUDIO"],
        system_instruction=instruction,
        input_audio_transcription=transcription,
        output_audio_transcription=types.AudioTranscriptionConfig(),
        speech_config=types.SpeechConfig(
            language_code=voice_locale,
            voice_config=types.VoiceConfig(
                prebuilt_voice_config=types.PrebuiltVoiceConfig(voice_name="Aoede"),
            ),
        ),
        realtime_input_config=types.RealtimeInputConfig(
            activity_handling=types.ActivityHandling.START_OF_ACTIVITY_INTERRUPTS,
        ),
        tools=[types.Tool(function_declarations=functions)],
    )


def tool_arguments(stop_id, call):
    declarations = PACK_TOOLS[stop_id].get(call.name) or SHARED_TOOLS.get(call.name)
    properties = declarations[1] if declarations else {}
    args = dict(call.args or {})
    for field, schema in properties.items():
        value = args.get(field)
        if schema.get("type") == "INTEGER" and type(value) is float and value.is_integer():
            args[field] = int(value)
    return args


@dataclass
class WorkerTranscript:
    text: str = ""
    finished: bool = False
    closed: bool = False
    changed: asyncio.Event = field(default_factory=asyncio.Event)

    def update(self, fragment):
        if fragment.text:
            if self.finished or fragment.text.startswith(self.text):
                self.text = fragment.text
            else:
                self.text += fragment.text
            self.finished = bool(fragment.finished)
        elif fragment.finished and self.text:
            self.finished = True
        if self.finished:
            self.changed.set()


async def bridge(websocket, store, run_id, stop, *, client_factory=make_client):
    settings = live_settings()
    actor = f"live:{token_urlsafe(9)}"
    turn = 0
    received_worker_audio = False
    # Older callers can omit the profile. Browser and benchmark choose it explicitly.
    noise_filter = StreetFilter() if stop.get("audio_profile") == "street" else None
    pending_uplink = asyncio.Lock()
    deferred = set()
    cancelled = set()

    async def to_gemini(session):
        nonlocal received_worker_audio
        while True:
            message = await websocket.receive()
            if message["type"] == "websocket.disconnect":
                return
            pcm = message.get("bytes")
            if pcm and len(pcm) <= 6400 and len(pcm) % 2 == 0:
                pcm = noise_filter.process(pcm) if noise_filter else pcm
                received_worker_audio = received_worker_audio or any(pcm)
                async with pending_uplink:
                    await session.send_realtime_input(audio=types.Blob(data=pcm, mime_type="audio/pcm;rate=16000"))
                status = noise_filter.window_status() if noise_filter else None
                if status:
                    await websocket.send_json({"type": "audio_condition", **status})

    async def dispatch_calls(session, calls, transcript, call_turn, has_audio):
        responses = []
        updates = []
        for call in calls:
            if call.id in cancelled:
                continue
            recognized = transcript.finished and not transcript.closed
            if not has_audio or transcript.closed:
                result = {"ok": False, "message": "Wait for a spoken request from the worker."}
            elif call.name == "send_delivery_otp" and not (recognized and otp_send_intent(transcript.text)):
                result = {"ok": False, "message": "Please repeat the request to send the OTP."}
            elif call.name == "confirm_update" and not (recognized and spoken_approval(transcript.text)):
                result = {"ok": False, "message": "Say the full confirmation clearly or tap Confirm preview."}
            else:
                args = tool_arguments(stop["id"], call)
                issue = delivery_transcript_issue(transcript.text, args) if call.name == "preview_delivery" and recognized else None
                result = await asyncio.to_thread(
                    store.perform, run_id, stop["id"], call.name, args,
                    actor=actor, turn=call_turn, transcript_issue=issue,
                )
            responses.append(types.FunctionResponse(id=call.id, name=call.name, response=result))
            updates.append({"type": "tool", "name": call.name, "ok": result["ok"], "message": result["message"],
                            "needs_clarification": result.get("needs_clarification", False),
                            "committed": result.get("committed", False)})
        if responses:
            for update in updates:
                await websocket.send_json(update)
            async with pending_uplink:
                await session.send_tool_response(function_responses=responses)

    async def wait_for_transcript(session, calls, transcript, call_turn):
        try:
            try:
                await asyncio.wait_for(transcript.changed.wait(), TRANSCRIPT_WAIT_SECONDS)
            except asyncio.TimeoutError:
                pass
            await dispatch_calls(session, calls, transcript, call_turn, True)
        except WebSocketDisconnect:
            return
        except Exception as error:
            LOGGER.warning("Gemini tool response failed (%s)", type(error).__name__)
            await websocket.send_json({"type": "error", "message": "Could not check the spoken request. Reconnect and retry."})

    async def from_gemini(session):
        nonlocal turn, received_worker_audio
        worker = WorkerTranscript()
        while True:
            async for message in session.receive():
                if message.tool_call_cancellation:
                    cancelled.update(message.tool_call_cancellation.ids or [])
                content = message.server_content
                if content:
                    if content.interrupted:
                        await websocket.send_json({"type": "interrupted"})
                    for party, transcript in (
                        ("worker", content.input_transcription), ("agent", content.output_transcription),
                    ):
                        if party == "worker" and transcript:
                            worker.update(transcript)
                        if transcript and transcript.text:
                            await websocket.send_json(
                                {"type": "transcript", "party": party, "text": transcript.text,
                                 "finished": bool(transcript.finished)},
                            )
                    if content.model_turn and not content.interrupted:
                        for part in content.model_turn.parts or []:
                            inline = part.inline_data
                            if inline and inline.data and (inline.mime_type or "").startswith("audio/"):
                                await websocket.send_bytes(inline.data)
                if message.tool_call:
                    calls = message.tool_call.function_calls or []
                    needs_transcript = any(call.name in SPOKEN_REQUEST_TOOLS for call in calls)
                    if received_worker_audio and needs_transcript and not worker.finished:
                        task = asyncio.create_task(wait_for_transcript(session, calls, worker, turn))
                        deferred.add(task)
                        task.add_done_callback(deferred.discard)
                    else:
                        await dispatch_calls(session, calls, worker, turn, received_worker_audio)
                if content and content.turn_complete:
                    worker.closed = True
                    worker.changed.set()
                    worker = WorkerTranscript()
                    turn += 1
                    received_worker_audio = False
                    await websocket.send_json({"type": "turn_complete"})
                if message.go_away:
                    await websocket.send_json({"type": "notice", "message": "Gemini will close this session soon. Reconnect at this stop if needed."})

    try:
        async with client_factory().aio as client:
            async with client.live.connect(model=settings["model"], config=live_config(stop, settings["model"])) as session:
                await websocket.send_json({"type": "ready", "model": settings["model"]})
                await session.send_realtime_input(
                    text="Give the short arrival briefing for this stop now. Do not call an action tool.",
                )
                tasks = [asyncio.create_task(to_gemini(session)), asyncio.create_task(from_gemini(session))]
                try:
                    done, _ = await asyncio.wait(tasks, return_when=asyncio.FIRST_COMPLETED)
                    for task in done:
                        task.result()
                finally:
                    tasks.extend(deferred)
                    for task in tasks:
                        task.cancel()
                    with CancelScope(shield=True):
                        await asyncio.gather(*tasks, return_exceptions=True)
    except WebSocketDisconnect:
        return
    except Exception as error:
        LOGGER.warning("Gemini Live connection ended (%s)", type(error).__name__)
        await websocket.send_json({
            "type": "error",
            "message": "Gemini Live disconnected. Check the server's credentials, model access, and network, then reconnect.",
        })
