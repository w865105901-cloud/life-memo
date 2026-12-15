/**
 * 生活备忘录 — sync backend.
 *
 * The iPhone app (a home-screen web app) keeps its list on the phone and, when
 * online, POSTs the whole list here. This script merges it into a Google Sheet
 * (newest edit wins, per item) and returns the merged list. It also rewrites a
 * Google Doc "生活备忘录 今日" that Duet reads each morning.
 *
 * SYNC_TOKEN lives in config.js (not in git). Run setup() once in the editor.
 */

var SHEET_NAME = '事项';
var HEADERS = ['事项', '完成', '日期', '分类', '重复', '备注', '完成时间', 'id', 'updated', 'deleted', 'nextId', 'doneAt', '要紧', '大概时间', 'when', 'created', '类型', '顺序', '待做'];
var KEYS = ['title', 'done', 'due', 'cat', 'repeat', 'note', 'doneTime', 'id', 'updated', 'deleted', 'nextId', 'doneAt', 'starMark', 'whenText', 'when', 'created', 'kind', 'pos', 'focus'];
var WHEN_LABEL = { today: '今天', week: '这周', month: '这个月', later: '不急', date: '具体日期' };
var REPEAT_LABEL = { daily: '每天', weekly: '每周', monthly: '每月', yearly: '每年' };
var PURGE_DAYS = 60;

function setup() {
  var props = PropertiesService.getScriptProperties();
  var ssId = props.getProperty('SHEET_ID');
  if (!ssId) {
    var ss = SpreadsheetApp.create('生活备忘录');
    var sh = ss.getSheets()[0];
    sh.setName(SHEET_NAME);
    sh.getRange(1, 1, 1, HEADERS.length).setValues([HEADERS]).setFontWeight('bold');
    sh.setFrozenRows(1);
    props.setProperty('SHEET_ID', ss.getId());
  }
  if (!props.getProperty('DOC_ID')) {
    var doc = DocumentApp.create('生活备忘录 今日');
    props.setProperty('DOC_ID', doc.getId());
  }
  ScriptApp.getProjectTriggers().forEach(function (t) { ScriptApp.deleteTrigger(t); });
  ScriptApp.newTrigger('dailyRefresh').timeBased().everyDays(1).atHour(5).create();
  writeTodayDoc_(readItems_());
  Logger.log('Sheet: ' + SpreadsheetApp.openById(props.getProperty('SHEET_ID')).getUrl());
  Logger.log('Doc:   ' + DocumentApp.openById(props.getProperty('DOC_ID')).getUrl());
}

/** Runs every morning at about 5am so "today" in the Doc is right even without a sync. */
function dailyRefresh() {
  writeTodayDoc_(readItems_());
}

function doGet() {
  return json_({ ok: true, app: 'life-memo' });
}

function doPost(e) {
  var body;
  try {
    body = JSON.parse(e.postData.contents);
  } catch (err) {
    return json_({ ok: false, error: 'bad json' });
  }
  if (!body || body.token !== SYNC_TOKEN) return json_({ ok: false, error: 'bad token' });

  var lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    var merged = mergeItems(readItems_(), body.items || [], Date.now());
    writeItems_(merged);
    writeTodayDoc_(merged);
    return json_({ ok: true, items: merged, serverTime: Date.now() });
  } finally {
    lock.releaseLock();
  }
}

/** Newest `updated` wins per id; old tombstones and old done items are dropped. Pure: tested in Node. */
function mergeItems(existing, incoming, now) {
  var byId = {};
  existing.forEach(function (it) { if (it && it.id) byId[it.id] = it; });
  incoming.forEach(function (it) {
    if (!it || !it.id) return;
    var old = byId[it.id];
    if (!old || Number(it.updated || 0) > Number(old.updated || 0)) byId[it.id] = normalise_(it);
  });
  var cutoff = now - PURGE_DAYS * 86400000;
  return Object.keys(byId).map(function (k) { return byId[k]; }).filter(function (it) {
    if (it.deleted && Number(it.updated) < cutoff) return false;
    if (it.done && Number(it.doneAt || it.updated) < cutoff) return false;
    return true;
  });
}

function normalise_(it) {
  return {
    id: String(it.id),
    title: String(it.title || ''),
    done: it.done === true || it.done === 'TRUE' || it.done === 'true',
    due: String(it.due || ''),
    cat: String(it.cat || ''),
    repeat: String(it.repeat || ''),
    note: String(it.note || ''),
    doneAt: Number(it.doneAt || 0),
    updated: Number(it.updated || 0),
    deleted: it.deleted === true || it.deleted === 'TRUE' || it.deleted === 'true',
    nextId: String(it.nextId || ''),
    star: it.star === true || it.star === 'true' || it.star === 'TRUE',
    when: String(it.when || ''),
    created: Number(it.created || 0),
    kind: String(it.kind || ''),
    pos: Number(it.pos || 0),
    focus: Number(it.focus || 0)
  };
}

function sheet_() {
  var id = PropertiesService.getScriptProperties().getProperty('SHEET_ID');
  return SpreadsheetApp.openById(id).getSheetByName(SHEET_NAME);
}

function readItems_() {
  var sh = sheet_();
  var n = sh.getLastRow() - 1;
  if (n < 1) return [];
  var rows = sh.getRange(2, 1, n, HEADERS.length).getDisplayValues();
  return rows.map(function (r) {
    var o = {};
    KEYS.forEach(function (k, i) { o[k] = r[i]; });
    o.done = r[1] === '✓';
    o.star = r[12] === '★';
    o.repeat = reverseRepeat_(r[4]);
    return normalise_(o);
  }).filter(function (it) { return it.id; });
}

function writeItems_(items) {
  var sh = sheet_();
  sh.getRange(1, 1, 1, HEADERS.length).setValues([HEADERS]).setFontWeight('bold');
  var sorted = items.slice().sort(compareItems_);
  var rows = sorted.map(function (it) {
    return [
      it.title, it.done ? '✓' : '', it.due, it.cat, REPEAT_LABEL[it.repeat] || '', it.note,
      it.doneAt ? fmtTime_(it.doneAt) : '', it.id, String(it.updated), it.deleted ? 'TRUE' : '', it.nextId,
      it.doneAt ? String(it.doneAt) : '',
      it.star ? '★' : '', WHEN_LABEL[it.when] || '', it.when, it.created ? String(it.created) : '', it.kind || '', it.pos ? String(it.pos) : '', it.focus ? String(it.focus) : ''
    ];
  });
  var last = sh.getLastRow();
  if (last > 1) sh.getRange(2, 1, last - 1, HEADERS.length).clearContent();
  if (rows.length) {
    var range = sh.getRange(2, 1, rows.length, HEADERS.length);
    range.setNumberFormat('@');
    range.setValues(rows);
  }
}

function reverseRepeat_(label) {
  for (var k in REPEAT_LABEL) if (REPEAT_LABEL[k] === label) return k;
  return label && REPEAT_LABEL[label] ? label : '';
}

function compareItems_(a, b) {
  if (a.deleted !== b.deleted) return a.deleted ? 1 : -1;
  if (a.done !== b.done) return a.done ? 1 : -1;
  if (a.star !== b.star) return a.star ? -1 : 1;
  return (a.created || a.updated) - (b.created || b.updated);
}

function fmtTime_(ms) {
  return Utilities.formatDate(new Date(Number(ms)), 'Australia/Melbourne', 'yyyy-MM-dd HH:mm');
}

function writeTodayDoc_(items) {
  var id = PropertiesService.getScriptProperties().getProperty('DOC_ID');
  if (!id) return;
  var tz = 'Australia/Melbourne';
  var now = new Date();
  var today = Utilities.formatDate(now, tz, 'yyyy-MM-dd');
  items = items.filter(function (it) { return it.kind !== 'note'; });
  var open = items.filter(function (it) { return !it.done && !it.deleted; }).sort(compareItems_);
  var groups = [
    ['要紧', open.filter(function (it) { return urgent_(it, today); })],
    ['今天和拖着的', open.filter(function (it) { return !urgent_(it, today) && it.due && it.due <= today; })],
    ['其他', open.filter(function (it) { return !urgent_(it, today) && !(it.due && it.due <= today) && it.when !== 'later'; })],
    ['不急', open.filter(function (it) { return !urgent_(it, today) && it.when === 'later'; })]
  ];
  var doneRecent = items.filter(function (it) {
    return it.done && !it.deleted && Number(it.doneAt) > now.getTime() - 86400000;
  });

  var doc = DocumentApp.openById(id);
  var bodyEl = doc.getBody();
  // Docs refuses to clear a body whose last element is a list item, so end it with a paragraph first.
  bodyEl.appendParagraph('');
  bodyEl.clear();
  bodyEl.appendParagraph('生活备忘录 · ' + today).setHeading(DocumentApp.ParagraphHeading.HEADING1);
  bodyEl.appendParagraph('更新于 ' + Utilities.formatDate(now, tz, 'yyyy-MM-dd HH:mm') +
    '（墨尔本时间）。未完成 ' + open.length + ' 项。');
  groups.forEach(function (g) {
    if (!g[1].length) return;
    bodyEl.appendParagraph(g[0] + '（' + g[1].length + '）').setHeading(DocumentApp.ParagraphHeading.HEADING2);
    g[1].forEach(function (it) { bodyEl.appendListItem(line_(it, today)); });
  });
  if (doneRecent.length) {
    bodyEl.appendParagraph('过去 24 小时完成').setHeading(DocumentApp.ParagraphHeading.HEADING2);
    doneRecent.forEach(function (it) { bodyEl.appendListItem('✓ ' + it.title); });
  }
  bodyEl.appendParagraph('');
  doc.saveAndClose();
}

function line_(it, today) {
  var parts = [it.title];
  var w = whenText_(it, today);
  if (w) parts.push(w);
  if (it.cat) parts.push('[' + it.cat + ']');
  if (it.repeat) parts.push('(' + (REPEAT_LABEL[it.repeat] || it.repeat) + ')');
  var s = parts.join('  ');
  if (it.note) s += ' — ' + it.note;
  return s;
}

/** Same wording as the app: rough times, nothing marked as overdue. */
function whenText_(it, today) {
  if (!it.due) return it.when === 'later' ? '不急' : '';
  if (it.due < today) {
    var days = Math.round((new Date(today + 'T00:00:00Z') - new Date(it.due + 'T00:00:00Z')) / 86400000);
    return '拖了 ' + days + ' 天';
  }
  if (it.due === today) return '今天';
  if (it.when === 'week') return '这周';
  if (it.when === 'month') return '这个月';
  return it.due;
}

/** Same rule as the app: marked 要紧, or an exact date at most 2 days away (or past). */
function urgent_(it, today) {
  if (it.star) return true;
  if (it.when !== 'date' || !it.due) return false;
  var limit = Utilities.formatDate(new Date(new Date(today + 'T12:00:00Z').getTime() + 2 * 86400000), 'UTC', 'yyyy-MM-dd');
  return it.due <= limit;
}

function json_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

if (typeof module !== 'undefined') module.exports = { mergeItems: mergeItems };
