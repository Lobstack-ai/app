import { describe, expect, it } from 'vitest';
import { dropNote, inlinePieces, readNotes, togglePin } from './notes.js';

describe('reading a bot’s notes as lines', () => {
  it('takes the bullet off what remember wrote', () => {
    // `remember` appends "- <fact>"; the reader should see the fact.
    const notes = readNotes('- prefers metric units\n- ships on Thursdays');
    expect(notes.map((n) => n.text)).toEqual(['prefers metric units', 'ships on Thursdays']);
  });

  it('keeps a hand-written heading, because a person put it there', () => {
    const notes = readNotes('## House rules\n\n- never email the CEO directly');
    // Kept, and shown as a heading (its ## taken off for display, never from the text).
    expect(notes.map((n) => [n.text, n.heading])).toEqual([
      ['House rules', true],
      ['never email the CEO directly', false],
    ]);
  });

  it('is empty for a bot that has learned nothing', () => {
    expect(readNotes('')).toEqual([]);
    expect(readNotes('\n\n  \n')).toEqual([]);
  });

  /*
   * The index is into the raw lines, not into the visible list. A blank line
   * between two notes would otherwise make "forget the second one" delete the
   * first.
   */
  it('points at the raw line, so blanks do not shift the target', () => {
    const md = '- one\n\n- two';
    const notes = readNotes(md);
    expect(notes[1]?.line).toBe(2);
    expect(dropNote(md, notes[1]!.line)).toBe('- one');
  });
});

describe('forgetting one note', () => {
  it('removes the line it was given', () => {
    expect(dropNote('- a\n- b\n- c', 1)).toBe('- a\n- c');
  });

  it('does not leave a growing gap behind', () => {
    // Every removal used to leave its blank line, so a profile that had been
    // edited a few times went to the model as mostly newlines.
    expect(dropNote('- a\n\n\n- b', 3)).toBe('- a');
  });

  it('ignores an index that is no longer there', () => {
    expect(dropNote('- a', 9)).toBe('- a');
    expect(dropNote('- a', -1)).toBe('- a');
  });
});

describe('pinning a note', () => {
  it('adds and removes the [pin] marker after the bullet, and reads it back', () => {
    const md = '- prefers metric units\n- ships on Thursdays';
    const pinned = togglePin(md, 1);
    expect(pinned).toBe('- prefers metric units\n- [pin] ships on Thursdays');
    expect(readNotes(pinned)[1]).toEqual({ line: 1, text: 'ships on Thursdays', pinned: true, heading: false });
    expect(togglePin(pinned, 1)).toBe(md);
  });

  it('gives a bare line a bullet when pinning it', () => {
    expect(togglePin('Only on Tuesdays.', 0)).toBe('- [pin] Only on Tuesdays.');
  });
});

describe('notes the agent formatted', () => {
  it('reads a Markdown heading as a heading, not a note to pin', () => {
    const notes = readNotes('## What I have learned here\n- Send reports as PDF\n- [pin] Brandon signs off at 5');
    expect(notes.map((n) => [n.text, n.heading, n.pinned])).toEqual([
      ['What I have learned here', true, false],
      ['Send reports as PDF', false, false],
      ['Brandon signs off at 5', false, true],
    ]);
  });

  it('shows `code` and **bold** as such, without their marks', () => {
    expect(inlinePieces('Run `pnpm test` before **every** push')).toEqual([
      { kind: 'text', text: 'Run ' },
      { kind: 'code', text: 'pnpm test' },
      { kind: 'text', text: ' before ' },
      { kind: 'strong', text: 'every' },
      { kind: 'text', text: ' push' },
    ]);
    expect(inlinePieces('plain')).toEqual([{ kind: 'text', text: 'plain' }]);
  });
});
