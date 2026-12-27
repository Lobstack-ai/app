import { useEffect, useRef, useState } from 'react';
import { paint, monaco as M } from './monaco.js';
import { p } from '../p.js';
import { lineHeight, type Look } from './look.js';
import type { CodeSession, Doc } from './session.js';

/** Monaco itself. Loaded on its own, the first time a file opens (CodeIde.tsx). */

type Code = ReturnType<typeof M.editor.create>;
export type EditorHandle = Code;

/** The colors are the design's: read from its own classes, so they follow the theme. */
const INKS = { word: p('lk'), text: p('ls'), type: p('lt'), inside: p('li'), money: p('lm'), number: p('ln2'), comment: p('lc'), permanent: p('lbang') };

const OPTIONS: Parameters<typeof M.editor.create>[1] = {
  theme: 'lobstack',
  automaticLayout: true,
  fontLigatures: false,
  scrollBeyondLastLine: true,
  smoothScrolling: false,
  padding: { top: 12 },
  lineDecorationsWidth: 6,
  renderLineHighlight: 'none',
  bracketPairColorization: { enabled: false },
  guides: { indentation: false, bracketPairs: false },
  // Right-click opens the design's own menu (CodeIde.tsx).
  contextmenu: false,
  fixedOverflowWidgets: true,
  overviewRulerBorder: false,
  scrollbar: { verticalScrollbarSize: 10, horizontalScrollbarSize: 10, useShadows: false },
  // Letters that look like others are a trick in code; marking every one in a sentence is not help.
  unicodeHighlight: { ambiguousCharacters: true, invisibleCharacters: true, includeComments: false, includeStrings: false },
  occurrencesHighlight: 'singleFile',
  wordBasedSuggestions: 'currentDocument',
};

/**
 * Where suggestions, hints and rename boxes are drawn: over every window. Inside
 * one they would be cut off at its edge, and land beside where they belong,
 * because a window is what "fixed" counts from.
 */
let above: HTMLElement | null = null;
function over(): HTMLElement {
  if (!above) {
    above = document.createElement('div');
    above.className = 'monaco-editor os-monaco-over';
    document.body.append(above);
  }
  return above;
}

/** The editor follows the design's colors, and the theme when it changes. */
function usePaint(host: { current: HTMLElement | null }, theme: string): void {
  useEffect(() => {
    const el = host.current;
    if (!el) return undefined;
    const again = (): void => paint(el, INKS);
    // After the window has taken on its new look.
    const soon = requestAnimationFrame(again);
    const watch = new MutationObserver(() => requestAnimationFrame(again));
    watch.observe(document.documentElement, { attributes: true, attributeFilter: ['class', 'data-theme', 'style'] });
    const mq = globalThis.matchMedia?.('(prefers-color-scheme: dark)');
    mq?.addEventListener?.('change', again);
    return () => {
      cancelAnimationFrame(soon);
      watch.disconnect();
      mq?.removeEventListener?.('change', again);
    };
  }, [host, theme]);
}
const mono = (el: HTMLElement): string => getComputedStyle(el).getPropertyValue('--mono').trim() || 'monospace';

const shape = (l: Look): Parameters<Code['updateOptions']>[0] => ({ fontSize: l.fs, lineHeight: lineHeight(l), minimap: { enabled: l.mini, renderCharacters: false, showSlider: 'mouseover', size: 'proportional' } });

export function CodeEditor({ session, doc, look, readOnly = false, onReady, onCursor, onMenu, onGutter }: { session: CodeSession; doc: Doc; look: Look; /** The second half of a split. */ readOnly?: boolean; onReady?: (e: Code | null) => void; onCursor?: (at: { line: number; col: number; picked: number }) => void; onMenu?: (x: number, y: number) => void; /** A line's number was pressed. */ onGutter?: () => void }): JSX.Element {
  const host = useRef<HTMLDivElement>(null);
  const [code, setCode] = useState<Code | null>(null);
  const cursor = useRef(onCursor);
  cursor.current = onCursor;
  usePaint(host, look.theme);
  const gutter = useRef(onGutter);
  gutter.current = onGutter;

  useEffect(() => {
    const el = host.current!;
    paint(el, INKS);
    const e = M.editor.create(el, { ...OPTIONS, ...shape(look), readOnly, model: null, fontFamily: mono(el), ariaLabel: 'Code editor', overflowWidgetsDomNode: over() });
    const say = (): void => {
      const s = e.getSelection();
      const m = e.getModel();
      if (s && m) cursor.current?.({ line: s.positionLineNumber, col: s.positionColumn, picked: s.isEmpty() ? 0 : m.getValueInRange(s).length });
    };
    const subs = [e.onDidChangeCursorSelection(say), e.onDidChangeModel(say), e.onMouseDown((x) => x.target.type === M.editor.MouseTargetType.GUTTER_LINE_NUMBERS && gutter.current?.())];
    setCode(e);
    onReady?.(e);
    return () => {
      subs.forEach((s) => s.dispose());
      onReady?.(null);
      e.dispose();
    };
  }, []);

  useEffect(() => code?.updateOptions(shape(look)), [code, look]);
  useEffect(() => {
    doc.model?.updateOptions({ tabSize: look.tab, indentSize: look.tab });
  }, [doc.model, look.tab]);

  /* Where Debug is stopped. */
  const paused = session.bench.paused?.path === doc.path ? session.bench.paused.line : null;
  useEffect(() => {
    if (!code || paused === null) return undefined;
    const marks = code.createDecorationsCollection([{ range: new M.Range(paused, 1, paused, 1), options: { isWholeLine: true, className: 'os-here', lineNumberClassName: 'os-here-n' } }]);
    code.revealLineInCenter(paused);
    return () => marks.clear();
  }, [code, paused, doc.model]);

  /* One editor, a model for each file: each keeps its own undo, and where it was scrolled to. */
  const last = useRef<Doc | null>(null);
  useEffect(() => {
    if (!code) return undefined;
    if (code.getModel() !== doc.model) {
      code.setModel(doc.model);
      if (doc.view && !readOnly) code.restoreViewState(doc.view);
      last.current = readOnly ? null : doc;
      if (readOnly) return undefined;
      const at = document.activeElement;
      if (!at || at === document.body || at.closest('.p-lmain, .p-itree, .p-ipal, .p-vtabs')) code.focus();
    }
    return () => {
      if (last.current?.model && !last.current.model.isDisposed()) last.current.view = code.saveViewState();
    };
  }, [code, doc, doc.model, readOnly]);

  const { reveal } = session;
  useEffect(() => {
    if (!code || readOnly || !reveal || reveal.path !== doc.path) return;
    const line = Math.min(reveal.line, code.getModel()?.getLineCount() ?? 1);
    code.setSelection({ startLineNumber: line, startColumn: reveal.col, endLineNumber: line, endColumn: reveal.col + reveal.length });
    code.revealLineInCenter(line);
    code.focus();
  }, [code, reveal, doc.path]);

  const ask = (x: number, y: number): void => {
    // The menu is about what was pressed: the cursor goes there, unless it was on the words already picked.
    const to = code?.getTargetAtClientPoint(x, y)?.position;
    if (to && !code?.getSelection()?.containsPosition(to)) code?.setPosition(to);
    onMenu?.(x, y);
  };
  return (
    <div
      ref={host}
      className="os-monaco"
      onContextMenu={(e) => {
        e.preventDefault();
        ask(e.clientX, e.clientY);
      }}
    />
  );
}

/** A file against itself as it was in the last commit: side by side where there is room, one above the other where there isn't. The file's own side can be edited here too. */
export function CodeDiff({ session, path, before, language, look }: { session: CodeSession; path: string; before: string; language: string; look: Look }): JSX.Element {
  const host = useRef<HTMLDivElement>(null);
  const doc = session.docs.get(path);
  usePaint(host, look.theme);
  useEffect(() => {
    const el = host.current!;
    paint(el, INKS);
    const was = M.editor.createModel(before, language);
    was.updateOptions({ bracketColorizationOptions: { enabled: false, independentColorPoolPerBracketType: false } });
    const now = doc?.model ?? M.editor.createModel('', language);
    const e = M.editor.createDiffEditor(el, {
      theme: 'lobstack',
      automaticLayout: true,
      fontSize: look.fs,
      lineHeight: lineHeight(look),
      fontFamily: mono(el),
      renderSideBySide: true,
      useInlineViewWhenSpaceIsLimited: true,
      renderSideBySideInlineBreakpoint: 720,
      originalEditable: false,
      minimap: { enabled: false },
      hideUnchangedRegions: { enabled: true },
      scrollbar: { verticalScrollbarSize: 10, horizontalScrollbarSize: 10, useShadows: false },
      contextmenu: false,
      fixedOverflowWidgets: true,
      overflowWidgetsDomNode: over(),
    });
    e.setModel({ original: was, modified: now });
    return () => {
      e.dispose();
      // The worker may still be comparing these two. Taken away under it, Monaco throws.
      setTimeout(() => {
        was.dispose();
        if (now !== doc?.model) now.dispose();
      }, 5000);
    };
  }, [path, before, language, doc?.model, look.fs, look.dense]);
  return <div ref={host} className="os-monaco" />;
}
