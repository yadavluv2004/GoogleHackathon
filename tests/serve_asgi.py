"""Serve test requests from the Node harness without binding a network port."""

import base64
import json
import os
import sys
from pathlib import Path
from tempfile import TemporaryDirectory


def main():
    try:
        import uvloop
    except ImportError:
        pass
    else:
        uvloop.install()

    from fastapi.testclient import TestClient

    with TemporaryDirectory(prefix="pahunch-ui-test-") as directory:
        os.environ["PAHUNCH_DB"] = str(Path(directory) / "route.sqlite3")
        os.environ["PAHUNCH_ENTERPRISE_APP_URL"] = "https://example.com/pahunch-dummy"
        from pahunch.server import app

        with TestClient(app) as client:
            for line in sys.stdin:
                request = json.loads(line)
                response = client.request(request["method"], request["path"], json=request.get("body"))
                if response.headers.get("content-type") == "audio/wav":
                    data = {"audio": base64.b64encode(response.content).decode("ascii")}
                else:
                    data = {"text": response.text}
                print(json.dumps({"status": response.status_code, **data}), flush=True)


if __name__ == "__main__":
    main()
