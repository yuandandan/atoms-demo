#!/usr/bin/env sh
set -eu

WORKSPACE_DIR="/opt/sandbox/workspace"
BASE_BIN="/opt/sandbox/node_modules/.bin"

mkdir -p "${WORKSPACE_DIR}" "${WORKSPACE_DIR}/data" /tmp/.vite /tmp/.npm

# Remove legacy node_modules symlink from v1 layout so project-local incremental packages
# live in /opt/sandbox/workspace/node_modules while pre-warmed base deps resolve from parent /opt/sandbox/node_modules
if [ -L "${WORKSPACE_DIR}/node_modules" ]; then
  rm -f "${WORKSPACE_DIR}/node_modules"
fi

export PATH="${WORKSPACE_DIR}/node_modules/.bin:${BASE_BIN}:${PATH}"
RUNTIME_MODE="${ATOMS_RUNTIME_MODE:-dev}"

cd "${WORKSPACE_DIR}"

# Self-heal project-specific extra dependencies if package.json declares them but local node_modules is missing
if [ -f "${WORKSPACE_DIR}/package.json" ] && [ ! -d "${WORKSPACE_DIR}/node_modules" ]; then
  HAS_EXTRA_DEPS="$(node --input-type=commonjs -e "
    const fs = require('node:fs');
    try {
      const pkg = JSON.parse(fs.readFileSync('${WORKSPACE_DIR}/package.json', 'utf8'));
      const deps = Object.keys(pkg.dependencies || {});
      process.stdout.write(deps.length > 0 ? '1' : '0');
    } catch { process.stdout.write('0'); }
  " 2>/dev/null || echo 0)"
  if [ "${HAS_EXTRA_DEPS}" = "1" ]; then
    echo "[sandbox-entrypoint] Restoring project-specific dependencies..."
    npm install --ignore-scripts --no-audit --no-fund --no-package-lock --omit=optional --cache /tmp/.npm || true
  fi
fi

# ============================================================
# Production Mode (Independent Published Container, Scale-to-Zero)
# Does NOT run Vite — runs a single lightweight Node/Hono process (~45-70MB)
# ============================================================
if [ "${RUNTIME_MODE}" = "prod" ]; then
  export NODE_ENV="production"
  export PORT="${PORT:-3000}"
  export HOST="${HOST:-0.0.0.0}"
  export SERVE_STATIC_DIR="${SERVE_STATIC_DIR:-${WORKSPACE_DIR}/dist}"
  export NODE_OPTIONS="${NODE_OPTIONS:---max-old-space-size=160}"

  if [ -f "${WORKSPACE_DIR}/server/index.ts" ]; then
    echo "[sandbox-entrypoint] Starting production Hono server (port ${PORT})..."
    exec node --no-warnings /opt/sandbox/node_modules/tsx/dist/cli.mjs "${WORKSPACE_DIR}/server/index.ts"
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

# Frontend-only projects without server/index.ts: run Vite only
if [ ! -f "${WORKSPACE_DIR}/server/index.ts" ]; then
  echo "[sandbox-entrypoint] Frontend-only project detected; starting Vite on :5173..."
  exec "${BASE_BIN}/vite" --host 0.0.0.0 --port 5173 --strictPort --config "${WORKSPACE_DIR}/vite.config.ts"
fi

echo "[sandbox-entrypoint] Full-stack container detected; starting Hono API (:3000) + Vite (:5173)..."

STOPPING=0
API_PID=""
VITE_PID=""

start_api() {
  PORT=3000 HOST=127.0.0.1 NODE_OPTIONS="--max-old-space-size=128" \
    node --no-warnings /opt/sandbox/node_modules/tsx/dist/cli.mjs watch --clear-screen=false "${WORKSPACE_DIR}/server/index.ts" &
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
  "${BASE_BIN}/vite" --host 0.0.0.0 --port 5173 --strictPort --config "${WORKSPACE_DIR}/vite.config.ts" &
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
