// Which OS Write is running on, and shortcut labels in that OS's style.
// The key handlers already accept Cmd wherever they accept Ctrl (ctrlKey || metaKey).

export const isMac = /Mac/i.test(navigator.platform || navigator.userAgent);

/**
 * "Ctrl+Shift+N" → "⇧⌘N" and a lone "Ctrl" → "⌘" on macOS; unchanged elsewhere.
 * Only words joined by "+" (or a label that is exactly one key) change,
 * so ordinary text like "Alt text" is left alone.
 * Ctrl+Tab stays on Control (⌃): Cmd+Tab is the macOS app switcher.
 * F11 (focus mode) is ⌃⌘F, the macOS full-screen shortcut: F11 shows the desktop there.
 * Ctrl+H (find and replace) is ⌥⌘F: ⌘H hides the app there.
 */
export function keys(s: string): string {
  if (!isMac) return s;
  const whole: Record<string, string> = { Ctrl: '⌘', Alt: '⌥', Shift: '⇧', F11: '⌃⌘F' };
  if (whole[s.trim()]) return whole[s.trim()];
  return s
    .replace(/\bF11\b/g, '⌃⌘F')
    .replace(/\bCtrl\+H\b/g, '⌥⌘F') // ⌘H hides the app on macOS
    .replace(/(?:\b(?:Ctrl|Alt|Shift)\+)+(?=(\S*))/g, (run, next: string) => {
      const held = new Set(run.split('+').filter(Boolean));
      const control = held.has('Ctrl') && next.startsWith('Tab');
      // Apple's order: Control, Option, Shift, Command.
      return (
        (control ? '⌃' : '') +
        (held.has('Alt') ? '⌥' : '') +
        (held.has('Shift') ? '⇧' : '') +
        (held.has('Ctrl') && !control ? '⌘' : '')
      );
    });
}
