import { documentPageId } from '../../notion/urlToPageId.ts';

const OVERLAY_ID = 'notidian-overlay';

function close(): void {
  document.getElementById(OVERLAY_ID)?.remove();
}

function open(): void {
  const backdrop = document.createElement('div');
  backdrop.id = OVERLAY_ID;
  backdrop.style.cssText =
    'position:fixed;inset:0;z-index:2147483647;display:flex;align-items:center;justify-content:center;background:rgba(0,0,0,.4)';
  backdrop.addEventListener('click', (event) => {
    if (event.target === backdrop) close();
  });
  const frame = document.createElement('iframe');
  frame.src = chrome.runtime.getURL('graph.html?mode=center');
  frame.title = 'Notidian 그래프';
  frame.style.cssText = 'width:80vw;height:80vh;border:0;border-radius:8px;background:#fff';
  backdrop.append(frame);
  document.body.append(backdrop);
}

chrome.runtime.onMessage.addListener((message: { type?: string }) => {
  if (message.type === 'close-overlay') close();
  if (message.type === 'toggle-overlay') {
    if (document.getElementById(OVERLAY_ID)) close();
    else open();
  }
});

document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape') close();
});

// Read only the address. Navigation API also covers Notion's client-side page changes.
const launcher = document.createElement('div');
const shadow = launcher.attachShadow({ mode: 'closed' });
const style = document.createElement('style');
style.textContent = `
  :host { all: initial; position: fixed; z-index: 2147483645; right: 12px; bottom: 88px; color-scheme: light dark; }
  button { cursor: pointer; color: CanvasText; background: Canvas; border: 1px solid GrayText;
    border-radius: 20px; padding: 7px 12px; min-height: 36px; font: 600 13px/1.4 system-ui;
    box-shadow: 0 2px 8px #0002; }
  button:focus-visible { outline: 3px solid Highlight; outline-offset: 2px; }
  output { display: block; max-width: 180px; font: 13px system-ui; color: CanvasText; background: Canvas; }
`;
const button = document.createElement('button');
button.type = 'button';
button.textContent = '연결 지도';
button.title = '이 페이지의 연결을 옆 패널에서 보기';
button.setAttribute('aria-label', 'Notidian 연결 지도 열기');
const feedback = document.createElement('output');
shadow.append(style, button, feedback);
button.addEventListener('click', async (event) => {
  if (!event.isTrusted || !documentPageId(location.href)) return;
  feedback.textContent = '';
  try {
    const reply = await chrome.runtime.sendMessage({ type: 'open-page-panel' });
    if (!reply?.ok) throw new Error();
  } catch {
    feedback.textContent = '패널을 열지 못했어요. 페이지를 새로고침하고 다시 눌러 주세요.';
  }
});

let visible = false;
function syncLauncher(): void {
  if (!visible || !documentPageId(location.href)) launcher.remove();
  else if (!launcher.isConnected) document.body.append(launcher);
}
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'local' && changes.pageLauncher) {
    visible = changes.pageLauncher.newValue !== false;
    syncLauncher();
  }
});
void chrome.storage.local.get('pageLauncher').then(value => {
  visible = value.pageLauncher !== false;
  syncLauncher();
});
(window as Window & { navigation?: EventTarget }).navigation?.addEventListener('currententrychange', syncLauncher);
window.addEventListener('pageshow', syncLauncher);
