// 임시: 쓰기 API 시험 페이지(S-10~S-13)가 가짜 노션에서 끝까지 도는지. 시험 페이지를 지울 때 같이 지운다
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { isAllowed } from '../src/notion/http.ts';
import type { NotionRequest } from '../src/notion/http.ts';
import { runWriteSpike } from '../src/notion/spikeWrite.ts';
import { childOf, FakeNotion, uid } from './helpers/fakeNotion.ts';

test('시험 순서가 모두 돌고, 쓰기 요청은 허용 규칙을 지키며, 끝나면 시험 페이지가 휴지통에 간다', async () => {
  const fake = new FakeNotion();
  fake.add({ id: uid(1), title: '내 페이지', parent: { type: 'workspace', workspace: true }, edited: '2026-12-01T00:00:00.000Z', blocks: [] });
  const column = uid(3);
  fake.pages.get(uid(1))?.blocks.push({ id: uid(2), type: 'column_list', children: [{ id: column, type: 'column', children: [{ id: uid(4), type: 'child_page' }] }] });
  fake.add({ id: uid(4), title: '칸 안', parent: { type: 'block_id', block_id: column }, edited: '2026-12-01T00:00:00.000Z', blocks: [] });
  fake.databaseSources.set(uid(7), uid(8));
  fake.dataSources.set(uid(8), '할 일');
  const request = async (req: NotionRequest) => {
    assert.ok(isAllowed(req, true), `${req.method} ${req.path}`);
    return fake.request(req);
  };
  const steps = await runWriteSpike(request, { parentId: uid(1), databaseId: uid(7), columnPageId: uid(4), moveColumnPage: true });
  const failed = steps.filter((step) => step.pass === false);
  assert.deepEqual(failed, []);
  assert.deepEqual(steps.slice(0, 2).map((step) => step.id), ['S-10', 'S-12']);
  assert.ok(steps.some((step) => step.id === 'S-12' && step.pass === true));
  assert.ok(steps.some((step) => step.id === 'S-13' && step.detail.startsWith('3번')));
  assert.ok(steps.some((step) => step.label === '옮긴 페이지의 자리' && step.detail === 'B 아래 순서: B1, C (맨 끝)'));
  const root = [...fake.pages.values()].find((page) => page.title === 'Notidian 쓰기 시험');
  assert.equal(root?.inTrash, true);
  assert.deepEqual(fake.pages.get(uid(4))?.parent, childOf(uid(1)));
});

test('칸 안 페이지를 되돌리지 못하면 시험 페이지를 휴지통에 보내지 않는다(사용자 페이지가 같이 지워지지 않게)', async () => {
  const fake = new FakeNotion();
  fake.add({ id: uid(1), title: '내 페이지', parent: { type: 'workspace', workspace: true }, edited: '2026-12-01T00:00:00.000Z', blocks: [] });
  fake.pages.get(uid(1))?.blocks.push({ id: uid(3), type: 'column', children: [{ id: uid(4), type: 'child_page' }] });
  fake.add({ id: uid(4), title: '칸 안', parent: { type: 'block_id', block_id: uid(3) }, edited: '2026-12-01T00:00:00.000Z', blocks: [] });
  let moves = 0;
  const request = async (req: NotionRequest) => {
    // 옮기기 3번째(C 옮기기 → 칸 안 페이지를 시험 페이지로 → 되돌리기)에서 실패
    if (req.path.endsWith('/move') && (moves += 1) === 3) return { status: 403, body: { code: 'restricted_resource' } };
    return fake.request(req);
  };
  const steps = await runWriteSpike(request, { parentId: uid(1), columnPageId: uid(4), moveColumnPage: true });
  assert.equal(steps.at(-1)?.label, '시험 페이지를 휴지통에 보내지 않음');
  const root = [...fake.pages.values()].find((page) => page.title === 'Notidian 쓰기 시험');
  assert.notEqual(root?.inTrash, true);
});

test('첫 만들기가 실패하면 상태 코드만 남기고 멈춘다', async () => {
  const fake = new FakeNotion();
  fake.inject('/v1/pages', { status: 403, body: { code: 'restricted_resource' } });
  const steps = await runWriteSpike(fake.request, { parentId: uid(1) });
  assert.deepEqual(steps.map((step) => [step.pass, step.detail]), [[false, '상태 403']]);
});
