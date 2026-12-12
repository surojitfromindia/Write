// Typed bridge to the Rust commands in src-tauri/src.
import { invoke, isTauri } from '@tauri-apps/api/core';

export interface Doc {
  path: string;
  contents: string;
}

/** False when the UI runs in a plain browser (vite dev) — used for design checks. */
/** Split view as it was: the first `second` session paths are the left pane. */
export interface SessionLayout {
  split: boolean;
  ratio: number;
  second: number;
  active0: number;
  active1: number;
  focused: number;
}
export interface Session {
  paths: string[];
  active: number;
  layout: SessionLayout | null;
}

export interface VersionInfo {
  id: string;
  /** Unix time in ms. */
  at: number;
  bytes: number;
  words: number;
}

export interface SearchHit {
  path: string;
  /** 1-based line number. */
  line: number;
  text: string;
}
export interface SearchResult {
  hits: SearchHit[];
  /** Files that contain the text. */
  files: number;
  /** Files looked at. */
  scanned: number;
  truncated: boolean;
}

/** A note in the open folder, with the [[links]] and #tags it contains. */
export interface NoteLink {
  target: string;
  line: number;
  text: string;
}
export interface Note {
  path: string;
  /** Path inside the folder, `/`-separated. */
  rel: string;
  modified: number;
  links: NoteLink[];
  tags: string[];
  /** The opening words of the note, for previews. */
  excerpt: string;
}
export interface FolderIndex {
  notes: Note[];
  truncated: boolean;
}

export type CollectionKind = 'journal' | 'notebook' | 'book';
/** A journal, notebook or book in the library. */
export interface Collection {
  dir: string;
  kind: CollectionKind;
  title: string;
  created: number;
  /** Book chapters, by file name. */
  order: string[];
}

export const inTauri = isTauri();

function call<T>(cmd: string, args?: Record<string, unknown>, fallback?: T): Promise<T> {
  if (inTauri) return invoke<T>(cmd, args);
  return fallback !== undefined ? Promise.resolve(fallback) : Promise.reject('Only available in the desktop app');
}

export const api = {
  initialFile: () => call<string | null>('initial_file', undefined, null),
  openDialog: () => call<Doc | null>('open_dialog'),
  readDocument: (path: string) => call<Doc>('read_document', { path }),
  saveDocument: (path: string, contents: string) => call<void>('save_document', { path, contents }),
  pickSavePath: (suggested: string) => call<string | null>('pick_save_path', { suggested }),
  exportBinary: (suggested: string, ext: 'docx' | 'html', data: string) =>
    call<string | null>('export_binary', { suggested, ext, data }),
  pickImage: () => call<{ ext: string; data: string } | null>('pick_image'),
  saveAsset: (docPath: string, ext: string, data: string) =>
    call<string>('save_asset', { docPath, ext, data }),
  readAsset: (docPath: string, rel: string) => call<string>('read_asset', { docPath, rel }),
  writeRecovery: (data: string) => call<void>('write_recovery', { data }, null as unknown as void),
  readRecovery: () => call<string | null>('read_recovery', undefined, null),
  clearRecovery: () => call<void>('clear_recovery', undefined, null as unknown as void),
  recentFiles: () => call<string[]>('recent_files', undefined, []),
  snapshotVersion: (path: string, contents: string) => call<void>('snapshot_version', { path, contents }),
  listVersions: (path: string) => call<VersionInfo[]>('list_versions', { path }, []),
  readVersion: (path: string, id: string) => call<string>('read_version', { path, id }),
  getSession: () => call<Session>('get_session', undefined, { paths: [], active: 0, layout: null }),
  setSession: (paths: string[], active: number, layout: SessionLayout | null) =>
    call<void>('set_session', { paths, active, layout }, null as unknown as void),
  pickFolder: (start: string | null) => call<string | null>('pick_folder', { start }),
  searchFolder: (folder: string, query: string, caseSensitive: boolean) => call<SearchResult>('search_folder', { folder, query, caseSensitive }),
  newWindow: () => call<void>('new_window'),
  setOpenPaths: (paths: string[]) => call<void>('set_open_paths', { paths }, null as unknown as void),
  /** True if another window had `path` open (it is now in front, on that tab). */
  focusOpenPath: (path: string) => call<boolean>('focus_open_path', { path }, false),
  pinnedFiles: () => call<string[]>('pinned_files', undefined, []),
  /** Returns the pinned list after the change. */
  setPinned: (path: string, pinned: boolean) => call<string[]>('set_pinned', { path, pinned }),
  openFolder: (start: string | null) => call<string | null>('open_folder', { start }),
  currentFolder: () => call<string | null>('current_folder', undefined, null),
  closeFolder: () => call<void>('close_folder', undefined, null as unknown as void),
  scanFolder: (folder: string) => call<FolderIndex>('scan_folder', { folder }),
  createNote: (folder: string, rel: string, title: string) => call<string>('create_note', { folder, rel, title }),
  libraryRoot: () => call<string>('library_root'),
  listCollections: () => call<Collection[]>('list_collections', undefined, []),
  createCollection: (kind: CollectionKind, title: string) => call<string>('create_collection', { kind, title }),
  renameCollection: (dir: string, title: string) => call<string>('rename_collection', { dir, title }),
  journalPath: (dir: string, date: string) => call<{ path: string; exists: boolean }>('journal_path', { dir, date }),
  newEntryPath: (dir: string) => call<string>('new_entry_path', { dir }),
  renameEntry: (path: string, title: string) => call<string>('rename_entry', { path, title }),
  setBookOrder: (dir: string, order: string[]) => call<void>('set_book_order', { dir, order }),
  trash: (path: string) => call<void>('trash', { path }),
  allowLibraryPath: (path: string) => call<void>('allow_library_path', { path }),
  revealInLibrary: (path: string | null) => call<void>('reveal_in_library', { path }),
  clearRecent: () => call<void>('clear_recent', undefined, null as unknown as void),
  fetchPage: (url: string) => call<{ url: string; html: string }>('fetch_page', { url }),
  fetchIcon: (url: string) => call<string>('fetch_icon', { url }),
  openUrl: (url: string) => call<void>('open_url', { url }),
  /** Colours Windows 11's rounded window border; false where there is none (Windows 10, browser). */
  setWindowBorder: (theme: 'light' | 'paper' | 'dark' | 'ink') => call<boolean>('set_window_border', { theme }, false),
};

/** Opens a web address in the default browser (a new tab when Write runs in one). */
export function openExternal(url: string) {
  if (inTauri) void api.openUrl(url).catch(() => {});
  else window.open(url, '_blank', 'noopener');
}

export function bytesToBase64(bytes: Uint8Array): string {
  let s = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    s += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(s);
}

export function errText(e: unknown): string {
  if (typeof e === 'string') return e;
  if (e instanceof Error) return e.message;
  return 'Something went wrong';
}
