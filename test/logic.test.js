// Run: node --test test/
const test = require('node:test');
const assert = require('node:assert');
const L = require('../app/logic.js');
const { mergeItems } = require('../gas/Code.js');

const item = (o) => Object.assign({ id: 'a', title: 'x', done: false, due: '', cat: '', repeat: '', note: '',
  doneAt: 0, updated: 1, deleted: false, nextId: '' }, o);

test('nextDue', () => {
  assert.equal(L.nextDue('2026-12-12', 'daily', 'x'), '2026-12-13');
  assert.equal(L.nextDue('2026-12-28', 'weekly', 'x'), '2027-01-04');
  assert.equal(L.nextDue('2027-01-31', 'monthly', 'x'), '2027-02-28');
  assert.equal(L.nextDue('2028-02-29', 'yearly', 'x'), '2029-02-28');
  assert.equal(L.nextDue('', 'weekly', '2026-12-12'), '2026-12-19');
});

test('tick repeating item makes next one; untick removes it', () => {
  let items = [item({ id: 'r', repeat: 'monthly', due: '2026-12-15', title: '交房租' })];
  items = L.toggleDone(items, 'r', 100, '2026-12-12');
  assert.equal(items.length, 2);
  const done = items.find((i) => i.id === 'r');
  const next = items.find((i) => i.id !== 'r');
  assert.ok(done.done && done.nextId === next.id);
  assert.equal(next.due, '2027-01-15');
  assert.ok(!next.done);
  items = L.toggleDone(items, 'r', 200, '2026-12-12');
  assert.ok(!items.find((i) => i.id === 'r').done);
  assert.ok(items.find((i) => i.id === next.id).deleted);
});

test('untick keeps next occurrence if it was edited', () => {
  let items = [item({ id: 'r', repeat: 'weekly', due: '2026-12-15' })];
  items = L.toggleDone(items, 'r', 100, '2026-12-12');
  const nextId = items.find((i) => i.id === 'r').nextId;
  items = items.map((i) => (i.id === nextId ? Object.assign({}, i, { note: 'edited', updated: 150 }) : i));
  items = L.toggleDone(items, 'r', 200, '2026-12-12');
  assert.ok(!items.find((i) => i.id === nextId).deleted);
});

test('server merge: newest wins, old tombstones purged', () => {
  const now = 100 * 86400000;
  const existing = [item({ id: 'a', title: 'old', updated: 5 }), item({ id: 'z', deleted: true, updated: 1 })];
  const incoming = [item({ id: 'a', title: 'new', updated: 10 }), item({ id: 'b', title: 'b', updated: 3 })];
  const out = mergeItems(existing, incoming, now);
  assert.deepEqual(out.map((i) => i.id).sort(), ['a', 'b']);
  assert.equal(out.find((i) => i.id === 'a').title, 'new');
  // older incoming does not overwrite
  const out2 = mergeItems(out, [item({ id: 'a', title: 'stale', updated: 7 })], now);
  assert.equal(out2.find((i) => i.id === 'a').title, 'new');
});

test('client merge keeps edits made during sync and drops purged items', () => {
  const local = [item({ id: 'a', title: 'edited', updated: 50 }), item({ id: 'gone', updated: 5 }), item({ id: 'new', updated: 60 })];
  const server = [item({ id: 'a', title: 'server', updated: 20 }), item({ id: 's', updated: 30 })];
  const out = L.mergeFromServer(local, server, 40);
  const ids = out.map((i) => i.id).sort();
  assert.deepEqual(ids, ['a', 'new', 's']);
  assert.equal(out.find((i) => i.id === 'a').title, 'edited');
});

test('groups', () => {
  const t = '2026-12-12';
  const items = [item({ id: '1', due: '2026-12-10' }), item({ id: '2', due: t }), item({ id: '3', due: '2026-12-14' }),
    item({ id: '4', due: '2027-03-01' }), item({ id: '5' }), item({ id: '6', done: true }), item({ id: '7', deleted: true })];
  const g = L.groupOpen(items, t, '');
  assert.deepEqual(g.map((x) => x.key), ['overdue', 'today', 'week', 'later', 'nodate']);
  assert.equal(g.reduce((n, x) => n + x.items.length, 0), 5);
});
