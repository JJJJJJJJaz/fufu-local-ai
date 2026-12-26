# syntax=docker/dockerfile:1.7
# 芙芙 Linux/Docker 主机端（无头网关，不含 Windows Electron 桌面）
FROM node:22-bookworm-slim AS runtime
ENV NODE_ENV=production \
    FUFU_DATA_DIR=/data \
    JINSHAN_DATA_DIR=/data \
    APP_HOST=0.0.0.0 \
    APP_PORT=8787 \
    FUFU_SECRET_PROVIDER=file \
    FUFU_ADMIN_ALLOW_REMOTE=1 \
    FUFU_ALLOW_WILDCARD_BIND=1 \
    NODE_OPTIONS=--disable-warning=ExperimentalWarning
WORKDIR /opt/fufu
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts --no-audit --no-fund && npm cache clean --force
COPY server.mjs LICENSE README.md RELEASE_NOTES.md ./
COPY src ./src
COPY public ./public
COPY bin ./bin
COPY docs/LINUX_DOCKER.md ./docs/LINUX_DOCKER.md
RUN mkdir -p /data /opt/fufu/mobile \
    && chown -R node:node /data /opt/fufu \
    && chmod 0755 /opt/fufu/bin/fufu-host.mjs
USER node
VOLUME ["/data"]
EXPOSE 8787
HEALTHCHECK --interval=30s --timeout=5s --start-period=25s --retries=4 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:8787/api/ping',{signal:AbortSignal.timeout(3000)}).then(r=>{if(!r.ok)process.exit(1);return r.json()}).then(j=>{if(!j.ok)process.exit(1)}).catch(()=>process.exit(1))"]
STOPSIGNAL SIGTERM
ENTRYPOINT ["node", "server.mjs"]
