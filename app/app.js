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
    lateOnly: false,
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
    if (it.due) out.push({ text: dueLabel(it.due), cls: it.done ? '' : (it.due < t ? 'late' : (it.due === t ? 'now' : '')) });
    if (it.repeat) out.push({ text: '↻ ' + REPEAT_TEXT[it.repeat], cls: 'rep' });
    return out;
  }

  function itemRow(it) {
    var t = today();
    var row = el('div', 'item' + (it.done ? ' is-done' : '') + (!it.done && it.due && it.due < t ? ' late' : ''));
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

  /** The one thing to do next: first item due today, else the nearest upcoming, else the oldest undated. */
  function pickNext(open, t) {
    var dueToday = open.filter(function (it) { return it.due === t; });
    if (dueToday.length) return dueToday[0];
    var upcoming = open.filter(function (it) { return it.due > t; }).sort(function (a, b) { return a.due < b.due ? -1 : 1; });
    if (upcoming.length) return upcoming[0];
    return open.filter(function (it) { return !it.due; })[0] || null;
  }

  function render() {
    var t = today();
    var now = new Date();
    $('dateLine').textContent = WEEK[now.getDay()] + ' · ' + (now.getMonth() + 1) + '月' + now.getDate() + '日';

    var live = state.items.filter(function (it) { return !it.deleted; });
    var open = live.filter(function (it) { return !it.done; });
    var late = open.filter(function (it) { return it.due && it.due < t; });
    var doneToday = live.filter(function (it) { return it.done && it.doneAt && M.ymd(new Date(it.doneAt)) === t; });
    var onPlate = open.filter(function (it) { return it.due && it.due <= t; }).length + doneToday.length;

    // progress ring
    $('doneNum').textContent = doneToday.length;
    $('totalNum').textContent = onPlate;
    var ring = $('ringFg');
    ring.style.strokeDasharray = RING_LEN;
    ring.style.strokeDashoffset = RING_LEN * (1 - (onPlate ? doneToday.length / onPlate : 0));

    // overdue card
    var lc = $('lateCard');
    $('lateNum').textContent = late.length;
    $('lateFirst').textContent = late.length ? late[0].title : '没有过期的事';
    lc.classList.toggle('zero', !late.length);
    if (!late.length) state.lateOnly = false;
    lc.classList.toggle('on', !!state.lateOnly);
    lc.setAttribute('aria-pressed', state.lateOnly ? 'true' : 'false');

    // next card
    var next = state.lateOnly ? null : pickNext(open, t);
    var nextEl = $('next');
    nextEl.hidden = !next;
    if (next) {
      $('nextTitle').textContent = next.title;
      var bits = metaParts(next, t).map(function (x) { return x.text; });
      if (next.cat) bits.push(next.cat);
      if (next.note) bits.push(next.note);
      $('nextMeta').textContent = bits.join(' · ') || '没有日期';
      nextEl.dataset.id = next.id;
    }

    // categories
    var cats = {};
    open.forEach(function (it) { if (it.cat) cats[it.cat] = (cats[it.cat] || 0) + 1; });
    if (state.cat && !cats[state.cat]) state.cat = '';
    var nav = $('cats');
    nav.innerHTML = '';
    var names = Object.keys(cats).sort();
    if (names.length > 1 || state.cat) {
      [''].concat(names).forEach(function (c) {
        var b = el('button', 'chip' + (state.cat === c ? ' on' : ''), c ? c + ' ' + cats[c] : '全部');
        b.type = 'button';
        b.setAttribute('aria-pressed', state.cat === c ? 'true' : 'false');
        b.addEventListener('click', function () { state.cat = c; render(); });
        nav.appendChild(b);
      });
    }

    // grouped list (the "next" item is shown above, not repeated)
    var list = $('list');
    list.innerHTML = '';
    var groups = M.groupOpen(state.items, t, state.cat).map(function (g) {
      return { key: g.key, label: g.label, items: g.items.filter(function (it) { return !next || it.id !== next.id; }) };
    }).filter(function (g) { return g.items.length && (!state.lateOnly || g.key === 'overdue'); });
    if (!groups.length && !next) list.appendChild(el('p', 'empty', '没有要做的事。在下面加一件。'));
    groups.forEach(function (g) {
      list.appendChild(el('h2', 'group ' + g.key, g.label));
      var box = el('div', 'items');
      g.items.forEach(function (it) { box.appendChild(itemRow(it)); });
      list.appendChild(box);
    });

    // done
    var done = live.filter(function (it) { return it.done && (!state.cat || it.cat === state.cat); })
      .sort(function (a, b) { return b.doneAt - a.doneAt; }).slice(0, 50);
    $('doneToggle').textContent = (state.showDone ? '▾ ' : '▸ ') + '已完成 ' + done.length;
    $('doneSection').hidden = !done.length || state.lateOnly;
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
    renderSync();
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

  $('lateCard').addEventListener('click', function () {
    if (!$('lateCard').classList.contains('zero')) { state.lateOnly = !state.lateOnly; render(); }
  });
  $('progressCard').addEventListener('click', function () { state.lateOnly = false; state.cat = ''; render(); });
  $('nextTick').addEventListener('click', function () { var id = $('next').dataset.id; if (id) tickItem(id, $('next')); });
  $('nextBody').addEventListener('click', function () { var id = $('next').dataset.id; if (id) openEditor(id); });

  // ---- editor ----
  function openEditor(id) {
    var it = state.items.filter(function (x) { return x.id === id; })[0];
    if (!it) return;
    state.editing = id;
    $('fTitle').value = it.title;
    $('fDue').value = it.due || '';
    $('fCat').value = it.cat || '';
    $('fRepeat').value = it.repeat || '';
    $('fNote').value = it.note || '';
    $('editor').showModal();
  }

  function closeEditor() { state.editing = null; $('editor').close(); }

  $('editForm').addEventListener('submit', function (ev) {
    ev.preventDefault();
    var id = state.editing;
    var title = $('fTitle').value.trim();
    if (!title) return;
    state.items = state.items.map(function (it) {
      if (it.id !== id) return it;
      return Object.assign({}, it, {
        title: title, due: $('fDue').value, cat: $('fCat').value.trim(),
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
  Array.prototype.forEach.call(document.querySelectorAll('[data-due]'), function (b) {
    b.addEventListener('click', function () {
      var v = b.getAttribute('data-due');
      $('fDue').value = v === '' ? '' : M.addDays(today(), Number(v));
    });
  });

  // ---- add ----
  $('addForm').addEventListener('submit', function (ev) {
    ev.preventDefault();
    var title = $('addInput').value.trim();
    if (!title) return;
    var now = Date.now();
    state.items = state.items.concat([{
      id: M.newId(), title: title, done: false, due: '', cat: state.cat, repeat: '', note: '',
      doneAt: 0, updated: now, created: now, deleted: false, nextId: ''
    }]);
    $('addInput').value = '';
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
