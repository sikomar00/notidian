import { test } from 'node:test';
import assert from 'node:assert/strict';
import { projectPages } from '../src/graph/mapEdits.ts';
import { mapLayout } from '../src/graph/mapLayout.ts';
import type { PageRecord } from '../src/graph/types.ts';
const page = (id: string, parentPageId?: string): PageRecord => ({
  id,
  title: id,
  parentPageId,
  kind: 'page',
  url: '',
  lastEdited: '',
  status: 'ok',
  failCount: 0,
});

test('부모 생성 응답 뒤에도 대기 중인 자식과 이름 변경은 같은 가지를 가리킨다', () => {
  const records = [page('root'), { ...page('real', 'root'), localId: 'local-p' }];
  const projected = projectPages(records, [
    { kind: 'create', target: 'local-p', parent: 'root', title: '부모' },
    { kind: 'create', target: 'local-c', parent: 'local-p', title: '자식' },
    { kind: 'rename', target: 'local-p', title: '변경' },
  ]);
  assert.equal(projected.length, 3);
  assert.equal(projected[1]?.title, '변경');
  assert.equal(projected[2]?.parentPageId, 'real');
});
test('휴지통·복원은 자식의 고유 휴지통 상태를 보존한다', () => {
  const records = [page('a'), page('b', 'a'), { ...page('c', 'b'), inTrash: true }];
  assert.deepEqual(projectPages(records, [{ kind: 'trash', target: 'a', trash: true }]), []);
  assert.deepEqual(
    projectPages(records, [{ kind: 'trash', target: 'a', trash: false }]).map((p) => p.id),
    ['a', 'b'],
  );
});
test('순환 계층을 한 번만 펼치고 500개 가지의 위치가 겹치지 않는다', () => {
  const records = [page('root', 'c0'), ...Array.from({ length: 500 }, (_, i) => page('c' + i, 'root'))];
  const start = performance.now();
  const points = mapLayout(records, 'root', new Map());
  assert.equal(points.length, 501);
  assert.equal(new Set(points.slice(1).map((p) => p.y)).size, 500);
  console.log('500개 가지 배치(ms)', Math.round(performance.now() - start));
});

test('부모와 자식을 각각 등록하면 두 가지가 중복 없이 독립적으로 펼쳐진다', () => {
  const pages = [page('a'), page('b', 'a'), page('c', 'b'), page('d')];
  const points = mapLayout(pages, ['a', 'b', 'd'], new Map([['a', false]]));
  assert.deepEqual(points.map(({ page, x }) => [page.id, x]), [['a', 0], ['b', 0], ['c', 224], ['d', 0]]);
  assert.equal(points[0]?.children.length, 0);
});
