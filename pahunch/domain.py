import json
import math
import os
import re
import sqlite3
import time
from contextlib import contextmanager
from datetime import datetime, timezone
from hashlib import sha256
from pathlib import Path
from secrets import token_urlsafe

from .stops import DEMO_OTP, DEMO_OUTSIDE, GEOFENCE_METERS, GPS_MAX_AGE, STOPS
from .voice import DELIVERY_CLARIFICATIONS

SCHEMA = """
PRAGMA foreign_keys = ON;
CREATE TABLE IF NOT EXISTS runs (
    id TEXT PRIMARY KEY, lat REAL NOT NULL, lon REAL NOT NULL, accuracy REAL NOT NULL,
    source TEXT NOT NULL, seen_at REAL NOT NULL
);
CREATE TABLE IF NOT EXISTS visits (
    run_id TEXT NOT NULL REFERENCES runs(id), stop_id TEXT NOT NULL,
    state TEXT NOT NULL DEFAULT 'pending', arrived_at REAL, finished_at REAL,
    otp_sent INTEGER NOT NULL DEFAULT 0, otp_attempts INTEGER NOT NULL DEFAULT 0,
    proposal TEXT, result TEXT, PRIMARY KEY (run_id, stop_id)
);
CREATE TABLE IF NOT EXISTS events (
    id INTEGER PRIMARY KEY AUTOINCREMENT, run_id TEXT NOT NULL REFERENCES runs(id),
    stop_id TEXT NOT NULL, action TEXT NOT NULL, details TEXT NOT NULL,
    lat REAL NOT NULL, lon REAL NOT NULL, distance REAL NOT NULL,
    source TEXT NOT NULL, channel TEXT NOT NULL, created_at REAL NOT NULL
);
"""


class Rejected(Exception):
    """An action the prototype can explain to the worker."""


class RouteStore:
    def __init__(self, path=None):
        self.path = Path(path or os.getenv("PAHUNCH_DB", "instance/pahunch.sqlite3"))
        self.path.parent.mkdir(parents=True, exist_ok=True)
        with self.transaction() as db:
            db.executescript(SCHEMA)

    @contextmanager
    def transaction(self, *, write=False):
        db = sqlite3.connect(self.path, timeout=5)
        db.row_factory = sqlite3.Row
        try:
            db.execute("PRAGMA foreign_keys = ON")
            if write:
                db.execute("BEGIN IMMEDIATE")
            with db:
                yield db
        finally:
            db.close()

    def create_run(self):
        run_id = token_urlsafe(24)
        with self.transaction(write=True) as db:
            db.execute("INSERT INTO runs VALUES (?, ?, ?, ?, ?, ?)",
                       (run_id, *DEMO_OUTSIDE, 5, "simulated", time.time()))
            db.executemany(
                "INSERT INTO visits (run_id, stop_id) VALUES (?, ?)",
                [(run_id, stop_id) for stop_id in STOPS],
            )
        return run_id

    def snapshot(self, run_id):
        if not run_id:
            return None
        with self.transaction() as db:
            db.execute("BEGIN")
            if self._run(db, run_id) is None:
                return None
            return self._snapshot(db, run_id)

    def update_location(self, run_id, lat, lon, accuracy, source):
        with self.transaction(write=True) as db:
            db.execute(
                "UPDATE runs SET lat=?, lon=?, accuracy=?, source=?, seen_at=? WHERE id=?",
                (lat, lon, accuracy, source, time.time(), run_id),
            )
            run = self._run(db, run_id)
            active, _ = self._active(run)
            db.execute(
                "UPDATE visits SET proposal=NULL WHERE run_id=? AND stop_id<>?",
                (run_id, active or ""),
            )
            if active:
                db.execute(
                    "UPDATE visits SET arrived_at=COALESCE(arrived_at, ?) WHERE run_id=? AND stop_id=?",
                    (time.time(), run_id, active),
                )
            return self._snapshot(db, run_id)

    def pending_id(self, run_id, stop_id, actor):
        with self.transaction() as db:
            visit = db.execute("SELECT proposal FROM visits WHERE run_id=? AND stop_id=?",
                               (run_id, stop_id)).fetchone()
            pending = json.loads(visit["proposal"]) if visit and visit["proposal"] else None
            return pending["id"] if pending and pending["actor"] == actor else None

    def perform(self, run_id, stop_id, name, args, *, actor, turn, transcript_issue=None):
        args = dict(args)
        channel = "gemini" if actor.startswith("live:") else "simulation"
        with self.transaction(write=True) as db:
            run = self._run(db, run_id)
            active, distances = self._active(run)
            if active != stop_id or not active:
                return failure("Geofence check failed. Arrive inside the active stop with a fresh GPS fix.")
            stop = STOPS[active]
            visit = db.execute(
                "SELECT * FROM visits WHERE run_id=? AND stop_id=?", (run_id, active)
            ).fetchone()

            if name == "stop_status":
                return success("Loaded the current stop.", stop=self._public_stop(stop, visit))
            if name == "discard_preview":
                self._clear(db, run_id, active)
                return success("Cancelled the pending update.")
            if visit["state"] != "pending":
                if name == "confirm_update":
                    result = json.loads(visit["result"])
                    if result["id"] == args.get("confirmation_id") and result["actor"] == actor:
                        message = "This update was already saved."
                        return success(message, committed=False, details=result["data"])
                return failure("This stop is already closed.")

            if active == "delivery" and (name == "clarify_delivery" or (name == "preview_delivery" and transcript_issue)):
                reason = transcript_issue or args.get("reason")
                if not isinstance(reason, str) or reason not in DELIVERY_CLARIFICATIONS:
                    return failure("Please repeat the payment details.")
                self._clear(db, run_id, active)
                return {**failure(DELIVERY_CLARIFICATIONS[reason]), "needs_clarification": True}

            if name == "send_delivery_otp":
                if active != "delivery":
                    return failure("This stop has no delivery code.")
                if visit["otp_sent"]:
                    return success("The code is already in the mock SMS outbox.", committed=False)
                db.execute("UPDATE visits SET otp_sent=1 WHERE run_id=? AND stop_id=?", (run_id, active))
                self._event(db, run, stop, distances[active], channel, "otp.sent", {
                    "recipient": stop["name"], "transport": "mock_sms",
                })
                return success("OTP sent to the customer through mock SMS.", committed=True)

            if name == "confirm_update":
                pending = json.loads(visit["proposal"] or "null")
                if not pending or pending["id"] != args.get("confirmation_id") or pending["actor"] != actor:
                    return failure("There is no matching update to confirm. Read back a new preview.")
                if pending["turn"] == turn:
                    return failure("Read back the preview and wait for the worker's explicit approval in a new turn.")
                return self._commit(db, run, stop, distances[active], channel, pending)

            previews = {
                "preview_delivery": ("delivery", self._delivery),
                "preview_kirana": ("kirana", self._kirana),
                "preview_samples": ("samples", self._samples),
                "preview_exception": (active, self._exception),
            }
            preview = previews.get(name)
            if not preview or preview[0] != active:
                return failure("This action is unavailable at the current stop.")
            previous = json.loads(visit["proposal"] or "null")
            self._clear(db, run_id, active)
            try:
                data, actions, summary, state = preview[1](db, run, stop, visit, args, previous, actor)
            except Rejected as problem:
                return failure(str(problem))
            pending = {
                "id": token_urlsafe(9), "actor": actor, "turn": turn, "data": data,
                "state": state, "actions": actions, "summary": summary,
            }
            db.execute(
                "UPDATE visits SET proposal=? WHERE run_id=? AND stop_id=?",
                (json.dumps(pending), run_id, active),
            )
            return success(summary, needs_confirmation=True, confirmation_id=pending["id"], details=data)

    def approve_preview(self, run_id, route_key, stop_id, confirmation_id, *, queued_at=None, position=None):
        with self.transaction(write=True) as db:
            run = self._run(db, run_id)
            if run is None or route_key != self._route_key(run_id):
                return {"status": "rejected", "message": "This approval belongs to a different route session."}
            visit = db.execute(
                "SELECT * FROM visits WHERE run_id=? AND stop_id=?", (run_id, stop_id)
            ).fetchone()
            saved = json.loads(visit["result"] or "null")
            if saved and saved["id"] == confirmation_id:
                return {"status": "synced", "message": "This update was already saved."}

            active, distances = self._active(run)
            if active != stop_id or (position and (run["source"] != position["source"]
                    or (run["source"] == "device" and run["seen_at"] < queued_at))):
                return {"status": "waiting", "message": "Return to the original stop with a fresh location fix."}
            if position and (
                not 0 <= queued_at - position["observed_at"] <= GPS_MAX_AGE
                or queued_at > time.time() + GPS_MAX_AGE
                or self._active({**position, "seen_at": position["observed_at"]}, at=queued_at)[0] != stop_id
            ):
                return {"status": "rejected", "message": "The approval needs a fresh fix from inside the stop."}
            pending = json.loads(visit["proposal"] or "null")
            if not pending or pending["id"] != confirmation_id:
                return {"status": "rejected", "message": "This preview changed. Review and confirm a new update."}
            channel = "offline" if position else "manual"
            result = self._commit(db, run, STOPS[stop_id], distances[stop_id], channel, pending)
            return {"status": "synced", "message": result["message"]}

    def _commit(self, db, run, stop, distance, channel, pending):
        result = {"id": pending["id"], "actor": pending["actor"], "data": pending["data"]}
        db.execute(
            "UPDATE visits SET state=?, finished_at=?, proposal=NULL, result=? WHERE run_id=? AND stop_id=?",
            (pending["state"], time.time(), json.dumps(result), run["id"], stop["id"]),
        )
        for action in pending["actions"]:
            self._event(db, run, stop, distance, channel, action, result["data"])
        messages = {
            "delivery": "Delivery saved. Payment recorded and proof of delivery logged.",
            "kirana": "Invoice adjustment and follow-up order saved.",
            "samples": "Sample barcodes linked and the mock lab record updated.",
        }
        message = "Exception saved for dispatch." if pending["state"] == "exception" else messages[stop["id"]]
        return success(message, committed=True, details=result["data"])

    def _delivery(self, db, run, stop, visit, args, previous, actor):
        payment = args.get("payment")
        if payment not in ("cash", "upi"):
            raise Rejected("Did the customer pay cash or UPI?")
        verified_preview = (previous and previous["actor"] == actor
                            and previous["data"].get("otp_verified") is True)
        amount = args.get("amount")
        if amount is None:
            method_only = (args.get("method_correction") is True and verified_preview
                           and payment != previous["data"]["payment"])
            if not method_only:
                raise Rejected(DELIVERY_CLARIFICATIONS["amount_unclear"])
            amount = previous["data"]["amount"]
        if type(amount) is not int or amount != stop["amount"]:
            raise Rejected(f"The full amount due is ₹{stop['amount']}. Check the amount before completing.")
        otp = args.get("otp")
        if not visit["otp_sent"]:
            raise Rejected("Send the delivery OTP before verifying it.")
        if visit["otp_attempts"] >= 5:
            raise Rejected("Too many invalid codes. Report an exception to dispatch.")
        if otp is None and not verified_preview:
            raise Rejected(DELIVERY_CLARIFICATIONS["otp_unclear"])
        if otp is not None and (not isinstance(otp, str) or not re.fullmatch(r"[0-9]{4}", otp)):
            raise Rejected(DELIVERY_CLARIFICATIONS["otp_unclear"])
        if otp is not None and otp != DEMO_OTP:
            db.execute("UPDATE visits SET otp_attempts=otp_attempts+1 WHERE run_id=? AND stop_id=?",
                       (run["id"], stop["id"]))
            raise Rejected("That code did not match. Please check the customer's OTP.")
        data = {"otp_verified": True, "payment": payment, "amount": amount}
        return data, ("otp.verified", "cash.recorded" if payment == "cash" else "upi.reported",
                      "order.delivered"), f"OTP verified. Record ₹{stop['amount']} by {payment.upper()} and complete delivery?", "done"

    def _kirana(self, db, run, stop, visit, args, previous, actor):
        missing = args.get("missing_biscuit_cartons")
        order = args.get("next_oil_cartons")
        if type(missing) is not int or not 0 <= missing <= stop["biscuit_cartons"]:
            raise Rejected("Confirm the number of missing biscuit cartons, from 0 to 12.")
        if type(order) is not int or not 0 <= order <= 100:
            raise Rejected("Confirm how many oil cartons to order next week, from 0 to 100.")
        credit = missing * stop["biscuit_carton_price"]
        adjusted = stop["amount"] - credit
        data = {
            "missing_biscuit_cartons": missing,
            "invoice_credit": credit,
            "adjusted_invoice": adjusted,
            "next_oil_cartons": order,
        }
        actions = ["drop.completed"]
        if missing:
            actions.append("invoice.adjusted")
        if order:
            actions.append("future_order.created")
        summary = (f"{missing} biscuit cartons short. Invoice becomes ₹{adjusted:,}. "
                   f"{order} oil cartons for next week. Confirm the drop?")
        return data, actions, summary, "done"

    def _samples(self, db, run, stop, visit, args, previous, actor):
        if args.get("identity_confirmed") is not True or args.get("fasting_confirmed") is not True:
            raise Rejected("Confirm the patient identity and fasting status before logging samples.")
        codes = args.get("barcodes")
        if (
            not isinstance(codes, list)
            or len(codes) != stop["tube_count"]
            or any(not isinstance(code, str) or not re.fullmatch(r"[0-9]{4,12}", code) for code in codes)
            or len(set(codes)) != len(codes)
        ):
            raise Rejected("Read three distinct numeric tube barcodes.")
        data = {"identity_confirmed": True, "fasting_confirmed": True, "barcodes": codes}
        return data, ("lims.updated",), f"Identity and fasting confirmed. Link tubes {', '.join(codes)} to this visit?", "done"

    def _exception(self, db, run, stop, visit, args, previous, actor):
        reason = args.get("reason")
        labels = {
            "unavailable": "Customer or patient unavailable",
            "damaged": "Goods damaged",
            "reschedule": "Rescheduling requested",
        }
        if not isinstance(reason, str) or reason not in labels:
            raise Rejected("Choose unavailable, damaged, or reschedule.")
        return {"reason": labels[reason]}, ("stop.exception_reported",), f"Log “{labels[reason]}” for dispatch?", "exception"

    @staticmethod
    def _clear(db, run_id, stop_id):
        db.execute("UPDATE visits SET proposal=NULL WHERE run_id=? AND stop_id=?", (run_id, stop_id))

    @staticmethod
    def _run(db, run_id):
        return db.execute("SELECT * FROM runs WHERE id=?", (run_id,)).fetchone()

    @staticmethod
    def _active(run, *, at=None):
        if run is None:
            return None, {}
        distances = {
            stop_id: distance_meters(run["lat"], run["lon"], stop["lat"], stop["lon"])
            for stop_id, stop in STOPS.items()
        }
        eligible = [
            stop_id for stop_id, distance in distances.items()
            if distance + run["accuracy"] <= GEOFENCE_METERS
        ]
        fresh = run["source"] == "simulated" or (at if at is not None else time.time()) - run["seen_at"] <= GPS_MAX_AGE
        return (eligible[0] if fresh and len(eligible) == 1 else None), distances

    @staticmethod
    def _public_stop(stop, visit):
        public = dict(stop)
        result = json.loads(visit["result"] or "null")
        public.update(state=visit["state"], otp_sent=bool(visit["otp_sent"]),
                      result=result["data"] if result else None)
        return public

    def _snapshot(self, db, run_id):
        run = self._run(db, run_id)
        active, distances = self._active(run)
        visits = db.execute("SELECT * FROM visits WHERE run_id=?", (run_id,)).fetchall()
        by_stop = {visit["stop_id"]: visit for visit in visits}
        stops = [self._public_stop(stop, by_stop[stop_id]) for stop_id, stop in STOPS.items()]
        events = []
        rows = db.execute("SELECT * FROM events WHERE run_id=? ORDER BY id DESC", (run_id,)).fetchall()
        for row in rows:
            event = dict(row)
            del event["run_id"]
            event["details"] = json.loads(event["details"])
            event["created_at"] = datetime.fromtimestamp(event["created_at"], timezone.utc).isoformat()
            events.append(event)
        done = [visit for visit in visits if visit["state"] == "done"]
        pending = json.loads(by_stop[active]["proposal"] or "null") if active else None
        return {
            "route_key": self._route_key(run_id),
            "geofence_meters": GEOFENCE_METERS,
            "gps_max_age_seconds": GPS_MAX_AGE,
            "stops": stops, "active_stop": active, "distances": {
                stop_id: round(distance) for stop_id, distance in distances.items()
            },
            "position": {key: run[key] for key in ("lat", "lon", "accuracy", "source")},
            "events": events,
            "metrics": {
                "completed": len(done),
                "exceptions": sum(visit["state"] == "exception" for visit in visits),
                "actions": len(events),
                "stop_seconds": [
                    round(max(0, visit["finished_at"] - visit["arrived_at"])) for visit in done
                ],
            },
            "preview": pending["summary"] if pending else None,
            "preview_id": pending["id"] if pending else None,
            "mock_customer_otp": (
                DEMO_OTP if active == "delivery" and by_stop[active]["otp_sent"]
                and by_stop[active]["state"] == "pending" else None
            ),
        }

    @staticmethod
    def _route_key(run_id):
        return sha256(run_id.encode()).hexdigest()[:24]

    @staticmethod
    def _event(db, run, stop, distance, channel, action, details):
        db.execute(
            """INSERT INTO events
               (run_id, stop_id, action, details, lat, lon, distance, source, channel, created_at)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)""",
            (run["id"], stop["id"], action, json.dumps(details), run["lat"], run["lon"],
             round(distance, 1), run["source"], channel, time.time()),
        )


def success(message, **values):
    return {"ok": True, "message": message, **values}


def failure(message):
    return {"ok": False, "message": message}


def distance_meters(lat1, lon1, lat2, lon2):
    delta_lat, delta_lon = math.radians(lat2 - lat1), math.radians(lon2 - lon1)
    a = (
        math.sin(delta_lat / 2) ** 2
        + math.cos(math.radians(lat1)) * math.cos(math.radians(lat2)) * math.sin(delta_lon / 2) ** 2
    )
    return 6_371_000 * 2 * math.asin(math.sqrt(min(1, a)))
