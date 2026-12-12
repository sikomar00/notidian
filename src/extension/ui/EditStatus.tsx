import { useEffect, useState } from 'preact/hooks';

export function EditStatus() {
  const [state, set] = useState({ count: 0, blocked: '', error: '' });
  useEffect(() => {
    const load = () =>
      void chrome.storage.local
        .get(['editCount', 'editBlocked', 'editError'])
        .then((s) => set({ count: Number(s.editCount) || 0, blocked: String(s.editBlocked || ''), error: String(s.editError || '') }));
    const listener = (changes: Record<string, chrome.storage.StorageChange>) => {
      if (changes.editRevision) load();
    };
    chrome.storage.onChanged.addListener(listener);
    load();
    return () => chrome.storage.onChanged.removeListener(listener);
  }, []);
  function change(action: 'retry' | 'cancel') {
    void chrome.runtime.sendMessage({ type: 'map-queue', action, id: state.blocked });
  }
  return state.count ? (
    <span role="status">
      노션에 저장 안 된 변경 {state.count}개{' '}
      {state.blocked && (
        <>
          {' '}
          · {state.error || '노션 저장 결과를 확인해 주세요.'} <button onClick={() => change('retry')}>다시 시도</button>
          <button onClick={() => change('cancel')}>취소</button>
        </>
      )}
    </span>
  ) : null;
}
