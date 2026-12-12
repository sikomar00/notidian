import { buildGraph } from './buildGraph.ts';
import { applyFilters, editedWithin, filterLinkKinds, hideIsolated } from './filter.ts';
import type { KindFilter } from './filter.ts';
import { applyRelationRoles } from './relationRoles.ts';
import type { RelationRole } from './relationRoles.ts';
import { buildRows } from './rows.ts';
import type { NodeRow } from './rows.ts';
import { withDatabaseNodes } from './databases.ts';
import type { DatabaseNodeOptions } from './databases.ts';
import { isGroupNode } from './structural.ts';
import { withTagNodes } from './tags.ts';
import type { TagChoice } from './tags.ts';
import type { GraphData, LinkKind, PageRecord, RawLink } from './types.ts';

export interface ViewOptions {
  keepCreated?:string;
  /** 하위 페이지 선을 그린다 */
  hierarchy: boolean;
  /** 범례로 숨긴 종류 */
  hidden: KindFilter;
  /** relation 속성 역할 바꾸기(F-55). 없는 속성은 이름으로 짐작한다 */
  relationRoles?: Readonly<Record<string, RelationRole>>;
  /** 범례로 끈 연결 종류(F-44). 없으면 모두 보인다 */
  hiddenLinks?: ReadonlySet<LinkKind>;
  /** 연결 없는 페이지를 숨긴다 */
  hideIsolated: boolean;
  /** 기간 필터(C2): 이 날 수 안에 고친 페이지만. 없으면 전체 */
  editedDays?: number;
  /** 기간 필터의 기준 시각(없으면 지금. 시험용) */
  now?: number;
  /** 연결이 없어도 남길 페이지(지금 페이지·선택한 페이지. 숨기면 찾을 수도, 따라갈 수도 없다) */
  keep: readonly (string | null)[];
  /** 태그 점(F-48): 켜짐과 태그로 볼 속성. 없으면 꺼짐 */
  tags?: { show: boolean; choice: TagChoice };
  /** DB 점(F-52): 켜짐과 DB 이름·상위 페이지. 없으면 꺼짐 */
  databases?: { show: boolean } & Omit<DatabaseNodeOptions, 'hierarchy'>;
}

export interface VisibleGraph {
  /** 범례·보기 옵션을 반영한 그래프(검색·목록·받은·보낸 연결의 기준) */
  graph: GraphData;
  /** 범례만 반영한 읽을 수 있는 페이지(언급 정리 대상. 외톨이 숨기기는 빼지 않는다) */
  kindVisible: Set<string>;
  /** 목록 보기 줄(연결 많은 순). 페이지만 */
  rows: NodeRow[];
  /** 태그·DB 점의 줄(검색·선택용, 목록·CSV에는 넣지 않는다) */
  groupRows: NodeRow[];
  /** relation 역할(방향 바꿈)과 선 종류 거르기를 반영한 연결(근거·경로 방향은 그려진 선과 같은 이것을 본다) */
  links: readonly RawLink[];
}

/** 저장된 페이지·연결에서 화면에 쓸 그래프를 만든다. 저장소를 다시 읽지 않고 범례·보기 옵션이 바뀔 때마다 부른다. */
export function visibleGraph(pages: readonly PageRecord[], links: readonly RawLink[], options: ViewOptions): VisibleGraph {
  // relation 속성 역할(하위 항목·종속성)을 먼저 정해야 그 종류를 끄는 거르기가 맞는다
  const shownLinks = filterLinkKinds(applyRelationRoles(links, options.relationRoles ?? {}), options.hiddenLinks ?? new Set());
  const filtered = applyFilters(buildGraph(pages, shownLinks, { hierarchy: options.hierarchy }), options.hidden,options.keepCreated);
  const kindVisible = new Set(filtered.nodes.flatMap((node) => (node.unreadable ? [] : [node.id])));
  // 기간 필터는 언급 정리 대상(kindVisible)에는 넣지 않는다: 오래된 페이지의 연결 안 된 언급도 정리할 거리다
  const dated = options.editedDays ? editedWithin(filtered, options.editedDays, options.now ?? Date.now(), options.keep) : filtered;
  const paged = options.hideIsolated ? hideIsolated(dated, options.keep) : dated;
  // 태그·DB 점은 거르기·외톨이 숨기기를 마친 페이지에 단다(보이는 페이지가 하나라도 달린 것만 남는다)
  const byId = new Map(pages.map((page) => [page.id, page]));
  const { databases, tags } = options;
  const withDatabases = databases?.show ? withDatabaseNodes(paged, byId, { ...databases, hierarchy: options.hierarchy }) : paged;
  const graph = tags?.show ? withTagNodes(withDatabases, byId, tags.choice) : withDatabases;
  const allRows = buildRows(graph);
  return { graph, kindVisible, rows: allRows.filter((row) => !isGroupNode(row)), groupRows: allRows.filter(isGroupNode), links: shownLinks };
}
