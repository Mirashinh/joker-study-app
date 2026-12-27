"""Entry point for the embedded server. The Mac shell provides a local session key."""

import os
import socket
import sys
import threading
from pathlib import Path

import uvicorn

from server.app import create_app
from server.config import Config
from server.desktop_ai import BundledAI


def main() -> None:
    support = Path(os.environ["JOKER_DESKTOP_SUPPORT"])
    session = os.environ.pop("JOKER_DESKTOP_SESSION")
    resources = Path(os.environ["JOKER_DESKTOP_RESOURCES"])
    theme = support / "Theme"
    theme.mkdir(mode=0o700, parents=True, exist_ok=True)
    cfg = Config(support / "Data", support / "Backups", None, theme, resources / "Theme")
    model = None

    def make_ai(store):
        nonlocal model
        model = BundledAI(store, resources)
        return model

    with socket.socket() as listener:
        try:
            listener.bind(("127.0.0.1", int(os.environ["JOKER_DESKTOP_PORT"])))
        except OSError:
            listener.bind(("127.0.0.1", 0))
        app = create_app(cfg, desktop_session=session, ai_factory=make_ai)
        server = uvicorn.Server(uvicorn.Config(app, log_level="warning", access_log=False))

        def watch_parent():
            # EOF also arrives if the Mac shell is killed.
            sys.stdin.buffer.read()
            server.should_exit = True

        threading.Thread(target=watch_parent, daemon=True).start()
        listener.listen()
        print(f"JOKER_PORT={listener.getsockname()[1]}", flush=True)
        try:
            server.run(sockets=[listener])
        finally:
            if model:
                model.close()


if __name__ == "__main__":
    os.umask(0o077)
    main()
