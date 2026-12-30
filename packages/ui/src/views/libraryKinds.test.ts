import { describe, expect, it } from 'vitest';
import { exportLabels, fileKind, kindWord, plainName } from './libraryKinds.js';

const f = (name: string, mediaType: string, kind: 'file' | 'app' = 'file') => ({ name, mediaType, kind });

describe('library kinds', () => {
  it('says what a file is in a plain word', () => {
    expect(kindWord(fileKind(f('flow.mmd', 'text/plain')))).toBe('Diagram');
    expect(kindWord(fileKind(f('a.md', 'text/markdown')))).toBe('Document');
    expect(kindWord(fileKind(f('a.docx', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document')))).toBe('Document');
    expect(kindWord(fileKind(f('a.png', 'image/png')))).toBe('Image');
    expect(kindWord(fileKind(f('a.csv', 'text/csv')))).toBe('Spreadsheet');
    expect(kindWord(fileKind(f('a.pptx', 'application/vnd.openxmlformats-officedocument.presentationml.presentation')))).toBe('Slides');
    expect(kindWord(fileKind(f('a.html', 'text/html', 'app')))).toBe('App');
  });

  it('numbers repeated formats instead of showing a word twice', () => {
    expect(exportLabels([f('c-1.png', 'image/png'), f('c-2.png', 'image/png'), f('c.pdf', 'application/pdf')])).toEqual([
      'Image 1',
      'Image 2',
      'PDF',
    ]);
    expect(exportLabels([f('c.docx', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document')])).toEqual(['Word']);
  });

  it('turns a file name into a title', () => {
    expect(plainName('nex-learned-router-architecture.mmd')).toBe('Nex learned router architecture');
  });
});
