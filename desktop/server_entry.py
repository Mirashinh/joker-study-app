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
from server.local import LocalSession, lock_data, private_directory


def main() -> None:
    support = Path(os.environ["JOKER_DESKTOP_SUPPORT"])
    resources = Path(os.environ["JOKER_DESKTOP_RESOURCES"])
    theme = support / "Theme"
    private_directory(support)
    private_directory(theme)
    private_directory(support / "Backups")
    cfg = Config(support / "Data", support / "Backups", None, theme, resources / "Theme")
    model = None

    def make_ai(store):
        nonlocal model
        model = BundledAI(store, resources)
        return model

    with lock_data(cfg.data_dir), socket.socket() as listener:
        listener.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
        try:
            listener.bind(("127.0.0.1", int(os.environ["JOKER_DESKTOP_PORT"])))
        except OSError:
            listener.bind(("127.0.0.1", 0))
        port = listener.getsockname()[1]
        session = LocalSession(port, cfg.data_dir)
        app = create_app(cfg, local_session=session, ai_factory=make_ai)
        server = uvicorn.Server(uvicorn.Config(
            app, log_level="warning", access_log=False, proxy_headers=False,
        ))

        def watch_parent():
            # EOF also arrives if the Mac shell is killed.
            sys.stdin.buffer.read()
            server.should_exit = True

        threading.Thread(target=watch_parent, daemon=True).start()
        listener.listen()
        print(f"JOKER_URL={session.launch_url(port)}", flush=True)
        try:
            server.run(sockets=[listener])
        finally:
            if model:
                model.close()


if __name__ == "__main__":
    os.umask(0o077)
    main()
