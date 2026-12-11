# One image for every app (docs/STRUCTURE.md §1). Compose runs it as `migrate` (db:setup) and
# `api`, and in Phase 6 as `worker`, each with its own command. Node 24, as in .nvmrc.
FROM node:24-bookworm-slim

ENV NODE_ENV=production
WORKDIR /app

# Manifests first, so the dependency layer is rebuilt only when they change. argon2 loads its
# prebuilt binary for linux, so no compiler is needed.
COPY package.json package-lock.json ./
COPY apps/api/package.json apps/api/
COPY apps/worker/package.json apps/worker/
COPY apps/web/package.json apps/web/
COPY packages/core/package.json packages/core/
COPY packages/db/package.json packages/db/
COPY packages/domain/package.json packages/domain/
RUN npm ci --omit=dev && npm cache clean --force

COPY apps ./apps
COPY packages ./packages

USER node
CMD ["node", "apps/api/src/server.js"]
