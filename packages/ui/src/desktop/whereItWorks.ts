import type { AppId } from './windows.js';

const PLACES: ReadonlyArray<readonly [RegExp, AppId]> = [
  [/browser|web|page|navigate/, 'browser'],
  [/mail|inbox/, 'mail'],
  [/calendar|event/, 'calendar'],
  [/wallet|pay|transfer/, 'wallet'],
  [/shell|bash|terminal|exec|command/, 'terminal'],
  [/file|read|write|edit|folder|document/, 'files'],
];
/** The window a tool's work belongs to, from its server and name. Null when no window shows it. */
export function whereItWorks(server: string, tool: string): AppId | null {
  for (const text of [server, tool].map((t) => t.toLowerCase())) {
    const hit = PLACES.find(([r]) => r.test(text));
    if (hit) return hit[1];
  }
  return null;
}
