import { useCallback, useEffect, useMemo, useState } from 'react';
import type { Approval, Bot } from '@harness/core';
import { useActions, useAppState } from '../state/app.js';
import { botById } from '../state/store.js';
import { botHueStyle } from '../lib/botColor.js';
import { formatRelative } from '../lib/format.js';
import { ApprovalCard } from '../components/ApprovalCard.js';
import { Avatar } from '../components/Rail.js';
import { ArrowOut, ChevronDown, ChevronRight } from '../components/Icon.js';
import './views.css';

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
  const [open, setOpen] = useState(false);
  if (decided.length === 0) return null;

  return (
    <section className="decided">
      <button
        type="button"
        className="decided__toggle"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
      >
        {open ? <ChevronDown /> : <ChevronRight />}
        Recently decided
        <span className="decided__count">{decided.length}</span>
      </button>
      {open ? (
        <>
          <ul className="decided__list">
            {decided.map((a) => {
              const bot = botById(state, a.botId);
              return (
                <li key={a.id} className="decided__row">
                  <span className={`decided__verb decided__verb--${a.state}`}>{VERB[a.state]}</span>
                  <span className="decided__what" title={a.intention}>
                    {a.intention}
                  </span>
                  <span className="decided__bot" style={botHueStyle(a.botId)}>
                    {bot?.name ?? 'a bot'}
                  </span>
                  <span className="decided__when">
                    {formatRelative(a.decidedAt ?? a.createdAt)}
                  </span>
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
            The last {decided.length} decision{decided.length === 1 ? '' : 's'}, newest first.
            “Expired” means the run ended before anyone answered.
          </p>
        </>
      ) : null}
    </section>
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
  const groups = useMemo(() => group(pending, state.bots), [pending, state.bots]);

  const [cursor, setCursor] = useState(0);
  const [denyArmed, setDenyArmed] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  // The cursor is an index into a list that shrinks under it. Clamping here
  // means deciding the last item leaves the cursor on the new last item
  // rather than pointing past the end.
  const index = Math.min(cursor, Math.max(0, pending.length - 1));
  const current = pending[index];

  useEffect(() => {
    if (cursor !== index) setCursor(index);
  }, [cursor, index]);

  useEffect(() => {
    if (!current) return;
    const el = globalThis.document?.getElementById(`approval-${current.id}`);
    el?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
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
      if (busy) return;
      setBusy(true);
      const ok = await actions.decide(approval.id, 'approve_once');
      setBusy(false);
      if (ok) actions.store.toast('info', `Approved: ${approval.intention}`);
    },
    [actions, busy],
  );

  /*
   * Keyboard triage.
   *
   * Shortcuts stay out of the way of typing: while the caret is in the deny
   * box -- or any other field -- the letters are letters. `d` arms the deny
   * box rather than denying outright, because a denial cannot be taken back
   * and one stray key should not spend it.
   */
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const target = e.target as HTMLElement | null;
      const typing =
        target?.tagName === 'INPUT' ||
        target?.tagName === 'TEXTAREA' ||
        target?.isContentEditable === true;
      if (typing) return;
      if (state.drawer || state.paletteOpen) return;
      const item = pending[Math.min(cursor, pending.length - 1)];
      if (!item) return;

      switch (e.key) {
        case 'j':
        case 'ArrowDown':
          e.preventDefault();
          setDenyArmed(null);
          setCursor((c) => Math.min(c + 1, pending.length - 1));
          return;
        case 'k':
        case 'ArrowUp':
          e.preventDefault();
          setDenyArmed(null);
          setCursor((c) => Math.max(c - 1, 0));
          return;
        case 'a':
          e.preventDefault();
          void approve(item);
          return;
        case 'd':
          e.preventDefault();
          setDenyArmed(item.id);
          return;
        case 'Enter':
          e.preventDefault();
          void actions.openThread(item.threadId);
          return;
        default:
      }
    };
    globalThis.addEventListener('keydown', onKey);
    return () => globalThis.removeEventListener('keydown', onKey);
  }, [pending, cursor, approve, actions, state.drawer, state.paletteOpen]);

  const empty = pending.length === 0;

  return (
    <div className="page">
      <header className="page__head">
        <h1 className="page__title">Approvals</h1>
        <p className="page__sub">
          {empty
            ? 'Everything your bots wanted to do, they have done.'
            : `${pending.length} decision${pending.length === 1 ? '' : 's'} waiting, newest first.`}
        </p>
      </header>

      <div className="page__body page__body--inbox">
        {empty ? (
          <div className="empty">
            <p className="empty__lead">Nothing needs you.</p>
            <p className="empty__note">
              A bot pauses here when it wants to change a file, run a command, or spend money — and
              it waits rather than guessing. When one does, the request appears at the top with the
              exact diff or command, so you can answer it in a second and get on with your day.
            </p>
          </div>
        ) : (
          groups.map((g) => (
            <section key={`${g.botId}-${g.items[0]?.id ?? ''}`} className="inbox-group">
              <header className="inbox-group__head" style={botHueStyle(g.botId)}>
                <Avatar label={g.bot?.avatar ?? '??'} size={20} id={g.botId} />
                <span className="inbox-group__name">{g.bot?.name ?? 'Unknown bot'}</span>
                <span className="inbox-group__count">
                  {g.items.length} waiting
                </span>
              </header>
              {g.items.map((approval) => (
                <ApprovalCard
                  key={approval.id}
                  approval={approval}
                  showContext
                  selected={approval.id === current?.id}
                  busy={busy && approval.id === current?.id}
                  denyOpen={denyArmed === approval.id}
                  onDenyOpenChange={(open) => setDenyArmed(open ? approval.id : null)}
                />
              ))}
            </section>
          ))
        )}

        <Resolved decided={state.recentDecisions} />
      </div>

      {empty ? null : (
        <footer className="keys" aria-label="Keyboard shortcuts">
          <span>
            <kbd>j</kbd>
            <kbd>k</kbd> move
          </span>
          <span>
            <kbd>a</kbd> approve
          </span>
          <span>
            <kbd>d</kbd> deny
          </span>
          <span>
            <kbd>Enter</kbd> open thread
          </span>
        </footer>
      )}
    </div>
  );
}
