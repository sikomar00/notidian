import { test } from 'node:test';
import assert from 'node:assert/strict';
import { switchMode } from '../src/extension/graph-view/navigate.ts';

test('옆 패널에서 가운데 창 전환은 현재 창의 노션 탭만 사용하며 실패한 모드는 저장하지 않는다', async () => {
  let url = 'https://example.com/';
  const actions: unknown[] = [];
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'chrome');
  Object.defineProperty(globalThis, 'chrome', { configurable: true, value: {
    tabs: {
      query: async (filter: unknown) => { assert.deepEqual(filter, {active: true, currentWindow: true}); return [{id: 42, url}]; },
      sendMessage: async (id: number) => actions.push(id),
    },
    storage: { local: { set: async (value: unknown) => actions.push(value) } },
    sidePanel: {},
  }});
  try {
    assert.ok(await switchMode('center', 'side'));
    assert.deepEqual(actions, []);
    url = 'https://app.notion.com/p/test';
    assert.equal(await switchMode('center', 'side'), undefined);
    assert.deepEqual(actions, [42, { viewMode: 'center' }]);
  } finally {
    if (previous) Object.defineProperty(globalThis, 'chrome', previous);
    else Reflect.deleteProperty(globalThis, 'chrome');
  }
});
