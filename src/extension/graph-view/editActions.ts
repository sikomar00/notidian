import type { MapEdit } from '../../graph/mapEdits.ts';
import { cleanTitle } from '../../notion/writeRules.ts';

type Change = { id: string; forward: MapEdit; inverse: MapEdit };
const undo: Change[] = [];
const redo: Change[] = [];

async function submit(id: string, edit: MapEdit, reverseOf?: string) {
  const reply = await chrome.runtime.sendMessage({ type: 'map-edit', id, edit, reverseOf });
  if (!reply?.ok) throw new Error(reply?.message ?? '노션에 저장을 요청하지 못했어요');
}

export async function saveChange(forward: MapEdit, inverse: MapEdit) {
  const change = { id: crypto.randomUUID(), forward, inverse };
  undo.push(change);
  redo.length = 0;
  try {
    await submit(change.id, forward);
  } catch (error) {
    const index = undo.indexOf(change);
    if (index >= 0) undo.splice(index, 1);
    throw error;
  }
}

export function setupUndo(enabled: () => boolean, report: (text: string) => void) {
  document.addEventListener('keydown', (event) => {
    if (
      !enabled() ||
      event.defaultPrevented ||
      event.isComposing ||
      event.keyCode === 229 ||
      !(event.ctrlKey || event.metaKey) ||
      event.key.toLowerCase() !== 'z' ||
      (event.target instanceof Element && event.target.closest('input,textarea,[contenteditable=true]'))
    )
      return;
    const [source, destination] = event.shiftKey ? [redo, undo] : [undo, redo];
    const change = source.pop();
    if (!change) return;
    event.preventDefault();
    destination.push(change);
    const edit = event.shiftKey ? change.forward : change.inverse;
    const previous = change.id;
    change.id = crypto.randomUUID();
    void submit(change.id, edit, previous).catch((error) => {
      const index = destination.indexOf(change);
      if (index >= 0) destination.splice(index, 1);
      change.id = previous;
      source.push(change);
      report(String(error));
    });
  });
}

export function createTitleInput(anchor: HTMLElement, commit: (title: string) => void) {
  document.querySelector('#new-page-title')?.remove();
  const form = document.createElement('form');
  form.id = 'new-page-title';
  form.setAttribute('popover', 'auto');
  const input = document.createElement('input');
  input.setAttribute('aria-label', '새 페이지 제목');
  input.placeholder = '제목을 입력하세요';
  const button = document.createElement('button');
  button.textContent = '만들기';
  form.append(input, button);
  document.body.append(form);
  form.addEventListener('toggle', () => {
    if (!form.matches(':popover-open')) form.remove();
  });
  form.showPopover();
  const { bottom, left } = anchor.getBoundingClientRect();
  form.style.left = Math.max(4, Math.min(left, innerWidth - form.offsetWidth - 4)) + 'px';
  form.style.top = Math.max(4, Math.min(bottom, innerHeight - form.offsetHeight - 4)) + 'px';
  input.focus();
  input.onkeydown = (e) => {
    if ((e.isComposing || e.keyCode === 229) && e.key === 'Enter') e.preventDefault();
  };
  form.onsubmit = (e) => {
    e.preventDefault();
    const title = cleanTitle(input.value);
    form.hidePopover();
    if (title) commit(title);
  };
}
