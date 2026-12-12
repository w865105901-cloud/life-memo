/* Pure list logic, shared by the app and the Node tests. No DOM here. */
(function (root) {
  'use strict';

  function pad(n) { return (n < 10 ? '0' : '') + n; }

  function ymd(d) { return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); }

  function parseYmd(s) {
    var p = String(s).split('-').map(Number);
    return new Date(p[0], p[1] - 1, p[2]);
  }

  function addDays(s, n) {
    var d = parseYmd(s);
    d.setDate(d.getDate() + n);
    return ymd(d);
  }

  /** Next due date for a repeating item. Month ends clamp (31 Jan -> 28/29 Feb). */
  function nextDue(due, repeat, today) {
    var base = due || today;
    if (repeat === 'daily') return addDays(base, 1);
    if (repeat === 'weekly') return addDays(base, 7);
    if (repeat === 'monthly' || repeat === 'yearly') {
      var d = parseYmd(base);
      var day = d.getDate();
      var y = d.getFullYear() + (repeat === 'yearly' ? 1 : 0);
      var m = d.getMonth() + (repeat === 'monthly' ? 1 : 0);
      var last = new Date(y, m + 1, 0).getDate();
      return ymd(new Date(y, m, Math.min(day, last)));
    }
    return due;
  }

  function newId() {
    return Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
  }

  /**
   * Tick or untick an item. Returns the new array (items are replaced, not mutated).
   * Ticking a repeating item also creates its next occurrence; unticking removes
   * that occurrence again if it has not been touched since.
   */
  function toggleDone(items, id, now, today) {
    var it = items.filter(function (x) { return x.id === id; })[0];
    if (!it) return items;
    var out = items.slice();
    var idx = out.indexOf(it);
    if (!it.done) {
      var copy = Object.assign({}, it, { done: true, doneAt: now, updated: now });
      if (it.repeat) {
        var next = Object.assign({}, it, {
          id: newId(), done: false, doneAt: 0, nextId: '', updated: now,
          due: nextDue(it.due, it.repeat, today)
        });
        copy.nextId = next.id;
        out.push(next);
      }
      out[idx] = copy;
    } else {
      out[idx] = Object.assign({}, it, { done: false, doneAt: 0, updated: now, nextId: '' });
      if (it.nextId) {
        out = out.map(function (x) {
          if (x.id === it.nextId && !x.done && !x.deleted && x.updated <= it.updated) {
            return Object.assign({}, x, { deleted: true, updated: now });
          }
          return x;
        });
      }
    }
    return out;
  }

  /**
   * Server list wins only where it is newer; local edits made while a sync was in flight survive.
   * A local item the server no longer has, and that was already sent, was purged there: drop it.
   */
  function mergeFromServer(local, server, sentAt) {
    var byId = {};
    var onServer = {};
    server.forEach(function (it) { onServer[it.id] = 1; });
    local.forEach(function (it) {
      if (!onServer[it.id] && sentAt && Number(it.updated) <= sentAt) return;
      byId[it.id] = it;
    });
    server.forEach(function (it) {
      var l = byId[it.id];
      if (!l || Number(it.updated) >= Number(l.updated)) byId[it.id] = it;
    });
    return Object.keys(byId).map(function (k) { return byId[k]; });
  }

  /** Groups for the open list, in display order. */
  function groupOpen(items, today, cat) {
    var in7 = addDays(today, 7);
    var open = items.filter(function (it) {
      return !it.done && !it.deleted && (!cat || it.cat === cat);
    }).sort(function (a, b) {
      var da = a.due || '9999', db = b.due || '9999';
      if (da !== db) return da < db ? -1 : 1;
      return (a.created || a.updated) - (b.created || b.updated);
    });
    return [
      { key: 'overdue', label: '过期', items: open.filter(function (it) { return it.due && it.due < today; }) },
      { key: 'today', label: '今天还有', items: open.filter(function (it) { return it.due === today; }) },
      { key: 'week', label: '接下来 7 天', items: open.filter(function (it) { return it.due > today && it.due <= in7; }) },
      { key: 'later', label: '以后', items: open.filter(function (it) { return it.due > in7; }) },
      { key: 'nodate', label: '没有日期', items: open.filter(function (it) { return !it.due; }) }
    ].filter(function (g) { return g.items.length; });
  }

  var api = { ymd: ymd, addDays: addDays, nextDue: nextDue, newId: newId, toggleDone: toggleDone,
    mergeFromServer: mergeFromServer, groupOpen: groupOpen };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.Memo = api;
})(this);
