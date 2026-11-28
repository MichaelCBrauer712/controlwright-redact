# Controlwright Redact container. Single tenant: run one per firm, inside your own network.
# Build:  npm ci && npm run build && npm run build:cli && docker build -t controlwright-redact .
FROM node:22-slim
ENV NODE_ENV=production
WORKDIR /app
COPY dist/cli/ /app/
RUN useradd --system --uid 10001 --no-create-home redact
USER 10001
EXPOSE 8787
# The server needs an API key in CW_API_KEY when it listens beyond the container's own loopback.
HEALTHCHECK --interval=30s --timeout=3s --start-period=10s CMD node -e "fetch('http://127.0.0.1:8787/healthz').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
ENTRYPOINT ["node", "/app/cli.mjs"]
CMD ["serve", "--host", "0.0.0.0", "--port", "8787"]
