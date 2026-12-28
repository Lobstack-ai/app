/**
 * Monaco, the editor VS Code is made of, bundled: nothing is fetched from
 * anywhere, so it opens with no internet. This file is only ever imported
 * lazily (`import('./monaco.js')`), so the megabytes are paid for the first
 * time Lobstack Code opens a file and never by the rest of the app.
 */
import { teachAstac } from './astac.js';
import { css, html, json, monaco, typescript } from './monacoParts.js';
import editorWorker from 'monaco-worker/editor';
import cssWorker from 'monaco-worker/css';
import htmlWorker from 'monaco-worker/html';
import jsonWorker from 'monaco-worker/json';
import tsWorker from 'monaco-worker/ts';

export { monaco };
export type Monaco = typeof monaco;

(globalThis as unknown as { MonacoEnvironment: unknown }).MonacoEnvironment = {
  getWorker(_id: string, label: string): Worker {
    switch (label) {
      case 'json':
        return new Worker(jsonWorker);
      case 'css':
      case 'scss':
      case 'less':
        return new Worker(cssWorker);
      case 'html':
      case 'handlebars':
      case 'razor':
        return new Worker(htmlWorker);
      case 'typescript':
      case 'javascript':
        return new Worker(tsWorker);
      default:
        return new Worker(editorWorker);
    }
  },
};

/*
 * It sees the files that are open, not the project's packages. So it says what
 * is wrong with the writing (a missing bracket), and not "cannot find module"
 * about every import, which would be untrue.
 */
for (const js of [typescript.typescriptDefaults, typescript.javascriptDefaults]) {
  js.setDiagnosticsOptions({ noSemanticValidation: true, noSyntaxValidation: false, noSuggestionDiagnostics: true });
  js.setCompilerOptions({
    target: typescript.ScriptTarget.ESNext,
    module: typescript.ModuleKind.ESNext,
    moduleResolution: typescript.ModuleResolutionKind.NodeJs,
    jsx: typescript.JsxEmit.Preserve,
    allowJs: true,
    allowNonTsExtensions: true,
  });
}
json.jsonDefaults.setDiagnosticsOptions({ validate: true, allowComments: true, trailingCommas: 'ignore', enableSchemaRequest: false });
void css;
void html;
teachAstac(monaco);

/* ---------------------------- the app's own colors ---------------------------- */

/** Any CSS color as #rrggbbaa, which is all Monaco reads. `on`: what a see-through one is laid over. */
function hex(css: string, fallback: string, on?: string): string {
  const pen = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
  if (!pen || !css) return fallback;
  pen.canvas.width = pen.canvas.height = 1;
  if (on) {
    pen.fillStyle = on;
    pen.fillRect(0, 0, 1, 1);
  }
  pen.fillStyle = fallback;
  pen.fillStyle = css;
  pen.fillRect(0, 0, 1, 1);
  const [r = 0, g = 0, b = 0, a = 255] = pen.getImageData(0, 0, 1, 1).data;
  return `#${[r, g, b, a].map((n) => n.toString(16).padStart(2, '0')).join('')}`;
}

const lightness = (c: string): number => [1, 3, 5].reduce((n, i) => n + Number.parseInt(c.slice(i, i + 2), 16), 0) / 765;

/** The design's own class for each kind of word. Editor.tsx names them. */
export type Inks = Record<'word' | 'text' | 'type' | 'inside' | 'money' | 'number' | 'comment' | 'permanent', string>;

/** What color the design gives one of its own classes, here and in this theme. */
function drawn(from: HTMLElement, name: string, on: string): string {
  const probe = document.createElement('span');
  probe.className = name;
  from.append(probe);
  const color = hex(getComputedStyle(probe).color, '#808080', on).slice(0, 7);
  probe.remove();
  return color;
}

/** The editor in the design's colors, light or dark, read from where the window is. */
export function paint(from: HTMLElement, inks: Inks): void {
  const at = getComputedStyle(from);
  const v = (name: string, fallback = '#808080'): string => hex(at.getPropertyValue(name).trim(), fallback);
  // A look of its own (Paper, Midnight) can be the other way round from the system's.
  const dark = lightness(hex(at.getPropertyValue('--win').trim(), at.colorScheme.includes('dark') ? '#151517' : '#ffffff')) < 0.5;
  const solid = (name: string, fallback?: string): string => v(name, fallback).slice(0, 7);
  const win = solid('--win', dark ? '#151517' : '#ffffff');
  const ink = (token: string, name: keyof Inks, more: object = {}): object => ({ token, foreground: drawn(from, inks[name], win).slice(1), ...more });
  monaco.editor.defineTheme('lobstack', {
    base: dark ? 'vs-dark' : 'vs',
    inherit: true,
    rules: [
      ink('comment', 'comment'),
      ink('keyword', 'word'),
      ink('string', 'text'),
      ink('string.key.json', 'type'),
      ink('string.value.json', 'text'),
      ink('number', 'number'),
      ink('money', 'money'),
      ink('inside', 'inside'),
      ink('permanent', 'permanent'),
      ink('regexp', 'text'),
      ink('type', 'type'),
      ink('type.identifier', 'type'),
      ink('tag', 'word'),
      ink('attribute.name', 'type'),
      ink('attribute.value', 'text'),
      ink('key', 'type'),
      ink('annotation', 'type'),
      ink('metatag', 'word'),
      ink('strong', 'type', { fontStyle: 'bold' }),
    ] as monaco.editor.ITokenThemeRule[],
    colors: {
      'editor.background': win,
      'editor.foreground': solid('--t1', dark ? '#f5f5f7' : '#1d1d1f'),
      'editorLineNumber.foreground': v('--t3'),
      'editorLineNumber.activeForeground': v('--t3'),
      'editor.lineHighlightBackground': v('--tile'),
      'editor.lineHighlightBorder': '#00000000',
      'editor.selectionBackground': `${solid('--blue', '#8fa8f0')}40`,
      'editor.inactiveSelectionBackground': `${solid('--blue', '#8fa8f0')}22`,
      'editorCursor.foreground': solid('--blue', '#8fa8f0'),
      'editorIndentGuide.background1': v('--line'),
      'editorIndentGuide.activeBackground1': v('--line2'),
      'editorWidget.background': solid('--win2', win),
      'editorWidget.border': v('--line2'),
      'editorSuggestWidget.background': solid('--win2', win),
      'editorSuggestWidget.border': v('--line2'),
      'editorSuggestWidget.foreground': solid('--t1'),
      'editorSuggestWidget.selectedBackground': v('--sel'),
      'editorSuggestWidget.selectedForeground': solid('--t1'),
      'editorSuggestWidget.highlightForeground': solid('--blue', '#8fa8f0'),
      'editorSuggestWidget.focusHighlightForeground': solid('--blue', '#8fa8f0'),
      'list.highlightForeground': solid('--blue', '#8fa8f0'),
      'editor.findMatchBackground': `${solid('--amber', '#e0b060')}66`,
      'editor.findMatchHighlightBackground': `${solid('--amber', '#e0b060')}38`,
      'widget.shadow': '#00000000',
      'textLink.foreground': solid('--blue', '#8fa8f0'),
      'editorHoverWidget.background': solid('--win2', win),
      'editorHoverWidget.border': v('--line2'),
      'input.background': solid('--win', win),
      'input.border': v('--line2'),
      focusBorder: solid('--blue', '#8fa8f0'),
      'scrollbar.shadow': '#00000000',
      'scrollbarSlider.background': v('--line2'),
      'minimap.background': win,
      'diffEditor.insertedTextBackground': dark ? '#7fb8943d' : '#2f8f5530',
      'diffEditor.removedTextBackground': dark ? '#e08a7a3d' : '#c4453030',
      'diffEditor.insertedLineBackground': dark ? '#7fb8941f' : '#2f8f5518',
      'diffEditor.removedLineBackground': dark ? '#e08a7a1f' : '#c4453018',
      'menu.background': solid('--win2', win),
      'menu.foreground': solid('--t1'),
      'menu.selectionBackground': v('--sel'),
      'menu.selectionForeground': solid('--t1'),
      'menu.separatorBackground': v('--line'),
    },
  });
  monaco.editor.setTheme('lobstack');
}

const NAMES: Record<string, string> = { dockerfile: 'dockerfile', makefile: 'plaintext', '.gitignore': 'plaintext', '.env': 'ini' };
/** The language a file is in, by its name, as Monaco knows it. */
export function languageOf(path: string): string {
  const base = path.slice(path.lastIndexOf('/') + 1).toLowerCase();
  if (NAMES[base]) return NAMES[base];
  if (/\.(json|jsonc|webmanifest|map)$/.test(base) || /^\.(eslintrc|prettierrc|babelrc)$/.test(base)) return 'json';
  if (/\.(mts|cts)$/.test(base)) return 'typescript';
  if (/\.toml$|\.env\./.test(base)) return 'ini';
  const ext = base.includes('.') ? base.slice(base.lastIndexOf('.')) : '';
  return monaco.languages.getLanguages().find((l) => l.filenames?.some((f) => f.toLowerCase() === base) || (ext && l.extensions?.includes(ext)))?.id ?? 'plaintext';
}
export const languageName = (id: string): string => monaco.languages.getLanguages().find((l) => l.id === id)?.aliases?.[0] ?? 'Plain Text';
