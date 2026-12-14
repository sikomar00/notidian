export type PageKind = 'page' | 'dbItem';
/** 그래프 점 종류: 페이지·DB 항목과, 페이지를 묶어 보여 주는 태그 점(F-48)·DB 점(F-52) */
export type NodeKind = PageKind | 'tag' | 'database';
export type PageStatus = 'pending' | 'ok' | 'unreadable';
// not-a-page: 데이터베이스처럼 페이지가 아닌 대상. 그래프에 그리지 않는다
export type UnreadableReason = 'forbidden' | 'not-found' | 'not-a-page' | 'error';

export interface PageRecord {
  localId?: string;
  inTrash?: boolean;
  writtenAt?: string;
  editFailed?: boolean;
  id: string;
  title: string;
  /** 이모지 아이콘(F-45). 사진·업로드 아이콘은 바깥 주소에서 받아야 해서 두지 않는다 */
  icon?: string;
  kind: PageKind;
  url: string;
  lastEdited: string;
  blockParentId?: string;
  parentPageId?: string;
  /** DB 항목이 속한 DB 번호(DB별 색에 쓴다) */
  databaseId?: string;
  status: PageStatus;
  unreadableReason?: UnreadableReason;
  readAt?: string;
  /** 읽지 않고 존재만 확인한 시각(검색에 안 나오는 페이지를 다시 확인할 때) */
  checkedAt?: string;
  failCount: number;
  /** 본문 글자를 이 규칙 버전(`TEXT_VERSION`)으로 모았는지. 다르거나 없으면 다음 다시 만들기에서 다시 읽는다(F-17) */
  textVersion?: number;
  /** 검색이나 존재 확인 때 받은 페이지 속성에서 미리 뽑은 연결. 같은 색인(`crawl` = 시작 시각) 안에서 읽을 때 페이지를 다시 받지 않으려고 둔다. `at`은 속성을 받은 시각 */
  prefetched?: PropertyLinks & { crawl: string; at: string };
  /** 본문의 동기화 블록(F-43): 이 페이지에 있는 원본 블록 ID와, 사본이 가리키는 원본 블록 ID */
  synced?: SyncedBlocks;
  /** 다중 선택·선택 속성 값(F-47). 어느 속성을 태그로 볼지는 그래프 화면에서 고른다 */
  tags?: PageTag[];
}

/** Notion 선택지 색(기본색 제외). 태그별 색에 쓴다 */
export const NOTION_COLORS = ['gray', 'brown', 'orange', 'yellow', 'green', 'blue', 'purple', 'pink', 'red'] as const;
export type NotionColor = (typeof NOTION_COLORS)[number];

export interface PageTag {
  property: string;
  type: 'multi_select' | 'select';
  value: string;
  /** Notion에서 그 선택지에 정한 색('default'는 기본색이라 칠하지 않는다). 색을 저장하기 전에 만든 지도의 태그면 없다 */
  color?: NotionColor | 'default';
}

export interface SyncedBlocks {
  originals: string[];
  refs: string[];
}

/** 페이지 속성에서 나온 연결(relation·제목 속 언급)과, 25개를 넘어 따로 읽어야 하는 relation 속성 ID, 연결 근거(대상 → 근거) */
export interface PropertyLinks {
  targets: string[];
  overflow: string[];
  /** 연결 근거 기능 전에 받아 둔 기록에는 없다 */
  evidence?: [string, LinkEvidence][];
}

/** 저장된 페이지 본문 글자(연결 안 된 언급용). 블록마다 한 줄. */
export interface StoredText {
  id: string;
  text: string;
}

/**
 * 연결 종류: @언급, 본문·속성 속 노션 링크, "페이지로 연결" 블록, relation 속성, 동기화 블록(사본 → 원본, F-43),
 * DB 하위 항목(상위 → 하위)·종속성(막는 일 → 막힌 일). 뒤의 둘은 저장하지 않고 그래프 화면에서 relation 속성 역할로 바꿔 만든다(F-55)
 */
export type LinkKind = 'mention' | 'link' | 'linkToPage' | 'relation' | 'synced' | 'subItem' | 'dependency';

/** 연결이 왜 생겼는지(F-28·F-29): 종류(여럿일 수 있음), 속성에서 나왔으면 속성 이름, 글자 속이면 처음 나온 곳의 앞뒤 글자 */
export interface LinkEvidence {
  kinds: LinkKind[];
  /** relation이나 속성 속 연결이면 그 속성 이름(처음 나온 것) */
  property?: string;
  before?: string;
  match?: string;
  after?: string;
  /** 앞뒤 글자가 속성에서 나왔으면 그 속성 이름. 없으면 본문에서 나왔다(속성 이름과 다른 곳의 문장이 섞여 보이지 않게) */
  quoteProperty?: string;
}

export interface RawLink {
  from: string;
  to: string;
  evidence?: LinkEvidence;
}

export interface MergedLink {
  source: string;
  target: string;
  bidirectional: boolean;
  /** 두 방향의 연결 종류를 모두 모은 것(F-40). 하위 페이지 선은 비어 있다 */
  kinds: LinkKind[];
  /** 양쪽 연결일 때만: 방향별 종류(source → target, target → source). 종속성 화살촉처럼 한 종류의 방향이 필요할 때 쓴다(F-55) */
  directions?: { forward: LinkKind[]; back: LinkKind[] };
}

export interface GraphLink extends MergedLink {
  hierarchy: boolean;
  /** 태그 점 → 그 태그를 단 페이지, DB 점 → 항목(소속 선, F-48·F-52). 하위 페이지 선처럼 연결이 아니다 */
  member?: true;
}

export interface GraphNode {
  id: string;
  title: string;
  icon?: string;
  /** 마지막 수정 시각(최근 수정 표시, F-46). 모르면 없다 */
  lastEdited?: string;
  kind: NodeKind;
  unreadable: boolean;
  degree: number;
  /** 태그·DB 점에 달린 페이지 수(점 크기). 연결 수(degree)와 따로 센다 */
  members?: number;
  /** DB 항목이 속한 DB 번호 */
  group?: string;
}

export interface GraphData {
  nodes: GraphNode[];
  links: GraphLink[];
}
