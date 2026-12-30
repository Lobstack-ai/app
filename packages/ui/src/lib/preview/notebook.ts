/**
 * A Jupyter notebook (nbformat 4), as cells a person reads.
 *
 * Markdown cells go through the app's own Markdown renderer, code cells
 * through the highlighter, and outputs are text or pictures. An output's
 * `text/html` is NOT rendered -- a pandas table in HTML is still HTML from a
 * file -- its `text/plain` twin is shown instead, which every kernel writes
 * alongside. Pictures are PNG or JPEG only, as data: URLs, after checking the
 * payload really is base64.
 */

export type NbOutput =
  | { kind: 'text'; text: string; stream: 'stdout' | 'stderr' | 'result' }
  | { kind: 'image'; src: string }
  | { kind: 'error'; name: string; value: string; traceback: string };

export interface NbCell {
  type: 'markdown' | 'code' | 'raw';
  source: string;
  count: number | null;
  outputs: NbOutput[];
}

export interface Notebook {
  language: string;
  cells: NbCell[];
}

const joined = (v: unknown): string => (Array.isArray(v) ? v.join('') : typeof v === 'string' ? v : '');

/** Terminal colour codes, which tracebacks are full of. */
export function stripAnsi(s: string): string {
  // eslint-disable-next-line no-control-regex
  return s.replace(/\u001b\[[0-9;]*[A-Za-z]/g, '');
}

const BASE64 = /^[A-Za-z0-9+/\s]+={0,2}\s*$/;

function outputOf(o: Record<string, unknown>): NbOutput[] {
  const type = o.output_type;
  if (type === 'stream') {
    return [{ kind: 'text', text: joined(o.text), stream: o.name === 'stderr' ? 'stderr' : 'stdout' }];
  }
  if (type === 'error') {
    return [
      {
        kind: 'error',
        name: String(o.ename ?? 'Error'),
        value: String(o.evalue ?? ''),
        traceback: stripAnsi(Array.isArray(o.traceback) ? o.traceback.join('\n') : ''),
      },
    ];
  }
  if (type === 'execute_result' || type === 'display_data') {
    const data = (o.data ?? {}) as Record<string, unknown>;
    for (const mime of ['image/png', 'image/jpeg', 'image/gif']) {
      const b64 = joined(data[mime]).replace(/\s+/g, '');
      if (b64 && BASE64.test(b64)) return [{ kind: 'image', src: `data:${mime};base64,${b64}` }];
    }
    const text = joined(data['text/plain']);
    return text ? [{ kind: 'text', text, stream: 'result' }] : [];
  }
  return [];
}

export function parseNotebook(text: string): Notebook {
  const nb = JSON.parse(text) as Record<string, unknown>;
  if (!nb || typeof nb !== 'object' || !Array.isArray(nb.cells)) {
    throw new Error('This does not look like a Jupyter notebook.');
  }
  const meta = (nb.metadata ?? {}) as Record<string, Record<string, unknown> | undefined>;
  const language = String(meta.language_info?.name ?? meta.kernelspec?.language ?? 'python').toLowerCase();
  const cells: NbCell[] = (nb.cells as Array<Record<string, unknown>>).map((c) => {
    const type = c.cell_type === 'markdown' ? 'markdown' : c.cell_type === 'code' ? 'code' : 'raw';
    return {
      type,
      source: joined(c.source),
      count: typeof c.execution_count === 'number' ? c.execution_count : null,
      outputs: type === 'code' && Array.isArray(c.outputs) ? (c.outputs as Array<Record<string, unknown>>).flatMap(outputOf) : [],
    };
  });
  return { language, cells };
}
