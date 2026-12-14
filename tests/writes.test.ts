import assert from 'node:assert/strict';
import { test } from 'node:test';
import { isAllowed } from '../src/notion/http.ts';
import type { NotionRequest } from '../src/notion/http.ts';
import { summarizePage } from '../src/notion/pageMapping.ts';
import { blockParent, createPage, movePage, renameTitle, setTrash, titlePropertyOf } from '../src/notion/writes.ts';
import { childOf, FakeNotion, uid } from './helpers/fakeNotion.ts';

// 가짜 노션 앞에서 요청 허용 규칙(쓰기 모드)을 그대로 거치게 한다: 쓰기 함수가 규칙에 맞는 본문만 만드는지 같이 본다
function world() {
  const fake = new FakeNotion();
  fake.add({ id: uid(1), title: '뿌리', parent: { type: 'workspace', workspace: true }, edited: '2026-12-01T00:00:00.000Z', blocks: [] });
  fake.add({ id: uid(2), title: '기획', parent: childOf(uid(1)), edited: '2026-12-01T00:00:00.000Z', blocks: [] });
  const request = async (req: NotionRequest) => {
    assert.ok(isAllowed(req, true), `규칙에 막힘: ${req.method} ${req.path}`);
    return fake.request(req);
  };
  return { fake, request };
}

test('만들기·이름 바꾸기·옮기기·휴지통: 응답으로 색인 기록을 만들 수 있다(S-12 흉내)', async () => {
  const { fake, request } = world();
  const created = await createPage(request, { kind: 'page', id: uid(1) }, { title: '  시장\n조사 ' });
  const summary = summarizePage(created);
  assert.equal(summary?.title, '시장 조사');
  assert.equal(summary?.parentPageId, uid(1));
  assert.ok(summary?.lastEdited);
  const id = summary?.id ?? '';
  assert.equal(summarizePage(await renameTitle(request, id, { title: '경쟁사' }))?.title, '경쟁사');
  assert.equal(summarizePage(await movePage(request, id, uid(2)))?.parentPageId, uid(2));
  assert.equal(summarizePage(await setTrash(request, id, true))?.inTrash, true);
  assert.equal(summarizePage(await setTrash(request, id, false))?.inTrash, false);
  assert.deepEqual(fake.calls.filter((call) => !call.startsWith('GET')).map((call) => call.split(' ')[0]), ['POST', 'PATCH', 'POST', 'PATCH', 'PATCH']);
});

test('빈 제목은 보내지 않는다', async () => {
  const { fake, request } = world();
  await assert.rejects(createPage(request, { kind: 'page', id: uid(1) }, { title: ' \n ' }));
  await assert.rejects(renameTitle(request, uid(2), { title: '' }));
  assert.equal(fake.calls.length, 0);
});

test('실패 응답은 NotionApiError로 올린다', async () => {
  const { fake, request } = world();
  fake.inject('/v1/pages', { status: 403, body: { code: 'restricted_resource' } });
  await assert.rejects(createPage(request, { kind: 'page', id: uid(1) }, { title: '가지' }), (error: Error & { status?: number }) => error.status === 403);
});

test('R-22: DB 항목은 그 DB의 제목 속성 이름으로 만든다', async () => {
  const { fake, request } = world();
  const ds = uid(50);
  fake.dataSources.set(ds, '할 일');
  fake.dataSourceTitle.set(ds, '이름');
  const property = await titlePropertyOf(request, ds);
  assert.equal(property, '이름');
  const item = summarizePage(await createPage(request, { kind: 'dataSource', id: ds }, { title: '보고서', titleProperty: property }));
  assert.equal(item?.kind, 'dbItem');
  assert.equal(item?.title, '보고서');
});

test('R-20: 칸 안 하위 페이지의 부모를 블록을 따라 위로 찾는다', async () => {
  const { fake, request } = world();
  const column = uid(60);
  const inner = uid(61);
  fake.pages.get(uid(1))?.blocks.push({ id: uid(59), type: 'column_list', children: [{ id: column, type: 'column', children: [{ id: inner, type: 'child_page' }] }] });
  fake.add({ id: inner, title: '칸 안', parent: { type: 'block_id', block_id: column }, edited: '2026-12-01T00:00:00.000Z', blocks: [] });
  assert.deepEqual(await blockParent(request, inner), { kind: 'block', id: column });
  assert.deepEqual(await blockParent(request, column), { kind: 'block', id: uid(59) });
  assert.deepEqual(await blockParent(request, uid(59)), { kind: 'page', id: uid(1) });
  assert.equal(await blockParent(request, uid(99)), undefined);
});
