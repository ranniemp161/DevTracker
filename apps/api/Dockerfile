# The API and its Socket.IO endpoint as one container (decision record 0035).
# Build from the repository root: docker build -f apps/api/Dockerfile .
ARG NODE_VERSION=24

FROM node:${NODE_VERSION}-bookworm-slim AS base
ENV CI=true
WORKDIR /app
# The pnpm version pinned in package.json "packageManager".
COPY package.json ./
RUN npm install --global --no-fund --no-audit \
  "pnpm@$(node -p "require('./package.json').packageManager.split('@')[1]")"

# Only the workspace manifests, so dependency layers stay cached until a manifest or the
# lockfile changes.
FROM base AS manifests
COPY . /src
RUN mkdir /out \
  && cd /src \
  && cp package.json pnpm-lock.yaml pnpm-workspace.yaml /out/ \
  && find apps packages -mindepth 2 -maxdepth 2 -name package.json -exec cp --parents {} /out/ \;

FROM base AS build
COPY --from=manifests /out ./
RUN pnpm install --frozen-lockfile --filter "@devtrack/api..."
COPY . .
RUN pnpm --filter "@devtrack/api..." run build

FROM base AS prod-deps
COPY --from=manifests /out ./
RUN pnpm install --frozen-lockfile --prod --filter "@devtrack/api..."

FROM node:${NODE_VERSION}-bookworm-slim AS runtime
ENV NODE_ENV=production
WORKDIR /app
COPY --from=prod-deps /app ./
COPY --from=build /app/packages/database/dist packages/database/dist
COPY --from=build /app/packages/database/migrations packages/database/migrations
COPY --from=build /app/packages/server-core/dist packages/server-core/dist
COPY --from=build /app/packages/types/dist packages/types/dist
COPY --from=build /app/packages/validators/dist packages/validators/dist
COPY --from=build /app/apps/api/dist apps/api/dist
USER node
WORKDIR /app/apps/api
EXPOSE 4000
# Nest closes sockets and the database pool on SIGTERM (enableShutdownHooks).
CMD ["node", "dist/bootstrap"]
