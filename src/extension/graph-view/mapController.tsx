import { render } from 'preact';
import { databaseIdOf } from '../../graph/databases.ts';
import type { DatabasePlace } from '../../graph/databases.ts';
import { projectPages } from '../../graph/mapEdits.ts';
import type { PageRecord, RawLink } from '../../graph/types.ts';
import type { NodeRow } from '../../graph/rows.ts';
import { openEditStorage } from '../background/idbStore.ts';
import type { IndexStore } from '../background/types.ts';
import { byId } from '../dom.ts';
import { EditStatus } from '../ui/EditStatus.tsx';
import { createTitleInput, saveChange, setupUndo } from './editActions.ts';
import { MapView } from './mapView.tsx';

interface MapDeps {
  demo: boolean;
  store: IndexStore;
  pages(): PageRecord[];
  places(): Readonly<Record<string, DatabasePlace>>;
  name(id: string): string;
  select(id: string): void;
  selectCreated(id: string): void;
  open(id: string): void;
}

export function createMapController(deps: MapDeps) {
  let writable = false;
  let initial = '';
  const panel = byId('map-view');
  const queue = openEditStorage();
  const report = (text: string) => {
    byId('notice').textContent = text;
  };
  if (!deps.demo) render(<EditStatus />, byId('edit-status'));
  setupUndo(() => writable, report);

  function draw() {
    if (panel.hidden) return;
    const leaves: PageRecord[] = [];
    for (const [id, place] of Object.entries(deps.places())) {
      if (place.parentPageId)
        leaves.push({
          id: 'db:' + id,
          title: deps.name(id),
          kind: 'dbItem',
          parentPageId: place.parentPageId,
          status: 'ok',
          failCount: 0,
          url: place.url ?? '',
          lastEdited: '',
        });
    }
    const pages = [...deps.pages().filter((p) => p.kind === 'page'), ...leaves];
    render(<MapView pages={pages} initial={initial} writable={writable} demo={deps.demo} select={deps.select} openPage={deps.open} />, panel);
  }

  return {
    draw,
    show(open: boolean, selected: string | null) {
      panel.hidden = !open;
      initial = selected ?? '';
      if (open) draw();
      else render(null, panel);
    },
    async read(): Promise<[PageRecord[], RawLink[]]> {
      const [records, edits, links] = await Promise.all([deps.store.listPages(), queue.read(), deps.store.allLinks()]);
      const blocked = edits[0]?.state === 'uncertain' || edits[0]?.state === 'failed';
      const targets = new Set(blocked ? edits.map((e) => e.payload?.target) : []);
      const pages = projectPages(
        records,
        edits.flatMap((e) => e.payload ?? []),
      ).map((p) => (targets.has(p.id) || (p.localId && targets.has(p.localId)) ? { ...p, editFailed: true } : p));
      const visible = new Set(pages.map((p) => p.id));
      const hidden = new Set(records.filter((p) => !visible.has(p.id)).map((p) => p.id));
      return [pages, links.filter((l) => !hidden.has(l.from) && !hidden.has(l.to))];
    },
    async watch(refresh: () => void, reload: () => void) {
      writable = (await chrome.storage.local.get('mapWriting')).mapWriting === true;
      chrome.storage.onChanged.addListener((changes) => {
        if (changes.mapWriting) {
          writable = changes.mapWriting.newValue === true;
          draw();
          refresh();
        }
        if (changes.editRevision) reload();
      });
    },
    selection(row?: NodeRow) {
      const add = byId<HTMLButtonElement>('add-child');
      add.hidden = !writable || !row || row.unreadable || !['page', 'database'].includes(row.kind);
      add.textContent = row?.kind === 'database' ? '+ 항목' : '+ 하위 페이지';
      add.onclick = () => {
        if (!row || !writable) return;
        createTitleInput(document.activeElement instanceof HTMLElement ? document.activeElement : add, (title) => {
          const target = 'local-' + crypto.randomUUID();
          deps.selectCreated(target);
          void saveChange(
            { kind: 'create', target, parent: databaseIdOf(row.id) ?? row.id, database: row.kind === 'database', title },
            { kind: 'trash', target, trash: true },
          ).catch((error) => report(String(error)));
        });
      };
    },
  };
}
