FROM node:22-alpine
WORKDIR /app
COPY server.js index.html data.js ./
ENV PORT=3200 RUN_AS=1000
CMD ["node", "server.js"]
