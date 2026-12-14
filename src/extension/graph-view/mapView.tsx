import type { ComponentChildren } from 'preact';
import { useState, useRef, useEffect, useLayoutEffect } from 'preact/hooks';
import type { PageRecord } from '../../graph/types.ts';
import type { MapEdit } from '../../graph/mapEdits.ts';
import { mapLayout } from '../../graph/mapLayout.ts';
import { cleanTitle } from '../../notion/writeRules.ts';

import { saveChange } from './editActions.ts';

export function MapView({
  pages,
  initial,
  writable,
  demo,
  select,
  openPage,
  storageKey = demo ? 'demoMapPages' : 'defaultMapPages',
  mapControls,
}: {
  storageKey?: string;
  mapControls?: ComponentChildren;
  pages: PageRecord[];
  initial: string;
  writable: boolean;
  demo: boolean;
  select: (id: string) => void;
  openPage: (id: string) => void;
}) {
  function readRoots(): string[] {
    const stored = localStorage.getItem(storageKey);
    if (stored === null) return initial && pages.some((p) => p.kind === 'page' && p.id === initial) ? [initial] : [];
    try {
      const ids: unknown = JSON.parse(stored);
      return Array.isArray(ids) ? ids.filter((id): id is string => typeof id === 'string') : [];
    } catch {
      return [];
    }
  }
  const [roots, setRoots] = useState(readRoots);
  const [picking, setPicking] = useState(false);
  const [upgrade, setUpgrade] = useState(false);
  useEffect(() => {
    if (roots.length && localStorage.getItem(storageKey) === null) localStorage.setItem(storageKey, JSON.stringify(roots));
    const refresh = (event: StorageEvent) => {
      if (event.key === null || event.key === storageKey) setRoots(event.newValue === null ? [] : readRoots());
    };
    window.addEventListener('storage', refresh);
    return () => window.removeEventListener('storage', refresh);
  }, [storageKey]);
  function updateRoots(update: (current: string[]) => string[]) {
    const next = update(readRoots());
    localStorage.setItem(storageKey, JSON.stringify(next));
    setRoots(next);
  }
  function addRoot(id: string) {
    updateRoots((current) => [...new Set([...current, id])]);
    setPicking(false);
    search('');
  }
  const [chosen, choose] = useState(initial);
  const [expanded, expand] = useState(new Map<string, boolean>());
  const [draft, setDraft] = useState<{ kind: 'rename' | 'create'; id: string; title: string } | null>(null);
  const [topic, setTopic] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);
  useLayoutEffect(() => {
    if (draft) {
      input.current?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
      input.current?.focus();
      input.current?.select();
    }
  }, [draft?.kind, draft?.id]);
  const [query, search] = useState('');
  const [moving, move] = useState('');
  const [zoom, scale] = useState(1);
  const [error, report] = useState('');
  const resolve = (id: string) => pages.find((p) => p.localId === id)?.id ?? id;
  const active = resolve(chosen),
    rootIds = new Set(roots.map(resolve));
  const created = useRef(new Map<string, number>());
  const points = mapLayout(pages, [...rootIds], expanded, created.current);
  const byId = new Map(points.map((p) => [p.page.id, p]));
  const draftPoint = draft ? byId.get(resolve(draft.id)) : undefined;
  const focus = (id: string) => {
    choose(id);
    document.getElementById('branch-' + id)?.focus();
  };
  useEffect(() => {
    if (chosen && !draft && document.activeElement?.matches('body, #map-view input')) document.getElementById('branch-' + active)?.focus();
  }, [active, draft, points.length]);
  function save(edit: MapEdit, inverse: MapEdit) {
    if (!writable) return;
    report('');
    if (edit.kind === 'create') created.current.set(edit.target, created.current.size);
    void saveChange(edit, inverse).catch((e) => report(String(e)));
  }
  function changeParent(from: string, to: string) {
    const old = byId.get(from)?.page.parentPageId;
    if (byId.get(from)?.page.kind !== 'page' || byId.get(from)?.page.status !== 'ok' || byId.get(to)?.page.kind !== 'page') return;
    if (!writable || !old || !byId.has(to) || rootIds.has(from) || old === to || byId.get(to)?.page.status === 'unreadable') return;
    const seen = new Set([from]);
    for (let p = byId.get(to); p; p = byId.get(p.page.parentPageId ?? '')) {
      if (seen.has(p.page.id)) return;
      seen.add(p.page.id);
    }
    if (byId.get(from)?.page.blockParentId && !confirm('원래 칸에서 빠져나와요. 되돌려도 원래 페이지 맨 끝으로 가요. 옮길까요?')) return;
    save({ kind: 'move', target: from, parent: to }, { kind: 'move', target: from, parent: old });
    expand(new Map(expanded).set(to, true));
    move('');
  }
  function begin(id: string, rename = false) {
    const page = byId.get(id)?.page;
    if (!writable || !page || page.status === 'unreadable' || page.kind !== 'page') return;
    setDraft({ kind: rename ? 'rename' : 'create', id, title: rename ? page.title : '' });
  }
  function commit() {
    if (!draft || !writable) return;
    const title = cleanTitle(draft.title);
    if (!title) {
      setDraft(null);
      return;
    }
    if (draft.kind === 'create') {
      const target = 'local-' + crypto.randomUUID();
      save({ kind: 'create', target, parent: draft.id, title }, { kind: 'trash', target, trash: true });
      expand(new Map(expanded).set(resolve(draft.id), true));
      choose(target);
    } else
      save({ kind: 'rename', target: draft.id, title }, { kind: 'rename', target: draft.id, title: byId.get(resolve(draft.id))?.page.title ?? title });
    setDraft(null);
  }
  const width = points.reduce((n, p) => Math.max(n, p.x + 202), 210),
    height = points.reduce((n, p) => Math.max(n, p.y + 48), 48);
  const pan = useRef<{ x: number; y: number; left: number; top: number } | null>(null);
  return (
    <div
      onWheel={(e) => {
        if (!e.ctrlKey && !e.metaKey) return;
        e.preventDefault();
        scale(Math.max(0.2, Math.min(2, zoom * (e.deltaY < 0 ? 1.1 : 0.9))));
      }}
      onPointerDown={(e) => {
        if ((e.target as Element).closest('button,input,form,select,label')) return;
        const box = document.getElementById('map-view')!;
        pan.current = { x: e.clientX, y: e.clientY, left: box.scrollLeft, top: box.scrollTop };
        e.currentTarget.setPointerCapture(e.pointerId);
      }}
      onPointerMove={(e) => {
        if (pan.current)
          document.getElementById('map-view')!.scrollTo(pan.current.left + pan.current.x - e.clientX, pan.current.top + pan.current.y - e.clientY);
      }}
      onPointerUp={() => (pan.current = null)}
      onPointerCancel={() => (pan.current = null)}
      onKeyDown={(e) => {
        if (e.isComposing || e.keyCode === 229 || e.target instanceof HTMLInputElement) return;
        if (e.key === 'Escape') {
          e.stopPropagation();
          move('');
          document.getElementById('view-map')?.focus();
          return;
        }
      }}
    >
      <p role="status">
        {error || (demo ? '예시에서는 노션에 쓰지 않아요' : writable ? 'Tab 하위 가지 · Enter 옆 가지 · F2 이름 변경 · Esc 맵 나가기' : '읽기 모드')}
      </p>
      {mapControls ?? <>
      <button onClick={() => setUpgrade(!upgrade)} aria-expanded={upgrade}>새 맵 만들기</button>
      {upgrade && <p role="status">기본 맵에는 여러 페이지를 무료로 담을 수 있어요. 추가 맵은 유료 기능으로 준비 중이에요.</p>}
      </>}
      {!points.length || picking ? (
        <>
          <label>
            {topic === null ? '어떤 페이지에서 시작할까요?' : '새 주제를 둘 상위 페이지'}{' '}
            <input value={query} onInput={(e) => search(e.currentTarget.value)} />
          </label>
          {picking && <button onClick={() => { setPicking(false); setTopic(null); }}>닫기</button>}
          {writable && <button onClick={() => setTopic(topic === null ? '' : null)}>{topic === null ? '새 주제로 시작' : '취소'}</button>}
          {topic !== null && writable && <input aria-label="새 주제 제목" value={topic} onInput={(e) => setTopic(e.currentTarget.value)} />}
          {pages
            .filter((p) => (topic === null ? !rootIds.has(p.id) : p.status === 'ok') && p.kind === 'page' && p.title.includes(query))
            .slice(0, 100)
            .map((p) => (
              <button
                onClick={() => {
                  if (topic !== null && writable) {
                    if (!cleanTitle(topic) || p.status !== 'ok') return;
                    const target = 'local-' + crypto.randomUUID();
                    save({ kind: 'create', target, parent: p.id, title: cleanTitle(topic) }, { kind: 'trash', target, trash: true });
                    setTopic(null);
                    addRoot(target);
                    choose(target);
                  } else {
                    addRoot(p.id);
                    choose(p.id);
                  }
                }}
              >
                {p.title}
              </button>
            ))}
        </>
      ) : (
        <>
          <button onClick={() => setPicking(true)}>페이지 추가</button>
          <button disabled={!rootIds.has(active)} onClick={() => updateRoots((ids) => ids.filter((id) => resolve(id) !== active))}>맵에서 빼기</button>
          <button aria-label="축소" onClick={() => scale(Math.max(0.4, zoom - 0.2))}>
            −
          </button>
          <button aria-label="확대" onClick={() => scale(Math.min(2, zoom + 0.2))}>
            ＋
          </button>
          <button onClick={() => scale(Math.max(0.2, Math.min(1, (document.getElementById('map-view')!.clientWidth - 40) / width)))}>맞춤</button>
          {writable && (
            <>
              <button onClick={() => begin(active)}>하위 가지</button>
              <button onClick={() => begin(active, true)}>이름 변경</button>
              <button disabled={rootIds.has(active)} onClick={() => move(active)}>
                옮기기
              </button>
            </>
          )}
          {moving && <p>옮겨 넣을 부모 가지를 선택하세요.</p>}
          <div style={{ width: width * zoom+'px', height: height * zoom+'px' }}>
            <div class="map-tree" role="tree" aria-label="하위 페이지" style={{ width:width+'px', height:height+'px', transform: 'scale(' + zoom + ')' }}>
              {draft && writable && (
                <form
                  class="branch-editor"
                  style={{
                    left: (draftPoint?.x ?? 0) + (draft.kind === 'create' ? 220 : 0)+'px',
                    top: (draftPoint?.y ?? 0) + (draft.kind === 'create' ? 37 : 0)+'px',
                  }}
                  onSubmit={(e) => {
                    e.preventDefault();
                    commit();
                  }}
                >
                  <input
                    ref={input}
                    aria-label="가지 이름"
                    value={draft.title}
                    onInput={(e) => setDraft({ ...draft, title: e.currentTarget.value })}
                    onKeyDown={(e) => {
                      if ((e.isComposing || e.keyCode === 229) && ['Tab', 'Enter', 'Escape'].includes(e.key)) e.preventDefault();
                      if ((e.isComposing || e.keyCode === 229) && e.key === 'Escape') e.stopPropagation();
                      if (!e.isComposing && e.keyCode !== 229 && e.key === 'Escape') {
                        e.stopPropagation();
                        setDraft(null);
                      }
                    }}
                  />
                  <button>저장</button>
                </form>
              )}
              <svg width={width} height={height} aria-hidden="true">
                {points.map((p) => {
                  const parent = byId.get(p.page.parentPageId ?? '');
                  if (!parent || rootIds.has(p.page.id)) return null;
                  const x = parent.x + 180,
                    y = parent.y + 18,
                    mid = (x + p.x) / 2;
                  return <path d={`M${x} ${y} C${mid} ${y} ${mid} ${p.y + 18} ${p.x} ${p.y + 18}`} />;
                })}
              </svg>
              {points.map(({ page: p, x, y, children, open }) => (
                <div key={p.id} class="map-branch" data-unreadable={p.status==='unreadable'} style={{ left:x+'px', top:y+'px' }}>
                  <button
                    id={'branch-' + p.id}
                    role="treeitem"
                    aria-level={1 + x / 224}
                    aria-selected={p.id === active}
                    aria-expanded={children.length ? open : undefined}
                    tabIndex={p.id === active || (!byId.has(active) && p.id === points[0]?.page.id) ? 0 : -1}
                    title={p.title}
                    draggable={writable && !rootIds.has(p.id) && p.status === 'ok' && p.kind === 'page'}
                    onDragStart={(e) => e.dataTransfer?.setData('text/plain', p.id)}
                    onDragOver={(e) => e.preventDefault()}
                    onDrop={(e) => {
                      e.preventDefault();
                      if (writable) changeParent(e.dataTransfer?.getData('text/plain') ?? '', p.id);
                    }}
                    onFocus={() => {
                      choose(p.id);
                      select(p.id);
                    }}
                    onClick={() => (moving ? changeParent(moving, p.id) : focus(p.id))}
                    onDblClick={() => begin(p.id, true)}
                    onKeyDown={(e) => {
                      if (e.isComposing || e.keyCode === 229) return;
                      if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
                        e.preventDefault();
                        openPage(p.id);
                        return;
                      }
                      if (e.metaKey || e.ctrlKey) return;
                      const parent = rootIds.has(p.id) ? undefined : byId.get(p.parentPageId ?? '');
                      const siblings = parent?.children ?? points.filter((point) => point.x === 0).map((point) => point.page),
                        i = siblings.findIndex((s) => s.id === p.id);
                      if (writable && e.altKey && e.shiftKey && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) {
                        const to = e.key === 'ArrowLeft' ? parent?.page.parentPageId : siblings[i - 1]?.id;
                        if (to) changeParent(p.id, to);
                      } else if (e.key === ' ') expand(new Map(expanded).set(p.id, !open));
                      else if (e.key === 'ArrowLeft') focus(parent?.page.id ?? p.id);
                      else if (e.key === 'ArrowRight') {
                        if (!open) expand(new Map(expanded).set(p.id, true));
                        else focus(children[0]?.id ?? p.id);
                      } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') focus(siblings[i + (e.key === 'ArrowDown' ? 1 : -1)]?.id ?? p.id);
                      else if (!writable || p.status !== 'ok' || p.kind !== 'page') return;
                      else if (moving && e.key === 'Enter') changeParent(moving, p.id);
                      else if (e.key === 'F2') begin(p.id, true);
                      else if ((e.key === 'Tab' && !e.shiftKey) || e.key === 'Enter') begin(e.key === 'Tab' ? p.id : (parent?.page.id ?? p.id));
                      else if (
                        (e.key === 'Delete' || e.key === 'Backspace') &&
                        !rootIds.has(p.id) &&
                        (!children.length || confirm('하위 페이지도 함께 노션 휴지통으로 보낼까요?'))
                      ) {
                        save({ kind: 'trash', target: p.id, trash: true }, { kind: 'trash', target: p.id, trash: false });
                        focus(parent?.page.id ?? points[0]!.page.id);
                        report('휴지통으로 보냈어요. Ctrl Z 또는 ⌘Z로 되돌릴 수 있어요.');
                      } else return;
                      e.preventDefault();
                    }}
                  >
                    {p.title || '제목 없음'}
                    {p.editFailed && ' · 저장 안 됨'}
                  </button>
                  {children.length > 0 && (
                    <button aria-label={open ? '접기' : '펴기'} onClick={() => expand(new Map(expanded).set(p.id, !open))}>
                      {open ? '▾' : '▸'}
                    </button>
                  )}
                </div>
              ))}
            </div>
          </div>
        </>
      )}
    </div>
  );
}
