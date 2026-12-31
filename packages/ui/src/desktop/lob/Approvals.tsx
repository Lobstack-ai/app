import { useEffect, useMemo, useRef, useState } from 'react';
import { approveRefusal, paymentOnCard } from '@harness/core';
import { useActions, useAppState } from '../../state/app.js';
import { setupAskOf } from '../../components/SetupCard.js';
import { approvalKeyAction, approvalKeyTarget, reselect } from '../../lib/approvalKeys.js';
import { useDelegatedWaiting } from '../../lib/delegatedWaiting.js';
import { scrollMotion } from '../../lib/presence.js';
import { AllDone } from '../os/HomePage.js';
import { p } from '../p.js';
import { Body, Head, Link } from '../parts.js';
import { asCards, doingOf } from '../../lib/programAsk.js';
import { answer, AskCards, DoneLine, sayWhy } from './Approval.js';
import { JobCard } from './Cards.js';
import { botById } from '../../state/store.js';

/**
 * Everything waiting for your yes, newest first. The keys: J and K to move,
 * A to approve, D for not now, Enter to open the conversation it came from.
 */
export function Approvals({ front, focus }: { front: boolean; focus?: string | undefined }): JSX.Element {
  const state = useAppState();
  const actions = useActions();
  const plans = useDelegatedWaiting();
  const waiting = useMemo(() => [...state.pendingApprovals].sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt)), [state.pendingApprovals]);
  /* A list is one stop for the keys. */
  const cards = useMemo(() => asCards(waiting).map((c) => c[0]!), [waiting]);
  const ids = cards.map((a) => a.id);
  const was = useRef<string[]>(ids);
  const [at, setAt] = useState<string | null>(focus ?? null);
  const keyed = useRef(false);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => void actions.refreshApprovals(), [actions]);

  /* The one after the one that went, so A A A answers three. */
  useEffect(() => {
    if (at !== null) setAt(reselect(was.current, ids, at));
    was.current = ids;
  }, [ids.join()]);
  const show = (id: string): void => {
    const card = document.getElementById(`approval-${id}`);
    card?.scrollIntoView({ block: 'center', behavior: scrollMotion() });
  };
  useEffect(() => {
    if (!focus) return;
    setAt(focus);
    requestAnimationFrame(() => show(focus));
  }, [focus]);

  useEffect(() => {
    if (!front) return undefined;
    const onKey = (e: KeyboardEvent): void => {
      const act = approvalKeyAction(e, approvalKeyTarget(e.target as Element | null));
      if (!act || cards.length === 0 || document.querySelector('#pin, .p-st-sheet, #plan')) return;
      e.preventDefault();
      const i = at === null ? -1 : ids.indexOf(at);
      if (act === 'next' || act === 'prev') {
        const next = ids[Math.max(0, Math.min(ids.length - 1, i < 0 ? 0 : i + (act === 'next' ? 1 : -1)))]!;
        keyed.current = true;
        setAt(next);
        show(next);
        return;
      }
      const a = cards[Math.max(0, i)]!;
      if (act === 'open') return void actions.openThread(a.threadId);
      if (i < 0) return setAt(a.id);
      const button = (which: string): HTMLElement | null | undefined => document.getElementById(`approval-${a.id}`)?.querySelector<HTMLElement>(which);
      /* A program's card asks why, so the no is said there. */
      if (act === 'deny' && doingOf(a)) return button('[data-act="no"]')?.click();
      if (act === 'deny') return void answer(actions, { approvalId: a.id, decision: 'deny' }).then((w) => (w ? actions.store.toast('error', w) : sayWhy(actions, a, botById(state, a.botId)?.name ?? 'The agent')));
      if (state.access?.shared && approveRefusal(a.startedBy ?? null, state.access.you)) return;
      /* Money, and an app to connect, take more than a key: the card's own button does it. */
      if (paymentOnCard(a) || a.kind === 'payment' || setupAskOf(a) || doingOf(a)?.list) return button('[data-act="approve"], .p-btn')?.focus();
      void answer(actions, { approvalId: a.id, decision: 'approve_once' }).then((w) => w && actions.store.toast('error', w));
    };
    addEventListener('keydown', onKey);
    return () => removeEventListener('keydown', onKey);
  }, [front, cards, at, actions, state.access]);

  const none = state.approvalsLoaded && waiting.length === 0 && plans.length === 0;
  const said = state.recentDecisions.slice(0, 5);
  return (
    <>
      <Head title="Approvals" />
      <Body front={front} className="scroll pad20">
        {none ? (
          <div style={{ maxWidth: 640 }}>
            <AllDone />
          </div>
        ) : (
          <div className="lob-cards" ref={box}>
            {plans.map((id) => (
              <JobCard key={id} jobId={id} alone />
            ))}
            <AskCards list={waiting} away at={at} />
          </div>
        )}
        {!none && said.length > 0 ? (
          <div style={{ marginTop: 24 }}>
            <div className={p('sh')}>
              <b>Answered</b>
              <Link onClick={() => actions.setView({ kind: 'receipts' })}>See All</Link>
            </div>
            <div className="lob-cards">
              {said.map((a) => (
                <DoneLine key={a.id} approval={a} />
              ))}
            </div>
          </div>
        ) : null}
      </Body>
    </>
  );
}
