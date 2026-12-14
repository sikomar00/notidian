import { createAnnouncer } from '../announce.ts';
import { autoRefreshMinutes } from '../autoRefresh.ts';
import { openIdbStore } from '../background/idbStore.ts';
import { IDLE_PROGRESS } from '../background/types.ts';
import type { Progress } from '../background/types.ts';
import { openDemoTab, openFullTab } from '../containers.ts';
import type { IndexCommand, Message, SaveTokenReply, TokenKind } from '../messages.ts';
import { hasToken as tokenPresent, tokenChanged } from '../tokenStore.ts';
import { createStore } from '../ui/store.ts';
import { unreadableSummary } from './view.ts';
import type { UnreadableItem } from './view.ts';

/** 설정 화면 상태 한 벌. 화면(App.tsx)은 이것만 읽고, 바꾸는 일은 아래 동작 함수가 한다 */
export interface OptionsState {
  /** 저장값을 다 읽었는지. 그 전에는 조작 화면을 그리지 않는다(잠깐 "토큰 없음"으로 보이거나, 먼저 바꾼 값이 옛 값으로 덮이지 않게) */
  loaded: boolean;
  hasToken: boolean;
  progress: Progress;
  tokenKind: TokenKind;
  tokenInSession: boolean;
  /** 저장 방식을 옮기는 중(다시 못 누르게) */
  movingToken: boolean;
  /** 토큰 확인·저장 결과 글(비어 있으면 기본 안내) */
  tokenStatus: string;
  tokenInvalid: boolean;
  needsPageAccess: boolean;
  autoRefresh: number;
  autoRefreshStatus: string;
  /** 연결 지도 만들기·멈추기·지우기 요청이 실패했을 때 */
  commandStatus: string;
  unreadableLead: string;
  /** 읽지 못한 페이지 전체 개수(목록은 50개까지만) */
  unreadableTotal: number;
  unreadable: UnreadableItem[];
  /** 1분마다 바뀌어 "N분 전 갱신"을 새로 쓰게 한다 */
  now: number;
}

export const optionsStore = createStore<OptionsState>({
  loaded: false,
  hasToken: false,
  progress: IDLE_PROGRESS,
  tokenKind: 'internal',
  tokenInSession: false,
  movingToken: false,
  tokenStatus: '',
  needsPageAccess: false,
  tokenInvalid: false,
  autoRefresh: 0,
  autoRefreshStatus: '',
  commandStatus: '',
  unreadableLead: '',
  unreadableTotal: 0,
  unreadable: [],
  now: Date.now(),
});

const idb = openIdbStore();
const message = (error: unknown): string => (error instanceof Error ? error.message : String(error));

async function send<T>(body: Message): Promise<T> {
  return (await chrome.runtime.sendMessage(body)) as T;
}

function autoRefreshError(value: unknown): string {
  return typeof value === 'string' ? `자동 다시 만들기에 문제가 생겼어요: ${value}` : '';
}

async function refreshUnreadable(): Promise<void> {
  const { lead, total, items } = unreadableSummary(await idb.listPages());
  optionsStore.update({ unreadableLead: lead, unreadableTotal: total, unreadable: items });
}

function savedMessage(reply: Extract<SaveTokenReply, { ok: true }>): string {
  if (reply.pageCount === undefined) return '토큰을 저장했어요. 이제 "연결 지도 만들기"를 눌러 주세요.';
  if (reply.pageCount === 0) {
    return 'API 키를 확인했어요. 아직 지도에 담을 페이지가 보이지 않아요.';
  }
  return `API 키를 확인했어요. 읽을 수 있는 페이지를 ${reply.pageCount}개${reply.more ? ' 이상' : ''} 찾았어요.`;
}

/** 처음 읽기와 저장소 변경 듣기. 진행 상황은 화면 읽기 프로그램에도 알린다(liveRegion) */
export async function startOptions(liveRegion: HTMLElement): Promise<void> {
  const announce = createAnnouncer(liveRegion);
  const setProgress = (progress: Progress): void => {
    announce(progress);
    // 시각도 함께 새로 잡는다(아니면 "N분 전 갱신"이 최대 1분 낡는다)
    optionsStore.update({ progress, now: Date.now(), commandStatus: '' });
  };
  chrome.storage.onChanged.addListener((changes, area) => {
    if (tokenChanged(changes, area)) void tokenPresent().then((present) => optionsStore.update({ hasToken: present }));
    if (area !== 'local') return;
    if (changes.tokenInSession) optionsStore.update({ tokenInSession: changes.tokenInSession.newValue === true });
    if (changes.tokenKind) optionsStore.update({ tokenKind: changes.tokenKind.newValue === 'pat' ? 'pat' : 'internal' });
    if (changes.autoRefreshError) optionsStore.update({ autoRefreshStatus: autoRefreshError(changes.autoRefreshError.newValue) });
    const next = changes.progress?.newValue as Progress | undefined;
    if (!next) return;
    setProgress(next);
    if (next.phase !== 'running') void refreshUnreadable();
  });
  setInterval(() => optionsStore.update({ now: Date.now() }), 60_000);

  const [stored, present] = await Promise.all([chrome.storage.local.get(['tokenKind', 'tokenInSession', 'progress', 'autoRefreshMinutes', 'autoRefreshError']), tokenPresent()]);
  setProgress((stored.progress as Progress | undefined) ?? IDLE_PROGRESS);
  optionsStore.update({
    hasToken: present,
    tokenKind: stored.tokenKind === 'pat' ? 'pat' : 'internal',
    tokenInSession: stored.tokenInSession === true,
    autoRefresh: autoRefreshMinutes(stored.autoRefreshMinutes),
    autoRefreshStatus: autoRefreshError(stored.autoRefreshError),
  });
  // 읽지 못한 목록까지 읽은 뒤에 그린다(나중에 길이가 바뀌면 주소의 #구역 위치가 어긋난다). 목록을 못 읽어도 화면은 연다
  try {
    await refreshUnreadable();
  } finally {
    optionsStore.update({ loaded: true });
  }
}

/** 고른 토큰 종류는 저장할 때 함께 기억된다(그 전에는 화면에서만 바뀐다) */
export function chooseKind(kind: TokenKind): void {
  optionsStore.update({ tokenKind: kind });
}

export async function saveToken(token: string): Promise<boolean> {
  const {editCount} = await chrome.storage.local.get('editCount');
  if (editCount && !confirm(`토큰을 저장하면 아직 저장 안 된 변경 ${editCount}개를 버려요. 계속할까요?`)) return false;
  optionsStore.update({ tokenStatus: '노션에서 키를 확인하고 있어요…', tokenInvalid: false, needsPageAccess: false });
  try {
    const reply = await send<SaveTokenReply>({ type: 'save-token', token, kind: optionsStore.get().tokenKind });
    optionsStore.update({ tokenStatus: reply.ok ? savedMessage(reply) : reply.message, tokenInvalid: !reply.ok, needsPageAccess: reply.ok && reply.pageCount === 0 });
    return reply.ok;
  } catch (error) {
    // 서비스 워커가 답하지 못하면 "확인하는 중"에 멈춰 있지 않게 실패를 알린다(오류 글에 토큰은 들어가지 않는다)
    optionsStore.update({ tokenStatus: `토큰을 저장하지 못했어요: ${message(error)}`, tokenInvalid: true });
    return false;
  }
}

async function tokenCommand(body: Message, failure: string): Promise<boolean> {
  try {
    const reply = await send<{ ok: boolean; message?: string }>(body);
    if (!reply.ok) optionsStore.update({ tokenStatus: `${failure}: ${reply.message ?? ''}` });
    return reply.ok;
  } catch (error) {
    optionsStore.update({ tokenStatus: `${failure}: ${message(error)}` });
    return false;
  }
}

/** 토큰 보안(P2-6): 브라우저를 닫으면 지우기(메모리에만 두기). 옮기는 동안은 다시 못 누르고, 실패하면 실제 저장 상태로 되돌린다 */
export async function setSessionOnly(sessionOnly: boolean): Promise<void> {
  optionsStore.update({ tokenInSession: sessionOnly, movingToken: true });
  try {
    const ok = await tokenCommand({ type: 'token-session', sessionOnly }, '토큰 저장 방식을 바꾸지 못했어요');
    // 실패하면(보내기 자체가 실패해도) 스위치를 실제 저장 상태로 되돌린다. 켜진 것처럼 보이는데 디스크에 남으면 안 된다
    if (!ok) optionsStore.update({ tokenInSession: (await chrome.storage.local.get('tokenInSession')).tokenInSession === true });
  } finally {
    optionsStore.update({ movingToken: false });
  }
}

export function clearToken(): void {
  if (window.confirm('저장된 토큰과 아직 보내지 않은 편집을 지울까요? 연결 지도는 남고, 다시 만들거나 자동으로 다시 만들려면 토큰을 다시 넣어야 해요.')) {
    void tokenCommand({ type: 'clear-token' }, '토큰을 지우지 못했어요').then((ok) => {
      if (ok) optionsStore.update({ tokenStatus: '토큰을 지웠어요.', needsPageAccess: false });
    });
  }
}

export async function runIndex(command: IndexCommand): Promise<void> {
  if (command === 'clear' && !window.confirm('저장된 연결 지도를 지울까요? 토큰은 남고, 다시 만들려면 몇 분 걸려요.')) return;
  try {
    const reply = await send<{ ok: boolean }>({ type: 'index', command });
    if (!reply?.ok) throw new Error('연결 지도 요청을 완료하지 못했어요.');
    if (command === 'clear') localStorage.removeItem('defaultMapPages');
    await refreshUnreadable();
  } catch (error) {
    optionsStore.update({ commandStatus: `요청을 처리하지 못했어요: ${message(error)}` });
  }
}

export function setAutoRefresh(minutes: number): void {
  optionsStore.update({ autoRefresh: minutes, autoRefreshStatus: '' });
  chrome.storage.local.set({ autoRefreshMinutes: minutes }).catch((error: unknown) => optionsStore.update({ autoRefreshStatus: `저장하지 못했어요: ${message(error)}` }));
}

// 설정 화면에서 여는 그래프에는 "지금 보던 페이지"가 없으므로 이전 클릭의 강조를 지우고, 이미 열린 전체 탭은 재사용한다
export function openGraph(): void {
  void chrome.storage.session.set({ focusPageId: null }).then(openFullTab);
}

export function openDemo(): void {
  void openDemoTab();
}
