import type { MapEdit } from '../graph/mapEdits.ts';
import type { SpikeInput, SpikeStep } from '../notion/spikeWrite.ts';

export type ViewMode = 'side' | 'center' | 'full';
export type TokenKind = 'internal' | 'pat';
export type IndexCommand = 'start' | 'stop' | 'clear';

export type Message =
  | { type: 'save-token'; token: string; kind: TokenKind }
  | { type: 'token-session'; sessionOnly: boolean }
  | { type: 'clear-token' }
  | { type: 'map-writing'; enabled: boolean }
  | { type: 'map-edit'; id:string; reverseOf?:string; edit: MapEdit }
  | { type: 'map-queue'; action: 'retry' | 'cancel'; id: string }
  | { type: 'index'; command: IndexCommand }
  | { type: 'toggle-overlay' }
  | { type: 'close-overlay' }
  // 임시: 쓰기 API 실제 시험(S-10~S-13). 시험 페이지를 지울 때 같이 지운다
  | { type: 'spike-write'; input: SpikeInput };

export type SpikeWriteReply = { ok: true; steps: SpikeStep[] } | { ok: false; message: string };

/** 저장에 성공하면 읽을 수 있는 페이지 수를 함께 준다(확인에 실패하면 수가 없다). */
export type SaveTokenReply = { ok: true; pageCount?: number; more?: boolean } | { ok: false; message: string };

export function isViewMode(value: unknown): value is ViewMode {
  return value === 'side' || value === 'center' || value === 'full';
}
