#!/bin/zsh
# Double-click to start Joker Study app.
cd "${0:A:h}" || exit 1
export PATH="$PATH:/opt/homebrew/bin:/usr/local/bin"
fail() { echo "\n$1"; read -k1 "?Press any key to close."; exit 1; }

if [[ ! -x .venv/bin/python || requirements.txt -nt .venv/.installed ]]; then
  echo "Installing the server..."
  python3 -c 'import sys; sys.exit(sys.version_info < (3, 14))' 2>/dev/null || fail "Python 3.14 or later is required."
  [[ -x .venv/bin/python ]] || python3 -m venv .venv || fail "The Python environment could not be created."
  .venv/bin/pip install -q --disable-pip-version-check -r requirements.txt || fail "Installation failed."
  touch .venv/.installed
fi
if [[ ! -f web/dist/index.html || -n "$(find web/src web/index.html web/package.json -newer web/dist/index.html -print -quit)" ]]; then
  echo "Building the interface..."
  if [[ ! -d web/node_modules || web/package-lock.json -nt web/node_modules/.package-lock.json ]]; then
    npm --prefix web ci --silent || fail "Node.js is required, or the connection failed."
  fi
  npm --prefix web run build --silent || fail "The interface could not be built."
fi
.venv/bin/python -m server "$@" || fail "The app stopped."
