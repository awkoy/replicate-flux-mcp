# syntax=docker/dockerfile:1.7

# Base image pinned to its multi-arch index digest, not the mutable tag, so its
# contents can't change under us. Dependabot (docker ecosystem) bumps it in a
# reviewed PR. Resolve a new one with: docker buildx imagetools inspect node:24-alpine
FROM node:24-alpine@sha256:e67514e5d0f6c46656005e1b693b2ec9d52e80b641307de684d4a015ba7a4eaf AS builder

WORKDIR /app

# Per-architecture, locked npm cache, so parallel multi-arch builds don't
# collide in the same cache directory.
ARG TARGETARCH

COPY package.json package-lock.json ./
RUN --mount=type=cache,id=npm-$TARGETARCH,target=/root/.npm,sharing=locked \
    npm ci --ignore-scripts

COPY tsconfig.json ./
COPY src/ ./src/
RUN npm run build

FROM node:24-alpine@sha256:e67514e5d0f6c46656005e1b693b2ec9d52e80b641307de684d4a015ba7a4eaf AS release

WORKDIR /app

ENV NODE_ENV=production

ARG TARGETARCH

COPY package.json package-lock.json ./
RUN --mount=type=cache,id=npm-$TARGETARCH,target=/root/.npm,sharing=locked \
    npm ci --omit=dev --ignore-scripts

COPY --from=builder /app/build ./build
COPY LICENSE ./

USER node

# CMD (not ENTRYPOINT) so smithery.yaml's `node build/index.js` command and
# `docker run <image> node build/index.js --version` both work unchanged.
CMD ["node", "build/index.js"]
