# syntax=docker/dockerfile:1.7

FROM node:22-alpine

RUN apk add --no-cache curl

WORKDIR /opt/sandbox

COPY package.json ./package.json
COPY prebundle-lucide.mjs ./prebundle-lucide.mjs

RUN npm install --no-audit --no-fund \
  && SANDBOX_DEPS_ROOT=/opt/sandbox node ./prebundle-lucide.mjs \
  && rm -f ./prebundle-lucide.mjs \
  && npm cache clean --force \
  && chmod -R a+rX /opt/sandbox

COPY entrypoint.sh /usr/local/bin/sandbox-entrypoint.sh
COPY atoms-pkg.mjs /usr/local/bin/atoms-pkg
COPY static-server.mjs /usr/local/lib/atoms-static-server.mjs
RUN chmod +x /usr/local/bin/sandbox-entrypoint.sh /usr/local/bin/atoms-pkg \
  && chmod a+r /usr/local/lib/atoms-static-server.mjs \
  && mkdir -p /opt/sandbox/workspace /opt/sandbox/workspace/data /tmp/.vite /tmp/.npm \
  && ln -sfn /opt/sandbox/workspace /workspace

ENV PATH="/opt/sandbox/workspace/node_modules/.bin:/opt/sandbox/node_modules/.bin:${PATH}" \
    NODE_ENV=development \
    NODE_OPTIONS="--max-old-space-size=256"

WORKDIR /opt/sandbox/workspace

EXPOSE 5173 3000

ENTRYPOINT ["/usr/local/bin/sandbox-entrypoint.sh"]
