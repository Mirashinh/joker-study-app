"""Start Joker Study app: python -m server [--no-browser]"""
import json
import os
import socket
import sys
import threading
import urllib.request
import webbrowser

import uvicorn

from .app import create_app
from .config import from_env
from .db import MigrationError

CFG, PORT, ONLY = from_env()
URL = f"http://127.0.0.1:{PORT}"


def already_running() -> bool:
    try:
        with urllib.request.urlopen(f"{URL}/api/health", timeout=2) as r:
            return json.load(r).get("app") == "joker-study"
    except (OSError, ValueError):
        return False


def main() -> int:
    show = "--no-browser" not in sys.argv
    sock = socket.socket()
    sock.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
    try:
        sock.bind(("127.0.0.1", PORT))
    except OSError:
        if already_running():
            print("Joker Study app is already open.")
            if show:
                webbrowser.open(URL)
            return 0
        print(f"Port {PORT} is used by another program. Close it, then start the app again.")
        return 1
    dev_port = os.environ.get("JOKER_DEV")
    dev = (f"http://localhost:{dev_port}", f"http://127.0.0.1:{dev_port}") if dev_port else ()
    try:
        app = create_app(CFG, dev_origins=dev, only=ONLY)
    except MigrationError as e:
        print(f"Could not open your data: {e}\nNothing was changed.")
        return 1
    if show:
        threading.Timer(1, webbrowser.open, [URL]).start()
    print(f"Joker Study app: {URL}\nKeep this window open. Press Ctrl+C to stop.")
    uvicorn.Server(uvicorn.Config(app, log_level="warning")).run(sockets=[sock])
    return 0


if __name__ == "__main__":
    sys.exit(main())
