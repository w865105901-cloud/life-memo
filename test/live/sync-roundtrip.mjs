// Live check against the deployed web app. Run: node test/live/sync-roundtrip.mjs
import fs from 'node:fs';
const URL_ = fs.readFileSync(new URL('../../app/config.js', import.meta.url), 'utf8').match(/https:[^']+/)[0];
const token = fs.readFileSync(new URL('../../SYNC-CODE.txt', import.meta.url), 'utf8').trim();
const post = async (label, items) => {
  const x = await (await fetch(URL_, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify({ token, items }) })).text();
  try { return JSON.parse(x); } catch {
    const text = x.replace(/<script[\s\S]*?<\/script>/g, '').replace(/<style[\s\S]*?<\/style>/g, '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
    console.log(label, 'HTML:', text.slice(0, 400)); process.exit(1);
  }
};
const base = { id: 'test-sync-1', title: '同步测试（可删）', due: new Date().toISOString().slice(0, 10), cat: '测试', repeat: '', note: '后端测试', nextId: '', star: true, when: 'week', created: 1 };
let t = Date.now();
let r = await post('tick', [{ ...base, done: true, doneAt: t, updated: t, deleted: false }]);
console.log('tick', r.items.map(i => [i.id, i.done, i.doneAt > 0, i.star, i.when]));
r = await post('stale', [{ ...base, done: false, doneAt: 0, updated: t - 1000, deleted: false }]);
console.log('stale ignored', r.items.map(i => [i.id, i.done]));
t = Date.now();
r = await post('delete', [{ ...base, done: true, doneAt: t, updated: t, deleted: true }]);
console.log('deleted', r.items.map(i => [i.id, i.deleted]));
