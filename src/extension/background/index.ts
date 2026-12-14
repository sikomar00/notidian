import { discardQueue, handleMapMessage } from './mapWriter.ts';
import './autoRefresh.ts';
import './dispatch.ts';
import type { Message } from '../messages.ts';
import { clearToken, setSessionOnly } from '../tokenStore.ts';
import { handleIndexCommand, saveToken, stopIfRunning } from './indexer.ts';
import { runSpikeWrite } from './spikeWrite.ts';

const EXTENSION_PAGES = chrome.runtime.getURL('');

chrome.runtime.onMessage.addListener((message: Message, sender, sendResponse) => {
  if (sender.id !== chrome.runtime.id) return false;
  // 토큰·색인 요청은 확장 자신의 페이지에서만 받는다(콘텐츠 스크립트는 notion 페이지 주소로 보인다)
  const fromExtensionPage = sender.url?.startsWith(EXTENSION_PAGES) === true;
  if (message.type === 'close-overlay' && sender.tab?.id !== undefined) {
    void chrome.tabs.sendMessage(sender.tab.id, message).catch(() => undefined);
    return false;
  }
  if (!fromExtensionPage) return false;
  if (message.type === 'map-writing' && new URL(sender.url!).pathname === '/options.html') {
    void chrome.storage.local.set({mapWriting:message.enabled === true}).then(()=>message.enabled ? undefined : discardQueue()).then(()=>sendResponse({ok:true}));
    return true;
  }
  if (message.type === 'map-edit' || message.type === 'map-queue') {
    if (new URL(sender.url!).searchParams.has('demo')) return false;
    void handleMapMessage(message).then(() => sendResponse({ ok: true }), () => sendResponse({ ok: false, message: '변경을 저장하지 못했어요. 편집 설정과 토큰을 확인해 주세요.' }));
    return true;
  }
  if (message.type === 'save-token') {
    void saveToken(message.token, message.kind).then(async reply=>{ if(reply.ok) await discardQueue(); sendResponse(reply); });
    return true;
  }
  if (message.type === 'token-session' || message.type === 'clear-token') {
    const task = message.type === 'clear-token' ? stopIfRunning().then(clearToken).then(discardQueue) : setSessionOnly(message.sessionOnly);
    task.then(
      () => sendResponse({ ok: true }),
      (error: unknown) => sendResponse({ ok: false, message: error instanceof Error ? error.message : String(error) }),
    );
    return true;
  }
  // 임시 쓰기 시험은 시험용 빌드(--mode spike)에서만 받는다. 보통 빌드에서는 이 코드가 빠진다
  if (import.meta.env.MODE === 'spike' && message.type === 'spike-write') {
    void runSpikeWrite(message.input).then(sendResponse);
    return true;
  }
  if (message.type === 'index') {
    void handleIndexCommand(message.command).then(
      () => sendResponse({ ok: true }),
      () => sendResponse({ ok: false }),
    );
    return true;
  }
  return false;
});
