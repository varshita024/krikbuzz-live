# Krikbuzz Live — one image: API + WS + static client.
# Stage 1: install all workspace deps
FROM node:22-alpine AS deps
WORKDIR /app
COPY package.json package-lock.json ./
COPY shared/package.json shared/
COPY server/package.json server/
COPY client/package.json client/
RUN npm ci --include=dev

# Stage 2: build shared, server, client
FROM deps AS build
COPY tsconfig.base.json ./
COPY shared ./shared
COPY server ./server
COPY client ./client
RUN npm run build -w shared \
 && npm run build -w server \
 && npm run build -w client \
 && npx prisma generate --schema server/prisma/schema.prisma

# Stage 3: runtime (prisma CLI needed for release `db push`)
FROM node:22-alpine AS runtime
WORKDIR /app
RUN apk add --no-cache openssl libc6-compat
ENV NODE_ENV=production
COPY package.json package-lock.json ./
COPY shared/package.json shared/
COPY server/package.json server/
COPY client/package.json client/
RUN npm ci --omit=dev --workspace=@krikbuzz/server --workspace=@krikbuzz/shared --include-workspace-root=false \
 && npm install --no-save prisma@6.1.0 \
 && npm run build -w shared \
 && npm run db:generate -w server
COPY --from=build /app/shared/dist shared/dist
COPY --from=build /app/server/dist server/dist
COPY --from=build /app/server/prisma server/prisma
COPY --from=build /app/client/dist client/dist
EXPOSE 3000
CMD ["sh", "-c", "npx prisma db push --schema server/prisma/schema.prisma --skip-generate && node server/dist/index.js"]
