"""Start Joker Study app: python -m server [--no-browser]."""

import os
import socket
import sys
import threading
import webbrowser

import uvicorn

from .app import create_app
from .config import from_env
from .db import MigrationError
from .local import LocalSession, lock_data, private_directory


def main() -> int:
    os.umask(0o077)
    cfg, preferred_port, only = from_env()
    dev_port = int(os.environ["JOKER_DEV"]) if "JOKER_DEV" in os.environ else None
    try:
        with lock_data(cfg.data_dir), socket.socket() as listener:
            listener.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
            private_directory(cfg.backup_dir)
            try:
                listener.bind(("127.0.0.1", preferred_port))
            except OSError:
                if dev_port:
                    raise
                listener.bind(("127.0.0.1", 0))
            listener.listen()
            port = listener.getsockname()[1]
            session = LocalSession(port, cfg.data_dir, dev_port)
            app = create_app(cfg, only=only, local_session=session)
            url = session.launch_url(dev_port or port)
            if "--no-browser" in sys.argv:
                print(f"Open this private Joker Study link: {url}", flush=True)
            else:
                launch = threading.Timer(1, webbrowser.open, args=[url])
                launch.daemon = True
                launch.start()
            server = uvicorn.Server(uvicorn.Config(
                app, log_level="warning", access_log=False, proxy_headers=False,
            ))
            server.run(sockets=[listener])
    except (MigrationError, OSError, RuntimeError) as error:
        print(str(error), file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
