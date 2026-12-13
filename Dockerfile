FROM node:22-alpine
WORKDIR /app
ENV NODE_ENV=production PORT=3000
COPY package.json server.js alerts.js ./
COPY lib ./lib
COPY public ./public
EXPOSE 3000
USER node
CMD ["node", "server.js"]
