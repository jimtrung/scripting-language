FROM node:20-alpine AS runtime

WORKDIR /app

# Required for sharp native bindings and healthchecks
RUN apk add --no-cache vips-dev wget

COPY package.json package-lock.json* ./
RUN npm ci

COPY . .

ENV NODE_ENV=production
ENV HOST=0.0.0.0
ENV PORT=3000

EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD wget -qO- http://127.0.0.1:3000/health || exit 1

# Run pending SQL migrations automatically before starting the API server
CMD ["sh", "-c", "npx node-pg-migrate up && node index.js"]
