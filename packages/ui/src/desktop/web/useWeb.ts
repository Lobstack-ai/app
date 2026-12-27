import { useEffect, useMemo, useRef, useState } from 'react';
import type { MethodName, MethodParams, MethodResults, WebFrame, WebState } from '@harness/core';
import { useActions } from '../../state/app.js';

/**
 * The person's browser, as this window sees it: ask for what is next, draw
 * it, ask again. One question is always open while the window is; pictures
 * are asked for only while the page can be seen.
 */
export interface Web {
  /** The site's own window it is for. Absent: the Browser window. */
  which?: string | undefined;
  state: WebState | null;
  /** The newest picture, for a page that was not there yet to draw it. */
  latest: { readonly current: WebFrame | null };
  /** Why there is nothing to show at all: another person's computer, or a daemon without a browser. */
  problem: string | null;
  /** Ask, and say a refusal out loud. Null when it was refused. */
  ask: <M extends MethodName>(method: M, params: MethodParams[M]) => Promise<MethodResults[M] | null>;
  /** Ask, and let a refusal pass: the next picture shows how things are. */
  tell: <M extends MethodName>(method: M, params: MethodParams[M]) => Promise<MethodResults[M] | null>;
}

/** `which` is a site's own window (`app:<id>`); left out, the Browser window's. */
export function useWeb(shown: boolean, draw: (frame: WebFrame) => Promise<void> | void, which?: string): Web {
  const actions = useActions();
  const [state, setState] = useState<WebState | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const seen = useRef({ rev: 0, frame: 0 });
  const drawRef = useRef(draw);
  drawRef.current = draw;
  const latest = useRef<WebFrame | null>(null);

  useEffect(() => {
    let live = true;
    void (async () => {
      let wait = 500;
      while (live) {
        try {
          const { rev, frame } = seen.current;
          const out = await actions.transport.request('web.next', { rev, frame, pictures: shown, ...(which ? { in: which } : {}) });
          if (!live) return;
          wait = 500;
          setProblem(null);
          if (out.state) {
            seen.current.rev = out.state.rev;
            setState(out.state);
          }
          if (out.frame) {
            seen.current.frame = out.frame.n;
            latest.current = out.frame;
            await drawRef.current(out.frame);
          }
        } catch (err) {
          if (!live) return;
          const { code } = err as { code?: string };
          if (code === 'FORBIDDEN' || code === 'CONFLICT' || code === 'BAD_REQUEST') return setProblem(err instanceof Error ? err.message : 'The browser didn’t answer');
          // The daemon is restarting. Its counts start again, so ours do too.
          seen.current = { rev: 0, frame: 0 };
          await new Promise((r) => setTimeout(r, wait));
          wait = Math.min(5_000, wait * 2);
        }
      }
    })();
    return () => {
      live = false;
    };
  }, [actions, shown, which]);

  return useMemo(() => {
    /** Everything asked through this goes to the browser it draws. */
    const inside = <P,>(method: string, params: P): P => (which && method.startsWith('web.') ? { ...params, in: which } : params);
    return {
      which,
      state,
      latest,
      problem,
      ask: (method, params) =>
        actions.transport.request(method, inside(method, params)).catch((err: unknown) => {
          actions.store.toast('warn', err instanceof Error ? err.message : 'That didn’t work');
          return null;
        }),
      tell: (method, params) => actions.transport.request(method, inside(method, params)).catch(() => null),
    };
  }, [actions, state, problem, which]);
}

/** Whether an element can be seen: its window is open, on this desktop, and this app's window is not hidden. */
export function useShown(ref: { current: Element | null }): boolean {
  const [on, setOn] = useState(true);
  const [awake, setAwake] = useState(true);
  useEffect(() => {
    const el = ref.current;
    if (!el || typeof IntersectionObserver === 'undefined') return undefined;
    const io = new IntersectionObserver(([e]) => setOn(e?.isIntersecting ?? true));
    io.observe(el);
    const look = (): void => setAwake(document.visibilityState !== 'hidden');
    look();
    document.addEventListener('visibilitychange', look);
    return () => {
      io.disconnect();
      document.removeEventListener('visibilitychange', look);
    };
  }, [ref]);
  return on && awake;
}
