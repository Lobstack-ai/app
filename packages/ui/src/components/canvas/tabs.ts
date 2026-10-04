import type { CanvasItem } from '../../lib/canvasState.js';
import { resolveFormat } from '../../lib/preview/formats.js';

/*
 * The tab strip's rules, without a DOM: which glyph a tab wears, and what a
 * key does. TabStrip.tsx draws them; tabs.test.ts holds them.
 */

/** The glyph a tab wears. A file's is its format's; the rest are their kind's. */
export type TabGlyph =
  | 'page'
  | 'image'
  | 'code'
  | 'table'
  | 'slides'
  | 'web'
  | 'app'
  | 'design'
  | 'media'
  | 'browser'
  | 'routine'
  | 'trigger'
  | 'run'
  | 'workflow';

export function tabGlyph(item: CanvasItem, design = false): TabGlyph {
  switch (item.kind) {
    case 'browser':
      return 'browser';
    case 'routine':
      return 'routine';
    case 'trigger':
      return 'trigger';
    case 'run':
      return 'run';
    case 'workflowRun':
      return 'workflow';
    case 'code':
      return 'code';
    case 'blank':
      return 'page';
    case 'link':
      return /\.(mp4|webm|mov|m4v|mp3|wav|m4a|ogg|oga|flac)(\?|#|$)/i.test(item.url) ? 'media' : 'image';
    case 'file': {
      if (item.target.kind === 'app') return 'app';
      if (design) return 'design';
      const kind = resolveFormat(item.target.mediaType, item.target.name)?.kind;
      switch (kind) {
        case 'image':
        case 'svg':
          return 'image';
        case 'code':
        case 'json':
        case 'notebook':
          return 'code';
        case 'csv':
        case 'xlsx':
          return 'table';
        case 'pptx':
          return 'slides';
        case 'html':
          return 'web';
        case 'audio':
        case 'video':
          return 'media';
        default:
          return 'page';
      }
    }
  }
}

/**
 * What a key on a focused tab does. Arrow keys move along the strip and wrap;
 * Home and End jump; Delete and Backspace close the tab. Anything else is not
 * the strip's.
 */
export type TabKey = { move: number } | { close: true } | null;

export function tabKey(key: string, index: number, count: number): TabKey {
  if (count === 0) return null;
  switch (key) {
    case 'ArrowRight':
      return { move: (index + 1) % count };
    case 'ArrowLeft':
      return { move: (index - 1 + count) % count };
    case 'Home':
      return { move: 0 };
    case 'End':
      return { move: count - 1 };
    case 'Delete':
    case 'Backspace':
      return { close: true };
    default:
      return null;
  }
}

/**
 * The canvas-wide shortcuts, honoured only while focus is inside the canvas
 * (so the browser's and the OS's own Ctrl+W and Ctrl+Tab are left alone
 * everywhere else): Ctrl/Cmd+W closes the tab in front, Ctrl+Tab and
 * Ctrl+Shift+Tab cycle.
 */
export type ShellKey = { close: true } | { cycle: 1 | -1 } | null;

export function shellKey(e: { key: string; ctrlKey: boolean; metaKey: boolean; shiftKey: boolean; altKey: boolean }): ShellKey {
  if (e.altKey) return null;
  if ((e.ctrlKey || e.metaKey) && !e.shiftKey && e.key.toLowerCase() === 'w') return { close: true };
  if (e.ctrlKey && e.key === 'Tab') return { cycle: e.shiftKey ? -1 : 1 };
  return null;
}

/** The tab `dir` along from `active`, wrapping. */
export function cycleTab(keys: string[], active: string | null, dir: 1 | -1): string | null {
  if (!keys.length) return null;
  const at = active ? keys.indexOf(active) : -1;
  if (at < 0) return keys[0] ?? null;
  return keys[(at + dir + keys.length) % keys.length] ?? null;
}
