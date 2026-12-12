# One image for every app (docs/STRUCTURE.md §1). Compose runs it as `migrate` (db:setup), `api`
# and `worker`, each with its own command. Node 24, as in .nvmrc.
FROM node:24-bookworm-slim AS manifests
WORKDIR /app

# Manifests first, so the dependency layers are rebuilt only when they change. argon2 loads its
# prebuilt binary for linux, so no compiler is needed.
COPY package.json package-lock.json ./
COPY apps/api/package.json apps/api/
COPY apps/worker/package.json apps/worker/
COPY apps/web/package.json apps/web/
COPY packages/core/package.json packages/core/
COPY packages/db/package.json packages/db/
COPY packages/domain/package.json packages/domain/

# The SPA's build needs Vite, a dev dependency, so it is built here and only dist/ is kept.
FROM manifests AS web
RUN npm ci
COPY packages/domain ./packages/domain
COPY apps/web ./apps/web
RUN npm run build -w @inspecthub/web

FROM manifests
ENV NODE_ENV=production
RUN npm ci --omit=dev && npm cache clean --force

COPY apps ./apps
COPY packages ./packages
# The API serves the built SPA from / (apps/api/src/static.js).
COPY --from=web /app/apps/web/dist ./apps/web/dist

USER node
CMD ["node", "apps/api/src/server.js"]
