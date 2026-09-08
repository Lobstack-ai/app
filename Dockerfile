# The Phase 3 deployment: one container, one URL.
#
# The daemon was built headless behind a socket from day one precisely so this
# file could be short. Nothing below changes how the product works -- it binds a
# network interface instead of loopback, and serves the client it already had.
#
#   docker build -t agent-harness .
#   docker run -p 8787:8787 -v harness-data:/data agent-harness
#
# Then open the URL the container prints, token and all.

# ---------------------------------------------------------------- build ----
FROM node:22-bookworm-slim AS build

ENV PNPM_HOME=/pnpm
ENV PATH=$PNPM_HOME:$PATH
RUN corepack enable

WORKDIR /app

# Manifests first, so a dependency layer is cached across source edits.
COPY package.json pnpm-workspace.yaml pnpm-lock.yaml* .npmrc* ./
COPY packages/core/package.json      packages/core/
COPY packages/store/package.json     packages/store/
COPY packages/runtime/package.json   packages/runtime/
COPY packages/server/package.json    packages/server/
COPY packages/browser/package.json   packages/browser/
COPY packages/cli/package.json       packages/cli/
COPY packages/ui/package.json        packages/ui/

# better-sqlite3 compiles against this Node; the runtime stage uses the same
# base image, so the binding it produces is the one that will be loaded.
RUN apt-get update \
 && apt-get install -y --no-install-recommends python3 make g++ ca-certificates \
 && rm -rf /var/lib/apt/lists/*

# Playwright's own browser download is skipped: the runtime stage installs
# Chromium from the distribution instead, which is smaller and gets security
# updates from apt rather than from a pinned tarball.
ENV PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1
RUN pnpm install --frozen-lockfile || pnpm install

COPY . .
RUN pnpm --filter @harness/ui build \
 && pnpm --filter @harness/browser build

# Drop dev dependencies from the tree we copy forward.
#
# Note that `tsx` is a runtime dependency of the server and the browser package,
# not a dev one: the container's entrypoint is `tsx src/main.ts`, so pruning it
# away would produce an image that builds cleanly and dies on start.
# pnpm 10 asks before removing a modules directory it did not create, and in a
# build there is no TTY to answer on — ERR_PNPM_ABORTED_REMOVE_MODULES_DIR_NO_TTY.
# Answering in advance is the whole fix; the prune itself was always correct.
# It has to be passed as a config key: pnpm does not pick this one up from an
# npm_config_* environment variable, which is what the first attempt tried.
RUN pnpm prune --prod --config.confirm-modules-purge=false

# -------------------------------------------------------------- runtime ----
FROM node:22-bookworm-slim AS runtime

# Chromium for the browser connector (P4), plus the fonts and libraries a real
# page needs to render. Without the fonts, every screenshot is boxes.
RUN apt-get update \
 && apt-get install -y --no-install-recommends \
      chromium \
      ca-certificates \
      fonts-liberation \
      fonts-noto-color-emoji \
      tini \
 && rm -rf /var/lib/apt/lists/*

ENV NODE_ENV=production \
    PNPM_HOME=/pnpm \
    PATH=/pnpm:$PATH \
    PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1 \
    PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH=/usr/bin/chromium \
    HARNESS_DATA_DIR=/data \
    HARNESS_HOST=0.0.0.0 \
    HARNESS_PORT=8787 \
    HARNESS_UI_DIR=/app/packages/ui/dist

RUN corepack enable

WORKDIR /app
COPY --from=build /app ./

# The daemon writes the database, the vault and browser profiles into /data.
# Declaring it a volume means a container replacement does not lose the
# workspace -- which for this product means every bot, memory and login.
RUN mkdir -p /data && chown -R node:node /data /app
VOLUME ["/data"]

USER node
EXPOSE 8787

# tini reaps the MCP server processes the daemon spawns. Without it, every
# connector that exits leaves a zombie, and a long-lived container accumulates
# them until it cannot fork.
ENTRYPOINT ["/usr/bin/tini", "--"]

HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.HARNESS_PORT||8787)+'/healthz').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

CMD ["pnpm", "--filter", "@harness/server", "start"]
