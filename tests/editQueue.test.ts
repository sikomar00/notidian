import assert from 'node:assert/strict';
import { test } from 'node:test';
import { recoverEdits, nextEdit, createEditQueue, createEditRunner } from '../src/extension/background/editQueue.ts';
import type { Edit } from '../src/extension/background/editQueue.ts';

test('중단된 만들기는 중복 생성을 막기 위해 자동 재전송하지 않는다', () => {
  const edits: Edit[] = [
    { id: '1', kind: 'create', state: 'sending' },
    { id: '2', kind: 'rename', state: 'sending' },
    { id: '3', kind: 'trash', state: 'pending' },
  ];
  const recovered = recoverEdits(edits);
  assert.deepEqual(
    recovered.map((e) => e.state),
    ['uncertain', 'pending', 'pending'],
  );
  assert.equal(nextEdit(recovered), undefined);
});

test('전송 전 상태를 저장하고 성공하면 대기열에서 지운다', async () => {
  let saved: Edit[] = [{ id: '1', kind: 'create', state: 'pending' }];
  const queue = createEditQueue({
    read: async () => structuredClone(saved),
    write: async (edits) => {
      saved = structuredClone(edits);
    },
  });
  const run = createEditRunner(queue, async (edit) => {
    assert.equal(edit.state, 'sending');
    assert.equal(saved[0]?.state, 'sending');
  });
  await run();
  assert.deepEqual(saved, []);
});

test('생성 결과를 모르면 멈추고 뒤의 작업을 보내지 않는다', async () => {
  let saved: Edit[] = [
    { id: '1', kind: 'create', state: 'pending' },
    { id: '2', kind: 'rename', state: 'pending' },
  ];
  const queue = createEditQueue({
    read: async () => structuredClone(saved),
    write: async (edits) => {
      saved = structuredClone(edits);
    },
  });
  let calls = 0;
  const run = createEditRunner(queue, async () => {
    calls++;
    throw new TypeError('연결 끊김');
  });
  await run();
  assert.equal(calls, 1);
  assert.deepEqual(
    saved.map((edit) => edit.state),
    ['uncertain', 'pending'],
  );
});

test('대기열은 앞의 실패를 해결하기 전 다음 작업을 보내지 않는다', () => {
  const edits: Edit[] = [
    { id: '1', kind: 'move', state: 'failed' },
    { id: '2', kind: 'create', state: 'pending' },
  ];
  assert.equal(nextEdit(edits), undefined);
  assert.equal(nextEdit(edits.slice(1))?.id, '2');
});

test('대기열 변경은 저장하고 새 인스턴스에서 복구한다', async () => {
  let saved: Edit[] = [];
  const storage = {
    read: async () => structuredClone(saved),
    write: async (edits: Edit[]) => {
      saved = structuredClone(edits);
    },
  };
  const queue = createEditQueue(storage);
  await Promise.all([queue.append({ id: '1', kind: 'create', state: 'pending' }), queue.append({ id: '2', kind: 'rename', state: 'pending' })]);
  assert.deepEqual(
    (await createEditQueue(storage).list()).map((edit) => edit.id),
    ['1', '2'],
  );
});

test('전송 전 이름 변경은 생성과 합치고 생성 취소는 임시 자식도 제거한다', async () => {
  let saved: Edit[] = [];
  const queue = createEditQueue({
    read: async () => saved,
    write: async (items) => {
      saved = items;
    },
  });
  await queue.append({ id: '1', kind: 'create', state: 'pending', payload: { kind: 'create', target: 'p', parent: 'root', title: '첫 제목' } });
  await queue.append({ id: '2', kind: 'rename', state: 'pending', payload: { kind: 'rename', target: 'p', title: '새 제목' } });
  assert.equal(saved.length, 1);
  assert.equal(saved[0]?.payload?.kind === 'create' && saved[0].payload.title, '새 제목');
  await queue.append({ id: '3', kind: 'create', state: 'pending', payload: { kind: 'create', target: 'c', parent: 'p', title: '자식' } });
  await queue.append({ id: '4', kind: 'trash', state: 'pending', payload: { kind: 'trash', target: 'p', trash: true } });
  assert.deepEqual(saved, []);
});
