// One open document. The active tab's EditorState lives in the editor view;
// the others keep theirs here (null = a restored tab not read from disk yet).
import type { EditorState } from '@tiptap/pm/state';
import type { Format } from './state';

export interface Tab {
  id: number;
  path: string | null;
  format: Format;
  title: string;
  dirty: boolean;
  saving: boolean;
  lastEdited: number;
  state: EditorState | null;
  scrollTop: number;
  imageCache: Map<string, string>;
  autosaveTimer?: number;
  /** A library entry not written to disk yet (it is, on the first save). */
  fresh?: boolean;
  renameTimer?: number;
}

let next = 1;

export function makeTab(init: Partial<Tab> = {}): Tab {
  return {
    id: next++,
    path: null,
    format: 'md',
    title: 'Untitled',
    dirty: false,
    saving: false,
    lastEdited: 0,
    state: null,
    scrollTop: 0,
    imageCache: new Map(),
    ...init,
  };
}

export const samePath = (a: string | null, b: string | null) => !!a && !!b && a.toLowerCase() === b.toLowerCase();
