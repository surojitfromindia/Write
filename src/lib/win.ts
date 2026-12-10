// Window control wrappers — no-ops when running in a plain browser.
import { getCurrentWindow, type Window } from '@tauri-apps/api/window';
import { inTauri } from './backend';

const w: Window | null = inTauri ? getCurrentWindow() : null;

export const win = {
  /** 'main', or 'doc-2', 'doc-3'… for windows opened with New window. */
  label: w?.label ?? 'main',
  /** Listens for an event sent to this window only. */
  listen: <T>(event: string, fn: (payload: T) => void) => w?.listen<T>(event, (e) => fn(e.payload)),
  minimize: () => w?.minimize(),
  toggleMaximize: () => w?.toggleMaximize(),
  /** macOS: green button. Native full screen; Option-click zooms instead. */
  toggleFullscreen: async () => {
    if (w) await w.setFullscreen(!(await w.isFullscreen()));
  },
  isFullscreen: async () => (w ? w.isFullscreen() : false),
  close: () => (w ? w.close() : Promise.resolve()),
  destroy: () => w?.destroy(),
  show: async () => {
    await w?.show();
    await w?.setFocus();
  },
  setTitle: (t: string) => w?.setTitle(t),
  isMaximized: async () => (w ? w.isMaximized() : false),
  onResized: (fn: () => void) => w?.onResized(fn),
  onCloseRequested: (fn: (e: { preventDefault(): void }) => Promise<void> | void) => w?.onCloseRequested(fn),
};
