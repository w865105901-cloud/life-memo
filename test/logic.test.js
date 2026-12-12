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

test('rough times and labels', () => {
  const t = '2026-12-12'; // a Saturday
  assert.equal(L.endOfWeek(t), '2026-12-13');
  assert.equal(L.endOfWeek('2026-12-14'), '2026-12-20');
  assert.equal(L.dueForWhen('week', t), '2026-12-13');
  assert.equal(L.dueForWhen('month', t), '2026-12-31');
  assert.equal(L.dueForWhen('later', t), '');
  assert.deepEqual(L.whenLabel(item({ due: '2026-12-13', when: 'week' }), t), { text: '这周', kind: 'plain' });
  assert.deepEqual(L.whenLabel(item({ due: '2026-12-31', when: 'month' }), t), { text: '这个月', kind: 'plain' });
  assert.deepEqual(L.whenLabel(item({ due: '2026-12-10', when: 'week' }), t), { text: '拖了 2 天', kind: 'late' });
  assert.deepEqual(L.whenLabel(item({ due: '', when: 'later' }), t), { text: '不急', kind: 'plain' });
  assert.equal(L.whenLabel(item({ due: '' }), t), null);
  assert.equal(L.whenLabel(item({ due: '2026-12-13', when: 'date' }), t).text, '明天');
});

test('order: 要紧 first, then by when added; first pick', () => {
  const t = '2026-12-12';
  const items = [item({ id: '1', created: 1 }), item({ id: '2', created: 2, star: true }),
    item({ id: '3', created: 3, due: '2026-12-01' }), item({ id: '4', created: 4, star: true }),
    item({ id: '5', created: 0, done: true }), item({ id: '6', created: 5, deleted: true })];
  const open = L.sortOpen(items, '');
  assert.deepEqual(open.map((i) => i.id), ['2', '4', '1', '3']);
  assert.equal(L.pickFirst(open, t).id, '2');
  const noStar = L.sortOpen(items.map((i) => Object.assign({}, i, { star: false })), '');
  assert.equal(L.pickFirst(noStar, t).id, '3');
  assert.equal(L.pickFirst(noStar.filter((i) => i.id !== '3'), t).id, '1');
});

test('exact date within 2 days counts as 要紧', () => {
  const t = '2026-12-12';
  assert.ok(L.isUrgent(item({ when: 'date', due: '2026-12-14' }), t));
  assert.ok(L.isUrgent(item({ when: 'date', due: '2026-12-01' }), t));
  assert.ok(!L.isUrgent(item({ when: 'date', due: '2026-12-15' }), t));
  assert.ok(!L.isUrgent(item({ when: 'week', due: '2026-12-13' }), t));
  const open = L.sortOpen([item({ id: 'a', created: 1 }), item({ id: 'b', created: 2, when: 'date', due: '2026-12-13' }),
    item({ id: 'c', created: 3, star: true })], '', t);
  assert.deepEqual(open.map((i) => i.id), ['b', 'c', 'a']);
});
