(() => {
  'use strict';

  const COLUMNS = [
    { key: 'input', name: '待输入', icon: 'input', empty: ['没有等待你处理的任务', '运行中的任务需要权限或回答时会出现在这里'] },
    { key: 'running', name: '运行中', icon: 'running', empty: ['当前没有运行中的任务', '在任一工作区启动任务后会出现在这里'] },
    { key: 'review', name: '待查看', icon: 'review', empty: ['没有待查看的任务', '任务完成后会出现在这里'] },
    { key: 'done', name: '已完成', icon: 'done', empty: ['没有已完成的任务', '查看过的任务会出现在这里'] },
  ];
  const WIDTHS = [['narrow', '窄', 4], ['medium', '中', 7], ['wide', '宽', 10]];
  const RANGES = [[1, '1 天'], [7, '7 天'], [30, '30 天'], [0, '全部']];
  const ICONS = {
    input: '<svg viewBox="0 0 16 16"><path d="M3 2.5h10a1 1 0 0 1 1 1v7a1 1 0 0 1-1 1H7l-4 2.5v-2.5a1 1 0 0 1-1-1v-7a1 1 0 0 1 1-1Z"/><path d="M5.5 7h5"/></svg>',
    running: '<svg viewBox="0 0 16 16"><circle cx="8" cy="8" r="6.25"/><path d="M6.6 5.3 11 8l-4.4 2.7Z" fill="currentColor" stroke="none"/></svg>',
    review: '<svg viewBox="0 0 16 16"><path d="M1 8Q8-2 15 8 8 18 1 8Z"/><circle cx="8" cy="8" r="2.2"/></svg>',
    folder: '<svg viewBox="0 0 16 16"><path d="M1.5 12.5V3.3h5L8 5h6.5v7.5Z M2 12.5 4 7h10.5"/></svg>',
    done: '<svg width="13" height="13" viewBox="0 0 14 14"><circle cx="7" cy="7" r="5.2" fill="none" stroke="currentColor" stroke-width="1.3"/><path d="M4.6 7.2l1.7 1.7 3.2-3.5" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round"/></svg>',
    collapse: '<svg width="12" height="12" viewBox="0 0 14 14"><path d="M5 2.5L1.5 7 5 11.5M9 2.5L12.5 7 9 11.5" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round"/></svg>',
    check: '<svg width="13" height="13" viewBox="0 0 14 14"><path d="M3 7.4l2.6 2.6L11 4.2" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/></svg>',
    close: '<svg width="10" height="10" viewBox="0 0 10 10"><path d="M2 2l6 6M8 2L2 8" stroke="currentColor" stroke-width="1.3" stroke-linecap="round"/></svg>',
    warn: '<svg width="12" height="12" viewBox="0 0 14 14"><circle cx="7" cy="7" r="5.2" fill="none" stroke="currentColor" stroke-width="1.2"/><path d="M7 4v3.4M7 9.4v.2" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/></svg>',
    archive: '<svg width="12" height="12" viewBox="0 0 14 14"><rect x="1.8" y="2.2" width="10.4" height="3" rx=".8" fill="none" stroke="currentColor" stroke-width="1.2"/><path d="M2.8 5.2v5.6a1 1 0 0 0 1 1h6.4a1 1 0 0 0 1-1V5.2M5.6 7.6h2.8" fill="none" stroke="currentColor" stroke-width="1.2" stroke-linecap="round"/></svg>',
    external: '<svg width="10" height="10" viewBox="0 0 12 12"><path d="M4.5 2.5h5v5M9.5 2.5L3 9" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round"/></svg>',
    bot: '<svg width="10" height="10" viewBox="0 0 12 12"><circle cx="6" cy="6" r="4.6" fill="none" stroke="currentColor" stroke-width="1.2"/><circle cx="6" cy="6" r="1.6" fill="currentColor"/></svg>',
  };
  const STATUS_COLOR = { input: 'var(--k-amber)', running: 'var(--k-blue)', review: 'var(--k-purple)', done: 'var(--k-green)' };

  // ---- 本地偏好 ----
  const store = {
    get(k, d) { try { const v = localStorage.getItem('agy-kanban.' + k); return v == null ? d : JSON.parse(v); } catch { return d; } },
    set(k, v) { try { localStorage.setItem('agy-kanban.' + k, JSON.stringify(v)); } catch { /* 无存储权限 */ } },
  };

  const ui = {
    q: '',
    range: store.get('range', 7),
    collapsed: new Set(store.get('collapsed', [])),
    width: store.get('width', 'medium'),
  };
  let data = { tasks: [], now: Date.now(), source: 'ls' };
  const columns = new Map();
  let revision = 0;
  let nextTime = Infinity;
  let pendingSeen = 0;
  const archiving = new Set();

  const $ = (s) => document.querySelector(s);

  function h(tag, props, ...kids) {
    const el = document.createElement(tag);
    for (const [k, v] of Object.entries(props || {})) {
      if (v == null || v === false) continue;
      if (k === 'class') el.className = v;
      else if (k === 'html') el.innerHTML = v;
      else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
      else el.setAttribute(k, v === true ? '' : v);
    }
    for (const kid of kids.flat()) {
      if (kid == null || kid === false) continue;
      el.append(kid.nodeType ? kid : document.createTextNode(String(kid)));
    }
    return el;
  }

  const api = (url, opt) => (window.sidecar && window.sidecar.fetch ? window.sidecar.fetch(url, opt) : fetch(url, opt));

  // ---- 格式化 ----
  function ago(ts) {
    const s = Math.max(0, (data.now - ts) / 1000);
    const unit = s < 3600 ? 60 : s < 86400 ? 3600 : 86400;
    nextTime = Math.min(nextTime, ts + (Math.floor(s / unit) + 1) * unit * 1000);
    if (s < 60) return '刚刚';
    if (s < 3600) return Math.floor(s / 60) + ' 分钟前';
    if (s < 86400) return Math.floor(s / 3600) + ' 小时前';
    return Math.floor(s / 86400) + ' 天前';
  }
  function dur(ms) {
    const s = Math.round(ms / 1000);
    if (s < 60) return s + 's';
    const m = Math.floor(s / 60);
    if (m < 60) return m + 'm';
    const hh = Math.floor(m / 60);
    return hh + 'h' + (m % 60 ? (m % 60) + 'm' : '');
  }
  function groupedTasks() {
    const groups = new Map(COLUMNS.map(({ key }) => [key, []]));
    const q = ui.q.trim().toLowerCase();
    const cutoff = ui.range ? data.now - ui.range * 86400000 : 0;
    for (const t of data.tasks) {
      if (archiving.has(t.id) || (t.status === 'done' && t.updateTime < cutoff)) continue;
      if (t.status === 'done' && ui.range) nextTime = Math.min(nextTime, t.updateTime + ui.range * 86400000 + 1);
      if (q) {
        t.searchText ??= [t.title, t.project, t.workspace, t.model, ...t.tags].join(' ').toLowerCase();
        if (!t.searchText.includes(q)) continue;
      }
      groups.get(t.status).push(t);
    }
    return groups;
  }

  // ---- 动作 ----
  async function markSeen(body) {
    pendingSeen++;
    data.version = null;
    // 避免修改折叠列中缓存的卡片数据。
    data.tasks = data.tasks.map(t => t.status === 'review' && (body.all || body.ids.includes(t.id))
      ? { ...t, status: 'done', error: '' } : t);
    render();
    try {
      const res = await api('/api/seen', { method: 'POST', body: JSON.stringify(body) });
      if (!res.ok) throw new Error();
    } catch { toast('标记已查看失败'); }
    finally { pendingSeen--; revision++; }
  }

  async function openTask(t) {
    if (t.status === 'review') markSeen({ ids: [t.id] });
    let opened = false;
    try {
      const res = await api('/api/open', { method: 'POST', body: JSON.stringify({ id: t.id }) });
      opened = res.ok && (await res.json()).opened === true;
    } catch { /* 回退到侧边窗格 */ }
    if (!opened && window.sidecar && window.sidecar.ui && window.sidecar.ui.toggleConversation) {
      window.sidecar.ui.toggleConversation(t.id);
    }
  }

  async function archiveTask(t) {
    archiving.add(t.id);
    render();
    try {
      const res = await api('/api/archive', { method: 'POST', body: JSON.stringify({ id: t.id }) });
      if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || ('HTTP ' + res.status));
      data.version = null;
      data.tasks = data.tasks.filter((x) => x.id !== t.id);
    } catch (err) {
      toast('归档失败：' + (err && err.message ? err.message : err));
    } finally {
      revision++;
      archiving.delete(t.id);
      render();
    }
  }

  let toastTimer = 0;
  function toast(msg) {
    let el = document.getElementById('toast');
    if (!el) { el = h('div', { id: 'toast', class: 'toast', role: 'status' }); document.body.append(el); }
    el.textContent = msg;
    el.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { el.hidden = true; }, 4000);
  }

  // ---- 渲染 ----
  function renderCard(t) {
    const project = t.project || t.workspace || '未分组';
    const path = t.project && t.workspace && t.workspace !== t.project ? project + ' / ' + t.workspace : project;
    const crumb = h('div', { class: 'crumb', title: path },
      h('span', { html: ICONS.folder }), h('span', { class: 'tx' }, path));

    const chips = h('div', { class: 'chips' },
      t.model ? h('span', { class: 'chip model' }, h('span', { html: ICONS.bot }), t.model) : null,
      t.effort ? h('span', { class: 'chip' }, t.effort) : null,
      t.tags.map((g) => h('span', { class: 'chip tag' }, g)));

    const errbox = t.error
      ? h('div', { class: 'errbox' }, h('span', { html: ICONS.warn }), h('span', { class: 'm', title: t.error }, t.error),
        h('button', { class: 'icobtn', title: '忽略', onclick: (e) => { e.stopPropagation(); markSeen({ ids: [t.id] }); }, html: ICONS.close }))
      : null;

    const meta = h('div', { class: 'meta' },
      h('span', null, dur(t.durationMs)), h('span', null, '·'), h('span', null, ago(t.updateTime)));

    const actions = h('div', { class: 'actions' },
      h('button', { class: 'abtn archive', title: '归档此会话', onclick: (e) => { e.stopPropagation(); archiveTask(t); } },
        h('span', { html: ICONS.archive }), '归档'),
      h('button', { class: 'abtn', title: '进入会话', onclick: (e) => { e.stopPropagation(); openTask(t); } },
        '打开', h('span', { html: ICONS.external })));

    return h('div', { class: 'card' + (t.error ? ' err' : ''), role: 'button', tabindex: '0', title: t.title, onclick: () => openTask(t),
      onkeydown: (e) => { if (e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); openTask(t); } } },
      crumb,
      h('div', { class: 'title' }, t.title), chips, errbox, meta, actions);
  }

  function createColumn(col) {
    const count = h('span', { class: 'cnt' });
    const icon = () => h('span', { class: 'status', html: ICONS[col.icon] });
    const seen = col.key === 'review'
      ? h('button', { class: 'icobtn', title: '全部标记为已查看', onclick: () => markSeen({ all: true }), html: ICONS.check })
      : null;
    const range = col.key === 'done'
      ? h('select', { title: '时间范围', onchange: (e) => {
        ui.range = Number(e.target.value);
        store.set('range', ui.range);
        render();
      } }, RANGES.map(([v, l]) => h('option', { value: String(v), selected: v === ui.range }, l)))
      : null;
    const toggle = h('button', { class: 'icobtn', html: ICONS.collapse, onclick: () => {
      if (!ui.collapsed.delete(col.key)) ui.collapsed.add(col.key);
      store.set('collapsed', [...ui.collapsed]);
      render();
    } });
    const head = h('div', { class: 'col-head' }, icon(), h('span', { class: 'name' }, col.name),
      count, h('span', { class: 'sp' }), seen, range, toggle);
    const body = h('div', { class: 'col-body', 'data-col': col.key });
    const section = h('section', { class: 'col', 'data-key': col.key, 'aria-label': col.name,
      style: '--status:' + STATUS_COLOR[col.key] }, head, body);
    $('#board').append(section);
    return { section, body, toggle, count, seen, icon, cards: new Map() };
  }

  function sameCard(a, b) {
    return a.title === b.title && a.project === b.project && a.workspace === b.workspace &&
      a.model === b.model && a.effort === b.effort && a.error === b.error &&
      a.tags.length === b.tags.length && a.tags.every((tag, i) => tag === b.tags[i]);
  }

  function updateColumn(col, tasks) {
    const view = columns.get(col.key);
    const { section, body, toggle, count, seen, cards } = view;
    const collapsed = ui.collapsed.has(col.key);
    if (view.collapsed !== collapsed) {
      view.collapsed = collapsed;
      section.classList.toggle('collapsed', collapsed);
      toggle.title = collapsed ? '展开' : '收起';
      toggle.setAttribute('aria-expanded', String(!collapsed));
    }
    if (count.textContent !== String(tasks.length)) count.textContent = String(tasks.length);
    if (seen && seen.hidden !== !tasks.length) seen.hidden = !tasks.length;
    if (collapsed) return;
    if (!tasks.length) {
      const message = ui.q.trim() ? ['没有匹配的任务', '请尝试其他关键词'] : col.empty;
      if (view.empty !== message[0]) {
        cards.clear();
        view.empty = message[0];
        body.replaceChildren(h('div', { class: 'empty' }, view.icon(),
          h('div', { class: 't' }, message[0]), h('div', { class: 'd' }, message[1])));
      }
      return;
    }
    if (view.empty) { body.replaceChildren(); view.empty = null; }

    // 先移除离开的卡片，避免一张卡片移走时重排所有后续节点。
    const ids = new Set(tasks.map(t => t.id));
    for (const [id, card] of cards) {
      if (!ids.has(id)) { card.node.remove(); cards.delete(id); }
    }
    let cursor = body.firstChild;
    for (const t of tasks) {
      let card = cards.get(t.id);
      if (!card || !sameCard(card.task, t)) {
        const node = renderCard(t);
        if (card) {
          if (cursor === card.node) cursor = node;
          card.node.replaceWith(node);
        }
        card = { task: t, node, meta: node.querySelector('.meta') };
        cards.set(t.id, card);
      } else {
        const duration = dur(t.durationMs);
        const age = ago(t.updateTime);
        if (card.meta.firstChild.textContent !== duration) card.meta.firstChild.textContent = duration;
        if (card.meta.lastChild.textContent !== age) card.meta.lastChild.textContent = age;
      }
      if (cursor !== card.node) body.insertBefore(card.node, cursor);
      cursor = card.node.nextSibling;
    }
  }

  function render() {
    nextTime = Infinity;
    const src = $('#source');
    const message = data.source === 'ls' ? '' : (data.source === 'db' ? '离线数据' : '无法读取会话');
    if (src.textContent !== message) {
      src.hidden = !message;
      src.textContent = message;
    }
    if (src.title !== (data.sourceError || '')) src.title = data.sourceError || '';
    const groups = groupedTasks();
    for (const col of COLUMNS) updateColumn(col, groups.get(col.key));
  }

  let timer;
  let polling = false;
  async function poll() {
    clearTimeout(timer);
    if (document.hidden || polling) return;
    polling = true;
    const version = revision;
    try {
      const res = await api(data.version ? '/api/tasks?version=' + encodeURIComponent(data.version) : '/api/tasks');
      if (!res.ok) throw new Error('HTTP ' + res.status);
      const next = await res.json();
      if (pendingSeen || version !== revision) return;
      if (next.changes) {
        const refresh = next.now >= nextTime || next.now < data.now ||
          next.source !== data.source || next.sourceError !== data.sourceError;
        let renderNeeded = refresh;
        for (const [i, task] of next.changes) {
          const old = data.tasks[i];
          data.tasks[i] = task;
          if (renderNeeded) continue;
          if (task.id !== old.id || task.status !== old.status || task.updateTime !== old.updateTime || !sameCard(old, task)) {
            renderNeeded = true;
          } else if (!ui.collapsed.has(task.status)) {
            // 仅耗时变化时直接更新对应卡片，保留其它卡片和搜索缓存。
            task.searchText = old.searchText;
            const meta = columns.get(task.status).cards.get(task.id)?.meta;
            const duration = dur(task.durationMs);
            if (meta && meta.firstChild.textContent !== duration) meta.firstChild.textContent = duration;
          }
        }
        data = { ...next, tasks: data.tasks };
        if (!renderNeeded) return;
      } else {
        data = next;
      }
      render();
    } catch (err) {
      data.source = 'none';
      data.sourceError = String(err);
      render();
    } finally {
      polling = false;
      if (!document.hidden) timer = setTimeout(poll, 3000);
    }
  }

  function renderWidths() {
    if (!WIDTHS.some(([k]) => k === ui.width)) ui.width = 'medium';
    $('#root').dataset.width = ui.width;
    $('#widths').replaceChildren(...WIDTHS.map(([key, label, w]) => {
      const x = (14 - w) / 2;
      return h('button', { role: 'radio', 'aria-checked': String(ui.width === key), title: label, 'aria-label': label,
        html: '<svg width="14" height="14" viewBox="0 0 14 14"><rect x="' + x + '" y="1.5" width="' + w + '" height="11" rx="1.6" fill="none" stroke="currentColor" stroke-width="1.3"/></svg>',
        onclick: () => { ui.width = key; store.set('width', key); renderWidths(); } });
    }));
  }

  let searchFrame;
  $('#search').addEventListener('input', (e) => {
    ui.q = e.target.value;
    cancelAnimationFrame(searchFrame);
    searchFrame = requestAnimationFrame(render);
  });
  document.addEventListener('visibilitychange', poll);

  renderWidths();
  for (const col of COLUMNS) columns.set(col.key, createColumn(col));
  poll();
})();
