# Meridian account + co-op server for Fly.io (API only; the game itself ships as the desktop app).
FROM node:22-alpine
WORKDIR /app
COPY server ./server
ENV PORT=8080 MERIDIAN_DATA=/data/accounts.json MERIDIAN_TRUST_PROXY=fly NODE_ENV=production
EXPOSE 8080
CMD ["node", "server/relay.mjs"]
