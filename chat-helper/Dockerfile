FROM node:24-slim
WORKDIR /app
COPY chat-helper/package.json chat-helper/package-lock.json ./
RUN npm ci
COPY chat-helper/tsconfig.json ./
COPY chat-helper/src ./src
RUN npm run build
EXPOSE 4300
CMD ["node", "dist/index.js"]
