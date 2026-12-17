import { useCallback, useEffect, useId, useState } from 'react';
import { NEX_JOB_WORDS, NEX_OUTCOME_WORDS, nexCostWords, type NexShareView, type NexSharedRow } from '@harness/core';
import { useActions, useAppState } from '../../state/app.js';
import { Confirm } from '../../components/Menu.js';
import { Pill, Switch } from './ui.js';
import './memoryShare.css';

/*
 * Settings › Memory › Help make Lobstack cheaper (approved design,
 * 2026-12-15; Brandon: "Nex is opt in."). Off until the person turns it on.
 * On, each finished run on Lobstack becomes one short row -- the kind of job,
 * the models, what it cost, how it ended -- kept on this computer and sent
 * once a day (server nexShare.ts, core nexShare.ts for exactly what is in it).
 *
 * "See what was shared" opens the list right here, from this computer's own
 * copy of exactly what went, with "Stop and delete what was shared" under it.
 */

/** What the switch's card says, and the two lists, word for word from the design. */
export const SHARE_TITLE = 'Help make Lobstack cheaper';
export const SHARE_LINE =
  'Share what kind of job each run was, which model did it, what it cost and whether you approved it. Lobstack uses this to run more jobs on cheaper models.';
export const SHARED_ITEMS = ['Kind of job (for example "spreadsheet")', 'Approved, turned down or undone', 'Model, cost and time, rounded, which Lobstack already bills'];
export const NEVER_SHARED_ITEMS = ['Your messages', 'Your files and documents', 'Names, emails and keys'];
export const SHARE_FOOT = 'Off unless you turn it on. Only runs on Lobstack count, never Claude, Codex or Copilot.';
/**
 * Said plainly (second security review, 2026-12-15): Lobstack bills these runs,
 * so it could match even weekly totals to the person. No claim that it cannot.
 */
export const SHARE_HOW =
  'Lobstack already sees which models your Lobstack runs use and what they cost, because it bills them. Turning this on adds two things: what kind of job each run was, and whether you approved it. Sent as rounded weekly totals, never your messages, files, names or keys. Not stored with your account, but because Lobstack bills these runs, it could match them to you.';

/** The line under the list: what is waiting, and when it goes. */
export function waitingLine(v: Pick<NexShareView, 'on' | 'signedIn' | 'waiting' | 'nextSendAt'>, now = Date.now()): string | null {
  if (!v.on) return null;
  if (!v.signedIn) return 'Log in to Lobstack to share. Nothing is sent until you do.';
  if (!v.waiting) return 'Nothing counted yet. Runs on Lobstack are counted as they finish.';
  const n = `${v.waiting} ${v.waiting === 1 ? 'run' : 'runs'} counted`;
  const at = v.nextSendAt ? Date.parse(v.nextSendAt) : Number.NaN;
  if (!Number.isFinite(at) || at <= now) return `${n}, sent as weekly totals next.`;
  const days = Math.max(1, Math.round((at - now) / 86_400_000));
  return `${n}, sent as weekly totals in about ${days} ${days === 1 ? 'day' : 'days'}.`;
}

/** "18s", "3m", "1h 5m": short, so the whole row fits. */
export function shortDuration(ms: number): string {
  const secs = Math.round(Math.max(0, ms) / 1000);
  if (secs < 60) return `${secs}s`;
  const mins = Math.round(secs / 60);
  if (mins < 60) return `${mins}m`;
  return mins % 60 ? `${Math.floor(mins / 60)}h ${mins % 60}m` : `${mins / 60}h`;
}

/** "Dec 15", the day a row is for. A row carries a day, never a time. */
function dayWords(day: string): string {
  const d = new Date(`${day}T12:00:00Z`);
  return Number.isNaN(d.getTime()) ? day : d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

export function MemoryShareGroup({ initial, open: initialOpen = false }: { initial?: NexShareView; open?: boolean } = {}): JSX.Element | null {
  const actions = useActions();
  const state = useAppState();
  const isAdmin = !state.access || state.access.you.role === 'admin';
  const [view, setView] = useState<NexShareView | null>(initial ?? null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (initial) return;
    void actions.ask('nexShare.get', {}).then((v) => v && setView(v));
  }, [actions, initial]);

  const toggle = useCallback(
    (on: boolean): void => {
      setBusy(true);
      void actions
        .ask('nexShare.set', { on })
        .then((v) => v && setView(v))
        .finally(() => setBusy(false));
    },
    [actions],
  );

  if (!view) return null;
  return (
    <MemoryShareCard
      view={view}
      busy={busy}
      canChange={isAdmin}
      open={initialOpen}
      onToggle={toggle}
      onDelete={async () => {
        const r = await actions.ask('nexShare.delete', {});
        if (r) setView(r);
        return r?.deleted ?? false;
      }}
    />
  );
}

/** The card itself, with its state handed in. Rendered on its own by the tests. */
export function MemoryShareCard({
  view,
  busy = false,
  canChange = true,
  open: initialOpen = false,
  confirming: initialConfirming = false,
  onToggle,
  onDelete,
}: {
  view: NexShareView;
  busy?: boolean;
  canChange?: boolean;
  open?: boolean;
  /** For a test: the delete is being confirmed. */
  confirming?: boolean;
  onToggle: (on: boolean) => void;
  /** Resolves true when the site deleted every row. */
  onDelete: () => Promise<boolean>;
}): JSX.Element {
  const id = useId();
  const [open, setOpen] = useState(initialOpen);
  const [confirming, setConfirming] = useState(initialConfirming);
  const [deleting, setDeleting] = useState(false);
  const [failed, setFailed] = useState(false);
  const waiting = waitingLine(view);

  return (
    <section className="sx-group mshare" id="sx-share" aria-labelledby={`${id}-name`}>
      <div className="mshare__card">
        <div className="mshare__top">
          <div className="mshare__text">
            <h3 className="mshare__title" id={`${id}-name`}>
              {SHARE_TITLE}
            </h3>
            <p className="mshare__line" id={`${id}-line`}>
              {SHARE_LINE}
            </p>
          </div>
          <Switch checked={view.on} busy={busy} disabled={busy || !canChange} labelledBy={`${id}-name`} onChange={onToggle} />
        </div>

        <div className="mshare__cols">
          <ShareList title="Shared" items={SHARED_ITEMS} />
          <ShareList title="Never shared" items={NEVER_SHARED_ITEMS} />
        </div>

        <p className="mshare__foot">
          {SHARE_FOOT}{' '}
          <button type="button" className="mshare__link" aria-expanded={open} aria-controls={`${id}-shared`} onClick={() => setOpen(!open)}>
            {open ? 'Hide what was shared' : 'See what was shared'}
          </button>
        </p>
        <p className="mshare__foot mshare__foot--status">{SHARE_HOW}</p>
        {waiting ? <p className="mshare__foot mshare__foot--status">{waiting}</p> : null}

        {open ? (
          <div className="mshare__shared" id={`${id}-shared`}>
            <SharedRows rows={view.shared} />
            {failed ? (
              <p className="mshare__error" role="alert">
                Lobstack could not be reached, so nothing was deleted yet. Sharing is off. Try again when you are online.
              </p>
            ) : null}
            {view.shared.length && canChange ? (
              confirming ? (
                <Confirm
                  text="Turn this off and ask Lobstack to delete every row this computer shared? This cannot be undone."
                  confirmLabel="Stop and delete"
                  working={deleting}
                  onCancel={() => setConfirming(false)}
                  onConfirm={() => {
                    setDeleting(true);
                    void onDelete()
                      .then((ok) => setFailed(!ok))
                      .finally(() => {
                        setDeleting(false);
                        setConfirming(false);
                      });
                  }}
                />
              ) : (
                <div className="mshare__actions">
                  <Pill onClick={() => setConfirming(true)}>Stop and delete what was shared</Pill>
                </div>
              )
            ) : null}
          </div>
        ) : null}
      </div>
    </section>
  );
}

function ShareList({ title, items }: { title: string; items: string[] }): JSX.Element {
  return (
    <div className="mshare__col">
      <h4 className="mshare__coltitle">{title}</h4>
      <ul className="mshare__items">
        {items.map((i) => (
          <li key={i}>{i}</li>
        ))}
      </ul>
    </div>
  );
}

/** "Dec 14": the Monday a week starts on. */
function weekWords(week: string): string {
  const [y, w] = week.split('-W').map(Number) as [number, number];
  const jan4 = Date.UTC(y, 0, 4);
  const monday = jan4 - ((new Date(jan4).getUTCDay() || 7) - 1) * 86_400_000 + (w - 1) * 7 * 86_400_000;
  const d = new Date(monday);
  return Number.isNaN(d.getTime()) ? week : d.toLocaleDateString(undefined, { month: 'short', day: 'numeric', timeZone: 'UTC' });
}

/** "5k–20k": a typical run and a long one (9 in 10 are at most it). One value when they are the same. */
const range = (a: string, b: string): string => (a === b || `$${b}` === a ? a : `${a}–${b}`);

const tokenWords = (n: number): string => (n >= 1000 ? `${n / 1000}k` : String(n));

/** Exactly what went, newest first: one line per weekly total, every field it carried. */
export function SharedRows({ rows }: { rows: NexSharedRow[] }): JSX.Element {
  if (!rows.length) return <p className="mshare__empty">Nothing has been shared from this computer.</p>;
  return (
    <div className="mshare__tablewrap">
      <table className="mshare__table">
        <caption className="sr-only">What was shared, newest first</caption>
        <thead>
          <tr>
            <th scope="col">Week of</th>
            <th scope="col">Kind of job</th>
            <th scope="col">Model</th>
            <th scope="col">Outcome</th>
            <th scope="col" className="is-num">
              Runs
            </th>
            <th scope="col" className="is-num">
              Cost
            </th>
            <th scope="col" className="is-num">
              Tokens
            </th>
            <th scope="col" className="is-num">
              Time
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.map(({ row }) => (
            <tr key={row.rowId}>
              <td>{weekWords(row.week)}</td>
              <td>{NEX_JOB_WORDS[row.jobType]}</td>
              <td className="mshare__model">{row.model === 'other' ? 'Other model' : row.model}</td>
              <td>{NEX_OUTCOME_WORDS[row.outcome]}</td>
              <td className="is-num">{row.runs}</td>
              <td className="is-num" title="Typical run, and 9 in 10 runs cost at most the second">
                {range(nexCostWords(row.costP50).replaceAll('about ', ''), nexCostWords(row.costP90).replaceAll('about ', '').replaceAll('$', ''))}
              </td>
              <td className="is-num">
                {range(tokenWords(row.tokensP50), tokenWords(row.tokensP90))}
              </td>
              <td className="is-num">
                {range(shortDuration(row.secondsP50 * 1000), shortDuration(row.secondsP90 * 1000))}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="mshare__note">
        Each row is one week’s runs of one kind, on one model, with one outcome: how many (rounded), and a typical run and a long one,
        rounded to 1, 2 or 5 of something. A kind with fewer than 5 runs that week went in as Other. Each week went under a new random
        id. Nothing else was sent.
      </p>
    </div>
  );
}
