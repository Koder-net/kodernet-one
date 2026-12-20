# Standalone WhatsApp sales-agent worker for Kodernet POS.
# Build from the repository root:
#   docker build -f worker/whatsapp-agent/Dockerfile -t kodernet-whatsapp-agent .
FROM node:22-alpine

ENV NODE_ENV=production
WORKDIR /app

# Only pg is needed; the worker runs TypeScript directly with Node 22.
COPY worker/whatsapp-agent/package.json ./worker/whatsapp-agent/package.json
RUN cd worker/whatsapp-agent && npm install --omit=dev --no-audit --no-fund && npm cache clean --force

# Shared pure modules and the worker service.
COPY --chown=node:node lib/money.ts ./lib/money.ts
COPY --chown=node:node lib/catalog/price-import.ts ./lib/catalog/price-import.ts
COPY --chown=node:node lib/whatsapp-agent ./lib/whatsapp-agent
COPY --chown=node:node worker/whatsapp-agent/src ./worker/whatsapp-agent/src
COPY --chown=node:node worker/whatsapp-agent/scripts ./worker/whatsapp-agent/scripts

WORKDIR /app/worker/whatsapp-agent
USER node
EXPOSE 8080

HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.WORKER_PORT||8080)+'/healthz').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

CMD ["node", "src/index.ts"]
