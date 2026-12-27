import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useActions, useAppState } from '../../state/app.js';
import { BotSigil } from '../../components/Sigil.js';
import { readPrefs } from '../../lib/notify.js';
import { G, p } from '../p.js';
import { Btn, stage } from '../parts.js';
import { useLock } from '../machine.js';
import { beingWatched } from '../mirror.js';
import { mayInterrupt } from '../spaces.js';
import { agentAsks, askDone, holdAsk, holdLine, letAskGo, letLineGo, lineOff, listen, tell, tellPrefs, useTelling, useTellPrefs, waitWhile } from '../tell.js';

/** What tell.ts decided to show, drawn in the design's four places. */

/** What the rest of the app says goes through here, once. */
export function TellHost({ showsApproval }: { /** Whether an agent's question is already in front of the person. */ showsApproval: (threadId: string) => boolean }): JSX.Element {
  const state = useAppState();
  const actions = useActions();
  const lock = useLock();
  const { tip, heard } = useTelling();
  const seen = useRef(new Set<string>());
  const shows = useRef(showsApproval);
  shows.current = showsApproval;
  const locked = useRef(false);
  locked.current = lock?.locked === true;

  useEffect(listen, []);
  useEffect(() => {
    waitWhile(() => locked.current || (tellPrefs().full && document.querySelector(`.${p('win')}.${p('focus')}.${p('max')}`) !== null));
    return () => waitWhile(() => false);
  }, []);
  useEffect(() => {
    for (const t of state.toasts) {
      if (seen.current.has(t.id)) continue;
      seen.current.add(t.id);
      if (t.mark !== 'asks') tell(t.message, { warn: t.level !== 'info', ...(t.action ? { act: t.action.label, run: t.action.run } : {}) });
      actions.store.dismissToast(t.id);
    }
  }, [state.toasts, actions]);

  /* Only a question asked while the desktop is up: what was waiting already is in Approvals. */
  useEffect(
    () =>
      actions.transport.on('approval.requested', ({ approval }) => {
        const bot = actions.store.getSnapshot().bots.find((b) => b.id === approval.botId);
        const prefs = readPrefs();
        if (!prefs.on || prefs.off.includes(approval.botId)) return;
        if (beingWatched()) return;
        /* This workspace's own say in who may interrupt. The card is in Approvals either way. */
        if (!mayInterrupt(approval.botId, approval.kind === 'payment' || /\bpa(y|id)\b|\btrade|\bbuy\b|\bsell\b|\$\d/i.test(approval.intention))) return;
        agentAsks({
          key: approval.id,
          botId: approval.botId,
          who: bot?.name ?? 'An agent',
          text: approval.intention,
          open: () => void actions.openThread(approval.threadId),
          over: () => shows.current(approval.threadId) || !actions.store.getSnapshot().pendingApprovals.some((a) => a.id === approval.id),
        });
      }),
    [actions],
  );

  return createPortal(
    <>
      {tip ? <TipBox key={tip.id} text={tip.text} fix={tip.fix} at={tip.at} /> : null}
      <div id="tl-live" role="status" aria-live="polite">
        {heard}
      </div>
    </>,
    stage(),
  );
}

function TipBox({ text, fix, at }: { text: string; fix: boolean; at: DOMRect }): JSX.Element {
  const box = useRef<HTMLDivElement>(null);
  const [place, setPlace] = useState({ left: 0, top: 0 });
  useLayoutEffect(() => {
    const s = stage().getBoundingClientRect();
    const { offsetWidth: w, offsetHeight: h } = box.current!;
    const up = at.top - s.top - h - 8;
    setPlace({ left: Math.round(Math.max(8, Math.min((at.left + at.right) / 2 - s.left - w / 2, s.width - w - 8))), top: Math.round(up > 34 ? up : at.bottom - s.top + 8) });
  }, [at]);
  return (
    <div id="tl-tip" ref={box} className={fix ? p('fix') : undefined} style={place} aria-hidden="true">
      <G i={fix ? 'warn' : 'check'} s={14} />
      <span>{text}</span>
    </div>
  );
}

/** One line in the middle of the bar, in the room between its menus and what is on its right. */
export function TellLine(): JSX.Element | null {
  const { line } = useTelling();
  const box = useRef<HTMLDivElement>(null);
  const [place, setPlace] = useState<{ below: boolean; left?: number; maxWidth?: number }>({ below: false });
  useLayoutEffect(() => {
    if (!line) return undefined;
    const put = (): void => {
      const el = box.current!;
      const bar = el.parentElement!;
      const b = bar.getBoundingClientRect();
      const shown = [...bar.querySelectorAll<HTMLElement>(`.${p('menu')}, #appname, #tb-more`)].filter((m) => m.offsetWidth > 0 && getComputedStyle(m).position !== 'absolute');
      const from = Math.max(b.left, ...shown.map((m) => m.getBoundingClientRect().right)) + 14 - b.left;
      const to = (bar.querySelector(`.${p('tb-right')}`)?.getBoundingClientRect().left ?? b.right) - 14 - b.left;
      const room = to - from;
      if (room < 220) return setPlace({ below: true });
      const w = Math.min(el.offsetWidth, room, 560);
      setPlace({ below: false, left: Math.round(Math.max(from, Math.min(b.width / 2 - w / 2, to - w))), maxWidth: Math.min(560, room) });
    };
    setPlace({ below: false });
    const id = requestAnimationFrame(put);
    globalThis.addEventListener('resize', put);
    return () => {
      cancelAnimationFrame(id);
      globalThis.removeEventListener('resize', put);
    };
  }, [line]);
  if (!line) return null;
  return (
    <div id="toast" key={line.id} ref={box} className={p(line.warn && 'warn', place.below && 'below')} style={{ left: place.left, maxWidth: place.maxWidth }} onPointerEnter={holdLine} onPointerLeave={() => letLineGo()}>
      <G i={line.warn ? 'warn' : 'check'} s={14} />
      <span className={p('clip')} title={line.text}>
        {line.text}
      </span>
      {line.act ? (
        <button
          type="button"
          onClick={() => {
            const run = line.run;
            lineOff();
            run?.();
          }}
        >
          {line.act}
        </button>
      ) : null}
    </div>
  );
}

/** An agent's question, beside Approvals. Pointing at it opens the whole of it. */
export function TellAsk(): JSX.Element | null {
  const { ask, line, more } = useTelling();
  const prefs = useTellPrefs();
  const button = useRef<HTMLButtonElement>(null);
  const [card, setCard] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout>>();
  const asCard = prefs.ask === 'card' || stage().clientWidth < 760;
  useEffect(() => setCard(false), [ask?.key]);
  useEffect(() => () => clearTimeout(timer.current), []);
  if (!ask) return null;
  const later = (on: boolean, ms: number): void => {
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setCard(on), ms);
  };
  const go = (): void => {
    askDone();
    ask.open();
  };
  const at = button.current?.getBoundingClientRect();
  const s = stage().getBoundingClientRect();
  return (
    <>
      {asCard ? null : (
        <button
          ref={button}
          key={ask.key}
          type="button"
          id="tb-ask"
          className={line ? p('mini') : undefined}
          aria-label={`${ask.who}: ${ask.text}. Open`}
          onPointerEnter={() => {
            holdAsk();
            later(true, 220);
          }}
          onPointerLeave={() => {
            letAskGo(1500);
            later(false, 260);
          }}
          onClick={go}
        >
          <BotSigil id={ask.botId} name={ask.who} size={18} />
          <b>{ask.who}</b>
          <span className={p('clip')}>{ask.text.replace(/^Wants to /, 'wants to ').replace(/^Needs your yes: /, 'asks: ')}</span>
        </button>
      )}
      {asCard || card
        ? createPortal(
            <div
              id="banner"
              role="status"
              style={!asCard && at ? { left: Math.min(s.width - 332, Math.max(12, Math.round(at.left - s.left))), right: 'auto' } : undefined}
              onPointerEnter={() => {
                clearTimeout(timer.current);
                holdAsk();
              }}
              onPointerLeave={() => {
                letAskGo(1500);
                if (!asCard) later(false, 260);
              }}
            >
              <span>
                <BotSigil id={ask.botId} name={ask.who} size={32} />
              </span>
              <div className={p('grow')}>
                <div className={p('row')}>
                  <b className={p('grow')}>{ask.who}</b>
                  <small className={p('muted')}>{more ? `${more} more` : 'now'}</small>
                </div>
                <div className={p('bn-txt')}>{ask.text}</div>
                <div className={p('row g8')} style={{ marginTop: 10 }}>
                  <Btn className="grow" onClick={go}>
                    Open
                  </Btn>
                  <Btn kind="subtle" className="grow" onClick={askDone}>
                    Later
                  </Btn>
                </div>
              </div>
            </div>,
            stage(),
          )
        : null}
    </>
  );
}
