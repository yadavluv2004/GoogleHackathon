"""Export and publish synthetic route events to a Gemini Enterprise data store."""

import argparse
import json
import os
import re
import sys
from pathlib import Path
from urllib.parse import urlsplit

from dotenv import load_dotenv
from google.auth import default
from google.auth.exceptions import GoogleAuthError
from google.auth.transport.requests import AuthorizedSession
from requests import RequestException

EVENT_FIELDS = {
    "id", "title", "stop_ref", "action", "channel", "geofence_source", "recorded_at", "synthetic",
}
DETAIL_FIELDS = {
    "amount", "payment", "otp_verified", "adjusted_invoice", "invoice_credit",
    "missing_biscuit_cartons", "next_oil_cartons", "reason", "sample_count",
}
DATA_STORE = re.compile(r"projects/[a-zA-Z0-9_-]+/locations/(global|us|eu)/"
                        r"collections/default_collection/dataStores/[a-zA-Z0-9_-]+")
SCOPE = "https://www.googleapis.com/auth/cloud-platform"


def app_url():
    value = os.getenv("PAHUNCH_ENTERPRISE_APP_URL", "").strip()
    try:
        url = urlsplit(value)
        if url.scheme == "https" and url.hostname and not url.username and not url.password:
            return value
    except ValueError:
        pass
    return None


def export_events(state):
    titles = {stop["id"]: stop["ref"] for stop in state["stops"]}
    for event in reversed(state["events"]):
        data = event["details"]
        details = {key: data[key] for key in DETAIL_FIELDS if key in data}
        if "barcodes" in data:
            details["sample_count"] = len(data["barcodes"])
        title = event["action"].replace(".", " ").replace("_", " ").capitalize()
        yield {
            "id": f"{state['route_key']}-{event['id']}",
            "title": f"{titles[event['stop_id']]} · {title}",
            "stop_ref": titles[event["stop_id"]],
            "action": event["action"],
            "channel": event["channel"],
            "geofence_source": event["source"],
            "recorded_at": event["created_at"],
            "synthetic": True,
            **details,
        }


def read_export(path):
    rows = []
    seen = set()
    for line, value in enumerate(path.read_text(encoding="utf-8").splitlines(), 1):
        if not value.strip():
            continue
        row = json.loads(value)
        if (not isinstance(row, dict) or not EVENT_FIELDS <= row.keys()
                or row["synthetic"] is not True or row.keys() - EVENT_FIELDS - DETAIL_FIELDS
                or not isinstance(row["id"], str) or not re.fullmatch(r"[0-9a-f]{24}-[1-9][0-9]*", row["id"])
                or any(type(item) not in (str, int, bool) for item in row.values())):
            raise ValueError(f"Line {line} is not a Pahunch synthetic supervisor event.")
        if row["id"] in seen:
            raise ValueError(f"Line {line} repeats a document ID.")
        seen.add(row["id"])
        rows.append(row)
    if not rows:
        raise ValueError("The export contains no saved actions.")
    return rows


def document_requests(resource, events):
    match = DATA_STORE.fullmatch(resource)
    if not match:
        raise ValueError("Set PAHUNCH_ENTERPRISE_DATA_STORE to a full global, us, or eu data store resource name.")
    location = match[1]
    prefix = "" if location == "global" else f"{location}-"
    endpoint = f"https://{prefix}discoveryengine.googleapis.com/v1"
    for event in events:
        name = f"{resource}/branches/default_branch/documents/{event['id']}"
        yield f"{endpoint}/{name}", {"name": name, "id": event["id"], "structData": event}


def publish(session, documents):
    for url, document in documents:
        try:
            response = session.patch(url, params={"allowMissing": "true", "updateMask": "structData"},
                                     json=document, timeout=15)
            response.raise_for_status()
        except RequestException as error:
            response = error.response
            message = f"HTTP {response.status_code}" if response is not None else type(error).__name__
            raise RuntimeError(f"Publishing stopped at {document['id']} ({message}). Fix the issue and rerun the export.") from error


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("export", type=Path, help="JSONL downloaded from Supervisor console")
    parser.add_argument("--env-file", type=Path)
    parser.add_argument("--data-store", help="override PAHUNCH_ENTERPRISE_DATA_STORE")
    parser.add_argument("--dry-run", action="store_true", help="validate the export and target without contacting Google")
    args = parser.parse_args()
    try:
        if args.env_file:
            if not args.env_file.is_file():
                raise ValueError(f"Configuration file not found: {args.env_file}")
            load_dotenv(args.env_file)
        resource = args.data_store or os.getenv("PAHUNCH_ENTERPRISE_DATA_STORE", "")
        documents = list(document_requests(resource, read_export(args.export)))
        if not args.dry_run:
            credentials, _ = default(scopes=[SCOPE])
            with AuthorizedSession(credentials) as session:
                publish(session, documents)
        action = "Validated" if args.dry_run else "Published"
        print(f"{action} {len(documents)} synthetic events for {resource}.")
    except (OSError, ValueError, RuntimeError, GoogleAuthError) as error:
        print(error, file=sys.stderr)
        return 2
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
