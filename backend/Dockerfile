FROM node:25-alpine AS runtime

WORKDIR /app

# Required for sharp native bindings, healthchecks, and pg_dump/pg_restore backups
RUN apk add --no-cache vips-dev wget postgresql-client

COPY package.json package-lock.json* ./
RUN npm ci

COPY . .

RUN mkdir -p /var/backups/resonance && chown -R node:node /app /var/backups/resonance

ENV NODE_ENV=production
ENV HOST=0.0.0.0
ENV PORT=3000

USER node

EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD wget -qO- http://127.0.0.1:3000/health || exit 1

# Schema initialization is explicit (`npm run db:init`) and never auto-run in production
CMD ["node", "index.js"]
