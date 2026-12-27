# syntax=docker/dockerfile:1.7

FROM node:22-alpine

RUN apk add --no-cache curl

WORKDIR /opt/sandbox-deps

COPY package.json ./package.json
COPY prebundle-lucide.mjs ./prebundle-lucide.mjs

RUN npm install --no-audit --no-fund \
  && node ./prebundle-lucide.mjs \
  && rm -f ./prebundle-lucide.mjs \
  && npm cache clean --force \
  && chmod -R a+rX /opt/sandbox-deps

COPY entrypoint.sh /usr/local/bin/sandbox-entrypoint.sh
COPY static-server.mjs /usr/local/lib/atoms-static-server.mjs
RUN chmod +x /usr/local/bin/sandbox-entrypoint.sh \
  && chmod a+r /usr/local/lib/atoms-static-server.mjs \
  && mkdir -p /workspace /workspace/data /tmp/.vite

ENV PATH="/opt/sandbox-deps/node_modules/.bin:${PATH}" \
    NODE_ENV=development \
    NODE_OPTIONS="--max-old-space-size=256"

WORKDIR /workspace

EXPOSE 5173 3000

ENTRYPOINT ["/usr/local/bin/sandbox-entrypoint.sh"]
