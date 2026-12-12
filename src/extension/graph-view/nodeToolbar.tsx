import { useLayoutEffect } from 'preact/hooks';
import { byId } from '../dom.ts';
import { createStore } from '../ui/store.ts';
import { useStore } from '../ui/useStore.ts';
import { toolbarSpot } from './fitMath.ts';
import type { Insets } from './fitMath.ts';

// 점 아래 이름표(약 16px)를 가리지 않게 그만큼 더 띄운다
const GAP = 24;

interface ToolbarState {
  /** 도구줄을 띄울 점(없으면 숨김) */
  id: string | null;
  canOpen: boolean;
  canPath: boolean;
  /** 태그·DB 점이고 목록에 고를 페이지가 있음 */
  add: string;
  members: boolean;
  local: boolean;
}

const HIDDEN: ToolbarState = { id: null, add:"", canOpen: false, canPath: false, members: false, local: false };
const store = createStore<ToolbarState>(HIDDEN);

// 자리 맞추기(createNodeToolbar가 채운다). Preact는 바뀐 내용을 조금 뒤에 그려서, 그린 직후에도 한 번 맞춘다
let place = (): void => undefined;

const focusIn = (target: HTMLElement | null): void => {
  target?.scrollIntoView({ block: 'nearest' });
  target?.focus();
};

/** 점 옆 작은 도구줄(F-61): 고른 점 아래에 떠서 점을 따라다닌다. 서랍의 같은 단추를 대신 누른다 */
export function NodeToolbar() {
  const state = useStore(store);
  useLayoutEffect(() => place());
  return (
    <div id="node-toolbar" class="node-toolbar floating" role="toolbar" aria-label="고른 점 바로가기" hidden={state.id === null}>
      {state.canOpen && (
        <button type="button" onClick={() => byId('sel-open').click()} title="Notion에서 열기">
          열기
        </button>
      )}
      {state.add && <button onClick={()=>byId("add-child").click()}>{state.add}</button>}
      {state.members && (
        <button type="button" onClick={() => focusIn(document.querySelector<HTMLElement>('#sel-members button'))} title="서랍의 목록으로">
          목록
        </button>
      )}
      <button type="button" aria-pressed={state.local} onClick={() => byId('local').click()} title="이 점 주변만 보기">
        주변만
      </button>
      {state.canPath && (
        <button type="button" onClick={() => focusIn(byId('path-search'))} title="이 페이지에서 다른 페이지까지 경로 찾기">
          경로
        </button>
      )}
    </div>
  );
}

interface ToolbarDeps {
  selected: () => string | null;
  /** 그래프 칸 안 화면 좌표와 반지름(그래프에 없으면 undefined) */
  pointOf: (id: string) => { x: number; y: number; radius: number } | undefined;
  insets: () => Insets;
}

/** 도구줄 내용과 자리를 고치는 함수. 그래프를 그릴 때마다와, 둘레(칩 줄·패널·서랍·독) 크기가 바뀔 때 부른다 */
export function createNodeToolbar({ selected, pointOf, insets }: ToolbarDeps): () => void {
  place = () => {
    const bar = document.getElementById('node-toolbar');
    const id = store.get().id;
    const point = id === null ? undefined : pointOf(id);
    if (!bar || bar.hidden || !point) return;
    const area = byId('graph');
    const spot = toolbarSpot({
      point,
      radius: point.radius,
      size: { width: bar.offsetWidth, height: bar.offsetHeight },
      area: { width: area.clientWidth, height: area.clientHeight },
      insets: insets(),
      gap: GAP,
    });
    bar.style.visibility = spot ? '' : 'hidden';
    if (spot) bar.style.transform = `translate(${Math.round(spot.x)}px, ${Math.round(spot.y)}px)`;
  };
  return () => {
    const id = selected();
    // 고른 것이 없으면 다른 것은 읽지 않는다(배치가 도는 동안 장면마다 불린다)
    if (id === null || byId('selection').hidden || !pointOf(id)) {
      store.set(store.get().id === null ? store.get() : HIDDEN);
      return;
    }
    store.update({
      id,
      add: byId("add-child").hidden ? "" : byId("add-child").textContent ?? "",
      canOpen: !byId('sel-open').hidden,
      canPath: !byId('path').hidden,
      members: !byId('members').hidden && document.querySelector('#sel-members button') !== null,
      local: byId<HTMLInputElement>('local').checked,
    });
    place();
  };
}
