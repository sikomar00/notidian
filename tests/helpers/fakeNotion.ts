import type { NotionRequest, NotionResponse } from '../../src/notion/http.ts';

export interface FakeBlock {
  id: string;
  type: string;
  children?: FakeBlock[];
  [key: string]: unknown;
}

export interface FakePage {
  id: string;
  title: string;
  parent: Record<string, unknown>;
  edited: string;
  blocks: FakeBlock[];
  relation?: string[];
  inTrash?: boolean;
  searchable?: boolean;
  /** 페이지 아이콘 객체(실제 API 모양 그대로) */
  icon?: Record<string, unknown> | null;
  /** 검색 결과에서 수정 시각·아이콘이 빠진 부분 객체로 나온다 */
  partialInSearch?: boolean;
  /** 다중 선택 속성 "태그"의 값(F-47) */
  tags?: string[];
  /** 검색 결과에 속성이 빠진다(태그를 잃지 않는지 보려고) */
  noPropertiesInSearch?: boolean;
}

const ok = (body: unknown): NotionResponse => ({ status: 200, body });
const error = (status: number, code: string): NotionResponse => ({ status, body: { code } });

/** 메모리 안의 가짜 Notion. 요청 모양을 실제 API(2026-03-11)와 같게 흉내 낸다. */
export class FakeNotion {
  pages = new Map<string, FakePage>();
  databases = new Set<string>();
  /** 데이터 소스 ID → 이름. 없으면 404 */
  dataSources = new Map<string, string>();
  /** 데이터 소스 ID → DB의 상위(`database_parent`). 없으면 응답에 넣지 않는다 */
  dataSourceParents = new Map<string, Record<string, unknown>>();
  forbidden = new Set<string>();
  /** 데이터 소스 ID → 제목 속성 이름(쓰기 시험). 없으면 'Name' */
  dataSourceTitle = new Map<string, string>();
  /** DB ID → 데이터 소스 ID(`GET /v1/databases/{id}`) */
  databaseSources = new Map<string, string>();
  /** 쓰기로 만든 페이지·블록의 시각 */
  clock = '2026-12-02T00:00:00.000Z';
  private created = 0;
  searchPageSize = 100;
  calls: string[] = [];
  private injected: { match: string; responses: NotionResponse[] }[] = [];

  add(page: FakePage): void {
    this.pages.set(page.id, page);
  }

  /** 경로가 `match`를 포함하는 다음 요청들에 정해 둔 응답을 먼저 돌려준다. */
  inject(match: string, ...responses: NotionResponse[]): void {
    this.injected.push({ match, responses });
  }

  count(prefix: string): number {
    return this.calls.filter((call) => call.startsWith(prefix)).length;
  }

  request = async (req: NotionRequest): Promise<NotionResponse> => {
    const label = `${req.method} ${req.path}`;
    this.calls.push(label);
    const injected = this.injected.find((entry) => label.includes(entry.match) && entry.responses.length > 0);
    const next = injected?.responses.shift();
    if (next) return next;
    if (req.method === 'POST' && req.path === '/v1/search') return this.search(req.body);
    const parts = new URL(req.path, 'https://fake.local').pathname.split('/').filter(Boolean);
    const [, kind = '', id = '', sub = ''] = parts;
    if (req.method === 'POST' && kind === 'pages' && parts.length === 2) return this.createPage(req.body);
    if (req.method === 'POST' && sub === 'move') return this.movePage(id, req.body);
    if (req.method === 'PATCH') return this.patchPage(id, req.body);
    if (kind === 'blocks' && parts.length === 3) return this.block(id);
    if (kind === 'databases') {
      const source = this.databaseSources.get(id);
      return source ? ok({ object: 'database', id, data_sources: [{ id: source }] }) : error(404, 'object_not_found');
    }
    if (kind === 'users') return ok({ object: 'user', type: 'bot' });
    if (kind === 'pages' && parts.length === 3) return this.getPage(id);
    if (kind === 'data_sources') {
      const name = this.dataSources.get(id);
      if (name === undefined) return error(404, 'object_not_found');
      const parent = this.dataSourceParents.get(id);
      const properties = { [this.dataSourceTitle.get(id) ?? 'Name']: { id: 'title', type: 'title', title: {} } };
      return ok({ object: 'data_source', id, title: [{ plain_text: name }], url: `https://app.notion.com/p/${id}`, properties, ...(parent ? { database_parent: parent } : {}) });
    }
    if (kind === 'pages' && sub === 'properties') return this.relationItems(id);
    if (kind === 'blocks' && sub === 'children') return this.children(id);
    return error(404, 'object_not_found');
  };

  private pageObject(page: FakePage): Record<string, unknown> {
    const relation = page.relation;
    return {
      object: 'page',
      id: page.id,
      last_edited_time: page.edited,
      in_trash: page.inTrash === true,
      icon: page.icon ?? null,
      parent: page.parent,
      url: `https://app.notion.com/p/${page.id.replaceAll('-', '')}`,
      properties: {
        title: { id: 'title', type: 'title', title: [{ plain_text: page.title }] },
        ...(page.tags ? { 태그: { id: 'tags', type: 'multi_select', multi_select: page.tags.map((name) => ({ name })) } } : {}),
        ...(relation
          ? { 관련: { id: 'rel', type: 'relation', relation: relation.slice(0, 25).map((id) => ({ id })), has_more: relation.length > 25 } }
          : {}),
      },
    };
  }

  private search(body: unknown): NotionResponse {
    const { start_cursor: cursor, page_size: size } = body as { start_cursor?: string; page_size?: number };
    const visible = [...this.pages.values()]
      .filter((page) => page.searchable !== false && page.inTrash !== true && !this.forbidden.has(page.id))
      .sort((a, b) => a.id.localeCompare(b.id));
    const start = cursor ? Number(cursor) : 0;
    const end = start + Math.min(size ?? 100, this.searchPageSize);
    return ok({
      results: visible.slice(start, end).map((page) => {
        const object = this.pageObject(page);
        if (page.noPropertiesInSearch) delete object.properties;
        if (page.partialInSearch) {
          delete object.icon;
          delete object.last_edited_time;
        }
        return object;
      }),
      has_more: end < visible.length,
      next_cursor: end < visible.length ? String(end) : null,
    });
  }

  private getPage(id: string): NotionResponse {
    if (this.databases.has(id)) return error(400, 'validation_error');
    const page = this.pages.get(id);
    if (!page || this.forbidden.has(id)) return error(404, 'object_not_found');
    return ok(this.pageObject(page));
  }

  private findBlocks(id: string): FakeBlock[] | undefined {
    const page = this.pages.get(id);
    if (page) return page.blocks;
    const walk = (blocks: FakeBlock[]): FakeBlock[] | undefined => {
      for (const block of blocks) {
        if (block.id === id) return block.children ?? [];
        const found = walk(block.children ?? []);
        if (found) return found;
      }
      return undefined;
    };
    for (const candidate of this.pages.values()) {
      const found = walk(candidate.blocks);
      if (found) return found;
    }
    return undefined;
  }

  private children(id: string): NotionResponse {
    if (this.forbidden.has(id)) return error(404, 'object_not_found');
    const blocks = this.findBlocks(id);
    if (!blocks) return error(404, 'object_not_found');
    const results = blocks.map(({ children, ...rest }) => ({ ...rest, has_children: (children?.length ?? 0) > 0 }));
    return ok({ results, has_more: false, next_cursor: null });
  }

  // ---- 쓰기(맵에서 편집, docs/21). 실제 API처럼 부모 본문 끝에 child_page 블록을 단다 ----

  private createPage(body: unknown): NotionResponse {
    const { parent, properties } = body as { parent: Record<string, string>; properties: Record<string, { title: { text: { content: string } }[] }> };
    const title = Object.values(properties)[0]?.title[0]?.text.content ?? '';
    this.created += 1;
    const id = uid(9000 + this.created);
    if (parent.data_source_id) {
      this.add({ id, title, parent: { type: 'data_source_id', data_source_id: parent.data_source_id, database_id: 'db' }, edited: this.clock, blocks: [] });
      return this.getPage(id);
    }
    const holder = this.pages.get(parent.page_id ?? '');
    if (!holder || holder.inTrash) return error(404, 'object_not_found');
    this.add({ id, title, parent: childOf(holder.id), edited: this.clock, blocks: [] });
    holder.blocks.push(this.childBlock(id, title));
    return this.getPage(id);
  }

  private childBlock(id: string, title: string): FakeBlock {
    return { id, type: 'child_page', child_page: { title }, created_time: this.clock };
  }

  private movePage(id: string, body: unknown): NotionResponse {
    const page = this.pages.get(id);
    const target = this.pages.get((body as { parent: { page_id: string } }).parent.page_id);
    if (!page || !target) return error(404, 'object_not_found');
    for (const candidate of this.pages.values()) candidate.blocks = this.without(candidate.blocks, id);
    page.parent = childOf(target.id);
    target.blocks.push(this.childBlock(id, page.title));
    page.edited = this.clock;
    return this.getPage(id);
  }

  private without(blocks: FakeBlock[], id: string): FakeBlock[] {
    return blocks.filter((block) => block.id !== id).map((block) => (block.children ? { ...block, children: this.without(block.children, id) } : block));
  }

  private patchPage(id: string, body: unknown): NotionResponse {
    const page = this.pages.get(id);
    if (!page) return error(404, 'object_not_found');
    const patch = body as { in_trash?: boolean; properties?: Record<string, { title: { text: { content: string } }[] }> };
    if (patch.in_trash !== undefined) page.inTrash = patch.in_trash;
    const title = patch.properties ? Object.values(patch.properties)[0]?.title[0]?.text.content : undefined;
    if (title !== undefined) page.title = title;
    page.edited = this.clock;
    return this.getPage(id);
  }

  /** `GET /v1/blocks/{id}`: 페이지면 그 페이지의 부모, 블록이면 감싼 블록 또는 페이지 */
  private block(id: string): NotionResponse {
    const page = this.pages.get(id);
    if (page) return ok({ object: 'block', id, type: 'child_page', parent: page.parent });
    for (const holder of this.pages.values()) {
      const parent = this.parentOf(holder.blocks, id, { type: 'page_id', page_id: holder.id });
      if (parent) return ok({ object: 'block', id, type: 'column', parent });
    }
    return error(404, 'object_not_found');
  }

  private parentOf(blocks: FakeBlock[], id: string, here: Record<string, unknown>): Record<string, unknown> | undefined {
    for (const block of blocks) {
      if (block.id === id) return here;
      const found = this.parentOf(block.children ?? [], id, { type: 'block_id', block_id: block.id });
      if (found) return found;
    }
    return undefined;
  }

  private relationItems(id: string): NotionResponse {
    const relation = this.pages.get(id)?.relation ?? [];
    const results = relation.map((target) => ({ object: 'property_item', type: 'relation', relation: { id: target } }));
    return ok({ results, has_more: false, next_cursor: null });
  }
}

export const uid = (n: number): string => `00000000-0000-0000-0000-${String(n).padStart(12, '0')}`;
export const hex = (id: string): string => id.replaceAll('-', '');
export const WORKSPACE = { type: 'workspace', workspace: true };
export const childOf = (id: string): Record<string, unknown> => ({ type: 'page_id', page_id: id });
export const DB_ITEM = { type: 'data_source_id', data_source_id: 'ds', database_id: 'db' };

export const mention = (id: string): Record<string, unknown> => ({
  type: 'mention',
  mention: { type: 'page', page: { id } },
  plain_text: '제목',
  href: `https://app.notion.com/p/${hex(id)}`,
});

export const link = (url: string): Record<string, unknown> => ({
  type: 'text',
  text: { content: '링크', link: { url } },
  plain_text: '링크',
  href: url,
});

export const paragraph = (id: string, ...richText: unknown[]): FakeBlock => ({
  id,
  type: 'paragraph',
  paragraph: { rich_text: richText },
});
