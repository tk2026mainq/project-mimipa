import test from 'node:test';
import assert from 'node:assert/strict';
import { demoParam, keysToRemove, isResetCombo, createTapCounter, wipeSiteData, DEMO_FLAG_KEY, TAP_WINDOW_MS } from '../js/demo-reset.js';

function memoryStorage(entries = {}) {
  const map = new Map(Object.entries(entries));
  return {
    get length() { return map.size; },
    key: i => [...map.keys()][i] ?? null,
    getItem: k => map.has(k) ? map.get(k) : null,
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: k => map.delete(k),
    clear: () => map.clear(),
    keys: () => [...map.keys()],
  };
}

test('?demo=1이면 켜고 ?demo=0이면 끈다, 없으면 그대로', () => {
  assert.equal(demoParam('?demo=1'), 'on');
  assert.equal(demoParam('?demo'), 'on');
  assert.equal(demoParam('?demo=0'), 'off');
  assert.equal(demoParam('?demo=off'), 'off');
  assert.equal(demoParam('?feedback'), null);
  assert.equal(demoParam(''), null);
});

test('시연 모드 표시만 남기고 나머지 키는 다 지운다', () => {
  assert.deepEqual(keysToRemove(['mimipa.profiles.v1', DEMO_FLAG_KEY, 'mimipa.compare.v2']), ['mimipa.profiles.v1', 'mimipa.compare.v2']);
});

test('Alt(Option)+Shift+R만 초기화 단축키로 본다', () => {
  assert.equal(isResetCombo({ altKey: true, shiftKey: true, code: 'KeyR', key: '‰' }), true);
  assert.equal(isResetCombo({ altKey: true, shiftKey: true, code: 'KeyR', key: 'R', ctrlKey: true }), false);
  assert.equal(isResetCombo({ altKey: false, shiftKey: true, code: 'KeyR', key: 'R' }), false);
  assert.equal(isResetCombo({ altKey: true, shiftKey: false, code: 'KeyR', key: 'r' }), false);
  assert.equal(isResetCombo({ altKey: true, shiftKey: true, metaKey: true, code: 'KeyR', key: 'r' }), false);
});

test('로고는 3초 안에 5번 눌러야 한다', () => {
  const tap = createTapCounter();
  assert.deepEqual([0, 300, 600, 900].map(tap), [false, false, false, false]);
  assert.equal(tap(1200), true);
  // 다시 처음부터 센다
  assert.equal(tap(1300), false);
  const slow = createTapCounter();
  assert.deepEqual([0, 1000, 2000, 3000, 4000].map(t => slow(t)), [false, false, false, false, false]);
  assert.equal(slow(4000 + TAP_WINDOW_MS + 1), false);
});

test('저장소를 비우되 시연 모드 표시는 남긴다', async () => {
  const local = memoryStorage({ 'mimipa.profiles.v1': '{}', 'mimipa.compare.v2': '[]', [DEMO_FLAG_KEY]: '1' });
  const session = memoryStorage({ 'mimi.spot': '{}', 'mimi.expanded': '1' });
  const deleted = [];
  const idb = {
    databases: async () => [{ name: 'a' }, { name: 'b' }],
    deleteDatabase(name) { deleted.push(name); const r = {}; setTimeout(() => r.onsuccess(), 0); return r; },
  };
  await wipeSiteData({ local, session, idb });
  assert.deepEqual(local.keys(), [DEMO_FLAG_KEY]);
  assert.equal(session.length, 0);
  assert.deepEqual(deleted, ['a', 'b']);
});
