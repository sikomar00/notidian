import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createNotionClient, isAllowed } from '../src/notion/http.ts';
import { cleanTitle, isAllowedWrite, TITLE_MAX } from '../src/notion/writeRules.ts';

const ID = '11111111-2222-3333-4444-555555555555';
const title = (content: string) => ({ title: [{ type: 'text', text: { content } }] });
const CREATE = { method: 'POST', path: '/v1/pages', body: { parent: { type: 'page_id', page_id: ID }, properties: { title: title('새 가지') } } };
const MOVE = { method: 'POST', path: `/v1/pages/${ID}/move`, body: { parent: { type: 'page_id', page_id: ID } } };
const RENAME = { method: 'PATCH', path: `/v1/pages/${ID}`, body: { properties: { title: title('새 이름') } } };
const TRASH = { method: 'PATCH', path: `/v1/pages/${ID}`, body: { in_trash: true } };

test('F-65: 쓰기 모드가 꺼져 있으면 다섯 가지 쓰기 요청이 모두 막힌다', () => {
  for (const req of [CREATE, MOVE, RENAME, TRASH, { ...TRASH, body: { in_trash: false } }]) assert.equal(isAllowed(req), false, req.path);
});

test('F-65: 쓰기 모드에서는 페이지 만들기·옮기기·제목·휴지통·꺼내기만 통과한다', () => {
  for (const req of [CREATE, MOVE, RENAME, TRASH, { ...TRASH, body: { in_trash: false } }]) assert.equal(isAllowed(req, true), true, req.path);
  const dbItem = { ...CREATE, body: { parent: { type: 'data_source_id', data_source_id: ID }, properties: { 이름: title('항목') } } };
  assert.equal(isAllowed(dbItem, true), true);
  // 읽기는 그대로
  assert.equal(isAllowed({ method: 'GET', path: '/v1/pages/x' }, true), true);
});

test('F-65: 쓰기 모드에서도 다른 요청·다른 본문은 막는다', () => {
  const blocked = [
    { method: 'DELETE', path: `/v1/blocks/${ID}` },
    { method: 'PATCH', path: `/v1/blocks/${ID}`, body: { in_trash: true } },
    { method: 'PATCH', path: `/v1/blocks/${ID}/children`, body: { children: [] } },
    { method: 'POST', path: '/v1/databases', body: {} },
    { method: 'POST', path: '/v1/comments', body: {} },
    { method: 'POST', path: `/v1/data_sources/${ID}/query`, body: {} },
    // 본문 블록을 같이 넣은 만들기
    { ...CREATE, body: { ...CREATE.body, children: [{ type: 'paragraph' }] } },
    // 아이콘·다른 속성
    { ...CREATE, body: { ...CREATE.body, icon: { emoji: '🙂' } } },
    { ...RENAME, body: { properties: { title: title('a'), 상태: { select: { name: 'x' } } } } },
    { ...RENAME, body: { in_trash: true, properties: { title: title('a') } } },
    { ...TRASH, body: { in_trash: 'yes' } },
    { ...TRASH, body: { archived: true } },
    // 서식·링크·여러 덩이 제목
    { ...RENAME, body: { properties: { title: { title: [{ type: 'text', text: { content: 'a', link: { url: 'https://x' } } }] } } } },
    { ...RENAME, body: { properties: { title: { title: [{ type: 'text', text: { content: 'a' } }, { type: 'text', text: { content: 'b' } }] } } } },
    { ...RENAME, body: { properties: { title: { title: [{ type: 'mention', mention: {} }] } } } },
    // 줄바꿈·빈 제목·너무 긴 제목
    { ...RENAME, body: { properties: { title: title('첫 줄\n둘째 줄') } } },
    { ...RENAME, body: { properties: { title: title('') } } },
    { ...RENAME, body: { properties: { title: title('가'.repeat(TITLE_MAX + 1)) } } },
    // 부모가 워크스페이스·블록, 옮기기 대상이 DB
    { ...CREATE, body: { parent: { type: 'workspace', workspace: true }, properties: { title: title('a') } } },
    { ...CREATE, body: { parent: { type: 'block_id', block_id: ID }, properties: { title: title('a') } } },
    { ...MOVE, body: { parent: { type: 'data_source_id', data_source_id: ID } } },
    { ...MOVE, body: { parent: { type: 'page_id', page_id: 'not-an-id' } } },
    // 주소 장난
    { ...MOVE, path: `/v1/pages/${ID}/move/../../blocks` },
    { ...RENAME, path: `/v1/pages/${ID}/properties/title` },
    { ...RENAME, path: '/v1/pages/x' },
    { ...CREATE, path: 'https://evil.com/v1/pages' },
    { ...CREATE, body: undefined },
  ];
  for (const req of blocked) assert.equal(isAllowed(req, true), false, JSON.stringify(req));
  assert.equal(isAllowedWrite({ method: 'GET', path: '/v1/pages', body: {} }), false);
});

test('R-24: 제목은 줄바꿈을 공백으로 바꾸고 앞뒤 공백을 빼고 2000자(UTF-16)에서 자른다', () => {
  assert.equal(cleanTitle('  첫 줄\r\n  둘째 줄 \n'), '첫 줄 둘째 줄');
  assert.equal(cleanTitle('   '), '');
  assert.equal(cleanTitle('가'.repeat(TITLE_MAX + 5)).length, TITLE_MAX);
  // 이모지는 두 칸이라 1000개까지, 반으로 쪼개지 않는다
  const emoji = cleanTitle(`a${'😀'.repeat(TITLE_MAX)}`);
  assert.equal(emoji.length, TITLE_MAX - 1);
  assert.ok(emoji.endsWith('😀'));
  // 2000번째가 공백이면 자른 뒤 끝 공백도 뺀다(그래야 쓰기 규칙을 통과한다)
  const spaced = cleanTitle(`${'a'.repeat(TITLE_MAX - 1)} bbb`);
  assert.equal(spaced, 'a'.repeat(TITLE_MAX - 1));
  for (const raw of [`${'a'.repeat(TITLE_MAX - 1)} bbb`, `a${'😀'.repeat(TITLE_MAX)}`, '가'.repeat(TITLE_MAX + 5)]) {
    const req = { method: 'PATCH', path: `/v1/pages/${ID}`, body: { properties: { title: title(cleanTitle(raw)) } } };
    assert.equal(isAllowed(req, true), true);
  }
});

test('F-65: 쓰기 모드로 만든 클라이언트만 쓰기 요청을 보내고, 막힌 요청은 보내지 않는다', async () => {
  const sent: { method: string; body: string }[] = [];
  const fetchFn: typeof fetch = async (_input, init) => {
    sent.push({ method: String(init?.method), body: String(init?.body) });
    return new Response(JSON.stringify({ object: 'page' }), { status: 200 });
  };
  const reader = createNotionClient('secret-token', { fetchFn, sleep: async () => {} });
  await assert.rejects(reader(TRASH as Parameters<typeof reader>[0]), (error: Error) => !error.message.includes('secret-token'));
  assert.equal(sent.length, 0);

  const writer = createNotionClient('secret-token', { fetchFn, sleep: async () => {}, allowWrite: true });
  await writer(TRASH as Parameters<typeof writer>[0]);
  assert.deepEqual(sent, [{ method: 'PATCH', body: '{"in_trash":true}' }]);
  await assert.rejects(writer({ method: 'PATCH', path: `/v1/pages/${ID}`, body: { archived: true } }));
  assert.equal(sent.length, 1);
});
