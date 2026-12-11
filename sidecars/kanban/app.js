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
  const FILTERS = [
    { key: 'agent', label: 'Agent', get: (t) => (t.model ? [t.model] : []) },
    { key: 'tag', label: '标签', get: (t) => t.tags },
    { key: 'project', label: '项目', get: (t) => (t.project ? [t.project] : []) },
    { key: 'workspace', label: '工作区', get: (t) => (t.workspace ? [t.workspace] : []) },
  ];

  const ICONS = {
    input: '<svg width="13" height="13" viewBox="0 0 14 14"><circle cx="7" cy="7" r="5.2" fill="none" stroke="currentColor" stroke-width="1.3"/></svg>',
    running: '<svg class="spin" width="13" height="13" viewBox="0 0 14 14"><circle cx="7" cy="7" r="5.2" fill="none" stroke="currentColor" stroke-opacity=".25" stroke-width="1.5"/><path d="M7 1.8a5.2 5.2 0 0 1 5.2 5.2" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>',
    review: '<svg width="13" height="13" viewBox="0 0 14 14"><circle cx="7" cy="7" r="3" fill="currentColor"/></svg>',
    done: '<svg width="13" height="13" viewBox="0 0 14 14"><circle cx="7" cy="7" r="5.2" fill="none" stroke="currentColor" stroke-width="1.3"/><path d="M4.6 7.2l1.7 1.7 3.2-3.5" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round"/></svg>',
    collapse: '<svg width="12" height="12" viewBox="0 0 14 14"><path d="M5 2.5L1.5 7 5 11.5M9 2.5L12.5 7 9 11.5" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round"/></svg>',
    check: '<svg width="13" height="13" viewBox="0 0 14 14"><path d="M3 7.4l2.6 2.6L11 4.2" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/></svg>',
    close: '<svg width="10" height="10" viewBox="0 0 10 10"><path d="M2 2l6 6M8 2L2 8" stroke="currentColor" stroke-width="1.3" stroke-linecap="round"/></svg>',
    warn: '<svg width="12" height="12" viewBox="0 0 14 14"><circle cx="7" cy="7" r="5.2" fill="none" stroke="currentColor" stroke-width="1.2"/><path d="M7 4v3.4M7 9.4v.2" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/></svg>',
    archive: '<svg width="12" height="12" viewBox="0 0 14 14"><rect x="1.8" y="2.2" width="10.4" height="3" rx=".8" fill="none" stroke="currentColor" stroke-width="1.2"/><path d="M2.8 5.2v5.6a1 1 0 0 0 1 1h6.4a1 1 0 0 0 1-1V5.2M5.6 7.6h2.8" fill="none" stroke="currentColor" stroke-width="1.2" stroke-linecap="round"/></svg>',
    external: '<svg width="10" height="10" viewBox="0 0 12 12"><path d="M4.5 2.5h5v5M9.5 2.5L3 9" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round"/></svg>',
    bot: '<svg width="10" height="10" viewBox="0 0 12 12"><circle cx="6" cy="6" r="4.6" fill="none" stroke="currentColor" stroke-width="1.2"/><circle cx="6" cy="6" r="1.6" fill="currentColor"/></svg>',
  };
  const STATUS_COLOR = { input: 'var(--k-amber)', running: 'var(--k-blue)', review: 'var(--k-green)', done: 'var(--k-green)' };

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
    sel: Object.fromEntries(FILTERS.map((f) => [f.key, new Set(store.get('f.' + f.key, []))])),
    open: null,
  };
  let data = { tasks: [], now: Date.now(), source: 'ls' };
  let lastKey = '';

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
  function hue(name) {
    let x = 0;
    for (const c of name) x = (x * 31 + c.codePointAt(0)) >>> 0;
    return x % 360;
  }

  // ---- 过滤 ----
  function visibleTasks() {
    const q = ui.q.trim().toLowerCase();
    const cutoff = ui.range ? data.now - ui.range * 86400000 : 0;
    return data.tasks.filter((t) => {
      if (t.status === 'done' && cutoff && t.updateTime < cutoff) return false;
      for (const f of FILTERS) {
        const sel = ui.sel[f.key];
        if (sel.size && !f.get(t).some((v) => sel.has(v))) return false;
      }
      if (q) {
        const hay = [t.title, t.project, t.workspace, t.model, t.tags.join(' ')].join(' ').toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }

  function facet(f) {
    const m = new Map();
    for (const t of data.tasks) for (const v of f.get(t)) m.set(v, (m.get(v) || 0) + 1);
    for (const v of ui.sel[f.key]) if (!m.has(v)) m.set(v, 0);
    return [...m.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  }

  // ---- 动作 ----
  async function markSeen(body) {
    // 先乐观更新, 避免等待下一次轮询。
    for (const t of data.tasks) {
      if (body.all ? t.status === 'review' : (body.ids || []).includes(t.id)) {
        if (t.status === 'review') { t.status = 'done'; t.error = ''; }
      }
    }
    render(true);
    try {
      await api('/api/seen', { method: 'POST', body: JSON.stringify(body) });
    } catch { /* 下一次轮询会校正 */ }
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
    const before = data.tasks;
    data.tasks = data.tasks.filter((x) => x.id !== t.id);
    render(true);
    try {
      const res = await api('/api/archive', { method: 'POST', body: JSON.stringify({ id: t.id }) });
      if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || ('HTTP ' + res.status));
    } catch (err) {
      data.tasks = before;
      render(true);
      toast('归档失败：' + (err && err.message ? err.message : err));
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
    const showWs = t.workspace && t.workspace !== t.project;
    const crumb = h('div', { class: 'crumb' },
      t.project || t.workspace
        ? h('span', { class: 'pi', style: 'background:hsl(' + hue(t.project || t.workspace) + ' 45% 42%)' }, (t.project || t.workspace).slice(0, 1).toUpperCase())
        : null,
      h('span', { class: 'tx' }, t.project || t.workspace || '未分组'),
      showWs ? [h('span', { class: 'sep' }, '›'), h('span', { class: 'tx' }, t.workspace)] : null);

    const color = t.error ? 'var(--k-red)' : STATUS_COLOR[t.status];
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
      onkeydown: (e) => { if (e.key === 'Enter') openTask(t); } },
      crumb,
      h('div', { class: 'trow' }, h('span', { class: 'si', style: 'color:' + color, html: ICONS[t.status === 'review' ? 'review' : t.status] }), h('div', { class: 'title' }, t.title)),
      chips, errbox, meta, actions);
  }

  function renderColumn(col, tasks) {
    const collapsed = ui.collapsed.has(col.key);
    const head = h('div', { class: 'col-head' },
      h('span', { style: 'color:' + STATUS_COLOR[col.key], html: ICONS[col.icon] }),
      h('span', { class: 'name' }, col.name),
      h('span', { class: 'cnt' }, String(tasks.length)),
      h('span', { class: 'sp' }),
      col.key === 'review' && tasks.length
        ? h('button', { class: 'icobtn', title: '全部标记为已查看', onclick: () => markSeen({ all: true }), html: ICONS.check })
        : null,
      col.key === 'done'
        ? h('select', { title: '时间范围', onchange: (e) => { ui.range = Number(e.target.value); store.set('range', ui.range); render(true); } },
          RANGES.map(([v, l]) => h('option', { value: String(v), selected: v === ui.range }, l)))
        : null,
      h('button', { class: 'icobtn', title: collapsed ? '展开' : '收起', onclick: () => {
        if (collapsed) ui.collapsed.delete(col.key); else ui.collapsed.add(col.key);
        store.set('collapsed', [...ui.collapsed]); render(true);
      }, html: ICONS.collapse }));

    const body = h('div', { class: 'col-body', 'data-col': col.key },
      tasks.length
        ? tasks.map(renderCard)
        : h('div', { class: 'empty' }, h('span', { style: 'color:' + STATUS_COLOR[col.key], html: ICONS[col.icon].replace(/width="13" height="13"/, 'width="26" height="26"') }),
          h('div', { class: 't' }, col.empty[0]), h('div', { class: 'd' }, col.empty[1])));
    return h('section', { class: 'col' + (collapsed ? ' collapsed' : ''), 'data-key': col.key }, head, body);
  }

  function renderFilters() {
    const box = $('#filters');
    box.replaceChildren(...FILTERS.map((f) => {
      const sel = ui.sel[f.key];
      const wrap = h('div', { class: 'fwrap' });
      const btn = h('button', { class: 'fbtn' + (sel.size ? ' active' : '') + (ui.open === f.key ? ' open' : ''), onclick: (e) => {
        e.stopPropagation(); ui.open = ui.open === f.key ? null : f.key; renderFilters();
      } }, f.label, sel.size ? h('span', { class: 'n' }, String(sel.size)) : null, h('span', { class: 'caret' }, '▾'));
      wrap.append(btn);
      if (ui.open === f.key) {
        const opts = facet(f);
        const pop = h('div', { class: 'pop', onclick: (e) => e.stopPropagation() },
          opts.length ? opts.map(([v, n]) => h('button', { class: 'opt' + (sel.has(v) ? ' on' : ''), onclick: () => {
            if (sel.has(v)) sel.delete(v); else sel.add(v);
            store.set('f.' + f.key, [...sel]); renderFilters(); render(true);
          } }, h('span', { class: 'box' }, sel.has(v) ? '✓' : ''), h('span', { class: 'lbl', title: v }, v), h('span', { class: 'num' }, String(n))))
            : h('div', { class: 'none' }, '暂无可选项'),
          sel.size ? h('button', { class: 'clear', onclick: () => { sel.clear(); store.set('f.' + f.key, []); renderFilters(); render(true); } }, '清除') : null);
        wrap.append(pop);
      }
      return wrap;
    }));
  }

  function render(force) {
    const tasks = visibleTasks();
    const key = JSON.stringify([tasks.map((t) => [t.id, t.status, t.title, t.updateTime, t.error, t.model, Math.floor(data.now / 60000)]), [...ui.collapsed], ui.range]);
    if (!force && key === lastKey) return;
    lastKey = key;

    const scroll = {};
    document.querySelectorAll('.col-body').forEach((el) => { scroll[el.dataset.col] = el.scrollTop; });
    $('#count').textContent = tasks.length + ' 个任务';
    const src = $('#source');
    src.hidden = data.source === 'ls';
    src.textContent = data.source === 'ls' ? '' : (data.source === 'db' ? '离线数据（未连接语言服务）' : '无法读取会话');
    src.title = data.sourceError || '';
    const board = $('#board');
    board.replaceChildren(...COLUMNS.map((c) => renderColumn(c, tasks.filter((t) => t.status === c.key))));
    document.querySelectorAll('.col-body').forEach((el) => { el.scrollTop = scroll[el.dataset.col] || 0; });
  }

  async function poll() {
    if (document.hidden) return;
    try {
      const res = await api('/api/tasks');
      if (!res.ok) throw new Error('HTTP ' + res.status);
      data = await res.json();
      render(false);
      if (!ui.open) renderFilters();
    } catch (err) {
      console.error('[kanban] poll failed', err);
    }
  }

  function renderWidths() {
    if (!WIDTHS.some(([k]) => k === ui.width)) ui.width = 'medium';
    $('#board').dataset.width = ui.width;
    $('#widths').replaceChildren(...WIDTHS.map(([key, label, w]) => {
      const x = (14 - w) / 2;
      return h('button', { role: 'radio', 'aria-checked': String(ui.width === key), title: label, 'aria-label': label,
        html: '<svg width="14" height="14" viewBox="0 0 14 14"><rect x="' + x + '" y="1.5" width="' + w + '" height="11" rx="1.6" fill="none" stroke="currentColor" stroke-width="1.3"/></svg>',
        onclick: () => { ui.width = key; store.set('width', key); renderWidths(); } });
    }));
  }

  document.addEventListener('click', () => { if (ui.open) { ui.open = null; renderFilters(); } });
  $('#search').addEventListener('input', (e) => { ui.q = e.target.value; render(true); });
  document.addEventListener('visibilitychange', poll);

  renderWidths();
  renderFilters();
  render(true);
  poll();
  setInterval(poll, 3000);
})();
