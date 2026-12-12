// 임시: 쓰기 API 실제 시험(S-10~S-13, docs/spike-guide.md). 사용자 QA를 마치면 이 파일과 시험 페이지를 지운다
import { ensureOk } from './endpoints.ts';
import type { NotionObject, Requester } from './endpoints.ts';
import { asRecord } from './json.ts';
import { summarizePage } from './pageMapping.ts';
import { normalizeId } from './urlToPageId.ts';
import { blockParent, createPage, movePage, renameTitle, setTrash, titlePropertyOf } from './writes.ts';

export interface SpikeInput {
  parentId: string;
  databaseId?: string;
  columnPageId?: string;
  moveColumnPage?: boolean;
}

/** pass: 통과·실패, null이면 관찰(정답이 없고 어떻게 되는지 보는 항목) */
export interface SpikeStep {
  id: string;
  label: string;
  pass: boolean | null;
  detail: string;
  ms: number;
}

interface Ctx {
  request: Requester;
  now: () => number;
  steps: SpikeStep[];
}

type Name = Pick<SpikeStep, 'id' | 'label'>;
type Outcome<T> = { pass: boolean | null; detail: string; value?: T };

// 단계 하나를 재고 결과를 남긴다. 실패하면 상태 코드만 적는다(내용·토큰은 적지 않는다)
async function step<T>(ctx: Ctx, name: Name, run: () => Promise<Outcome<T>>): Promise<T | undefined> {
  const start = ctx.now();
  try {
    const result = await run();
    ctx.steps.push({ ...name, pass: result.pass, detail: result.detail, ms: ctx.now() - start });
    return result.value;
  } catch (error) {
    const status = (error as { status?: number }).status;
    const detail = status ? `상태 ${status}` : error instanceof Error ? error.message : String(error);
    ctx.steps.push({ ...name, pass: false, detail, ms: ctx.now() - start });
    return undefined;
  }
}

const getPage = async (request: Requester, id: string): Promise<NotionObject> => ensureOk(await request({ method: 'GET', path: `/v1/pages/${id}` }));
const idOf = (page: NotionObject | undefined): string => summarizePage(page ?? {})?.id ?? '';
const makeChild = (request: Requester, parent: string, title: string) => createPage(request, { kind: 'page', id: parent }, { title });

async function childOrder(request: Requester, parentId: string, names: Map<string, string>): Promise<string[]> {
  const body = ensureOk(await request({ method: 'GET', path: `/v1/blocks/${parentId}/children?page_size=100` }));
  const results = Array.isArray(body.results) ? body.results.map(asRecord) : [];
  return results.filter((block) => block.type === 'child_page').map((block) => names.get(normalizeId(String(block.id)) ?? '') ?? '?');
}

// 시험 페이지 만들기(S-10)와, 그 응답만으로 색인 기록을 만들 수 있는지(S-12)
async function rootSteps(ctx: Ctx, parentId: string): Promise<string | undefined> {
  const page = await step(ctx, { id: 'S-10', label: '시험 페이지 만들기(서비스 워커에서 쓰기 요청)' }, async () => {
    const created = await makeChild(ctx.request, parentId, 'Notidian 쓰기 시험');
    return { pass: !!summarizePage(created), detail: '상태 200', value: created };
  });
  if (!page) return undefined;
  const summary = summarizePage(page);
  await step(ctx, { id: 'S-12', label: '응답만으로 색인 기록(제목·부모·수정 시각·주소)을 만들 수 있음' }, async () => {
    const usable = summary?.title === 'Notidian 쓰기 시험' && summary.parentPageId === parentId && summary.lastEdited !== '' && summary.url !== '';
    return { pass: usable, detail: usable ? '모두 있음' : '빠진 값 있음' };
  });
  return summary?.id;
}

// 만들기·이름·옮기기(+자리)
async function treeSteps(ctx: Ctx, root: string): Promise<{ b: string; b1: string; c: string } | undefined> {
  const make = (parent: string, title: string) => step(ctx, { id: 'S-10', label: `만들기: ${title}` }, async () => {
    const page = await makeChild(ctx.request, parent, title);
    return { pass: summarizePage(page)?.parentPageId === parent, detail: '상위 페이지 아래에 생김', value: page };
  });
  const [a, b] = [idOf(await make(root, 'A')), idOf(await make(root, 'B'))];
  const [c, b1] = [idOf(a ? await make(a, 'C') : undefined), idOf(b ? await make(b, 'B1') : undefined)];
  if (!a || !b || !c || !b1) return undefined;
  await step(ctx, { id: 'S-10', label: '이름 바꾸기: A → A2' }, async () => {
    await renameTitle(ctx.request, a, { title: 'A2' });
    return { pass: summarizePage(await getPage(ctx.request, a))?.title === 'A2', detail: '다시 읽은 제목이 A2' };
  });
  await step(ctx, { id: 'S-10', label: '옮기기: C를 A2 아래 → B 아래' }, async () => {
    await movePage(ctx.request, c, b);
    return { pass: summarizePage(await getPage(ctx.request, c))?.parentPageId === b, detail: '다시 읽은 부모가 B' };
  });
  await step(ctx, { id: 'S-11', label: '옮긴 페이지의 자리' }, async () => {
    const order = await childOrder(ctx.request, b, new Map([[b1, 'B1'], [c, 'C']]));
    return { pass: null, detail: `B 아래 순서: ${order.join(', ')}${order.at(-1) === 'C' ? ' (맨 끝)' : ''}` };
  });
  return { b, b1, c };
}

const trashState = async (ctx: Ctx, id: string): Promise<string> => {
  const res = await ctx.request({ method: 'GET', path: `/v1/pages/${id}` });
  return res.status === 200 ? `in_trash=${asRecord(res.body).in_trash === true}` : `상태 ${res.status}`;
};

// 휴지통·꺼내기와 하위 페이지가 같이 가는지(S-11)
async function trashSteps(ctx: Ctx, tree: { b: string; b1: string; c: string }): Promise<void> {
  const children = async () => ({ pass: null, detail: `B1 ${await trashState(ctx, tree.b1)}, C ${await trashState(ctx, tree.c)}` });
  for (const inTrash of [true, false]) {
    const verb = inTrash ? '휴지통' : '꺼내기';
    await step(ctx, { id: 'S-10', label: `${verb}: B` }, async () => {
      await setTrash(ctx.request, tree.b, inTrash);
      const state = await trashState(ctx, tree.b);
      return { pass: state === `in_trash=${inTrash}`, detail: state };
    });
    await step(ctx, { id: 'S-11', label: `${verb}: B의 하위(B1·C)는?` }, children);
  }
}

async function databaseSteps(ctx: Ctx, databaseId: string): Promise<void> {
  const item = await step(ctx, { id: 'S-10', label: 'DB 항목 만들기(제목만)' }, async () => {
    const body = ensureOk(await ctx.request({ method: 'GET', path: `/v1/databases/${databaseId}` }));
    const source = asRecord(Array.isArray(body.data_sources) ? body.data_sources[0] : undefined).id;
    if (typeof source !== 'string') return { pass: false, detail: 'data source를 찾지 못함' };
    const titleProperty = await titlePropertyOf(ctx.request, source);
    const page = await createPage(ctx.request, { kind: 'dataSource', id: source }, { title: 'Notidian 쓰기 시험 항목', titleProperty });
    return { pass: summarizePage(page)?.kind === 'dbItem', detail: '제목 속성 이름을 찾아 항목을 만듦', value: idOf(page) };
  });
  if (item) await step(ctx, { id: 'S-10', label: 'DB 항목 휴지통' }, async () => ({ pass: !!(await setTrash(ctx.request, item, true)), detail: '시험 항목 정리' }));
}

// 칸 안 페이지의 부모 페이지를 블록을 따라 찾는다(S-13)
async function findHolder(ctx: Ctx, pageId: string): Promise<string | undefined> {
  return step(ctx, { id: 'S-13', label: '칸 안 페이지의 부모 페이지를 블록을 따라 찾기' }, async () => {
    let at = pageId;
    for (let hop = 1; hop <= 6; hop += 1) {
      const parent = await blockParent(ctx.request, at);
      if (!parent || parent.kind === 'other') return { pass: false, detail: `${hop}번째에서 멈춤(${parent ? '다른 종류' : '읽을 수 없음'})` };
      if (parent.kind === 'page') return { pass: hop > 1, detail: `${hop}번 만에 페이지에 닿음${hop === 1 ? '(칸 안이 아니라 바로 아래 페이지)' : ''}`, value: parent.id };
      at = parent.id;
    }
    return { pass: false, detail: '6번 안에 페이지에 닿지 못함' };
  });
}

/**
 * 원하면 칸 안 페이지를 시험 페이지로 옮겼다가 원래 페이지로 되돌린다(S-11).
 * 되돌리기에 실패하면 그 페이지가 시험 페이지 안에 남으므로 false를 돌려줘 시험 페이지를 휴지통에 보내지 않게 한다.
 */
async function columnSteps(ctx: Ctx, input: SpikeInput, root: string): Promise<boolean> {
  const pageId = input.columnPageId ?? '';
  const holder = await findHolder(ctx, pageId);
  if (!holder || !input.moveColumnPage) return true;
  const moved = await step(ctx, { id: 'S-11', label: '칸 안 페이지를 시험 페이지로 옮기기' }, async () => {
    await movePage(ctx.request, pageId, root);
    return { pass: true, detail: '옮김', value: true };
  });
  if (!moved) return true;
  const back = await step(ctx, { id: 'S-11', label: '칸 안 페이지를 원래 페이지로 되돌리기' }, async () => {
    await movePage(ctx.request, pageId, holder);
    const parent = asRecord((await getPage(ctx.request, pageId)).parent);
    return { pass: null, detail: parent.type === 'page_id' ? '원래 페이지 바로 아래로 돌아옴(칸에서는 빠짐)' : `부모 종류: ${String(parent.type)}`, value: true };
  });
  return back === true;
}

/** 상위 페이지 아래에 시험 페이지를 만들어 차례로 시험하고, 끝나면 시험 페이지를 휴지통으로 보낸다 */
export async function runWriteSpike(request: Requester, input: SpikeInput, now: () => number = Date.now): Promise<SpikeStep[]> {
  const ctx: Ctx = { request, now, steps: [] };
  const root = await rootSteps(ctx, input.parentId);
  if (!root) return ctx.steps;
  const tree = await treeSteps(ctx, root);
  if (tree) await trashSteps(ctx, tree);
  if (input.databaseId) await databaseSteps(ctx, input.databaseId);
  const safe = input.columnPageId ? await columnSteps(ctx, input, root) : true;
  if (!safe) {
    ctx.steps.push({ id: '정리', label: '시험 페이지를 휴지통에 보내지 않음', pass: false, detail: '칸 안 페이지가 시험 페이지 안에 남아 있어요. 노션에서 그 페이지를 원래 자리로 옮긴 뒤 시험 페이지를 지워 주세요', ms: 0 });
    return ctx.steps;
  }
  await step(ctx, { id: '정리', label: '시험 페이지를 휴지통으로' }, async () => ({ pass: !!(await setTrash(request, root, true)), detail: '노션 휴지통에서 30일 동안 되살릴 수 있음' }));
  return ctx.steps;
}
