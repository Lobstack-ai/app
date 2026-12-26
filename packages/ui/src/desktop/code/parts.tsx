import type { CodeStatus } from '@harness/core';
import { G, p } from '../p.js';
import { LOGOS } from './logos.js';

/** Small things Lobstack Code's panels share, on the design's own markup. */

export const GIT = {
  branch: 'M6 3v12M18 9a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM6 21a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM18 9a9 9 0 0 1-9 9',
  sync: 'M4 12a8 8 0 0 1 14-5.3L20 9M20 4v5h-5M20 12a8 8 0 0 1-14 5.3L4 15M4 20v-5h5',
  up: 'M12 19V6M6 12l6-6 6 6',
  down: 'M12 5v13M6 12l6 6 6-6',
  back: 'M9 14L4 9l5-5M4 9h10a6 6 0 0 1 0 12h-3',
} as const;
export const DOWN = 'M6 9l6 6 6-6';
export const RIGHT = 'M9 6l6 6-6 6';
export const BAD = 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM15 9l-6 6M9 9l6 6';
export const CARE = 'M12 4l9 16H3zM12 10v4M12 17h.01';
export const FILE = 'M14 3H6v18h12V7zM14 3v4h4';

const LOGO: Record<string, string> = { py: 'python', ts: 'typescript', tsx: 'typescript', mts: 'typescript', cts: 'typescript', rs: 'rust', go: 'go' };
/** Two letters and a color, by the kind of file. The first four are the design's; the rest follow them. */
const [BLUE, CLAY, VIOLET, GREY] = ['#4D8FE0', '#E0915A', '#A08FD8', '#8FA3B8'];
const [SAND, TEAL] = ['#D9B35E', '#5FBFAE'];
const KINDS: Record<string, [string, string]> = {
  js: ['JS', SAND], jsx: ['JS', SAND], mjs: ['JS', SAND], cjs: ['JS', SAND],
  rb: ['RB', CLAY], java: ['JV', CLAY], kt: ['KT', VIOLET], swift: ['SW', CLAY], c: ['C', BLUE], h: ['H', VIOLET], cpp: ['C+', BLUE], cs: ['C#', VIOLET],
  php: ['PH', VIOLET], sh: ['SH', TEAL], ps1: ['PS', BLUE], json: ['{}', SAND], toml: ['TM', VIOLET], yml: ['YM', VIOLET], yaml: ['YM', VIOLET],
  md: ['MD', GREY], mdx: ['MD', GREY], txt: ['TX', GREY], html: ['<>', CLAY], css: ['CS', BLUE], scss: ['CS', VIOLET], sql: ['SQ', TEAL], svg: ['SV', SAND],
  astac: ['A', '#E8735A'],
};
export function FileMark({ path }: { path: string }): JSX.Element {
  const ext = /\.([a-z0-9]+)$/i.exec(path)?.[1]?.toLowerCase() ?? '';
  const logo = LOGOS[LOGO[ext] ?? ''];
  if (logo)
    return (
      <span className={p('vfi vfl')} aria-hidden="true">
        <svg width={14} height={14} viewBox="0 0 24 24" fill={logo.tone}>
          <path d={logo.path} />
        </svg>
      </span>
    );
  const [letters, color] = KINDS[ext] ?? ['··', '#888888'];
  return (
    <span className={p('vfi')} style={{ color }} aria-hidden="true">
      {letters}
    </span>
  );
}

export const MARK_NAME: Record<string, string> = { M: 'Changed', A: 'New file', U: 'New file', D: 'Deleted', R: 'Renamed', '!': 'Both sides changed it' };
export const markOf = (f: CodeStatus['files'][number]): string => f.unstaged ?? f.staged ?? 'M';

export const Spinning = ({ on, d, s = 15 }: { on: boolean; d: string; s?: number }): JSX.Element => (
  <span className={on ? p('gt-spin') : undefined} style={{ display: 'inline-flex' }}>
    <G d={d} s={s} />
  </span>
);

/** The words themselves, marked in the line they were found in. */
export function Found({ text, at, length }: { text: string; at: number; length: number }): JSX.Element {
  const from = Math.max(0, at - 12);
  return (
    <>
      {from > 0 ? '…' : ''}
      {text.slice(from, at).replace(/^\s+/, '')}
      <mark>{text.slice(at, at + length)}</mark>
      {text.slice(at + length, at + length + 120)}
    </>
  );
}
