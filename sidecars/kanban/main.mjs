/**
 * 任务看板 sidecar: 提供静态页面与 /api/tasks、/api/seen。
 */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { SidecarApp, Response } from 'sidecar_sdk';
import { archive, markSeen, rawSample, snapshot } from './data.mjs';
import { openInHost, startNavInject } from './nav_inject.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const STATIC = {
  '/styles.css': ['styles.css', 'text/css'],
  '/app.js': ['app.js', 'application/javascript'],
};

const app = new SidecarApp();

app.page('/', () => readFileSync(join(__dirname, 'index.html'), 'utf-8'));

for (const [route, [file, type]] of Object.entries(STATIC)) {
  app.api(route, () => new Response(readFileSync(join(__dirname, file), 'utf-8'), { contentType: type, headers: { 'Cache-Control': 'no-store' } }), 'GET');
}

app.api('/api/tasks', (data) => snapshot(data?.version), 'GET');

app.api('/api/seen', (data) => {
  const ids = Array.isArray(data.ids) ? data.ids : [];
  markSeen(ids, data.all === true);
  return { ok: true };
}, 'POST');

app.api('/api/archive', async (data) => {
  await archive(data.id);
  return { ok: true };
}, 'POST');

// 在宿主主界面中打开会话; opened=false 时前端回退为在侧边窗格打开。
app.api('/api/open', async (data) => {
  const opened = await openInHost(data.id);
  if (opened) markSeen([data.id]);
  return { opened };
}, 'POST');

// 调试: 查看 LS 返回的原始会话结构。
app.api('/api/raw', (data) => rawSample(Math.min(parseInt(data.n, 10) || 3, 20)), 'GET');

await app.run();
startNavInject();
