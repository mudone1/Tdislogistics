# The daily news video, on its own Railway service so that the bot keeps
# answering while a video is made. Built from the repo root:
#   docker build -f news-video/Dockerfile .
# The Playwright image has Chromium; ffmpeg makes the MP4.
FROM mcr.microsoft.com/playwright:v1.61.1-jammy
RUN apt-get update && apt-get install -y --no-install-recommends ffmpeg && rm -rf /var/lib/apt/lists/*
WORKDIR /app/news-video
COPY news-video/package.json ./
RUN npm install --omit=dev --no-audit --no-fund
COPY news-video ./
EXPOSE 4300
CMD ["node", "src/server.mjs"]
