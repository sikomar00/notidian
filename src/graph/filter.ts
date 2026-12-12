import { kindsOf } from './mergeLinks.ts';
import { neighborMap } from './neighbors.ts';
import { isGroupNode, isStructural } from './structural.ts';
import type { GraphData, GraphNode, LinkEvidence, LinkKind, RawLink } from './types.ts';

/** `true`인 종류는 숨긴다. 범례를 눌러 점 종류를 보이거나 숨길 때 쓴다. */
export interface KindFilter {
  page: boolean;
  dbItem: boolean;
  unreadable: boolean;
}

export const SHOW_ALL: KindFilter = { page: false, dbItem: false, unreadable: false };

function isHidden(node: GraphNode, hidden: KindFilter): boolean {
  if (node.unreadable) return hidden.unreadable;
  if (node.kind === 'tag') return false;
  return node.kind === 'dbItem' || node.kind === 'database' ? hidden.dbItem : hidden.page;
}

/**
 * 범례에서 끈 연결 종류를 뺀다(F-44). 한 연결의 종류가 모두 꺼지면 그 연결을 지운다.
 * 그래프를 만들기 전 연결에 적용해 연결 수·읽을 수 없는 점·목록·경로가 남은 연결을 따르게 한다
 */
// 근거는 종류별로 나눠 저장하지 않아서, 남은 종류가 가질 수 없는 항목만 뺀다.
// 문장(앞뒤 글자)은 @언급·링크에서, 속성 이름은 relation(하위 항목·종속성 포함)·속성 속 @언급·URL 속성(링크)에서만 나온다
const TEXT_KINDS: readonly LinkKind[] = ['mention', 'link'];
const PROPERTY_KINDS: readonly LinkKind[] = ['relation', 'subItem', 'dependency', 'mention', 'link'];

function narrowEvidence(evidence: LinkEvidence | undefined, kinds: LinkKind[]): LinkEvidence {
  const narrowed: LinkEvidence = { ...evidence, kinds };
  if (!kinds.some((kind) => TEXT_KINDS.includes(kind))) {
    delete narrowed.before;
    delete narrowed.match;
    delete narrowed.after;
    delete narrowed.quoteProperty;
  }
  if (!kinds.some((kind) => PROPERTY_KINDS.includes(kind))) delete narrowed.property;
  return narrowed;
}

export function filterLinkKinds(links: readonly RawLink[], hidden: ReadonlySet<LinkKind>): readonly RawLink[] {
  if (hidden.size === 0) return links;
  return links.flatMap((link) => {
    const kinds = kindsOf(link);
    if (!kinds.some((kind) => hidden.has(kind))) return [link];
    const left = kinds.filter((kind) => !hidden.has(kind));
    if (left.length === 0) return [];
    return [{ ...link, evidence: narrowEvidence(link.evidence, left) }];
  });
}

/** 숨긴 종류의 점과 그 점에 닿는 선을 뺀다. 점의 연결 수는 남은 연결 기준으로 다시 센다. */
export function applyFilters(data: GraphData, hidden: KindFilter, keepCreated?:string): GraphData {
  if (!hidden.page && !hidden.dbItem && !hidden.unreadable) return data;
  return keepOnly(data, new Set(data.nodes.filter((node) => node.id===keepCreated || !isHidden(node, hidden)).map((node) => node.id)));
}

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * 기간 필터(C2): `days`일 안에 고친 페이지만 남긴다. 고친 때를 모르는 점(읽을 수 없는 페이지)은 뺀다.
 * `keep`의 점(지금·고른 페이지)은 오래됐어도 남긴다(숨기면 찾을 수도, 따라갈 수도 없다). 연결 수는 남은 연결로 다시 센다
 */
export function editedWithin(data: GraphData, days: number, now: number, keep: readonly (string | null)[] = []): GraphData {
  const since = now - days * DAY_MS;
  const fresh = (node: GraphNode): boolean => {
    const edited = node.lastEdited ? Date.parse(node.lastEdited) : Number.NaN;
    return Number.isFinite(edited) && edited >= since;
  };
  return keepOnly(data, new Set(data.nodes.filter((node) => fresh(node) || keep.includes(node.id)).map((node) => node.id)));
}

/** 연결이 하나도 없는 점(외톨이)을 뺀다. 하위 페이지 선은 연결로 치지 않는다. `keep`의 점은 외톨이여도 남긴다. */
export function hideIsolated(data: GraphData, keep: readonly (string | null)[] = []): GraphData {
  return keepOnly(data, new Set(data.nodes.filter((node) => node.degree > 0 || keep.includes(node.id)).map((node) => node.id)));
}

/**
 * 선택한 페이지에서 `depth`단계 안에 있는 점만 남긴다(방향은 따지지 않고, 그려진 선이면 하위 페이지 선도 따라간다). 그 페이지가 없으면 그대로 둔다.
 * 태그·DB 소속 선은 따라가지 않는다(태그 하나로 모든 페이지가 2단계 안에 들어오지 않게, F-48). 남은 페이지의 태그·DB 점은 함께 남기고,
 * 태그·DB 점이 중심이면 거기 달린 페이지가 1단계다.
 */
export function localSubgraph(data: GraphData, centerId: string, depth: number): GraphData {
  const center = data.nodes.find((node) => node.id === centerId);
  if (!center) return data;
  const around = neighborMap(data.links.filter((link) => !link.member));
  const members = data.links.filter((link) => link.member);
  const kept = new Set([centerId]);
  let ring = new Set([centerId]);
  for (let step = 0; step < depth && ring.size > 0; step += 1) {
    const next = new Set<string>();
    const reach = (other: string): void => void (kept.has(other) || next.add(other));
    if (step === 0 && isGroupNode(center)) for (const link of members) if (link.source === centerId) reach(link.target);
    for (const id of ring) for (const other of around.get(id) ?? []) reach(other);
    for (const id of next) kept.add(id);
    ring = next;
  }
  for (const link of members) if (kept.has(link.target)) kept.add(link.source);
  return keepOnly(data, kept);
}

// 남길 점과 그 사이의 선만 두고, 점의 연결 수는 남은 연결(하위 페이지 선·태그 소속 선 제외) 기준으로 다시 센다. 태그 점의 페이지 수도 다시 센다
function keepOnly(data: GraphData, kept: Set<string>): GraphData {
  const links = data.links.filter((link) => kept.has(link.source) && kept.has(link.target));
  const degree = new Map<string, number>();
  for (const link of links) {
    if (isStructural(link)) continue;
    degree.set(link.source, (degree.get(link.source) ?? 0) + 1);
    degree.set(link.target, (degree.get(link.target) ?? 0) + 1);
  }
  const members = new Map<string, number>();
  for (const link of links) if (link.member) members.set(link.source, (members.get(link.source) ?? 0) + 1);
  const nodes = data.nodes
    .filter((node) => kept.has(node.id))
    .map((node) => ({ ...node, degree: degree.get(node.id) ?? 0, ...(node.members !== undefined ? { members: members.get(node.id) ?? 0 } : {}) }));
  return { nodes, links };
}
