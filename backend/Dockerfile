# Build from the repository root so production uses the same lockfile as CI.
# node:22-alpine as every release resolved it on December 2, 2026 (multi-platform index). A tag can be moved to
# other contents, a digest can't. To update, replace the digest with the tag's current one.
ARG NODE_IMAGE=node:22-alpine@sha256:1314fb30ec37592d5845e5a160d522c0e680972aa534549940b8d73bde88481a
FROM ${NODE_IMAGE} AS base
RUN corepack enable && corepack prepare pnpm@9.15.4 --activate
WORKDIR /workspace

FROM base AS dependencies
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY patches ./patches
COPY backend/package.json ./backend/package.json
RUN --mount=type=cache,id=pantopus-pnpm,target=/pnpm/store \
    pnpm install --filter pantopus-backend --frozen-lockfile --store-dir /pnpm/store
COPY backend ./backend

FROM dependencies AS prod-deps
RUN pnpm --filter pantopus-backend deploy --prod /out

FROM dependencies AS all-deps
RUN pnpm --filter pantopus-backend deploy /out

FROM ${NODE_IMAGE} AS development
WORKDIR /app
COPY --from=all-deps /out ./
EXPOSE 8000
CMD ["npm", "run", "dev"]

FROM ${NODE_IMAGE} AS production
WORKDIR /app
# DOTENV_CONFIG_QUIET: the image has no .env files; skip dotenv's notices.
ENV NODE_ENV=production DOTENV_CONFIG_QUIET=true
COPY --from=prod-deps /out ./
# The API and the worker (which builds on this stage) run as the image's unprivileged `node` user, not root:
# they read /app, listen on 8000 and write only under /tmp (chat uploads in progress, the worker's heartbeat).
# A bug in anything that handles what people send (images, PDFs, uploads) then can't change the code or
# act as root inside the container.
USER node
EXPOSE 8000
HEALTHCHECK --interval=10s --timeout=5s --start-period=20s --retries=3 \
  CMD node scripts/healthcheck.js
CMD ["node", "app.js"]

FROM production AS worker
HEALTHCHECK --interval=10s --timeout=5s --start-period=30s --retries=3 \
  CMD node scripts/worker-healthcheck.js
CMD ["node", "worker.js"]
