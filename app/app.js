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
    catOrder: LS.get('catOrder', []),
    tab: 'todo',
    noteEditing: null,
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

  function itemRow(it, noTag) {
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
    if (it.cat && !noTag) row.appendChild(el('span', 'tag', it.cat));
    row.addEventListener('click', function () { openEditor(it.id); });
    return row;
  }

  function render() {
    var t = today();
    var now = new Date();
    $('dateLine').textContent = WEEK[now.getDay()] + ' · ' + (now.getMonth() + 1) + '月' + now.getDate() + '日';

    var live = state.items.filter(function (it) { return !it.deleted && it.kind !== 'note'; });
    var openAll = M.sortOpen(state.items, '', t);

    // categories: '' = 预览 cards, '*' = 全部 with subheadings, name = one category
    var OTHER = '其他';
    var groups = {};
    openAll.forEach(function (it) { var c = it.cat || OTHER; (groups[c] = groups[c] || []).push(it); });
    var names = Object.keys(groups).sort(function (a, b) {
      var ia = state.catOrder.indexOf(a), ib = state.catOrder.indexOf(b);
      if (ia >= 0 || ib >= 0) return (ia < 0 ? 1e6 : ia) - (ib < 0 ? 1e6 : ib);
      if (a === OTHER) return 1; if (b === OTHER) return -1; return a < b ? -1 : a > b ? 1 : 0;
    });
    if (state.cat && state.cat !== '*' && !groups[state.cat]) state.cat = '';
    var nav = $('cats');
    nav.innerHTML = '';
    // '' = folded: only the bar shows; the dot opens everything
    var dot = el('button', 'chip dot-chip' + (state.cat === '*' ? ' on' : ''));
    dot.type = 'button';
    dot.setAttribute('aria-label', state.cat === '*' ? '收起' : '展开全部 ' + openAll.length);
    dot.setAttribute('aria-pressed', state.cat === '*' ? 'true' : 'false');
    dot.appendChild(el('span', 'dot-mark'));
    dot.addEventListener('click', function () { state.cat = state.cat === '*' ? '' : '*'; render(); window.scrollTo(0, 0); });
    nav.appendChild(dot);
    names.forEach(function (c) {
      var b = el('button', 'chip' + (state.cat === c ? ' on' : ''), c + ' ' + groups[c].length);
      b.type = 'button';
      b.setAttribute('data-cat', c);
      b.setAttribute('aria-pressed', state.cat === c ? 'true' : 'false');
      b.addEventListener('click', function () { state.cat = state.cat === c ? '' : c; render(); window.scrollTo(0, 0); });
      nav.appendChild(b);
    });

    var list = $('list');
    list.innerHTML = '';
    if (!openAll.length) list.appendChild(el('p', 'empty', '没有要做的事。在下面加一件。'));
    if (state.cat === '') {
      // folded: nothing below the bar
    } else if (state.cat === '*') {
      // everything, under a small heading per category
      names.forEach(function (c) {
        list.appendChild(el('h2', 'group-head', c + ' · ' + groups[c].length));
        var box = el('div', 'items');
        groups[c].forEach(function (it) { box.appendChild(itemRow(it, true)); });
        list.appendChild(box);
      });
    } else {
      var box1 = el('div', 'items');
      groups[state.cat].forEach(function (it) { box1.appendChild(itemRow(it, true)); });
      list.appendChild(box1);
    }

    // done
    var done = live.filter(function (it) { return it.done && (state.cat === '*' || (it.cat || '其他') === state.cat); })
      .sort(function (a, b) { return b.doneAt - a.doneAt; }).slice(0, 50);
    $('doneToggle').textContent = (state.showDone ? '▾ ' : '▸ ') + '已完成 ' + done.length;
    $('doneSection').hidden = !done.length || state.cat === '';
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
    state.items = state.items.concat([Object.assign(newTask(title, now), { cat: (state.cat && state.cat !== '*' && state.cat !== '其他') ? state.cat : '' })]);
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

  if ('serviceWorker' in navigator) {
    // a new version takes over: reload once so the page shows it
    var hadController = !!navigator.serviceWorker.controller, reloaded = false;
    navigator.serviceWorker.addEventListener('controllerchange', function () {
      if (hadController && !reloaded) { reloaded = true; location.reload(); }
    });
    navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' }).then(function (reg) {
      document.addEventListener('visibilitychange', function () {
        if (document.visibilityState === 'visible') reg.update().catch(function () {});
      });
    }).catch(function () {});
  }

  // ---- hold a category chip, then drag it left or right to reorder ----
  (function chipDrag() {
    var nav = $('cats'), timer = null, drag = null, start = null, justDragged = false;
    function stopTimer() { if (timer) { clearTimeout(timer); timer = null; } }
    nav.addEventListener('pointerdown', function (ev) {
      var chip = ev.target.closest('.chip[data-cat]');
      if (!chip) return;
      start = [ev.clientX, ev.clientY];
      stopTimer();
      timer = setTimeout(function () {
        timer = null;
        drag = { chip: chip, x0: start[0] };
        chip.classList.add('dragging');
        if (navigator.vibrate) navigator.vibrate(10);
      }, 350);
    });
    nav.addEventListener('pointermove', function (ev) {
      if (!drag) {
        if (timer && start && Math.abs(ev.clientX - start[0]) + Math.abs(ev.clientY - start[1]) > 8) stopTimer();
        return;
      }
      drag.chip.style.transform = 'translateX(' + (ev.clientX - drag.x0) + 'px)';
    });
    // while dragging, the bar must not scroll
    nav.addEventListener('touchmove', function (ev) { if (drag) ev.preventDefault(); }, { passive: false });
    nav.addEventListener('contextmenu', function (ev) { if (ev.target.closest('.chip[data-cat]')) ev.preventDefault(); });
    function end() {
      stopTimer();
      if (!drag) return;
      var chip = drag.chip;
      drag = null;
      justDragged = true;
      setTimeout(function () { justDragged = false; }, 50);
      var r = chip.getBoundingClientRect(), mid = r.left + r.width / 2;
      var others = Array.prototype.filter.call(nav.querySelectorAll('.chip[data-cat]'), function (x) { return x !== chip; });
      var order = others.map(function (x) { return x.getAttribute('data-cat'); });
      var at = others.filter(function (x) { var q = x.getBoundingClientRect(); return q.left + q.width / 2 < mid; }).length;
      order.splice(at, 0, chip.getAttribute('data-cat'));
      state.catOrder = order;
      LS.set('catOrder', order);
      render();
    }
    nav.addEventListener('pointerup', end);
    nav.addEventListener('pointercancel', end);
    nav.addEventListener('click', function (ev) { if (justDragged) { ev.stopPropagation(); ev.preventDefault(); } }, true);
  })();

  render();
  scheduleSync(300);
})();
