"""Run the Pahunch dummy-data verification with an isolated SQLite database."""

import argparse
import os
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--export", type=Path, help="save the demo run's Gemini Enterprise JSONL")
    args = parser.parse_args()
    workspace = Path(__file__).resolve().parent.parent
    os.chdir(workspace)
    sys.path.insert(0, str(workspace))
    try:
        import uvloop
    except ImportError:
        pass
    else:
        uvloop.install()

    with tempfile.TemporaryDirectory(prefix="pahunch-verify-") as directory:
        os.environ["PAHUNCH_DB"] = str(Path(directory) / "route.sqlite3")
        suite = unittest.defaultTestLoader.discover("tests")
        if not unittest.TextTestRunner(verbosity=2).run(suite).wasSuccessful():
            return 1
        command = ["node", "--experimental-vm-modules", "tests/worker_flow.mjs", sys.executable]
        if args.export:
            command.append(str(args.export.resolve()))
        try:
            result = subprocess.run(command, env={**os.environ, "PYTHONPATH": str(workspace)}, timeout=45)
        except (FileNotFoundError, subprocess.TimeoutExpired) as error:
            print(f"Client verification could not run: {error}", file=sys.stderr)
            return 2
    return result.returncode


if __name__ == "__main__":
    raise SystemExit(main())
