FROM node:22-bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates openssl \
    && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY --chown=node:node package.json package-lock.json ./
RUN chown node:node /app
USER node
RUN npm ci --include=dev --no-audit --no-fund
COPY --chown=node:node prisma ./prisma
RUN npm run generate
COPY --chown=node:node src ./src
COPY --chown=node:node start-hosted.sh ./start-hosted.sh
ENV NODE_ENV=production
EXPOSE 4000
CMD ["node", "--experimental-strip-types", "--disable-warning=ExperimentalWarning", "src/index.ts"]
