import { ensureOk, NotionApiError } from './endpoints.ts';
import type { NotionObject, Requester } from './endpoints.ts';
import { asRecord, codeOf } from './json.ts';
import { normalizeId } from './urlToPageId.ts';
import { cleanTitle } from './writeRules.ts';

// 쓰기 요청은 쓰기 모드에서 서비스 워커만 보낸다(ADR 0005). 본문 모양은 http.ts가 writeRules.ts로 한 번 더 검사한다

/** 새 페이지를 둘 곳: 페이지 아래(하위 페이지) 또는 DB의 data source(새 항목) */
export type WriteParent = { kind: 'page'; id: string } | { kind: 'dataSource'; id: string };

const titleValue = (title: string) => ({ title: [{ type: 'text', text: { content: title } }] });

function cleanOrThrow(title: string): string {
  const clean = cleanTitle(title);
  if (clean === '') throw new Error('빈 제목은 노션에 보내지 않아요');
  return clean;
}

const parentBody = (parent: WriteParent) =>
  parent.kind === 'page' ? { type: 'page_id', page_id: parent.id } : { type: 'data_source_id', data_source_id: parent.id };

/** 새 제목. DB 항목이면 그 DB의 제목 속성 이름(`titleProperty`)을 같이 넘긴다(R-22). 보통 페이지는 'title' */
export interface TitleChange {
  title: string;
  titleProperty?: string;
}

const titleProperties = (change: TitleChange) => ({ [change.titleProperty ?? 'title']: titleValue(cleanOrThrow(change.title)) });

/** 제목만 있는 새 페이지(또는 DB 항목)를 만든다. 두 번 보내면 두 번 생기므로 결과가 불확실해도 다시 보내지 않는다(retry.ts) */
export async function createPage(request: Requester, parent: WriteParent, change: TitleChange): Promise<NotionObject> {
  const body = { parent: parentBody(parent), properties: titleProperties(change) };
  return ensureOk(await request({ method: 'POST', path: '/v1/pages', body }));
}

/** 페이지를 다른 페이지 아래로 옮긴다(`POST /v1/pages/{id}/move`) */
export async function movePage(request: Requester, id: string, parentPageId: string): Promise<NotionObject> {
  const body = { parent: { type: 'page_id', page_id: parentPageId } };
  return ensureOk(await request({ method: 'POST', path: `/v1/pages/${id}/move`, body }));
}

export async function renameTitle(request: Requester, id: string, change: TitleChange): Promise<NotionObject> {
  return ensureOk(await request({ method: 'PATCH', path: `/v1/pages/${id}`, body: { properties: titleProperties(change) } }));
}

/** 휴지통으로 보내거나(true) 꺼낸다(false). 노션에서 30일 동안 되살릴 수 있다 */
export async function setTrash(request: Requester, id: string, inTrash: boolean): Promise<NotionObject> {
  return ensureOk(await request({ method: 'PATCH', path: `/v1/pages/${id}`, body: { in_trash: inTrash } }));
}

/** DB(data source)의 제목 속성 이름. DB마다 다르다("이름", "Name" 등, R-22) */
export async function titlePropertyOf(request: Requester, dataSourceId: string): Promise<string> {
  const body = ensureOk(await request({ method: 'GET', path: `/v1/data_sources/${dataSourceId}` }));
  const entry = Object.entries(asRecord(body.properties)).find(([, value]) => asRecord(value).type === 'title');
  if (!entry) throw new Error('DB에서 제목 속성을 찾지 못했어요');
  return entry[0];
}

export type BlockParent = { kind: 'page'; id: string } | { kind: 'block'; id: string } | { kind: 'other' };

/**
 * 블록의 부모(칸 안 하위 페이지의 부모를 위로 따라갈 때, R-20). 칸 안 페이지의 ID로 물어도 된다(페이지도 블록이다).
 * 읽을 수 없으면(403·404) undefined, 그 밖의 오류는 올린다.
 */
export async function blockParent(request: Requester, blockId: string): Promise<BlockParent | undefined> {
  const res = await request({ method: 'GET', path: `/v1/blocks/${blockId}` });
  if (res.status === 403 || res.status === 404) return undefined;
  if (res.status !== 200) throw new NotionApiError(res.status, codeOf(res.body));
  const parent = asRecord(asRecord(res.body).parent);
  const id = (key: string): string | null => {
    const value = parent[key];
    return typeof value === 'string' ? normalizeId(value) : null;
  };
  const pageId = parent.type === 'page_id' ? id('page_id') : null;
  if (pageId) return { kind: 'page', id: pageId };
  const holder = parent.type === 'block_id' ? id('block_id') : null;
  return holder ? { kind: 'block', id: holder } : { kind: 'other' };
}
