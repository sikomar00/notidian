import type { PageRecord } from './types.ts';

export function mapLayout(pages: PageRecord[], root: string | string[], expanded: ReadonlyMap<string, boolean>, created: ReadonlyMap<string, number> = new Map()) {
  const children = new Map<string, PageRecord[]>();
  const points: { page: PageRecord; x: number; y: number; open: boolean; children: PageRecord[] }[] = [];
  const seen = new Set<string>();
  const roots = new Set(typeof root === 'string' ? [root] : root);
  for (const p of pages) {
    if (!p.parentPageId || roots.has(p.id)) continue;
    const group = children.get(p.parentPageId) ?? [];
    group.push(p);
    children.set(p.parentPageId, group);
  }
  let row = 0;
  function visit(page: PageRecord, depth: number): number {
    seen.add(page.id);
    const group = (children.get(page.id) ?? []).sort((a, b) => {
      const first = created.get(a.localId ?? a.id),
        second = created.get(b.localId ?? b.id);
      if (first !== undefined || second !== undefined) return (first ?? -1) - (second ?? -1);
      return a.title.localeCompare(b.title, 'ko');
    });
    const open = expanded.get(page.id) ?? expanded.get(page.localId ?? '') ?? depth < 2;
    const point = { page, x: depth * 224, y: 0, open, children: group };
    points.push(point);
    const ys: number[] = [];
    if (open) for (const child of group) if (!seen.has(child.id)) ys.push(visit(child, depth + 1));
    point.y = ys.length ? (ys[0]! + ys[ys.length - 1]!) / 2 : row++ * 52;
    return point.y;
  }
  const records = new Map(pages.map((page) => [page.id, page]));
  for (const id of roots) {
    const page = records.get(id);
    if (page) visit(page, 0);
  }
  return points;
}
