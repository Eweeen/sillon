FROM node:26-alpine AS base
WORKDIR /app
ENV NEXT_TELEMETRY_DISABLED=1

FROM base AS build
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY . .
RUN npm run build \
    && npm prune --omit=dev --no-audit --no-fund \
    && rm -rf .next/cache

FROM base AS runtime
ENV NODE_ENV=production \
    PORT=3000 \
    SILLON_DB_PATH=/data/catalog.sqlite
RUN install -d -o node -g node -m 0700 /data \
    && ln -s /data /app/.sillon

COPY --from=build --chown=node:node /app/.next ./.next
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/public ./public
COPY --from=build /app/lib ./lib
COPY --from=build /app/scripts ./scripts
COPY --from=build /app/package.json /app/next.config.ts /app/tsconfig.json ./

USER node
EXPOSE 3000
CMD ["node", "--experimental-strip-types", "scripts/server.ts", "start", "--hostname", "0.0.0.0"]
