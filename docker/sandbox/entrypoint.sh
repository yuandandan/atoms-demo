#!/usr/bin/env sh
set -eu

mkdir -p /workspace /tmp/.vite

# Bind pre-warmed dependencies without copying node_modules per project
if [ -e /workspace/node_modules ] && [ ! -L /workspace/node_modules ]; then
  rm -rf /workspace/node_modules
fi
ln -sfn /opt/sandbox-deps/node_modules /workspace/node_modules

export PATH="/opt/sandbox-deps/node_modules/.bin:${PATH}"
export NODE_OPTIONS="${NODE_OPTIONS:---max-old-space-size=160}"

cd /workspace
exec /opt/sandbox-deps/node_modules/.bin/vite --host 0.0.0.0 --port 5173 --strictPort --config /workspace/vite.config.ts
