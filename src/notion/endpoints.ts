import type { UnreadableReason } from '../graph/types.ts';
import type { NotionRequest, NotionResponse } from './http.ts';
import { asRecord, codeOf, nextCursorOf } from './json.ts';
import type { Json } from './json.ts';
import { normalizeId } from './urlToPageId.ts';

export type Requester = (req: NotionRequest) => Promise<NotionResponse>;
export type NotionObject = Json;

// 하위 페이지·데이터베이스는 계층일 뿐이라 본문을 따라 들어가지 않는다
const NO_FOLLOW = new Set(['child_page', 'child_database']);

// 동기화 블록의 사본은 원본 내용을 그대로 돌려준다. 그 내용은 원본 페이지의 것이라 따라 들어가지 않고,
// 사본 페이지에서는 원본 페이지로 가는 동기화 연결(F-43) 하나로 나타낸다(옵시디언의 임베드처럼). 원본은 따라 들어간다
const isSyncedCopy = (block: Record<string, unknown>): boolean => {
  const payload = block.synced_block;
  return block.type === 'synced_block' && typeof payload === 'object' && payload !== null && (payload as Record<string, unknown>).synced_from !== null;
};

export class NotionApiError extends Error {
  status: number;
  code: string;

  constructor(status: number, code: string) {
    super(`Notion 요청 실패: ${status} ${code}`);
    this.status = status;
    this.code = code;
  }
}

export const isUnauthorized = (error: unknown): boolean => error instanceof NotionApiError && error.status === 401;

/** 상태 코드가 "그 대상을 읽을 수 없음"을 뜻하면 이유를 돌려준다. 400은 데이터베이스 같은 페이지가 아닌 대상이다(시험 S-7). */
export function reasonForStatus(status: number): UnreadableReason | undefined {
  if (status === 403) return 'forbidden';
  if (status === 404) return 'not-found';
  return status === 400 ? 'not-a-page' : undefined;
}

export function ensureOk(res: NotionResponse): Json {
  if (res.status !== 200) throw new NotionApiError(res.status, codeOf(res.body));
  return asRecord(res.body);
}

const listOf = (body: Json): unknown[] => (Array.isArray(body.results) ? body.results : []);

export type TokenCheck = { ok: true } | { ok: false; status: number; code: string };

/** 토큰 검사(F-1). 가장 가벼운 요청 하나로 401 여부를 본다. */
export async function checkToken(request: Requester): Promise<TokenCheck> {
  const res = await request({ method: 'GET', path: '/v1/users/me' });
  return res.status === 200 ? { ok: true } : { ok: false, status: res.status, code: codeOf(res.body) };
}

/** 검색 한 쪽(최대 100개). 검색은 완전한 목록을 보장하지 않고 수십 초 늦게 반영될 수 있다. */
export async function searchPagesOnce(
  request: Requester,
  cursor?: string,
): Promise<{ results: NotionObject[]; nextCursor?: string }> {
  const body = ensureOk(
    await request({
      method: 'POST',
      path: '/v1/search',
      body: {
        filter: { property: 'object', value: 'page' },
        sort: { timestamp: 'last_edited_time', direction: 'descending' },
        page_size: 100,
        ...(cursor ? { start_cursor: cursor } : {}),
      },
    }),
  );
  const nextCursor = nextCursorOf(body);
  return { results: listOf(body).map(asRecord), ...(nextCursor ? { nextCursor } : {}) };
}

/** 토큰으로 읽을 수 있는 페이지가 있는지 검색 한 번으로 미리 알아본다(저장 직후 "N개 찾았어요" 안내용). 100개가 넘으면 `more`. */
export async function probeAccess(request: Requester): Promise<{ count: number; more: boolean }> {
  const page = await searchPagesOnce(request);
  return { count: page.results.length, more: page.nextCursor !== undefined };
}

/** 접근 가능한 모든 페이지를 검색으로 끝까지 받는다(시험용). */
export async function searchAllPages(request: Requester): Promise<{ pages: NotionObject[]; requests: number }> {
  const pages: NotionObject[] = [];
  let cursor: string | undefined;
  let requests = 0;
  do {
    const page = await searchPagesOnce(request, cursor);
    requests += 1;
    pages.push(...page.results);
    cursor = page.nextCursor;
  } while (cursor);
  return { pages, requests };
}

async function fetchChildren(request: Requester, id: string, rootId: string, suffix: string): Promise<Json | undefined> {
  try {
    return ensureOk(await request({ method: 'GET', path: `/v1/blocks/${id}/children?page_size=100${suffix}` }));
  } catch (error) {
    // 하위 블록 하나를 못 읽는다고(권한 없는 동기화 블록 등) 페이지 전체를 포기하지 않고 그 가지만 건너뛴다
    if (id !== rootId && error instanceof NotionApiError && reasonForStatus(error.status)) return undefined;
    throw error;
  }
}

/** 페이지 본문의 블록을 1단계씩 내려가며 모두 읽는다. 읽는 동안 메모리에서만 쓴다. */
export async function readBlockTree(
  request: Requester,
  rootId: string,
): Promise<{ blocks: NotionObject[]; requests: number }> {
  const blocks: NotionObject[] = [];
  const pending = [rootId];
  let requests = 0;
  for (let id = pending.pop(); id !== undefined; id = pending.pop()) {
    let cursor: string | undefined;
    do {
      const suffix = cursor ? `&start_cursor=${encodeURIComponent(cursor)}` : '';
      const body = await fetchChildren(request, id, rootId, suffix);
      requests += 1;
      if (!body) break;
      for (const block of listOf(body).map(asRecord)) {
        blocks.push(block);
        const follow = block.has_children === true && !NO_FOLLOW.has(String(block.type)) && !isSyncedCopy(block);
        if (follow && typeof block.id === 'string') pending.push(block.id);
      }
      cursor = nextCursorOf(body);
    } while (cursor);
  }
  return { blocks, requests };
}

export type PageFetch =
  | { kind: 'ok'; page: NotionObject }
  | { kind: 'unreadable'; reason: UnreadableReason }
  | { kind: 'failed'; status: number };

/** 페이지 하나를 읽고 결과를 분류한다. 401(토큰 문제)은 오류로 올리고, 400은 데이터베이스 같은 페이지가 아닌 대상이다(시험 S-7). */
export async function fetchPage(request: Requester, id: string): Promise<PageFetch> {
  const res = await request({ method: 'GET', path: `/v1/pages/${id}` });
  if (res.status === 200) return { kind: 'ok', page: asRecord(res.body) };
  if (res.status === 401) throw new NotionApiError(401, codeOf(res.body));
  const reason = reasonForStatus(res.status);
  return reason ? { kind: 'unreadable', reason } : { kind: 'failed', status: res.status };
}

/** DB(데이터 소스)의 이름·상위 페이지·주소(F-53). 이름이 비었으면 이름 없음, 상위가 페이지가 아니면(워크스페이스 등) 상위 없음 */
export interface DataSourceInfo {
  title?: string;
  parentPageId?: string;
  url?: string;
}

/**
 * DB 이름을 묻는 요청 하나로 상위 페이지·주소도 받는다(시험 S-9: `database_parent`·`url`이 같은 응답에 있다).
 * 권한이 없거나(403) 없으면(404) undefined, 그 밖의 오류는 올린다(다음에 다시 묻게).
 */
export async function fetchDataSourceInfo(request: Requester, id: string): Promise<DataSourceInfo | undefined> {
  const res = await request({ method: 'GET', path: `/v1/data_sources/${id}` });
  if (res.status === 403 || res.status === 404) return undefined;
  if (res.status !== 200) throw new NotionApiError(res.status, codeOf(res.body));
  const body = asRecord(res.body);
  const title = Array.isArray(body.title) ? body.title.map((item) => String(asRecord(item).plain_text ?? '')).join('') : '';
  const parent = asRecord(body.database_parent);
  const parentPageId = parent.type === 'page_id' && typeof parent.page_id === 'string' ? normalizeId(parent.page_id) : null;
  return {
    ...(title !== '' ? { title } : {}),
    ...(parentPageId ? { parentPageId } : {}),
    ...(typeof body.url === 'string' && body.url !== '' ? { url: body.url } : {}),
  };
}

/** relation이 25개를 넘어 페이지 응답에 일부만 온 속성의 ID들. */
export function overflowRelationIds(page: NotionObject): string[] {
  return Object.values(asRecord(page.properties))
    .map(asRecord)
    .filter((property) => property.type === 'relation' && property.has_more === true && typeof property.id === 'string')
    .map((property) => String(property.id));
}

/** relation이 25개를 넘으면 페이지 응답에 일부만 오므로 속성 항목 API로 나머지를 읽는다. */
export async function readRelationOverflow(request: Requester, pageId: string, propertyIds: readonly string[]): Promise<string[]> {
  const ids: string[] = [];
  for (const propertyId of propertyIds) {
    const base = `/v1/pages/${pageId}/properties/${encodeURIComponent(propertyId)}?page_size=100`;
    let cursor: string | undefined;
    do {
      const suffix = cursor ? `&start_cursor=${encodeURIComponent(cursor)}` : '';
      const body = ensureOk(await request({ method: 'GET', path: `${base}${suffix}` }));
      for (const item of listOf(body)) {
        const target = asRecord(asRecord(item).relation).id;
        const id = typeof target === 'string' ? normalizeId(target) : null;
        if (id) ids.push(id);
      }
      cursor = nextCursorOf(body);
    } while (cursor);
  }
  return ids;
}
