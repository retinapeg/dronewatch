#!/usr/bin/env bash
# Scripted demo: a fibre-optic drone that the site cameras hold well before the
# radar can see it. Starts the server and opens the operator view on that
# scenario. Press Play in the browser; the run is 75 s and identical every time.
#
#   ./demo.sh              # http://127.0.0.1:8000
#   PORT=8010 ./demo.sh    # if 8000 is taken
#
# Ctrl-C here stops the server this script started.
set -euo pipefail
cd "$(dirname "$0")"

PORT="${PORT:-8000}"
BASE="http://127.0.0.1:$PORT"
SCENARIO="fibre_camera_first"

# Ready means this exact scenario is being served, not just that the port
# answers: an older DroneWatch left running would answer but not know it.
ready() { curl -sf --max-time 10 -o /dev/null "$BASE/api/preview/tracks?name=$SCENARIO"; }

SERVER_PID=""
if ready; then
  echo "==> DroneWatch is already running on :$PORT, using it"
elif curl -s --max-time 3 -o /dev/null "$BASE/"; then
  echo "Port $PORT is taken by something that does not serve this scenario" >&2
  echo "(an older DroneWatch, or another app). Stop it, or run: PORT=8010 ./demo.sh" >&2
  exit 1
else
  if [ ! -x .venv/bin/uvicorn ]; then
    echo "No .venv here yet. Do the Quick start in README.md first." >&2
    exit 1
  fi
  echo "==> starting DroneWatch on $BASE"
  .venv/bin/uvicorn main:app --host 127.0.0.1 --port "$PORT" --log-level warning &
  SERVER_PID=$!
  trap 'kill "$SERVER_PID" 2>/dev/null || true' EXIT
  for _ in $(seq 1 60); do
    if ready; then break; fi
    if ! kill -0 "$SERVER_PID" 2>/dev/null; then
      echo "The server stopped while starting. Its error is above." >&2
      exit 1
    fi
    sleep 0.5
  done
  if ! ready; then
    echo "The server did not come up within 30 s." >&2
    exit 1
  fi
fi

URL="$BASE/preview?scenario=$SCENARIO"
echo "==> opening $URL"
if command -v open >/dev/null 2>&1; then
  open "$URL"
elif command -v xdg-open >/dev/null 2>&1; then
  xdg-open "$URL"
else
  echo "    open that address in a browser"
fi

if [ -n "$SERVER_PID" ]; then
  echo "==> press Play in the browser. Ctrl-C here stops the server."
  wait "$SERVER_PID"
fi
