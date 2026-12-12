/* 生活备忘录 — UI, storage on the phone, sync with the Google Sheet. */
(function () {
  'use strict';

  var M = window.Memo;
  var SYNC_URL = (window.MEMO_CONFIG || {}).syncUrl || '';
  var DEFAULT_CATS = ['家里', '购物', '账单', '车', '健康', '孩子'];
  var WEEK = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];

  var LS = {
    get: function (k, d) { try { var v = localStorage.getItem('memo.' + k); return v === null ? d : JSON.parse(v); } catch (e) { return d; } },
    set: function (k, v) { localStorage.setItem('memo.' + k, JSON.stringify(v)); }
  };

  var state = {
    items: LS.get('items', []),
    token: LS.get('token', ''),
    lastSync: LS.get('lastSync', 0),
    dirty: LS.get('dirty', false),
    cat: '',
    tab: 'todo',
    noteEditing: null,
    starOnly: false,
    showDone: false,
    editing: null,
    syncing: false,
    syncError: ''
  };

  var $ = function (id) { return document.getElementById(id); };

  // A sync code can also arrive in the address (#k=...) the first time the app is opened.
  (function takeTokenFromUrl() {
    var m = /[#&?]k=([a-z0-9]+)/i.exec(location.hash + location.search);
    if (m) {
      state.token = m[1];
      LS.set('token', state.token);
      history.replaceState(null, '', location.pathname);
    }
  })();

  function today() { return M.ymd(new Date()); }

  function save(changed) {
    LS.set('items', state.items);
    if (changed) { state.dirty = true; LS.set('dirty', true); scheduleSync(800); }
    render();
  }

  function dueLabel(due) {
    if (!due) return '';
    var t = today();
    if (due === t) return '今天';
    if (due === M.addDays(t, 1)) return '明天';
    if (due === M.addDays(t, -1)) return '昨天';
    var d = new Date(due + 'T00:00:00');
    var diff = Math.round((d - new Date(t + 'T00:00:00')) / 86400000);
    var md = (d.getMonth() + 1) + '月' + d.getDate() + '日';
    if (diff > 0 && diff < 7) return WEEK[d.getDay()] + ' ' + md;
    if (diff < 0) return md + '（过了 ' + (-diff) + ' 天）';
    return md;
  }

  var REPEAT_TEXT = { daily: '每天', weekly: '每周', monthly: '每月', yearly: '每年' };
  var RING_LEN = 2 * Math.PI * 24;

  function el(tag, cls, text) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text !== undefined) e.textContent = text;
    return e;
  }

  function tickItem(id, row) {
    var it = state.items.filter(function (x) { return x.id === id; })[0];
    if (row) row.classList.add('flash');
    setTimeout(function () {
      state.items = M.toggleDone(state.items, id, Date.now(), today());
      save(true);
    }, it && !it.done ? 200 : 0);
  }

  function metaParts(it, t) {
    var out = [];
    if (!it.done && M.isUrgent(it, t)) out.push({ text: '★ 要紧', cls: 'star' });
    var w = M.whenLabel(it, t);
    if (w) out.push({ text: w.text, cls: it.done ? '' : (w.kind === 'today' ? 'now' : (w.kind === 'late' ? 'late' : '')) });
    if (it.repeat) out.push({ text: '↻ ' + REPEAT_TEXT[it.repeat], cls: 'rep' });
    return out;
  }

  function itemRow(it) {
    var t = today();
    var row = el('div', 'item' + (it.done ? ' is-done' : '') + (!it.done && M.isUrgent(it, t) ? ' star' : ''));
    var tick = el('button', 'tick');
    tick.type = 'button';
    tick.setAttribute('aria-label', it.done ? '取消完成：' + it.title : '完成：' + it.title);
    tick.addEventListener('click', function (ev) { ev.stopPropagation(); tickItem(it.id, row); });
    var body = el('div', 'body');
    body.appendChild(el('div', 'ttl', it.title));
    var parts = metaParts(it, t);
    if (it.note) parts.push({ text: it.note, cls: 'note' });
    if (parts.length) {
      var m = el('div', 'meta');
      parts.forEach(function (x) { m.appendChild(el('span', x.cls, x.text)); });
      body.appendChild(m);
    }
    row.appendChild(tick);
    row.appendChild(body);
    if (it.cat) row.appendChild(el('span', 'tag', it.cat));
    row.addEventListener('click', function () { openEditor(it.id); });
    return row;
  }

  function render() {
    var t = today();
    var now = new Date();
    $('dateLine').textContent = WEEK[now.getDay()] + ' · ' + (now.getMonth() + 1) + '月' + now.getDate() + '日';

    var live = state.items.filter(function (it) { return !it.deleted && it.kind !== 'note'; });
    var openAll = M.sortOpen(state.items, '', t);
    var stars = openAll.filter(function (it) { return M.isUrgent(it, t); });
    var doneToday = live.filter(function (it) { return it.done && it.doneAt && M.ymd(new Date(it.doneAt)) === t; });
    var onPlate = openAll.filter(function (it) { return M.isUrgent(it, t) || (it.due && it.due <= t); }).length + doneToday.length;

    // left card: ticked today; the ring fills against what is on today's plate (要紧 + due today)
    $('doneNum').textContent = doneToday.length;
    var ring = $('ringFg');
    ring.style.strokeDasharray = RING_LEN;
    ring.style.strokeDashoffset = RING_LEN * (1 - (onPlate ? doneToday.length / onPlate : 0));

    // right card: 要紧
    var sc = $('starCard');
    $('starNum').textContent = stars.length;
    $('starFirst').textContent = stars.length ? stars[0].title + (stars.length > 1 ? ' 等' : '') : '没有标要紧的';
    sc.classList.toggle('zero', !stars.length);
    if (!stars.length) state.starOnly = false;
    sc.classList.toggle('on', !!state.starOnly);
    sc.setAttribute('aria-pressed', state.starOnly ? 'true' : 'false');

    // big card
    var first = M.pickFirst(openAll, t);
    var nextEl = $('next');
    nextEl.hidden = !first || !!state.starOnly;
    if (first) {
      $('nextTitle').textContent = first.title;
      var bits = metaParts(first, t).filter(function (x) { return x.cls !== 'star'; }).map(function (x) { return x.text; });
      if (first.cat) bits.push(first.cat);
      if (first.note) bits.push(first.note);
      $('nextMeta').textContent = bits.join(' · ');
      nextEl.dataset.id = first.id;
    }

    // categories
    var cats = {};
    openAll.forEach(function (it) { if (it.cat) cats[it.cat] = (cats[it.cat] || 0) + 1; });
    if (state.cat && !cats[state.cat]) state.cat = '';
    var nav = $('cats');
    nav.innerHTML = '';
    var names = Object.keys(cats).sort();
    if (names.length > 1 || state.cat) {
      [''].concat(names).forEach(function (c) {
        var b = el('button', 'chip' + (state.cat === c ? ' on' : ''), c ? c + ' ' + cats[c] : '全部 ' + openAll.length);
        b.type = 'button';
        b.setAttribute('aria-pressed', state.cat === c ? 'true' : 'false');
        b.addEventListener('click', function () { state.cat = c; render(); });
        nav.appendChild(b);
      });
    }

    // one list: 要紧 first, then in the order added (the big card's item is not repeated)
    var list = $('list');
    list.innerHTML = '';
    var shown = M.sortOpen(state.items, state.cat, t).filter(function (it) {
      if (state.starOnly) return M.isUrgent(it, t);
      return !(first && !nextEl.hidden && it.id === first.id);
    });
    if (!shown.length && nextEl.hidden) list.appendChild(el('p', 'empty', '没有要做的事。在下面加一件。'));
    var box = el('div', 'items');
    shown.forEach(function (it) { box.appendChild(itemRow(it)); });
    list.appendChild(box);

    // done
    var done = live.filter(function (it) { return it.done && (!state.cat || it.cat === state.cat); })
      .sort(function (a, b) { return b.doneAt - a.doneAt; }).slice(0, 50);
    $('doneToggle').textContent = (state.showDone ? '▾ ' : '▸ ') + '已完成 ' + done.length;
    $('doneSection').hidden = !done.length || state.starOnly;
    var dl = $('doneList');
    dl.hidden = !state.showDone;
    dl.innerHTML = '';
    if (state.showDone) done.forEach(function (it) { dl.appendChild(itemRow(it)); });

    var all = {};
    DEFAULT_CATS.forEach(function (c) { all[c] = 1; });
    state.items.forEach(function (it) { if (it.cat) all[it.cat] = 1; });
    var dlist = $('catList');
    dlist.innerHTML = '';
    Object.keys(all).forEach(function (c) { var o = document.createElement('option'); o.value = c; dlist.appendChild(o); });
    renderNotes();
    renderSync();
  }

  // ---- notes ----
  function renderNotes() {
    var notes = state.tab === 'notes';
    $('todoView').hidden = notes;
    $('notesView').hidden = !notes;
    $('tabTodo').setAttribute('aria-selected', notes ? 'false' : 'true');
    $('tabNotes').setAttribute('aria-selected', notes ? 'true' : 'false');
    $('addInput').placeholder = notes ? '新笔记的标题…' : '加一件事…';
    var box = $('notesView');
    box.innerHTML = '';
    if (!notes) return;
    var list = state.items.filter(function (it) { return it.kind === 'note' && !it.deleted; })
      .sort(function (a, b) { return b.updated - a.updated; });
    if (!list.length) { box.appendChild(el('p', 'empty', '还没有笔记。在下面写个标题。')); return; }
    list.forEach(function (n) {
      var card = el('button', 'note-card');
      card.type = 'button';
      card.appendChild(el('span', 'note-ttl', n.title));
      if (n.note) card.appendChild(el('span', 'note-prev', n.note));
      var d = new Date(n.updated);
      card.appendChild(el('span', 'note-date', (d.getMonth() + 1) + '月' + d.getDate() + '日'));
      card.addEventListener('click', function () { openNote(n.id); });
      box.appendChild(card);
    });
  }

  function setTab(t) { state.tab = t; render(); window.scrollTo(0, 0); }
  $('tabTodo').addEventListener('click', function () { setTab('todo'); });
  $('tabNotes').addEventListener('click', function () { setTab('notes'); });

  function openNote(id) {
    var n = state.items.filter(function (x) { return x.id === id; })[0];
    if (!n) return;
    state.noteEditing = id;
    $('nTitle').value = n.title;
    $('nBody').value = n.note || '';
    $('nToTask').textContent = '选中的这一行 → 变成待办';
    $('noteEditor').showModal();
  }
  function closeNote() { state.noteEditing = null; $('noteEditor').close(); }

  $('noteForm').addEventListener('submit', function (ev) {
    ev.preventDefault();
    var id = state.noteEditing, title = $('nTitle').value.trim();
    if (!title) return;
    state.items = state.items.map(function (it) {
      return it.id === id ? Object.assign({}, it, { title: title, note: $('nBody').value.replace(/\s+$/, ''), updated: Date.now() }) : it;
    });
    closeNote();
    save(true);
  });
  $('nCancel').addEventListener('click', closeNote);
  $('nDelete').addEventListener('click', function () {
    var id = state.noteEditing;
    state.items = state.items.map(function (it) {
      return it.id === id ? Object.assign({}, it, { deleted: true, updated: Date.now() }) : it;
    });
    closeNote();
    save(true);
  });
  // Selected text, or the line the cursor is on, becomes a new to-do.
  $('nToTask').addEventListener('click', function () {
    var ta = $('nBody'), v = ta.value, a = ta.selectionStart, b = ta.selectionEnd;
    var text = a !== b ? v.slice(a, b) : v.slice(v.lastIndexOf('\n', a - 1) + 1, (v.indexOf('\n', a) + 1 || v.length + 1) - 1);
    text = text.replace(/\s+/g, ' ').trim();
    if (!text) { $('nToTask').textContent = '先点一下要变成待办的那一行'; return; }
    var now = Date.now();
    state.items = state.items.concat([newTask(text.slice(0, 120), now)]);
    LS.set('items', state.items);
    state.dirty = true; LS.set('dirty', true); scheduleSync(800);
    $('nToTask').textContent = '已加到待办：' + text.slice(0, 16) + (text.length > 16 ? '…' : '');
  });

  function newTask(title, now) {
    return {
      id: M.newId(), title: title, done: false, due: '', when: '', star: false, cat: '', repeat: '', note: '',
      doneAt: 0, updated: now, created: now, deleted: false, nextId: ''
    };
  }

  function renderSync() {
    var dot = $('syncDot'), txt = $('syncText');
    dot.className = 'dot';
    if (!SYNC_URL || !state.token) { txt.textContent = '只在本机'; return; }
    if (state.syncing) { dot.classList.add('busy'); txt.textContent = '同步中'; return; }
    if (state.syncError === '同步码不对') { dot.classList.add('warn'); txt.textContent = '同步码不对'; return; }
    if (state.syncError) { dot.classList.add('warn'); txt.textContent = state.dirty ? '离线，稍后同步' : '离线'; return; }
    if (state.dirty) { dot.classList.add('warn'); txt.textContent = '待同步'; return; }
    dot.classList.add('ok');
    if (state.lastSync) {
      var d = new Date(state.lastSync);
      txt.textContent = '已同步 ' + d.getHours() + ':' + ('0' + d.getMinutes()).slice(-2);
    } else txt.textContent = '已同步';
  }

  $('starCard').addEventListener('click', function () {
    if (!$('starCard').classList.contains('zero')) { state.starOnly = !state.starOnly; render(); }
  });
  $('progressCard').addEventListener('click', function () { state.starOnly = false; state.cat = ''; render(); });
  $('nextTick').addEventListener('click', function () { var id = $('next').dataset.id; if (id) tickItem(id, $('next')); });
  $('nextBody').addEventListener('click', function () { var id = $('next').dataset.id; if (id) openEditor(id); });

  // ---- editor ----
  var draft = { star: false, when: '' };

  function paintEditor() {
    $('fStar').setAttribute('aria-pressed', draft.star ? 'true' : 'false');
    Array.prototype.forEach.call(document.querySelectorAll('[data-when]'), function (b) {
      b.setAttribute('aria-pressed', b.getAttribute('data-when') === draft.when && draft.when !== 'date' ? 'true' : 'false');
    });
  }

  function openEditor(id) {
    var it = state.items.filter(function (x) { return x.id === id; })[0];
    if (!it) return;
    state.editing = id;
    draft = { star: !!it.star, when: it.when || (it.due ? 'date' : '') };
    $('fTitle').value = it.title;
    $('fDue').value = draft.when === 'date' ? it.due : '';
    $('fCat').value = it.cat || '';
    $('fRepeat').value = it.repeat || '';
    $('fNote').value = it.note || '';
    paintEditor();
    $('editor').showModal();
  }

  function closeEditor() { state.editing = null; $('editor').close(); }

  $('fStar').addEventListener('click', function () { draft.star = !draft.star; paintEditor(); });
  Array.prototype.forEach.call(document.querySelectorAll('[data-when]'), function (b) {
    b.addEventListener('click', function () { draft.when = b.getAttribute('data-when'); $('fDue').value = ''; paintEditor(); });
  });
  $('fDue').addEventListener('change', function () { draft.when = $('fDue').value ? 'date' : ''; paintEditor(); });

  $('editForm').addEventListener('submit', function (ev) {
    ev.preventDefault();
    var id = state.editing;
    var title = $('fTitle').value.trim();
    if (!title) return;
    state.items = state.items.map(function (it) {
      if (it.id !== id) return it;
      var when = draft.when;
      var due;
      if (when === 'date') due = $('fDue').value;
      else if (when === it.when && it.due) due = it.due; // unchanged rough choice keeps its date
      else due = M.dueForWhen(when, today());
      return Object.assign({}, it, {
        title: title, star: draft.star, when: when, due: due, cat: $('fCat').value.trim(),
        repeat: $('fRepeat').value, note: $('fNote').value.trim(), updated: Date.now()
      });
    });
    closeEditor();
    save(true);
  });
  $('fCancel').addEventListener('click', closeEditor);
  $('fDelete').addEventListener('click', function () {
    var id = state.editing;
    state.items = state.items.map(function (it) {
      return it.id === id ? Object.assign({}, it, { deleted: true, updated: Date.now() }) : it;
    });
    closeEditor();
    save(true);
  });

  // ---- add ----
  $('addForm').addEventListener('submit', function (ev) {
    ev.preventDefault();
    var title = $('addInput').value.trim();
    if (!title) return;
    var now = Date.now();
    $('addInput').value = '';
    if (state.tab === 'notes') {
      var n = Object.assign(newTask(title, now), { kind: 'note' });
      state.items = state.items.concat([n]);
      save(true);
      openNote(n.id);
      return;
    }
    state.items = state.items.concat([Object.assign(newTask(title, now), { star: !!state.starOnly, cat: state.cat })]);
    save(true);
  });

  $('doneToggle').addEventListener('click', function () { state.showDone = !state.showDone; render(); });

  // ---- settings ----
  $('syncBtn').addEventListener('click', function () {
    $('sToken').value = state.token;
    var info = SYNC_URL ? '' : '这个版本还没有接上 Google 表格。';
    if (state.lastSync) info += '上次同步：' + new Date(state.lastSync).toLocaleString('zh-CN');
    if (state.syncError) info += '　最近一次失败：' + state.syncError;
    $('sInfo').textContent = info;
    $('settings').showModal();
  });
  $('sClose').addEventListener('click', function () { $('settings').close(); });
  $('setForm').addEventListener('submit', function (ev) {
    ev.preventDefault();
    state.token = $('sToken').value.trim();
    LS.set('token', state.token);
    $('settings').close();
    state.dirty = true;
    sync();
  });

  // ---- sync ----
  var timer = null;
  function scheduleSync(ms) {
    clearTimeout(timer);
    timer = setTimeout(sync, ms);
  }

  function sync() {
    if (!SYNC_URL || !state.token || state.syncing) { renderSync(); return; }
    if (navigator.onLine === false) { state.syncError = '没有网络'; renderSync(); return; }
    state.syncing = true;
    renderSync();
    var sentAt = Date.now();
    fetch(SYNC_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify({ token: state.token, items: state.items })
    }).then(function (r) { return r.json(); }).then(function (res) {
      if (!res.ok) throw new Error(res.error === 'bad token' ? '同步码不对' : (res.error || '服务器出错'));
      state.items = M.mergeFromServer(state.items, res.items, sentAt);
      var editedSince = state.items.some(function (it) { return it.updated > sentAt; });
      state.dirty = editedSince;
      state.lastSync = Date.now();
      state.syncError = '';
      LS.set('items', state.items);
      LS.set('dirty', state.dirty);
      LS.set('lastSync', state.lastSync);
      if (editedSince) scheduleSync(500);
    }).catch(function (e) {
      state.syncError = e && e.message && /同步码|服务器/.test(e.message) ? e.message : '连不上';
    }).then(function () {
      state.syncing = false;
      render();
    });
  }

  window.addEventListener('online', function () { scheduleSync(300); });
  document.addEventListener('visibilitychange', function () {
    if (document.visibilityState === 'visible') { render(); scheduleSync(300); }
  });
  setInterval(function () { if (document.visibilityState === 'visible') sync(); }, 120000);

  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(function () {});

  render();
  scheduleSync(300);
})();
