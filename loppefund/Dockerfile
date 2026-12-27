FROM node:22-alpine
WORKDIR /app
COPY server.js index.html data.js ./
ENV PORT=3200
USER node
CMD ["node", "server.js"]
