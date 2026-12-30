import { useMemo, useState } from 'react';
import { CodeView } from './CodeView.js';

/**
 * JSON as a tree you can fold, or as the raw text. Big arrays and objects
 * start folded below the first level, so a 5,000-row export opens as a
 * handful of lines rather than a wall.
 */
export function JsonView({ text, raw }: { text: string; raw: boolean }): JSX.Element {
  const parsed = useMemo(() => {
    try {
      return { ok: true as const, value: JSON.parse(text) as unknown };
    } catch (err) {
      return { ok: false as const, error: err instanceof Error ? err.message : 'Not valid JSON.' };
    }
  }, [text]);

  if (raw || !parsed.ok) {
    return (
      <>
        {!parsed.ok && !raw ? <p className="hint">This is not valid JSON ({parsed.error}), so here is the text.</p> : null}
        <CodeView text={text} language="json" />
      </>
    );
  }
  return (
    <div className="json-tree" role="tree">
      <Node value={parsed.value} depth={0} label={null} last />
    </div>
  );
}

function summary(v: unknown): string {
  if (Array.isArray(v)) return `${v.length} ${v.length === 1 ? 'item' : 'items'}`;
  const n = Object.keys(v as object).length;
  return `${n} ${n === 1 ? 'key' : 'keys'}`;
}

function Node({
  value,
  depth,
  label,
  last,
}: {
  value: unknown;
  depth: number;
  label: string | null;
  last: boolean;
}): JSX.Element {
  const container = value !== null && typeof value === 'object';
  const size = container ? (Array.isArray(value) ? value.length : Object.keys(value as object).length) : 0;
  const [open, setOpen] = useState(depth < 1 || (depth < 2 && size <= 12));
  const key = label !== null ? <span className="json-tree__key">{label}</span> : null;
  const comma = last ? '' : ',';

  if (!container) {
    const cls =
      typeof value === 'string'
        ? 'json-tree__str'
        : typeof value === 'number'
          ? 'json-tree__num'
          : 'json-tree__lit';
    return (
      <div className="json-tree__row" role="treeitem">
        {key}
        {key ? ': ' : null}
        <span className={cls}>{JSON.stringify(value)}</span>
        {comma}
      </div>
    );
  }

  const isArr = Array.isArray(value);
  const entries: Array<[string, unknown]> = isArr
    ? (value as unknown[]).map((v, i) => [String(i), v])
    : Object.entries(value as Record<string, unknown>);
  const [openCh, closeCh] = isArr ? ['[', ']'] : ['{', '}'];
  const shown = entries.slice(0, 500);

  return (
    <div className="json-tree__node" role="treeitem" aria-expanded={open}>
      <button type="button" className="json-tree__toggle" onClick={() => setOpen((o) => !o)}>
        <span className={`json-tree__caret${open ? ' is-open' : ''}`} aria-hidden="true">
          ▸
        </span>
        {key}
        {key ? ': ' : null}
        {openCh}
        {open ? null : (
          <span className="json-tree__summary">
            {' '}
            {summary(value)} {closeCh}
            {comma}
          </span>
        )}
      </button>
      {open ? (
        <>
          <div className="json-tree__kids" role="group">
            {shown.map(([k, v], i) => (
              <Node key={k} value={v} depth={depth + 1} label={isArr ? null : k} last={i === entries.length - 1} />
            ))}
            {entries.length > shown.length ? (
              <div className="json-tree__row json-tree__more">…{(entries.length - shown.length).toLocaleString()} more</div>
            ) : null}
          </div>
          <div className="json-tree__row">
            {closeCh}
            {comma}
          </div>
        </>
      ) : null}
    </div>
  );
}
