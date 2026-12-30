/**
 * A search hit's preview, clean (UX 17).
 *
 * The daemon's snippet is a few words of the message either side of the
 * match, as stored: Markdown, code fences, LaTeX, mermaid, callouts. Read in
 * the palette that is noise ("``mermaid flowchart LR L[Ledger export] -->"),
 * and the match could be anywhere in the line, often past its right edge.
 *
 * So the preview is the words only -- every bit of syntax stripped -- cut to
 * a window that puts the first match near the start, with the match marked
 * for bold. It is returned as runs of text, never as HTML: the screen draws
 * them as React text nodes, so a message that says `<img onerror=…>` reads
 * as those characters and cannot become markup.
 */
import { HIT_CLOSE, HIT_OPEN } from '@harness/core';

export interface PreviewPart {
  text: string;
  hit: boolean;
}

/** Characters kept before the first match, so it sits near the start of the line. */
const LEAD = 32;
/** The longest preview; the row truncates anything wider. */
const MAX = 140;

const MERMAID_HEAD =
  /\b(?:flowchart|graph)\s+(?:TB|TD|BT|RL|LR)\b|\b(?:sequenceDiagram|classDiagram|stateDiagram(?:-v2)?|erDiagram|gantt|pie|journey|mindmap|timeline|gitGraph)\b/g;

/** The words of a Markdown snippet, every bit of its syntax gone. Match markers pass through. */
export function stripMarkdown(src: string): string {
  let s = src;
  // A diagram, by its fence, its header or its arrows. Only then are its
  // keywords and node shapes syntax: "timeline" and "pie" are words too.
  const diagram = /(?:```|~~~)mermaid|\b(?:flowchart|graph)\s+(?:TB|TD|BT|RL|LR)\b/.test(src) || /\s(?:-{2,3}>|={2,3}>|-\.->)\s?/.test(src);
  // Fences: ``` or ~~~ with a language (mermaid, ts, math...), whole or cut off by the snippet.
  s = s.replace(/(?:```|~~~)[\w+-]*/g, ' ');
  // Mermaid: the diagram's kind, its arrows and -- only in a diagram, where
  // `L[Ledger export]` is a node -- its node ids and shapes, leaving the labels.
  if (diagram) {
    s = s.replace(MERMAID_HEAD, ' ');
    s = s.replace(/\s*(?:<-{1,2}>|-{2,3}>|={2,3}>|-\.->|-\.-|-{2,3}|={3}|--x|--o|-->>|->>)\s*/g, ' ');
    s = s.replace(/\b[A-Za-z_]\w*\s*(?:\(\(|\[\[|\[\(|\[\/|\(\[|\{\{|\[|\(|\{)([^\]\)\}\n]*)(?:\)\)|\]\]|\)\]|\/\]|\]\)|\}\}|\]|\)|\})/g, ' $1 ');
    // A node the snippet cut off mid-shape ("F[F"), and a bare one-letter node id ("R -- yes").
    s = s.replace(/\b[A-Za-z_]\w*[[({]+[^\])}\s]*$/, ' ');
    s = s.replace(/(^|\s)[B-HJ-Z](?=\s|$)/g, '$1');
  }
  // Callouts and quotes: "> [!NOTE]", "> ".
  s = s.replace(/\[!(?:NOTE|TIP|IMPORTANT|WARNING|CAUTION|INFO|DANGER|SUCCESS|QUESTION|EXAMPLE|QUOTE|BUG|ABSTRACT|TODO)\][+-]?/gi, ' ');
  s = s.replace(/(^|\s)>+\s?/g, '$1');
  // Math: $$...$$, $...$, \(...\), \[...\]: drop the delimiters and the commands.
  s = s.replace(/\$\$|\\\(|\\\)|\\\[|\\\]/g, ' ');
  // A math delimiter, not a price: "$x" or "$\frac" opening (not "$5"), "x$" closing.
  s = s.replace(/\$(?=[^\d\s.,])|(?<=\S)\$(?=[\s.,;:!?)]|$)/g, '');
  s = s.replace(/\\(?:frac|sqrt|sum|int|prod|lim|left|right|cdot|times|text|mathrm|mathbf|operatorname|begin|end|quad|qquad)\b/g, ' ');
  s = s.replace(/\\([%&#_{}])/g, '$1');
  s = s.replace(/\\[a-zA-Z]+/g, ' ');

  // Images and links: the words, not the address.
  s = s.replace(/!\[([^\]]*)\]\([^)]*\)?/g, '$1');
  s = s.replace(/\[([^\]]*)\]\([^)]*\)?/g, '$1');
  // HTML tags, as tags.
  s = s.replace(/<\/?[a-zA-Z][^>\n]*>/g, ' ');
  // Inline code, emphasis, strike.
  s = s.replace(/`+/g, '');
  s = s.replace(/(\*\*|__|~~)/g, '');
  s = s.replace(/(^|[\s(])[*_]([^*_\s][^*_]*?)[*_](?=[\s).,;:!?]|$)/g, '$1$2');
  // Headings, list markers, rules and table pipes.
  s = s.replace(/(^|\n)\s{0,3}#{1,6}\s+/g, '$1');
  s = s.replace(/(^|\n)\s*(?:[-*+]|\d+[.)])\s+(?:\[[ xX]\]\s+)?/g, '$1');
  s = s.replace(/(^|\s)(?:-{3,}|\*{3,}|_{3,})(?=\s|$)/g, ' ');
  s = s.replace(/\s*\|\s*/g, ' ');
  // Braces left over from math or a node shape.
  s = s.replace(/[{}]/g, '');
  return s.replace(/\s+/g, ' ').trim();
}

/** The snippet as runs of text, matches marked. */
function parts(marked: string): PreviewPart[] {
  const out: PreviewPart[] = [];
  let hit = false;
  let buf = '';
  for (const ch of marked) {
    if (ch === HIT_OPEN || ch === HIT_CLOSE) {
      if (buf) out.push({ text: buf, hit });
      buf = '';
      hit = ch === HIT_OPEN;
      continue;
    }
    buf += ch;
  }
  if (buf) out.push({ text: buf, hit });
  return out;
}

/**
 * The preview for a snippet: syntax stripped, the first match a few words in
 * (with "…" where words were cut), at most MAX characters, the matches marked.
 */
export function searchPreview(snippet: string): PreviewPart[] {
  // A marker can sit inside syntax (`**\u0002Ledger\u0003**`), so strip around it: it is not a Markdown character.
  const clean = stripMarkdown(snippet).replace(/^…\s*|\s*…$/g, '');
  const first = clean.indexOf(HIT_OPEN);
  let start = 0;
  if (first > LEAD) {
    // Back to a word boundary, so the window does not open mid-word.
    const space = clean.lastIndexOf(' ', first - LEAD);
    start = space >= 0 ? space + 1 : first - LEAD;
  }
  let text = clean.slice(start);
  // Visible length: markers do not count.
  let end = text.length;
  let seen = 0;
  for (let i = 0; i < text.length; i += 1) {
    if (text[i] === HIT_OPEN || text[i] === HIT_CLOSE) continue;
    seen += 1;
    if (seen > MAX) {
      end = i;
      break;
    }
  }
  const cut = end < text.length;
  text = text.slice(0, end);
  // Close a match the cut left open.
  if ((text.split(HIT_OPEN).length - 1) > (text.split(HIT_CLOSE).length - 1)) text += HIT_CLOSE;
  const out = parts(text);
  const before = start > 0 || snippet.trimStart().startsWith('…');
  const after = cut || snippet.trimEnd().endsWith('…');
  if (before) out.unshift({ text: '…', hit: false });
  if (after) out.push({ text: '…', hit: false });
  // Tidy the joins: no "… " double spaces, no space before the closing ellipsis.
  return out.filter((p) => p.text.length > 0);
}

/** The preview as one plain string, for filtering and for assistive tech. */
export function previewText(p: readonly PreviewPart[]): string {
  return p.map((x) => x.text).join('').replace(/\s+/g, ' ').trim();
}
