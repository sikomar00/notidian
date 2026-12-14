import { searchPagesOnce } from '../../notion/endpoints.ts';
import { cleanTitle } from '../../notion/writeRules.ts';
import { createNotionClient } from '../../notion/http.ts';
import { withRetry } from '../../notion/retry.ts';
import { summarizePage } from '../../notion/pageMapping.ts';
import { createPage, movePage, renameTitle, setTrash, titlePropertyOf } from '../../notion/writes.ts';
import { readToken } from '../tokenStore.ts';
import { openEditStorage, openIdbStore } from './idbStore.ts';
import { createEditQueue, createEditRunner, recoverEdits, withoutCreation } from './editQueue.ts';
import type { Message } from '../messages.ts';

const storage = openEditStorage();
const store = openIdbStore();
const queue = createEditQueue({
  read: storage.read,
  async write(items) {
    await storage.write(items);
    if (items[0]?.state === 'pending' || items[0]?.state === 'sending') await chrome.alarms.create('map-edit-queue', { periodInMinutes: 0.5 });
    else await chrome.alarms.clear('map-edit-queue');
    await chrome.storage.local.set({
      editRevision: crypto.randomUUID(),
      editCount: items.length,
      editError: items[0]?.error ?? '',
      editBlocked: ['failed', 'uncertain'].includes(items[0]?.state ?? '') ? items[0]?.id : null,
    });
  },
});
async function identity() {
  const token = await readToken();
  if (!token || (await chrome.storage.local.get('mapWriting')).mapWriting !== true) throw new Error('설정에서 토큰과 그래프 편집 권한을 확인해 주세요');
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token));
  return { token, owner: Array.from(new Uint8Array(bytes)).join('.') };
}
const run = createEditRunner(queue, async (item) => {
  const { owner, token } = await identity();
  const edit = item.payload;
  if (!edit || item.owner !== owner) throw new Error('연결이 바뀌었어요');
  const client = createNotionClient(token, {
    allowWrite: true,
    beforeSend: async () => {
      if ((await queue.list())[0]?.id !== item.id || (await identity()).owner !== owner) throw new Error('연결이 바뀌었어요');
    },
  });
  const request = withRetry(client);
  const pages = await store.listPages();
  const resolve = (id: string) => pages.find((p) => p.localId === id)?.id ?? id;
  const target = resolve(edit.target);
  const parent = 'parent' in edit ? resolve(edit.parent) : '';
  const titleProperty = edit.kind === 'create' && edit.database ? await titlePropertyOf(request, parent) : undefined;
  let recovered;
  if (edit.kind === 'create' && item.reconcile) {
    if (pages.some((p) => p.localId === edit.target)) return;
    // 검색 색인 지연 중에도 생성 요청을 재전송하지 않는다.
    const matches = [];
    let cursor: string | undefined;
    do {
      const batch = await searchPagesOnce(request, cursor);
      for (const candidate of batch.results) {
        const page = summarizePage(candidate);
        if (
          page &&
          !pages.some((p) => p.id === page.id && !p.localId && p.readAt && p.readAt < (item.sentAt ?? '')) &&
          (page.parentPageId ?? page.databaseId) === parent &&
          page.title === cleanTitle(edit.title) &&
          typeof candidate.created_time === 'string' &&
          Math.abs(Date.parse(candidate.created_time) - Date.parse(item.sentAt ?? '')) <= 60_000
        )
          matches.push(candidate);
      }
      cursor = batch.nextCursor;
    } while (cursor);
    if (matches.length !== 1) throw new Error('노션에서 생성 결과를 확인해 주세요');
    recovered = matches[0];
  }
  const existing = edit.kind === 'create' && pages.find((p) => p.localId === edit.target);
  const result =
    recovered ??
    (existing
      ? await setTrash(request, existing.id, false)
      : edit.kind === 'create'
        ? await createPage(request, { kind: edit.database ? 'dataSource' : 'page', id: parent }, { title: edit.title, titleProperty })
        : edit.kind === 'move'
          ? await movePage(request, target, parent)
          : edit.kind === 'rename'
            ? await renameTitle(request, target, { title: edit.title })
            : await setTrash(request, target, edit.trash));
  const summary = summarizePage(result);
  if (!summary) throw new Error('노션 응답을 확인해 주세요');
  const old = await store.getPage(summary.id);
  await store.putPage({
    ...old,
    blockParentId: undefined,
    parentPageId: summary.blockParentId && summary.blockParentId===old?.blockParentId ? old?.parentPageId : undefined,
    ...summary,
    localId: edit.kind === 'create' ? edit.target : old?.localId,
    writtenAt: new Date().toISOString(),
    checkedAt:new Date().toISOString(),
    textVersion: undefined,
    prefetched: undefined,
    status: 'ok',
    failCount: 0,
  });
});
const ready = queue.update(recoverEdits);
void ready.then(run);
chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === 'map-edit-queue') void ready.then(run);
});

async function accept(message: Extract<Message, { type: 'map-edit' | 'map-queue' }>) {
  await ready;
  if (message.type === 'map-edit') {
    const { owner } = await identity();
    await queue.append({ id: message.id, reverseOf: message.reverseOf, kind: message.edit.kind, owner, state: 'pending', payload: message.edit });
  } else {
    await queue.update((items) => {
      const first = items[0];
      if (!first || first.id !== message.id || !['failed', 'uncertain'].includes(first.state)) return items;
      if (message.action === 'retry') return [{ ...first, reconcile: first.state === 'uncertain', state: 'pending' }, ...items.slice(1)];
      return first.payload?.kind === 'create' ? withoutCreation(items, first.payload.target) : items.slice(1);
    });
  }
}

export async function discardQueue() {
  await ready;
  await queue.update(() => []);
}

let acceptance: Promise<void> = Promise.resolve();
export function handleMapMessage(message: Extract<Message, { type: 'map-edit' | 'map-queue' }>) {
  const accepted = acceptance.then(() => accept(message));
  acceptance = accepted.catch(() => undefined);
  return accepted.then(run);
}
