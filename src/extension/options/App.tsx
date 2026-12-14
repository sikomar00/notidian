import { EditStatus } from '../ui/EditStatus.tsx';
import { useEffect, useRef, useState } from 'preact/hooks';
import type { Progress } from '../background/types.ts';
import { bugReportUrl, LINKS } from '../links.ts';
import { describeProgress } from '../progressText.ts';
import { Icon } from '../ui/Icon.tsx';
import type { IconName } from '../ui/icons.ts';
import { Segmented } from '../ui/Segmented.tsx';
import { SettingRow } from '../ui/SettingRow.tsx';
import { Switch } from '../ui/Switch.tsx';
import { useStore } from '../ui/useStore.ts';
import { chooseKind, clearToken, openDemo, openGraph, optionsStore, runIndex, saveToken, setAutoRefresh, setSessionOnly } from './state.ts';
import { autoRefreshText, statusOf } from './status.ts';
import { computeSteps, STEP_STATE_TEXT } from './steps.ts';

const SECTIONS = [
  { id: 'start', label: '시작하기', icon: 'key' },
  { id: 'index', label: '연결 지도', icon: 'graph' },
  { id: 'unreadable', label: '읽지 못한 페이지', icon: 'alert' },
  { id: 'privacy', label: '데이터와 개인정보', icon: 'shield' },
] as const satisfies readonly { id: string; label: string; icon: IconName }[];
type SectionId = (typeof SECTIONS)[number]['id'];

const AUTO_REFRESH_OPTIONS = [
  { value: 0, label: '끔' },
  { value: 30, label: '30분마다' },
  { value: 60, label: '1시간마다' },
  { value: 1440, label: '하루 한 번' },
];

function startLabel(phase: Progress['phase']): string {
  if (phase === 'paused' || phase === 'error') return '이어서 만들기';
  return phase === 'done' ? '다시 만들기' : '연결 지도 만들기';
}

/** 맨 위 상태 판(S1): 지금 상태·페이지 수·마지막 갱신·자동 갱신, 큰 "그래프 열기", 준비 3단계 */
function StatusPanel() {
  const state = useStore(optionsStore);
  const { tone, title } = statusOf(state.hasToken, state.progress.phase);
  const steps = computeSteps(state.hasToken, state.progress.phase);
  const running = state.progress.phase === 'running';
  return (
    <section class="status-panel" aria-labelledby="status-title">
      <div class="status-main">
        <div class="status-text">
          <h2 id="status-title">
            <span class="status-dot" data-tone={tone} aria-hidden="true" />
            {state.hasToken ? title : '서로 이어진 노션 페이지를 한눈에 보세요'}
          </h2>
          {!state.hasToken && <p class="intro-copy">기획서를 가리키는 회의록은 그래프에서 찾고, 프로젝트 아래 흩어진 하위 페이지는 맵으로 펼쳐보세요. 예시 지도는 노션 연결 없이 바로 열 수 있어요.</p>}
          <p class="status-meta" hidden={!state.hasToken}>
            <span id="progress">{describeProgress(state.progress, state.now)}</span>
            {state.hasToken ? <span class="muted"> · {autoRefreshText(state.autoRefresh)}</span> : null}
          </p>
          {running && state.progress.discovered > 0 ? <progress class="status-progress" max={state.progress.discovered} value={state.progress.read} aria-label="읽은 페이지" /> : null}
        </div>
        <div class="status-actions">
          {!state.hasToken && <a class="connect-action" href="#start">내 노션 연결하기</a>}
          <button hidden={!state.hasToken} id="open-graph" type="button" class="primary big" disabled={state.progress.phase === 'idle'} onClick={openGraph}>
            <Icon name="graph" />
            그래프 열기
          </button>
          <button id="open-demo" type="button" onClick={openDemo} title="토큰 없이 예시 데이터로 써 봐요(저장되지 않아요)">
            예시 지도 열기
          </button>
        </div>
      </div>
      <ol id="steps" class="stepper" aria-label="준비 단계">
        {steps.map((step, index) => (
          <li key={step.label} data-state={step.state} aria-current={step.state === 'active' ? 'step' : undefined}>
            <span class="step-mark" aria-hidden="true">
              {step.state === 'done' ? <Icon name="check" size={12} /> : index + 1}
            </span>
            <span>{step.label}</span>
            <span class="sr-only"> — {STEP_STATE_TEXT[step.state]}</span>
          </li>
        ))}
      </ol>
    </section>
  );
}

/** 왼쪽 목차(S2). 좁으면 위쪽 가로 탭. 지금 보이는 구역을 aria-current로 표시한다 */
function Toc({ current }: { current: SectionId }) {
  const state = useStore(optionsStore);
  return (
    <nav class="toc" aria-label="설정 목차">
      {SECTIONS.map((section) => (
        <a key={section.id} href={`#${section.id}`} title={section.label} aria-current={current === section.id ? 'location' : undefined}>
          <Icon name={section.icon} />
          <span>{section.label}</span>
          {section.id === 'start' && state.hasToken ? <span class="toc-done" aria-label="완료">✓</span> : null}
          {section.id === 'unreadable' && state.unreadableTotal > 0 ? <span class="toc-count">{state.unreadableTotal}</span> : null}
        </a>
      ))}
    </nav>
  );
}

function TokenGuide() {
  return (
    <ol class="guide">
      <li>
        <strong>노션에서 연결을 만들어요</strong>
        <p><a href="https://app.notion.com/developers/connections" target="_blank" rel="noreferrer">노션 연결 관리 열기 ↗</a>에서 원하는 워크스페이스를 고르고 <b>New connection</b>을 누르세요. 이름에 <b>Notidian</b>을 입력하고 인증 방식은 <b>API token</b>을 선택하세요.</p>
        <small>새 연결은 워크스페이스 소유자가 만들 수 있어요. 팀 워크스페이스에서 버튼이 안 보이면 소유자에게 요청하세요.</small>
      </li>
      <li>
        <strong>지도에 담을 페이지를 골라요</strong>
        <p>방금 만든 연결의 <b>Content access → Edit access</b>에서 프로젝트의 상위 페이지 하나를 선택하세요. 그 아래의 페이지도 함께 볼 수 있어요.</p>
      </li>
      <li>
        <strong>API 키를 복사해 아래에 붙여 넣어요</strong>
        <p><b>Configuration</b>에서 콘텐츠 읽기 권한을 켜고 <b>API token</b>을 복사하세요. 지도를 보는 데는 읽기 권한만 있으면 돼요.</p>
      </li>
    </ol>
  );
}

function StartSection() {
  const state = useStore(optionsStore);
  const input = useRef<HTMLInputElement>(null);
  const [saving, setSaving] = useState(false);
  const status = state.tokenStatus || (state.hasToken ? '토큰이 저장돼 있어요. 바꾸려면 새 토큰을 넣고 다시 저장하세요.' : '확인하고 저장을 누르면 노션에서 키와 페이지 접근 권한을 확인해요.');

  async function save(event: Event): Promise<void> {
    event.preventDefault();
    const field = input.current;
    if (!field || saving) return;
    setSaving(true);
    try {
      if (await saveToken(field.value)) field.value = '';
    } finally {
      setSaving(false);
    }
  }

  return (
    <section id="start" class="section" aria-labelledby="start-title">
      <h2 id="start-title">내 노션 연결하기</h2>
      {state.hasToken ? (
        <details class="guide-box">
          <summary>토큰 준비 방법 다시 보기</summary>
          <TokenGuide />
        </details>
      ) : (
        <div class="guide-box open">
          <p class="lead">API 키는 Notidian이 내가 선택한 노션 페이지를 읽을 때 쓰는 비밀 코드예요.</p>
          <TokenGuide />
        </div>
      )}
      <div class="card">
        <details class="token-advanced" open={state.tokenKind === 'pat' || undefined}>
          <summary>개인 접근 토큰(PAT)을 사용하시나요?</summary>
        <SettingRow title="토큰 종류" desc="내부 연결 토큰은 읽기 권한만 켤 수 있어 더 안전해요.">
          <Segmented
            label="토큰 종류"
            value={state.tokenKind}
            onChange={chooseKind}
            options={[
              { value: 'internal', label: '내부 연결 (권장)' },
              { value: 'pat', label: '개인 접근 토큰' },
            ]}
          />
        </SettingRow>
        {state.tokenKind === 'pat' ? (
          <p id="pat-warning" class="warning" role="alert">
            PAT는 읽기 전용으로 만들 수 없어요. 토큰이 새면 Notion 내용을 바꾸거나 지울 수 있어요. 가능하면 내부 연결 토큰을 쓰세요.
          </p>
        ) : null}
        </details>
        <form class="token-form" onSubmit={(event) => void save(event)}>
          <label for="token" class="title">
            노션 API 키 {state.tokenKind === 'pat' ? '(개인 접근 토큰)' : '(API token)'}
          </label>
          <div class="token-row">
            <input id="token" ref={input} type="password" required autocomplete="off" spellcheck={false} aria-describedby="token-status" aria-invalid={state.tokenInvalid} placeholder={state.hasToken ? '새 토큰으로 바꾸기' : '노션에서 복사한 키 붙여넣기'} />
            <button id="save-token" type="submit" class="primary" disabled={saving}>
              확인하고 저장
            </button>
          </div>
          <p id="token-status" class="field-status" role="status" aria-live="polite" data-tone={state.tokenInvalid ? 'error' : undefined}>
            {status}
          </p>
        </form>
        {state.hasToken && !state.tokenInvalid && !saving && state.progress.phase === 'idle' && (
          <div class="next-action">
            {state.needsPageAccess && (state.tokenKind === 'internal' ? <p>
              <a href="https://app.notion.com/developers/connections" target="_blank" rel="noreferrer">노션에서 페이지 선택하기 ↗</a>
              {' '}→ 만든 연결 → <b>Content access → Edit access</b>에서 상위 페이지를 선택하세요.
              이 화면으로 돌아와 지도를 만들면 돼요. 키는 다시 입력할 필요가 없어요.
            </p> : <p>토큰을 만든 계정으로 지도에 담을 노션 페이지를 열 수 있는지 확인한 뒤 지도를 만드세요.</p>)}
            <button type="button" class="primary" onClick={() => {
              document.getElementById('index-title')?.scrollIntoView();
              void runIndex('start');
            }}>{state.needsPageAccess ? '페이지 선택 후 지도 만들기' : '연결 지도 만들기'}</button>
          </div>
        )}
        <SettingRow
          title={<label for="token-session">브라우저를 닫으면 토큰 지우기</label>}
          desc="토큰을 디스크에 남기지 않고 메모리에만 둬요."
          more="더 안전하지만, 브라우저를 다시 켜거나 확장이 새로고침·업데이트될 때마다 토큰을 다시 넣어야 하고, 그동안은 자동으로 다시 만들지 않아요."
        >
          <Switch id="token-session" checked={state.tokenInSession} disabled={state.movingToken} onChange={(next) => void setSessionOnly(next)}>
            <span class="sr-only">브라우저를 닫으면 토큰 지우기</span>
          </Switch>
        </SettingRow>
      </div>
      <p class="hint">토큰은 이 브라우저에만 저장돼요. 암호화되지 않아서 같은 컴퓨터 계정의 다른 프로그램이 읽을 수 있어요.</p>
    </section>
  );
}

function IndexSection() {
  const [launcher, setLauncher] = useState(true);
  useEffect(() => {
    void chrome.storage.local.get('pageLauncher').then(s => setLauncher(s.pageLauncher !== false));
    const changed = (changes: Record<string, chrome.storage.StorageChange>, area: string) => {
      if (area === 'local' && changes.pageLauncher) setLauncher(changes.pageLauncher.newValue !== false);
    };
    chrome.storage.onChanged.addListener(changed);
    return () => chrome.storage.onChanged.removeListener(changed);
  }, []);
  const [writing, setWriting] = useState(false);
  useEffect(() => {
    void chrome.storage.local.get('mapWriting').then(s => setWriting(s.mapWriting === true));
    const listen = (changes: Record<string, chrome.storage.StorageChange>) => { if (changes.mapWriting) setWriting(changes.mapWriting.newValue === true); };
    chrome.storage.onChanged.addListener(listen);
    return () => chrome.storage.onChanged.removeListener(listen);
  }, []);
  const state = useStore(optionsStore);
  const { phase } = state.progress;
  const running = phase === 'running';
  return (
    <section id="index" class="section" aria-labelledby="index-title">
      <h2 id="index-title">연결 지도</h2>
      <div class="card">
        <SettingRow title="노션 페이지에 연결 지도 버튼 표시" desc="문서를 읽다가 오른쪽 아래의 연결 지도를 누르면 옆 패널이 열려요.">
          <Switch checked={launcher} onChange={next => void chrome.storage.local.set({ pageLauncher: next })}>연결 지도 버튼 표시</Switch>
        </SettingRow>
        <SettingRow title="그래프에서 노션 편집" desc="켜면 편집이 노션에 저장돼요. 상위 페이지를 통합에 연결하고 내용 삽입·업데이트 권한을 켜 주세요.">
          <Switch checked={writing} onChange={async next=>{
            const {editCount} = await chrome.storage.local.get('editCount');
            if (!next && editCount && !confirm(`노션에 저장 안 된 변경 ${editCount}개를 버리고 편집을 끌까요?`)) return;
            await chrome.runtime.sendMessage({type:'map-writing', enabled:next});
          }}>그래프에서 노션 편집</Switch>
        </SettingRow>
        <SettingRow title="연결 지도 만들기" desc="처음에는 몇 분 걸려요. 중간에 끊겨도 이어서 읽어요." more="Notion 검색이 수십 초 늦게 반영될 수 있어서, 방금 고친 내용은 잠시 뒤에 보일 수 있어요.">
          <button id="index-stop" type="button" disabled={!running} onClick={() => void runIndex('stop')}>
            멈추기
          </button>
          <button id="index-start" type="button" class="primary" aria-describedby={state.hasToken ? undefined : 'start-hint'} disabled={running || !state.hasToken} onClick={() => void runIndex('start')}>
            {startLabel(phase)}
          </button>
        </SettingRow>
        <p id="index-command-status" class="field-status" role="status" data-tone="error">
          {state.commandStatus}
        </p>
        {state.hasToken ? null : (
          <p id="start-hint" class="hint">
            먼저 <a href="#start">시작하기</a>에서 토큰을 저장해 주세요.
          </p>
        )}
        <SettingRow
          title={<label for="auto-refresh">자동으로 다시 만들기</label>}
          desc="바뀐 페이지만 다시 읽어서, 바뀐 게 없으면 금방 끝나요."
          more='브라우저가 켜져 있을 때만 돌아요. 직접 "멈추기"를 눌렀으면 건너뛰고, 자동으로 만들다 Notion이 잠시 막거나 오류가 나면 다음 주기에 이어서 해요.'
        >
          <select id="auto-refresh" value={String(state.autoRefresh)} onChange={(event) => setAutoRefresh(Number(event.currentTarget.value))}>
            {AUTO_REFRESH_OPTIONS.map((option) => (
              <option key={option.value} value={String(option.value)}>
                {option.label}
              </option>
            ))}
          </select>
        </SettingRow>
        <p id="auto-refresh-status" class="field-status" role="status" data-tone="error">
          {state.autoRefreshStatus}
        </p>
      </div>
    </section>
  );
}

function UnreadableSection() {
  const state = useStore(optionsStore);
  return (
    <section id="unreadable" class="section" aria-labelledby="unreadable-title">
      <h2 id="unreadable-title">읽지 못한 페이지</h2>
      <div class="card">
        <p id="unreadable-summary">{state.unreadableLead}</p>
        {state.unreadable.length > 0 ? (
          <>
            <ul id="unreadable-list" class="plain-list">
              {state.unreadable.map((item) => (
                <li key={item.id}>
                  <span class="item-title">{item.title}</span>
                  <span class="muted">{item.reason}</span>
                </li>
              ))}
            </ul>
            <p class="hint">Notion에서 그 페이지(또는 상위 페이지)의 ⋯ → 연결에 이 연결을 추가한 뒤 "다시 만들기"를 눌러 주세요.</p>
          </>
        ) : null}
      </div>
    </section>
  );
}

const PRIVACY: readonly { icon: IconName; title: string; text: string }[] = [
  { icon: 'browser', title: '이 브라우저 안에만', text: '토큰과 연결 지도는 이 브라우저에만 저장돼요.' },
  { icon: 'key', title: 'Notion 두 곳만 접속', text: '편집을 켜면 노션에 변경을 저장하고, app.notion.com에서는 페이지를 열기만 해요.' },
  { icon: 'cloudOff', title: '외부 서버·통계 없음', text: '다른 서버로 보내거나 사용 통계를 모으지 않아요.' },
];

function PrivacySection() {
  return (
    <section id="privacy" class="section" aria-labelledby="privacy-title">
      <h2 id="privacy-title">데이터와 개인정보</h2>
      <ul class="privacy-cards">
        {PRIVACY.map((item) => (
          <li key={item.title} class="card">
            <Icon name={item.icon} size={20} />
            <b>{item.title}</b>
            <span class="muted">{item.text}</span>
          </li>
        ))}
      </ul>
      <details class="card more">
        <summary>자세히: 무엇을 저장하고 어디에 접속하나요</summary>
        <ul>
          <li>
            모든 내용은 <b>이 브라우저 안에만</b> 저장돼요: Notion 토큰, 페이지마다 제목·주소·수정 시각·상위 페이지·소속 DB·읽기 상태, 페이지 사이의 연결(어느 페이지가 어느 페이지를 가리키는지), DB 이름, 언급 정리에서 뺀 제목, 색 그룹 조건, 그리고 <b>본문 글자</b>("연결 안 된 언급"을 찾는 데만 써요. 코드 블록·속성 값은 빼요). "저장된 데이터 지우기"를 누르면 모두 지워져요.
          </li>
          <li>
            이 확장이 접속하는 곳은 Notion 두 곳뿐이에요. <code>api.notion.com</code>에는 기본으로 페이지·본문 읽기와 검색을 요청해요. 편집을 켜면 만들기·이름 변경·이동·휴지통·복원을 요청해요. <code>app.notion.com</code>에서는 페이지를 열고, 지금 보는 페이지 주소로 그래프에서 그 페이지를 찾아요. Notion 페이지 안에서는 연결 지도 버튼과 가운데 창을 표시하고, 페이지 내용은 읽지 않아요. 다른 서버로 보내거나 사용 통계를 모으지 않아요. 맨 아래 "버그 신고"·"후원하기" 같은 링크는 누르면 GitHub·Buy Me a Coffee 페이지를 새 탭으로 열 뿐, 확장이 아무것도 보내지 않아요.
          </li>
          <li>
            토큰은 "토큰 지우기"로, 연결 지도(제목·연결·DB 이름 등)는 "저장된 데이터 지우기"로 따로 지울 수 있어요. "브라우저를 닫으면 토큰 지우기"를 켜면 토큰은 디스크에 남지 않아요. 확장을 삭제하면 저장된 내용이 모두 지워져요.
          </li>
        </ul>
      </details>
      <div class="card danger-zone" role="group" aria-labelledby="danger-title">
        <h3 id="danger-title">위험 구역</h3>
        <SettingRow title="토큰 지우기" desc="연결 지도는 남아요. 다시 만들려면 토큰을 다시 넣어야 해요.">
          <button id="token-clear" type="button" class="danger" onClick={clearToken}>
            토큰 지우기
          </button>
        </SettingRow>
        <SettingRow title="저장된 데이터 지우기" desc="연결 지도(제목·연결·본문 글자 등)를 모두 지워요. 토큰은 남아요.">
          <button id="index-clear" type="button" class="danger" onClick={() => void runIndex('clear')}>
            저장된 데이터 지우기
          </button>
        </SettingRow>
      </div>
    </section>
  );
}

/** 맨 아래 도움 줄(F-64): 버전, 버그 신고·기능 제안(GitHub 이슈 양식), 소스 코드, 후원. 모두 새 탭으로 열기만 한다 */
function HelpFooter() {
  const version = chrome.runtime.getManifest().version;
  const links: [string, string, string][] = [
    ['help-bug', '버그 신고', bugReportUrl(version)],
    ['help-feature', '기능 제안', LINKS.feature],
    ['help-source', '소스 코드', LINKS.source],
    ['help-donate', '☕ 후원하기', LINKS.donate],
  ];
  return (
    <footer class="help-footer" aria-label="도움과 의견">
      <span class="muted">Notidian {version}</span>
      {links.map(([id, label, href]) => (
        <a key={id} id={id} href={href} target="_blank" rel="noopener noreferrer">
          {label}
        </a>
      ))}
    </footer>
  );
}

/** 지금 화면 위쪽에 걸린 구역(목차 표시용) */
/** 주소의 #구역 이름. 잘못 쓴 %표기(예: #%E0)는 고를 구역 없음으로 본다 */
function sectionIdOf(hash: string): string {
  try {
    return decodeURIComponent(hash.slice(1));
  } catch {
    return '';
  }
}

function useCurrentSection(loaded: boolean): SectionId {
  const [current, setCurrent] = useState<SectionId>('start');
  useEffect(() => {
    const pick = (): void => {
      // 화면 위에서 1/3 지점을 지난 마지막 구역. 맨 아래까지 내렸으면 마지막 구역
      const line = window.innerHeight / 3;
      let found: SectionId = SECTIONS[0].id;
      for (const section of SECTIONS) {
        const element = document.getElementById(section.id);
        if (element && element.getBoundingClientRect().top <= line) found = section.id;
      }
      if (window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 2) found = SECTIONS[SECTIONS.length - 1]?.id ?? found;
      setCurrent(found);
    };
    if (!loaded) return;
    // 구역은 저장값을 읽은 뒤에 생겨서 브라우저가 주소의 #구역으로 옮겨 주지 못한다. 직접 옮긴다
    const target = location.hash ? document.getElementById(sectionIdOf(location.hash)) : null;
    target?.scrollIntoView();
    pick();
    window.addEventListener('scroll', pick, { passive: true });
    window.addEventListener('resize', pick);
    // "자세히"를 펼치는 등 쪽 길이만 바뀌어도 다시 고른다
    const resized = new ResizeObserver(pick);
    resized.observe(document.body);
    return () => {
      resized.disconnect();
      window.removeEventListener('scroll', pick);
      window.removeEventListener('resize', pick);
    };
  }, [loaded]);
  return current;
}

export function App() {
  const loaded = useStore(optionsStore, (state) => state.loaded);
  const current = useCurrentSection(loaded);
  // 저장값을 다 읽기 전에는 머리만 보인다(잠깐 "토큰 없음"으로 보이거나 먼저 누른 조작이 옛 값으로 덮이지 않게)
  if (!loaded) {
    return (
      <div class="options-shell" aria-busy="true">
        <header class="top">
          <img src="/icons/icon-32.png" alt="" width={24} height={24} />
          <h1>Notidian 설정</h1>
        </header>
      </div>
    );
  }
  return (
    <div class="options-shell">
      <header class="top">
        <img src="/icons/icon-32.png" alt="" width={24} height={24} />
        <h1>Notidian 설정</h1>
      </header>
      <StatusPanel />
      <EditStatus/>
      <div class="layout">
        <Toc current={current} />
        <main>
          <StartSection />
          <IndexSection />
          <UnreadableSection />
          <PrivacySection />
          <HelpFooter />
        </main>
      </div>
    </div>
  );
}
