FROM node:22-alpine AS deps
WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force

FROM node:22-alpine AS runner
WORKDIR /app

ENV NODE_ENV=production \
  PORT=3000 \
  TZ=Asia/Jakarta

RUN apk add --no-cache tzdata tini

COPY --from=deps --chown=node:node /app/node_modules ./node_modules
COPY --chown=node:node package.json ./
COPY --chown=node:node src ./src
COPY --chown=node:node docs/openapi.yaml ./docs/openapi.yaml
COPY --chown=node:node docs/openapi ./docs/openapi
COPY --chown=node:node migrations ./migrations
COPY --chown=node:node scripts ./scripts

RUN mkdir -p /app/.storage && chown node:node /app/.storage

USER node

EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD wget -qO- "http://127.0.0.1:${PORT}/health" > /dev/null || exit 1

ENTRYPOINT ["/sbin/tini", "--"]
CMD ["node", "src/server.js"]
