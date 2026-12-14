import { NOTION_COLORS } from '../graph/types.ts';
import type { PageKind, PageTag } from '../graph/types.ts';
import type { NotionObject } from './endpoints.ts';
import { asRecord } from './json.ts';
import { normalizeId } from './urlToPageId.ts';

export interface PageSummary {
  id: string;
  title: string;
  /** 이모지 아이콘만(F-45) */
  icon?: string;
  kind: PageKind;
  url: string;
  lastEdited: string;
  blockParentId?: string;
  parentPageId?: string;
  /** DB 항목이 속한 데이터 소스(DB) 번호 */
  databaseId?: string;
  inTrash: boolean;
  /** 다중 선택·선택 속성 값(F-47). 속성이 없으면 비어 있다 */
  tags: PageTag[];
}

function titleOf(properties: unknown): string {
  for (const raw of Object.values(asRecord(properties))) {
    const property = asRecord(raw);
    if (property.type === 'title' && Array.isArray(property.title)) {
      return property.title.map((item) => String(asRecord(item).plain_text ?? '')).join('');
    }
  }
  return '';
}

// 다중 선택·선택 속성의 값(F-47)과 Notion에서 정한 색(태그별 색). 이름이 빈 값은 뺀다.
// 모르는 색 이름은 기본색(default)으로 둔다: 칠하지는 않지만 색 정보를 받은 것으로 쳐서 "다시 만들기" 안내가 남지 않게
function tagsOf(properties: unknown): PageTag[] {
  const tags: PageTag[] = [];
  for (const [property, raw] of Object.entries(asRecord(properties))) {
    const record = asRecord(raw);
    const options = record.type === 'multi_select' && Array.isArray(record.multi_select) ? record.multi_select : record.type === 'select' && record.select ? [record.select] : [];
    for (const option of options) {
      const { name, color } = asRecord(option);
      if (typeof name !== 'string' || name.trim() === '') continue;
      const known = typeof color !== 'string' ? undefined : (NOTION_COLORS.find((item) => item === color) ?? 'default');
      tags.push({ property, type: record.type as PageTag['type'], value: name, ...(known ? { color: known } : {}) });
    }
  }
  return tags;
}

// 이모지 아이콘만 쓴다. 사진·업로드·사용자 지정 아이콘은 바깥 주소에서 받아야 해서 쓰지 않는다(ADR 0002)
function emojiOf(icon: unknown): string | undefined {
  const record = asRecord(icon);
  return record.type === 'emoji' && typeof record.emoji === 'string' && record.emoji !== '' ? record.emoji : undefined;
}

/**
 * Notion 페이지 객체에서 색인에 쓸 값만 뽑는다. ID가 없으면 null.
 * 검색 결과의 부분 객체는 `lastEdited`가 빈 문자열이라 호출하는 쪽이 다시 읽어야 한다.
 */
export function summarizePage(page: NotionObject): PageSummary | null {
  const id = typeof page.id === 'string' ? normalizeId(page.id) : null;
  if (!id) return null;
  const parent = asRecord(page.parent);
  const parentPageId = parent.type === 'page_id' && typeof parent.page_id === 'string' ? normalizeId(parent.page_id) : null;
  const databaseId = parent.type === 'data_source_id' && typeof parent.data_source_id === 'string' ? normalizeId(parent.data_source_id) ?? parent.data_source_id : null;
  const icon = emojiOf(page.icon);
  return {
    id,
    title: titleOf(page.properties),
    ...(icon ? { icon } : {}),
    kind: parent.type === 'data_source_id' ? 'dbItem' : 'page',
    url: typeof page.url === 'string' ? page.url : '',
    lastEdited: typeof page.last_edited_time === 'string' ? page.last_edited_time : '',
    ...(parent.type === 'block_id' && typeof parent.block_id === 'string' ? {blockParentId:parent.block_id} : {}),
    ...(parentPageId ? { parentPageId } : {}),
    ...(databaseId ? { databaseId } : {}),
    inTrash: page.in_trash === true,
    tags: tagsOf(page.properties),
  };
}
