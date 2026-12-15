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
      var copy = Object.assign({}, it, { done: true, doneAt: now, updated: now, focus: 0 });
      if (it.repeat) {
        var next = Object.assign({}, it, {
          id: newId(), done: false, doneAt: 0, nextId: '', updated: now, focus: 0,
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
  var WEEK = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];

  function daysBetween(a, b) { return Math.round((parseYmd(b) - parseYmd(a)) / 86400000); }

  /** Last day (Sunday) of the week that holds `today`; weeks run Monday to Sunday. */
  function endOfWeek(today) {
    var d = parseYmd(today);
    return addDays(today, (7 - d.getDay()) % 7);
  }

  function endOfMonth(today) {
    var d = parseYmd(today);
    return ymd(new Date(d.getFullYear(), d.getMonth() + 1, 0));
  }

  /** Rough time choice -> the date it stands for. 'later' and '' carry no date. */
  function dueForWhen(when, today) {
    if (when === 'today') return today;
    if (when === 'week') return endOfWeek(today);
    if (when === 'month') return endOfMonth(today);
    return '';
  }

  /**
   * Text for an item's time, never alarming: { text, kind } with kind
   * 'today' | 'late' (slipped, shown muted) | 'plain'.
   */
  function whenLabel(it, today) {
    if (!it.due) return it.when === 'later' ? { text: '不急', kind: 'plain' } : null;
    if (it.due < today) return { text: '拖了 ' + daysBetween(it.due, today) + ' 天', kind: 'late' };
    if (it.due === today) return { text: '今天', kind: 'today' };
    var d = parseYmd(it.due);
    var md = (d.getMonth() + 1) + '月' + d.getDate() + '日';
    if (it.when === 'week' || it.when === 'month') {
      if (it.due <= endOfWeek(today)) return { text: '这周', kind: 'plain' };
      if (it.due <= endOfMonth(today)) return { text: '这个月', kind: 'plain' };
      return { text: md + '前', kind: 'plain' };
    }
    if (it.due === addDays(today, 1)) return { text: '明天', kind: 'plain' };
    var diff = daysBetween(today, it.due);
    if (diff < 7) return { text: WEEK[d.getDay()] + ' ' + md, kind: 'plain' };
    return { text: md, kind: 'plain' };
  }

  var URGENT_DAYS = 2;

  /** 要紧: marked by hand, or it has an exact date that is at most URGENT_DAYS away (or past). */
  function isUrgent(it, today) {
    if (it.star) return true;
    return it.when === 'date' && !!it.due && !!today && it.due <= addDays(today, URGENT_DAYS);
  }

  function createdOf(it) { return Number(it.created || it.updated || 0); }

  /** Open items: 要紧 first, then in the order they were added. */
  function sortOpen(items, cat, today) {
    return items.filter(function (it) {
      return !it.done && !it.deleted && it.kind !== 'note' && (!cat || it.cat === cat);
    }).sort(function (a, b) {
      var ua = isUrgent(a, today), ub = isUrgent(b, today);
      if (ua !== ub) return ua ? -1 : 1;
      if (ua && a.when === 'date' && b.when === 'date' && a.due !== b.due) return a.due < b.due ? -1 : 1;
      return createdOf(a) - createdOf(b);
    });
  }

  /** The one to do first: the first 要紧 item, else one due today or slipped, else the oldest. */
  function pickFirst(open, today) {
    var star = open.filter(function (it) { return isUrgent(it, today); });
    if (star.length) return star[0];
    var due = open.filter(function (it) { return it.due && it.due <= today; })
      .sort(function (a, b) { return a.due < b.due ? -1 : (a.due > b.due ? 1 : createdOf(a) - createdOf(b)); });
    if (due.length) return due[0];
    return open[0] || null;
  }

  var api = { ymd: ymd, addDays: addDays, nextDue: nextDue, newId: newId, toggleDone: toggleDone,
    mergeFromServer: mergeFromServer, dueForWhen: dueForWhen, whenLabel: whenLabel,
    sortOpen: sortOpen, pickFirst: pickFirst, isUrgent: isUrgent, endOfWeek: endOfWeek };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.Memo = api;
})(this);
