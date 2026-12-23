# The prisma CLI and tsx stay in the image so migrations + seed run on boot.
# Version bumps must not invalidate the dependency install
FROM node:22-alpine AS manifest
WORKDIR /m
COPY package.json package-lock.json ./
RUN node -e "const fs=require('fs');for(const f of ['package.json','package-lock.json']){const j=JSON.parse(fs.readFileSync(f));j.version='0.0.0';if(j.packages)j.packages[''].version='0.0.0';fs.writeFileSync(f,JSON.stringify(j))}"

FROM node:22-alpine AS deps
WORKDIR /app
COPY --from=manifest /m/ ./
RUN npm ci && npm cache clean --force

FROM deps AS build
COPY . .
# prisma generate needs a URL to exist; it never connects. Build stage only.
ENV DATABASE_URL=postgresql://build:build@localhost:5432/build
RUN npx prisma generate && npm run build && rm -rf .next/cache

FROM deps AS prod-deps
RUN npm prune --omit=dev && npm cache clean --force

FROM node:22-alpine
WORKDIR /app
RUN apk add --no-cache tzdata
# Server-rendered dates and budget periods use local getters, so run in the users' zone.
ENV NODE_ENV=production PORT=3000 TZ=America/Jamaica
COPY --from=prod-deps /app/node_modules ./node_modules
COPY . .
COPY --from=build /app/.next ./.next
COPY --from=build /app/src/generated ./src/generated
EXPOSE 3000
# Migrate, seed (idempotent), then serve.
CMD ["sh", "-c", "npx prisma migrate deploy && npx prisma db seed && npm start"]
