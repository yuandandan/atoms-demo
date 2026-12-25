# syntax=docker/dockerfile:1.7

FROM node:22-slim AS base
RUN apt-get update \
  && apt-get install -y --no-install-recommends openssl ca-certificates \
  && rm -rf /var/lib/apt/lists/*

FROM base AS builder
ENV PNPM_HOME="/pnpm"
ENV PATH="$PNPM_HOME:$PATH"
RUN corepack enable && corepack prepare pnpm@10.22.0 --activate

WORKDIR /app

COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.base.json ./
COPY packages/shared/package.json ./packages/shared/
COPY apps/server/package.json ./apps/server/
COPY apps/web/package.json ./apps/web/

RUN pnpm install --frozen-lockfile

COPY packages/shared ./packages/shared
COPY apps/server ./apps/server
COPY apps/web ./apps/web

RUN pnpm --filter @atoms-demo/server db:generate && pnpm build

FROM base AS prod-deps
ENV PNPM_HOME="/pnpm"
ENV PATH="$PNPM_HOME:$PATH"
RUN corepack enable && corepack prepare pnpm@10.22.0 --activate

WORKDIR /app

COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY packages/shared/package.json ./packages/shared/
COPY apps/server/package.json ./apps/server/
COPY apps/web/package.json ./apps/web/

RUN pnpm --filter @atoms-demo/server... install --prod --frozen-lockfile

FROM base AS runtime
WORKDIR /app

COPY package.json pnpm-workspace.yaml ./
COPY packages/shared/package.json ./packages/shared/
COPY apps/server/package.json ./apps/server/
COPY --from=prod-deps /app/node_modules ./node_modules
COPY --from=prod-deps /app/apps/server/node_modules ./apps/server/node_modules
COPY --from=prod-deps /app/packages/shared/node_modules ./packages/shared/node_modules
COPY --from=builder /app/apps/server/prisma ./apps/server/prisma

RUN PRISMA_VERSION="$(node -p "require('./apps/server/node_modules/@prisma/client/package.json').version")" \
  && npm install -g "prisma@${PRISMA_VERSION}" \
  && npm cache clean --force \
  && prisma generate --schema=/app/apps/server/prisma/schema.prisma

COPY --from=builder /app/packages/shared/dist ./packages/shared/dist
COPY --from=builder /app/apps/server/dist ./apps/server/dist
COPY --from=builder /app/apps/web/dist ./apps/web/dist
COPY docker/entrypoint.sh /app/docker/entrypoint.sh

RUN chmod +x /app/docker/entrypoint.sh && mkdir -p /app/data/uploads

ENV NODE_ENV=production \
    SERVER_PORT=3001 \
    DATABASE_URL=file:/app/data/atoms-demo.db \
    UPLOADS_DIR=/app/data/uploads \
    STATIC_DIR=/app/apps/web/dist

EXPOSE 3001

HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:3001/api/health').then((r) => r.json()).then((d) => process.exit(d && d.ok ? 0 : 1)).catch(() => process.exit(1));"

ENTRYPOINT ["/app/docker/entrypoint.sh"]
