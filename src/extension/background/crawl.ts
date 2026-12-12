import { blockParent } from '../../notion/writes.ts';
import { asRecord } from '../../notion/json.ts';
import type { PageRecord, PropertyLinks, SyncedBlocks, UnreadableReason } from '../../graph/types.ts';
import {
  fetchPage,
  isUnauthorized,
  NotionApiError,
  overflowRelationIds,
  readBlockTree,
  readRelationOverflow,
  reasonForStatus,
  searchPagesOnce,
} from '../../notion/endpoints.ts';
import type { NotionObject, Requester } from '../../notion/endpoints.ts';
import { extractFromProperties, syncedBlocksOf } from '../../notion/extractLinks.ts';
import { pageText, TEXT_VERSION } from '../../notion/extractText.ts';
import { evidenceFromBlocks, evidenceFromProperties, mergeEvidence } from '../../notion/linkEvidence.ts';
import type { EvidenceMap } from '../../notion/linkEvidence.ts';
import { summarizePage } from '../../notion/pageMapping.ts';
import type { PageSummary } from '../../notion/pageMapping.ts';
import { RateLimitedError } from '../../notion/retry.ts';
import type { CrawlState, IndexStore } from './types.ts';

export interface CrawlDeps {
  request: Requester;
  store: IndexStore;
  now: () => number;
  isStopped: () => boolean;
  onProgress: (read: number, discovered: number) => Promise<void> | void;
}

export type CrawlOutcome =
  | { kind: 'done' }
  | { kind: 'budget' }
  | { kind: 'stopped' }
  | { kind: 'error'; reason: 'token' | 'rate-limit' | 'unexpected'; message: string };

type Signal = 'next' | 'budget' | 'stopped';

// 수정 시각이 분 단위로 내림되어, 읽은 시각이 수정 시각에서 이 안이면 다음 색인에서 한 번 더 읽는다(시험 S-4)
const RECENT_EDIT_MS = 2 * 60_000;
const MAX_FAILURES = 3;

const iso = (ms: number): string => new Date(ms).toISOString();

function interrupted(deps: CrawlDeps, deadline: number): Signal | undefined {
  if (deps.isStopped()) return 'stopped';
  return deps.now() >= deadline ? 'budget' : undefined;
}

async function report(deps: CrawlDeps): Promise<void> {
  const { read, discovered } = await deps.store.counts();
  await deps.onProgress(read, discovered);
}

/** 새 색인을 시작한다(처음이든 "다시 색인"이든). 기존 색인 내용은 지우지 않고 바뀐 것만 다시 읽는다. */
export async function beginCrawl(store: IndexStore, now: () => number): Promise<void> {
  await store.putCrawl({ phase: 'search', seenIds: [], startedAt: iso(now()) });
}

function needsRead(existing: PageRecord | undefined, summary: PageSummary): boolean {
  if (!existing || existing.status !== 'ok') return true;
  // 본문 글자를 아직 이 규칙으로 모으지 않았으면 바뀌지 않았어도 읽는다(F-17)
  if (existing.textVersion !== TEXT_VERSION) return true;
  if (summary.lastEdited === '' || existing.lastEdited !== summary.lastEdited) return true;
  return existing.readAt !== undefined && Date.parse(existing.readAt) - Date.parse(existing.lastEdited) < RECENT_EDIT_MS;
}

// 이 페이지를 마지막으로 읽거나 존재를 확인한 시각
const lastSeenAt = (page: PageRecord): string => [page.readAt ?? '', page.checkedAt ?? ''].sort().at(-1) ?? '';

const propertyLinksOf = (page: NotionObject): PropertyLinks => ({
  targets: extractFromProperties(page.properties),
  overflow: overflowRelationIds(page),
  evidence: [...evidenceFromProperties(page.properties)],
});

// 읽기를 마치면 읽지 못한 이유와 미리 뽑아 둔 연결, 지난번 동기화 블록을 지운다(동기화 블록은 읽을 때 새로 넣는다)
function settled(record: PageRecord): PageRecord {
  const { unreadableReason: _reason, prefetched: _links, synced: _synced, ...rest } = record;
  return rest;
}

// 페이지를 새로 받았으면 아이콘·태그는 받은 것으로 바꾼다(지웠으면 없앤다)
function withoutIcon(record: PageRecord): PageRecord {
  const { icon: _icon, tags: _tags, ...rest } = record;
  return rest;
}

const tagsPart = (tags: PageRecord['tags']): Pick<PageRecord, 'tags'> => (tags && tags.length > 0 ? { tags } : {});

const blockCaches = new WeakMap<Requester, Map<string, string>>();
async function indexedSummary(request: Requester, item: NotionObject) {
  const summary = summarizePage(item);
  const parent = asRecord(item.parent);
  if (!summary || parent.type !== 'block_id' || typeof parent.block_id !== 'string') return summary;
  const cache = blockCaches.get(request) ?? new Map<string,string>();
  blockCaches.set(request, cache);
  const seen = new Set<string>();
  let id = parent.block_id;
  while (!seen.has(id)) {
    if (cache.has(id)) { summary.parentPageId = cache.get(id); break; }
    seen.add(id);
    const next = await blockParent(request,id);
    if (!next || next.kind === 'other') break;
    if (next.kind === 'page') { summary.parentPageId = next.id; break; }
    id = next.id;
  }
  if (summary.parentPageId) for (const block of seen) cache.set(block,summary.parentPageId);
  return summary;
}

async function inTrashedTree(store:IndexStore, id:string):Promise<boolean> {
  const seen = new Set<string>();
  let page = await store.getPage(id);
  while (page && !seen.has(page.id)) {
    if (page.inTrash) return true;
    seen.add(page.id);
    page = page.parentPageId ? await store.getPage(page.parentPageId) : undefined;
  }
  return false;
}

async function absorbSearchResult(deps: CrawlDeps, item: NotionObject, run: { seen: Set<string>; crawl: string }): Promise<void> {
  const summary = await indexedSummary(deps.request,item);
  if (!summary) return;
  if (summary.inTrash) {
    if (!await inTrashedTree(deps.store,summary.id)) await deps.store.deletePage(summary.id);
    return;
  }
  run.seen.add(summary.id);
  const existing = await deps.store.getPage(summary.id);
  const pending = needsRead(existing, summary);
  // 부분 객체처럼 icon 항목 자체가 없으면 저장된 아이콘을 남긴다. `icon: null`(아이콘을 지움)일 때만 지운다
  const icon = 'icon' in item ? summary.icon : existing?.icon;
  // 태그(F-47)도 같다: 속성 항목 자체가 없으면 저장된 태그를 남긴다
  const tags = 'properties' in item ? summary.tags : existing?.tags;
  await deps.store.putPage({
    blockParentId: summary.blockParentId,
    id: summary.id,
    title: summary.title,
    ...(icon ? { icon } : {}),
    ...tagsPart(tags),
    kind: summary.kind,
    url: summary.url,
    lastEdited: summary.lastEdited || existing?.lastEdited || '',
    ...(summary.parentPageId ? { parentPageId: summary.parentPageId } : {}),
    ...(summary.databaseId ? { databaseId: summary.databaseId } : {}),
    status: pending ? 'pending' : 'ok',
    failCount: pending ? (existing?.failCount ?? 0) : 0,
    ...(existing?.readAt ? { readAt: existing.readAt } : {}),
    // 다시 읽지 않는 페이지는 이미 모은 본문 글자 표시를 남긴다(없애면 다음 색인에서 전체를 다시 읽는다)
    ...(!pending && existing?.textVersion !== undefined ? { textVersion: existing.textVersion } : {}),
    // 동기화 블록은 연결처럼 다시 읽을 때까지 남긴다
    ...(existing?.synced ? { synced: existing.synced } : {}),
    // 검색 결과에 속성이 이미 들어 있어서, 읽을 때 페이지를 다시 받지 않도록 연결만 남겨 둔다(P1-5)
    ...(pending ? { prefetched: { ...propertyLinksOf(item), crawl: run.crawl, at: iso(deps.now()) } } : {}),
  });
}

async function searchPhase(deps: CrawlDeps, state: CrawlState, deadline: number): Promise<Signal> {
  const seen = new Set(state.seenIds);
  let cursor = state.searchCursor;
  do {
    const stop = interrupted(deps, deadline);
    if (stop) return stop;
    const page = await searchPagesOnce(deps.request, cursor);
    for (const item of page.results) await absorbSearchResult(deps, item, { seen, crawl: state.startedAt });
    cursor = page.nextCursor;
    await deps.store.putCrawl({ ...state, seenIds: [...seen], ...(cursor ? { searchCursor: cursor } : {}) });
    await report(deps);
  } while (cursor);
  await deps.store.putCrawl({ phase: 'cleanup', seenIds: [...seen], startedAt: state.startedAt });
  return 'next';
}

interface Collected {
  targets: string[];
  text: string;
  evidence: EvidenceMap;
  synced: SyncedBlocks | undefined;
}

/** 페이지의 연결 대상·본문 글자·연결 근거·동기화 블록. 모두 연결을 찾으려고 받은 블록에서 뽑아 요청이 늘지 않는다(NF-11·NF-15). */
async function collectTargets(request: Requester, id: string, props: PropertyLinks): Promise<Collected> {
  const targets = new Set(props.targets);
  const overflow: EvidenceMap = new Map();
  try {
    // shortcut: 25개를 넘어 따로 읽은 relation 대상은 속성 이름 없이 "relation"만 남긴다. 이름이 필요하면 속성 ID → 이름을 함께 넘긴다
    for (const target of await readRelationOverflow(request, id, props.overflow)) {
      targets.add(target);
      overflow.set(target, { kinds: ['relation'] });
    }
  } catch (error) {
    // relation 일부를 못 읽어도 나머지 연결은 저장한다(권한 없는 대상 등)
    if (!(error instanceof NotionApiError) || isUnauthorized(error) || !reasonForStatus(error.status)) throw error;
  }
  const { blocks } = await readBlockTree(request, id);
  // 본문의 연결 대상은 근거를 뽑으며 함께 모은다(본문을 한 번만 훑는다)
  const fromBlocks = evidenceFromBlocks(blocks);
  for (const target of fromBlocks.keys()) targets.add(target);
  targets.delete(id);
  const evidence = mergeEvidence(new Map(props.evidence ?? []), overflow, fromBlocks);
  return { targets: [...targets], text: pageText(blocks), evidence, synced: syncedBlocksOf(blocks) };
}

async function markUnreadable(deps: CrawlDeps, record: PageRecord, reason: UnreadableReason): Promise<void> {
  await deps.store.replaceLinks(record.id, []);
  await deps.store.putText(record.id, '');
  await deps.store.putPage({ ...settled(record), status: 'unreadable', unreadableReason: reason, readAt: iso(deps.now()), failCount: 0 });
}

async function recordFailure(deps: CrawlDeps, record: PageRecord): Promise<void> {
  const failCount = record.failCount + 1;
  const status = failCount > MAX_FAILURES ? 'unreadable' : 'pending';
  // 읽을 수 없게 된 페이지의 옛 글자가 다른 페이지의 연결 안 된 언급으로 남지 않게 지운다
  if (status === 'unreadable') await deps.store.putText(record.id, '');
  await deps.store.putPage({
    ...(status === 'unreadable' ? settled(record) : record),
    status,
    failCount,
    ...(status === 'unreadable' ? { unreadableReason: 'error' as const } : {}),
  });
}

async function discover(deps: CrawlDeps, targets: string[]): Promise<string[]> {
  const found: string[] = [];
  for (const id of targets) {
    if (await deps.store.getPage(id)) continue;
    await deps.store.putPage({ id, title: '', kind: 'page', url: '', lastEdited: '', status: 'pending', failCount: 0 });
    found.push(id);
  }
  return found;
}

/** 페이지 본문을 읽다 난 오류를 처리한다. 토큰 오류와 코드 오류는 올리고, 나머지는 그 페이지만의 문제로 둔다. */
async function handleReadError(deps: CrawlDeps, record: PageRecord, error: unknown): Promise<null | never[]> {
  if (!(error instanceof NotionApiError) || isUnauthorized(error)) throw error;
  const reason = error.status === 403 || error.status === 404 ? reasonForStatus(error.status) : undefined;
  if (reason) {
    await markUnreadable(deps, record, reason);
    return [];
  }
  // 5xx·409 등 일시 오류는 이 페이지만 실패로 세고 계속한다(F-8). 다음 색인에서 다시 읽는다
  await recordFailure(deps, record);
  return null;
}

type Loaded = { props: PropertyLinks; summary?: PageSummary; capturedAt?: string } | { done: string[] | null };

/**
 * 이번 색인에서 받아 둔 속성이 있으면 그대로 쓰고, 없으면(언급으로 찾은 페이지 등) 페이지를 받는다.
 * shortcut: 받아 둔 뒤 읽기 전에 휴지통으로 간 페이지는 이번엔 보통 점으로 남고, 다음 색인의 정리 단계에서 지워진다.
 */
async function loadPage(deps: CrawlDeps, record: PageRecord, crawl: string): Promise<Loaded> {
  // 연결 근거 기능 전에 받아 둔 속성(근거 없음)은 쓰지 않고 다시 받는다. 쓰면 그 페이지의 속성 근거가 고칠 때까지 빈다
  if (record.prefetched?.crawl === crawl && record.prefetched.evidence !== undefined) return { props: record.prefetched, capturedAt: record.prefetched.at };
  const fetched = await fetchPage(deps.request, record.id);
  if (fetched.kind === 'unreadable') {
    await markUnreadable(deps, record, fetched.reason);
    return { done: [] };
  }
  if (fetched.kind === 'failed') {
    await recordFailure(deps, record);
    return { done: null };
  }
  const summary = await indexedSummary(deps.request,fetched.page);
  if (!summary || summary.inTrash) {
    if (!await inTrashedTree(deps.store,record.id)) await deps.store.deletePage(record.id);
    return { done: [] };
  }
  return { props: propertyLinksOf(fetched.page), summary };
}

/** 페이지 하나를 읽어 연결을 저장한다. 새로 발견한 페이지 ID를 돌려준다. `null`이면 일시 실패. */
async function readOne(deps: CrawlDeps, id: string, crawl: string): Promise<string[] | null> {
  const record = await deps.store.getPage(id);
  if (!record) return [];
  const loaded = await loadPage(deps, record, crawl);
  if ('done' in loaded) return loaded.done;
  let collected: Collected;
  try {
    collected = await collectTargets(deps.request, id, loaded.props);
  } catch (error) {
    return handleReadError(deps, record, error);
  }
  const { targets, text, evidence, synced } = collected;
  const found = await discover(deps, targets);
  await deps.store.replaceLinks(id, targets, evidence);
  // 글자를 먼저 저장한다. 그 사이에 끊기면 textVersion이 없어 다음에 다시 읽는다
  await deps.store.putText(id, text);
  const { summary } = loaded;
  await deps.store.putPage({
    ...(summary ? withoutIcon(settled(record)) : settled(record)),
    ...(summary ? { blockParentId:summary.blockParentId,parentPageId:summary.parentPageId, title: summary.title, kind: summary.kind, url: summary.url, lastEdited: summary.lastEdited } : {}),
    ...(summary?.icon ? { icon: summary.icon } : {}),
    ...tagsPart(summary?.tags),
    ...(summary?.parentPageId ? { parentPageId: summary.parentPageId } : {}),
    ...(summary?.databaseId ? { databaseId: summary.databaseId } : {}),
    ...(synced ? { synced } : {}),
    status: 'ok',
    failCount: 0,
    textVersion: TEXT_VERSION,
    // 속성은 받아 둔 시각의 것이라, "수정 직후에 읽었으면 다음에 한 번 더 읽기"(시험 S-4)가 그 시각을 기준으로 판단하게 한다
    readAt: loaded.capturedAt ?? iso(deps.now()),
  });
  return found;
}

// 이번 검색에 안 나온 저장 페이지가 아직 있는지 확인해, 바뀐 것은 읽을 페이지로 표시하고 사라진 것은 정리한다.
// 읽는 것은 다음 단계가 한꺼번에 한다. 확인한 페이지는 `checkedAt`을 남겨 이어서 돌 때 다시 확인하지 않는다.
async function cleanupPhase(deps: CrawlDeps, state: CrawlState, deadline: number): Promise<Signal> {
  const seen = new Set(state.seenIds);
  const stale = (await deps.store.listPages()).filter(
    (page) => page.status === 'ok' && !seen.has(page.id) && lastSeenAt(page) < state.startedAt,
  );
  for (const page of stale) {
    const stop = interrupted(deps, deadline);
    if (stop) return stop;
    await recheck(deps, page, state.startedAt);
  }
  await deps.store.putCrawl({ ...state, phase: 'read' });
  return 'next';
}

async function recheck(deps: CrawlDeps, page: PageRecord, crawl: string): Promise<void> {
  const checkedAt = iso(deps.now());
  const fetched = await fetchPage(deps.request, page.id);
  if (fetched.kind === 'unreadable') {
    // 지워졌거나 접근을 잃은 페이지는 회색 점으로 남긴다. 그 페이지를 가리키던 연결은 그대로 둔다(F-5)
    if (page.inTrash && fetched.reason === 'not-found') await deps.store.deletePage(page.id);
    else await markUnreadable(deps, page, fetched.reason);
    return;
  }
  const summary = fetched.kind === 'ok' ? await indexedSummary(deps.request,fetched.page) : undefined;
  if (fetched.kind === 'ok' && (!summary || summary.inTrash)) {
    if (!await inTrashedTree(deps.store,page.id)) await deps.store.deletePage(page.id);
    return;
  }
  if (fetched.kind === 'ok' && summary && needsRead(page, summary)) {
    // 읽을 때 페이지를 다시 받지 않으므로 위치·주소·종류도 여기서 새로 고친다
    await deps.store.putPage({
      ...withoutIcon(page),
      inTrash:false, blockParentId:summary.blockParentId, parentPageId:summary.parentPageId,
      title: summary.title,
      ...(summary.icon ? { icon: summary.icon } : {}),
      ...tagsPart(summary.tags),
      kind: summary.kind,
      url: summary.url,
      lastEdited: summary.lastEdited,
      ...(summary.parentPageId ? { parentPageId: summary.parentPageId } : {}),
      ...(summary.databaseId ? { databaseId: summary.databaseId } : {}),
      status: 'pending',
      checkedAt,
      prefetched: { ...propertyLinksOf(fetched.page), crawl, at: checkedAt },
    });
    return;
  }
  // 바뀌지 않았어도 방금 받은 페이지의 아이콘·태그로 고친다(업데이트 전에 색인한, 검색에 안 나오는 페이지도 태그가 채워지게, F-47)
  const fresh = summary ? { ...withoutIcon(page), ...(summary.icon ? { icon: summary.icon } : {}), ...tagsPart(summary.tags) } : page;
  await deps.store.putPage({ ...fresh, checkedAt });
}

async function readPhase(deps: CrawlDeps, state: CrawlState, deadline: number): Promise<Signal> {
  const queue = await deps.store.pendingIds();
  while (queue.length > 0) {
    const stop = interrupted(deps, deadline);
    if (stop) return stop;
    const id = queue.shift();
    if (id === undefined) break;
    const found = await readOne(deps, id, state.startedAt);
    if (found) queue.push(...found);
    await report(deps);
  }
  await deps.store.putCrawl({ ...state, phase: 'done' });
  return 'next';
}

const PHASES = { search: searchPhase, cleanup: cleanupPhase, read: readPhase } as const;

function toErrorOutcome(error: unknown): CrawlOutcome {
  if (isUnauthorized(error)) return { kind: 'error', reason: 'token', message: '토큰이 맞지 않아요. 만료됐거나 잘못 복사됐을 수 있어요' };
  if (error instanceof RateLimitedError) return { kind: 'error', reason: 'rate-limit', message: error.message };
  return { kind: 'error', reason: 'unexpected', message: error instanceof Error ? error.message : '알 수 없는 오류' };
}

/** 저장된 진행 위치에서 마감 시각(`deadline`)까지 색인을 이어서 돌린다. 순서는 검색 → 정리 → 읽기다. */
export async function runCrawl(deps: CrawlDeps, deadline: number): Promise<CrawlOutcome> {
  try {
    for (;;) {
      const state = await deps.store.getCrawl();
      if (!state || state.phase === 'done') return { kind: 'done' };
      const signal = await PHASES[state.phase](deps, state, deadline);
      if (signal === 'budget') return { kind: 'budget' };
      if (signal === 'stopped') return { kind: 'stopped' };
    }
  } catch (error) {
    return toErrorOutcome(error);
  }
}
