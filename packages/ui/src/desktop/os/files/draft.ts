import { useCallback, useEffect, useRef, useState } from 'react';
import { useActions } from '../../../state/app.js';
import { filesChanged } from '../../filesAt.js';
import type { DiskFile } from '../../openFile.js';
import type { Inside } from './read.js';
import { problem } from './work.js';

/**
 * Typing in a text file. It saves itself a moment after the typing stops, over
 * the file as this window read it. When somebody else changed the file in the
 * meantime nothing is written: the person is asked which one to keep.
 */
export interface Draft {
  /** There is text here to type in. */
  on: boolean;
  text: string;
  /** Not text this can write back as it was, so it is only shown. */
  fixed: boolean;
  dirty: boolean;
  state: 'idle' | 'typing' | 'saving' | 'saved' | 'kept';
  /** Somebody else's change is on the disk, and this one isn't. */
  clash: boolean;
  start: (t: Extract<Inside, { t: 'text' }>, modifiedAt: string | null) => void;
  type: (text: string) => void;
  flush: () => Promise<void>;
  /** Keep this one, over theirs. */
  mine: () => Promise<void>;
  /** Let this one go, and show theirs. */
  theirs: () => void;
}
const PAUSE_MS = 900;

export function useDraft(file: DiskFile | null, _at: string | null, onSaved: (at: string) => void, onTheirs: () => void): Draft {
  const actions = useActions();
  const [now, setNow] = useState({ on: false, text: '', fixed: false, dirty: false, state: 'idle' as Draft['state'], clash: false });
  const held = useRef({ was: null as string | null, text: '', dirty: false, ends: '\n' as '\r\n' | '\n', mark: false, busy: null as Promise<void> | null });
  const timer = useRef<ReturnType<typeof setTimeout>>();
  const alive = useRef(true);
  const set = (change: Partial<typeof now>): void => {
    if (alive.current) setNow((n) => ({ ...n, ...change }));
  };

  const start = useCallback((t: Extract<Inside, { t: 'text' }>, modifiedAt: string | null): void => {
    const mark = t.text.startsWith('\uFEFF');
    const text = (mark ? t.text.slice(1) : t.text).replace(/\r\n/g, '\n');
    held.current = { was: modifiedAt, text, dirty: false, ends: t.ends, mark, busy: null };
    setNow({ on: true, text, fixed: !t.whole || !file, dirty: false, state: 'idle', clash: false });
  }, [file]);

  const save = async (over: boolean): Promise<void> => {
    clearTimeout(timer.current);
    const h = held.current;
    if (!file || !h.dirty) return;
    await h.busy;
    if (!h.dirty) return;
    const text = h.text;
    h.dirty = false;
    set({ state: 'saving' });
    h.busy = (async () => {
      try {
        const got = await actions.transport.request('files.save', { path: file.path, text: (h.mark ? '\uFEFF' : '') + (h.ends === '\r\n' ? text.replace(/\n/g, '\r\n') : text), was: over ? null : h.was });
        if (!got.saved) {
          h.dirty = true;
          return set({ clash: true, state: 'kept', dirty: true });
        }
        h.was = got.modifiedAt;
        onSaved(got.modifiedAt);
        filesChanged();
        set({ state: h.dirty ? 'typing' : 'saved', dirty: h.dirty, clash: false });
      } catch (err) {
        h.dirty = true;
        set({ state: 'kept', dirty: true });
        problem(actions, err);
      }
    })();
    await h.busy;
    h.busy = null;
  };
  const latest = useRef(save);
  latest.current = save;
  const type = (text: string): void => {
    held.current.text = text;
    held.current.dirty = true;
    set({ text, dirty: true, state: 'typing' });
    clearTimeout(timer.current);
    timer.current = setTimeout(() => void latest.current(false), PAUSE_MS);
  };
  /* Closing the window, or the app, saves what was typed. */
  useEffect(() => {
    alive.current = true;
    const last = (): void => void latest.current(false);
    globalThis.addEventListener('pagehide', last);
    return () => {
      alive.current = false;
      globalThis.removeEventListener('pagehide', last);
      last();
    };
  }, []);

  return {
    ...now,
    start,
    type,
    flush: () => latest.current(false),
    mine: () => latest.current(true),
    theirs: () => {
      held.current.dirty = false;
      setNow((n) => ({ ...n, clash: false, dirty: false, state: 'idle' }));
      onTheirs();
    },
  };
}
