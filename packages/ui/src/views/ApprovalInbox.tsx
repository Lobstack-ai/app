import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { approveRefusal, jobNeedsPerson, wasWatched, type Approval, type Bot } from '@harness/core';
import { JobCard } from '../components/JobCard.js';
import { useActions, useAppState } from '../state/app.js';
import { botById } from '../state/store.js';
import { botHueStyle } from '../lib/botColor.js';
import { formatRelative } from '../lib/format.js';
import { ApprovalCard, toastApproved } from '../components/ApprovalCard.js';
import { APPROVAL_KEYS, approvalKeyAction, approvalKeyTarget, reselect } from '../lib/approvalKeys.js';
import { BotSigil } from '../components/Sigil.js';
import { ArrowOut } from '../components/Icon.js';
import { Collapsible } from '../components/Collapsible.js';
import { EmptyState } from '../components/EmptyState.js';
import './views.css';
import { prefersReducedMotion, scrollMotion } from '../lib/presence.js';
import { LEAVE_MS, successorOf, withLeaving } from '../lib/leaving.js';
import { sortLeft } from '../lib/remembered.js';

/* ------------------------------------------------------------------ */
/* Grouping                                                            */
/* ------------------------------------------------------------------ */

interface Group {
  botId: string;
  bot: Bot | undefined;
  items: Approval[];
}

/**
 * Newest first, then grouped by bot without losing that order.
 *
 * The queue is a queue: the ordering of the whole list is by age, and the
 * grouping only puts a heading in front of a run of items from the same bot.
 * Sorting by bot first would quietly re-order what someone is triaging.
 */
function group(pending: Approval[], bots: Bot[]): Group[] {
  const byId = new Map(bots.map((b) => [b.id, b]));
  const groups: Group[] = [];
  for (const approval of pending) {
    const last = groups[groups.length - 1];
    if (last && last.botId === approval.botId) last.items.push(approval);
    else groups.push({ botId: approval.botId, bot: byId.get(approval.botId), items: [approval] });
  }
  return groups;
}

/* ------------------------------------------------------------------ */
/* Resolved                                                            */
/* ------------------------------------------------------------------ */

const VERB: Record<Approval['state'], string> = {
  pending: 'Waiting',
  granted: 'Approved',
  denied: 'Denied',
  expired: 'Expired',
};


/** What started a run, for the marker on a trail row. */
const INITIATOR_LABEL: Record<Approval['initiator'], string> = {
  person: 'you',
  routine: 'on a schedule',
  handoff: 'handed over',
  dispatch: 'an agent asked',
  event: 'something arrived',
};

/** Approved by an earned permission (bots that learn, step 4): `grant:<id>`. */
const isEarned = (a: Approval): boolean => a.decidedBy === 'policy' && (a.decidedByName ?? '').startsWith('grant:');

/** The long version, for the title attribute. Says which half of it applied. */
function whyAlone(a: Approval): string {
  if (a.decidedBy === 'policy') {
    if (isEarned(a)) return 'Approved by a permission this agent earned and you kept. It asks again if it ever gets this wrong.';
    return a.initiator === 'routine'
      ? 'A schedule started it and your rules answered. Nobody saw this.'
      : 'Your rules answered this without asking anyone.';
  }
  if (a.initiator === 'routine') return 'Started by a schedule, not by a person.';
  if (a.initiator === 'handoff') return 'An agent handed this work into a conversation nobody has open.';
  return 'An agent asked for this, not a person.';
}

/**
 * The audit trail.
 *
 * Collapsed by default because it is history, and open in one click because
 * "what did I already say yes to?" is a question people genuinely ask. It is
 * the daemon's record, not this client's memory, so it survives a reload and
 * includes decisions made from another window.
 *
 * Expired rows are in it deliberately: a request nobody answered before the
 * run ended is an outcome of its own, and one that says something about how
 * long a bot sat waiting.
 */
function Resolved({ decided }: { decided: Approval[] }): JSX.Element | null {
  const state = useAppState();
  const actions = useActions();
  /* Open/closed now belongs to <Collapsible>. */
  /*
   * "Show me what happened while nobody was looking."
   *
   * The most useful question this screen can answer, and until now it could
   * not answer it at all: the decisions made with nobody present were the only
   * decisions that left no row. A schedule firing at 6am, a bot handing work
   * into a private thread, a bot on `auto` deciding for itself — all of that
   * is here now, and this is the filter that finds it.
   */
  const [unwatchedOnly, setUnwatchedOnly] = useState(false);
  const unwatched = decided.filter((a) => !wasWatched(a));
  const rows = unwatchedOnly ? unwatched : decided;
  if (decided.length === 0) return null;

  return (
    <Collapsible label="Recently decided" count={decided.length} className="decided collapse--sub">
      <>
          {unwatched.length > 0 ? (
            <div className="decided__filter">
              <label className="decided__check">
                <input
                  type="checkbox"
                  checked={unwatchedOnly}
                  onChange={(e) => setUnwatchedOnly(e.target.checked)}
                />
                <span>
                  Only what nobody watched
                  <span className="decided__count">{unwatched.length}</span>
                </span>
              </label>
            </div>
          ) : null}
          <ul className="decided__list">
            {rows.map((a) => {
              const bot = botById(state, a.botId);
              return (
                <li key={a.id} className="decided__row">
                  <span className={`decided__verb decided__verb--${a.state}`}>
                    {VERB[a.state]}
                    {/* "Approved by Maaz", on a server several people use. */}
                    {state.access?.shared && a.decidedByName ? ` by ${a.decidedByName}` : ''}
                  </span>
                  <span className="decided__what" title={a.intention}>
                    {a.intention}
                  </span>
                  <span className="decided__bot" style={botHueStyle(a.botId)}>
                    {bot?.name ?? 'an agent'}
                  </span>
                  <span className="decided__when">
                    {formatRelative(a.decidedAt ?? a.createdAt)}
                  </span>
                  {/*
                    Said on the row, not only in the filter. Reading the trail
                    top to bottom, the thing you need to know about a line is
                    whether a person was there for it.
                  */}
                  {wasWatched(a) ? null : (
                    <span className="decided__alone" title={whyAlone(a)}>
                      {isEarned(a) ? 'earned permission' : a.decidedBy === 'policy' ? 'no one asked' : INITIATOR_LABEL[a.initiator]}
                    </span>
                  )}
                  {/* A record you cannot follow back to its context is a log,
                      not an audit trail. */}
                  <button
                    type="button"
                    className="decided__open"
                    onClick={() => void actions.openThread(a.threadId)}
                  >
                    Open the thread
                    <ArrowOut size={11} />
                  </button>
                </li>
              );
            })}
          </ul>
          <p className="hint">
            {unwatchedOnly ? (
              <>
                {rows.length} of the last {decided.length} were decided with nobody present.
              </>
            ) : (
              <>
                The last {decided.length} decision{decided.length === 1 ? '' : 's'}, newest first.
                “Expired” means the run ended before anyone answered.
              </>
            )}
          </p>
      </>
    </Collapsible>
  );
}

/* ------------------------------------------------------------------ */
/* The inbox                                                           */
/* ------------------------------------------------------------------ */

/**
 * Triage, not a list.
 *
 * This is the screen someone opens at six in the morning on a phone, so the
 * whole design is about deciding quickly and being sure of what you decided:
 * newest first, grouped by who is asking, one keystroke per answer, and a
 * history you can open when you want to check yourself.
 */
/**
 * Delegated jobs that need the person: a plan to approve or a result to
 * review (E4). Above the tool approvals, because a plan unblocks a whole job.
 */
function useDelegatedWaiting(): string[] {
  const actions = useActions();
  const [ids, setIds] = useState<string[]>([]);
  useEffect(() => {
    const load = (): void =>
      void actions.ask('job.list', { open: true }).then((jobs) => setIds((jobs ?? []).filter((j) => jobNeedsPerson(j.status)).map((j) => j.id)));
    load();
    return actions.listen('job.updated', load);
  }, [actions]);
  return ids;
}

/*
 * The ids are the inbox's, not this section's own: a plan waiting here is
 * something that needs you, so "Nothing needs you." cannot be said under it.
 */
function DelegatedWaiting({ ids }: { ids: string[] }): JSX.Element | null {
  if (ids.length === 0) return null;
  return (
    <section className="inbox-group" aria-label="Background tasks">
      <header className="inbox-group__head">
        <span className="inbox-group__name">Background tasks</span>
        <span className="inbox-group__count">{ids.length} waiting</span>
      </header>
      {ids.map((id) => (
        <JobCard key={id} jobId={id} />
      ))}
    </section>
  );
}

/** The nearest ancestor that scrolls. */
function scrollParent(el: HTMLElement | null): HTMLElement | null {
  for (let p = el?.parentElement ?? null; p; p = p.parentElement) {
    const o = getComputedStyle(p).overflowY;
    if (o === 'auto' || o === 'scroll') return p;
  }
  return null;
}

/** Wrapper of the card for an approval, wherever it is drawn. */
const cardEl = (id: string): HTMLElement | null =>
  globalThis.document?.querySelector<HTMLElement>(`[data-approval-id="${CSS.escape(id)}"]`) ?? null;

/**
 * UX 6: an answered card folds away in place instead of vanishing.
 *
 * The removal is noticed during render, so the card keeps its element (and
 * its transition runs) rather than being unmounted and drawn again. While it
 * folds, the next card is held where the answered one began whenever that
 * would otherwise slide it above the top of the page; once it is gone, focus
 * goes to the next card's Approve -- if focus was on the card, or nowhere.
 */
function useLeavingApprovals(pending: Approval[], resolved: (id: string) => Approval | undefined): {
  display: Approval[];
  leaving: ReadonlySet<string>;
  settling: () => boolean;
  claim: (id: string) => void;
} {
  const prev = useRef<Approval[]>(pending);
  const order = useRef<Approval[]>(pending);
  const gone = useRef(new Map<string, Approval>());
  /*
   * UX 20: cards that stay where they were once they stop waiting, as their
   * resolved line -- one that ran out of time says Expired, one answered with
   * a remembered yes says what was saved, with Undo. Kept for this visit.
   */
  const kept = useRef(new Map<string, Approval>());
  const keptSeen = useRef(new Set<string>());
  const started = useRef(new Set<string>());
  const busyUntil = useRef(0);
  /* Answered from this page's keyboard: focus follows to the next card. */
  const own = useRef(new Set<string>());
  const claim = useCallback((id: string) => void own.current.add(id), []);
  const [, bump] = useState(0);

  if (prev.current !== pending) {
    const ids = new Set(pending.map((a) => a.id));
    // Drawn as it was last seen -- waiting -- while it folds: an object the
    // transport handed over may already say "granted" by now.
    const left = prev.current.filter((a) => !ids.has(a.id) && !gone.current.has(a.id) && !kept.current.has(a.id));
    const { fold, stay } = sortLeft(left, resolved);
    for (const a of fold) gone.current.set(a.id, a);
    for (const a of stay) kept.current.set(a.id, a);
    for (const id of [...gone.current.keys()]) if (ids.has(id)) gone.current.delete(id);
    for (const id of [...kept.current.keys()]) if (ids.has(id)) kept.current.delete(id);
    prev.current = pending;
  }
  const display = withLeaving(order.current, pending, new Map([...gone.current, ...kept.current]));
  order.current = display;
  const leaving = new Set(gone.current.keys());

  useLayoutEffect(() => {
    // A card that stayed as its resolved line lost the button that had focus: on to the next card's.
    for (const [id] of kept.current) {
      if (keptSeen.current.has(id)) continue;
      keptSeen.current.add(id);
      const active = document.activeElement;
      const lost = !active || active === document.body || !active.isConnected;
      const nextItem = successorOf(display, id, new Set([...leaving, ...kept.current.keys()]));
      if ((lost || own.current.delete(id)) && nextItem) {
        cardEl(nextItem.id)?.querySelector<HTMLButtonElement>('.apr__actions button, .btn--primary')?.focus({ preventScroll: true });
      }
    }
    // Pin each newly folding element at its height, then let it run to nothing.
    for (const el of document.querySelectorAll<HTMLElement>('.inbox-fold.is-leaving:not([data-folding])')) {
      el.dataset.folding = '';
      el.style.height = `${el.getBoundingClientRect().height}px`;
      void el.offsetHeight;
      el.style.height = '0px';
    }
    // One that came back (answered elsewhere, then put back): whole again.
    for (const el of document.querySelectorAll<HTMLElement>('.inbox-fold[data-folding]:not(.is-leaving)')) {
      delete el.dataset.folding;
      el.style.height = '';
    }
    for (const [id] of gone.current) {
      if (started.current.has(id)) continue;
      started.current.add(id);
      const el = cardEl(id);
      const box = scrollParent(el);
      const nextItem = successorOf(display, id, leaving);
      const next = nextItem ? cardEl(nextItem.id) : null;
      const hadFocus = !!el && el.contains(document.activeElement);
      const ms = prefersReducedMotion() ? 0 : LEAVE_MS;
      busyUntil.current = performance.now() + ms + 300;
      // Where the next card should end up: where this one began, never above the top.
      const desired = el && box ? Math.max(el.getBoundingClientRect().top, box.getBoundingClientRect().top) : null;
      const hold = (): void => {
        if (!next || !box || desired === null || !next.isConnected) return;
        const delta = next.getBoundingClientRect().top - desired;
        if (delta < -0.5) box.scrollTop += delta;
      };
      let frame = 0;
      let done = false;
      const t0 = performance.now();
      const loop = (): void => {
        hold();
        if (!done && performance.now() - t0 < ms + 240) frame = requestAnimationFrame(loop);
      };
      if (ms > 0 && typeof requestAnimationFrame === 'function') frame = requestAnimationFrame(loop);
      // Gone once the fold has run (it can start a frame or two late on a
      // busy page), or shortly after it should have, whichever is first.
      const finish = (): void => {
        if (done) return;
        done = true;
        el?.removeEventListener('transitionend', onEnd);
        cancelAnimationFrame(frame);
        gone.current.delete(id);
        started.current.delete(id);
        bump((n) => n + 1);
        // After the card has left the page: hold once more, then focus.
        requestAnimationFrame(() => {
          hold();
          // When it was answered here -- on the card, or with `a` -- or focus
          // went with it. Never when it was answered somewhere else and the
          // person is busy with something on this page.
          const active = document.activeElement;
          const lost = !active || active === document.body || !active.isConnected;
          const mine = hadFocus || own.current.delete(id);
          if (!(lost || mine) || !nextItem) return;
          if (active instanceof HTMLElement && /^(INPUT|TEXTAREA)$/.test(active.tagName)) return;
          const btn = cardEl(nextItem.id)?.querySelector<HTMLButtonElement>('.apr__actions button, .btn--primary');
          btn?.focus({ preventScroll: true });
        });
      };
      const onEnd = (e: TransitionEvent): void => {
        if (e.target === el && e.propertyName === 'height') finish();
      };
      if (ms === 0) finish();
      else {
        el?.addEventListener('transitionend', onEnd);
        globalThis.setTimeout(finish, ms + 200);
      }
    }
  });

  return {
    display,
    leaving,
    settling: () => performance.now() < busyUntil.current,
    claim,
  };
}

export function ApprovalInbox(): JSX.Element {
  const state = useAppState();
  const actions = useActions();

  const pending = useMemo(
    () =>
      [...state.pendingApprovals].sort(
        (a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt),
      ),
    [state.pendingApprovals],
  );
  const decided = state.recentDecisions;
  const resolvedById = useCallback((id: string) => decided.find((a) => a.id === id), [decided]);
  const { display, leaving, settling, claim } = useLeavingApprovals(pending, resolvedById);
  const groups = useMemo(() => group(display, state.bots), [display, state.bots]);

  /*
   * The selection is an approval id, not an index: a card above it leaving
   * (answered elsewhere, expired) must not slide a different card under `a`.
   * Only when the selected card itself leaves does it move, to the card that
   * took its place (lib/approvalKeys.ts reselect).
   */
  const [selected, setSelected] = useState<string | null>(null);
  const lastIds = useRef<string[]>([]);
  const ids = useMemo(() => pending.map((a) => a.id), [pending]);
  const currentId = reselect(lastIds.current, ids, selected);
  const index = currentId === null ? -1 : ids.indexOf(currentId);
  const current = index >= 0 ? pending[index] : undefined;
  const [denyArmed, setDenyArmed] = useState<string | null>(null);
  // Which card the keyboard is deciding: only that one goes dead. A boolean
  // here made the NEXT card read "Deciding…" the moment the answered one left.
  const [busy, setBusy] = useState<string | null>(null);

  useEffect(() => {
    lastIds.current = ids;
    if (currentId !== selected) setSelected(currentId);
  }, [ids, currentId, selected]);

  /*
   * Arriving puts the keyboard on a card: the one asked for (the palette's
   * "Review next"), else the first. Before this, clicking Approvals in the rail
   * left focus on the rail row, so the page's own j / k / a did nothing and `j`
   * moved the rail instead. The card itself takes focus, not its Approve
   * button: arriving is never one Enter away from a yes.
   */
  const askedFor = state.view.kind === 'approvals' ? (state.view.focus ?? null) : null;
  const arrivedFor = useRef<string | null | undefined>(undefined);
  /* The card arrival just scrolled to: the cursor effect below leaves that one scroll alone. */
  const arrivalScrolled = useRef<string | null>(null);
  useEffect(() => {
    if (pending.length === 0 || arrivedFor.current === askedFor) return;
    arrivedFor.current = askedFor;
    const target = (askedFor ? pending.find((a) => a.id === askedFor) : undefined) ?? pending[0]!;
    setSelected(target.id);
    arrivalScrolled.current = target.id;
    const raf = globalThis.requestAnimationFrame ?? ((f: FrameRequestCallback) => setTimeout(f, 0));
    raf(() => {
      const el = cardEl(target.id);
      if (!el) return;
      if (!el.hasAttribute('tabindex')) el.setAttribute('tabindex', '-1');
      el.focus({ preventScroll: true });
      /* 'start', not 'center': a tool card with its arguments is taller than the
         window, and centring it leaves its title at the bottom edge. An instant
         jump, not a smooth one: arriving is navigation, and a smooth scroll is
         cut short by the cursor effect and by groups above still laying out. */
      el.scrollIntoView({ block: askedFor ? 'start' : 'nearest' });
    });
  }, [askedFor, pending]);

  /* Focus moving onto a card -- Tab, a click, UX 6's move to the next Approve -- selects it. */
  useEffect(() => {
    const onFocus = (e: FocusEvent): void => {
      const id = approvalKeyTarget(e.target as Element | null).inCard;
      if (id && ids.includes(id)) setSelected(id);
    };
    globalThis.document?.addEventListener('focusin', onFocus);
    return () => globalThis.document?.removeEventListener('focusin', onFocus);
  }, [ids]);

  useEffect(() => {
    if (!current) return;
    // The cursor moved because a card was answered: the fold holds the page still.
    if (settling()) return;
    // Arriving scrolled this card to the top already; "nearest" would pull it back down.
    if (arrivalScrolled.current === current.id) {
      arrivalScrolled.current = null;
      return;
    }
    const el = globalThis.document?.getElementById(`approval-${current.id}`);
    el?.scrollIntoView({ block: 'nearest', behavior: scrollMotion() });
  }, [current?.id]);

  /*
   * Approving from the keyboard.
   *
   * Denying does not go through here: `d` opens the card's own deny box so a
   * reason can be typed, and the card sends it. A denial is the one decision
   * that cannot be taken back and the bot reads the reason, so it is worth the
   * extra keystroke.
   */
  const approve = useCallback(
    async (approval: Approval) => {
      if (busy !== null) return;
      // On a shared server, somebody else's card is theirs to approve. Say so
      // here rather than sending a request the daemon will refuse.
      const access = state.access;
      const refusal = access?.shared ? approveRefusal(approval.startedBy ?? null, access.you) : null;
      if (refusal) {
        actions.store.toast('info', refusal);
        return;
      }
      setBusy(approval.id);
      claim(approval.id);
      const ok = await actions.decide(approval.id, 'approve_once');
      setBusy(null);
      if (ok) toastApproved(actions, approval);
    },
    [actions, busy, state.access, claim],
  );

  /*
   * Keyboard triage.
   *
   * Shortcuts stay out of the way of typing: while the caret is in the deny
   * box -- or any other field -- the letters are letters. `d` arms the deny
   * box rather than denying outright, because a denial cannot be taken back
   * and one stray key should not spend it.
   */
  /*
   * Enter on a focused button or link is that control's: Approve approves.
   * Inside a card the letters act on that card (lib/approvalKeys.ts).
   */
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.defaultPrevented) return;
      if (state.drawer || state.paletteOpen) return;
      const target = approvalKeyTarget(e.target as Element | null);
      const action = approvalKeyAction(e, target);
      if (!action) return;
      // The card focus is in, when it is one still waiting; else the selection.
      const focusedAt = target.inCard === null ? -1 : pending.findIndex((a) => a.id === target.inCard);
      const at = focusedAt >= 0 ? focusedAt : index;
      const item = pending[at];
      if (!item) return;

      switch (action) {
        case 'next':
        case 'prev': {
          e.preventDefault();
          setDenyArmed(null);
          const to = pending[Math.max(0, Math.min(at + (action === 'next' ? 1 : -1), pending.length - 1))]!;
          setSelected(to.id);
          // Focus on a card goes with the selection, so the two never disagree.
          if (focusedAt >= 0 && to.id !== item.id) {
            cardEl(to.id)?.querySelector<HTMLButtonElement>('.apr__actions button, .btn--primary')?.focus({ preventScroll: true });
          }
          return;
        }
        case 'approve':
          e.preventDefault();
          void approve(item);
          return;
        case 'deny':
          e.preventDefault();
          setDenyArmed(item.id);
          return;
        case 'open':
          e.preventDefault();
          void actions.openThread(item.threadId);
          return;
        default:
      }
    };
    globalThis.addEventListener('keydown', onKey);
    return () => globalThis.removeEventListener('keydown', onKey);
  }, [pending, index, approve, actions, state.drawer, state.paletteOpen]);

  /* Drawn in place above, so not again in the decided list below. */
  const onPage = new Set(display.map((a) => a.id));
  const delegated = useDelegatedWaiting();
  const empty = pending.length === 0;
  // Nothing at all waiting: no tool request and no delegated plan or result.
  const clear = empty && delegated.length === 0;

  return (
    <div className="page page--reading">
      <header className="page__head">
        <h1 className="page__title">Approvals</h1>
        <p className="page__sub">
          {clear
            ? 'Everything your agents wanted to do, they have done.'
            : empty
              ? 'A background task is waiting for you.'
              : `${pending.length} decision${pending.length === 1 ? '' : 's'} waiting, newest first.`}
        </p>
        {/*
          The page's keys, where they can be seen (UX 23): they were a footer
          under the last card, out of sight on any list longer than the
          window. The same keys are on the shortcuts sheet.
        */}
        {empty ? null : (
          <p className="keys" aria-label="Keyboard shortcuts">
            {APPROVAL_KEYS.map((k) => (
              <span key={k.short}>
                {k.keys.map((key) => (
                  <kbd key={key}>{key}</kbd>
                ))}{' '}
                {k.short}
              </span>
            ))}
          </p>
        )}
      </header>

      <div className="page__body page__body--inbox">
        <DelegatedWaiting ids={delegated} />
        {clear ? (
          <EmptyState
            lob="happy"
            title="Nothing needs you."
            note="When an agent wants to send, change or spend something, it asks here first."
            action={
              <button type="button" className="btn" onClick={() => actions.setView({ kind: 'home' })}>
                Back to Home
              </button>
            }
          />
        ) : null}
        {/* With nothing waiting, the cards that stayed (Expired, Saved) are still drawn under the empty state. */}
        {(clear ? groups.map((g) => ({ ...g, items: g.items.filter((a) => !leaving.has(a.id)) })).filter((g) => g.items.length > 0) : groups).map((g, gi, drawn) => {
            const shown = g.items.filter((a) => !leaving.has(a.id));
            const waiting = shown.filter((a) => a.state === 'pending').length;
            // Keyed by the agent and which of its runs this is, not by its first
            // card: answering that card must not remount the group under the
            // next one (and drop the focus just moved there).
            const nth = drawn.slice(0, gi).filter((x) => x.botId === g.botId).length;
            return (
              <section
                key={`${g.botId}-${nth}`}
                className={`inbox-group inbox-fold${shown.length === 0 ? ' is-leaving' : ''}`}
              >
                <div className="inbox-fold__inner">
                  <header className="inbox-group__head" style={botHueStyle(g.botId)}>
                    <BotSigil id={g.botId} name={g.bot?.name} size={20} />
                    <span className="inbox-group__name">{g.bot?.name ?? 'Unknown agent'}</span>
                    {waiting > 0 || shown.length === 0 ? <span className="inbox-group__count">{Math.max(waiting, 1)} waiting</span> : null}
                  </header>
                  {g.items.map((approval) => {
                    const going = leaving.has(approval.id);
                    return (
                      <div
                        key={approval.id}
                        className={`inbox-fold${going ? ' is-leaving' : ''}`}
                        data-approval-id={approval.id}
                        aria-hidden={going || undefined}
                        // An answered card is still on screen for a moment; nothing in it can be pressed.
                        {...(going ? { inert: '' } : {})}
                      >
                        <div className="inbox-fold__inner">
                          <ApprovalCard
                            approval={approval}
                            showContext
                            grouped
                            selected={!going && approval.id === current?.id}
                            busy={busy === approval.id}
                            denyOpen={denyArmed === approval.id}
                            onDenyOpenChange={(open) => setDenyArmed(open ? approval.id : null)}
                          />
                        </div>
                      </div>
                    );
                  })}
                </div>
              </section>
            );
          })}

        <Resolved decided={state.recentDecisions.filter((a) => !onPage.has(a.id))} />
      </div>

    </div>
  );
}
