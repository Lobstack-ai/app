import { describe, expect, it } from 'vitest';
import { strFromU8, unzipSync } from 'fflate';
import { documentSlug, markdownToDocx } from './docx.js';

const SAMPLE = `# Quarterly review

A short summary with **bold**, *italic*, \`code\` and a [link](https://example.com?a=1&b=2).

## Findings

1. Revenue grew
   - mostly in EMEA
   - some in APAC
2. Costs held

| Region | Revenue | Change |
|:--|--:|:-:|
| EMEA | $1.2m | +12% |
| APAC | $0.4m | +3% |

> Quote with <script>alert(1)</script> & friends

\`\`\`ts
const x = 1 < 2;
\`\`\`

- [x] done
- [ ] todo

---

Closing line.`;

/** Every tag opened is closed, in order: a crude but real well-formedness check. */
function balanced(xml: string): boolean {
  const stack: string[] = [];
  for (const m of xml.matchAll(/<(\/?)([A-Za-z][\w:.-]*)([^>]*?)(\/?)>/g)) {
    const [, close, name, , self] = m;
    if (self) continue;
    if (close) {
      if (stack.pop() !== name) return false;
    } else stack.push(name!);
  }
  return stack.length === 0;
}

describe('markdownToDocx', () => {
  const files = unzipSync(markdownToDocx({ markdown: SAMPLE, author: 'Research' }, new Date('2026-09-27T12:00:00Z')));
  const doc = strFromU8(files['word/document.xml']!);

  it('is a Word package with every part it declares', () => {
    for (const part of [
      '[Content_Types].xml',
      '_rels/.rels',
      'word/document.xml',
      'word/styles.xml',
      'word/numbering.xml',
      'word/_rels/document.xml.rels',
      'docProps/core.xml',
    ]) {
      expect(files[part], part).toBeDefined();
      expect(balanced(strFromU8(files[part]!)), part).toBe(true);
    }
  });

  it('uses real styles, so Word’s navigation and contents work', () => {
    expect(doc).toContain('<w:pStyle w:val="Title"/>');
    expect(doc).toContain('<w:pStyle w:val="Heading2"/>');
    const styles = strFromU8(files['word/styles.xml']!);
    for (const id of ['Heading1', 'Heading2', 'Heading3', 'Quote', 'Code', 'LobTable', 'Hyperlink', 'ListParagraph']) {
      expect(styles).toContain(`w:styleId="${id}"`);
    }
    expect(styles).toContain('<w:outlineLvl w:val="1"/>');
  });

  it('numbers lists, nests them, and restarts each one', () => {
    expect(doc).toContain('<w:ilvl w:val="1"/>');
    const numbering = strFromU8(files['word/numbering.xml']!);
    expect(numbering.match(/<w:num w:numId=/g)?.length).toBeGreaterThanOrEqual(3);
  });

  it('builds a table with a repeating header row and alignment', () => {
    expect(doc).toContain('<w:tblHeader/>');
    expect(doc).toContain('<w:jc w:val="right"/>');
    expect(doc).toContain('<w:jc w:val="center"/>');
  });

  it('escapes the text, so model output cannot become document structure', () => {
    expect(doc).not.toContain('<script>');
    expect(doc).toContain('&lt;script&gt;');
    expect(doc).toContain('1 &lt; 2');
    const rels = strFromU8(files['word/_rels/document.xml.rels']!);
    expect(rels).toContain('https://example.com?a=1&amp;b=2');
    expect(rels).toContain('TargetMode="External"');
  });

  it('writes task boxes and the author line', () => {
    expect(doc).toContain('☑');
    expect(doc).toContain('☐');
    expect(doc).toContain('Research · 27 September 2026');
  });
});

describe('documentSlug', () => {
  it('makes a file name from a title', () => {
    expect(documentSlug('Q3 Review: **Revenue** & Costs')).toBe('q3-review-revenue-costs');
    expect(documentSlug('')).toBe('document');
    expect(documentSlug('Café résumé')).toBe('cafe-resume');
  });
});
