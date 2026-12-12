import { isRecord } from './json.ts';

/** 노션 글자 한 덩이의 최대 길이 */
export const TITLE_MAX = 2000;

const ID = '[0-9a-f]{8}-?[0-9a-f]{4}-?[0-9a-f]{4}-?[0-9a-f]{4}-?[0-9a-f]{12}';
const PAGE_PATH = new RegExp(`^/v1/pages/${ID}$`, 'i');
const MOVE_PATH = new RegExp(`^/v1/pages/${ID}/move$`, 'i');
const ID_ONLY = new RegExp(`^${ID}$`, 'i');

/**
 * 제목을 노션에 보낼 모양으로 다듬는다: 줄바꿈은 공백, 앞뒤 공백 제거, 2000자에서 자름(R-24).
 * 노션이 글자를 어떻게 세는지 확인하지 못해 더 짧게 세는 쪽(UTF-16, 이모지는 2칸)으로 자르되 이모지를 반으로 쪼개지 않는다.
 */
export function cleanTitle(raw: string): string {
  const flat = raw.replace(/\s*[\r\n]+\s*/g, ' ').trim();
  if (flat.length <= TITLE_MAX) return flat;
  let cut = '';
  for (const char of flat) {
    if (cut.length + char.length > TITLE_MAX) break;
    cut += char;
  }
  return cut.trimEnd();
}

const keysAre = (value: Record<string, unknown>, allowed: readonly string[]): boolean =>
  Object.keys(value).every((key) => allowed.includes(key));

const isId = (value: unknown): boolean => typeof value === 'string' && ID_ONLY.test(value);

const isPageParent = (value: unknown): boolean =>
  isRecord(value) && keysAre(value, ['type', 'page_id']) && (value.type ?? 'page_id') === 'page_id' && isId(value.page_id);

// 새 페이지의 부모는 페이지 또는 DB의 data source 하나. 그 밖(워크스페이스·블록 등)은 받지 않는다
function isParent(value: unknown): boolean {
  if (!isRecord(value)) return false;
  if ('page_id' in value) return isPageParent(value);
  if ('data_source_id' in value) {
    return keysAre(value, ['type', 'data_source_id']) && (value.type ?? 'data_source_id') === 'data_source_id' && isId(value.data_source_id);
  }
  return false;
}

// 제목 속성 값: 글자 한 덩이, 줄바꿈 없고 2000자 이하. 링크·서식·언급은 받지 않는다
function isTitleValue(value: unknown): boolean {
  if (!isRecord(value) || !keysAre(value, ['title']) || !Array.isArray(value.title) || value.title.length !== 1) return false;
  const [item] = value.title as unknown[];
  if (!isRecord(item) || !keysAre(item, ['type', 'text']) || (item.type ?? 'text') !== 'text') return false;
  const text = item.text;
  if (!isRecord(text) || !keysAre(text, ['content']) || typeof text.content !== 'string') return false;
  return text.content !== '' && cleanTitle(text.content) === text.content;
}

// 속성 묶음에 제목 하나만 들어 있는지
function isTitleOnly(value: unknown): boolean {
  if (!isRecord(value)) return false;
  const entries = Object.values(value);
  return entries.length === 1 && isTitleValue(entries[0]);
}

function isCreate(body: Record<string, unknown>): boolean {
  return keysAre(body, ['parent', 'properties']) && isParent(body.parent) && isTitleOnly(body.properties);
}

function isPatch(body: Record<string, unknown>): boolean {
  const keys = Object.keys(body);
  if (keys.length !== 1) return false;
  if (keys[0] === 'in_trash') return typeof body.in_trash === 'boolean';
  return keys[0] === 'properties' && isTitleOnly(body.properties);
}

/**
 * 쓰기 모드에서 허락하는 다섯 가지 요청인지 본다(ADR 0005, F-65).
 * 주소뿐 아니라 본문까지 보고, 페이지 만들기는 부모·제목만, 고치기는 제목 또는 휴지통 표시만 통과시킨다.
 */
export function isAllowedWrite(req: { method: string; path: string; body?: unknown }): boolean {
  if (!isRecord(req.body)) return false;
  if (req.method === 'POST' && req.path === '/v1/pages') return isCreate(req.body);
  // 옮기기는 페이지 아래로만(맵의 가지 = 하위 페이지). DB로 옮기기는 범위 밖이다
  if (req.method === 'POST' && MOVE_PATH.test(req.path)) return keysAre(req.body, ['parent']) && isPageParent(req.body.parent);
  if (req.method === 'PATCH' && PAGE_PATH.test(req.path)) return isPatch(req.body);
  return false;
}
