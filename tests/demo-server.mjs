/** 启动一个带演示数据的本机预览服务（仅用于界面截图 / 手工体验，不是生产入口）。 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createGateway } from '../server.mjs';
import { startMockUpstream, MOCK_API_KEY } from './mock-upstream.mjs';
import { seedDemo } from './demo-data.mjs';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const dataDir = path.join(ROOT, '.tmp', 'demo-data');
fs.rmSync(dataDir, { recursive: true, force: true });
const mock = await startMockUpstream();
const gw = createGateway({ dataDir, env: { QWEN_API_KEY: MOCK_API_KEY, JINSHAN_DISABLE_TAILSCALE: '1' }, logger: { error(...a) { console.error(...a); }, log() {}, warn() {} } });
const port = Number(process.env.DEMO_PORT || 18787);
const addr = await gw.listen(port, '127.0.0.1');
const base = `http://127.0.0.1:${addr.port}`;
const seeded = await seedDemo(gw, mock, base);
console.log(`DEMO_READY ${base} mock=${mock.url} intro=${seeded.introId} devices=${seeded.deviceA},${seeded.deviceB}`);
const shutdown = async () => { try { await gw.close(); } catch {} try { await mock.close(); } catch {} process.exit(0); };
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
