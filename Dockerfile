FROM node:22-alpine

ENV NODE_ENV=production
WORKDIR /app

# No npm dependencies by design - pure Node.js standard library.
COPY package.json ./
COPY src ./src

RUN mkdir -p /app/data && chown -R node:node /app

USER node
EXPOSE 8080

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||8080)+'/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

CMD ["node", "src/server.js"]
