import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
const root=path.resolve('.'); const read=(p)=>fs.readFileSync(path.join(root,p),'utf8');
test('Linux/Docker 部署资产静态审计：镜像只复制存在运行文件、非root/健康检查/SIGTERM；Compose默认回环、持久卷、撤销能力；systemd硬化与口令不进参数',()=>{
  const d=read('Dockerfile'); assert.match(d,/FROM node:22-bookworm-slim/); assert.match(d,/USER node/); assert.match(d,/VOLUME \["\/data"\]/); assert.match(d,/HEALTHCHECK/); assert.match(d,/STOPSIGNAL SIGTERM/); assert.match(d,/ENTRYPOINT \["node", "server\.mjs"\]/); assert.match(d,/FUFU_SECRET_PROVIDER=file/);
  for(const line of d.split(/\r?\n/)){const m=/^COPY\s+(.+?)\s+\.?\/?(.*)$/.exec(line.trim());if(!m)continue;for(const src of m[1].split(/\s+/)){assert.ok(fs.existsSync(path.join(root,src)),`Dockerfile COPY 源必须存在: ${src}`);}}
  const c=read('docker-compose.yml'); assert.match(c,/FUFU_BIND_ADDRESS:-127\.0\.0\.1/); assert.match(c,/fufu-data:\/data/); assert.match(c,/restart: unless-stopped/); assert.match(c,/init: true/); assert.match(c,/cap_drop:\s*\n\s*- ALL/); assert.match(c,/no-new-privileges:true/); assert.match(c,/FUFU_SECRET_PROVIDER: file/); assert.match(c,/FUFU_ADMIN_ALLOW_REMOTE: "1"/); assert.match(c,/healthcheck:/); assert.doesNotMatch(c,/privileged:\s*true|network_mode:\s*host|:\/var\/run\/docker\.sock/); assert.equal((c.match(/^\s+- fufu-data:\/data$/gm)||[]).length,1);
  const env=read('.env.example'); assert.match(env,/FUFU_BIND_ADDRESS=127\.0\.0\.1/); assert.doesNotMatch(env,/ADMIN_TOKEN\s*=/); assert.doesNotMatch(read('.dockerignore'),/^!\.env$/m); assert.match(read('.dockerignore'),/^\.env$/m);
  const u=read('deploy/systemd/fufu-host.service'); assert.match(u,/User=fufu/); assert.match(u,/Restart=on-failure/); assert.match(u,/KillSignal=SIGTERM/); assert.match(u,/NoNewPrivileges=true/); assert.match(u,/ProtectSystem=strict/); assert.match(u,/ReadWritePaths=\/var\/lib\/fufu/); assert.match(u,/StateDirectory=fufu/); assert.doesNotMatch(u,/FUFU_ADMIN_ALLOW_REMOTE=1/); assert.doesNotMatch(u,/ADMIN_TOKEN=/);
  const readme=read('docs/LINUX_DOCKER.md'); for(const key of ['docker compose up -d --build','admin-url','FUFU_MASTER_KEY_FILE','host.docker.internal','docker compose stop fufu','没有 Docker/Podman/WSL']) assert.ok(readme.includes(key),`文档缺少：${key}`);
});
