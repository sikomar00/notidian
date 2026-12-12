// 임시: 쓰기 API 실제 시험(S-10~S-13). 시험 페이지(spike-write.html)에서만 부른다. 사용자 QA를 마치면 지운다
import { createNotionClient } from '../../notion/http.ts';
import { withRetry } from '../../notion/retry.ts';
import { runWriteSpike } from '../../notion/spikeWrite.ts';
import type { SpikeInput } from '../../notion/spikeWrite.ts';
import type { SpikeWriteReply } from '../messages.ts';
import { readToken } from '../tokenStore.ts';
import type { Progress } from './types.ts';

/** 사용자가 시험 페이지에서 직접 누른 경우에만 쓰기 클라이언트를 만든다. 토큰은 워커 밖으로 내보내지 않는다 */
export async function runSpikeWrite(input: SpikeInput): Promise<SpikeWriteReply> {
  const token = await readToken();
  if (!token) return { ok: false, message: '토큰이 없어요. 설정 화면에서 먼저 토큰을 저장하세요' };
  // 색인과 같이 돌면 요청 간격이 둘로 나뉘어 호출 제한(429)에 걸린다
  const { progress } = (await chrome.storage.local.get('progress')) as { progress?: Progress };
  if (progress?.phase === 'running') return { ok: false, message: '연결 지도를 만드는 중이에요. 끝난 뒤 다시 시험하세요' };
  try {
    const request = withRetry(createNotionClient(token, { allowWrite: true }));
    return { ok: true, steps: await runWriteSpike(request, input) };
  } catch (error) {
    return { ok: false, message: error instanceof Error ? error.message : String(error) };
  }
}
