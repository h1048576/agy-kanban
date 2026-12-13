/**
 * 任务看板数据层 (只读 + 一个本地 state.json)。
 *
 * 会话列表来自 LS 的 ConversationService; LS 不可用时回退读取
 * conversation_summaries.db。transcript 末尾用来补充模型 / 错误 / 待输入信息。
 */
import { randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { open, readFile, readdir, stat } from 'node:fs/promises';
import { homedir } from 'node:os';
import { basename, dirname, join } from 'node:path';

const ID_RE = /^[0-9a-f-]{8,}$/i;
const TAIL_BYTES = 192 * 1024;
const MAX_LIST = 400;
const MAX_ENRICH = 200;
const LIST_TTL_MS = 2000;

const EFFORT_RE = /[-_ ](xhigh|high|medium|low|max|minimal)$/i;
// 这些 step 不代表任务本身的进展, 判断「最后一步」时跳过。
const NOISE_TYPES = new Set(['SYSTEM_MESSAGE', 'EPHEMERAL_MESSAGE', 'CHECKPOINT', 'CONVERSATION_HISTORY']);
const WAITING_STATUS_RE = /WAIT|PENDING|AWAIT|APPROVAL|BLOCK/i;
const ASK_TOOL_RE = /^(notify_user|ask_user|ask_question|request_user_input|request_review)/i;

const home = homedir();

// LS 注入的 ANTIGRAVITY_EXECUTABLE_DATA_DIR 是本 sidecar 自己的数据目录
// (<appData>/sidecar_data/<plugin>/<sidecar>/data), app 数据目录在它的祖先里。
function appDataFromSidecarDir(dir) {
  for (let d = dir; d && d !== dirname(d); d = dirname(d)) {
    if (basename(d) === 'sidecar_data') return dirname(d);
  }
  return '';
}

export function appDataDir() {
  return process.env.ANTIGRAVITY_SIDECAR_APP_DATA_DIR
    || appDataFromSidecarDir(process.env.ANTIGRAVITY_EXECUTABLE_DATA_DIR || '')
    || join(home, '.gemini', 'antigravity');
}

const dataDir = () => process.env.KANBAN_DATA_DIR
  || process.env.ANTIGRAVITY_EXECUTABLE_DATA_DIR
  || join(appDataDir(), 'sidecar_data', 'agy-kanban', 'kanban', 'data');

// ---------- 已读状态 ----------

let state = null;

function loadState() {
  if (state) return state;
  try {
    state = JSON.parse(readFileSync(join(dataDir(), 'state.json'), 'utf-8'));
  } catch {
    state = null;
  }
  if (!state || typeof state !== 'object') state = {};
  if (!Number.isFinite(state.baseline)) {
    // 首次运行: 此前的会话一律视为已查看, 避免「待查看」列被历史会话淹没。
    state.baseline = Date.now();
    persistState();
  }
  if (!state.seen || typeof state.seen !== 'object') state.seen = {};
  return state;
}

function persistState() {
  try {
    const dir = dataDir();
    mkdirSync(dir, { recursive: true });
    const tmp = join(dir, 'state.json.tmp');
    writeFileSync(tmp, JSON.stringify(state));
    renameSync(tmp, join(dir, 'state.json'));
  } catch (err) {
    console.error('[kanban] persist state failed:', err?.message || err);
  }
}

export function markSeen(ids, all = false) {
  const s = loadState();
  const now = Date.now();
  const targets = all ? (lastSnapshotIds.review || []) : ids;
  for (const id of targets) {
    if (typeof id === 'string' && ID_RE.test(id)) s.seen[id] = now;
  }
  const keys = Object.keys(s.seen);
  if (keys.length > 5000) {
    keys.sort((a, b) => s.seen[a] - s.seen[b]).slice(0, keys.length - 5000).forEach((k) => delete s.seen[k]);
  }
  persistState();
}

let lastSnapshotIds = {};

// ---------- 项目配置 ----------

let projectCache = { at: 0, map: new Map(), files: new Map() };

function uriToName(uri) {
  if (typeof uri !== 'string' || !uri) return '';
  let p = uri;
  try { p = decodeURIComponent(uri); } catch { /* 保留原样 */ }
  p = p.replace(/^file:\/*/i, '').replace(/[\\/]+$/, '');
  return basename(p);
}

async function loadProjects() {
  const now = Date.now();
  if (now - projectCache.at < 10_000) return projectCache.map;
  const map = new Map();
  const files = new Map();
  const dir = join(home, '.gemini', 'config', 'projects');
  try {
    const names = (await readdir(dir)).filter(f => f.endsWith('.json'));
    for (let i = 0; i < names.length; i += 8) {
      const entries = await Promise.all(names.slice(i, i + 8).map(async f => {
        try {
          const path = join(dir, f);
          const { mtimeMs, size } = await stat(path);
          const hit = projectCache.files.get(f);
          if (hit && hit.mtimeMs === mtimeMs && hit.size === size) return hit;
          const j = JSON.parse(await readFile(path, 'utf-8'));
          const res = j?.projectResources?.resources?.[0];
          const uri = res?.folderUri || res?.gitFolder?.folderUri || '';
          return { f, mtimeMs, size, id: j.id || f.slice(0, -5), name: j.name || '', workspace: uriToName(uri) };
        } catch { return null; }
      }));
      for (const entry of entries) {
        if (!entry) continue;
        files.set(entry.f, entry);
        map.set(entry.id, entry);
      }
    }
  } catch { /* 目录不存在 */ }
  projectCache = { at: now, map, files };
  return map;
}

// ---------- 会话列表 ----------

async function callLS(method, body) {
  const addr = process.env.ANTIGRAVITY_LS_ADDRESS;
  const csrf = process.env.ANTIGRAVITY_CSRF_TOKEN;
  if (!addr || !csrf) throw new Error('LS 环境变量缺失');
  const res = await fetch(`http://${addr}/product.v1.ConversationService/${method}`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Connect-Protocol-Version': '1',
      'x-antigravity-csrf-token': csrf,
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(8000),
  });
  if (!res.ok) throw new Error(`${method} HTTP ${res.status}`);
  return res.json();
}

function normalizeLS(c) {
  const meta = c?.metadata || {};
  const ann = c?.annotations || {};
  const st = c?.state || {};
  const tags = [...new Set([...(ann.tags || []), ...(meta.tags || [])].filter((t) => typeof t === 'string' && t))];
  return {
    id: c?.id || '',
    title: (ann.title || st.summary || '').trim(),
    createTime: Date.parse(meta.createTime || '') || 0,
    updateTime: Date.parse(st.updateTime || '') || 0,
    runState: st.runState || 'RUN_STATE_IDLE',
    projectId: meta.projectId || '',
    tags,
    parent: meta.parentConversationId || '',
    workspace: '',
    archived: Boolean(ann.archived),
  };
}

async function listFromLS() {
  const out = [];
  let pageToken = '';
  while (out.length < MAX_LIST) {
    const body = { pageSize: 100, includeArchived: false };
    if (pageToken) body.pageToken = pageToken;
    const r = await callLS('ListConversations', body);
    for (const c of r?.conversations || []) out.push(normalizeLS(c));
    pageToken = r?.nextPageToken || '';
    if (!pageToken) break;
  }
  return out.filter((c) => c.id && !c.parent && !c.archived);
}

async function listFromDb() {
  const { DatabaseSync } = await import('node:sqlite');
  const db = new DatabaseSync(join(appDataDir(), 'conversation_summaries.db'), { readOnly: true });
  try {
    const rows = db.prepare(
      `SELECT conversation_id, title, preview, last_modified_time, workspace_uris, status, project_id, parent_conversation_id
       FROM conversation_summaries WHERE parent_conversation_id = '' ORDER BY last_modified_time DESC LIMIT ?`,
    ).all(MAX_LIST);
    return rows.map((r) => {
      let ws = '';
      try { ws = uriToName(JSON.parse(r.workspace_uris || '[]')[0]); } catch { /* 无工作区 */ }
      const t = Date.parse(r.last_modified_time) || 0;
      return {
        id: r.conversation_id,
        title: (r.title || r.preview || '').trim(),
        createTime: t,
        updateTime: t,
        runState: /IDLE/.test(r.status || '') ? 'RUN_STATE_IDLE' : 'RUN_STATE_RUNNING',
        projectId: r.project_id || '',
        tags: [],
        parent: '',
        workspace: ws,
        archived: false,
      };
    });
  } finally {
    db.close();
  }
}

let listCache = { at: 0, source: '', error: '', list: [], sorted: [], pending: null };

async function getList() {
  const now = Date.now();
  if (listCache.pending) return listCache.pending;
  if (now - listCache.at < LIST_TTL_MS) return listCache;
  listCache.pending = (async () => {
    let source = 'ls';
    let error = '';
    let list;
    try {
      list = await listFromLS();
    } catch (lsErr) {
      error = String(lsErr?.message || lsErr);
      source = 'db';
      try {
        list = await listFromDb();
      } catch (dbErr) {
        list = [];
        error += '; ' + String(dbErr?.message || dbErr);
        source = 'none';
      }
    }
    const sorted = [...list].sort((a, b) => b.updateTime - a.updateTime);
    listCache = { at: Date.now(), source, error, list, sorted, pending: null };
    return listCache;
  })();
  return listCache.pending;
}

// ---------- transcript 补充信息 ----------

const transcriptCache = new Map();

async function readTail(path, conversation, now) {
  const hit = transcriptCache.get(path);
  const { updateTime, runState } = conversation;
  // 空闲历史的时间戳未变时降低检查频率。活跃、刚结束和等待输入的会话每轮检查。
  if (hit && runState === 'RUN_STATE_IDLE' && hit.runState === runState &&
      hit.updateTime === updateTime && now - updateTime > 60_000 &&
      !hit.info?.needsInput && now - hit.checkedAt < 30_000) return hit.info;

  let info = null;
  let st;
  try {
    st = await stat(path);
    if (hit && hit.mtimeMs === st.mtimeMs && hit.size === st.size) {
      info = hit.info;
    } else {
      const file = await open(path, 'r');
      try {
        info = await analyze(file, st.size);
      } finally {
        await file.close();
      }
    }
  } catch (err) {
    if (err.code !== 'ENOENT') return null;
    st = null;
  }
  transcriptCache.set(path, { checkedAt: now, updateTime, runState, mtimeMs: st?.mtimeMs, size: st?.size, info });
  if (transcriptCache.size > 600) transcriptCache.delete(transcriptCache.keys().next().value);
  return info;
}

async function analyze(file, size) {
  let model = '';
  let lastUserAt = 0;
  let last = null;
  // 先读末尾 16 KiB。信息不全时才读剩余范围，按字节拼接跨块的行。
  const start = Math.max(0, size - TAIL_BYTES);
  let end = size;
  let partial = Buffer.alloc(0);
  while (end > start && !(last && model && lastUserAt)) {
    const length = end === size ? Math.min(size, 16 * 1024) : end - start;
    end -= length;
    const buf = Buffer.allocUnsafe(length + partial.length);
    const { bytesRead } = await file.read(buf, 0, length, end);
    if (bytesRead !== length) throw new Error('日志读取期间发生变化');
    partial.copy(buf, length);
    let right = buf.length;
    while (right > 0) {
      const newline = buf.lastIndexOf(10, right - 1);
      if (newline < 0 && end > 0) {
        partial = buf.subarray(0, right);
        break;
      }
      const line = buf.toString('utf8', newline + 1, right);
      right = newline;
      if (!line) continue;
      // 已确定最后一步时，跳过无关的大段工具输出。保留可能含转义字段名的行。
      if (last && (model || !line.includes('"model"')) &&
          (lastUserAt || !line.includes('"USER_INPUT"')) && !line.includes('\\u')) continue;
      let j;
      try { j = JSON.parse(line); } catch { continue; }
      if (!j) continue;
      if (!model && j.model) model = j.model;
      if (!lastUserAt && j.type === 'USER_INPUT') lastUserAt = Date.parse(j.created_at) || lastUserAt;
      if (!last && !NOISE_TYPES.has(j.type)) last = j;
      if (last && model && lastUserAt) break;
    }
  }
  let error = '';
  let needsInput = false;
  if (last) {
    if (last.type === 'ERROR_MESSAGE') {
      error = String(last.error || last.content || '').replace(/^API error \(attempt \d+\):\s*/, '').slice(0, 300);
    }
    if (WAITING_STATUS_RE.test(last.status || '')) needsInput = true;
    if (last.type === 'PLANNER_RESPONSE' && (last.tool_calls || []).some((t) => ASK_TOOL_RE.test(t?.name || ''))) needsInput = true;
  }
  return { model, lastUserAt, error, needsInput };
}

async function enrichList(sorted) {
  const now = Date.now();
  const root = join(appDataDir(), 'brain');
  const info = new Array(Math.min(MAX_ENRICH, sorted.length));
  let next = 0;
  async function worker() {
    while (next < info.length) {
      const i = next++;
      const c = sorted[i];
      if (!ID_RE.test(c.id)) continue;
      const path = join(root, c.id, '.system_generated', 'logs', 'transcript.jsonl');
      info[i] = await readTail(path, c, now);
    }
  }
  await Promise.all(Array.from({ length: Math.min(6, info.length) }, worker));
  return info;
}

// ---------- 快照 ----------

function splitModel(raw) {
  const m = EFFORT_RE.exec(raw || '');
  return m ? { model: raw.slice(0, m.index), effort: m[1].toLowerCase() } : { model: raw || '', effort: '' };
}

async function buildSnapshot() {
  const s = loadState();
  const projectsPending = loadProjects();
  const { source, error, sorted } = await getList();
  const [details, projects] = await Promise.all([enrichList(sorted), projectsPending]);
  const now = Date.now();
  const ids = { review: [] };

  const tasks = sorted.map((c, i) => {
    const info = details[i];
    const project = projects.get(c.projectId);
    const running = c.runState === 'RUN_STATE_RUNNING' || c.runState === 'RUN_STATE_CANCELLING';
    const seenAt = Math.max(s.seen[c.id] || 0, s.baseline);
    const { model, effort } = splitModel(info?.model);
    let status;
    if (info?.needsInput && (running || c.updateTime > seenAt)) status = 'input';
    else if (running) status = 'running';
    else if (c.updateTime > seenAt) status = 'review';
    else status = 'done';
    if (status === 'review') ids.review.push(c.id);
    const startedAt = info?.lastUserAt || c.createTime || c.updateTime;
    const endedAt = running ? now : c.updateTime;
    return {
      id: c.id,
      title: c.title || '(未命名任务)',
      project: project?.name || '',
      workspace: c.workspace || project?.workspace || '',
      model,
      effort,
      tags: c.tags,
      status,
      error: status === 'review' ? info?.error || '' : '',
      durationMs: Math.max(0, endedAt - startedAt),
      updateTime: c.updateTime,
    };
  });

  lastSnapshotIds = ids;
  return { source, sourceError: error, now, tasks };
}

function sameTask(a, b) {
  return a.id === b.id && a.updateTime === b.updateTime && a.durationMs === b.durationMs &&
    a.status === b.status && a.title === b.title && a.project === b.project &&
    a.workspace === b.workspace && a.model === b.model && a.effort === b.effort &&
    a.error === b.error && a.tags.length === b.tags.length && a.tags.every((tag, i) => tag === b.tags[i]);
}

let previous;
let pendingSnapshot;

// 多个窗格同时轮询只做一次日志读取。仅在客户端持有上一版完整列表时按位置更新。
async function refresh() {
  const full = await buildSnapshot();
  const from = previous?.version;
  const changes = [];
  const { tasks } = full;
  const sameLength = previous?.tasks.length === tasks.length;
  if (sameLength) {
    for (let i = 0; i < tasks.length; i++) {
      if (!sameTask(previous.tasks[i], tasks[i])) changes.push([i, tasks[i]]);
    }
  }
  full.version = sameLength && !changes.length ? from : randomUUID();
  previous = full;
  const delta = sameLength && changes.length <= tasks.length / 2
    ? { version: full.version, source: full.source, sourceError: full.sourceError, now: full.now, changes }
    : null;
  return { full, from, delta };
}

export async function snapshot(version) {
  pendingSnapshot ??= refresh().finally(() => { pendingSnapshot = null; });
  const { full, from, delta } = await pendingSnapshot;
  return delta && version === from ? delta : full;
}

export async function archive(id) {
  if (typeof id !== 'string' || !ID_RE.test(id)) throw new Error('无效的会话 ID');
  await callLS('UpdateConversation', { conversationId: id, annotations: { archived: true } });
  if (listCache.pending) await listCache.pending;
  listCache.list = listCache.list.filter((c) => c.id !== id);
  listCache.sorted = listCache.sorted.filter((c) => c.id !== id);
  listCache.at = 0;
}

export async function rawSample(n = 3) {
  const { list } = await getList();
  let ls = null;
  try { ls = (await callLS('ListConversations', { pageSize: n, includeArchived: false })); } catch (e) { ls = { error: String(e?.message || e) }; }
  return { normalized: list.slice(0, n), ls };
}
