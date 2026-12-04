import json
import os
from pathlib import Path
from typing import Literal
from urllib.parse import urlsplit

from fastapi import FastAPI, HTTPException, Request, Response, WebSocket, WebSocketDisconnect
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

from .demo import QUICK_COMMANDS, rehearse
from .domain import RouteStore
from .live import bridge, live_settings
from .noise import filtered_demo
from .stops import DEMO_OUTSIDE, STOPS
from .supervisor import app_url, export_events

STATIC = Path(__file__).with_name("static")
COOKIE = "pahunch_run"


def recorded_voice_results():
    path = os.getenv("PAHUNCH_FIELD_REPORT")
    if not path:
        return None
    try:
        report = json.loads(Path(path).read_text(encoding="utf-8"))
        if report["mode"] != "field benchmark" or report["audio_profile"] != "street":
            return None
        languages = ("Hinglish", "Tanglish")
        percentages = ("otp_accuracy_pct", "amount_accuracy_pct", "payment_accuracy_pct", "joint_accuracy_pct")
        results = []
        for language in languages:
            row = report["summary"][language]
            count = row["extraction_cases"]
            values = {key: row[key] for key in percentages}
            if (row["synthetic_cases"] != 0 or type(count) is not int or count <= 0
                    or row["payment_labelled_cases"] != count
                    or any(type(value) not in (int, float) or not 0 <= value <= 100 for value in values.values())):
                return None
            results.append({"language": language, "cases": count, **values,
                            "target_met": row["accuracy_target_met"] is True})
        return results
    except (OSError, ValueError, KeyError, TypeError):
        return None


class Position(BaseModel):
    lat: float = Field(ge=-90, le=90, allow_inf_nan=False)
    lon: float = Field(ge=-180, le=180, allow_inf_nan=False)
    accuracy: float = Field(ge=0, le=100_000, allow_inf_nan=False)


class Utterance(BaseModel):
    stop_id: str = Field(min_length=1, max_length=30)
    text: str = Field(min_length=1, max_length=500)


class ApprovalPosition(Position):
    source: Literal["device", "simulated"]
    observed_at: float = Field(gt=0, allow_inf_nan=False)


class Confirmation(BaseModel):
    route_key: str = Field(pattern=r"^[0-9a-f]{24}$")
    stop_id: Literal["delivery", "kirana", "samples"]
    confirmation_id: str = Field(pattern=r"^[A-Za-z0-9_-]{12}$")


class QueuedConfirmation(Confirmation):
    queued_at: float = Field(gt=0, allow_inf_nan=False)
    position: ApprovalPosition


def create_app(store=None, live_bridge=bridge):
    store = store or RouteStore()
    app = FastAPI(title="Pahunch Prototype", docs_url=None, redoc_url=None, openapi_url=None)
    app.mount("/static", StaticFiles(directory=STATIC), name="static")

    def new_run(request, response):
        run_id = store.create_run()
        response.set_cookie(COOKIE, run_id, httponly=True, samesite="strict",
                            secure=request.url.scheme == "https", max_age=7 * 24 * 3600)
        return run_id

    def ensure_run(request):
        run_id = request.cookies.get(COOKIE)
        state = store.snapshot(run_id)
        if state is None:
            raise HTTPException(409, "Load the route before sending commands.")
        return run_id, state

    @app.get("/", include_in_schema=False)
    def index():
        return FileResponse(STATIC / "index.html")

    @app.get("/sw.js", include_in_schema=False)
    def service_worker():
        return FileResponse(STATIC / "sw.js", media_type="text/javascript", headers={"Cache-Control": "no-cache"})

    @app.get("/api/voice-sample/{language}")
    def voice_sample(language: Literal["Hinglish", "Tanglish"], audio_profile: Literal["street", "standard"] = "standard"):
        path = STATIC / "voice" / f"{language.lower()}.wav"
        if audio_profile == "street":
            return Response(filtered_demo(path), media_type="audio/wav")
        return FileResponse(path, media_type="audio/wav")

    @app.get("/api/route")
    def route(request: Request, response: Response):
        response.headers["Cache-Control"] = "no-store"
        run_id = request.cookies.get(COOKIE)
        state = store.snapshot(run_id)
        if state is None:
            state = store.snapshot(new_run(request, response))
        return {"route": state, "live": live_settings(), "commands": QUICK_COMMANDS, "enterprise_url": app_url(),
                "voice_results": recorded_voice_results()}

    @app.post("/api/reset")
    def reset(request: Request, response: Response):
        response.headers["Cache-Control"] = "no-store"
        return store.snapshot(new_run(request, response))

    @app.post("/api/simulate/{stop_id}")
    def simulate(request: Request, stop_id: str):
        run_id, _ = ensure_run(request)
        if stop_id == "outside":
            lat, lon = DEMO_OUTSIDE
        elif stop_id in STOPS:
            lat, lon = STOPS[stop_id]["lat"], STOPS[stop_id]["lon"]
        else:
            raise HTTPException(404, "Unknown stop.")
        return store.update_location(run_id, lat, lon, 5, "simulated")

    @app.post("/api/location")
    def location(request: Request, position: Position):
        run_id, _ = ensure_run(request)
        return store.update_location(run_id, position.lat, position.lon, position.accuracy, "device")

    @app.post("/api/rehearse")
    def demo(request: Request, utterance: Utterance):
        run_id, state = ensure_run(request)
        if state["active_stop"] != utterance.stop_id:
            raise HTTPException(409, "Arrive inside the selected stop before rehearsing.")
        result = rehearse(store, run_id, utterance.stop_id, utterance.text)
        result.pop("confirmation_id", None)
        return {"result": result, "route": store.snapshot(run_id)}

    @app.post("/api/queue/replay")
    def replay(request: Request, query: QueuedConfirmation):
        run_id, _ = ensure_run(request)
        result = store.approve_preview(run_id, **query.model_dump())
        return {"result": result, "route": store.snapshot(run_id)}

    @app.post("/api/approve")
    def approve(request: Request, query: Confirmation):
        run_id, _ = ensure_run(request)
        result = store.approve_preview(run_id, **query.model_dump())
        return {"result": result, "route": store.snapshot(run_id)}

    @app.get("/api/supervisor/export")
    def export(request: Request):
        _, state = ensure_run(request)
        records = (json.dumps(event, ensure_ascii=False) + "\n" for event in export_events(state))
        return Response("".join(records), media_type="application/x-ndjson", headers={
            "Content-Disposition": 'attachment; filename="pahunch-supervisor.jsonl"',
            "Cache-Control": "no-store",
        })

    @app.websocket("/api/live/{stop_id}")
    async def live(websocket: WebSocket, stop_id: str, language: Literal["Hinglish", "Tanglish"] | None = None,
                   audio_profile: Literal["street", "standard"] = "street"):
        origin = websocket.headers.get("origin")
        if origin and urlsplit(origin).netloc != websocket.headers.get("host"):
            await websocket.close(code=1008)
            return
        await websocket.accept()
        run_id = websocket.cookies.get(COOKIE)
        state = store.snapshot(run_id)
        if state is None or stop_id != state["active_stop"]:
            await websocket.send_json({"type": "error", "message": "Arrive at the selected stop before connecting."})
        elif not live_settings()["available"]:
            await websocket.send_json({"type": "error", "message": "Configure Gemini credentials on the server to use live audio."})
        else:
            stop = next(item for item in state["stops"] if item["id"] == stop_id)
            stop = {**stop, "language": language or stop["language"], "audio_profile": audio_profile}
            try:
                await live_bridge(websocket, store, run_id, stop)
            except WebSocketDisconnect:
                return
        try:
            await websocket.close()
        except (RuntimeError, WebSocketDisconnect):
            pass

    return app


app = create_app()
