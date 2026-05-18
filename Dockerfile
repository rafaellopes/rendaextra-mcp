# Minimal image so Glama can start the server and run introspection.
# The stdio bridge proxies MCP JSON-RPC to the hosted endpoint
# (https://www.rendaextra.pt/api/mcp). No dependencies — uses Node built-ins only.
FROM node:20-slim
WORKDIR /app
COPY package.json README.md LICENSE server.reference.js ./
COPY bin/ ./bin/
ENV RENDAEXTRA_MCP_URL=https://www.rendaextra.pt/api/mcp
ENTRYPOINT ["node", "bin/stdio-bridge.mjs"]
