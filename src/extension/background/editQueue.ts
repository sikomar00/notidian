import { NotionApiError } from '../../notion/endpoints.ts';
import type { MapEdit } from '../../graph/mapEdits.ts';
/** 재시작 시 결과를 알 수 없는 생성 요청은 자동으로 다시 보내지 않는다. */
export type Edit = {
  id: string;
  kind: 'create' | 'rename' | 'move' | 'trash';
  state: 'pending' | 'sending' | 'failed' | 'uncertain';
  error?: string;
  reverseOf?: string;
  reconcile?: boolean;
  sentAt?: string;
  owner?: string;
  payload?: MapEdit;
};

export function recoverEdits(edits: readonly Edit[]): Edit[] {
  return edits.map((edit) =>
    edit.state !== 'sending'
      ? edit
      : {
          ...edit,
          state: edit.kind === 'create' ? 'uncertain' : 'pending',
        },
  );
}

/** 순서를 보존하기 위해 맨 앞 작업이 처리 가능할 때만 돌려준다. */
export function nextEdit(edits: readonly Edit[]): Edit | undefined {
  return edits[0]?.state === 'pending' ? edits[0] : undefined;
}

export interface EditStorage {
  read(): Promise<Edit[]>;
  write(edits: Edit[]): Promise<void>;
}

/** 보내기 전인 생성은 뒤의 이름 변경과 합칠 수 있다. 생성 취소는 임시 ID를 참조하는 작업에도 적용한다. */
export function withoutCreation(items: Edit[], target: string): Edit[] {
  const removed = new Set([target]);
  return items.filter((item) => {
    const edit = item.payload;
    if (!edit || !(removed.has(edit.target) || ('parent' in edit && removed.has(edit.parent)))) return true;
    if (edit.kind === 'create') removed.add(edit.target);
    return false;
  });
}

export function appendEdit(items: Edit[], next: Edit): Edit[] {
  if (items.some((item) => item.id === next.id)) throw new Error('이미 대기 중인 작업입니다');
  const previous = items.find((item) => item.id === next.reverseOf && next.owner === item.owner);
  if (previous?.payload && (previous.state === 'pending' || previous.state === 'failed')) {
    return previous.kind === 'create' ? withoutCreation(items, previous.payload.target) : items.filter((item) => item !== previous);
  }
  const edit = next.payload;
  if (edit) {
    const create = items.find(
      (item) =>
        item.payload?.target === edit.target &&
        item.kind === 'create' &&
        item.owner === next.owner &&
        (item.state === 'pending' || item.state === 'failed'),
    );
    if (create?.payload?.kind === 'create') {
      if (edit.kind === 'trash' && edit.trash) return withoutCreation(items, edit.target);
      if (edit.kind === 'rename') {
        const payload = { ...create.payload, title: edit.title };
        return items.map((item) => (item === create ? { ...item, payload } : item));
      }
    }
  }
  return [...items, next];
}

/** 같은 워커의 동시 변경을 직렬화해 앞의 저장을 덮어쓰지 않는다. */
export function createEditQueue(storage: EditStorage) {
  let tail: Promise<unknown> = Promise.resolve();
  function update(change: (edits: Edit[]) => Edit[]): Promise<void> {
    const task = tail.then(async () => storage.write(change(await storage.read())));
    tail = task.catch(() => undefined);
    return task;
  }
  return {
    async list(): Promise<Edit[]> {
      await tail;
      return storage.read();
    },
    append(edit: Edit): Promise<void> {
      return update((items) => appendEdit(items, edit));
    },
    update,
  };
}

/** 전송 전 상태를 저장해 워커가 종료돼도 생성 요청을 중복 전송하지 않는다. */
export function createEditRunner(queue: ReturnType<typeof createEditQueue>, send: (edit: Edit) => Promise<void>) {
  let running: Promise<void> | undefined;
  return function run(): Promise<void> {
    if (running) return running;
    running = (async () => {
      for (;;) {
        if (!nextEdit(await queue.list())) return;
        let claimed: Edit | undefined;
        await queue.update((items) => {
          const edit = nextEdit(items);
          if (!edit) return items;
          claimed = { ...edit, state: 'sending', sentAt: edit.sentAt ?? new Date().toISOString() };
          return [claimed, ...items.slice(1)];
        });
        if (!claimed) continue;
        const edit: Edit = claimed;
        try {
          await send(edit);
        } catch (error) {
          const uncertain = edit.reconcile || !(error instanceof NotionApiError && error.status < 500);
          const state = edit.kind === 'create' && uncertain ? 'uncertain' : 'failed';
          const message =
            error instanceof NotionApiError && [401, 403, 404].includes(error.status)
              ? '노션 통합의 쓰기 권한과 페이지 연결을 확인해 주세요.'
              : state === 'uncertain'
                ? '노션에서 생성 결과를 확인하지 못했어요. 다시 시도하면 이미 생긴 페이지를 찾아요.'
                : '토큰과 네트워크 연결을 확인해 주세요.';
          await queue.update((items) => items.map((item) => (item.id === edit.id ? { ...item, state, error: message } : item)));
          return;
        }
        await queue.update((items) => items.filter((item) => item.id !== edit.id));
      }
    })().finally(() => {
      running = undefined;
    });
    return running;
  };
}
