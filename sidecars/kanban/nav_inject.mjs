/**
 * 把「任务」入口放进 Antigravity 左侧顶部导航 (插件 下方), 并提供在宿主里打开会话的能力。
 *
 * 宿主没有提供这个位置的扩展点, 这里通过 Chrome DevTools Protocol 向 Hub 页面
 * 注入一段幂等脚本, 做法与 agy-powertools 相同。只有 Antigravity 以
 * --remote-debugging-port 启动时 (例如经 Powertools 修改过的快捷方式) 才生效;
 * 否则什么都不做, 原生的「插件」分组入口保持可见。
 */
import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

const SIDECAR_ID = 'agy-kanban/kanban';
const SCRIPT_VERSION = '4';
const TICK_MS = 4000;
const HUB_URL_RE = /^https?:\/\/(127\.0\.0\.1|localhost):\d+\//;
const ID_RE = /^[0-9a-f-]{8,}$/i;

// 运行在 Hub 页面里, 不能引用外部变量。
function pageScript(cfg) {
  const prev = window.__agyKanbanNav;
  if (prev && prev.version === cfg.version) { prev.sync(); return 'synced'; }
  if (prev) prev.dispose();

  const ID = 'agy-kanban-nav';
  const EMPTY_ATTR = 'data-agy-kanban-only';
  const href = '/view/' + encodeURIComponent('sidecar/' + cfg.sidecarId + ':/');
  const nativeSel = 'a[data-sidecar-id="' + cfg.sidecarId + '"]';
  const svgNs = 'http://www.w3.org/2000/svg';

  const style = document.createElement('style');
  style.id = ID + '-style';
  // 隐藏原生「插件」分组里的同一入口; 分组里没有别的插件时整个分组一起隐藏
  // (CSS 不允许嵌套 :has(), 所以分组是否只剩本入口由 sync() 判断后打标记)。
  style.textContent =
    '[data-testid="plugin-sidebar-sortable-item"]:has(' + nativeSel + '){display:none!important}' +
    '[' + EMPTY_ATTR + ']{display:none!important}';

  function icon() {
    const svg = document.createElementNS(svgNs, 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('fill', 'none');
    svg.setAttribute('stroke', 'currentColor');
    svg.setAttribute('stroke-width', '1.8');
    svg.setAttribute('stroke-linecap', 'round');
    svg.setAttribute('stroke-linejoin', 'round');
    const rect = document.createElementNS(svgNs, 'rect');
    for (const [k, v] of [['x', '3'], ['y', '4'], ['width', '18'], ['height', '16'], ['rx', '2.5']]) rect.setAttribute(k, v);
    const path = document.createElementNS(svgNs, 'path');
    path.setAttribute('d', 'M9 4v16M15 4v16');
    svg.append(rect, path);
    return svg;
  }

  // 不能用 <a href>: agy-powertools 把自己的入口插在「插件」之后第一个链接之前,
  // 若这里也是链接且坚持紧跟「插件」, 双方会无限互相挪位置, 侧栏不断重渲染而无法点击。
  function build() {
    const a = document.createElement('div');
    a.id = ID;
    a.setAttribute('role', 'link');
    a.tabIndex = 0;
    a.dataset.testid = ID;
    const outer = document.createElement('span');
    outer.className = 'shrink-0 flex items-center';
    const inner = document.createElement('span');
    inner.className = 'flex shrink-0 [&_svg]:size-4';
    inner.append(icon());
    outer.append(inner);
    const label = document.createElement('span');
    label.className = 'truncate';
    label.textContent = cfg.title;
    a.append(outer, label);
    const go = () => {
      // 点击隐藏的原生入口, 交给宿主路由做页内跳转。
      const native = document.querySelector(nativeSel);
      if (native) native.click();
      else location.assign(href);
    };
    a.addEventListener('click', (e) => {
      if (e.button !== 0 || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return;
      e.preventDefault();
      go();
    });
    a.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); go(); }
    });
    return a;
  }

  function markSection() {
    for (const sec of document.querySelectorAll('[data-testid="plugins-section"]')) {
      const items = [...sec.querySelectorAll('[data-testid="plugin-sidebar-sortable-item"]')];
      const onlyOurs = items.length > 0 && items.every((it) => it.querySelector(nativeSel));
      if (onlyOurs !== sec.hasAttribute(EMPTY_ATTR)) sec.toggleAttribute(EMPTY_ATTR, onlyOurs);
    }
  }

  function unmarkSections() {
    for (const sec of document.querySelectorAll('[' + EMPTY_ATTR + ']')) sec.removeAttribute(EMPTY_ATTR);
  }

  // 万一仍有别的脚本和这里抢位置, 5 秒内最多挪 3 次, 之后只在被移除时重新插入。
  let moves = [];

  function sync() {
    const nav = document.querySelector('[data-testid="sidebar-navigation-items"]');
    const ref = nav && nav.querySelector('[data-testid="plugins-button"]');
    let a = document.getElementById(ID);
    if (!ref) {
      if (a) a.remove();
      style.remove();
      unmarkSections();
      return;
    }
    if (!a) a = build();
    if (!a.isConnected) {
      ref.after(a);
    } else if (a.parentElement !== nav || a.previousElementSibling !== ref) {
      const now = Date.now();
      moves = moves.filter((t) => now - t < 5000);
      if (moves.length < 3) { ref.after(a); moves.push(now); }
    }
    let active = false;
    try { active = decodeURIComponent(location.pathname) === decodeURIComponent(href); } catch { /* 忽略畸形路径 */ }
    const base = ref.className.split(/\s+/).filter((c) => c && !/^(hover:)?bg-|^shadow|^ring/.test(c));
    const cls = base.concat(active ? ['bg-sidebar-secondary'] : ['bg-transparent', 'hover:bg-sidebar-muted']).join(' ');
    if (a.className !== cls) a.className = cls;
    if (active) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
    if (!style.isConnected) document.head.append(style);
    markSection();
  }

  let queued = false;
  const schedule = () => {
    if (queued) return;
    queued = true;
    requestAnimationFrame(() => { queued = false; sync(); });
  };
  // 聊天正文流式输出也会触发 body 变更，只在路由或侧栏发生变化时同步。
  let pathname = location.pathname;
  const observer = new MutationObserver((records) => {
    if (queued) return;
    if (pathname !== location.pathname) {
      pathname = location.pathname;
      schedule();
      return;
    }
    const selector = '[data-testid="sidebar-navigation-items"],[data-testid="plugins-section"]';
    for (const record of records) {
      if (record.target.closest?.(selector)) return schedule();
      for (const node of record.addedNodes) {
        if (node.nodeType === 1 && (node.matches(selector) || node.querySelector(selector))) return schedule();
      }
    }
  });
  observer.observe(document.body, { childList: true, subtree: true });
  window.addEventListener('popstate', schedule);

  window.__agyKanbanNav = {
    version: cfg.version,
    sync,
    dispose() {
      observer.disconnect();
      window.removeEventListener('popstate', schedule);
      const a = document.getElementById(ID);
      if (a) a.remove();
      style.remove();
      unmarkSections();
      delete window.__agyKanbanNav;
    },
  };
  sync();
  return 'injected';
}

// 运行在 Hub 页面里: 通过宿主路由跳转到会话, 找不到路由时整页跳转。
function openScript(id) {
  const fiberKey = (el) => Object.keys(el).find((k) => k.indexOf('__reactFiber') === 0);
  const src = document.querySelector('a[href="/customizations"]') || document.querySelector('#root')?.firstElementChild;
  const key = src && fiberKey(src);
  for (let n = key ? src[key] : null; n; n = n.return) {
    const v = n.tag === 10 ? n.memoizedProps?.value : null;
    if (v && typeof v.navigate === 'function' && typeof v.buildRouteTree === 'function') {
      v.navigate({ to: '/c/$cascadeId', params: { cascadeId: id } });
      return 'router';
    }
  }
  location.assign('/c/' + id);
  return 'reload';
}

function portFiles() {
  const files = [];
  if (process.env.APPDATA) files.push(join(process.env.APPDATA, 'Antigravity', 'DevToolsActivePort'));
  files.push(
    join(homedir(), 'Library', 'Application Support', 'Antigravity', 'DevToolsActivePort'),
    join(homedir(), '.config', 'Antigravity', 'DevToolsActivePort'),
  );
  return files;
}

function readPort() {
  for (const f of portFiles()) {
    try {
      const port = parseInt(readFileSync(f, 'utf-8').split('\n')[0], 10);
      if (port > 0) return port;
    } catch { /* 文件不存在 */ }
  }
  return 0;
}

function evaluate(wsUrl, expression) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(wsUrl);
    const timer = setTimeout(() => { ws.close(); reject(new Error('timeout')); }, 5000);
    ws.onopen = () => ws.send(JSON.stringify({ id: 1, method: 'Runtime.evaluate', params: { expression, returnByValue: true } }));
    ws.onmessage = (ev) => {
      const m = JSON.parse(String(ev.data));
      if (m.id !== 1) return;
      clearTimeout(timer);
      ws.close();
      const r = m.result || {};
      if (r.exceptionDetails) reject(new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text || 'exception'));
      else resolve(r.result?.value);
    };
    ws.onerror = () => { clearTimeout(timer); reject(new Error('websocket error')); };
  });
}

async function hubPages() {
  const port = readPort();
  if (!port) throw new Error('未找到 DevToolsActivePort (需以 --remote-debugging-port 启动 Antigravity)');
  let targets;
  try {
    const res = await fetch(`http://127.0.0.1:${port}/json/list`, { signal: AbortSignal.timeout(3000) });
    targets = await res.json();
  } catch (err) {
    throw new Error(`调试端口 ${port} 不可用: ${err?.message || err}`);
  }
  return targets.filter((t) => t.type === 'page' && HUB_URL_RE.test(t.url || '') && t.webSocketDebuggerUrl);
}

const expression = `(${pageScript.toString()})(${JSON.stringify({ version: SCRIPT_VERSION, sidecarId: SIDECAR_ID, title: '任务' })})`;
export const navExpression = () => expression;
const syncExpression = `window.__agyKanbanNav?.version === ${JSON.stringify(SCRIPT_VERSION)} && (window.__agyKanbanNav.sync(), 'synced')`;
let injected = new Set();

// 在宿主中打开会话; 无法使用调试端口时返回 false, 由调用方回退。
export async function openInHost(id) {
  if (!ID_RE.test(id || '') || typeof WebSocket !== 'function') return false;
  let pages;
  try { pages = await hubPages(); } catch { return false; }
  // 优先当前停在看板页的窗口。
  const page = pages.find((t) => t.url.includes(encodeURIComponent('sidecar/' + SIDECAR_ID))) || pages[0];
  if (!page) return false;
  try {
    return Boolean(await evaluate(page.webSocketDebuggerUrl, `(${openScript.toString()})(${JSON.stringify(id)})`));
  } catch {
    return false;
  }
}

let lastStatus = '';

function report(status) {
  if (status !== lastStatus) console.log(`[kanban] nav: ${status}`);
  lastStatus = status;
}

export async function injectOnce() {
  let pages;
  try {
    pages = await hubPages();
  } catch (err) {
    report(err.message + ', 跳过');
    return [];
  }
  // 已注入的窗口每轮只发送短调用。页面重载丢失脚本时立即恢复。
  const current = new Set();
  const results = await Promise.all(pages.map(async ({ webSocketDebuggerUrl: url }) => {
    try {
      const synced = injected.has(url) && await evaluate(url, syncExpression);
      const result = synced || await evaluate(url, expression);
      current.add(url);
      return result;
    } catch (err) {
      return 'error: ' + (err?.message || err);
    }
  }));
  injected = current;
  report(results.length ? results.map((r) => (r === 'synced' ? 'injected' : r)).join(', ') : '没有 Hub 页面');
  return results;
}

export function startNavInject() {
  if (process.env.KANBAN_NAV_INJECT === '0') return;
  if (typeof WebSocket !== 'function') { report('当前 Node 不支持 WebSocket, 跳过'); return; }
  const loop = () => { injectOnce().catch(() => {}).finally(() => setTimeout(loop, TICK_MS)); };
  loop();
}
