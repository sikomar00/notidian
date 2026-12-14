// 임시: 쓰기 API 실제 시험 페이지(S-10~S-13, docs/spike-guide.md). 사용자 QA를 마치면 지운다
import '../ui.css';
import './spike.css';
import { byId } from '../dom.ts';
import type { Message, SpikeWriteReply } from '../messages.ts';
import type { SpikeInput, SpikeStep } from '../../notion/spikeWrite.ts';
import { urlToPageId } from '../../notion/urlToPageId.ts';

const field = (id: string): string => (byId(id) as HTMLInputElement).value.trim();
const state = byId('state');
const MARK = (pass: boolean | null): string => (pass === null ? '관찰' : pass ? '통과' : '실패');

function readInput(): SpikeInput | string {
  const parentId = urlToPageId(field('parent'));
  if (!parentId) return '상위 페이지 주소를 노션 페이지 주소로 넣어 주세요';
  const databaseId = field('database') ? urlToPageId(field('database')) : undefined;
  const columnPageId = field('column') ? urlToPageId(field('column')) : undefined;
  if (databaseId === null || columnPageId === null) return '선택 칸의 주소가 노션 주소가 아니에요';
  const moveColumnPage = (byId('move-column') as HTMLInputElement).checked;
  return { parentId, ...(databaseId ? { databaseId } : {}), ...(columnPageId ? { columnPageId, moveColumnPage } : {}) };
}

function show(steps: SpikeStep[]): void {
  const rows = steps.map((step) => {
    const row = document.createElement('tr');
    row.dataset.pass = String(step.pass);
    for (const text of [step.id, step.label, MARK(step.pass), step.detail, String(step.ms)]) row.insertCell().textContent = text;
    return row;
  });
  byId('results').querySelector('tbody')?.replaceChildren(...rows);
  byId('results').hidden = false;
  byId('copy').hidden = false;
  byId('copy').onclick = () => {
    const text = steps.map((step) => `${step.id} | ${step.label} | ${MARK(step.pass)} | ${step.detail} | ${step.ms}ms`).join('\n');
    void navigator.clipboard.writeText(`${navigator.userAgent.match(/Chrome\/[\d.]+/)?.[0] ?? ''}\n${text}`).then(() => (state.textContent = '복사했어요'));
  };
}

byId('form').addEventListener('submit', (event) => {
  event.preventDefault();
  const input = readInput();
  if (typeof input === 'string') {
    state.textContent = input;
    return;
  }
  if (!confirm('상위 페이지 아래에 시험 페이지를 만들고, 끝나면 휴지통으로 보냅니다. 진행할까요?')) return;
  (byId('run') as HTMLButtonElement).disabled = true;
  state.textContent = '시험 중… (20~40초)';
  const message: Message = { type: 'spike-write', input };
  void (chrome.runtime.sendMessage(message) as Promise<SpikeWriteReply>)
    .then((reply) => {
      if (!reply.ok) {
        state.textContent = reply.message;
        return;
      }
      const failed = reply.steps.filter((step) => step.pass === false).length;
      state.textContent = failed === 0 ? '끝: 실패 없음' : `끝: 실패 ${failed}개`;
      show(reply.steps);
    })
    .catch((error: unknown) => {
      state.textContent = `확장 내부 연결이 끊겼어요: ${error instanceof Error ? error.message : String(error)}. 노션에서 "Notidian 쓰기 시험" 페이지를 확인해 주세요`;
    })
    .finally(() => {
      (byId('run') as HTMLButtonElement).disabled = false;
    });
});
