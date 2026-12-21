# Standalone deploy for the connector-service ONLY — this image is not the
# Next.js app. Build/run from the repo root so it can reach ../src and
# ../prisma:
#
#   docker build -f connector-service/Dockerfile -t tdis-connector-service .
#   docker run --env-file connector-service/.env -p 4100:4100 tdis-connector-service

FROM mcr.microsoft.com/playwright:v1.61.1-jammy AS base
# Official Playwright image — Chromium + all OS-level deps for headless
# Chromium already installed, so we skip `playwright install` at runtime.

WORKDIR /app

# Copy just the two package.jsons first for better layer caching.
COPY connector-service/package.json connector-service/package-lock.json* ./connector-service/
COPY package.json ./package.json

RUN cd connector-service && npm install
RUN chmod -R +x connector-service/node_modules/.bin

# Microsoft Edge for the Crane airlines' agent portals (Air Peace, Aero, Ibom,
# Arik), as TDIS asked (2026-12-21). Chromium stays for every other airline.
RUN cd connector-service && npx playwright install --with-deps msedge

RUN ln -s /app/connector-service/node_modules /app/node_modules

# Now copy the actual source: the connector-service itself, EVERY shared
# framework module under src/modules (not just airline-connectors by name —
# this used to name each module individually, which meant a newly added
# module like travel-assistant silently never got copied into the image
# and failed the build with "Cannot find module", since nothing here
# reminded us to update this list), and the Prisma schema.
COPY connector-service ./connector-service
COPY src/modules ./src/modules
COPY prisma ./prisma

RUN cd connector-service && npx prisma generate --schema=../prisma/schema.prisma
RUN cd connector-service && npm run build

WORKDIR /app/connector-service
EXPOSE 4100
CMD ["node", "dist/connector-service/src/server.js"]
