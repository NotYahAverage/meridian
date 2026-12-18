# Meridian account + co-op server for Render (API only; the game itself ships as the desktop app).
FROM node:22-alpine
WORKDIR /app
COPY server ./server
ENV MERIDIAN_DATA=/data/accounts.json MERIDIAN_TRUST_PROXY=render NODE_ENV=production
CMD ["node", "server/relay.mjs"]
