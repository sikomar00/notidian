import type { PageRecord } from './types.ts';

export type MapEdit =
  | { kind: 'create'; target: string; parent: string; title: string; database?: boolean }
  | { kind: 'rename'; target: string; title: string }
  | { kind: 'move'; target: string; parent: string }
  | { kind: 'trash'; target: string; trash: boolean };

export function projectPages(records: PageRecord[], edits: MapEdit[]): PageRecord[] {
  const pages = new Map(records.map((p) => [p.id, p]));
  const aliases = new Map(records.map((p) => [p.localId, p.id]));
  for (const edit of edits) {
    const id = aliases.get(edit.target) ?? edit.target;
    const page = pages.get(id);
    if (edit.kind === 'create' && !page) {
      const parent = aliases.get(edit.parent) ?? edit.parent;
      pages.set(id, {
        id,
        title: edit.title,
        kind: edit.database ? 'dbItem' : 'page',
        status: 'ok',
        ...(edit.database ? { databaseId: parent } : { parentPageId: parent }),
        url: '',
        lastEdited: '',
        failCount: 0,
      });
    } else if (page && edit.kind === 'create' && page.inTrash) pages.set(id, { ...page, inTrash: false });
    else if (page && edit.kind === 'rename') pages.set(id, { ...page, title: edit.title });
    else if (page && edit.kind === 'move') pages.set(id, { ...page, parentPageId: aliases.get(edit.parent) ?? edit.parent });
    else if (page && edit.kind === 'trash') pages.set(id, { ...page, inTrash: edit.trash });
  }
  const hidden = new Set<string>();
  const children = new Map<string, string[]>();
  for (const page of pages.values()) {
    if (!page.parentPageId) continue;
    const group = children.get(page.parentPageId) ?? [];
    group.push(page.id);
    children.set(page.parentPageId, group);
  }
  const stack = [...pages.values()].filter((p) => p.inTrash).map((p) => p.id);
  while (stack.length) {
    const id = stack.pop()!;
    if (hidden.has(id)) continue;
    hidden.add(id);
    stack.push(...(children.get(id) ?? []));
  }
  return [...pages.values()].filter((p) => !hidden.has(p.id));
}
