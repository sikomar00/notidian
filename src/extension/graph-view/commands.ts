import type { PaletteCommand } from '../../graph/commandPalette.ts';

/** 명령 창의 명령 하나: 실행은 화면의 같은 단추·스위치를 누른 것처럼 해서 같은 처리기(기억·다시 그리기)를 거친다 */
export interface Command extends PaletteCommand {
  run(): void;
}

const element = <T extends HTMLElement>(id: string): T | null => document.getElementById(id) as T | null;
// 보이는 글자만(선 모양 견본 SVG 안의 "@@@" 같은 글자는 뺀다)
function text(node: Element | null): string {
  if (!node) return '';
  const copy = node.cloneNode(true) as Element;
  for (const svg of copy.querySelectorAll('svg')) svg.remove();
  return (copy.textContent ?? '').replace(/\s+/g, ' ').trim();
}
const usable = (node: HTMLElement | null): node is HTMLElement => node !== null && !node.hidden && !(node as HTMLButtonElement).disabled;

function press(id: string, label: string, group: string, keywords?: string): Command[] {
  const button = element(id);
  return usable(button) ? [{ id, label, group, ...(keywords ? { keywords } : {}), run: () => button.click() }] : [];
}

// 눌러서 보이고 숨기는 단추(점 종류 칩·선 종류)
function shownToggle(id: string, name: string, group: string): Command[] {
  const button = element(id);
  if (!usable(button)) return [];
  const shown = button.getAttribute('aria-pressed') !== 'false';
  return press(id, `${name} ${shown ? '숨기기' : '보이기'}`, group, '필터');
}

// 필터 패널의 스위치: 이름은 스위치 옆 글자
function switchToggle(id: string, group: string, keywords?: string): Command[] {
  const box = element<HTMLInputElement>(id);
  if (!usable(box)) return [];
  return press(id, `${text(box.closest('label'))} ${box.checked ? '끄기' : '켜기'}`, group, keywords);
}

/** 지금 화면 상태로 명령 목록을 만든다(열 때마다 새로). 숨겨졌거나 꺼진 단추의 명령은 넣지 않는다 */
export function buildCommands(): Command[] {
  const kinds = [
    ['legend-page', '페이지 점'],
    ['legend-db', 'DB 항목 점'],
    ['legend-unreadable', '읽을 수 없는 페이지 점'],
  ].flatMap(([id, name]) => shownToggle(id!, name!, '필터'));
  const links = [...document.querySelectorAll<HTMLElement>('.link-kinds .kind')].flatMap((button) => shownToggle(button.id, `선: ${text(button)}`, '필터'));
  const periods = [...document.querySelectorAll<HTMLElement>('#edited-days [role="radio"]')]
    .filter((button) => button.getAttribute('aria-checked') !== 'true')
    .map((button): Command => ({ id: `period-${button.dataset.value || 'all'}`, label: `기간: ${text(button)}`, group: '필터', keywords: '고친 때 최근', run: () => button.click() }));
  const savedViews = [...document.querySelectorAll<HTMLButtonElement>('#saved-view-list li > button:first-child')].map(
    (button, index): Command => ({ id: `saved-view-${index}`, label: `보기 불러오기: ${text(button)}`, group: '보기', keywords: '저장한 보기', run: () => button.click() }),
  );
  const views = [
    ['view-graph', '그래프 보기'],
    ['view-map', '맵 보기'],
    ['view-list', '목록 보기'],
    ['view-cleanup', '언급 정리 보기'],
  ].flatMap(([id, label]) => (element(id!)?.getAttribute('aria-checked') === 'true' ? [] : press(id!, label!, '보기')));
  const modes = [
    ['mode-side', '옆 패널로 보기'],
    ['mode-center', '가운데 창으로 보기'],
    ['mode-full', '새 탭 전체 화면으로 보기'],
  ].flatMap(([id, label]) => (element(id!)?.getAttribute('aria-pressed') === 'true' ? [] : press(id!, label!, '보기', '창 모드')));
  const panelOpen = element('filter-toggle')?.getAttribute('aria-expanded') === 'true';
  return [
    ...press('filters-clear', '필터 모두 끄기', '필터'),
    ...press('add-child', text(element('add-child')), '편집'),
    ...kinds,
    ...links,
    ...switchToggle('isolated', '필터', '외톨이'),
    ...periods,
    ...['hierarchy', 'db-nodes', 'tag-nodes'].flatMap((id) => switchToggle(id, '레이어')),
    ...['db-colors', 'tag-colors'].flatMap((id) => switchToggle(id, '색')),
    ...['recent', 'local'].flatMap((id) => switchToggle(id, '표시')),
    ...press('view-reset', '보기 초기화', '보기', '처음 상태 기본값'),
    ...savedViews,
    ...views,
    ...modes,
    ...press('zoom-fit', '전체 보기(화면에 맞추기)', '보기', '확대 축소 맞춤'),
    ...press('filter-toggle', panelOpen ? '필터 패널 접기' : '필터 패널 열기', '보기'),
    ...press('resurface', '다른 페이지 꺼내기', '그 밖', '다시 볼 잊힌 무작위'),
    ...['export-png', 'export-pages', 'export-links'].flatMap((id) => press(id, `${text(element(id))} 저장`, '그 밖', '내보내기 다운로드')),
    ...press('open-settings', '설정 열기', '그 밖', '토큰 옵션'),
    ...press('feedback', '의견 보내기(버그 신고·기능 제안)', '그 밖', '문의 버그 제안 이슈 피드백 GitHub'),
  ];
}
