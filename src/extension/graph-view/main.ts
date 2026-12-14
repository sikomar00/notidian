import { createMapController } from './mapController.tsx';
import '../ui.css';
import './graph.css';
import { localSubgraph, SHOW_ALL } from '../../graph/filter.ts';
import type { KindFilter } from '../../graph/filter.ts';
import { demoData } from '../../graph/demoData.ts';
import { linkedPages } from '../../graph/rows.ts';
import { withSyncedLinks } from '../../graph/syncedLinks.ts';
import { databaseIdOf } from '../../graph/databases.ts';
import { isGroupNode } from '../../graph/structural.ts';
import { membersOf, tagPropertiesOf } from '../../graph/tags.ts';
import { unreadableHelp } from '../options/view.ts';
import { visibleGraph } from '../../graph/visibleGraph.ts';
import type { NodeRow } from '../../graph/rows.ts';
import type { GraphData, GraphNode, LinkEvidence, PageRecord, RawLink } from '../../graph/types.ts';
import { pageUrl, urlToPageId } from '../../notion/urlToPageId.ts';
import { UNNAMED_DATABASE } from '../background/databaseNames.ts';
import { openIdbStore } from '../background/idbStore.ts';
import { byId } from '../dom.ts';
import { isViewMode } from '../messages.ts';
import type { ViewMode } from '../messages.ts';
import { setupLinkLegend } from './linkLegend.ts';
import { setupLegendCard } from './legendCard.ts';
import { setupKeyNav } from './keyNav.ts';
import { setupPeriodFilter } from './periodFilter.ts';
import { setupHud } from './hud.ts';
import { setupSelectionDrawer } from './selectionDrawer.ts';
import { setupOverlays } from './overlays.tsx';
import { renderEmptyState } from './emptyState.ts';
import { setupSavedViews } from './savedViewsPanel.ts';
import { renderLinks, renderMembers } from './linksPanel.ts';
import { setupGroupNodeControls } from './groupNodeControls.ts';
import { createMentionsController } from './mentionsController.ts';
import { createPathPanel } from './pathPanel.ts';
import { createLinkTooltip } from './linkTooltip.ts';
import { createColorsController } from './colorsController.ts';
import { setupResurface } from './resurfacePanel.ts';
import { timeAgo } from '../progressText.ts';
import { followTabs } from './follow.ts';
import { createListView } from './listview.ts';
import { openDemoTab } from '../containers.ts';
import { openPage } from './navigate.ts';
import { setupToolbar } from './toolbar.ts';
import { loadSaved, watchStorage } from './startup.ts';
import type { Shown } from './toolbar.ts';
import { applyPaletteVars, currentPalette } from './palette.ts';
import { createGraphView } from './render.ts';
import type { GraphView } from './render.ts';
import { setupExport } from './exporter.ts';
import { createReloader } from './reloader.ts';
import { setupSearch } from './search.ts';
import { createStatusLine } from './statusLine.ts';

const params = new URLSearchParams(location.search);
const requested = params.get('mode');
// 예시로 둘러보기(P2-7): 저장된 연결 지도 대신 브라우저 안에서 만든 가짜 데이터를 보여 주고, 저장소 변경으로 덮어쓰지 않는다
const demo = params.get('demo') === '1';
const mode: ViewMode = isViewMode(requested) ? requested : 'full';
const palette = currentPalette();
applyPaletteVars(palette);
// shortcut: 화면을 연 채 시스템 테마가 바뀌면 다시 연다(선택·확대가 풀린다). 그래프 색을 그 자리에서 바꾸려면 render에 팔레트 교체를 넣는다
matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => location.reload());

const store = openIdbStore();
const map = createMapController({
  demo, store, pages:()=>rawPages, places:()=>groupNodes.places(), name:id=>colors.databaseNames()[id] ?? UNNAMED_DATABASE,
  select:id=>select(id,false,false), selectCreated:id=>{selectedId=id;}, open:openById,
});
const container = byId('graph');
const hierarchyBox = byId<HTMLInputElement>('hierarchy');
const isolatedBox = byId<HTMLInputElement>('isolated');
const recentBox = byId<HTMLInputElement>('recent');
const localBox = byId<HTMLInputElement>('local');
const localDepth = byId<HTMLSelectElement>('local-depth');
const notice = byId('notice');

let view: GraphView | undefined;
let rawPages: PageRecord[] = [];
let rawLinks: RawLink[] = [];
// 저장된 연결 그대로(동기화 블록 연결 없음). 연결 안 된 언급은 "글자로 이은 연결"만 연결로 본다
let storeLinks: RawLink[] = [];
let hidden: KindFilter = SHOW_ALL;
// fullGraph = 필터만 적용한 전체(검색·목록·받은·보낸 연결의 기준), lastGraph = 실제로 그리는 것(주변만 보기면 일부)
let fullGraph: GraphData = { nodes: [], links: [] };
// 범례만 적용한 읽을 수 있는 페이지(언급 정리 대상). 외톨이 숨기기는 빼지 않는다
let kindVisible: ReadonlySet<string> = new Set();
let lastGraph: GraphData = fullGraph;
let rows: NodeRow[] = [];
let rowsById = new Map<string, NodeRow>();
let pagesById = new Map<string, PageRecord>();
let focusId: string | null = null;
let focusApplied = false;
// 아이콘으로 연 지금 페이지를 한 번만 자동으로 골라 받은·보낸 연결을 보여 준다(그 뒤 사용자가 고른 것은 덮어쓰지 않는다)
let pickCurrent = false;
let selectedId: string | null = null;
// 사용자가 직접 확대·이동하기 전까지는 점이 늘거나 배치가 멈출 때마다 전체가 보이게 맞춘다
let autoFit = true;
let shown: Shown = 'graph';

function openById(id: string): void {
  if (demo) {
    notice.textContent = '예시 페이지라 Notion에서 열 수 없어요. "내 연결 지도로 돌아가기"를 누르면 내 페이지를 볼 수 있어요.';
    return;
  }
  const url = databaseIdOf(id) ? databaseUrl(id) : pageUrl(id, pagesById.get(id)?.url);
  if (!url) return;
  void openPage(mode, url).catch((error: unknown) => {
    notice.textContent = `페이지를 열지 못했어요: ${error instanceof Error ? error.message : String(error)}`;
  });
}

// 키보드 사용자가 검색으로 고른 페이지를 열 수 있게 선택 막대를 보여 주고 "Notion에서 열기"로 초점을 옮긴다(WCAG 2.1.1).
// byKeys: 방향키·저장한 보기에서 고를 때는 초점을 두고 배율도 그대로. toDrawer: 서랍으로 초점을 옮길지. 그래프에 있는 페이지를 골랐으면 true
function select(id: string | null, byKeys = false, toDrawer = !byKeys): boolean {
  // 사용자가 직접 고르거나 풀면, 나중에 색인된 지금 페이지가 그 선택을 덮어쓰지 않게 한다
  // 방향키·저장한 보기는 그래프에 있는 페이지만 고른다(없으면 지금 선택을 그대로 둔다)
  if (byKeys && id !== null && !rowsById.has(id)) return false;
  pickCurrent = false;
  selectedId = id;
  renderSelection();
  const picked = id !== null && rowsById.has(id);
  if (localBox.checked) {
    // 주변만 볼 때는 고른 페이지가 새 중심이라 그릴 점이 바뀐다. 작은 그래프라 옮기지 않고 전체를 맞춘다(풀면 전체 그래프를 맞춘다)
    autoFit = true;
    refreshView();
  } else if (picked) {
    autoFit = false;
    view?.focusNode(id, byKeys ? 'pan' : true);
  } else if (view) applyFocus(view);
  if (picked && toDrawer) drawer.enter();
  return picked;
}

// 점 누르기(Enter도 같다): 태그·DB·읽을 수 없는 점은 패널로 이유·목록을 보여 주고, 페이지는 Notion에서 연다
const activate = (node: GraphNode): unknown => (isGroupNode(node) || node.unreadable ? select(node.id) : openById(node.id));
setupKeyNav(container, { graph: () => lastGraph, view: () => view, selected: () => selectedId, current: () => focusId, select: (id) => select(id, true), activate });
setupSavedViews({ demo, notice, selected: () => selectedId, select: (id) => select(id, true), period: { value: () => period.value(), set: (value) => period.set(value) } });
const localCenter = (): string | null => (localBox.checked && selectedId !== null && rowsById.has(selectedId) ? selectedId : null);

// 연결 안 된 언급(S2-7)·언급 정리(S2-8): 예시 모드는 가짜 본문, 아니면 저장된 본문 글자
// 연결 근거(F-28): `from\u0000to` → 근거. 그래프를 다시 만들 때(선 종류 거르기 반영) 새로 만든다
let evidenceByKey = new Map<string, LinkEvidence | undefined>();
const evidenceOf = (from: string, to: string): LinkEvidence | undefined => evidenceByKey.get(`${from}\u0000${to}`);
function setData(pages: PageRecord[], links: RawLink[]): void {
  rawPages = pages;
  pagesById = new Map(pages.map((page) => [page.id, page]));
  storeLinks = links;
  // 동기화 블록 연결(F-43)은 저장된 원본·사본 블록에서 만들어 다른 연결과 똑같이 그린다(근거·경로)
  rawLinks = [...withSyncedLinks(pages, links)];
  groupNodes.setData(pages, rawLinks);
}
// 태그 점(F-48)·태그로 쓸 속성(F-49)·DB 점(F-52). 색 그룹의 태그 조건도 같은 속성 선택을 쓴다
const refreshLegend = setupLegendCard();
const period = setupPeriodFilter(() => rebuild());
const groupNodes = setupGroupNodeControls({ demo, notice, onChange: () => rebuild() });
// DB 점의 Notion 주소(F-53). 페이지 주소처럼 Notion 주소면 받고(호스트가 달라도), 아니면 열지 않는다
const databaseUrl = (id: string): string | undefined => {
  const url = groupNodes.places()[databaseIdOf(id) ?? '']?.url;
  const target = url ? urlToPageId(url) : null;
  return target ? pageUrl(target, url) : undefined;
};
// 점 색: DB별 색과 색 그룹(F-35)
const colors = createColorsController({
  demo,
  palette,
  notice,
  graph: () => fullGraph,
  pages: () => pagesById,
  view: () => view,
  redrawSelection: () => renderSelection(),
  tagChoice: () => groupNodes.choice(),
  onDatabaseNames: () => groupNodes.databaseNamesChanged(),
});
// 선 위 근거 말풍선(F-33)
const linkTooltip = createLinkTooltip(byId('graph-area'), { titleOf: (id) => rowsById.get(id)?.title ?? id, evidenceOf });
// 경로 찾기(F-31): 고른 페이지에서 다른 페이지까지
let currentPath: string[] | null = null;
const paths = createPathPanel({
  graph: () => fullGraph,
  titleOf: (id) => rowsById.get(id)?.title ?? id,
  hasLink: (from, to) => evidenceByKey.has(`${from}\u0000${to}`),
  evidenceOf,
  drawn: (id) => lastGraph.nodes.some((node) => node.id === id),
  onPath: (ids) => {
    // 그래프가 아직 없으면(목록 보기로 열었을 때) 기억해 두었다가 그래프를 만들 때 넘긴다
    currentPath = ids;
    view?.setPath(ids);
  },
});

const mentions = createMentionsController({
  demo,
  loadTexts: demo ? async () => demoData().texts : () => store.listTexts(),
  onOpen: openById,
  notice,
  data: () => ({ pagesById, links: storeLinks, visible: kindVisible }),
  redrawSelection: () => renderSelection(),
});

function renderSelection(): void {
  const row = selectedId === null ? undefined : rowsById.get(selectedId);
  byId('selection').hidden = row === undefined;
  map.selection(row);
  byId('sel-title').textContent = row?.title ?? '';
  // 색만으로 구분하지 않도록 색 그룹을 글자로 적고(F-37), 오래 안 고친 페이지인지 보이게 마지막 수정도 적는다(F-38)
  const group = row ? colors.groupOf(row.id) : undefined;
  const edited = Date.parse(row ? (pagesById.get(row.id)?.lastEdited ?? '') : '');
  // 태그 점은 값만으로는 어느 속성인지 모를 수 있어 속성 이름을 적는다(이름표에는 속성이 둘 이상일 때만 붙는다)
  const properties = row?.kind === 'tag' ? tagPropertiesOf(membersOf(fullGraph, row.id).flatMap((m) => pagesById.get(m.id) ?? []), row.id, groupNodes.choice()) : [];
  byId('sel-meta').textContent = [properties.length > 0 && `속성: ${properties.join(', ')}`, group && `그룹: ${group}`, Number.isFinite(edited) && `마지막 수정: ${timeAgo(edited, Date.now())}`].filter(Boolean).join(' · ');
  byId('sel-unreadable').hidden = row?.unreadable !== true;
  byId('sel-unreadable').textContent = row?.unreadable ? unreadableHelp(pagesById.get(row.id)?.unreadableReason) : '';
  // 태그·DB 점(F-50·F-52)은 받은·보낸 연결·경로·언급 대신 거기 달린 페이지를 보여 준다
  const page = row && !isGroupNode(row) ? row : undefined;
  const heading = row?.kind === 'tag' ? '이 태그를 단 페이지' : '이 DB의 항목';
  renderMembers(row && !page ? { heading, members: membersOf(fullGraph, row.id), canOpen: databaseUrl(row.id) !== undefined } : undefined, select);
  renderLinks(page ? linkedPages(fullGraph, page.id) : undefined, select, (other, direction) =>
    page ? (direction === 'in' ? evidenceOf(other, page.id) : evidenceOf(page.id, other)) : undefined,
  );
  paths.setSource(page && !page.unreadable ? page.id : null);
  mentions.drawer(page && !page.unreadable ? { id: page.id, title: pagesById.get(page.id)?.title ?? page.title } : undefined);
}

const searchInput = byId<HTMLInputElement>('search');
const search = setupSearch({ input: searchInput, list: byId<HTMLUListElement>('search-list'), live: byId('live') }, (id) => {
  // 후보를 고르면 검색창 값이 코드로 바뀌어 input 이벤트가 나지 않으므로 목록 검색어도 직접 맞춘다
  list.setQuery(searchInput.value);
  select(id);
});
const list = createListView(byId<HTMLTableSectionElement>('list-body'), byId('list-note'), openById);

function applyData(target: GraphView): void {
  // 다시 그리면 마우스를 올려 둔 선이 바뀌거나 사라질 수 있어 말풍선을 닫는다(다음 움직임에 다시 판정)
  linkTooltip.hide();
  target.setData(lastGraph);
  applyFocus(target);
}

// 화면 이동: 주변만 볼 때는 전체 맞춤, 아니면 지금 페이지로 처음 한 번 옮겨 가고 그 뒤로는 자동 맞춤을 따른다.
// 강조: 선택한 페이지, 없으면 지금 페이지(강조만 바꿀 때는 화면을 움직이지 않는다)
function applyFocus(target: GraphView): void {
  const drawn = (id: string | null): id is string => id !== null && lastGraph.nodes.some((node) => node.id === id);
  if (localCenter() !== null) {
    // 주변만 보기를 끄거나 풀 때 지금 페이지로 날아가지 않게, 옮겨 간 것으로 친다
    focusApplied = true;
    target.fit();
  } else if (drawn(focusId) && !focusApplied) {
    target.focusNode(focusId);
    focusApplied = true;
    autoFit = false;
  } else if (autoFit) target.fit();
  target.focusNode(drawn(selectedId) ? selectedId : drawn(focusId) ? focusId : null, false);
}

const drawnGraph = (): GraphData => {
  const center = localCenter();
  return center === null ? fullGraph : localSubgraph(fullGraph, center, Number(localDepth.value));
};

// 주변만 켰는데 고른 페이지가 없으면 전체가 그려지므로 그 이유를 알린다
function renderLocalControls(): void {
  const scope = byId<HTMLButtonElement>('panel-scope');
  scope.hidden = mode !== 'side' || !selectedId || !rowsById.has(selectedId) || shown !== 'graph';
  scope.textContent = localBox.checked ? '전체 지도 보기' : '페이지 주변 보기';
  localDepth.disabled = !localBox.checked;
  byId('local-hint').hidden = !localBox.checked || localCenter() !== null;
}

// 저장소·필터는 그대로 두고 그릴 점(주변만 보기면 일부)만 다시 정한다. 바뀌지 않았으면 강조·화면만 고친다
function refreshView(): void {
  const next = drawnGraph();
  const changed = next !== lastGraph;
  lastGraph = next;
  // 주변만 보기가 바뀌면 그래프에 그려지는 길도 달라진다
  paths.refresh();
  renderEmpty();
  renderLocalControls();
  const target = ensureView();
  if (!target) return;
  if (changed) applyData(target);
  else applyFocus(target);
}

// 사이드 패널은 처음 크기가 0일 수 있어서(시험 S-6) 크기가 생긴 뒤에 그래프를 만든다
function ensureView(): GraphView | undefined {
  if (view) return view;
  if (container.clientWidth === 0 || container.clientHeight === 0) return undefined;
  view = createGraphView(container, palette, {
    // 태그·DB 점은 고르기만 한다(F-50·F-52). DB는 패널의 "Notion에서 열기"로 연다
    // 태그·DB 점과 읽을 수 없는 페이지는 바로 열지 않고 골라서 패널을 보인다(읽을 수 없는 이유·할 일 안내, A4)
    onNodeClick: activate,
    onSettled: () => {
      if (autoFit) view?.fit();
    },
    onLinkHover: (link, point) => (link ? linkTooltip.show(link, point) : linkTooltip.hide()),
    insets: () => hud.insets(),
    onFrame: () => overlays.frame(),
  });
  colors.applyTo(view);
  view.setPath(currentPath);
  view.setShowRecent(recentBox.checked);
  return view;
}

// 범례로 모든 종류를 숨겨 점이 없을 때는 설정 안내 대신 숨김을 푸는 방법을 알려 준다
function renderEmpty(): void {
  byId('missing-page-hint').hidden = mode !== 'side' || demo || !focusId || !rawPages.length || pagesById.has(focusId);
  renderEmptyState({ drawn: lastGraph.nodes.length, pages: rawPages.length, kindsHidden: hidden.page || hidden.dbItem || hidden.unreadable, periodOn: period.days() !== undefined, demo });
}

// 저장소를 다시 읽지 않고, 하위 페이지 스위치·범례 필터만 바꿔 다시 그린다
function rebuild(): void {
  let shownLinks: readonly RawLink[];
  let groupRows: NodeRow[];
  ({ graph: fullGraph, kindVisible, rows, groupRows, links: shownLinks } = visibleGraph(rawPages, rawLinks, {
    hierarchy: hierarchyBox.checked,
    hidden, keepCreated: selectedId && (selectedId.startsWith('local-') || pagesById.get(selectedId)?.localId) ? selectedId : undefined,
    relationRoles: groupNodes.roles(),
    hiddenLinks: hiddenLinksOf(),
    hideIsolated: isolatedBox.checked,
    editedDays: period.days(),
    keep: [focusId, selectedId],
    tags: groupNodes.tags(),
    databases: { show: groupNodes.showDatabases(), places: groupNodes.places(), nameOf: (id) => colors.databaseNames()[id] ?? UNNAMED_DATABASE },
  }));
  evidenceByKey = new Map(shownLinks.map((link) => [`${link.from}\u0000${link.to}`, link.evidence]));
  colors.rebuilt();
  rowsById = new Map([...rows, ...groupRows].map((row) => [row.id, row]));
  if (shown === 'list') list.setRows(rows);
  mentions.rebuilt();
  const readable = fullGraph.nodes.filter((node) => !node.unreadable);
  search.setItems(readable);
  paths.setItems(readable.filter((node) => !isGroupNode(node)));
  if (pickCurrent && focusId !== null && rowsById.has(focusId)) {
    pickCurrent = false;
    selectedId = focusId;
  }
  if (selectedId !== null && !rowsById.has(selectedId)) selectedId = null;
  lastGraph = drawnGraph();
  // 범례·보기 옵션·새 데이터로 그래프가 바뀌면 찾아 둔 경로도 다시 구한다
  paths.refresh();
  renderEmpty();
  renderLocalControls();
  renderSelection();
  refreshLegend();
  hud.refresh(rawPages);
  const target = ensureView();
  if (target) applyData(target);
}

// [그래프|목록|언급 정리] 전환
function showView(next: Shown): void {
  if (next === shown) return;
  shown = next;
  markView(next);
  map.show(next === 'map',selectedId);
  byId('graph-area').hidden = next !== 'graph';
  renderLocalControls();
  if (next !== 'graph') linkTooltip.hide();
  byId('list-view').hidden = next !== 'list';
  byId('cleanup-view').hidden = next !== 'cleanup';
  if (next === 'list') list.setRows(rows);
  mentions.setCleanupShown(next === 'cleanup');
}
const markView = setupToolbar({
  mode,
  notice,
  container,
  view: () => view,
  setAutoFit: (on) => (autoFit = on),
  toggleKind: (kind) => {
    hidden = { ...hidden, [kind]: !hidden[kind] };
    return !hidden[kind];
  },
  rebuild,
  showView,
});
const hiddenLinksOf = setupLinkLegend(rebuild);
const hud = setupHud({ demo, notice, hiddenKinds: () => hidden, hiddenLinks: hiddenLinksOf, period });

const status = createStatusLine();
const reloader = createReloader({
  read: map.read,
  onData: (pages, links) => {
    if(selectedId) selectedId = pages.find(p=>p.localId === selectedId)?.id ?? selectedId;
    setData(pages, links);
    map.draw();
    // 제목이 바뀌었을 수 있어 본문 글자도 다시 준비한다
    mentions.dataReloaded();
    rebuild();
  },
  onError: (error) => {
    notice.textContent = `저장된 연결 지도를 읽지 못했어요: ${error instanceof Error ? error.message : String(error)}`;
  },
});

searchInput.addEventListener('input', () => list.setQuery(searchInput.value));

byId('sel-open').addEventListener('click', () => {
  if (selectedId !== null) openById(selectedId);
});
const drawer = setupSelectionDrawer(() => select(null));
hierarchyBox.addEventListener('change', rebuild);
isolatedBox.addEventListener('change', rebuild);
recentBox.addEventListener('change', () => view?.setShowRecent(recentBox.checked));

if (mode === 'side' && !demo) {
  localBox.checked = true;
  localDepth.value = '1';
}
byId('panel-scope').addEventListener('click', () => localBox.click());
for (const control of [localBox, localDepth]) {
  control.addEventListener('change', () => {
    autoFit = true;
    refreshView();
  });
}

new ResizeObserver(() => {
  const created = view === undefined;
  const target = ensureView();
  if (!target) return;
  target.resize(container.clientWidth, container.clientHeight);
  if (created) applyData(target);
  else if (autoFit) target.fit();
}).observe(container);

if (!demo) watchStorage({ status, reloader, mentions }, (id) => { if (mode !== 'side') setCurrentPage(id); });

// 지금 페이지가 바뀌면(아이콘 클릭·옆 패널 따라가기) 그래프를 다시 짜지 않고 강조와 선택만 바꾼다
function setCurrentPage(id: string | null): void {
  focusId = id;
  focusApplied = false;
  // 강조할 페이지가 없어지면 다시 전체가 보이게 맞춘다
  if (id === null) autoFit = true;
  view?.focusNode(null);
  // 색인에 아직 없는 페이지면 이전 페이지의 연결이 지금 페이지 것처럼 남지 않게 선택을 풀고, 색인되면 고른다
  pickCurrent = id !== null && !rowsById.has(id);
  if (id !== null) selectedId = rowsById.has(id) ? id : null;
  renderSelection();
  // 주변만 볼 때는 중심이 바뀌어 그릴 점이 달라진다
  if (localBox.checked) autoFit = true;
  refreshView();
}

function startFollowing() {
  followTabs((pageId) => {
    if (pageId === focusId && selectedId === pageId) return;
    if (pageId === null) selectedId = null;
    setCurrentPage(pageId);

  });
}

// ⌘K 명령 창·점 옆 도구줄과 문서 단축키(가운데 창의 Esc 닫기 포함)
const overlays = setupOverlays({ mode, pages: () => search.items(), pick: (id) => select(id), selected: () => selectedId, view: () => view, insets: () => hud.insets() });

async function init(): Promise<void> {
  if (demo) {
    showDemo();
    return;
  }
  await map.watch(renderSelection,()=>void reloader.reload());
  const savedFocus = await loadSaved({ status, mentions, colors });
  focusId = mode === 'side' ? null : savedFocus;
  await groupNodes.init();
  pickCurrent = focusId !== null;
  await reloader.reload();
  if (mode === 'side') startFollowing();
}

function showDemo(): void {
  const sample = demoData();
  setData(sample.pages, sample.links);
  colors.setDatabaseNames(sample.databaseNames, undefined);
  groupNodes.setPlaces(sample.databaseParents);
  byId('demo-banner').hidden = false;
  // 예시를 보는 동안 내 연결 지도의 상태·버튼은 헷갈리므로 숨긴다(다시 볼 페이지는 예시에서도 쓴다)
  for (const id of ['status', 'reindex']) byId(id).hidden = true;
  rebuild();
}

byId('demo-exit').addEventListener('click', () => {
  params.delete('demo');
  location.search = params.toString();
});
setupResurface(() => rows, () => pagesById, (id) => {
  select(id, false, false);
  byId('resurface').focus();
  byId('live').textContent = `꺼낸 페이지: ${rowsById.get(id)?.title ?? ''}`;
});
setupExport(
  {
    graph: () => fullGraph,
    rows: () => rows,
    pages: () => pagesById,
    databaseNames: () => colors.databaseNames(),
    // 예시 페이지는 실제 노션 주소가 없다
    urlOf: (id) => (demo ? '' : pageUrl(id, pagesById.get(id)?.url)),
    // 목록·언급 정리를 보는 동안은 그래프가 가려져 그림을 저장하지 않는다
    graphHidden: () => shown !== 'graph',
    background: palette.background,
    demo: () => demo,
  },
  notice,
);
byId('empty-demo').addEventListener('click', () => void openDemoTab());

void init();
