# syntax=docker/dockerfile:1.7

FROM node:20-alpine

WORKDIR /opt/sandbox-deps

COPY package.json ./package.json

RUN npm install --no-audit --no-fund \
  && npm cache clean --force \
  && chmod -R a+rX /opt/sandbox-deps

COPY entrypoint.sh /usr/local/bin/sandbox-entrypoint.sh
RUN chmod +x /usr/local/bin/sandbox-entrypoint.sh \
  && mkdir -p /workspace /tmp/.vite

ENV PATH="/opt/sandbox-deps/node_modules/.bin:${PATH}" \
    NODE_ENV=development \
    NODE_OPTIONS="--max-old-space-size=160"

WORKDIR /workspace

EXPOSE 5173

ENTRYPOINT ["/usr/local/bin/sandbox-entrypoint.sh"]
