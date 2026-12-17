FROM node:24-slim AS base
# pdftoppm: renders PDF pages to images for ID / ticket / name extraction.
# openssl: needed by the Prisma query engine (WhatsApp monitoring database).
RUN apt-get update && apt-get install -y --no-install-recommends poppler-utils openssl && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY whatsapp-service/package.json whatsapp-service/package-lock.json* ./whatsapp-service/
COPY package.json ./package.json
RUN cd whatsapp-service && npm install
RUN ln -s /app/whatsapp-service/node_modules /app/node_modules
COPY whatsapp-service ./whatsapp-service
COPY src/modules ./src/modules
COPY src/flights/lib ./src/flights/lib
COPY prisma ./prisma
RUN cd whatsapp-service && npx prisma generate --schema=../prisma/schema.prisma
RUN cd whatsapp-service && npm run build
WORKDIR /app/whatsapp-service
EXPOSE 4200
CMD ["node", "dist/whatsapp-service/src/index.js"]
