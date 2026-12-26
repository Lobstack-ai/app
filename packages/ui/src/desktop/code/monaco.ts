/**
 * Monaco, the editor VS Code is made of, bundled: nothing is fetched from
 * anywhere, so it opens with no internet. This file is only ever imported
 * lazily (`import('./monaco.js')`), so the megabytes are paid for the first
 * time Lobstack Code opens a file and never by the rest of the app.
 */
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

/* ---------------------------- the app's own colors ---------------------------- */

/** Any CSS color as #rrggbbaa, which is all Monaco reads. */
function hex(css: string, fallback: string): string {
  const pen = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
  if (!pen || !css) return fallback;
  pen.canvas.width = pen.canvas.height = 1;
  pen.fillStyle = fallback;
  pen.fillStyle = css;
  pen.fillRect(0, 0, 1, 1);
  const [r = 0, g = 0, b = 0, a = 255] = pen.getImageData(0, 0, 1, 1).data;
  return `#${[r, g, b, a].map((n) => n.toString(16).padStart(2, '0')).join('')}`;
}

/** The editor in the design's colors, light or dark, read from where the window is. */
export function paint(from: HTMLElement): void {
  const at = getComputedStyle(from);
  const v = (name: string, fallback = '#808080'): string => hex(at.getPropertyValue(name).trim(), fallback);
  const dark = at.colorScheme.includes('dark');
  const solid = (name: string, fallback?: string): string => v(name, fallback).slice(0, 7);
  const rule = (token: string, name: string, more: object = {}): object => ({ token, foreground: solid(name).slice(1), ...more });
  const win = solid('--win', dark ? '#1c1c1f' : '#ffffff');
  monaco.editor.defineTheme('lobstack', {
    base: dark ? 'vs-dark' : 'vs',
    inherit: true,
    rules: [
      rule('comment', '--syn-comment', { fontStyle: 'italic' }),
      rule('keyword', '--syn-keyword'),
      rule('string', '--syn-string'),
      rule('string.key.json', '--syn-attr'),
      rule('string.value.json', '--syn-string'),
      rule('number', '--syn-number'),
      rule('regexp', '--syn-regexp'),
      rule('type', '--syn-type'),
      rule('type.identifier', '--syn-type'),
      rule('tag', '--syn-keyword'),
      rule('attribute.name', '--syn-attr'),
      rule('attribute.value', '--syn-string'),
      rule('variable', '--syn-variable'),
      rule('delimiter', '--syn-punct'),
      rule('annotation', '--syn-meta'),
      rule('metatag', '--syn-meta'),
    ] as monaco.editor.ITokenThemeRule[],
    colors: {
      'editor.background': win,
      'editor.foreground': solid('--t1', dark ? '#f5f5f7' : '#1d1d1f'),
      'editorLineNumber.foreground': v('--t3'),
      'editorLineNumber.activeForeground': v('--t1'),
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
      'textLink.foreground': solid('--syn-string'),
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
