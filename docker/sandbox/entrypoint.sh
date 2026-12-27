#!/usr/bin/env sh
set -eu

mkdir -p /workspace /workspace/data /tmp/.vite

# Bind pre-warmed dependencies without copying node_modules per project
if [ -e /workspace/node_modules ] && [ ! -L /workspace/node_modules ]; then
  rm -rf /workspace/node_modules
fi
ln -sfn /opt/sandbox-deps/node_modules /workspace/node_modules

export PATH="/opt/sandbox-deps/node_modules/.bin:${PATH}"
RUNTIME_MODE="${ATOMS_RUNTIME_MODE:-dev}"

cd /workspace

# ============================================================
# Production Mode (Independent Published Container, Scale-to-Zero)
# Does NOT run Vite — runs a single lightweight Node/Hono process (~45-70MB)
# ============================================================
if [ "${RUNTIME_MODE}" = "prod" ]; then
  export NODE_ENV="production"
  export PORT="${PORT:-3000}"
  export HOST="${HOST:-0.0.0.0}"
  export SERVE_STATIC_DIR="${SERVE_STATIC_DIR:-/workspace/dist}"
  export NODE_OPTIONS="${NODE_OPTIONS:---max-old-space-size=160}"

  if [ -f /workspace/server/index.ts ]; then
    echo "[sandbox-entrypoint] Starting production Hono server (port ${PORT})..."
    exec node --no-warnings /opt/sandbox-deps/node_modules/tsx/dist/cli.mjs /workspace/server/index.ts
  else
    echo "[sandbox-entrypoint] Starting lightweight production static server (port ${PORT})..."
    exec node --no-warnings /usr/local/lib/atoms-static-server.mjs
  fi
fi

# ============================================================
# Development Mode (Interactive Workspace Container)
# ============================================================
export NODE_ENV="development"
export NODE_OPTIONS="${NODE_OPTIONS:---max-old-space-size=256}"

# Legacy container projects without server/index.ts: run Vite only (100% backward compatible)
if [ ! -f /workspace/server/index.ts ]; then
  echo "[sandbox-entrypoint] Legacy frontend-only project detected; starting Vite on :5173..."
  exec /opt/sandbox-deps/node_modules/.bin/vite --host 0.0.0.0 --port 5173 --strictPort --config /workspace/vite.config.ts
fi

echo "[sandbox-entrypoint] Full-stack container detected; starting Hono API (:3000) + Vite (:5173)..."

STOPPING=0
API_PID=""
VITE_PID=""

start_api() {
  PORT=3000 HOST=127.0.0.1 NODE_OPTIONS="--max-old-space-size=128" \
    node --no-warnings /opt/sandbox-deps/node_modules/tsx/dist/cli.mjs watch --clear-screen=false /workspace/server/index.ts &
  API_PID=$!
}

cleanup() {
  STOPPING=1
  if [ -n "${API_PID}" ]; then
    kill -TERM "${API_PID}" 2>/dev/null || true
  fi
  if [ -n "${VITE_PID}" ]; then
    kill -TERM "${VITE_PID}" 2>/dev/null || true
  fi
  wait 2>/dev/null || true
  exit 0
}

trap cleanup INT TERM

start_api

NODE_OPTIONS="--max-old-space-size=256" \
  /opt/sandbox-deps/node_modules/.bin/vite --host 0.0.0.0 --port 5173 --strictPort --config /workspace/vite.config.ts &
VITE_PID=$!

# Supervise both processes: if Vite exits, exit container; if API dies unexpectedly, restart it
while [ "${STOPPING}" -eq 0 ]; do
  if ! kill -0 "${VITE_PID}" 2>/dev/null; then
    wait "${VITE_PID}" || EXIT_CODE=$?
    EXIT_CODE="${EXIT_CODE:-1}"
    echo "[sandbox-entrypoint] Vite exited with code ${EXIT_CODE}, shutting down API..."
    if [ -n "${API_PID}" ]; then
      kill -TERM "${API_PID}" 2>/dev/null || true
    fi
    exit "${EXIT_CODE}"
  fi

  if [ -n "${API_PID}" ] && ! kill -0 "${API_PID}" 2>/dev/null; then
    echo "[sandbox-entrypoint] Backend API watcher exited unexpectedly; restarting in 2s..."
    sleep 2
    if [ "${STOPPING}" -eq 0 ]; then
      start_api
    fi
  fi

  sleep 1
done
